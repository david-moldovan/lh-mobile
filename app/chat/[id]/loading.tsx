export default function ChatLoading() {
	return (
		<div className="flex h-dvh min-w-0 flex-col bg-background" aria-busy="true" aria-label="Loading session">
			<div className="flex h-15 shrink-0 items-center gap-3 border-b border-border px-4">
				<div className="h-4 w-44 animate-pulse rounded bg-muted/70" />
				<div className="flex-1" />
				<div className="h-4 w-16 animate-pulse rounded-full bg-muted/60" />
			</div>
			<div className="flex-1 overflow-hidden">
				<div className="mx-auto flex w-full max-w-[46rem] flex-col gap-5 px-6 pt-8">
					<div className="space-y-2.5">
						<div className="h-3.5 w-3/4 animate-pulse rounded bg-muted/60" />
						<div className="h-3.5 w-full animate-pulse rounded bg-muted/50" />
						<div className="h-3.5 w-5/6 animate-pulse rounded bg-muted/50" />
					</div>
					<div className="space-y-2.5 pt-2">
						<div className="h-3.5 w-2/3 animate-pulse rounded bg-muted/50" />
						<div className="h-3.5 w-11/12 animate-pulse rounded bg-muted/40" />
					</div>
				</div>
			</div>
			<div className="shrink-0 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
				<div className="mx-auto w-full max-w-[46rem] px-4">
					<div className="lh-float-panel h-13 w-full animate-pulse rounded-2xl bg-card/80" />
				</div>
			</div>
		</div>
	);
}
