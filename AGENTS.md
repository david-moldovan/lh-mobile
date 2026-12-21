<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# No guessing

Human holds all design authority—never guess design or implementation choices (naming, behavior, data shapes, UX, defaults, scope, wording). If even slightly unsure, STOP and ask with the question tool (early, specific, one question per call). Investigate and plan first, get user approval, then execute the approved plan mechanically.

# Codebase exploration (Graphify)

Never scan, walk, or grep the full codebase. Always query `graphify-out/graph.json` first via `graphify` MCP tools or CLI:
- Terse `file:line`: `graphify def|callers|callees|outline|importers|tests <target>`, `graphify chain <from> <to>` (`callers` already cross-checks `rg`; don't re-grep).
- Broader/docs: `graphify query "<q>"`, `graphify path "<A>" "<B>"`, `graphify explain "<X>"`, `graphify section "<heading>"`.
- Read raw files (targeted lines only) solely when editing/inspecting needed code or when the graph lacks detail. Never read `graph.json` as text; read `GRAPH_REPORT.md` only if queries fall short.
- Pass this rule to code-exploring subagents. Run `graphify update .` after code edits.
