"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { XIcon } from "lucide-react";
import { HostDialog } from "@/components/host-dialog";
import { useInteractionLayers, type CloseOutcome, type OpeningLease } from "@/components/interaction-layers";
import { Button } from "@/components/ui/button";

export const ALPHA_NOTICE_DISMISSED_KEY = "lh.alphaNoticeDismissed";

export interface AlphaNoticeReadEnv {
	uiPreferences?: { read: (key: string) => string | null };
	localStorage?: Pick<Storage, "getItem">;
}

export interface AlphaNoticeWriteEnv {
	uiPreferences?: { write: (key: string, raw: string) => Promise<void> };
	localStorage?: Pick<Storage, "setItem">;
}

export function readAlphaNoticeDismissed(env?: AlphaNoticeReadEnv): boolean {
	try {
		const uiPreferences = env
			? env.uiPreferences
			: typeof window !== "undefined"
				? (window.lh?.uiPreferences as unknown as AlphaNoticeReadEnv["uiPreferences"])
				: undefined;
		if (uiPreferences) {
			return uiPreferences.read(ALPHA_NOTICE_DISMISSED_KEY) === "true";
		}
		const storage = env ? env.localStorage : typeof window !== "undefined" ? window.localStorage : undefined;
		if (!storage) return true;
		return storage.getItem(ALPHA_NOTICE_DISMISSED_KEY) === "true";
	} catch {
		// Fail closed so users are not trapped seeing the notice on every launch.
		return true;
	}
}

export function persistAlphaNoticeDismissed(env?: AlphaNoticeWriteEnv): void {
	try {
		const uiPreferences = env
			? env.uiPreferences
			: typeof window !== "undefined"
				? (window.lh?.uiPreferences as unknown as AlphaNoticeWriteEnv["uiPreferences"])
				: undefined;
		if (uiPreferences) {
			void Promise.resolve(uiPreferences.write(ALPHA_NOTICE_DISMISSED_KEY, "true")).catch(() => {});
			return;
		}
		const storage = env ? env.localStorage : typeof window !== "undefined" ? window.localStorage : undefined;
		storage?.setItem(ALPHA_NOTICE_DISMISSED_KEY, "true");
	} catch {
		// Never trap the user in the dialog if storage is unavailable or unwritable.
	}
}

export function alphaNoticeIssuesUrl(homepage: string | undefined = process.env.LH_HOMEPAGE): string | null {
	const trimmed = homepage?.trim();
	if (!trimmed) return null;
	return `${trimmed.replace(/\/+$/, "")}/issues`;
}

export function AlphaNoticeBody({
	issuesUrl,
	headingId,
	onDismiss,
}: {
	issuesUrl: string | null;
	headingId: string;
	onDismiss: () => CloseOutcome | void;
}) {
	return (
		<>
			<header className="flex min-h-15 shrink-0 items-center gap-3 border-b border-border px-5 py-3">
				<h2 id={headingId} className="min-w-0 break-words font-title text-2xl tracking-tight">
					Alpha software
				</h2>
				<Button
					type="button"
					aria-label="Close alpha notice"
					variant="ghost"
					size="icon-xs"
					className="ml-auto size-7 rounded-sm text-muted-foreground hover:text-foreground"
					onClick={() => onDismiss()}
				>
					<XIcon aria-hidden="true" className="size-3.5" />
				</Button>
			</header>
			<div className="min-h-0 space-y-3 overflow-y-auto break-words p-5 text-sm leading-relaxed text-foreground">
				<p>
					mLearn is still in alpha. Some features may break or behave unexpectedly, and your feedback helps improve it.
				</p>
				{issuesUrl ? (
					<p>
						Share feedback or browse known issues on{" "}
						<a
							href={issuesUrl}
							target="_blank"
							rel="noopener noreferrer"
							className="font-medium underline underline-offset-4 hover:text-primary"
						>
							GitHub Issues
						</a>
						.
					</p>
				) : null}
				<p className="text-xs text-muted-foreground">
					Please avoid posting API keys or private data in public issues.
				</p>
			</div>
			<footer className="flex shrink-0 justify-end border-t border-border px-5 py-3">
				<Button type="button" size="sm" className="font-ui" onClick={() => onDismiss()}>
					Got it
				</Button>
			</footer>
		</>
	);
}

export function AlphaNotice({
	onShown,
	homepage,
}: {
	onShown?: () => void;
	homepage?: string;
} = {}) {
	const controller = useInteractionLayers();
	const headingId = useId();
	const layerId = `alpha-notice:${headingId}`;
	const onShownRef = useRef(onShown);
	onShownRef.current = onShown;
	const [open, setOpen] = useState<{ lease: OpeningLease } | null>(null);

	useLayoutEffect(() => {
		if (readAlphaNoticeDismissed()) return;
		let lease: OpeningLease | null = null;
		const revoke = () => {
			lease?.release();
			setOpen(null);
		};
		lease = controller.reserveOpening("alpha-notice", {
			allowInitialMount: () => true,
			onRevoke: revoke,
		});
		if (lease?.activate()) {
			onShownRef.current?.();
			setOpen({ lease });
		}
		return () => {
			lease?.release();
		};
	}, [controller]);

	if (!open) return null;

	function dismiss(): CloseOutcome {
		persistAlphaNoticeDismissed();
		open?.lease.release();
		setOpen(null);
		return "closed";
	}

	const issuesUrl = alphaNoticeIssuesUrl(homepage);

	return (
		<HostDialog
			open
			layerId={layerId}
			openingLease={open.lease}
			aria-labelledby={headingId}
			onClose={dismiss}
			backdropProps={{ className: "fixed inset-0 flex items-center justify-center bg-background/80" }}
			frame={
				<div className="mx-4 flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-md border border-border bg-card text-card-foreground shadow-xl" />
			}
		>
			<AlphaNoticeBody issuesUrl={issuesUrl} headingId={headingId} onDismiss={dismiss} />
		</HostDialog>
	);
}
