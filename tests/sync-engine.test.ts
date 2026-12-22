import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
const AUTH_TMP = fs.mkdtempSync(path.join(os.tmpdir(), "lh-sync-auth-"));
process.env.LH_AUTH_FILE = path.join(AUTH_TMP, "auth.json");

const { writeGithubSyncAuth } = await import("../src/store/auth.ts");
type GithubSyncAuth = import("../src/store/auth.ts").GithubSyncAuth;
const { dismissSyncConflicts, getSyncStatusSnapshot, runSync } = await import("../src/server/sync/engine.ts");
const { isValidBranchName, testGithubConnection } = await import("../src/server/sync/github-client.ts");
const { mergeGraphJsonlThreeWay } = await import("../src/server/sync/merge.ts");
const {
	gitBlobSha,
	mergePulledFileWithLocal,
	normalizeForUpload,
} = await import("../src/server/sync/normalize.ts");
const {
	isLocalDirty,
	isSyncIncludedPath,
	readSyncState,
	scanDataDir,
	writeSyncState,
} = await import("../src/server/sync/scanner.ts");
const {
	buildLocalRepoMetadata,
	MAX_SYNC_FILE_BYTES,
	SYNC_CONFLICTS_DIRNAME,
	SYNC_METADATA_PATH,
} = await import("../src/server/sync/types.ts");

after(() => {
	fs.rmSync(AUTH_TMP, { recursive: true, force: true });
});

const TEST_CONFIG: GithubSyncAuth = {
	enabled: true,
	repo: "octocat/lh-sync-test",
	branch: "main",
	idleMinutes: 15,
	pat: "ghp_testtoken123",
};

function makeTempDir(prefix = "lh-sync-test-"): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(root: string, relPath: string, content: string | Buffer): void {
	const abs = path.join(root, ...relPath.split("/"));
	fs.mkdirSync(path.dirname(abs), { recursive: true });
	fs.writeFileSync(abs, content);
}

function readText(root: string, relPath: string): string {
	return fs.readFileSync(path.join(root, ...relPath.split("/")), "utf-8");
}

function exists(root: string, relPath: string): boolean {
	return fs.existsSync(path.join(root, ...relPath.split("/")));
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

interface MockCommit {
	sha: string;
	treeSha: string;
	parents: string[];
	message: string;
}

interface MockRepoState {
	isPrivate: boolean;
	canPush: boolean;
	emptyRepo: boolean;
	branch: string;
	headSha: string | null;
	truncatedTree: boolean;
	blobs: Map<string, Buffer>;
	trees: Map<string, Map<string, string>>; // treeSha -> (path -> blobSha)
	commits: Map<string, MockCommit>;
	refPatchBodies: Array<{ sha: string; force: boolean }>;
	bootstrapCalls: number;
	onCreateBlob?: (buf: Buffer, sha: string) => void;
}

function createMockGithub(options: {
	isPrivate?: boolean;
	canPush?: boolean;
	emptyRepo?: boolean;
	branch?: string;
	truncatedTree?: boolean;
	initialFiles?: Record<string, string | Buffer>;
	onCreateBlob?: (buf: Buffer, sha: string) => void;
} = {}): { state: MockRepoState; fetchImpl: typeof fetch } {
	let seq = 1;
	const nextId = (prefix: string) => `${prefix}${String(seq++).padStart(8, "0")}`;

	const state: MockRepoState = {
		isPrivate: options.isPrivate ?? true,
		canPush: options.canPush ?? true,
		emptyRepo: options.emptyRepo ?? false,
		branch: options.branch ?? "main",
		headSha: null,
		truncatedTree: options.truncatedTree ?? false,
		blobs: new Map(),
		trees: new Map(),
		commits: new Map(),
		refPatchBodies: [],
		bootstrapCalls: 0,
		onCreateBlob: options.onCreateBlob,
	};

	if (!state.emptyRepo && options.initialFiles) {
		const treeSha = nextId("tree");
		const commitSha = nextId("commit");
		const treeMap = new Map<string, string>();
		for (const [relPath, raw] of Object.entries(options.initialFiles)) {
			const buf = typeof raw === "string" ? Buffer.from(raw, "utf-8") : raw;
			const sha = gitBlobSha(buf);
			state.blobs.set(sha, buf);
			treeMap.set(relPath, sha);
		}
		state.trees.set(treeSha, treeMap);
		state.commits.set(commitSha, {
			sha: commitSha,
			treeSha,
			parents: [],
			message: "Initial commit",
		});
		state.headSha = commitSha;
	}

	const addCommitFromFiles = (
		files: Record<string, string | Buffer>,
		parents: string[],
		message: string,
	): string => {
		const treeSha = nextId("tree");
		const commitSha = nextId("commit");
		const treeMap = new Map<string, string>();
		for (const [relPath, raw] of Object.entries(files)) {
			const buf = typeof raw === "string" ? Buffer.from(raw, "utf-8") : raw;
			const sha = gitBlobSha(buf);
			state.blobs.set(sha, buf);
			treeMap.set(relPath, sha);
		}
		state.trees.set(treeSha, treeMap);
		state.commits.set(commitSha, { sha: commitSha, treeSha, parents, message });
		state.headSha = commitSha;
		return commitSha;
	};
	void addCommitFromFiles;

	const fetchImpl: typeof fetch = async (input, init) => {
		const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
		const method = (init?.method ?? "GET").toUpperCase();
		const pathname = url.pathname;

		// GET /repos/:owner/:repo
		if (method === "GET" && /^\/repos\/[^/]+\/[^/]+$/.test(pathname)) {
			return jsonResponse({
				full_name: TEST_CONFIG.repo,
				private: state.isPrivate,
				permissions: { push: state.canPush },
				default_branch: state.branch,
			});
		}

		// GET /repos/:owner/:repo/git/ref/heads/:branch (singular)
		const getRefMatch = /^\/repos\/[^/]+\/[^/]+\/git\/ref\/heads\/(.+)$/.exec(pathname);
		if (method === "GET" && getRefMatch) {
			const requestedBranch = decodeURIComponent(getRefMatch[1]!);
			if (state.emptyRepo) {
				return jsonResponse({ message: "Git Repository is empty." }, 409);
			}
			if (requestedBranch !== state.branch || !state.headSha) {
				return jsonResponse({ message: "Not Found" }, 404);
			}
			return jsonResponse({
				ref: `refs/heads/${state.branch}`,
				object: { sha: state.headSha, type: "commit" },
			});
		}

		// PUT /repos/:owner/:repo/contents/:path (bootstrap empty repo)
		const putContentsMatch = /^\/repos\/[^/]+\/[^/]+\/contents\/(.+)$/.exec(pathname);
		if (method === "PUT" && putContentsMatch) {
			const relPath = decodeURIComponent(putContentsMatch[1]!);
			const body = JSON.parse(String(init?.body ?? "{}")) as { content?: string; message?: string };
			const buf = Buffer.from(body.content ?? "", "base64");
			const blobSha = gitBlobSha(buf);
			state.blobs.set(blobSha, buf);
			const treeSha = nextId("tree");
			const commitSha = nextId("commit");
			const treeMap = new Map<string, string>();
			treeMap.set(relPath, blobSha);
			state.trees.set(treeSha, treeMap);
			state.commits.set(commitSha, {
				sha: commitSha,
				treeSha,
				parents: [],
				message: body.message ?? "init",
			});
			state.headSha = commitSha;
			state.emptyRepo = false;
			state.bootstrapCalls += 1;
			return jsonResponse({ commit: { sha: commitSha } }, 201);
		}

		// GET /repos/:owner/:repo/git/commits/:sha
		const getCommitMatch = /^\/repos\/[^/]+\/[^/]+\/git\/commits\/([^/]+)$/.exec(pathname);
		if (method === "GET" && getCommitMatch) {
			const sha = decodeURIComponent(getCommitMatch[1]!);
			const commit = state.commits.get(sha);
			if (!commit) return jsonResponse({ message: "Not Found" }, 404);
			return jsonResponse({
				sha: commit.sha,
				tree: { sha: commit.treeSha },
				parents: commit.parents.map((p) => ({ sha: p })),
			});
		}

		// GET /repos/:owner/:repo/git/trees/:sha?recursive=1
		const getTreeMatch = /^\/repos\/[^/]+\/[^/]+\/git\/trees\/([^/]+)$/.exec(pathname);
		if (method === "GET" && getTreeMatch) {
			const sha = decodeURIComponent(getTreeMatch[1]!);
			const treeMap = state.trees.get(sha);
			if (!treeMap) return jsonResponse({ message: "Not Found" }, 404);
			const tree = Array.from(treeMap.entries()).map(([p, blobSha]) => ({
				path: p,
				mode: "100644",
				type: "blob",
				sha: blobSha,
				size: state.blobs.get(blobSha)?.byteLength ?? 0,
			}));
			return jsonResponse({
				sha,
				truncated: state.truncatedTree,
				tree,
			});
		}

		// POST /repos/:owner/:repo/git/blobs
		if (method === "POST" && /^\/repos\/[^/]+\/[^/]+\/git\/blobs$/.test(pathname)) {
			const body = JSON.parse(String(init?.body ?? "{}")) as { content?: string; encoding?: string };
			const buf =
				body.encoding === "base64"
					? Buffer.from(body.content ?? "", "base64")
					: Buffer.from(body.content ?? "", "utf-8");
			const sha = gitBlobSha(buf);
			state.blobs.set(sha, buf);
			state.onCreateBlob?.(buf, sha);
			return jsonResponse({ sha }, 201);
		}

		// GET /repos/:owner/:repo/git/blobs/:sha
		const getBlobMatch = /^\/repos\/[^/]+\/[^/]+\/git\/blobs\/([^/]+)$/.exec(pathname);
		if (method === "GET" && getBlobMatch) {
			const sha = decodeURIComponent(getBlobMatch[1]!);
			const buf = state.blobs.get(sha);
			if (!buf) return jsonResponse({ message: "Not Found" }, 404);
			return jsonResponse({
				sha,
				encoding: "base64",
				content: buf.toString("base64"),
				size: buf.byteLength,
			});
		}

		// POST /repos/:owner/:repo/git/trees
		if (method === "POST" && /^\/repos\/[^/]+\/[^/]+\/git\/trees$/.test(pathname)) {
			const body = JSON.parse(String(init?.body ?? "{}")) as {
				base_tree?: string;
				tree?: Array<{ path: string; sha: string | null }>;
			};
			const base = body.base_tree ? state.trees.get(body.base_tree) : undefined;
			const nextMap = new Map<string, string>(base ? base.entries() : []);
			for (const item of body.tree ?? []) {
				if (item.sha === null) {
					nextMap.delete(item.path);
				} else {
					nextMap.set(item.path, item.sha);
				}
			}
			const treeSha = nextId("tree");
			state.trees.set(treeSha, nextMap);
			return jsonResponse({ sha: treeSha }, 201);
		}

		// POST /repos/:owner/:repo/git/commits
		if (method === "POST" && /^\/repos\/[^/]+\/[^/]+\/git\/commits$/.test(pathname)) {
			const body = JSON.parse(String(init?.body ?? "{}")) as {
				message?: string;
				tree?: string;
				parents?: string[];
			};
			const commitSha = nextId("commit");
			state.commits.set(commitSha, {
				sha: commitSha,
				treeSha: body.tree ?? "",
				parents: body.parents ?? [],
				message: body.message ?? "",
			});
			return jsonResponse({ sha: commitSha }, 201);
		}

		// PATCH /repos/:owner/:repo/git/refs/heads/:branch (plural)
		const patchRefMatch = /^\/repos\/[^/]+\/[^/]+\/git\/refs\/heads\/(.+)$/.exec(pathname);
		if (method === "PATCH" && patchRefMatch) {
			const body = JSON.parse(String(init?.body ?? "{}")) as { sha: string; force: boolean };
			state.refPatchBodies.push({ sha: body.sha, force: body.force });
			state.headSha = body.sha;
			return jsonResponse({
				ref: `refs/heads/${state.branch}`,
				object: { sha: body.sha, type: "commit" },
			});
		}

		return jsonResponse({ message: `Unhandled mock route: ${method} ${pathname}` }, 500);
	};

	return { state, fetchImpl };
}

function getHeadFileMap(state: MockRepoState): Record<string, string> {
	if (!state.headSha) return {};
	const commit = state.commits.get(state.headSha);
	if (!commit) return {};
	const tree = state.trees.get(commit.treeSha);
	if (!tree) return {};
	const out: Record<string, string> = {};
	for (const [p, sha] of tree) {
		const buf = state.blobs.get(sha);
		if (buf) out[p] = buf.toString("utf-8");
	}
	return out;
}

describe("sync scope & normalization", () => {
	it("includes app data roots and excludes transient/machine-local/temp/symlink paths", () => {
		const included = [
			"settings.json",
			"plugins-state.json",
			"chats/chat-1.json",
			"graph/nodes.jsonl",
			"graph/chains.jsonl",
			"graph/sources.json",
			"prompts/teacher.md",
			"themes/dark.json",
			"core-plugin-data/flashcards/decks.json",
			"plugins/my-plugin/data/state.json",
		];
		for (const p of included) {
			assert.equal(isSyncIncludedPath(p), true, `expected included: ${p}`);
		}

		const excluded = [
			"sync-state.json",
			"sync-conflicts/2026-01-01/settings.json",
			".learnharness-sync.json",
			"dictation/models/whisper.bin",
			"jobs/job-1.json",
			"plugin-updates/latest.json",
			"debug/provider-events/chat-1.jsonl",
			"plugins/.catalog-stage-abc/file.json",
			"plugins/my-plugin/data/tasks/t1.json",
			"core-plugin-data/my-plugin/tasks/t1.json",
			"chats/foo.json.tmp",
			"chats/foo.json.tmp-1234",
			"chats/.DS_Store",
			"themes/Thumbs.db",
			"chats\\win-path.json",
		];
		for (const p of excluded) {
			assert.equal(isSyncIncludedPath(p), false, `expected excluded: ${p}`);
		}

		const dir = makeTempDir();
		try {
			writeFile(dir, "chats/c1.json", '{"id":"c1"}');
			writeFile(dir, "chats/c1.json.tmp-abc", "partial");
			writeFile(dir, "plugins/p1/data/tasks/t1.json", "{}");
			writeFile(dir, "sync-state.json", "{}");
			const realTarget = path.join(dir, "real.json");
			fs.writeFileSync(realTarget, "{}");
			try {
				fs.symlinkSync(realTarget, path.join(dir, "chats", "link.json"));
			} catch {
				// Windows without symlink privilege — skip symlink creation assertion.
			}
			const scan = scanDataDir(dir);
			assert.deepEqual(Array.from(scan.files.keys()), ["chats/c1.json"]);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("preserves local agent.fileAccess on pull and omits it on upload without mutating disk", () => {
		const localRaw = Buffer.from(
			JSON.stringify({ theme: "dark", agent: { model: "x", fileAccess: { roots: ["/Users/alice"] } } }, null, 2),
		);
		const uploadBuf = normalizeForUpload("settings.json", localRaw);
		const uploadObj = JSON.parse(uploadBuf.toString("utf-8"));
		assert.equal(uploadObj.agent.fileAccess, undefined);
		assert.equal(uploadObj.agent.model, "x");
		// Original raw buffer untouched.
		assert.deepEqual(JSON.parse(localRaw.toString("utf-8")).agent.fileAccess, { roots: ["/Users/alice"] });

		const remoteBuf = Buffer.from(JSON.stringify({ theme: "light", agent: { model: "y" } }, null, 2));
		const mergedBuf = mergePulledFileWithLocal("settings.json", remoteBuf, localRaw);
		const mergedObj = JSON.parse(mergedBuf.toString("utf-8"));
		assert.equal(mergedObj.theme, "light");
		assert.equal(mergedObj.agent.model, "y");
		assert.deepEqual(mergedObj.agent.fileAccess, { roots: ["/Users/alice"] });
	});

	it("strips antigravityResume from main chat, sideChats, and plugin agents/*.json on upload", () => {
		const chatRaw = Buffer.from(
			JSON.stringify({
				id: "c1",
				antigravityResume: { sessionId: "s-main" },
				sideChats: [
					{ id: "sc1", antigravityResume: { sessionId: "s-side" }, messages: [] },
					{ id: "sc2", messages: [] },
				],
			}),
		);
		const chatUploaded = JSON.parse(normalizeForUpload("chats/c1.json", chatRaw).toString("utf-8"));
		assert.equal("antigravityResume" in chatUploaded, false);
		assert.equal("antigravityResume" in chatUploaded.sideChats[0], false);
		// Original untouched.
		assert.equal(JSON.parse(chatRaw.toString("utf-8")).antigravityResume.sessionId, "s-main");

		const agentRaw = Buffer.from(JSON.stringify({ id: "a1", antigravityResume: { sessionId: "s-agent" }, name: "Tutor" }));
		const agentUploaded = JSON.parse(
			normalizeForUpload("plugins/my-plugin/data/agents/a1.json", agentRaw).toString("utf-8"),
		);
		assert.equal("antigravityResume" in agentUploaded, false);
		assert.equal(agentUploaded.name, "Tutor");
	});
});

describe("3-way sync & merge correctness", () => {
	it("clean pull downloads new/updated blobs and deletes removed files", async () => {
		const dir = makeTempDir();
		try {
			const oldChat = '{"id":"old"}';
			const keepChat = '{"id":"keep"}';
			const newChat = '{"id":"new"}';
			const oldSha = gitBlobSha(Buffer.from(oldChat));
			const keepSha = gitBlobSha(Buffer.from(keepChat));

			writeFile(dir, "chats/old.json", oldChat);
			writeFile(dir, "chats/keep.json", keepChat);
			writeSyncState(
				{
					lastSyncedCommitSha: "base-commit",
					files: { "chats/old.json": oldSha, "chats/keep.json": keepSha },
					lastSyncedAt: "2026-01-01T00:00:00.000Z",
					pendingPush: false,
					lastError: null,
					lastStatus: "synced",
					conflicts: [],
					warnings: [],
				},
				dir,
			);

			const mock = createMockGithub({
				initialFiles: {
					[SYNC_METADATA_PATH]: JSON.stringify(buildLocalRepoMetadata()),
					"chats/keep.json": '{"id":"keep","updated":true}',
					"chats/new.json": newChat,
				},
			});

			const result = await runSync({ dataDir: dir, configOverride: TEST_CONFIG, fetchImpl: mock.fetchImpl });
			assert.equal(result.ok, true);
			assert.equal(result.action, "pulled");
			assert.equal(exists(dir, "chats/old.json"), false);
			assert.equal(readText(dir, "chats/keep.json"), '{"id":"keep","updated":true}');
			assert.equal(readText(dir, "chats/new.json"), newChat);
			assert.deepEqual(result.changedChatIds.sort(), ["keep", "new", "old"]);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("dirty push uses TOCTOU snapshot so mid-upload mutations stay dirty", async () => {
		const dir = makeTempDir();
		try {
			const baseContent = '{"id":"c1","v":0}';
			const v1Content = '{"id":"c1","v":1}';
			const v2Content = '{"id":"c1","v":2}';
			const baseSha = gitBlobSha(Buffer.from(baseContent));

			const mock = createMockGithub({
				initialFiles: {
					[SYNC_METADATA_PATH]: JSON.stringify(buildLocalRepoMetadata()),
					"chats/c1.json": baseContent,
				},
				onCreateBlob: (buf) => {
					if (buf.toString("utf-8") === v1Content) {
						// Mutate the file mid-upload!
						writeFile(dir, "chats/c1.json", v2Content);
					}
				},
			});

			writeFile(dir, "chats/c1.json", v1Content);
			writeSyncState(
				{
					lastSyncedCommitSha: mock.state.headSha,
					files: { "chats/c1.json": baseSha },
					lastSyncedAt: "2026-01-01T00:00:00.000Z",
					pendingPush: true,
					lastError: null,
					lastStatus: "unsynced",
					conflicts: [],
					warnings: [],
				},
				dir,
			);

			const result = await runSync({ dataDir: dir, configOverride: TEST_CONFIG, fetchImpl: mock.fetchImpl });
			assert.equal(result.ok, true);
			assert.equal(result.action, "pushed");

			const headFiles = getHeadFileMap(mock.state);
			assert.equal(headFiles["chats/c1.json"], v1Content, "uploaded blob must be pre-mutation snapshot");

			const nextState = readSyncState(dir);
			assert.equal(nextState.files["chats/c1.json"], gitBlobSha(Buffer.from(v1Content)));
			assert.equal(isLocalDirty(dir, nextState), true, "post-mutation v2 file must stay dirty");
			assert.equal(mock.state.refPatchBodies[0]?.force, false);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("first-attach unions non-conflicting files, backs up conflict, and dismissSyncConflicts preserves backup", async () => {
		const dir = makeTempDir();
		try {
			writeFile(dir, "chats/local-only.json", '{"id":"local-only"}');
			writeFile(dir, "chats/shared.json", '{"id":"shared","side":"local"}');

			const mock = createMockGithub({
				initialFiles: {
					[SYNC_METADATA_PATH]: JSON.stringify(buildLocalRepoMetadata()),
					"chats/remote-only.json": '{"id":"remote-only"}',
					"chats/shared.json": '{"id":"shared","side":"remote"}',
				},
			});

			const result = await runSync({ dataDir: dir, configOverride: TEST_CONFIG, fetchImpl: mock.fetchImpl });
			assert.equal(result.ok, true);
			assert.equal(result.status, "conflict");
			assert.equal(result.conflicts.length, 1);
			assert.equal(result.conflicts[0]?.reason, "first-attach");
			assert.equal(readText(dir, "chats/remote-only.json"), '{"id":"remote-only"}');
			assert.equal(readText(dir, "chats/local-only.json"), '{"id":"local-only"}');
			assert.equal(readText(dir, "chats/shared.json"), '{"id":"shared","side":"remote"}');

			const backupPath = result.conflicts[0]!.backupPath;
			assert.equal(backupPath.startsWith(`${SYNC_CONFLICTS_DIRNAME}/`), true);
			assert.equal(readText(dir, backupPath), '{"id":"shared","side":"local"}');

			const headFiles = getHeadFileMap(mock.state);
			assert.equal(headFiles["chats/local-only.json"], '{"id":"local-only"}');

			const dismissed = await dismissSyncConflicts(dir);
			assert.equal(dismissed.conflicts.length, 0);
			assert.equal(dismissed.lastStatus, "synced");
			assert.equal(exists(dir, backupPath), true, "backup must remain on disk after dismiss");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("graph/*.jsonl 3-way line merge respects deletions and prunes only newly deleted chat provenance", () => {
		const nKeep = JSON.stringify({ id: "n-keep", provenance: [{ chatId: "old-preserved", messageId: "m1" }] });
		const nDeletedByRemote = JSON.stringify({ id: "n-del", provenance: [{ chatId: "c-keep", messageId: "m1" }] });
		const nOrphaned = JSON.stringify({ id: "n-orphan", provenance: [{ chatId: "c-gone", messageId: "m2" }] });
		const nMixed = JSON.stringify({
			id: "n-mixed",
			provenance: [
				{ chatId: "c-gone", messageId: "m2" },
				{ chatId: "c-keep", messageId: "m3" },
			],
		});
		const nLocalNew = JSON.stringify({ id: "n-local", provenance: [{ chatId: "c-keep", messageId: "m4" }] });
		const nRemoteNew = JSON.stringify({ id: "n-remote", provenance: [{ chatId: "c-keep", messageId: "m5" }] });

		const base = [nKeep, nDeletedByRemote, nOrphaned, nMixed].join("\n") + "\n";
		const local = [nKeep, nDeletedByRemote, nOrphaned, nMixed, nLocalNew].join("\n") + "\n";
		const remote = [nKeep, nOrphaned, nMixed, nRemoteNew].join("\n") + "\n";

		const merged = mergeGraphJsonlThreeWay(base, local, remote, new Set(["c-gone"]));
		const lines = merged.trim().split("\n");

		assert.equal(lines.includes(nKeep), true, "older preserve-graph node must survive");
		assert.equal(lines.includes(nDeletedByRemote), false, "remote deletion must not be resurrected");
		assert.equal(lines.includes(nOrphaned), false, "node solely from newly deleted chat must be pruned");
		assert.equal(lines.includes(nMixed), true, "node with surviving provenance must stay");
		assert.equal(lines.includes(nLocalNew), true, "local addition must survive");
		assert.equal(lines.includes(nRemoteNew), true, "remote addition must survive");
	});

	it("divergence backs up conflicting JSON locally and applies remote", async () => {
		const dir = makeTempDir();
		try {
			const baseSettings = JSON.stringify({ theme: "system" });
			const localSettings = JSON.stringify({ theme: "dark" });
			const remoteSettings = JSON.stringify({ theme: "light" });
			const baseSha = gitBlobSha(Buffer.from(baseSettings));

			const mock = createMockGithub({
				initialFiles: {
					[SYNC_METADATA_PATH]: JSON.stringify(buildLocalRepoMetadata()),
					"settings.json": remoteSettings,
				},
			});

			writeFile(dir, "settings.json", localSettings);
			writeSyncState(
				{
					lastSyncedCommitSha: "old-base-commit",
					files: { "settings.json": baseSha },
					lastSyncedAt: "2026-01-01T00:00:00.000Z",
					pendingPush: true,
					lastError: null,
					lastStatus: "unsynced",
					conflicts: [],
					warnings: [],
				},
				dir,
			);

			const result = await runSync({ dataDir: dir, configOverride: TEST_CONFIG, fetchImpl: mock.fetchImpl });
			assert.equal(result.ok, true);
			assert.equal(result.action, "merged");
			assert.equal(result.status, "conflict");
			assert.equal(result.conflicts.length, 1);
			assert.equal(result.conflicts[0]?.reason, "divergence");
			assert.equal(readText(dir, result.conflicts[0]!.backupPath), localSettings);
			assert.equal(JSON.parse(readText(dir, "settings.json")).theme, "light");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("GitHub API safety guards", () => {
	it("bootstraps empty repo (409) via PUT contents and pushes local files", async () => {
		const dir = makeTempDir();
		try {
			writeFile(dir, "chats/first.json", '{"id":"first"}');
			const mock = createMockGithub({ emptyRepo: true });

			const testRes = await testGithubConnection({ ...TEST_CONFIG, fetchImpl: mock.fetchImpl });
			assert.equal(testRes.ok, true);
			assert.equal(testRes.emptyRepo, true);

			const runRes = await runSync({ dataDir: dir, configOverride: TEST_CONFIG, fetchImpl: mock.fetchImpl });
			assert.equal(runRes.ok, true);
			assert.equal(runRes.action, "bootstrapped");
			assert.equal(mock.state.bootstrapCalls, 1);
			assert.equal(mock.state.refPatchBodies.every((b) => b.force === false), true);
			assert.equal(getHeadFileMap(mock.state)["chats/first.json"], '{"id":"first"}');
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("returns actionable error when branch is missing (404) on non-empty repo", async () => {
		const mock = createMockGithub({ branch: "other", initialFiles: { "README.md": "hi" } });
		const res = await testGithubConnection({ ...TEST_CONFIG, branch: "missing", fetchImpl: mock.fetchImpl });
		assert.equal(res.ok, false);
		assert.match(res.message, /missing/i);
	});

	it("refuses public repositories in both testGithubConnection and runSync", async () => {
		const dir = makeTempDir();
		try {
			const mock = createMockGithub({ isPrivate: false, initialFiles: {} });
			const testRes = await testGithubConnection({ ...TEST_CONFIG, fetchImpl: mock.fetchImpl });
			assert.equal(testRes.ok, false);
			assert.equal(testRes.isPrivate, false);
			assert.match(testRes.message, /public/i);

			const runRes = await runSync({ dataDir: dir, configOverride: TEST_CONFIG, fetchImpl: mock.fetchImpl });
			assert.equal(runRes.ok, false);
			assert.equal(runRes.status, "error");
			assert.match(runRes.error ?? "", /public/i);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("aborts safely when remote tree is truncated", async () => {
		const dir = makeTempDir();
		try {
			const oldChat = '{"id":"old"}';
			const oldSha = gitBlobSha(Buffer.from(oldChat));
			writeFile(dir, "chats/old.json", oldChat);

			const mock = createMockGithub({
				truncatedTree: true,
				initialFiles: {
					[SYNC_METADATA_PATH]: JSON.stringify(buildLocalRepoMetadata()),
					"chats/other.json": "{}",
				},
			});

			writeSyncState(
				{
					lastSyncedCommitSha: "base-commit",
					files: { "chats/old.json": oldSha },
					lastSyncedAt: "2026-01-01T00:00:00.000Z",
					pendingPush: false,
					lastError: null,
					lastStatus: "synced",
					conflicts: [],
					warnings: [],
				},
				dir,
			);

			const runRes = await runSync({ dataDir: dir, configOverride: TEST_CONFIG, fetchImpl: mock.fetchImpl });
			assert.equal(runRes.ok, false);
			assert.match(runRes.error ?? "", /truncated/i);
			assert.equal(exists(dir, "chats/old.json"), true, "must not delete local files when tree is truncated");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("aborts pull with update-required when remote schemaVersions is newer", async () => {
		const dir = makeTempDir();
		try {
			const localMeta = buildLocalRepoMetadata();
			const newerMeta = {
				...localMeta,
				schemaVersions: {
					...localMeta.schemaVersions,
					chat: localMeta.schemaVersions.chat + 1,
				},
			};
			const mock = createMockGithub({
				initialFiles: {
					[SYNC_METADATA_PATH]: JSON.stringify(newerMeta),
					"chats/future.json": '{"id":"future"}',
				},
			});

			const runRes = await runSync({ dataDir: dir, configOverride: TEST_CONFIG, fetchImpl: mock.fetchImpl });
			assert.equal(runRes.ok, false);
			assert.equal(runRes.updateRequired, true);
			assert.equal(runRes.status, "update-required");
			assert.equal(exists(dir, "chats/future.json"), false);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("pulling tab-indented settings.json with local agent.fileAccess leaves local clean (no dirty loop)", async () => {
		const dir = makeTempDir();
		try {
			const localSettings = JSON.stringify(
				{ theme: "dark", agent: { model: "old", fileAccess: { roots: ["/Users/alice"] } } },
				null,
				"\t",
			);
			const remoteSettings = JSON.stringify(
				{ theme: "light", agent: { model: "new" } },
				null,
				"\t",
			);
			const baseSettingsBuf = normalizeForUpload("settings.json", Buffer.from(localSettings));
			writeFile(dir, "settings.json", localSettings);
			writeSyncState(
				{
					lastSyncedCommitSha: "base-commit",
					files: { "settings.json": gitBlobSha(baseSettingsBuf) },
					lastSyncedAt: "2026-01-01T00:00:00.000Z",
					pendingPush: false,
					lastError: null,
					lastStatus: "synced",
					conflicts: [],
					warnings: [],
				},
				dir,
			);

			const mock = createMockGithub({
				initialFiles: {
					[SYNC_METADATA_PATH]: JSON.stringify(buildLocalRepoMetadata()),
					"settings.json": remoteSettings,
				},
			});

			const res = await runSync({ dataDir: dir, configOverride: TEST_CONFIG, fetchImpl: mock.fetchImpl });
			assert.equal(res.ok, true);
			assert.equal(res.action, "pulled");
			const afterObj = JSON.parse(readText(dir, "settings.json"));
			assert.equal(afterObj.theme, "light");
			assert.deepEqual(afterObj.agent.fileAccess, { roots: ["/Users/alice"] });
			assert.equal(isLocalDirty(dir), false, "pulled settings.json must not immediately re-trigger dirty push");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("getSyncStatusSnapshot reports unsynced when newly enabled and after a local edit", () => {
		const dir = makeTempDir();
		try {
			writeGithubSyncAuth(TEST_CONFIG);
			// Newly enabled, never synced yet (lastSyncedCommitSha === null).
			const initial = getSyncStatusSnapshot({ dataDir: dir });
			assert.equal(initial.status, "unsynced");
			assert.equal(initial.enabled, true);

			// Synced state with matching file -> synced.
			const chatContent = '{"id":"c1"}';
			writeFile(dir, "chats/c1.json", chatContent);
			writeSyncState(
				{
					lastSyncedCommitSha: "abc123",
					files: { "chats/c1.json": gitBlobSha(Buffer.from(chatContent)) },
					lastSyncedAt: "2026-01-01T00:00:00.000Z",
					pendingPush: false,
					lastError: null,
					lastStatus: "synced",
					conflicts: [],
					warnings: [],
				},
				dir,
			);
			assert.equal(getSyncStatusSnapshot({ dataDir: dir }).status, "synced");

			// Local edit -> unsynced.
			writeFile(dir, "chats/c1.json", '{"id":"c1","edited":true}');
			const dirty = getSyncStatusSnapshot({ dataDir: dir });
			assert.equal(dirty.pendingPush, true);
			assert.equal(dirty.status, "unsynced");
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("validates branch names and refuses invalid ref path segments", async () => {
		assert.equal(isValidBranchName("main"), true);
		assert.equal(isValidBranchName("sync/device-1"), true);
		assert.equal(isValidBranchName(""), false);
		assert.equal(isValidBranchName("/main"), false);
		assert.equal(isValidBranchName("main/"), false);
		assert.equal(isValidBranchName("a//b"), false);
		assert.equal(isValidBranchName("a..b"), false);
		assert.equal(isValidBranchName("bad branch"), false);

		const res = await testGithubConnection({ ...TEST_CONFIG, branch: "bad..branch" });
		assert.equal(res.ok, false);
		assert.match(res.message, /invalid branch/i);
	});

	it("never deletes a previously synced file from GitHub when it is in skippedPaths (e.g. >95 MB)", async () => {
		const dir = makeTempDir();
		const origLstatSync = fs.lstatSync;
		try {
			const bigContent = '{"id":"big"}';
			const bigSha = gitBlobSha(Buffer.from(bigContent));
			const smallNew = '{"id":"small"}';
			writeFile(dir, "chats/big.json", bigContent);
			writeFile(dir, "chats/small.json", smallNew);

			const mock = createMockGithub({
				initialFiles: {
					[SYNC_METADATA_PATH]: JSON.stringify(buildLocalRepoMetadata()),
					"chats/big.json": bigContent,
				},
			});

			writeSyncState(
				{
					lastSyncedCommitSha: mock.state.headSha,
					files: { "chats/big.json": bigSha },
					lastSyncedAt: "2026-01-01T00:00:00.000Z",
					pendingPush: true,
					lastError: null,
					lastStatus: "unsynced",
					conflicts: [],
					warnings: [],
				},
				dir,
			);

			const bigAbs = path.resolve(path.join(dir, "chats", "big.json"));
			(fs as { lstatSync: typeof fs.lstatSync }).lstatSync = ((p: fs.PathLike, opts?: fs.StatSyncOptions) => {
				const stat = origLstatSync.call(fs, p, opts as never);
				if (path.resolve(String(p)) === bigAbs) {
					return Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, {
						size: MAX_SYNC_FILE_BYTES + 1,
						isFile: () => true,
						isSymbolicLink: () => false,
						isDirectory: () => false,
					});
				}
				return stat;
			}) as typeof fs.lstatSync;

			const res = await runSync({ dataDir: dir, configOverride: TEST_CONFIG, fetchImpl: mock.fetchImpl });
			assert.equal(res.ok, true);
			assert.equal(res.action, "pushed");

			const headFiles = getHeadFileMap(mock.state);
			assert.equal(headFiles["chats/big.json"], bigContent, "skipped oversized file must NOT be deleted on remote");
			assert.equal(headFiles["chats/small.json"], smallNew);
			assert.equal(readSyncState(dir).files["chats/big.json"], bigSha, "skipped file SHA must remain tracked");
			assert.equal(isLocalDirty(dir), false, "skipped oversized file must not leave local perpetually dirty");
			const headBeforeSecondSync = mock.state.headSha;
			const res2 = await runSync({ dataDir: dir, configOverride: TEST_CONFIG, fetchImpl: mock.fetchImpl });
			assert.equal(res2.ok, true);
			assert.equal(res2.action, "noop");
			assert.equal(mock.state.headSha, headBeforeSecondSync, "follow-up sync must not push empty commits");
		} finally {
			(fs as { lstatSync: typeof fs.lstatSync }).lstatSync = origLstatSync;
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
