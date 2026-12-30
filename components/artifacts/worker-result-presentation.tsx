"use client";

import { useState, type ReactNode } from "react";
import { CheckIcon } from "lucide-react";
import { Hint } from "@/components/ui/hint";
import { TranscriptChevron, TranscriptSummary } from "@/components/transcript-entry";

/** Shared research/PDF completion grammar. The host owns the summary; only
 * the expanded body is replaceable by a plugin renderer. */
export function WorkerResultDetails({ heading, children, icon = <CheckIcon aria-hidden="true" className="size-3.5 shrink-0" />, testId, headerTestId, headerTooltip, lazy = false }: {
	heading: ReactNode;
	children: ReactNode;
	icon?: ReactNode;
	testId?: string;
	headerTestId?: string;
	headerTooltip?: string;
	/** Defer mounting heavy expanded body (e.g. Streamdown briefs) until opened. */
	lazy?: boolean;
}) {
	const [opened, setOpened] = useState(!lazy);
	const summary = (
		<TranscriptSummary data-testid={headerTestId} className="relative select-none">
			{icon}
			{heading}
			<TranscriptChevron />
		</TranscriptSummary>
	);
	return (
		<details
			data-testid={testId}
			className="w-full text-xs text-muted-foreground"
			onToggle={lazy ? (event) => { if (event.target === event.currentTarget && event.currentTarget.open) setOpened(true); } : undefined}
		>
			{headerTooltip ? <Hint label={headerTooltip}>{summary}</Hint> : summary}
			{opened && <div className="mt-2">{children}</div>}
		</details>
	);
}
