"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircleIcon, AlertTriangleIcon, CheckCircle2Icon, CloudOffIcon, RefreshCwIcon } from "lucide-react";
import { BrailleSpinner } from "@/components/braille-spinner";
import { useNotifyHub } from "@/components/server-events";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SettingsGroup, SettingsRow, Toggle } from "./controls.tsx";
import type {
	SyncConfigPublic,
	SyncConflictEntry,
	SyncStatusKind,
	SyncStatusSnapshot,
	SyncTestResult,
} from "@/src/core";

const DEFAULT_BRANCH = "main";
const DEFAULT_IDLE_MINUTES = 15;
const MIN_IDLE_MINUTES = 1;
const MAX_IDLE_MINUTES = 1440;

const STATUS_META: Record<
	SyncStatusKind,
	{ label: string; className: string; icon?: "synced" | "syncing" | "offline" | "warn" | "error" }
> = {
	disabled: { label: "Disabled", className: "border-border bg-muted/40 text-muted-foreground" },
	synced: { label: "Synced", className: "border-border bg-muted/40 text-foreground", icon: "synced" },
	syncing: { label: "Syncing…", className: "border-border bg-muted/40 text-foreground", icon: "syncing" },
	unsynced: { label: "Unsynced changes", className: "border-border bg-muted/40 text-muted-foreground" },
	offline: { label: "Offline · unsynced", className: "border-border bg-muted/40 text-muted-foreground", icon: "offline" },
	conflict: { label: "Conflict", className: "border-warning/40 bg-warning/10 text-warning", icon: "warn" },
	"update-required": { label: "Update required", className: "border-error/40 bg-error/10 text-error", icon: "error" },
	error: { label: "Error", className: "border-error/40 bg-error/10 text-error", icon: "error" },
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseConfig(raw: unknown): SyncConfigPublic | null {
	if (!isRecord(raw)) return null;
	if (typeof raw.enabled !== "boolean" || typeof raw.repo !== "string" || typeof raw.branch !== "string") {
		return null;
	}
	return {
		enabled: raw.enabled,
		repo: raw.repo,
		branch: raw.branch || DEFAULT_BRANCH,
		idleMinutes: typeof raw.idleMinutes === "number" && Number.isFinite(raw.idleMinutes)
			? raw.idleMinutes
			: DEFAULT_IDLE_MINUTES,
		patPresent: Boolean(raw.patPresent),
	};
}

function parseStatus(raw: unknown): SyncStatusSnapshot | null {
	if (!isRecord(raw)) return null;
	if (typeof raw.enabled !== "boolean" || typeof raw.status !== "string" || !(raw.status in STATUS_META)) {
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
		conflicts: Array.isArray(raw.conflicts) ? (raw.conflicts as SyncConflictEntry[]) : [],
		conflictsDir: typeof raw.conflictsDir === "string" ? raw.conflictsDir : "",
		warnings: Array.isArray(raw.warnings) ? raw.warnings.filter((w): w is string => typeof w === "string") : [],
		busy: Boolean(raw.busy),
		repo: typeof raw.repo === "string" ? raw.repo : "",
		branch: typeof raw.branch === "string" ? raw.branch : DEFAULT_BRANCH,
		idleMinutes: typeof raw.idleMinutes === "number" && Number.isFinite(raw.idleMinutes)
			? raw.idleMinutes
			: DEFAULT_IDLE_MINUTES,
	};
}

function formatTimestamp(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return date.toLocaleString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function clampIdleMinutes(raw: string): number {
	const parsed = Number.parseInt(raw, 10);
	if (!Number.isFinite(parsed)) return DEFAULT_IDLE_MINUTES;
	return Math.min(MAX_IDLE_MINUTES, Math.max(MIN_IDLE_MINUTES, parsed));
}

function StatusPill({ status }: { status: SyncStatusKind }) {
	const meta = STATUS_META[status];
	return (
		<span
			data-testid="sync-status-pill"
			data-status={status}
			className={`inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 font-ui text-xs ${meta.className}`}
		>
			{meta.icon === "syncing" && <BrailleSpinner label="Syncing" />}
			{meta.icon === "synced" && <CheckCircle2Icon aria-hidden="true" className="size-3 shrink-0" />}
			{meta.icon === "offline" && <CloudOffIcon aria-hidden="true" className="size-3 shrink-0" />}
			{meta.icon === "warn" && <AlertTriangleIcon aria-hidden="true" className="size-3 shrink-0" />}
			{meta.icon === "error" && <AlertCircleIcon aria-hidden="true" className="size-3 shrink-0" />}
			{meta.label}
		</span>
	);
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

export function SyncSettingsPage() {
	const hub = useNotifyHub();
	const [loading, setLoading] = useState(true);
	const [enabled, setEnabled] = useState(false);
	const [repo, setRepo] = useState("");
	const [branch, setBranch] = useState(DEFAULT_BRANCH);
	const [pat, setPat] = useState("");
	const [patPresent, setPatPresent] = useState(false);
	const [idleMinutes, setIdleMinutes] = useState(String(DEFAULT_IDLE_MINUTES));
	const [status, setStatus] = useState<SyncStatusSnapshot | null>(null);

	const [saving, setSaving] = useState(false);
	const [saveNotice, setSaveNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
	const [clearingPat, setClearingPat] = useState(false);

	const [testing, setTesting] = useState(false);
	const [testResult, setTestResult] = useState<SyncTestResult | null>(null);

	const [syncingNow, setSyncingNow] = useState(false);
	const [syncNotice, setSyncNotice] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);

	const [dismissing, setDismissing] = useState(false);

	const loadStatus = useCallback(async () => {
		try {
			const res = await fetch("/api/sync/status", { cache: "no-store" });
			if (!res.ok) return;
			const next = parseStatus(await res.json().catch(() => null));
			if (next) setStatus(next);
		} catch {
			// Ignore transient status read errors.
		}
	}, []);

	useEffect(() => {
		let alive = true;
		Promise.all([
			fetch("/api/sync/config", { cache: "no-store" })
				.then(async (r) => (r.ok ? parseConfig(await r.json().catch(() => null)) : null))
				.catch(() => null),
			fetch("/api/sync/status", { cache: "no-store" })
				.then(async (r) => (r.ok ? parseStatus(await r.json().catch(() => null)) : null))
				.catch(() => null),
		]).then(([cfg, st]) => {
			if (!alive) return;
			if (cfg) {
				setEnabled(cfg.enabled);
				setRepo(cfg.repo);
				setBranch(cfg.branch);
				setIdleMinutes(String(cfg.idleMinutes));
				setPatPresent(cfg.patPresent);
			}
			if (st) setStatus(st);
			setLoading(false);
		});
		return () => { alive = false; };
	}, []);

	useEffect(() => {
		if (!hub) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const scheduleRefresh = () => {
			if (timer) clearTimeout(timer);
			timer = setTimeout(() => {
				timer = undefined;
				void loadStatus();
			}, SYNC_REFRESH_DEBOUNCE_MS);
		};
		const unsubs: Array<() => void> = [
			hub.subscribe("sync-changed", () => {
				void loadStatus();
			}),
			hub.onResync(() => {
				void loadStatus();
			}),
			...DEBOUNCED_SYNC_EVENTS.map((event) => hub.subscribe(event, scheduleRefresh)),
		];
		return () => {
			if (timer) clearTimeout(timer);
			for (const off of unsubs) off();
		};
	}, [hub, loadStatus]);

	const handleSave = async () => {
		setSaving(true);
		setSaveNotice(null);
		try {
			const payload: Record<string, unknown> = {
				enabled,
				repo: repo.trim(),
				branch: branch.trim() || DEFAULT_BRANCH,
				idleMinutes: clampIdleMinutes(idleMinutes),
			};
			if (pat.trim()) payload.pat = pat.trim();

			const res = await fetch("/api/sync/config", {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(payload),
			});
			const body = (await res.json().catch(() => ({}))) as {
				config?: unknown;
				status?: unknown;
				error?: string;
			};
			if (!res.ok) {
				setSaveNotice({ kind: "error", text: body.error ?? `Failed to save settings (${res.status}).` });
				return;
			}
			const nextCfg = parseConfig(body.config);
			if (nextCfg) {
				setEnabled(nextCfg.enabled);
				setRepo(nextCfg.repo);
				setBranch(nextCfg.branch);
				setIdleMinutes(String(nextCfg.idleMinutes));
				setPatPresent(nextCfg.patPresent);
			}
			const nextStatus = parseStatus(body.status);
			if (nextStatus) setStatus(nextStatus);
			setPat("");
			setSaveNotice({ kind: "ok", text: "Sync settings saved." });
		} catch (err) {
			setSaveNotice({ kind: "error", text: err instanceof Error ? err.message : "Network error while saving." });
		} finally {
			setSaving(false);
		}
	};

	const handleClearPat = async () => {
		setClearingPat(true);
		setSaveNotice(null);
		try {
			const res = await fetch("/api/sync/config", {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ clearPat: true }),
			});
			const body = (await res.json().catch(() => ({}))) as {
				config?: unknown;
				status?: unknown;
				error?: string;
			};
			if (!res.ok) {
				setSaveNotice({ kind: "error", text: body.error ?? `Failed to clear token (${res.status}).` });
				return;
			}
			const nextCfg = parseConfig(body.config);
			if (nextCfg) setPatPresent(nextCfg.patPresent);
			else setPatPresent(false);
			const nextStatus = parseStatus(body.status);
			if (nextStatus) setStatus(nextStatus);
			setPat("");
			setSaveNotice({ kind: "ok", text: "Saved token cleared." });
		} catch (err) {
			setSaveNotice({ kind: "error", text: err instanceof Error ? err.message : "Failed to clear token." });
		} finally {
			setClearingPat(false);
		}
	};

	const handleTest = async () => {
		setTesting(true);
		setTestResult(null);
		try {
			const payload: Record<string, string> = {
				repo: repo.trim(),
				branch: branch.trim() || DEFAULT_BRANCH,
			};
			if (pat.trim()) payload.pat = pat.trim();
			const res = await fetch("/api/sync/test", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(payload),
			});
			const body = (await res.json().catch(() => ({}))) as Partial<SyncTestResult> & { error?: string };
			if (typeof body.ok === "boolean" && typeof body.message === "string") {
				setTestResult({
					ok: body.ok,
					message: body.message,
					emptyRepo: body.emptyRepo,
					branchExists: body.branchExists,
					isPrivate: body.isPrivate,
					canPush: body.canPush,
				});
			} else {
				setTestResult({
					ok: res.ok,
					message: body.error ?? (res.ok ? "Connection succeeded." : `Connection test failed (${res.status}).`),
				});
			}
		} catch (err) {
			setTestResult({
				ok: false,
				message: err instanceof Error ? err.message : "Network error during connection test.",
			});
		} finally {
			setTesting(false);
		}
	};

	const handleSyncNow = async () => {
		setSyncingNow(true);
		setSyncNotice(null);
		try {
			const res = await fetch("/api/sync/now", { method: "POST" });
			const body = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				busy?: boolean;
				error?: string;
				result?: { error?: string };
				status?: unknown;
			};
			const nextStatus = parseStatus(body.status);
			if (nextStatus) setStatus(nextStatus);
			if (res.status === 409 || body.busy) {
				setSyncNotice({ kind: "info", text: body.error ?? "A sync is already in progress." });
				return;
			}
			if (!res.ok || body.ok === false) {
				setSyncNotice({
					kind: "error",
					text: body.error ?? body.result?.error ?? "Sync failed.",
				});
				if (!nextStatus) void loadStatus();
				return;
			}
			setSyncNotice({ kind: "ok", text: "Sync complete." });
			if (!nextStatus) void loadStatus();
		} catch (err) {
			setSyncNotice({ kind: "error", text: err instanceof Error ? err.message : "Network error while syncing." });
		} finally {
			setSyncingNow(false);
		}
	};

	const handleDismissConflicts = async () => {
		setDismissing(true);
		try {
			const res = await fetch("/api/sync/conflicts/dismiss", { method: "POST" });
			if (!res.ok) return;
			const body = (await res.json().catch(() => ({}))) as { status?: unknown };
			const nextStatus = parseStatus(body.status);
			if (nextStatus) setStatus(nextStatus);
			else void loadStatus();
		} finally {
			setDismissing(false);
		}
	};

	const effectiveStatus: SyncStatusKind = status?.status ?? (enabled ? "unsynced" : "disabled");
	const canRunSync = Boolean(status?.enabled && status?.configured);
	const isSyncRunning = syncingNow || effectiveStatus === "syncing";
	const isAppBusy = Boolean(status?.busy) && !isSyncRunning;
	const canSyncNow = canRunSync && !isSyncRunning && !isAppBusy;
	const errorMessage =
		effectiveStatus === "update-required"
			? (status?.lastError ?? "Update LearnHarness on this computer to sync.")
			: status?.lastError ?? null;

	if (loading) {
		return <p className="text-xs text-muted-foreground/70">Loading sync settings…</p>;
	}

	return (
		<div className="flex flex-col gap-5" data-testid="sync-settings-page">
			<SettingsGroup label="Configuration" testid="sync-group-config">
				<SettingsRow
					label="Enable sync"
					hint="Sync your sessions, graph, and settings through a private GitHub repository."
					testid="sync-row-enabled"
				>
					<Toggle
						checked={enabled}
						label="Enable sync"
						onChange={setEnabled}
					/>
				</SettingsRow>

				<SettingsRow
					label="GitHub repository"
					hint="Format: owner/repo (must be a private repository)."
					testid="sync-row-repo"
				>
					<Input
						type="text"
						value={repo}
						onChange={(e) => setRepo(e.target.value)}
						placeholder="username/learnharness-data"
						aria-label="GitHub repository"
						data-testid="sync-input-repo"
						className="h-7 w-64 rounded-sm border-border bg-background px-2 font-ui text-xs"
					/>
				</SettingsRow>

				<SettingsRow
					label="Branch"
					hint="Branch used to store app data snapshots."
					testid="sync-row-branch"
				>
					<Input
						type="text"
						value={branch}
						onChange={(e) => setBranch(e.target.value)}
						placeholder="main"
						aria-label="Branch"
						data-testid="sync-input-branch"
						className="h-7 w-64 rounded-sm border-border bg-background px-2 font-ui text-xs"
					/>
				</SettingsRow>

				<SettingsRow
					label="Fine-Grained PAT"
					hint={
						<>
							Stored locally in <code>auth.json</code> and never synced. Needs <em>Contents: Read &amp; Write</em> on one private repository.
							{patPresent && (
								<span className="mt-0.5 block text-foreground/80" data-testid="sync-pat-present">
									Token saved locally in auth.json.
								</span>
							)}
						</>
					}
					testid="sync-row-pat"
				>
					<div className="flex items-center gap-2">
						<Input
							type="password"
							value={pat}
							onChange={(e) => setPat(e.target.value)}
							placeholder={patPresent ? "Leave blank to keep saved token" : "github_pat_…"}
							aria-label="Fine-Grained PAT"
							data-testid="sync-input-pat"
							autoComplete="off"
							className="h-7 w-64 rounded-sm border-border bg-background px-2 font-ui text-xs"
						/>
						{patPresent && (
							<Button
								type="button"
								variant="outline"
								size="xs"
								disabled={clearingPat}
								onClick={() => void handleClearPat()}
								data-testid="sync-clear-pat"
							>
								Clear token
							</Button>
						)}
					</div>
				</SettingsRow>

				<SettingsRow
					label="Idle push delay (minutes)"
					hint="Wait time after local edits before pushing automatically (1–1440)."
					testid="sync-row-idle-minutes"
				>
					<Input
						type="number"
						min={MIN_IDLE_MINUTES}
						max={MAX_IDLE_MINUTES}
						step={1}
						value={idleMinutes}
						onChange={(e) => setIdleMinutes(e.target.value)}
						aria-label="Idle push delay (minutes)"
						data-testid="sync-input-idle-minutes"
						className="h-7 w-28 rounded-sm border-border bg-background px-2 font-ui text-xs"
					/>
				</SettingsRow>

				<div className="flex flex-wrap items-center gap-2 pt-2">
					<Button
						type="button"
						size="xs"
						disabled={saving}
						onClick={() => void handleSave()}
						data-testid="sync-save"
					>
						{saving ? "Saving…" : "Save"}
					</Button>
					<Button
						type="button"
						variant="outline"
						size="xs"
						disabled={testing}
						onClick={() => void handleTest()}
						data-testid="sync-test"
					>
						{testing && <BrailleSpinner label="Testing connection" />}
						Test connection
					</Button>
					<Button
						type="button"
						variant="outline"
						size="xs"
						disabled={!canSyncNow}
						onClick={() => void handleSyncNow()}
						data-testid="sync-now"
					>
						<RefreshCwIcon aria-hidden="true" className={isSyncRunning ? "size-3 animate-spin" : "size-3"} />
						Sync now
					</Button>
				</div>

				{isAppBusy && canRunSync && (
					<p
						role="status"
						data-testid="sync-busy-notice"
						className="text-xs text-muted-foreground"
					>
						Wait for active turns or background tasks to finish before syncing.
					</p>
				)}

				{saveNotice && (
					<p
						role={saveNotice.kind === "error" ? "alert" : "status"}
						data-testid="sync-save-notice"
						className={`text-xs ${saveNotice.kind === "error" ? "text-error" : "text-muted-foreground"}`}
					>
						{saveNotice.text}
					</p>
				)}

				{testResult && (
					<p
						role={testResult.ok ? "status" : "alert"}
						data-testid="sync-test-result"
						className={`rounded-sm border px-3 py-2 text-xs ${
							testResult.ok
								? "border-border bg-muted/30 text-foreground"
								: "border-error/40 bg-error/5 text-error"
						}`}
					>
						{testResult.message}
					</p>
				)}

				{syncNotice && (
					<p
						role={syncNotice.kind === "error" ? "alert" : "status"}
						data-testid="sync-now-notice"
						className={`text-xs ${syncNotice.kind === "error" ? "text-error" : "text-muted-foreground"}`}
					>
						{syncNotice.text}
					</p>
				)}
			</SettingsGroup>

			<SettingsGroup label="Status" testid="sync-group-status">
				<div className="flex flex-wrap items-center justify-between gap-3 py-1">
					<StatusPill status={effectiveStatus} />
					<span className="font-ui text-xs text-muted-foreground" data-testid="sync-last-synced">
						{status?.lastSyncedAt
							? `Last synced ${formatTimestamp(status.lastSyncedAt)}`
							: "Never synced"}
					</span>
				</div>

				{errorMessage && (
					<p
						role="alert"
						data-testid="sync-error"
						className="rounded-sm border border-error/40 bg-error/5 px-3 py-2 text-xs text-error"
					>
						{errorMessage}
					</p>
				)}

				{status && status.warnings.length > 0 && (
					<div
						data-testid="sync-warnings"
						className="flex flex-col gap-1 rounded-sm border border-warning/40 bg-warning/5 px-3 py-2 text-xs text-warning"
					>
						<p className="font-medium">Warnings</p>
						<ul className="list-disc space-y-0.5 pl-4">
							{status.warnings.map((warning, idx) => (
								<li key={idx}>{warning}</li>
							))}
						</ul>
					</div>
				)}

				{status && status.conflicts.length > 0 && (
					<div
						data-testid="sync-conflicts"
						className="flex flex-col gap-2 rounded-sm border border-warning/40 bg-warning/5 px-3 py-2.5 text-xs"
					>
						<div className="flex items-start justify-between gap-3">
							<div className="min-w-0">
								<p className="font-medium text-warning">Conflicts backed up</p>
								<p className="mt-0.5 text-muted-foreground">
									Dismissing clears this notice while leaving backup files on disk.
								</p>
								{status.conflictsDir && (
									<p className="mt-1 break-all font-ui text-[11px] text-muted-foreground">
										Folder: {status.conflictsDir}
									</p>
								)}
							</div>
							<Button
								type="button"
								variant="outline"
								size="xs"
								disabled={dismissing}
								onClick={() => void handleDismissConflicts()}
								data-testid="sync-conflicts-dismiss"
							>
								Dismiss
							</Button>
						</div>
						<ul className="divide-y divide-border/60 rounded-sm border border-border/60 bg-background/60">
							{status.conflicts.map((entry, idx) => (
								<li key={`${entry.path}-${entry.timestamp}-${idx}`} className="flex flex-col gap-0.5 px-2.5 py-2">
									<div className="flex items-center justify-between gap-2">
										<span className="truncate font-ui text-foreground">{entry.path}</span>
										<span className="shrink-0 font-ui text-[11px] text-muted-foreground">
											{formatTimestamp(entry.timestamp)}
										</span>
									</div>
									<span className="break-all font-ui text-[11px] text-muted-foreground">
										Backup: {entry.backupPath}
									</span>
								</li>
							))}
						</ul>
					</div>
				)}
			</SettingsGroup>
		</div>
	);
}
