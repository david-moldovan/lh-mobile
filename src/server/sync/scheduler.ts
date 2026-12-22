import { refreshWorkerRequestAdmission } from "../../agent/worker-request-admission.ts";
import { emit } from "../../core/events.ts";
import { readGithubSyncAuth, type GithubSyncAuth } from "../../store/auth.ts";
import { syncCustomProvider } from "../custom-provider.ts";
import { getPluginHost } from "../plugins.ts";
import { isAppBusyForSync } from "./busy.ts";
import { isSyncInProgress, runSync } from "./engine.ts";
import { computeIncludedMetadataFingerprint, isLocalDirty } from "./scanner.ts";
import { DEFAULT_SYNC_IDLE_MINUTES, type SyncRunResult } from "./types.ts";

const POLL_INTERVAL_MS = 60_000;
const CONNECT_TIMEOUT_MS = 5_000;
const FULL_TOTAL_TIMEOUT_MS = 120_000;
const QUIT_FLUSH_TOTAL_TIMEOUT_MS = 30_000;
const BACKOFF_STEPS_MS = [2 * 60_000, 5 * 60_000, 10 * 60_000, 15 * 60_000] as const;

interface SyncSchedulerState {
	timer?: ReturnType<typeof setInterval>;
	ticking: boolean;
	lastActivityAt: number;
	lastDirtyFingerprint: string | null;
	backoffIndex: number;
	nextAllowedAutoSyncAt: number;
}

interface SyncSchedulerGlobal {
	__lhSyncScheduler?: SyncSchedulerState;
}

function schedulerState(): SyncSchedulerState {
	const g = globalThis as typeof globalThis & SyncSchedulerGlobal;
	return (g.__lhSyncScheduler ??= {
		ticking: false,
		lastActivityAt: Date.now(),
		lastDirtyFingerprint: null,
		backoffIndex: 0,
		nextAllowedAutoSyncAt: 0,
	});
}

function isConfigured(auth: GithubSyncAuth | undefined | null): auth is GithubSyncAuth {
	return Boolean(auth?.enabled && auth.repo.trim() && auth.pat.trim());
}

function notifyStatusChanged(): void {
	emit("sync-changed", {});
}

/** Apply host-side refreshes and live SSE notifications after a sync run. */
export async function applyPostPullRefresh(result: SyncRunResult): Promise<void> {
	if (result.changedPaths.length > 0) {
		try {
			syncCustomProvider();
		} catch (err) {
			console.error("[sync] failed to refresh custom provider after pull:", err);
		}
		if (result.changedPaths.includes("settings.json")) {
			try {
				refreshWorkerRequestAdmission();
			} catch (err) {
				console.error("[sync] failed to refresh worker request admission after pull:", err);
			}
		}
		if ((globalThis as { __lhPlugins?: unknown }).__lhPlugins) {
			try {
				await (await getPluginHost()).refresh();
			} catch (err) {
				console.error("[sync] plugin host refresh skipped/failed after pull:", err);
			}
		}
		emit("chats-changed", {});
		emit("sources-changed", {});
		emit("activity-changed", {});
		emit("plugins-changed", {});
		for (const chatId of result.changedChatIds) {
			emit("record-changed", { chatId });
		}
	}
	notifyStatusChanged();
}

async function tick(): Promise<void> {
	const s = schedulerState();
	if (s.ticking || isSyncInProgress()) return;
	s.ticking = true;
	try {
		const auth = readGithubSyncAuth();
		if (!isConfigured(auth)) {
			s.lastDirtyFingerprint = null;
			s.backoffIndex = 0;
			s.nextAllowedAutoSyncAt = 0;
			return;
		}
		const now = Date.now();
		if (isAppBusyForSync()) {
			s.lastActivityAt = now;
			return;
		}
		if (!isLocalDirty()) {
			s.lastDirtyFingerprint = null;
			return;
		}
		const fp = computeIncludedMetadataFingerprint();
		if (fp !== s.lastDirtyFingerprint) {
			s.lastDirtyFingerprint = fp;
			s.lastActivityAt = now;
			return;
		}
		if (now < s.nextAllowedAutoSyncAt) return;
		const idleMinutes = Number.isInteger(auth.idleMinutes) && auth.idleMinutes >= 1 ? auth.idleMinutes : DEFAULT_SYNC_IDLE_MINUTES;
		if (now - s.lastActivityAt < idleMinutes * 60_000) return;

		const result = await runSync({
			connectTimeoutMs: CONNECT_TIMEOUT_MS,
			onStatusChange: notifyStatusChanged,
		});
		if (result.updateRequired) {
			s.nextAllowedAutoSyncAt = Number.POSITIVE_INFINITY;
		} else if (!result.ok) {
			const delay = BACKOFF_STEPS_MS[Math.min(s.backoffIndex, BACKOFF_STEPS_MS.length - 1)]!;
			s.backoffIndex = Math.min(s.backoffIndex + 1, BACKOFF_STEPS_MS.length - 1);
			s.nextAllowedAutoSyncAt = Date.now() + delay;
		} else {
			s.backoffIndex = 0;
			s.nextAllowedAutoSyncAt = 0;
			s.lastDirtyFingerprint = null;
		}
		await applyPostPullRefresh(result);
	} catch (err) {
		console.error("[sync] idle scheduler tick failed:", err);
	} finally {
		s.ticking = false;
	}
}

/** Start the process-global idle sync scheduler (safe across Next HMR reloads). */
export function startSyncScheduler(): void {
	const s = schedulerState();
	if (s.timer) return;
	s.timer = setInterval(() => {
		void tick();
	}, POLL_INTERVAL_MS);
	s.timer.unref?.();
}

/** Reset quiet-period and offline backoff timers after a sync config mutation. */
export function notifySyncConfigChanged(): void {
	const s = schedulerState();
	s.lastActivityAt = Date.now();
	s.lastDirtyFingerprint = null;
	s.backoffIndex = 0;
	s.nextAllowedAutoSyncAt = 0;
	startSyncScheduler();
}

/** Boot-time sync: runs before plugin initialization and never throws. */
export async function runStartupSync(): Promise<void> {
	try {
		const auth = readGithubSyncAuth();
		if (!isConfigured(auth)) return;
		await runSync({
			connectTimeoutMs: CONNECT_TIMEOUT_MS,
			totalTimeoutMs: FULL_TOTAL_TIMEOUT_MS,
			onStatusChange: notifyStatusChanged,
		});
		notifyStatusChanged();
	} catch (err) {
		console.error("[sync] startup sync failed; continuing boot:", err);
	}
}

/** Explicit user-triggered sync. */
export async function runManualSync(): Promise<SyncRunResult> {
	const result = await runSync({
		connectTimeoutMs: CONNECT_TIMEOUT_MS,
		totalTimeoutMs: FULL_TOTAL_TIMEOUT_MS,
		onStatusChange: notifyStatusChanged,
	});
	await applyPostPullRefresh(result);
	return result;
}

export interface QuitFlushResult {
	ok: boolean;
	skipped: boolean;
	error?: string;
	offline?: boolean;
}

/** Fast shutdown flush called by Electron before killing the server. */
export async function runQuitFlush(): Promise<QuitFlushResult> {
	const auth = readGithubSyncAuth();
	if (!isConfigured(auth)) return { ok: true, skipped: true };
	if (!isSyncInProgress() && !isLocalDirty()) return { ok: true, skipped: true };
	try {
		const result = await runSync({
			connectTimeoutMs: CONNECT_TIMEOUT_MS,
			totalTimeoutMs: QUIT_FLUSH_TOTAL_TIMEOUT_MS,
			onStatusChange: notifyStatusChanged,
		});
		notifyStatusChanged();
		return { ok: result.ok, skipped: false, error: result.error, offline: Boolean(result.offline) };
	} catch (err) {
		notifyStatusChanged();
		return { ok: false, skipped: false, error: err instanceof Error ? err.message : String(err), offline: false };
	}
}
