"use client";

import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { LhMark } from "@/components/lh-mark";

const IS_ELECTRON = typeof navigator !== "undefined" && navigator.userAgent.includes("Electron");
const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

interface BeforeInstallPromptEvent extends Event {
	prompt: () => Promise<void>;
	userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/**
 * PWA-only hard gate for mobile browser tabs (`< 640px`, non-Electron,
 * non-standalone). Desktop browsers, Electron, and installed Home Screen
 * PWAs render `{children}` untouched.
 */
export function PwaInstallGate({ children }: { children: ReactNode }) {
	const [isMobileBrowserTab, setIsMobileBrowserTab] = useState(false);
	const [isSecureContext, setIsSecureContext] = useState(true);
	const [isIOS, setIsIOS] = useState(false);
	const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);

	useEffect(() => {
		if (!IS_ELECTRON && window.isSecureContext && "serviceWorker" in navigator) {
			navigator.serviceWorker.register("/sw.js").catch(() => {});
		}
	}, []);

	useIsoLayoutEffect(() => {
		if (IS_ELECTRON || typeof window.matchMedia !== "function") return;
		const mobileMql = window.matchMedia("(max-width: 639px)");
		const standaloneMql = window.matchMedia("(display-mode: standalone)");
		const update = () => {
			const standalone =
				standaloneMql.matches ||
				Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
			setIsMobileBrowserTab(mobileMql.matches && !standalone);
			setIsSecureContext(window.isSecureContext);
			setIsIOS(/iPad|iPhone|iPod/.test(navigator.userAgent));
		};
		const onBeforeInstallPrompt = (event: Event) => {
			event.preventDefault();
			setDeferredPrompt(event as BeforeInstallPromptEvent);
		};
		const onAppInstalled = () => {
			setDeferredPrompt(null);
			update();
		};
		update();
		mobileMql.addEventListener("change", update);
		standaloneMql.addEventListener("change", update);
		window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
		window.addEventListener("appinstalled", onAppInstalled);
		return () => {
			mobileMql.removeEventListener("change", update);
			standaloneMql.removeEventListener("change", update);
			window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
			window.removeEventListener("appinstalled", onAppInstalled);
		};
	}, []);

	const handleInstall = async () => {
		if (!deferredPrompt) return;
		try {
			await deferredPrompt.prompt();
			await deferredPrompt.userChoice.catch(() => {});
		} catch {
			/* prompt unavailable or rejected */
		} finally {
			setDeferredPrompt(null);
		}
	};

	return (
		<>
			<div className={isMobileBrowserTab ? "hidden" : "contents"} aria-hidden={isMobileBrowserTab || undefined}>
				{children}
			</div>
			{isMobileBrowserTab && (
				<main
					data-testid="pwa-install-gate"
					className="flex min-h-dvh flex-col items-center justify-center bg-background text-foreground"
					style={{
						paddingTop: "max(2rem, env(safe-area-inset-top))",
						paddingBottom: "max(2rem, env(safe-area-inset-bottom))",
						paddingLeft: "max(1.5rem, env(safe-area-inset-left))",
						paddingRight: "max(1.5rem, env(safe-area-inset-right))",
					}}
				>
					<div className="flex w-full max-w-sm flex-col items-center gap-6 text-center">
						<LhMark className="size-16" />
						<div className="flex flex-col gap-2">
							<h1 className="font-title text-2xl tracking-tight">Install mLearn</h1>
							<p className="text-sm text-muted-foreground">
								Mobile runs as an installed Home Screen app. Add mLearn to your Home Screen to continue.
							</p>
						</div>
						{!isSecureContext ? (
							<div className="w-full rounded-xl border border-warning/40 bg-card px-4 py-3 text-left text-sm">
								<p className="font-medium text-foreground">HTTPS required to install</p>
								<p className="mt-1 text-xs text-muted-foreground">
									Open this server over HTTPS (for example via <code className="font-mono text-foreground">tailscale serve</code>) to install mLearn on your phone.
								</p>
							</div>
						) : deferredPrompt ? (
							<button
								type="button"
								onClick={handleInstall}
								className="w-full rounded-lg bg-primary px-4 py-3 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 active:opacity-80"
							>
								Add to Home Screen
							</button>
						) : isIOS ? (
							<ol className="flex w-full flex-col gap-2 rounded-xl border bg-card px-4 py-3 text-left text-sm text-muted-foreground">
								<li>
									<span className="font-medium text-foreground">1.</span> Tap the <span className="font-medium text-foreground">Share</span> button, then choose <span className="font-medium text-foreground">Add to Home Screen</span>.
								</li>
								<li>
									<span className="font-medium text-foreground">2.</span> Open <span className="font-medium text-foreground">mLearn</span> from your Home Screen.
								</li>
							</ol>
						) : (
							<div className="w-full rounded-xl border bg-card px-4 py-3 text-left text-sm text-muted-foreground">
								Open your browser menu, choose <span className="font-medium text-foreground">Install app</span> or <span className="font-medium text-foreground">Add to Home Screen</span>, then launch mLearn from your Home Screen.
							</div>
						)}
					</div>
				</main>
			)}
		</>
	);
}
