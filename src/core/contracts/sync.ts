export type SyncStatusKind =
	| "disabled"
	| "synced"
	| "syncing"
	| "unsynced"
	| "offline"
	| "conflict"
	| "update-required"
	| "error";

export interface SyncConflictEntry {
	path: string;
	backupPath: string;
	timestamp: string;
	reason: "first-attach" | "divergence";
}

export interface SyncSchemaVersions {
	chat: number;
	graph: number;
	settings: number;
	pluginsState: number;
}

export interface SyncRepoMetadata {
	format: 1;
	schemaVersions: SyncSchemaVersions;
	appVersion: string;
}

export interface SyncStateFile {
	lastSyncedCommitSha: string | null;
	files: Record<string, string>;
	lastSyncedAt: string | null;
	pendingPush: boolean;
	lastError: string | null;
	lastStatus: SyncStatusKind;
	conflicts: SyncConflictEntry[];
	warnings: string[];
}

export interface SyncStatusSnapshot {
	enabled: boolean;
	configured: boolean;
	status: SyncStatusKind;
	lastSyncedAt: string | null;
	lastSyncedCommitSha: string | null;
	pendingPush: boolean;
	lastError: string | null;
	conflicts: SyncConflictEntry[];
	conflictsDir: string;
	warnings: string[];
	busy: boolean;
	repo: string;
	branch: string;
	idleMinutes: number;
}

export interface SyncConfigPublic {
	enabled: boolean;
	repo: string;
	branch: string;
	idleMinutes: number;
	patPresent: boolean;
}

export interface SyncRunResult {
	ok: boolean;
	action: "noop" | "pulled" | "pushed" | "merged" | "bootstrapped" | "skipped" | "error";
	status: SyncStatusKind;
	changedPaths: string[];
	changedChatIds: string[];
	conflicts: SyncConflictEntry[];
	warnings: string[];
	error?: string;
	offline?: boolean;
	updateRequired?: boolean;
}

export interface SyncTestResult {
	ok: boolean;
	message: string;
	emptyRepo?: boolean;
	branchExists?: boolean;
	isPrivate?: boolean;
	canPush?: boolean;
}

export const SYNC_METADATA_PATH = ".learnharness-sync.json";
export const SYNC_STATE_FILENAME = "sync-state.json";
export const SYNC_CONFLICTS_DIRNAME = "sync-conflicts";
export const MAX_SYNC_FILE_BYTES = 95 * 1024 * 1024;
export const DEFAULT_SYNC_BRANCH = "main";
export const DEFAULT_SYNC_IDLE_MINUTES = 15;
