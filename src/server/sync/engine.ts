/**
 * 3-way GitHub REST API App Data Sync engine.
 *
 * Protected by a single in-process mutex on `globalThis.__lhSyncMutex` so
 * Next.js module reloads share the same lock and never interleave sync runs.
 */

import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../../config.ts";
import { removeLeftoverTemps } from "../../store/atomic-write.ts";
import { readGithubSyncAuth, type GithubSyncAuth } from "../../store/auth.ts";
import {
	createGithubClient,
	GithubApiError,
	mapWithConcurrency,
	type GithubSyncClient,
	type GithubTreeEntry,
	type GithubTreeWriteItem,
} from "./github-client.ts";
import {
	backupConflictingLocalFile,
	backupLocalFileByCopy,
	extractDeletedSourceIdsForDivergence,
	mergeGraphJsonlThreeWay,
	writeBufferAtomicSync,
} from "./merge.ts";
import { gitBlobSha, mergePulledFileWithLocal, normalizeForUpload } from "./normalize.ts";
import {
	isLocalDirty,
	isSyncIncludedPath,
	readSyncState,
	scanDataDir,
	writeSyncState,
	type ScannedFile,
} from "./scanner.ts";
import {
	buildLocalRepoMetadata,
	isRemoteSchemaNewer,
	SYNC_CONFLICTS_DIRNAME,
	SYNC_METADATA_PATH,
	type SyncConflictEntry,
	type SyncRepoMetadata,
	type SyncRunResult,
	type SyncStateFile,
	type SyncStatusSnapshot,
} from "./types.ts";

const UPLOAD_CONCURRENCY = 4;
const DOWNLOAD_CONCURRENCY = 8;

const INCLUDED_TOP_LEVEL_DIRS = new Set([
	"chats",
	"graph",
	"prompts",
	"themes",
	"core-plugin-data",
	"plugins",
]);

declare global {
	var __lhSyncMutex:
		| {
				inProgress: boolean;
				queue: Promise<void>;
		  }
		| undefined;
}

function getMutex(): { inProgress: boolean; queue: Promise<void> } {
	if (!globalThis.__lhSyncMutex) {
		globalThis.__lhSyncMutex = {
			inProgress: false,
			queue: Promise.resolve(),
		};
	}
	return globalThis.__lhSyncMutex;
}

export interface RunSyncOptions {
	connectTimeoutMs?: number;
	totalTimeoutMs?: number;
	dataDir?: string;
	configOverride?: GithubSyncAuth;
	fetchImpl?: typeof fetch;
	onStatusChange?: () => void;
}

/** Run an async or sync callback under the shared in-process sync mutex. */
export function withSyncMutex<T>(fn: () => Promise<T> | T): Promise<T> {
	const mutex = getMutex();
	const run = async (): Promise<T> => {
		mutex.inProgress = true;
		try {
			return await fn();
		} finally {
			mutex.inProgress = false;
		}
	};

	const resultPromise = mutex.queue.then(run, run);
	mutex.queue = resultPromise.then(
		() => undefined,
		() => undefined,
	);
	return resultPromise;
}

export function isSyncInProgress(): boolean {
	return getMutex().inProgress;
}

function absPathForRel(dataDir: string, relPath: string): string {
	const allowed =
		isSyncIncludedPath(relPath) || relPath.startsWith(`${SYNC_CONFLICTS_DIRNAME}/`);
	if (!allowed) {
		throw new Error(`Refusing to access disallowed sync path: "${relPath}"`);
	}
	const root = path.resolve(dataDir);
	const resolved = path.resolve(path.join(root, ...relPath.split("/")));
	if (!resolved.startsWith(root + path.sep)) {
		throw new Error(`Sync path escapes data directory: "${relPath}"`);
	}
	return resolved;
}

function isGraphJsonlPath(relPath: string): boolean {
	return relPath.startsWith("graph/") && relPath.endsWith(".jsonl");
}

function extractChatId(relPath: string): string | null {
	const match = /^chats\/([^/]+)\.json$/.exec(relPath);
	return match?.[1] ?? null;
}

function readRawFileOrNull(dataDir: string, relPath: string): Buffer | null {
	try {
		return fs.readFileSync(absPathForRel(dataDir, relPath));
	} catch {
		return null;
	}
}

function writePulledFileAtomic(dataDir: string, relPath: string, content: Buffer): void {
	writeBufferAtomicSync(absPathForRel(dataDir, relPath), content);
}

function deleteLocalFileAndPrune(dataDir: string, relPath: string): void {
	const absPath = absPathForRel(dataDir, relPath);
	try {
		fs.unlinkSync(absPath);
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
	}
	removeLeftoverTemps(absPath);

	// Prune empty parent directories inside included roots only.
	const parts = relPath.split("/");
	const topDir = parts[0];
	if (!topDir || !INCLUDED_TOP_LEVEL_DIRS.has(topDir)) return;

	let currentDir = path.dirname(absPath);
	const stopDir = path.resolve(dataDir);
	while (path.resolve(currentDir) !== stopDir && path.resolve(currentDir).startsWith(stopDir + path.sep)) {
		try {
			const entries = fs.readdirSync(currentDir);
			if (entries.length > 0) break;
			fs.rmdirSync(currentDir);
		} catch {
			break;
		}
		currentDir = path.dirname(currentDir);
	}
}

function buildFilesShaMap(files: Map<string, ScannedFile>): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [relPath, file] of files) {
		out[relPath] = file.sha;
	}
	return out;
}

function isLocalSameAsState(
	scanFiles: Map<string, ScannedFile>,
	stateFiles: Record<string, string>,
	skippedPaths: Set<string>,
): boolean {
	for (const [relPath, file] of scanFiles) {
		if (stateFiles[relPath] !== file.sha) return false;
	}
	for (const relPath of Object.keys(stateFiles)) {
		if (skippedPaths.has(relPath)) continue;
		if (!scanFiles.has(relPath)) return false;
	}
	return true;
}

function parseRepoMetadata(buf: Buffer): SyncRepoMetadata | null {
	try {
		const parsed = JSON.parse(buf.toString("utf-8")) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
		return parsed as SyncRepoMetadata;
	} catch {
		return null;
	}
}

function filterIncludedEntries(entries: Map<string, GithubTreeEntry>): Map<string, GithubTreeEntry> {
	const filtered = new Map<string, GithubTreeEntry>();
	for (const [relPath, entry] of entries) {
		if (relPath === SYNC_METADATA_PATH) continue;
		if (!isSyncIncludedPath(relPath)) continue;
		filtered.set(relPath, entry);
	}
	return filtered;
}

async function uploadAndCommit(params: {
	client: GithubSyncClient;
	baseTreeSha: string;
	baseBlobPaths: Set<string>;
	parentCommitSha: string;
	uploads: Array<{ path: string; buffer: Buffer }>;
	deletions: string[];
	message: string;
	includeMetadata?: boolean;
}): Promise<string> {
	const {
		client,
		baseTreeSha,
		baseBlobPaths,
		parentCommitSha,
		uploads,
		deletions,
		message,
		includeMetadata = true,
	} = params;

	const allUploads = includeMetadata
		? [
				...uploads,
				{
					path: SYNC_METADATA_PATH,
					buffer: Buffer.from(`${JSON.stringify(buildLocalRepoMetadata(), null, 2)}\n`, "utf-8"),
				},
			]
		: uploads;

	const uploadedShas = await mapWithConcurrency(allUploads, UPLOAD_CONCURRENCY, async (item) => {
		const sha = await client.createBlob(item.buffer);
		return { path: item.path, sha };
	});

	const treeItems: GithubTreeWriteItem[] = [];
	for (const item of uploadedShas) {
		treeItems.push({
			path: item.path,
			mode: "100644",
			type: "blob",
			sha: item.sha,
		});
	}

	// Only emit deletions for leaf blobs confirmed present in base_tree.
	for (const relPath of deletions) {
		if (baseBlobPaths.has(relPath)) {
			treeItems.push({
				path: relPath,
				mode: "100644",
				type: "blob",
				sha: null,
			});
		}
	}

	const newTreeSha = await client.createTree(baseTreeSha, treeItems);
	const newCommitSha = await client.createCommit(message, newTreeSha, [parentCommitSha]);
	return client.updateBranchRef(newCommitSha);
}

function trackChangedPath(changedPaths: Set<string>, changedChatIds: Set<string>, relPath: string): void {
	changedPaths.add(relPath);
	const chatId = extractChatId(relPath);
	if (chatId) changedChatIds.add(chatId);
}

export function dismissSyncConflicts(dataDir = PATHS.data): Promise<SyncStateFile> {
	return withSyncMutex(() => {
		const state = readSyncState(dataDir);
		const next: SyncStateFile = {
			...state,
			conflicts: [],
			lastStatus: state.lastStatus === "conflict" ? "synced" : state.lastStatus,
		};
		writeSyncState(next, dataDir);
		return next;
	});
}

export function getSyncStatusSnapshot(opts?: { busy?: boolean; dataDir?: string }): SyncStatusSnapshot {
	const dataDir = opts?.dataDir ?? PATHS.data;
	const state = readSyncState(dataDir);
	const config = readGithubSyncAuth();
	const configured = Boolean(config?.repo && config?.pat);
	const enabled = Boolean(config?.enabled && configured);
	const inProgress = isSyncInProgress();
	const pendingPush = enabled ? isLocalDirty(dataDir, state) : false;

	let status: SyncStatusSnapshot["status"];
	if (!enabled) {
		status = "disabled";
	} else if (inProgress) {
		status = "syncing";
	} else if (
		state.lastStatus === "update-required" ||
		state.lastStatus === "offline" ||
		state.lastStatus === "error"
	) {
		status = state.lastStatus;
	} else if (state.conflicts.length > 0) {
		status = "conflict";
	} else if (pendingPush || state.lastSyncedCommitSha === null) {
		status = "unsynced";
	} else {
		status = "synced";
	}

	return {
		enabled,
		configured,
		status,
		lastSyncedAt: state.lastSyncedAt,
		lastSyncedCommitSha: state.lastSyncedCommitSha,
		pendingPush,
		lastError: state.lastError,
		conflicts: state.conflicts,
		conflictsDir: path.join(dataDir, SYNC_CONFLICTS_DIRNAME),
		warnings: state.warnings,
		busy: Boolean(opts?.busy),
		repo: config?.repo ?? "",
		branch: config?.branch ?? "",
		idleMinutes: config?.idleMinutes ?? 0,
	};
}

async function runSyncInternal(opts: RunSyncOptions): Promise<SyncRunResult> {
	const dataDir = opts.dataDir ?? PATHS.data;
	const config = opts.configOverride ?? readGithubSyncAuth();
	const changedPaths = new Set<string>();
	const changedChatIds = new Set<string>();
	const warnings: string[] = [];

	if (!config || !config.enabled || !config.repo.trim() || !config.pat.trim()) {
		return {
			ok: true,
			action: "skipped",
			status: "disabled",
			changedPaths: [],
			changedChatIds: [],
			conflicts: [],
			warnings: [],
		};
	}

	const state = readSyncState(dataDir);
	const nowIso = new Date().toISOString();
	const newConflicts: SyncConflictEntry[] = [];

	const initialRepo = config.repo;
	const initialBranch = config.branch;
	const commitSyncState = (nextState: SyncStateFile): void => {
		if (!opts.configOverride) {
			const latest = readGithubSyncAuth();
			if (!latest || latest.repo !== initialRepo || latest.branch !== initialBranch) {
				return;
			}
		}
		writeSyncState(nextState, dataDir);
	};
	const syncedShaForWritten = (relPath: string, writtenBuf: Buffer): string =>
		gitBlobSha(normalizeForUpload(relPath, writtenBuf));

	try {
		const client = createGithubClient({
			repo: config.repo,
			branch: config.branch,
			pat: config.pat,
			fetchImpl: opts.fetchImpl,
			connectTimeoutMs: opts.connectTimeoutMs,
			totalTimeoutMs: opts.totalTimeoutMs,
		});

		// Snapshot local files upfront for TOCTOU safety.
		const scan = scanDataDir(dataDir);
		const skippedPaths = scan.skippedPaths ?? new Set<string>();
		warnings.push(...scan.warnings);

		// Verify private repo & check branch ref.
		await client.getRepoInfo();
		const branchRef = await client.getBranchRef();

		// ── Case 0: Empty repository bootstrap ─────────────────────────────
		if (branchRef.kind === "empty") {
			const initCommitSha = await client.bootstrapEmptyRepo(buildLocalRepoMetadata());
			let finalCommitSha = initCommitSha;

			if (scan.files.size > 0) {
				const initCommit = await client.getCommit(initCommitSha);
				const initTree = await client.getTreeRecursive(initCommit.treeSha);
				const uploads = Array.from(scan.files.values()).map((file) => ({
					path: file.relPath,
					buffer: file.normalizedBuffer,
				}));
				finalCommitSha = await uploadAndCommit({
					client,
					baseTreeSha: initCommit.treeSha,
					baseBlobPaths: initTree.blobPaths,
					parentCommitSha: initCommitSha,
					uploads,
					deletions: [],
					message: `Sync data from LearnHarness (${nowIso})`,
					includeMetadata: true,
				});
			}

			const nextFiles = buildFilesShaMap(scan.files);
			for (const relPath of skippedPaths) {
				if (state.files[relPath] !== undefined) {
					nextFiles[relPath] = state.files[relPath];
				}
			}
			const nextState: SyncStateFile = {
				...state,
				lastSyncedCommitSha: finalCommitSha,
				lastSyncedAt: nowIso,
				lastStatus: "synced",
				lastError: null,
				pendingPush: false,
				files: nextFiles,
				warnings,
			};
			commitSyncState(nextState);

			return {
				ok: true,
				action: "bootstrapped",
				status: "synced",
				changedPaths: [],
				changedChatIds: [],
				conflicts: nextState.conflicts,
				warnings,
			};
		}

		const remoteCommitSha = branchRef.sha;
		const localClean = isLocalSameAsState(scan.files, state.files, skippedPaths);

		// ── Case A: Local clean, remote unchanged ──────────────────────────
		if (state.lastSyncedCommitSha === remoteCommitSha && localClean) {
			const resolvedStatus = state.conflicts.length > 0 ? "conflict" : "synced";
			const nextState: SyncStateFile = {
				...state,
				lastSyncedAt: nowIso,
				lastStatus: resolvedStatus,
				lastError: null,
				pendingPush: false,
				warnings,
			};
			commitSyncState(nextState);

			return {
				ok: true,
				action: "noop",
				status: resolvedStatus,
				changedPaths: [],
				changedChatIds: [],
				conflicts: nextState.conflicts,
				warnings,
			};
		}

		// ── Case B: Local dirty, remote unchanged ──────────────────────────
		if (state.lastSyncedCommitSha === remoteCommitSha && !localClean) {
			const remoteCommit = await client.getCommit(remoteCommitSha);
			const remoteTree = await client.getTreeRecursive(remoteCommit.treeSha);

			const deletions: string[] = [];
			for (const relPath of Object.keys(state.files)) {
				if (!scan.files.has(relPath) && !skippedPaths.has(relPath)) {
					deletions.push(relPath);
				}
			}

			if (remoteTree.truncated && deletions.length > 0) {
				throw new GithubApiError(
					"Remote repository tree is truncated by GitHub API; aborting push to avoid unsafe deletions.",
					{ code: "truncated-tree" },
				);
			}

			const uploads: Array<{ path: string; buffer: Buffer }> = [];
			for (const [relPath, file] of scan.files) {
				if (state.files[relPath] !== file.sha) {
					uploads.push({ path: relPath, buffer: file.normalizedBuffer });
				}
			}

			if (uploads.length === 0 && deletions.length === 0) {
				const resolvedStatus = state.conflicts.length > 0 ? "conflict" : "synced";
				const nextState: SyncStateFile = {
					...state,
					lastSyncedAt: nowIso,
					lastStatus: resolvedStatus,
					lastError: null,
					pendingPush: false,
					warnings,
				};
				commitSyncState(nextState);

				return {
					ok: true,
					action: "noop",
					status: resolvedStatus,
					changedPaths: [],
					changedChatIds: [],
					conflicts: nextState.conflicts,
					warnings,
				};
			}

			const newCommitSha = await uploadAndCommit({
				client,
				baseTreeSha: remoteCommit.treeSha,
				baseBlobPaths: remoteTree.blobPaths,
				parentCommitSha: remoteCommitSha,
				uploads,
				deletions,
				message: `Sync data from LearnHarness (${nowIso})`,
				includeMetadata: true,
			});

			// Record the SNAPSHOTTED SHAs so any file edited mid-upload remains dirty.
			// Carry forward skippedPaths entries so oversized files stay tracked and undeleted.
			const nextFiles = buildFilesShaMap(scan.files);
			for (const relPath of skippedPaths) {
				if (state.files[relPath] !== undefined) {
					nextFiles[relPath] = state.files[relPath];
				}
			}
			const resolvedStatus = state.conflicts.length > 0 ? "conflict" : "synced";
			const nextState: SyncStateFile = {
				...state,
				lastSyncedCommitSha: newCommitSha,
				lastSyncedAt: nowIso,
				lastStatus: resolvedStatus,
				lastError: null,
				pendingPush: false,
				files: nextFiles,
				warnings,
			};
			commitSyncState(nextState);

			return {
				ok: true,
				action: "pushed",
				status: resolvedStatus,
				changedPaths: [],
				changedChatIds: [],
				conflicts: nextState.conflicts,
				warnings,
			};
		}

		// ── Case C: Pull needed (first-attach OR remote changed) ───────────
		const remoteCommit = await client.getCommit(remoteCommitSha);
		const remoteTree = await client.getTreeRecursive(remoteCommit.treeSha);

		// Schema version check before touching local files.
		const metadataEntry = remoteTree.entries.get(SYNC_METADATA_PATH);
		if (metadataEntry) {
			const metaBuf = await client.getBlob(metadataEntry.sha);
			const remoteMeta = parseRepoMetadata(metaBuf);
			if (remoteMeta && isRemoteSchemaNewer(remoteMeta)) {
				const errMsg = "Update LearnHarness on this computer to sync.";
				const nextState: SyncStateFile = {
					...state,
					lastStatus: "update-required",
					lastError: errMsg,
					pendingPush: !localClean,
					warnings,
				};
				commitSyncState(nextState);
				return {
					ok: false,
					action: "skipped",
					status: "update-required",
					updateRequired: true,
					changedPaths: [],
					changedChatIds: [],
					conflicts: nextState.conflicts,
					warnings,
					error: errMsg,
				};
			}
		}

		const remoteFiles = filterIncludedEntries(remoteTree.entries);

		if (remoteTree.truncated) {
			throw new GithubApiError(
				"Remote repository tree is truncated by GitHub API; aborting sync to prevent data loss.",
				{ code: "truncated-tree" },
			);
		}

		const nextSyncedFiles: Record<string, string> = {};
		const uploadsToPush: Array<{ path: string; buffer: Buffer }> = [];
		const deletionsToPush: string[] = [];

		// ── Subcase C1: First-attach (`lastSyncedCommitSha === null`) ──────
		if (state.lastSyncedCommitSha === null) {
			const remoteOnly: Array<{ path: string; sha: string }> = [];
			const conflictsToFetch: Array<{ path: string; sha: string }> = [];

			for (const [relPath, entry] of remoteFiles) {
				const local = scan.files.get(relPath);
				if (!local) {
					remoteOnly.push({ path: relPath, sha: entry.sha });
				} else if (local.sha === entry.sha) {
					nextSyncedFiles[relPath] = local.sha;
				} else {
					conflictsToFetch.push({ path: relPath, sha: entry.sha });
				}
			}

			for (const [relPath, local] of scan.files) {
				if (!remoteFiles.has(relPath)) {
					uploadsToPush.push({ path: relPath, buffer: local.normalizedBuffer });
					nextSyncedFiles[relPath] = local.sha;
				}
			}

			const downloaded = await mapWithConcurrency(
				[...remoteOnly, ...conflictsToFetch],
				DOWNLOAD_CONCURRENCY,
				async (item) => {
					const buf = await client.getBlob(item.sha);
					return { path: item.path, remoteSha: item.sha, buf };
				},
			);

			const remoteOnlySet = new Set(remoteOnly.map((r) => r.path));
			for (const item of downloaded) {
				if (remoteOnlySet.has(item.path)) {
					if (skippedPaths.has(item.path)) {
						try {
							const backup = backupLocalFileByCopy(dataDir, item.path, nowIso, "first-attach");
							newConflicts.push(backup);
						} catch {
							// Best-effort backup.
						}
					}
					const merged = mergePulledFileWithLocal(item.path, item.buf, null);
					writePulledFileAtomic(dataDir, item.path, merged);
					trackChangedPath(changedPaths, changedChatIds, item.path);
					nextSyncedFiles[item.path] = syncedShaForWritten(item.path, merged);
					continue;
				}

				const local = scan.files.get(item.path)!;
				if (isGraphJsonlPath(item.path)) {
					const mergedText = mergeGraphJsonlThreeWay(
						null,
						local.normalizedBuffer.toString("utf-8"),
						item.buf.toString("utf-8"),
						new Set(),
					);
					const mergedBuf = Buffer.from(mergedText, "utf-8");
					const mergedSha = gitBlobSha(mergedBuf);
					writePulledFileAtomic(dataDir, item.path, mergedBuf);
					trackChangedPath(changedPaths, changedChatIds, item.path);
					nextSyncedFiles[item.path] = mergedSha;
					if (mergedSha !== item.remoteSha) {
						uploadsToPush.push({ path: item.path, buffer: mergedBuf });
					}
				} else {
					const rawLocal = readRawFileOrNull(dataDir, item.path) ?? local.normalizedBuffer;
					const backup = backupConflictingLocalFile(dataDir, item.path, rawLocal, nowIso, "first-attach");
					newConflicts.push(backup);

					const merged = mergePulledFileWithLocal(item.path, item.buf, rawLocal);
					writePulledFileAtomic(dataDir, item.path, merged);
					trackChangedPath(changedPaths, changedChatIds, item.path);
					nextSyncedFiles[item.path] = syncedShaForWritten(item.path, merged);
				}
			}

			let finalCommitSha = remoteCommitSha;
			if (uploadsToPush.length > 0) {
				finalCommitSha = await uploadAndCommit({
					client,
					baseTreeSha: remoteCommit.treeSha,
					baseBlobPaths: remoteTree.blobPaths,
					parentCommitSha: remoteCommitSha,
					uploads: uploadsToPush,
					deletions: [],
					message: `Sync data from LearnHarness (${nowIso})`,
					includeMetadata: true,
				});
			}

			const allConflicts = [...state.conflicts, ...newConflicts];
			const resolvedStatus = allConflicts.length > 0 ? "conflict" : "synced";
			const nextState: SyncStateFile = {
				...state,
				lastSyncedCommitSha: finalCommitSha,
				lastSyncedAt: nowIso,
				lastStatus: resolvedStatus,
				lastError: null,
				pendingPush: false,
				files: nextSyncedFiles,
				conflicts: allConflicts,
				warnings,
			};
			commitSyncState(nextState);

			return {
				ok: true,
				action: uploadsToPush.length > 0 ? "merged" : "pulled",
				status: resolvedStatus,
				changedPaths: Array.from(changedPaths),
				changedChatIds: Array.from(changedChatIds),
				conflicts: allConflicts,
				warnings,
			};
		}

		// ── Subcase C2: Local clean, remote newer ─────────────────────────
		if (localClean) {
			const toDownload: Array<{ path: string; sha: string }> = [];
			for (const [relPath, entry] of remoteFiles) {
				if (skippedPaths.has(relPath) && state.files[relPath] === entry.sha) {
					// Remote did not modify this file; keep the local oversized/skipped file untouched.
					nextSyncedFiles[relPath] = entry.sha;
					continue;
				}
				const local = scan.files.get(relPath);
				if (!local || local.sha !== entry.sha) {
					toDownload.push({ path: relPath, sha: entry.sha });
				} else {
					nextSyncedFiles[relPath] = local.sha;
				}
			}

			const downloaded = await mapWithConcurrency(toDownload, DOWNLOAD_CONCURRENCY, async (item) => {
				const buf = await client.getBlob(item.sha);
				return { path: item.path, sha: item.sha, buf };
			});

			for (const item of downloaded) {
				if (skippedPaths.has(item.path)) {
					try {
						const backup = backupLocalFileByCopy(dataDir, item.path, nowIso, "divergence");
						newConflicts.push(backup);
					} catch {
						// Best-effort backup.
					}
				}
				const existingLocal = skippedPaths.has(item.path) ? null : readRawFileOrNull(dataDir, item.path);
				const merged = mergePulledFileWithLocal(item.path, item.buf, existingLocal);
				writePulledFileAtomic(dataDir, item.path, merged);
				trackChangedPath(changedPaths, changedChatIds, item.path);
				nextSyncedFiles[item.path] = syncedShaForWritten(item.path, merged);
			}

			for (const relPath of Object.keys(state.files)) {
				if (!remoteFiles.has(relPath) && !skippedPaths.has(relPath)) {
					deleteLocalFileAndPrune(dataDir, relPath);
					trackChangedPath(changedPaths, changedChatIds, relPath);
				} else if (skippedPaths.has(relPath) && state.files[relPath] !== undefined) {
					nextSyncedFiles[relPath] = state.files[relPath];
				}
			}

			const allConflicts = [...state.conflicts, ...newConflicts];
			const resolvedStatus = allConflicts.length > 0 ? "conflict" : "synced";
			const nextState: SyncStateFile = {
				...state,
				lastSyncedCommitSha: remoteCommitSha,
				lastSyncedAt: nowIso,
				lastStatus: resolvedStatus,
				lastError: null,
				pendingPush: false,
				files: nextSyncedFiles,
				conflicts: allConflicts,
				warnings,
			};
			commitSyncState(nextState);

			return {
				ok: true,
				action: "pulled",
				status: resolvedStatus,
				changedPaths: Array.from(changedPaths),
				changedChatIds: Array.from(changedChatIds),
				conflicts: nextState.conflicts,
				warnings,
			};
		}

		// ── Subcase C3: Divergence (both local dirty AND remote newer) ─────
		const allPaths = new Set<string>([
			...Object.keys(state.files),
			...scan.files.keys(),
			...remoteFiles.keys(),
		]);

		const remoteDownloadQueue: Array<{ path: string; sha: string }> = [];
		const jsonlConflictPaths: string[] = [];
		const otherConflictApplyRemote: string[] = [];
		const otherConflictDeleteLocal: string[] = [];
		const remoteOnlyApply: string[] = [];
		const remoteOnlyDelete: string[] = [];
		const mergedPathsForDeletionCheck = new Set<string>();

		for (const relPath of allPaths) {
			const baseSha = state.files[relPath];
			const local = scan.files.get(relPath);
			const remote = remoteFiles.get(relPath);
			const localSha = local?.sha;
			const remoteSha = remote?.sha;

			if (localSha === remoteSha) {
				if (localSha !== undefined) {
					nextSyncedFiles[relPath] = localSha;
					mergedPathsForDeletionCheck.add(relPath);
				}
				continue;
			}

			const localChanged = localSha !== baseSha;
			const remoteChanged = remoteSha !== baseSha;

			if (!localChanged && remoteChanged) {
				if (remoteSha !== undefined) {
					remoteOnlyApply.push(relPath);
					remoteDownloadQueue.push({ path: relPath, sha: remoteSha });
					mergedPathsForDeletionCheck.add(relPath);
				} else {
					remoteOnlyDelete.push(relPath);
				}
				continue;
			}

			if (localChanged && !remoteChanged) {
				if (skippedPaths.has(relPath)) {
					if (baseSha !== undefined) {
						nextSyncedFiles[relPath] = baseSha;
						mergedPathsForDeletionCheck.add(relPath);
					}
					continue;
				}
				if (local && localSha !== undefined) {
					uploadsToPush.push({ path: relPath, buffer: local.normalizedBuffer });
					nextSyncedFiles[relPath] = localSha;
					mergedPathsForDeletionCheck.add(relPath);
				} else {
					deletionsToPush.push(relPath);
				}
				continue;
			}

			// Both sides changed (or modified on one, deleted on the other).
			if (isGraphJsonlPath(relPath) && local && remote) {
				jsonlConflictPaths.push(relPath);
				remoteDownloadQueue.push({ path: relPath, sha: remote.sha });
				mergedPathsForDeletionCheck.add(relPath);
			} else if (remote) {
				otherConflictApplyRemote.push(relPath);
				remoteDownloadQueue.push({ path: relPath, sha: remote.sha });
				mergedPathsForDeletionCheck.add(relPath);
			} else if (local) {
				// Remote deleted while local modified: back up local and apply deletion.
				otherConflictDeleteLocal.push(relPath);
			}
		}

		// Download needed remote blobs in parallel.
		const downloadedRemote = new Map<string, Buffer>();
		const downloadedList = await mapWithConcurrency(
			remoteDownloadQueue,
			DOWNLOAD_CONCURRENCY,
			async (item) => {
				const buf = await client.getBlob(item.sha);
				return { path: item.path, buf };
			},
		);
		for (const item of downloadedList) {
			downloadedRemote.set(item.path, item.buf);
		}

		// Fetch base tree & ALL needed base blobs BEFORE writing/deleting any local files
		// so a network failure mid-merge never leaves half-applied local disk mutations.
		let baseTreeEntries: Map<string, GithubTreeEntry> | null = null;
		const downloadedBase = new Map<string, string>();
		const needBaseTree =
			jsonlConflictPaths.length > 0 &&
			state.lastSyncedCommitSha !== null;
		if (needBaseTree) {
			const baseCommit = await client.getCommit(state.lastSyncedCommitSha!);
			const baseTree = await client.getTreeRecursive(baseCommit.treeSha);
			if (baseTree.truncated) {
				throw new GithubApiError(
					"Base repository tree is truncated by GitHub API; aborting 3-way merge to prevent data loss.",
					{ code: "truncated-tree" },
				);
			}
			baseTreeEntries = filterIncludedEntries(baseTree.entries);

			const baseBlobPathsToFetch = new Set<string>(jsonlConflictPaths);
			baseBlobPathsToFetch.add("graph/sources.json");
			const baseFetchItems: Array<{ path: string; sha: string }> = [];
			for (const relPath of baseBlobPathsToFetch) {
				const entry = baseTreeEntries.get(relPath);
				if (entry) baseFetchItems.push({ path: relPath, sha: entry.sha });
			}
			const baseResults = await mapWithConcurrency(
				baseFetchItems,
				DOWNLOAD_CONCURRENCY,
				async (item) => {
					const buf = await client.getBlob(item.sha);
					return { path: item.path, text: buf.toString("utf-8") };
				},
			);
			for (const item of baseResults) {
				downloadedBase.set(item.path, item.text);
			}
		}

		// Compute deleted source/chat IDs strictly for THIS divergence.
		let deletedSourceIds = new Set<string>();
		if (jsonlConflictPaths.length > 0) {
			const baseSourcesJson = downloadedBase.get("graph/sources.json") ?? null;
			let mergedSourcesJson: string | null = null;
			const mergedSourcesRemoteBuf = downloadedRemote.get("graph/sources.json");
			if (mergedSourcesRemoteBuf) {
				mergedSourcesJson = mergedSourcesRemoteBuf.toString("utf-8");
			} else {
				const localSources = scan.files.get("graph/sources.json");
				if (localSources && mergedPathsForDeletionCheck.has("graph/sources.json")) {
					mergedSourcesJson = localSources.normalizedBuffer.toString("utf-8");
				}
			}
			deletedSourceIds = extractDeletedSourceIdsForDivergence(
				Object.keys(state.files),
				mergedPathsForDeletionCheck,
				baseSourcesJson,
				mergedSourcesJson,
			);
		}

		// Apply remote-only updates.
		for (const relPath of remoteOnlyApply) {
			const remoteBuf = downloadedRemote.get(relPath)!;
			if (skippedPaths.has(relPath)) {
				try {
					const backup = backupLocalFileByCopy(dataDir, relPath, nowIso, "divergence");
					newConflicts.push(backup);
				} catch {
					// Best-effort backup.
				}
			}
			const existingLocal = skippedPaths.has(relPath) ? null : readRawFileOrNull(dataDir, relPath);
			const merged = mergePulledFileWithLocal(relPath, remoteBuf, existingLocal);
			writePulledFileAtomic(dataDir, relPath, merged);
			trackChangedPath(changedPaths, changedChatIds, relPath);
			nextSyncedFiles[relPath] = syncedShaForWritten(relPath, merged);
		}

		// Apply remote-only deletions.
		for (const relPath of remoteOnlyDelete) {
			deleteLocalFileAndPrune(dataDir, relPath);
			trackChangedPath(changedPaths, changedChatIds, relPath);
		}

		// Apply conflicting non-JSONL files (back up local, apply remote).
		for (const relPath of otherConflictApplyRemote) {
			const remoteBuf = downloadedRemote.get(relPath)!;
			const rawLocal = skippedPaths.has(relPath) ? null : readRawFileOrNull(dataDir, relPath);
			if (skippedPaths.has(relPath)) {
				try {
					const backup = backupLocalFileByCopy(dataDir, relPath, nowIso, "divergence");
					newConflicts.push(backup);
				} catch {
					// Best-effort backup.
				}
			} else if (rawLocal) {
				const backup = backupConflictingLocalFile(dataDir, relPath, rawLocal, nowIso, "divergence");
				newConflicts.push(backup);
			}
			const merged = mergePulledFileWithLocal(relPath, remoteBuf, rawLocal);
			writePulledFileAtomic(dataDir, relPath, merged);
			trackChangedPath(changedPaths, changedChatIds, relPath);
			nextSyncedFiles[relPath] = syncedShaForWritten(relPath, merged);
		}

		for (const relPath of otherConflictDeleteLocal) {
			const rawLocal = readRawFileOrNull(dataDir, relPath);
			if (rawLocal) {
				const backup = backupConflictingLocalFile(dataDir, relPath, rawLocal, nowIso, "divergence");
				newConflicts.push(backup);
			}
			deleteLocalFileAndPrune(dataDir, relPath);
			trackChangedPath(changedPaths, changedChatIds, relPath);
		}

		// 3-way merge conflicting graph/*.jsonl files.
		for (const relPath of jsonlConflictPaths) {
			const local = scan.files.get(relPath)!;
			const remoteBuf = downloadedRemote.get(relPath)!;
			const baseContent = downloadedBase.get(relPath) ?? null;

			const mergedText = mergeGraphJsonlThreeWay(
				baseContent,
				local.normalizedBuffer.toString("utf-8"),
				remoteBuf.toString("utf-8"),
				deletedSourceIds,
			);
			const mergedBuf = Buffer.from(mergedText, "utf-8");
			const mergedSha = gitBlobSha(mergedBuf);
			writePulledFileAtomic(dataDir, relPath, mergedBuf);
			trackChangedPath(changedPaths, changedChatIds, relPath);
			nextSyncedFiles[relPath] = mergedSha;
			if (mergedSha !== remoteFiles.get(relPath)!.sha) {
				uploadsToPush.push({ path: relPath, buffer: mergedBuf });
			}
		}

		let finalCommitSha = remoteCommitSha;
		if (uploadsToPush.length > 0 || deletionsToPush.length > 0) {
			finalCommitSha = await uploadAndCommit({
				client,
				baseTreeSha: remoteCommit.treeSha,
				baseBlobPaths: remoteTree.blobPaths,
				parentCommitSha: remoteCommitSha,
				uploads: uploadsToPush,
				deletions: deletionsToPush,
				message: `Merge synced data from LearnHarness (${nowIso})`,
				includeMetadata: true,
			});
		}

		const allConflicts = [...state.conflicts, ...newConflicts];
		const resolvedStatus = allConflicts.length > 0 ? "conflict" : "synced";
		const nextState: SyncStateFile = {
			...state,
			lastSyncedCommitSha: finalCommitSha,
			lastSyncedAt: nowIso,
			lastStatus: resolvedStatus,
			lastError: null,
			pendingPush: false,
			files: nextSyncedFiles,
			conflicts: allConflicts,
			warnings,
		};
		commitSyncState(nextState);

		return {
			ok: true,
			action: "merged",
			status: resolvedStatus,
			changedPaths: Array.from(changedPaths),
			changedChatIds: Array.from(changedChatIds),
			conflicts: allConflicts,
			warnings,
		};
	} catch (err) {
		const isOffline = err instanceof GithubApiError && err.isOffline;
		const errorMessage = err instanceof Error ? err.message : String(err);
		const pendingPush = isLocalDirty(dataDir, state);
		const status = isOffline ? "offline" : "error";
		const allConflicts = [...state.conflicts, ...newConflicts];

		const nextState: SyncStateFile = {
			...state,
			lastStatus: status,
			lastError: errorMessage,
			pendingPush,
			conflicts: allConflicts,
			warnings,
		};
		try {
			commitSyncState(nextState);
		} catch {
			// Best-effort state persistence.
		}

		return {
			ok: false,
			action: "error",
			status,
			offline: isOffline || undefined,
			changedPaths: Array.from(changedPaths),
			changedChatIds: Array.from(changedChatIds),
			conflicts: allConflicts,
			warnings,
			error: errorMessage,
		};
	}
}

export function runSync(opts: RunSyncOptions = {}): Promise<SyncRunResult> {
	return withSyncMutex(async () => {
		opts.onStatusChange?.();
		try {
			return await runSyncInternal(opts);
		} finally {
			opts.onStatusChange?.();
		}
	});
}
