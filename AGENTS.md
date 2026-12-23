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

# Desktop app rebuilds (Linux)

The daily desktop shortcut launches the pre-built unpacked app (`dist/linux-unpacked/learnharness`, `userData` `~/.config/LearnHarness`). Do not point launchers back at `scripts/start-linux.sh` (it runs `desktop:dev` and overwrites the `.desktop` entries).

- **Do not rebuild on launch or for minor edits** (CSS, small UI/copy tweaks). Leave the packaged app as-is; preview minor edits in dev mode (HMR, separate `~/.config/LearnHarness-dev` profile) without rebuilding plugins:
  `npx concurrently -k "npx next dev -H localhost" "LH_DEV_URL=http://localhost:3000 npx electron ."`
- **Rebuild on major updates** via `npm run desktop:linux`: pulled/merged updates, dependency changes, `plugins/` changes, significant app/server/Electron changes, or when the user asks to update the daily app.
- **Faster partial rebuilds** (when updating the daily app):
  - App code only (no `plugins/` changes): `NODE_OPTIONS=--max-old-space-size=4096 npx next build && node scripts/build-server.mjs && npx electron-builder --linux --x64 --dir`
  - `electron/` only: `npx electron-builder --linux --x64 --dir`
  - Keep `NODE_OPTIONS=--max-old-space-size=4096` for `next build` on this machine (default heap OOMs during type-check on 3.7 GB RAM).

## Execution & Context Hygiene

- **Graphify:** Query via `graphify query "<question>"`. Never read `GRAPH_REPORT.md` or `graph.json` directly into context.
- **Scoped Tests:** While debugging, run only the single failing file or test case (e.g., `vitest run <file>`, `pytest -k <name>`). Run the full suite once before completion.
- **Output Filtering:** Never dump raw logs into context. Restrict verbose test/build output to failing assertions and stack traces via runner flags, `grep`, or `tail`.
- **Loop Breaker:** After 2 failed fixes on the same test, stop editing. List what failed and why, then challenge your root-cause assumption before attempting fix #3.
