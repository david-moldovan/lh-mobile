"use client";

import { usePathname } from "next/navigation";
import { DumbbellIcon } from "lucide-react";
import { TopBar } from "@/components/top-bar";
import { PhaseChip } from "@/components/phase-divider";
import { chatIdFromPathname, getCachedChatShell } from "@/components/chat-shell-cache";

export default function ChatLoading() {
	const pathname = usePathname();
	const shell = getCachedChatShell(chatIdFromPathname(pathname));

	return (
		<div
			data-page-frame=""
			data-session-surface=""
			className="flex h-dvh min-w-0"
			aria-busy="true"
			aria-label="Loading session"
		>
			<div className="flex min-w-0 flex-1 flex-col">
				<TopBar>
					{shell?.title ? (
						<span
							data-plugin-chrome-title
							className="min-w-4 shrink truncate font-title text-3xl tracking-tight max-sm:text-lg"
						>
							{shell.title}
						</span>
					) : (
						<div className="h-6 w-52 animate-pulse rounded-md bg-foreground/10" />
					)}
					<div className="min-w-4 flex-1 max-sm:min-w-0" aria-hidden="true" />
					{shell?.kind === "practice" ? (
						<span
							data-testid="phase-chip"
							data-phase="practice"
							aria-hidden="true"
							className="pointer-events-none flex shrink-0 select-none items-center gap-1 text-xs font-medium uppercase tracking-wide text-muted-foreground"
						>
							<DumbbellIcon className="size-3" />
							Practice
						</span>
					) : shell?.phase ? (
						<PhaseChip phase={shell.phase} />
					) : (
						<div className="h-4 w-16 animate-pulse rounded-full bg-foreground/10" />
					)}
				</TopBar>

				<div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
					<div className="lh-transcript-column mx-auto flex w-full flex-1 flex-col gap-7 pt-8">
						<div className="space-y-2.5">
							<div className="h-3.5 w-3/4 animate-pulse rounded bg-foreground/[0.08]" />
							<div className="h-3.5 w-full animate-pulse rounded bg-foreground/[0.06]" />
							<div className="h-3.5 w-5/6 animate-pulse rounded bg-foreground/[0.06]" />
						</div>
						<div className="border-l-[calc(3ch-14px)] border-muted-foreground/20 bg-card/60 py-2.5 pl-[14px] pr-4">
							<div className="h-3 w-10 animate-pulse rounded bg-foreground/[0.08]" />
							<div className="mt-2 h-3.5 w-2/3 animate-pulse rounded bg-foreground/[0.06]" />
						</div>
						<div className="space-y-2.5">
							<div className="h-3.5 w-4/5 animate-pulse rounded bg-foreground/[0.08]" />
							<div className="h-3.5 w-11/12 animate-pulse rounded bg-foreground/[0.06]" />
							<div className="h-3.5 w-3/5 animate-pulse rounded bg-foreground/[0.05]" />
						</div>
					</div>

					<div className="pointer-events-none absolute inset-x-0 bottom-0">
						<div className="h-24 bg-gradient-to-t from-background via-background/85 to-transparent" />
						<div className="bg-background pb-5">
							<div className="lh-chat-dock mx-auto w-full max-w-[46rem] px-4">
								<div className="lh-float-panel h-13 w-full" />
								<div className="h-7" />
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
