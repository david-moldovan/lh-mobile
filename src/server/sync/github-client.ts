/**
 * Pure Node `fetch` client for GitHub's REST / Git Data API + Contents API.
 * No external `git` CLI dependency.
 *
 * Safety guards:
 * - Refuses public repositories (`private !== true`).
 * - Always updates refs with `force: false`.
 * - Enforces both per-request initial-response timeout (fast offline failure)
 *   and overall sync deadline.
 * - Uses singular `/git/ref/heads/{branch}` for GET and plural
 *   `/git/refs/heads/{branch}` for PATCH.
 */

import { SYNC_METADATA_PATH, type SyncRepoMetadata, type SyncTestResult } from "./types.ts";

const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";
const DEFAULT_CONNECT_TIMEOUT_MS = 5_000;
const DEFAULT_TOTAL_TIMEOUT_MS = 60_000;

export type GithubApiErrorCode =
	| "empty-repo"
	| "branch-not-found"
	| "public-repo"
	| "unauthorized"
	| "forbidden"
	| "truncated-tree"
	| "ref-conflict"
	| "rate-limit"
	| "network"
	| "invalid-repo";

export class GithubApiError extends Error {
	status: number;
	isOffline: boolean;
	code?: GithubApiErrorCode;

	constructor(
		message: string,
		options: { status?: number; isOffline?: boolean; code?: GithubApiErrorCode; cause?: unknown } = {},
	) {
		super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
		this.name = "GithubApiError";
		this.status = options.status ?? 0;
		this.isOffline = options.isOffline ?? false;
		this.code = options.code;
	}
}

export interface GithubClientOptions {
	repo: string; // "owner/name"
	branch: string;
	pat: string;
	fetchImpl?: typeof fetch;
	connectTimeoutMs?: number; // default 5000 (initial response timeout)
	totalTimeoutMs?: number; // default 60000
}

export interface GithubRepoInfo {
	fullName: string;
	isPrivate: boolean;
	canPush: boolean;
	defaultBranch: string;
}

export type GithubBranchRefResult =
	| { kind: "empty" }
	| { kind: "exists"; sha: string };

export interface GithubCommitInfo {
	sha: string;
	treeSha: string;
	parents: string[];
}

export interface GithubTreeEntry {
	sha: string;
	mode: string;
	size?: number;
}

export interface GithubTreeResult {
	truncated: boolean;
	entries: Map<string, GithubTreeEntry>;
	blobPaths: Set<string>;
}

export interface GithubTreeWriteItem {
	path: string;
	mode: "100644";
	type: "blob";
	sha: string | null;
}

export interface GithubSyncClient {
	readonly owner: string;
	readonly name: string;
	readonly repo: string;
	readonly branch: string;
	getRepoInfo(): Promise<GithubRepoInfo>;
	getBranchRef(): Promise<GithubBranchRefResult>;
	bootstrapEmptyRepo(metadata: SyncRepoMetadata): Promise<string>;
	getCommit(commitSha: string): Promise<GithubCommitInfo>;
	getTreeRecursive(treeSha: string): Promise<GithubTreeResult>;
	createBlob(buf: Buffer): Promise<string>;
	getBlob(sha: string): Promise<Buffer>;
	createTree(baseTreeSha: string, items: GithubTreeWriteItem[]): Promise<string>;
	createCommit(message: string, treeSha: string, parentShas: string[]): Promise<string>;
	updateBranchRef(commitSha: string): Promise<string>;
}

const OWNER_REPO_SEGMENT = /^[A-Za-z0-9._-]+$/;

/** Validate a Git branch name for safe use in GitHub REST API ref paths. */
export function isValidBranchName(branch: string): boolean {
	if (!branch || branch.trim() !== branch) return false;
	if (branch.startsWith("/") || branch.endsWith("/")) return false;
	if (branch.includes("//") || branch.includes("..")) return false;
	if (/[\s\x00-\x1f\x7f]/.test(branch)) return false;
	return true;
}

export function parseOwnerRepo(repo: string): { owner: string; name: string } | null {
	const trimmed = repo.trim().replace(/^\/+|\/+$/g, "");
	const parts = trimmed.split("/");
	if (parts.length !== 2) return null;
	const owner = parts[0]?.trim() ?? "";
	const rawName = parts[1]?.trim() ?? "";
	const name = rawName.endsWith(".git") ? rawName.slice(0, -4) : rawName;
	if (!owner || !name) return null;
	if (owner === "." || owner === ".." || name === "." || name === "..") return null;
	if (!OWNER_REPO_SEGMENT.test(owner) || !OWNER_REPO_SEGMENT.test(name)) return null;
	return { owner, name };
}

function encodeRefPath(branch: string): string {
	return branch
		.split("/")
		.map((segment) => encodeURIComponent(segment))
		.join("/");
}

function encodeContentPath(relPath: string): string {
	return relPath
		.split("/")
		.map((segment) => encodeURIComponent(segment))
		.join("/");
}

function isAbortError(err: unknown): boolean {
	if (!err || typeof err !== "object") return false;
	const name = (err as { name?: unknown }).name;
	return name === "AbortError" || name === "TimeoutError";
}

function errorMessageFromResponse(status: number, bodyText: string): string {
	if (bodyText) {
		try {
			const parsed = JSON.parse(bodyText) as { message?: unknown };
			if (typeof parsed.message === "string" && parsed.message.trim()) {
				return parsed.message.trim();
			}
		} catch {
			// Fall through to status summary.
		}
	}
	return `GitHub API returned HTTP ${status}`;
}

export async function mapWithConcurrency<T, R>(
	items: readonly T[],
	limit: number,
	fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
	if (items.length === 0) return [];
	const concurrency = Math.max(1, Math.min(limit, items.length));
	const results = new Array<R>(items.length);
	let nextIndex = 0;

	async function worker(): Promise<void> {
		for (;;) {
			const current = nextIndex;
			nextIndex += 1;
			if (current >= items.length) return;
			results[current] = await fn(items[current]!, current);
		}
	}

	await Promise.all(Array.from({ length: concurrency }, () => worker()));
	return results;
}

export function createGithubClient(opts: GithubClientOptions): GithubSyncClient {
	const parsed = parseOwnerRepo(opts.repo);
	if (!parsed) {
		throw new GithubApiError(`Invalid GitHub repository "${opts.repo}". Use "owner/name".`, {
			code: "invalid-repo",
		});
	}
	const { owner, name } = parsed;
	const repoSlug = `${owner}/${name}`;
	const branch = opts.branch.trim() || "main";
	if (!isValidBranchName(branch)) {
		throw new GithubApiError(`Invalid GitHub branch name "${opts.branch}".`, {
			code: "invalid-repo",
		});
	}
	const pat = opts.pat.trim();
	const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
	const connectTimeoutMs = opts.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
	const totalTimeoutMs = opts.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS;
	const deadline = Date.now() + totalTimeoutMs;

	const baseHeaders: Record<string, string> = {
		Authorization: `Bearer ${pat}`,
		Accept: "application/vnd.github+json",
		"X-GitHub-Api-Version": GITHUB_API_VERSION,
		"User-Agent": "LearnHarness-Sync",
	};

	async function requestRaw(
		method: string,
		apiPath: string,
		init: { body?: unknown; extraHeaders?: Record<string, string> } = {},
	): Promise<{ status: number; headers: Headers; bodyText: string }> {
		const remainingTotal = deadline - Date.now();
		if (remainingTotal <= 0) {
			throw new GithubApiError(`GitHub sync timed out after ${totalTimeoutMs}ms.`, {
				isOffline: true,
				code: "network",
			});
		}

		const controller = new AbortController();
		// Fast-fail connect timeout applies only to bodyless GET requests;
		// write requests (POST/PUT/PATCH) may spend >5s uploading multi-MB blobs.
		const headerTimeoutMs = method === "GET" ? Math.min(connectTimeoutMs, remainingTotal) : remainingTotal;
		let timedOutKind: "connect" | "total" | null = null;

		const connectTimer = setTimeout(() => {
			timedOutKind = method === "GET" ? "connect" : "total";
			controller.abort();
		}, headerTimeoutMs);

		const headers: Record<string, string> = {
			...baseHeaders,
			...init.extraHeaders,
		};
		let body: string | undefined;
		if (init.body !== undefined) {
			headers["Content-Type"] = "application/json";
			body = JSON.stringify(init.body);
		}

		let res: Response;
		try {
			res = await fetchImpl(`${GITHUB_API_BASE}${apiPath}`, {
				method,
				headers,
				body,
				signal: controller.signal,
				cache: "no-store",
			});
		} catch (err) {
			clearTimeout(connectTimer);
			if (timedOutKind === "connect" || isAbortError(err)) {
				throw new GithubApiError(
					`Unable to reach GitHub (timed out after ${headerTimeoutMs}ms).`,
					{ isOffline: true, code: "network", cause: err },
				);
			}
			const msg = err instanceof Error ? err.message : String(err);
			throw new GithubApiError(`Network error contacting GitHub: ${msg}`, {
				isOffline: true,
				code: "network",
				cause: err,
			});
		}

		clearTimeout(connectTimer);

		const remainingBodyMs = deadline - Date.now();
		if (remainingBodyMs <= 0) {
			controller.abort();
			throw new GithubApiError(`GitHub sync timed out after ${totalTimeoutMs}ms.`, {
				isOffline: true,
				code: "network",
			});
		}

		const bodyTimer = setTimeout(() => {
			timedOutKind = "total";
			controller.abort();
		}, remainingBodyMs);

		let bodyText: string;
		try {
			bodyText = await res.text();
		} catch (err) {
			clearTimeout(bodyTimer);
			if (timedOutKind === "total" || isAbortError(err)) {
				throw new GithubApiError(`GitHub response timed out after ${totalTimeoutMs}ms.`, {
					isOffline: true,
					code: "network",
					cause: err,
				});
			}
			const msg = err instanceof Error ? err.message : String(err);
			throw new GithubApiError(`Network error reading GitHub response: ${msg}`, {
				isOffline: true,
				code: "network",
				cause: err,
			});
		}

		clearTimeout(bodyTimer);
		return { status: res.status, headers: res.headers, bodyText };
	}

	function throwForHttpError(status: number, headers: Headers, bodyText: string): never {
		const message = errorMessageFromResponse(status, bodyText);
		if (status === 401) {
			throw new GithubApiError(`GitHub authentication failed (401): ${message}`, {
				status,
				code: "unauthorized",
			});
		}
		if (status === 429) {
			throw new GithubApiError(`GitHub rate limit exceeded (429): ${message}`, {
				status,
				code: "rate-limit",
			});
		}
		if (status === 403) {
			const remaining = headers.get("x-ratelimit-remaining");
			if (remaining === "0" || /rate limit/i.test(message)) {
				throw new GithubApiError(`GitHub rate limit exceeded (403): ${message}`, {
					status,
					code: "rate-limit",
				});
			}
			throw new GithubApiError(`GitHub access denied (403): ${message}`, {
				status,
				code: "forbidden",
			});
		}
		throw new GithubApiError(message, { status });
	}

	async function requestJson<T>(
		method: string,
		apiPath: string,
		init: { body?: unknown; extraHeaders?: Record<string, string> } = {},
	): Promise<T> {
		const { status, headers, bodyText } = await requestRaw(method, apiPath, init);
		if (status < 200 || status >= 300) {
			throwForHttpError(status, headers, bodyText);
		}
		if (!bodyText) return {} as T;
		return JSON.parse(bodyText) as T;
	}

	return {
		owner,
		name,
		repo: repoSlug,
		branch,

		async getRepoInfo(): Promise<GithubRepoInfo> {
			const data = await requestJson<{
				full_name?: string;
				private?: boolean;
				permissions?: { push?: boolean };
				default_branch?: string;
			}>("GET", `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`);

			if (data.private !== true) {
				throw new GithubApiError(
					`Refusing to sync to public repository "${repoSlug}". Only private GitHub repositories are allowed.`,
					{ status: 403, code: "public-repo" },
				);
			}

			return {
				fullName: data.full_name ?? repoSlug,
				isPrivate: true,
				canPush: data.permissions?.push !== false,
				defaultBranch: data.default_branch ?? "main",
			};
		},

		async getBranchRef(): Promise<GithubBranchRefResult> {
			const encodedBranch = encodeRefPath(branch);
			const { status, headers, bodyText } = await requestRaw(
				"GET",
				`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/ref/heads/${encodedBranch}`,
				{ extraHeaders: { "Cache-Control": "no-cache" } },
			);

			if (status === 409) {
				return { kind: "empty" };
			}
			if (status === 404) {
				throw new GithubApiError(`Branch \`${branch}\` not found in \`${repoSlug}\`.`, {
					status: 404,
					code: "branch-not-found",
				});
			}
			if (status < 200 || status >= 300) {
				throwForHttpError(status, headers, bodyText);
			}

			const data = JSON.parse(bodyText) as { object?: { sha?: string } };
			const sha = data.object?.sha;
			if (!sha) {
				throw new GithubApiError(`Malformed GitHub ref response for branch \`${branch}\`.`, {
					status,
				});
			}
			return { kind: "exists", sha };
		},

		async bootstrapEmptyRepo(metadata: SyncRepoMetadata): Promise<string> {
			const content = Buffer.from(`${JSON.stringify(metadata, null, 2)}\n`, "utf-8").toString("base64");
			const payload: Record<string, unknown> = {
				message: "Initialize LearnHarness sync",
				content,
			};
			if (branch) {
				payload.branch = branch;
			}
			const data = await requestJson<{ commit?: { sha?: string } }>(
				"PUT",
				`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contents/${encodeContentPath(SYNC_METADATA_PATH)}`,
				{ body: payload },
			);
			const commitSha = data.commit?.sha;
			if (!commitSha) {
				throw new GithubApiError("GitHub did not return a commit SHA when initializing the repository.");
			}
			return commitSha;
		},

		async getCommit(commitSha: string): Promise<GithubCommitInfo> {
			const data = await requestJson<{
				sha?: string;
				tree?: { sha?: string };
				parents?: Array<{ sha?: string }>;
			}>(
				"GET",
				`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/commits/${encodeURIComponent(commitSha)}`,
			);
			if (!data.tree?.sha) {
				throw new GithubApiError(`Malformed GitHub commit response for ${commitSha}.`);
			}
			return {
				sha: data.sha ?? commitSha,
				treeSha: data.tree.sha,
				parents: (data.parents ?? [])
					.map((p) => p.sha)
					.filter((s): s is string => typeof s === "string" && s.length > 0),
			};
		},

		async getTreeRecursive(treeSha: string): Promise<GithubTreeResult> {
			const data = await requestJson<{
				truncated?: boolean;
				tree?: Array<{
					path?: string;
					mode?: string;
					type?: string;
					sha?: string;
					size?: number;
				}>;
			}>(
				"GET",
				`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`,
			);

			const entries = new Map<string, GithubTreeEntry>();
			const blobPaths = new Set<string>();
			for (const item of data.tree ?? []) {
				if (!item.path || !item.sha || !item.mode) continue;
				if (item.type !== "blob") continue;
				if (item.mode === "120000" || item.mode === "160000") continue;
				entries.set(item.path, {
					sha: item.sha,
					mode: item.mode,
					size: typeof item.size === "number" ? item.size : undefined,
				});
				blobPaths.add(item.path);
			}

			return {
				truncated: Boolean(data.truncated),
				entries,
				blobPaths,
			};
		},

		async createBlob(buf: Buffer): Promise<string> {
			const data = await requestJson<{ sha?: string }>(
				"POST",
				`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/blobs`,
				{
					body: {
						content: buf.toString("base64"),
						encoding: "base64",
					},
				},
			);
			if (!data.sha) {
				throw new GithubApiError("GitHub did not return a SHA when creating a blob.");
			}
			return data.sha;
		},

		async getBlob(sha: string): Promise<Buffer> {
			const data = await requestJson<{ content?: string; encoding?: string }>(
				"GET",
				`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/blobs/${encodeURIComponent(sha)}`,
			);
			if (typeof data.content !== "string") {
				throw new GithubApiError(`GitHub returned empty content for blob ${sha}.`);
			}
			if (data.encoding && data.encoding !== "base64") {
				return Buffer.from(data.content, "utf-8");
			}
			return Buffer.from(data.content.replace(/\s+/g, ""), "base64");
		},

		async createTree(baseTreeSha: string, items: GithubTreeWriteItem[]): Promise<string> {
			const data = await requestJson<{ sha?: string }>(
				"POST",
				`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/trees`,
				{
					body: {
						base_tree: baseTreeSha,
						tree: items,
					},
				},
			);
			if (!data.sha) {
				throw new GithubApiError("GitHub did not return a SHA when creating a tree.");
			}
			return data.sha;
		},

		async createCommit(message: string, treeSha: string, parentShas: string[]): Promise<string> {
			const data = await requestJson<{ sha?: string }>(
				"POST",
				`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/commits`,
				{
					body: {
						message,
						tree: treeSha,
						parents: parentShas,
					},
				},
			);
			if (!data.sha) {
				throw new GithubApiError("GitHub did not return a SHA when creating a commit.");
			}
			return data.sha;
		},

		async updateBranchRef(commitSha: string): Promise<string> {
			const encodedBranch = encodeRefPath(branch);
			const { status, headers, bodyText } = await requestRaw(
				"PATCH",
				`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/refs/heads/${encodedBranch}`,
				{
					body: {
						sha: commitSha,
						force: false,
					},
				},
			);
			if (status === 422) {
				const message = errorMessageFromResponse(status, bodyText);
				throw new GithubApiError(
					`Remote branch \`${branch}\` changed during sync (non-fast-forward): ${message}`,
					{ status: 422, code: "ref-conflict" },
				);
			}
			if (status < 200 || status >= 300) {
				throwForHttpError(status, headers, bodyText);
			}
			const data = JSON.parse(bodyText) as { object?: { sha?: string } };
			return data.object?.sha ?? commitSha;
		},
	};
}

export async function testGithubConnection(opts: GithubClientOptions): Promise<SyncTestResult> {
	const parsed = parseOwnerRepo(opts.repo);
	if (!parsed) {
		return {
			ok: false,
			message: `Invalid repository "${opts.repo}". Expected "owner/name".`,
		};
	}

	if (!opts.pat.trim()) {
		return {
			ok: false,
			message: "GitHub Personal Access Token is required.",
		};
	}

	const branch = opts.branch.trim() || "main";
	if (!isValidBranchName(branch)) {
		return {
			ok: false,
			message: `Invalid branch name "${opts.branch}".`,
		};
	}

	let client: GithubSyncClient;
	try {
		client = createGithubClient(opts);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return { ok: false, message: msg };
	}

	try {
		const repoInfo = await client.getRepoInfo();
		if (!repoInfo.canPush) {
			return {
				ok: false,
				isPrivate: repoInfo.isPrivate,
				canPush: false,
				message: `Token does not have push permission for "${client.repo}".`,
			};
		}

		const ref = await client.getBranchRef();
		if (ref.kind === "empty") {
			return {
				ok: true,
				emptyRepo: true,
				isPrivate: true,
				canPush: true,
				message: "Connected — empty private repository is ready to bootstrap on first sync.",
			};
		}

		return {
			ok: true,
			branchExists: true,
			isPrivate: true,
			canPush: true,
			message: `Connected to private repository ${client.repo} (${client.branch}).`,
		};
	} catch (err) {
		if (err instanceof GithubApiError) {
			return {
				ok: false,
				isPrivate: err.code === "public-repo" ? false : undefined,
				message: err.message,
			};
		}
		return {
			ok: false,
			message: err instanceof Error ? err.message : String(err),
		};
	}
}
