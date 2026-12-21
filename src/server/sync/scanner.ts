import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../../config.ts";
import { writeFileAtomicSync } from "../../store/atomic-write.ts";
import { gitBlobSha, normalizeForUpload } from "./normalize.ts";
import {
	MAX_SYNC_FILE_BYTES,
	SYNC_CONFLICTS_DIRNAME,
	SYNC_METADATA_PATH,
	SYNC_STATE_FILENAME,
	type SyncConflictEntry,
	type SyncStateFile,
	type SyncStatusKind,
} from "./types.ts";

export interface ScannedFile {
	relPath: string;
	absPath: string;
	sha: string;
	rawSize: number;
	normalizedBuffer: Buffer;
}

export interface ScanResult {
	files: Map<string, ScannedFile>;
	warnings: string[];
	skippedPaths: Set<string>;
}

const INCLUDED_FILES = new Set(["settings.json", "plugins-state.json"]);
const INCLUDED_DIRS = ["chats", "graph", "prompts", "themes", "core-plugin-data", "plugins"] as const;
const PLUGIN_TASKS_RE = /^(?:plugins\/[^/]+\/data\/tasks|core-plugin-data\/[^/]+\/(?:data\/)?tasks)(?:\/|$)/;
const CATALOG_STAGE_RE = /^plugins\/\.catalog-stage-[^/]*(?:\/|$)/;
const VALID_STATUSES = new Set<SyncStatusKind>([
	"disabled",
	"synced",
	"syncing",
	"unsynced",
	"offline",
	"conflict",
	"update-required",
	"error",
]);

function resolveDataDir(dataDir?: string): string {
	if (dataDir) return dataDir;
	return process.env.LH_DATA_DIR ? path.resolve(process.env.LH_DATA_DIR) : PATHS.data;
}

function isExcludedSegment(seg: string): boolean {
	return (
		seg === ".DS_Store" ||
		seg === "Thumbs.db" ||
		seg.endsWith(".tmp") ||
		seg.includes(".tmp-")
	);
}

/** Return whether a POSIX relative path inside the data directory is included in sync. */
export function isSyncIncludedPath(relPosixPath: string): boolean {
	if (
		!relPosixPath ||
		relPosixPath.startsWith("/") ||
		relPosixPath.includes("\\") ||
		relPosixPath.includes(":") ||
		relPosixPath.includes("\0")
	) {
		return false;
	}
	const segments = relPosixPath.split("/");
	if (segments.some((seg) => !seg || seg === "." || seg === ".." || isExcludedSegment(seg))) return false;

	if (relPosixPath === SYNC_METADATA_PATH || relPosixPath === SYNC_STATE_FILENAME) return false;
	if (segments[0] === SYNC_CONFLICTS_DIRNAME) return false;

	if (CATALOG_STAGE_RE.test(relPosixPath)) return false;
	if (PLUGIN_TASKS_RE.test(relPosixPath)) return false;

	const root = segments[0];
	if (!root) return false;
	if (segments.length === 1) return INCLUDED_FILES.has(root);
	return (INCLUDED_DIRS as readonly string[]).includes(root);
}

function scanEntry(
	absPath: string,
	relPosixPath: string,
	files: Map<string, ScannedFile>,
	warnings: string[],
	skippedPaths: Set<string>,
): void {
	let stat: fs.Stats;
	try {
		stat = fs.lstatSync(absPath);
	} catch {
		return;
	}

	if (stat.isSymbolicLink()) return;

	if (stat.isDirectory()) {
		let entries: string[];
		try {
			entries = fs.readdirSync(absPath).sort((a, b) => a.localeCompare(b));
		} catch {
			return;
		}
		for (const name of entries) {
			const childRel = `${relPosixPath}/${name}`;
			if (isExcludedSegment(name)) continue;
			if (CATALOG_STAGE_RE.test(childRel) || PLUGIN_TASKS_RE.test(childRel)) continue;
			scanEntry(path.join(absPath, name), childRel, files, warnings, skippedPaths);
		}
		return;
	}

	if (!stat.isFile()) return;
	if (!isSyncIncludedPath(relPosixPath)) return;

	if (stat.size > MAX_SYNC_FILE_BYTES) {
		skippedPaths.add(relPosixPath);
		warnings.push(`Skipped ${relPosixPath}: exceeds 95 MB GitHub sync limit (${stat.size} bytes).`);
		return;
	}

	let rawBuf: Buffer;
	try {
		rawBuf = fs.readFileSync(absPath);
	} catch {
		skippedPaths.add(relPosixPath);
		warnings.push(`Skipped ${relPosixPath}: unable to read file.`);
		return;
	}

	const normalizedBuffer = normalizeForUpload(relPosixPath, rawBuf);
	if (normalizedBuffer.byteLength > MAX_SYNC_FILE_BYTES) {
		skippedPaths.add(relPosixPath);
		warnings.push(`Skipped ${relPosixPath}: normalized content exceeds 95 MB GitHub sync limit (${normalizedBuffer.byteLength} bytes).`);
		return;
	}

	files.set(relPosixPath, {
		relPath: relPosixPath,
		absPath,
		sha: gitBlobSha(normalizedBuffer),
		rawSize: stat.size,
		normalizedBuffer,
	});
}

/** Deterministically scan included files under `dataDir` (sorted alphabetically). */
export function scanDataDir(dataDir?: string): ScanResult {
	const root = resolveDataDir(dataDir);
	const files = new Map<string, ScannedFile>();
	const warnings: string[] = [];
	const skippedPaths = new Set<string>();

	const roots = [...INCLUDED_FILES, ...INCLUDED_DIRS].sort((a, b) => a.localeCompare(b));
	for (const name of roots) {
		scanEntry(path.join(root, name), name, files, warnings, skippedPaths);
	}

	return { files, warnings, skippedPaths };
}

function collectMetadataEntries(absPath: string, relPosixPath: string, out: string[]): void {
	let stat: fs.Stats;
	try {
		stat = fs.lstatSync(absPath);
	} catch {
		return;
	}

	if (stat.isSymbolicLink()) return;

	if (stat.isDirectory()) {
		let entries: string[];
		try {
			entries = fs.readdirSync(absPath).sort((a, b) => a.localeCompare(b));
		} catch {
			return;
		}
		for (const name of entries) {
			const childRel = `${relPosixPath}/${name}`;
			if (isExcludedSegment(name)) continue;
			if (CATALOG_STAGE_RE.test(childRel) || PLUGIN_TASKS_RE.test(childRel)) continue;
			collectMetadataEntries(path.join(absPath, name), childRel, out);
		}
		return;
	}

	if (!stat.isFile()) return;
	if (!isSyncIncludedPath(relPosixPath)) return;
	out.push(`${relPosixPath}:${stat.size}:${Math.trunc(stat.mtimeMs)}`);
}

/** Fast metadata-only fingerprint scoped strictly to included sync roots.
 * Skips symlinks and excluded paths (dictation/models, debug, jobs, sync-conflicts). */
export function computeIncludedMetadataFingerprint(dataDir?: string): string {
	const root = resolveDataDir(dataDir);
	const entries: string[] = [];
	const roots = [...INCLUDED_FILES, ...INCLUDED_DIRS].sort((a, b) => a.localeCompare(b));
	for (const name of roots) {
		collectMetadataEntries(path.join(root, name), name, entries);
	}
	entries.sort((a, b) => a.localeCompare(b));
	return createHash("sha1").update(entries.join("\n")).digest("hex");
}

export function defaultSyncState(): SyncStateFile {
	return {
		lastSyncedCommitSha: null,
		files: {},
		lastSyncedAt: null,
		pendingPush: false,
		lastError: null,
		lastStatus: "disabled",
		conflicts: [],
		warnings: [],
	};
}

function stateFilePath(dataDir?: string): string {
	return path.join(resolveDataDir(dataDir), SYNC_STATE_FILENAME);
}

function isValidConflictEntry(value: unknown): value is SyncConflictEntry {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const obj = value as Record<string, unknown>;
	return (
		typeof obj.path === "string" &&
		typeof obj.backupPath === "string" &&
		typeof obj.timestamp === "string" &&
		(obj.reason === "first-attach" || obj.reason === "divergence")
	);
}

export function readSyncState(dataDir?: string): SyncStateFile {
	const file = stateFilePath(dataDir);
	let text: string;
	try {
		text = fs.readFileSync(file, "utf8");
	} catch {
		return defaultSyncState();
	}
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return defaultSyncState();
	}
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return defaultSyncState();
	const obj = raw as Record<string, unknown>;

	const files: Record<string, string> = {};
	if (obj.files && typeof obj.files === "object" && !Array.isArray(obj.files)) {
		for (const [k, v] of Object.entries(obj.files as Record<string, unknown>)) {
			if (typeof v === "string" && isSyncIncludedPath(k)) files[k] = v;
		}
	}

	return {
		lastSyncedCommitSha: typeof obj.lastSyncedCommitSha === "string" ? obj.lastSyncedCommitSha : null,
		files,
		lastSyncedAt: typeof obj.lastSyncedAt === "string" ? obj.lastSyncedAt : null,
		pendingPush: typeof obj.pendingPush === "boolean" ? obj.pendingPush : false,
		lastError: typeof obj.lastError === "string" ? obj.lastError : null,
		lastStatus: typeof obj.lastStatus === "string" && VALID_STATUSES.has(obj.lastStatus as SyncStatusKind)
			? (obj.lastStatus as SyncStatusKind)
			: "disabled",
		conflicts: Array.isArray(obj.conflicts) ? obj.conflicts.filter(isValidConflictEntry) : [],
		warnings: Array.isArray(obj.warnings) ? obj.warnings.filter((w): w is string => typeof w === "string") : [],
	};
}

export function writeSyncState(state: SyncStateFile, dataDir?: string): void {
	const file = stateFilePath(dataDir);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomicSync(file, `${JSON.stringify(state, null, 2)}\n`, { allowInPlaceFallback: true });
}

export function resetSyncState(dataDir?: string): SyncStateFile {
	const fresh = defaultSyncState();
	writeSyncState(fresh, dataDir);
	return fresh;
}

/** Compare current local normalized file hashes against recorded sync state. */
export function isLocalDirty(dataDir?: string, state?: SyncStateFile): boolean {
	const base = state ?? readSyncState(dataDir);
	const { files, skippedPaths } = scanDataDir(dataDir);
	for (const [relPath, entry] of files) {
		if (base.files[relPath] !== entry.sha) return true;
	}
	for (const relPath of Object.keys(base.files)) {
		if (skippedPaths.has(relPath)) continue;
		if (!files.has(relPath)) return true;
	}
	return false;
}
