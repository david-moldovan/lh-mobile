"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";

const noopSubscribe = () => () => {};

function hasCustomWindowControls() {
	if (typeof window === "undefined") return false;
	const platform = window.lh?.platform;
	return (platform === "win32" || platform === "linux") && Boolean(window.lh?.windowControls);
}

const serverSnapshot = () => false;

const BUTTON_BASE =
	"inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Custom window controls (minimize, maximize/restore, close) for the
 * frameless Electron shell on Windows and Linux. Returns null on macOS
 * (which keeps native traffic lights) and in web browsers.
 */
export function WindowControls({ className }: { className?: string }) {
	const enabled = useSyncExternalStore(noopSubscribe, hasCustomWindowControls, serverSnapshot);
	const [maximized, setMaximized] = useState(false);

	useEffect(() => {
		if (!enabled) return;
		const controls = window.lh?.windowControls;
		if (!controls) return;
		let active = true;
		void controls.isMaximized().then((value) => {
			if (active) setMaximized(Boolean(value));
		}).catch(() => {});
		const unsubscribe = controls.onMaximizedChange((value) => {
			setMaximized(Boolean(value));
		});
		return () => {
			active = false;
			unsubscribe();
		};
	}, [enabled]);

	if (!enabled) return null;

	const controls = window.lh?.windowControls;

	return (
		<div
			data-window-controls=""
			className={cn("lh-no-drag flex shrink-0 items-center gap-0.5", className)}
		>
			<button
				type="button"
				aria-label="Minimize window"
				title="Minimize"
				onClick={() => controls?.minimize()}
				className={cn(BUTTON_BASE, "hover:bg-accent hover:text-foreground")}
			>
				<svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
					<path d="M2 6h8" strokeLinecap="round" />
				</svg>
			</button>
			<button
				type="button"
				aria-label={maximized ? "Restore window" : "Maximize window"}
				title={maximized ? "Restore" : "Maximize"}
				onClick={() => controls?.toggleMaximize()}
				className={cn(BUTTON_BASE, "hover:bg-accent hover:text-foreground")}
			>
				{maximized ? (
					<svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="1.1" aria-hidden="true">
						<path d="M4 4V2.5h5.5V8H8" strokeLinejoin="round" />
						<rect x="2.5" y="4" width="5.5" height="5.5" rx="0.6" strokeLinejoin="round" />
					</svg>
				) : (
					<svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="1.1" aria-hidden="true">
						<rect x="2.5" y="2.5" width="7" height="7" rx="0.6" strokeLinejoin="round" />
					</svg>
				)}
			</button>
			<button
				type="button"
				aria-label="Close window"
				title="Close"
				onClick={() => controls?.close()}
				className={cn(BUTTON_BASE, "hover:bg-destructive hover:text-white")}
			>
				<svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
					<path d="M2.5 2.5l7 7M9.5 2.5l-7 7" strokeLinecap="round" />
				</svg>
			</button>
		</div>
	);
}
