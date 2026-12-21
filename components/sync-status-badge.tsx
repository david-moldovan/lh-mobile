"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircleIcon, AlertTriangleIcon, CheckCircle2Icon, CloudOffIcon, RefreshCwIcon } from "lucide-react";
import { useNotifyHub } from "@/components/server-events";
import { cn } from "@/lib/utils";
import type { SyncStatusKind, SyncStatusSnapshot } from "@/src/core";

const BADGE_LABELS: Record<Exclude<SyncStatusKind, "disabled">, string> = {
	synced: "Synced",
	syncing: "Syncing…",
	unsynced: "Unsynced changes",
	offline: "Offline · unsynced",
	conflict: "Conflict",
	"update-required": "Update required",
	error: "Sync error",
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStatus(raw: unknown): SyncStatusSnapshot | null {
	if (!isRecord(raw) || typeof raw.enabled !== "boolean" || typeof raw.status !== "string") {
		return null;
	}
	return {
		enabled: raw.enabled,
		configured: Boolean(raw.configured),
		status: raw.status as SyncStatusKind,
		lastSyncedAt: typeof raw.lastSyncedAt === "string" ? raw.lastSyncedAt : null,
		lastSyncedCommitSha: typeof raw.lastSyncedCommitSha === "string" ? raw.lastSyncedCommitSha : null,
		pendingPush: Boolean(raw.pendingPush),
		lastError: typeof raw.lastError === "string" ? raw.lastError : null,
		conflicts: Array.isArray(raw.conflicts) ? (raw.conflicts as SyncStatusSnapshot["conflicts"]) : [],
		conflictsDir: typeof raw.conflictsDir === "string" ? raw.conflictsDir : "",
		warnings: Array.isArray(raw.warnings) ? raw.warnings.filter((w): w is string => typeof w === "string") : [],
		busy: Boolean(raw.busy),
		repo: typeof raw.repo === "string" ? raw.repo : "",
		branch: typeof raw.branch === "string" ? raw.branch : "main",
		idleMinutes: typeof raw.idleMinutes === "number" ? raw.idleMinutes : 15,
	};
}

const DEBOUNCED_SYNC_EVENTS = [
	"turn-started",
	"turn-settled",
	"chats-changed",
	"record-changed",
	"sources-changed",
	"activity-changed",
	"compaction-changed",
	"jobs-changed",
	"plugins-changed",
] as const;

const SYNC_REFRESH_DEBOUNCE_MS = 250;
const APP_BUSY_MESSAGE = "Wait for active turns or background tasks to finish before syncing.";

export function SyncStatusBadge({ onOpenSyncSettings }: { onOpenSyncSettings: () => void }) {
	const hub = useNotifyHub();
	const [status, setStatus] = useState<SyncStatusSnapshot | null>(null);
	const [syncing, setSyncing] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);

	const refresh = useCallback(async () => {
		try {
			const res = await fetch("/api/sync/status", { cache: "no-store" });
			if (!res.ok) return;
			const next = parseStatus(await res.json().catch(() => null));
			if (next) {
				setStatus(next);
				if (next.status === "synced") setNotice(null);
			}
		} catch {
			// Ignore transient failures.
		}
	}, []);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	useEffect(() => {
		if (!hub) return;
		const unsubs: Array<() => void> = [
			hub.subscribe("sync-changed", () => {
				void refresh();
			}),
			hub.onResync(() => {
				void refresh();
			}),
		];
		return () => {
			for (const off of unsubs) off();
		};
	}, [hub, refresh]);

	const isEnabled = status?.enabled === true;
	useEffect(() => {
		if (!hub || !isEnabled) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const scheduleRefresh = () => {
			if (timer) clearTimeout(timer);
			timer = setTimeout(() => {
				timer = undefined;
				void refresh();
			}, SYNC_REFRESH_DEBOUNCE_MS);
		};
		const unsubs = DEBOUNCED_SYNC_EVENTS.map((event) => hub.subscribe(event, scheduleRefresh));
		return () => {
			if (timer) clearTimeout(timer);
			for (const off of unsubs) off();
		};
	}, [hub, isEnabled, refresh]);

	if (status?.enabled !== true) return null;

	const kind = status.status === "disabled" ? "unsynced" : status.status;
	const label = BADGE_LABELS[kind] ?? "Sync";
	const isSyncRunning = syncing || kind === "syncing";
	const isAppBusy = Boolean(status.busy) && !isSyncRunning;

	const handleSyncNow = async () => {
		if (isSyncRunning || isAppBusy) return;
		setSyncing(true);
		setNotice(null);
		try {
			const res = await fetch("/api/sync/now", { method: "POST" });
			const body = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				busy?: boolean;
				error?: string;
				result?: { error?: string };
				status?: unknown;
			};
			const next = parseStatus(body.status);
			if (next) setStatus(next);
			if (res.status === 409 || body.busy) {
				setNotice(body.error ?? "Sync already running");
			} else if (!res.ok || body.ok === false) {
				setNotice(body.error ?? body.result?.error ?? "Sync failed.");
				if (!next) void refresh();
			} else if (!next) {
				void refresh();
			}
		} catch {
			setNotice("Sync failed.");
		} finally {
			setSyncing(false);
		}
	};

	const statusIcon = (() => {
		switch (kind) {
			case "synced":
				return <CheckCircle2Icon aria-hidden="true" className="size-3 shrink-0" />;
			case "offline":
				return <CloudOffIcon aria-hidden="true" className="size-3 shrink-0" />;
			case "conflict":
				return <AlertTriangleIcon aria-hidden="true" className="size-3 shrink-0 text-warning" />;
			case "update-required":
			case "error":
				return <AlertCircleIcon aria-hidden="true" className="size-3 shrink-0 text-error" />;
			default:
				return null;
		}
	})();

	return (
		<div
			data-testid="sync-status-badge"
			data-status={kind}
			className="mb-1 flex items-center gap-1"
		>
			<button
				type="button"
				onClick={onOpenSyncSettings}
				title={notice ?? status.lastError ?? label}
				data-testid="sync-status-open"
				className={cn(
					"flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent hover:text-foreground",
					kind === "conflict"
						? "text-warning"
						: kind === "error" || kind === "update-required"
							? "text-error"
							: "text-muted-foreground",
				)}
			>
				{statusIcon}
				<span className="truncate">{notice ?? label}</span>
			</button>
			<button
				type="button"
				onClick={() => void handleSyncNow()}
				disabled={isSyncRunning || isAppBusy}
				aria-label={isAppBusy ? APP_BUSY_MESSAGE : "Sync now"}
				title={notice ?? (isAppBusy ? APP_BUSY_MESSAGE : "Sync now")}
				data-testid="sync-status-now"
				className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
			>
				<RefreshCwIcon aria-hidden="true" className={cn("size-3", isSyncRunning && "animate-spin")} />
			</button>
		</div>
	);
}
