import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../../../config.ts";
import { CURRENT_CHAT_VERSION } from "../../core/contracts/chat.ts";
import { CURRENT_GRAPH_FORMAT_VERSION } from "../../core/contracts/graph.ts";
import {
	DEFAULT_SYNC_BRANCH,
	DEFAULT_SYNC_IDLE_MINUTES,
	MAX_SYNC_FILE_BYTES,
	SYNC_CONFLICTS_DIRNAME,
	SYNC_METADATA_PATH,
	SYNC_STATE_FILENAME,
	type SyncConfigPublic,
	type SyncConflictEntry,
	type SyncRepoMetadata,
	type SyncRunResult,
	type SyncSchemaVersions,
	type SyncStateFile,
	type SyncStatusKind,
	type SyncStatusSnapshot,
	type SyncTestResult,
} from "../../core/contracts/sync.ts";
import { CURRENT_SETTINGS_VERSION } from "../../core/settings.ts";

export {
	DEFAULT_SYNC_BRANCH,
	DEFAULT_SYNC_IDLE_MINUTES,
	MAX_SYNC_FILE_BYTES,
	SYNC_CONFLICTS_DIRNAME,
	SYNC_METADATA_PATH,
	SYNC_STATE_FILENAME,
	type SyncConfigPublic,
	type SyncConflictEntry,
	type SyncRepoMetadata,
	type SyncRunResult,
	type SyncSchemaVersions,
	type SyncStateFile,
	type SyncStatusKind,
	type SyncStatusSnapshot,
	type SyncTestResult,
};

const CURRENT_PLUGINS_STATE_VERSION = 1;

export function getLocalSchemaVersions(): SyncSchemaVersions {
	return {
		chat: CURRENT_CHAT_VERSION,
		graph: CURRENT_GRAPH_FORMAT_VERSION,
		settings: CURRENT_SETTINGS_VERSION,
		pluginsState: CURRENT_PLUGINS_STATE_VERSION,
	};
}

let cachedAppVersion: string | undefined;
export function getAppVersion(): string {
	if (cachedAppVersion !== undefined) return cachedAppVersion;
	try {
		const raw = fs.readFileSync(path.join(ROOT, "package.json"), "utf8");
		const parsed = JSON.parse(raw) as { version?: unknown };
		cachedAppVersion = typeof parsed.version === "string" && parsed.version.trim() ? parsed.version.trim() : "0.0.0";
	} catch {
		cachedAppVersion = "0.0.0";
	}
	return cachedAppVersion;
}

export function buildLocalRepoMetadata(): SyncRepoMetadata {
	return {
		format: 1,
		schemaVersions: getLocalSchemaVersions(),
		appVersion: getAppVersion(),
	};
}

export function isRemoteSchemaNewer(remote: SyncRepoMetadata, local: SyncSchemaVersions = getLocalSchemaVersions()): boolean {
	if (!remote || typeof remote !== "object") return false;
	if (typeof remote.format === "number" && remote.format > 1) return true;
	const rv = remote.schemaVersions;
	if (!rv || typeof rv !== "object") return false;
	return (
		(typeof rv.chat === "number" && rv.chat > local.chat) ||
		(typeof rv.graph === "number" && rv.graph > local.graph) ||
		(typeof rv.settings === "number" && rv.settings > local.settings) ||
		(typeof rv.pluginsState === "number" && rv.pluginsState > local.pluginsState)
	);
}
