import {
	sourceTextJumpId,
	textPartMessageId,
	type LhViewMessage,
} from "@/src/core";

/**
 * Initial number of projected transcript rows rendered at the tail of a
 * session on open. Each row is a full learner message or grouped assistant
 * response (~5 full Q&A turns = several viewport heights), so small sessions
 * and test fixtures render completely while long sessions avoid mounting
 * hundreds of off-screen Markdown/KaTeX/Mermaid trees before first paint.
 */
export const INITIAL_TAIL_ROWS = 10;

/** Number of earlier rows prepended per scroll-up batch. */
export const LOAD_MORE_BATCH = 12;

/** Deterministic initial slice start for both SSR and client hydration. */
export function initialWindowStart(totalRows: number, tailRows = INITIAL_TAIL_ROWS): number {
	if (totalRows <= tailRows) return 0;
	return totalRows - tailRows;
}

/** Clamp a stored windowStart after transcript rows shrink or grow. */
export function clampWindowStart(
	windowStart: number,
	totalRows: number,
	tailRows = INITIAL_TAIL_ROWS,
): number {
	if (windowStart <= 0 || totalRows <= tailRows) return 0;
	return Math.min(windowStart, totalRows - tailRows);
}

/**
 * Locate the transcript row index that owns a `#message-...` anchor or
 * `data-source-message-id` citation target. Returns -1 when not found.
 */
export function rowIndexForMessageId(
	rows: readonly { message: LhViewMessage }[],
	messageId: string,
	sourceTextParts: ReadonlyMap<string, string>,
): number {
	if (!messageId) return -1;
	for (let i = 0; i < rows.length; i++) {
		const msg = rows[i]!.message;
		if (msg.id === messageId) return i;
		for (const part of msg.parts) {
			if (part.sourceMessageId === messageId) return i;
			if (part.type === "text") {
				if (textPartMessageId(part.id) === messageId) return i;
				if (sourceTextJumpId(part, sourceTextParts) === messageId) return i;
			}
		}
	}
	return -1;
}
