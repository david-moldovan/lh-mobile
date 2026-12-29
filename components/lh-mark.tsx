/**
 * LhMark — the mLearn learning-graph mark, inlined as JSX so it rides along
 * with the components (no network fetch, recolorable, crisp at any size).
 * 764×764 viewBox tightly cropped around the graph, no padding: sizing/padding
 * is the consumer's job. The learned path and faded branches follow the strong
 * line ink (white in dark, the foreground in light); the target node stays
 * indigo-blue (#818cf8).
 *
 * Used in the sidebar header, closed-sidebar toggle, and PWA install gate.
 */
export function LhMark({ className = "" }: { className?: string }) {
	return (
		<svg viewBox="148 118 764 764" className={className} aria-hidden="true">
			<g style={{ opacity: 0.3 }}>
				<line
					x1="230"
					y1="360"
					x2="390"
					y2="560"
					strokeWidth="28"
					strokeLinecap="round"
					style={{ stroke: "var(--lh-line-strong)" }}
				/>
				<line
					x1="570"
					y1="620"
					x2="820"
					y2="720"
					strokeWidth="28"
					strokeLinecap="round"
					style={{ stroke: "var(--lh-line-strong)" }}
				/>
				<circle cx="230" cy="360" r="48" style={{ fill: "var(--lh-line-strong)" }} />
				<circle cx="820" cy="720" r="52" style={{ fill: "var(--lh-line-strong)" }} />
			</g>
			<g>
				<line
					x1="220"
					y1="770"
					x2="390"
					y2="560"
					strokeWidth="44"
					strokeLinecap="round"
					style={{ stroke: "var(--lh-line-strong)" }}
				/>
				<line
					x1="390"
					y1="560"
					x2="570"
					y2="620"
					strokeWidth="44"
					strokeLinecap="round"
					style={{ stroke: "var(--lh-line-strong)" }}
				/>
				<line
					x1="570"
					y1="620"
					x2="650"
					y2="390"
					strokeWidth="44"
					strokeLinecap="round"
					style={{ stroke: "var(--lh-line-strong)" }}
				/>
				<line
					x1="650"
					y1="390"
					x2="810"
					y2="250"
					strokeWidth="44"
					strokeLinecap="round"
					style={{ stroke: "var(--lh-line-strong)" }}
				/>
				<circle cx="220" cy="770" r="62" style={{ fill: "var(--lh-line-strong)" }} />
				<circle cx="390" cy="560" r="62" style={{ fill: "var(--lh-line-strong)" }} />
				<circle cx="570" cy="620" r="62" style={{ fill: "var(--lh-line-strong)" }} />
				<circle cx="650" cy="390" r="62" style={{ fill: "var(--lh-line-strong)" }} />
			</g>
			<circle cx="810" cy="250" r="92" fill="#818cf8" />
		</svg>
	);
}
