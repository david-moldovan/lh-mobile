/**
 * Conflict backup & 3-way merge helpers for GitHub App Data Sync.
 *
 * - Conflicting non-ledger files are backed up verbatim to
 *   `<dataDir>/sync-conflicts/<safeTimestamp>/<relPath>` before applying remote.
 * - `graph/*.jsonl` ledgers use a 3-way line-set merge:
 *   `(local ∩ remote) ∪ (local \ base) ∪ (remote \ base)`
 *   plus provenance pruning strictly for chats/sources deleted *in this divergence*
 *   so historical `preserve-graph` nodes are never touched.
 */

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { SYNC_CONFLICTS_DIRNAME, type SyncConflictEntry } from "./types.ts";

function toSafeTimestamp(timestamp: string): string {
	return timestamp.replace(/:/g, "-");
}

const RENAME_RETRY_MS = 100;
const RETRY_WAIT = new Int32Array(new SharedArrayBuffer(4));

function isSharingViolation(err: unknown): boolean {
	const code = (err as NodeJS.ErrnoException | undefined)?.code;
	return code === "EPERM" || code === "EACCES" || code === "EBUSY";
}

function sleepSync(ms: number): void {
	Atomics.wait(RETRY_WAIT, 0, 0, ms);
}

/**
 * Binary-safe atomic file write (temp file + fsync + rename).
 * Retries Windows sharing violations (`EPERM`/`EACCES`/`EBUSY`) for ~100ms,
 * then falls back to an in-place non-symlink overwrite if still held.
 */
export function writeBufferAtomicSync(file: string, buf: Buffer): void {
	const dir = path.dirname(file);
	fs.mkdirSync(dir, { recursive: true });
	const tmp = `${file}.tmp-${randomUUID()}`;
	let wroteTemp = false;
	try {
		const fd = fs.openSync(tmp, "wx", 0o666);
		wroteTemp = true;
		try {
			fs.writeFileSync(fd, buf);
			fs.fsyncSync(fd);
		} finally {
			fs.closeSync(fd);
		}

		const deadline = Date.now() + RENAME_RETRY_MS;
		for (;;) {
			try {
				fs.renameSync(tmp, file);
				return;
			} catch (err) {
				if (!isSharingViolation(err)) throw err;
				if (Date.now() >= deadline) break;
				sleepSync(10);
			}
		}

		// Still held by another process: only overwrite in place if target is not a symlink.
		try {
			if (fs.lstatSync(file).isSymbolicLink()) {
				throw new Error(`Refusing in-place fallback write through symlink: ${file}`);
			}
		} catch (statErr) {
			if ((statErr as NodeJS.ErrnoException).code !== "ENOENT") throw statErr;
		}
		const targetFd = fs.openSync(file, "w");
		try {
			fs.writeFileSync(targetFd, buf);
		} finally {
			fs.closeSync(targetFd);
		}
		try {
			fs.unlinkSync(tmp);
		} catch {
			// Ignore cleanup failure.
		}
	} catch (err) {
		if (wroteTemp) {
			try {
				fs.unlinkSync(tmp);
			} catch {
				// Ignore cleanup failure.
			}
		}
		throw err;
	}
}

/**
 * Back up a skipped/oversized local file into `sync-conflicts/` using
 * `fs.copyFileSync` so >95 MB files are never loaded into RAM.
 */
export function backupLocalFileByCopy(
	dataDir: string,
	relPath: string,
	timestamp: string,
	reason: "first-attach" | "divergence",
): SyncConflictEntry {
	const safeTimestamp = toSafeTimestamp(timestamp);
	const backupRelPath = `${SYNC_CONFLICTS_DIRNAME}/${safeTimestamp}/${relPath}`;
	const srcPath = path.join(dataDir, ...relPath.split("/"));
	const destPath = path.join(dataDir, ...backupRelPath.split("/"));
	fs.mkdirSync(path.dirname(destPath), { recursive: true });
	fs.copyFileSync(srcPath, destPath);
	return {
		path: relPath,
		backupPath: backupRelPath,
		timestamp,
		reason,
	};
}

function splitJsonlLines(content: string): string[] {
	const normalized = content.replace(/\r\n/g, "\n");
	const lines = normalized.split("\n");
	// Ignore trailing empty line produced by final newline.
	while (lines.length > 0 && lines[lines.length - 1] === "") {
		lines.pop();
	}
	return lines.filter((line) => line.length > 0);
}

/**
 * Write `localBuf` atomically to `<dataDir>/sync-conflicts/<safeTimestamp>/<relPath>`.
 * Replaces `:` with `-` in the timestamp segment for Windows filesystem compatibility.
 */
export function backupConflictingLocalFile(
	dataDir: string,
	relPath: string,
	localBuf: Buffer,
	timestamp: string,
	reason: "first-attach" | "divergence",
): SyncConflictEntry {
	const safeTimestamp = toSafeTimestamp(timestamp);
	const backupRelPath = `${SYNC_CONFLICTS_DIRNAME}/${safeTimestamp}/${relPath}`;
	const absPath = path.join(dataDir, ...backupRelPath.split("/"));
	writeBufferAtomicSync(absPath, localBuf);
	return {
		path: relPath,
		backupPath: backupRelPath,
		timestamp,
		reason,
	};
}

function shouldPruneLine(line: string, deletedSourceIds: Set<string>): boolean {
	if (deletedSourceIds.size === 0) return false;
	let parsed: unknown;
	try {
		parsed = JSON.parse(line);
	} catch {
		return false;
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
	const obj = parsed as Record<string, unknown>;

	// sessions.jsonl / coverage.jsonl lines have top-level `chatId: string`.
	if (typeof obj.chatId === "string" && deletedSourceIds.has(obj.chatId)) {
		return true;
	}

	// nodes.jsonl / chains.jsonl lines have `provenance: Array<{ chatId: string; messageId: string }>`.
	if (Array.isArray(obj.provenance) && obj.provenance.length > 0) {
		const allDeleted = obj.provenance.every((entry) => {
			if (!entry || typeof entry !== "object") return false;
			const chatId = (entry as { chatId?: unknown }).chatId;
			return typeof chatId === "string" && deletedSourceIds.has(chatId);
		});
		if (allDeleted) return true;
	}

	return false;
}

/**
 * 3-way line-set merge for `graph/*.jsonl` ledgers.
 * Formula: `(local ∩ remote) ∪ (local \ base) ∪ (remote \ base)`
 * Preserves deterministic order: surviving remote lines first, then local-only lines.
 */
export function mergeGraphJsonlThreeWay(
	baseContent: string | null,
	localContent: string,
	remoteContent: string,
	deletedSourceIds: Set<string>,
): string {
	const baseLines = baseContent !== null ? splitJsonlLines(baseContent) : [];
	const localLines = splitJsonlLines(localContent);
	const remoteLines = splitJsonlLines(remoteContent);

	const baseSet = new Set(baseLines);
	const localSet = new Set(localLines);
	const remoteSet = new Set(remoteLines);

	const mergedSet = new Set<string>();
	for (const line of localSet) {
		if (remoteSet.has(line) || !baseSet.has(line)) {
			mergedSet.add(line);
		}
	}
	for (const line of remoteSet) {
		if (!baseSet.has(line)) {
			mergedSet.add(line);
		}
	}

	const emitted = new Set<string>();
	const resultLines: string[] = [];

	for (const line of remoteLines) {
		if (!mergedSet.has(line) || emitted.has(line)) continue;
		emitted.add(line);
		if (!shouldPruneLine(line, deletedSourceIds)) {
			resultLines.push(line);
		}
	}
	for (const line of localLines) {
		if (!mergedSet.has(line) || emitted.has(line)) continue;
		emitted.add(line);
		if (!shouldPruneLine(line, deletedSourceIds)) {
			resultLines.push(line);
		}
	}

	return resultLines.length > 0 ? `${resultLines.join("\n")}\n` : "";
}

function extractChatIdsFromPaths(paths: Iterable<string>): Set<string> {
	const ids = new Set<string>();
	for (const relPath of paths) {
		const match = /^chats\/([^/]+)\.json$/.exec(relPath);
		if (match?.[1]) ids.add(match[1]);
	}
	return ids;
}

function extractSourceIdsFromSourcesJson(jsonText: string | null | undefined): Set<string> {
	const ids = new Set<string>();
	if (!jsonText) return ids;
	let parsed: unknown;
	try {
		parsed = JSON.parse(jsonText);
	} catch {
		return ids;
	}
	if (!parsed || typeof parsed !== "object") return ids;

	if (Array.isArray(parsed)) {
		for (const item of parsed) {
			if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") {
				ids.add((item as { id: string }).id);
			}
		}
		return ids;
	}

	// Standard LearnHarness graph/sources.json is a map: { [sourceId]: NotesSource }.
	for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
		if (value && typeof value === "object" && typeof (value as { id?: unknown }).id === "string") {
			ids.add((value as { id: string }).id);
		} else if (key) {
			ids.add(key);
		}
	}
	return ids;
}

/**
 * Computes the set of chat IDs and source IDs deleted *in this divergence*:
 * present in base and absent after merge.
 */
export function extractDeletedSourceIdsForDivergence(
	basePaths: Iterable<string>,
	mergedPaths: Iterable<string>,
	baseSourcesJson: string | null,
	mergedSourcesJson: string | null,
): Set<string> {
	const deleted = new Set<string>();

	const baseChats = extractChatIdsFromPaths(basePaths);
	const mergedChats = extractChatIdsFromPaths(mergedPaths);
	for (const id of baseChats) {
		if (!mergedChats.has(id)) deleted.add(id);
	}

	const baseSources = extractSourceIdsFromSourcesJson(baseSourcesJson);
	const mergedSources = extractSourceIdsFromSourcesJson(mergedSourcesJson);
	for (const id of baseSources) {
		if (!mergedSources.has(id)) deleted.add(id);
	}

	return deleted;
}
