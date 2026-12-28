"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	APP_HOMEPAGE,
	APP_VERSION,
	browserDiagnosticsInfo,
	bugReportUrl,
	desktopDiagnosticsInfo,
	formatDiagnostics,
	githubIssuesUrl,
	securityAdvisoryUrl,
	type DesktopDiagnosticsRaw,
	type DiagnosticsInfo,
} from "@/lib/bug-report";
import { SettingsGroup, SettingsRow } from "./controls.tsx";

export type BugReportBridge = {
	getDiagnosticsInfo?: () => Promise<DesktopDiagnosticsRaw>;
	readLogsTail?: () => Promise<{ status: "ok"; text: string } | { status: "empty" }>;
	openLogsFolder?: () => Promise<void>;
};

const LINK_CLASS = "underline-offset-2 hover:text-foreground hover:underline";

async function copyText(text: string): Promise<void> {
	if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
		throw new Error("Clipboard unavailable");
	}
	await navigator.clipboard.writeText(text);
}

/** Bug reporting links, diagnostics copy, and desktop-only log actions. */
export function BugReportingSection({
	version = APP_VERSION,
	homepage = APP_HOMEPAGE,
	desktopBridge,
}: {
	version?: string;
	homepage?: string;
	desktopBridge?: BugReportBridge | null;
}) {
	const [resolvedBridge, setResolvedBridge] = useState<BugReportBridge | null>(
		desktopBridge ?? null,
	);
	const activeBridge = desktopBridge !== undefined ? desktopBridge : resolvedBridge;

	const [info, setInfo] = useState<DiagnosticsInfo>(() => browserDiagnosticsInfo(version));
	const [diagStatus, setDiagStatus] = useState<string | null>(null);
	const [copyLogsStatus, setCopyLogsStatus] = useState<string | null>(null);
	const [openLogsStatus, setOpenLogsStatus] = useState<string | null>(null);

	useEffect(() => {
		if (desktopBridge !== undefined) return;
		const bridge = (typeof window !== "undefined" ? window.lh : undefined) as BugReportBridge | undefined;
		setResolvedBridge(bridge ?? null);
	}, [desktopBridge]);

	useEffect(() => {
		let live = true;
		const fallback = browserDiagnosticsInfo(version);
		if (!activeBridge?.getDiagnosticsInfo) {
			setInfo(fallback);
			return;
		}
		void activeBridge.getDiagnosticsInfo()
			.then((raw) => {
				if (live) setInfo(desktopDiagnosticsInfo(version, raw));
			})
			.catch(() => {
				if (live) setInfo(fallback);
			});
		return () => { live = false; };
	}, [activeBridge, version]);

	const reportUrl = bugReportUrl(homepage, info);
	const issuesUrl = githubIssuesUrl(homepage);
	const advisoryUrl = securityAdvisoryUrl(homepage);
	const hasCopyLogs = typeof activeBridge?.readLogsTail === "function";
	const hasOpenLogsFolder = typeof activeBridge?.openLogsFolder === "function";

	const handleCopyDiagnostics = async () => {
		setDiagStatus(null);
		try {
			await copyText(formatDiagnostics(info));
			setDiagStatus("Copied");
		} catch {
			setDiagStatus("Couldn’t copy diagnostics.");
		}
	};

	const handleCopyLogs = async () => {
		if (!activeBridge?.readLogsTail) return;
		setCopyLogsStatus(null);
		try {
			const result = await activeBridge.readLogsTail();
			if (result.status === "empty") {
				setCopyLogsStatus("No logs yet");
				return;
			}
			await copyText(result.text);
			setCopyLogsStatus("Copied");
		} catch {
			setCopyLogsStatus("Couldn’t copy logs.");
		}
	};

	const handleOpenLogsFolder = async () => {
		if (!activeBridge?.openLogsFolder) return;
		setOpenLogsStatus(null);
		try {
			await activeBridge.openLogsFolder();
		} catch {
			setOpenLogsStatus("Couldn’t open logs folder.");
		}
	};

	return (
		<>
			<SettingsGroup label="Links" testid="group-bug-links">
				{reportUrl && (
					<SettingsRow
						label="Report a bug"
						hint="Opens a prefilled GitHub issue template. Review before posting."
						testid="row-report-bug"
					>
						<a
							href={reportUrl}
							target="_blank"
							rel="noopener noreferrer"
							className={`text-xs text-muted-foreground ${LINK_CLASS}`}
							data-testid="bug-report-link"
						>
							Report a bug
						</a>
					</SettingsRow>
				)}
				{issuesUrl && (
					<SettingsRow
						label="Browse issues"
						hint="Check existing bug reports and feature requests on GitHub."
						testid="row-browse-issues"
					>
						<a
							href={issuesUrl}
							target="_blank"
							rel="noopener noreferrer"
							className={`text-xs text-muted-foreground ${LINK_CLASS}`}
							data-testid="browse-issues-link"
						>
							Browse issues
						</a>
					</SettingsRow>
				)}
				{advisoryUrl && (
					<SettingsRow
						label="Security advisory"
						hint="Report security vulnerabilities privately instead of opening a public issue."
						testid="row-security-advisory"
					>
						<a
							href={advisoryUrl}
							target="_blank"
							rel="noopener noreferrer"
							className={`text-xs text-muted-foreground ${LINK_CLASS}`}
							data-testid="security-advisory-link"
						>
							Security advisory
						</a>
					</SettingsRow>
				)}
			</SettingsGroup>

			<SettingsGroup label="Diagnostics" testid="group-bug-diagnostics">
				<SettingsRow
					label="Copy diagnostics"
					hint={
						<>
							<span className="block">Copies version, operating system, architecture, installation, and runtime.</span>
							{diagStatus && <span className="block" role="status" data-testid="copy-diagnostics-status">{diagStatus}</span>}
						</>
					}
					testid="row-copy-diagnostics"
				>
					<Button
						type="button"
						size="xs"
						variant="outline"
						className="cursor-pointer"
						data-testid="copy-diagnostics"
						onClick={() => void handleCopyDiagnostics()}
					>
						Copy diagnostics
					</Button>
				</SettingsRow>

				{hasCopyLogs && (
					<SettingsRow
						label="Copy logs"
						hint={
							<>
								<span className="block">Logs are redacted on copy, but review them before posting publicly.</span>
								{copyLogsStatus && <span className="block" role="status" data-testid="copy-logs-status">{copyLogsStatus}</span>}
							</>
						}
						testid="row-copy-logs"
					>
						<Button
							type="button"
							size="xs"
							variant="outline"
							className="cursor-pointer"
							data-testid="copy-logs"
							onClick={() => void handleCopyLogs()}
						>
							Copy logs
						</Button>
					</SettingsRow>
				)}

				{hasOpenLogsFolder && (
					<SettingsRow
						label="Open logs folder"
						hint={
							openLogsStatus ? (
								<span className="block" role="status" data-testid="open-logs-status">{openLogsStatus}</span>
							) : undefined
						}
						testid="row-open-logs-folder"
					>
						<Button
							type="button"
							size="xs"
							variant="outline"
							className="cursor-pointer"
							data-testid="open-logs-folder"
							onClick={() => void handleOpenLogsFolder()}
						>
							Open logs folder
						</Button>
					</SettingsRow>
				)}
			</SettingsGroup>
		</>
	);
}
