/**
 * JobStore — the fs JSON adapter: one file per background sub-agent job in
 * data/jobs/ (contracts.ts "THE ASYNC PROTOCOL"). Keyed by toolCallId for
 * dedup: the chat-handler spawn hook never creates two jobs for the same
 * tool part. Implements core/ports.ts JobStore. Idioms: sync fs, id-guarded
 * filenames, JSON with tab indentation. Writes are small and rare (activity
 * line updates); read-modify-write sections contain no awaits. Plugin-linked
 * jobs require atomic replacement before linkage is acknowledged. Native jobs
 * retain the Windows held-file compatibility fallback (owner integration q22).
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import { emit } from "../core/events.ts";
import type { JobStore } from "../core/ports.ts";
import type { CreateJobInit, JobPatch } from "../core/ports.ts";
import type { DispatchJobStatus, JobRecord } from "../core/contracts.ts";
import { removeLeftoverTemps, writeFileAtomicSync } from "./atomic-write.ts";

/** Background jobs (data/jobs). Not in config.ts PATHS (orchestrator-owned). */
const JOBS_DIR = path.join(/* turbopackIgnore: true */ PATHS.data, "jobs");

function jobFile(id: string): string {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Invalid job id: ${id}`);
	return path.join(/* turbopackIgnore: true */ JOBS_DIR, `${id}.json`);
}

interface CachedJobEntry {
	sig: string;
	chatId: string;
	status: JobRecord["status"];
	deliveryStatus: string | undefined;
	updatedAt: string;
	dispatchStatus: DispatchJobStatus;
}

interface JobIndexCache {
	dir: string;
	entries: Map<string, CachedJobEntry>;
	byChat: Map<string, Set<string>>;
	activeIds: Set<string>;
}

interface JobStoreGlobal {
	__lhJobIndexCache?: JobIndexCache;
}

function indexCache(): JobIndexCache {
	const g = globalThis as typeof globalThis & JobStoreGlobal;
	if (!g.__lhJobIndexCache || g.__lhJobIndexCache.dir !== JOBS_DIR) {
		g.__lhJobIndexCache = {
			dir: JOBS_DIR,
			entries: new Map(),
			byChat: new Map(),
			activeIds: new Set(),
		};
	}
	return g.__lhJobIndexCache;
}

function statSig(stat: fs.Stats): string {
	return `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:${stat.ino}`;
}

function toDispatchStatus(job: JobRecord): DispatchJobStatus {
	return {
		id: job.id,
		kind: job.kind,
		toolCallId: job.toolCallId,
		status: job.status,
		activity: job.activity,
		createdAt: job.createdAt,
		error: job.error,
		plugin: job.plugin ? { label: job.plugin.label, toolName: job.plugin.toolName } : undefined,
	};
}

function removeFromIndex(cache: JobIndexCache, id: string): void {
	const prev = cache.entries.get(id);
	if (!prev) return;
	cache.entries.delete(id);
	const chatSet = cache.byChat.get(prev.chatId);
	if (chatSet) {
		chatSet.delete(id);
		if (chatSet.size === 0) cache.byChat.delete(prev.chatId);
	}
	cache.activeIds.delete(id);
}

function upsertIndex(cache: JobIndexCache, job: JobRecord, sig: string): void {
	const prev = cache.entries.get(job.id);
	if (prev && prev.chatId !== job.chatId) {
		removeFromIndex(cache, job.id);
	}
	const entry: CachedJobEntry = {
		sig,
		chatId: job.chatId,
		status: job.status,
		deliveryStatus: job.delivery?.status,
		updatedAt: job.updatedAt,
		dispatchStatus: toDispatchStatus(job),
	};
	cache.entries.set(job.id, entry);
	let chatSet = cache.byChat.get(job.chatId);
	if (!chatSet) {
		chatSet = new Set();
		cache.byChat.set(job.chatId, chatSet);
	}
	chatSet.add(job.id);
	if (job.status === "running" || job.delivery?.status === "pending") {
		cache.activeIds.add(job.id);
	} else {
		cache.activeIds.delete(job.id);
	}
}

function syncIndex(): JobIndexCache {
	const cache = indexCache();
	let files: string[];
	try {
		files = fs.readdirSync(/* turbopackIgnore: true */ JOBS_DIR);
	} catch {
		fs.mkdirSync(JOBS_DIR, { recursive: true });
		cache.entries.clear();
		cache.byChat.clear();
		cache.activeIds.clear();
		return cache;
	}
	const seen = new Set<string>();
	for (const f of files) {
		if (!f.endsWith(".json")) continue;
		const id = f.slice(0, -5);
		if (!/^[A-Za-z0-9_-]+$/.test(id)) continue;
		seen.add(id);
		let sig: string;
		try {
			sig = statSig(fs.statSync(/* turbopackIgnore: true */ jobFile(id)));
		} catch {
			removeFromIndex(cache, id);
			continue;
		}
		const existing = cache.entries.get(id);
		if (existing && existing.sig === sig) continue;
		const job = getJob(id);
		if (job) {
			upsertIndex(cache, job, sig);
		} else {
			removeFromIndex(cache, id);
		}
	}
	for (const id of [...cache.entries.keys()]) {
		if (!seen.has(id)) removeFromIndex(cache, id);
	}
	return cache;
}

/** Use the shared retry/cleanup law, but never truncate a plugin-linked job.
 * Metadata also makes a builtin job strict: accepted plugin linkage must stay
 * readable even when its worker is native. A malformed/missing plugin identity
 * cannot grant plugin-kind jobs permission to fall back in place. */
function writeJob(record: JobRecord): void {
	const strict = record.kind === "plugin" || record.plugin !== undefined;
	const filePath = jobFile(record.id);
	writeFileAtomicSync(filePath, JSON.stringify(record, null, "\t"), {
		allowInPlaceFallback: !strict,
		...(strict ? { mode: 0o600 } : {}),
	});
	if (strict && process.platform !== "win32") {
		const directory = fs.openSync(JOBS_DIR, "r");
		try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
	}
	try {
		upsertIndex(indexCache(), record, statSig(fs.statSync(/* turbopackIgnore: true */ filePath)));
	} catch {
		removeFromIndex(indexCache(), record.id);
	}
}

/** Writes announce on the events channel AFTER the write lands (the
 *  notify-after-write law, beginTurn precedent) — jobs-changed is what
 *  retires the view's interval poll (push S4, 2026-10-02): dispatch cards,
 *  progress lines, settles, and aborts all surface as one fetch. */
function createJob(init: CreateJobInit): JobRecord {
	const now = new Date().toISOString();
	const record: JobRecord = {
		id: `job_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`,
		kind: init.kind,
		chatId: init.chatId,
		toolCallId: init.toolCallId,
		...(init.input !== undefined ? { input: init.input } : {}),
		status: "running",
		activity: init.activity ?? "starting",
		createdAt: now,
		updatedAt: now,
		...(init.plugin ? { plugin: init.plugin } : {}),
	};
	fs.mkdirSync(JOBS_DIR, { recursive: true });
	writeJob(record);
	emit("jobs-changed", { chatId: init.chatId });
	return record;
}

function getJob(id: string): JobRecord | null {
	try {
		return JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ jobFile(id), "utf-8")) as JobRecord;
	} catch {
		return null;
	}
}

/** Merge a partial patch into the record (identity fields are immutable).
 *  An explicit patch.updatedAt is honored (tests pin deterministic order);
 *  otherwise the merge bumps it to now. */
function updateJob(id: string, patch: JobPatch): JobRecord | null {
	const record = getJob(id);
	if (!record) return null;
	const next: JobRecord = { ...record, ...patch, updatedAt: patch.updatedAt ?? new Date().toISOString() };
	writeJob(next);
	// EVERY write, not just status flips: progress-line updates must reach
	// the dispatch cards (the view debounces the fetch bursts). A missing id
	// wrote nothing and stays silent.
	emit("jobs-changed", { chatId: next.chatId });
	return next;
}

/** All jobs for a chat, newest activity first. */
function listJobs(chatId: string): JobRecord[] {
	try {
		const cache = syncIndex();
		const ids = cache.byChat.get(chatId);
		if (!ids || ids.size === 0) return [];
		const out: JobRecord[] = [];
		for (const id of ids) {
			const job = getJob(id);
			if (job && job.chatId === chatId) out.push(job);
		}
		return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
	} catch {
		return [];
	}
}

/** Lightweight dispatch statuses for a chat, newest activity first (zero body reads on warm cache). */
function listDispatchStatuses(chatId: string): DispatchJobStatus[] {
	try {
		const cache = syncIndex();
		const ids = cache.byChat.get(chatId);
		if (!ids || ids.size === 0) return [];
		const matched: CachedJobEntry[] = [];
		for (const id of ids) {
			const entry = cache.entries.get(id);
			if (entry && entry.chatId === chatId) matched.push(entry);
		}
		matched.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
		return matched.map((e) => e.dispatchStatus);
	} catch {
		return [];
	}
}

/** Running or pending-delivery jobs across all chats (reads only active files). */
function listActiveOrPendingJobs(): JobRecord[] {
	try {
		const cache = syncIndex();
		if (cache.activeIds.size === 0) return [];
		const out: JobRecord[] = [];
		for (const id of cache.activeIds) {
			const job = getJob(id);
			if (job && (job.status === "running" || job.delivery?.status === "pending")) out.push(job);
		}
		return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
	} catch {
		return [];
	}
}

/** Running jobs across all chats (reads only running files). */
function listRunningJobs(): JobRecord[] {
	try {
		const cache = syncIndex();
		if (cache.activeIds.size === 0) return [];
		const out: JobRecord[] = [];
		for (const id of cache.activeIds) {
			const entry = cache.entries.get(id);
			if (!entry || entry.status !== "running") continue;
			const job = getJob(id);
			if (job && job.status === "running") out.push(job);
		}
		return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
	} catch {
		return [];
	}
}

/** The job fulfilling a given tool part, if any (spawn-hook dedup). */
function findJobByToolCallId(chatId: string, toolCallId: string): JobRecord | null {
	try {
		const cache = syncIndex();
		const ids = cache.byChat.get(chatId);
		if (!ids || ids.size === 0) return null;
		for (const id of ids) {
			const entry = cache.entries.get(id);
			if (entry && entry.dispatchStatus.toolCallId === toolCallId) {
				return getJob(id);
			}
		}
		return null;
	} catch {
		return null;
	}
}

/** Delete every job record file for a chat (session-deletion wave 6) —
 *  running or finished, they are the chat's records and die with it.
 *  Returns how many files were removed. The deletion route refuses while
 *  jobs are still running, so every record here is terminal. */
function deleteJobsForChat(chatId: string): number {
	let removed = 0;
	const cache = syncIndex();
	const ids = [...(cache.byChat.get(chatId) ?? [])];
	for (const id of ids) {
		try {
			fs.unlinkSync(jobFile(id));
			removeLeftoverTemps(jobFile(id));
			removeFromIndex(cache, id);
			removed++;
		} catch {
			removeFromIndex(cache, id);
			/* already gone — the count is best-effort truth */
		}
	}
	// Only when something actually died — a zero-file delete wrote nothing
	// (the endTurn present-entry law).
	if (removed > 0) emit("jobs-changed", { chatId });
	return removed;
}

export const jobStore: JobStore = {
	createJob,
	getJob,
	updateJob,
	listJobs,
	listDispatchStatuses,
	listActiveOrPendingJobs,
	listRunningJobs,
	findJobByToolCallId,
	deleteJobsForChat,
};
