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
				<svg viewBox="0 0 16 16" className="size-3" fill="none" aria-hidden="true">
					<path d="M3 8h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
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
					<svg viewBox="0 0 16 16" className="size-3" fill="none" aria-hidden="true">
						<rect x="3" y="6" width="7" height="7" rx="1" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
						<path d="M6 5V4a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
					</svg>
				) : (
					<svg viewBox="0 0 16 16" className="size-3" fill="none" aria-hidden="true">
						<rect x="3" y="3" width="10" height="10" rx="1.5" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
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
				<svg viewBox="0 0 16 16" className="size-3" fill="none" aria-hidden="true">
					<path d="M3 3L13 13M13 3L3 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
				</svg>
			</button>
		</div>
	);
}
