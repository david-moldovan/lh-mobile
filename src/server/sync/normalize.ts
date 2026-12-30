import { createHash } from "node:crypto";

const CHAT_PATH_RE = /^chats\/[^/]+\.json$/;
const PLUGIN_AGENT_PATH_RE = /^(?:plugins|core-plugin-data)\/[^/]+\/(?:data\/)?agents\/[^/]+\.json$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function tryParseObject(buf: Buffer): Record<string, unknown> | null {
	try {
		const parsed = JSON.parse(buf.toString("utf8"));
		return isPlainObject(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

function serializeJson(obj: Record<string, unknown>): Buffer {
	return Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, "utf8");
}

/** Git blob SHA-1: sha1("blob " + byteLength + "\0" + content). */
export function gitBlobSha(buf: Buffer): string {
	const header = Buffer.from(`blob ${buf.byteLength}\0`, "utf8");
	return createHash("sha1").update(header).update(buf).digest("hex");
}

/** Normalize machine-local fields in memory ONLY before upload/hashing.
 * Never mutates files on disk. */
export function normalizeForUpload(relPath: string, rawBuf: Buffer): Buffer {
	if (CHAT_PATH_RE.test(relPath)) {
		const obj = tryParseObject(rawBuf);
		if (!obj) return rawBuf;
		let changed = false;
		const next: Record<string, unknown> = { ...obj };
		if (Object.hasOwn(next, "antigravityResume")) {
			delete next.antigravityResume;
			changed = true;
		}
		if (Array.isArray(next.sideChats)) {
			const nextSideChats = next.sideChats.map((item) => {
				if (isPlainObject(item) && Object.hasOwn(item, "antigravityResume")) {
					changed = true;
					const { antigravityResume: _ignored, ...rest } = item;
					return rest;
				}
				return item;
			});
			if (changed) next.sideChats = nextSideChats;
		}
		return changed ? serializeJson(next) : rawBuf;
	}

	if (PLUGIN_AGENT_PATH_RE.test(relPath)) {
		const obj = tryParseObject(rawBuf);
		if (!obj || !Object.hasOwn(obj, "antigravityResume")) return rawBuf;
		const { antigravityResume: _ignored, ...rest } = obj;
		return serializeJson(rest);
	}

	return rawBuf;
}
