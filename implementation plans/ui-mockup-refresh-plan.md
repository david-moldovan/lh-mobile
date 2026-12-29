# UI Mockup Refresh — Implementation Plan

## Goal

Bring every remaining design change prototyped in `docs/ui-prototype.html` into the mLearn app as simply and cleanly as possible, with minimal CSS/DOM bloat and a single set of shared design tokens so spacing and corner radii can be tuned from one place.

---

## Context & Decisions (from UI group threads)

Across the UI design threads, the following decisions were finalized:

1. **Already implemented in the working tree on `feat/ui-refresh` (uncommitted; verify and preserve, do not redo):**
   - **Typography** (`UI Font Exploration`): `Bricolage Grotesque` (`--font-title`), `DM Sans` (`--font-ui`, `--font-prose`), `JetBrains Mono` (`--font-mono`). Default reading font fallback and settings menu labels updated to `DM Sans`; unused `lh-cmu` `@font-face` removed.
   - **Default themes & two-option selector** (`Gruvbox default themes and two-option selector`):
     - Dedicated 2-column **Default themes** selector: **GitHub Light** (`github-light`) and **GitHub Dark** (`github-dark`, factory default).
     - **Other themes** 3-column grid: **LearnHarness** (`learnharness`, preserving previous `#141414` default), **Gruvbox Dark** (`gruvbox-dark`), **Gruvbox Light** (`gruvbox-light`), remaining built-in presets, and custom themes (`Import JSON`).
     - Synced across `src/core/themes.ts`, `src/core/settings.ts`, `app/globals.css`, `app/layout.tsx`, `app/manifest.ts`, `electron/appearance-chrome.cjs`, `components/settings/theme-cards.tsx`, `docs/themes.md`, and tests.
   - **Sidebar lesson rows** (`Gruvbox default themes and two-option selector`): `SessionRow` and `RenameRow` in `components/sidebar.tsx` updated with `rounded-md` and outer padding (`px-1.5 py-0.5`, compensated inner `paddingLeft`).

2. **Remaining changes in `docs/ui-prototype.html` to implement in the app (`UI Mockup: Floating Primary Sidebar & Top Bar`):**
   - **Floating primary sidebar**: Inset from screen edges by equal padding (`--lh-float-inset: 12px`), rounded corners (`--lh-float-radius: 12px`), elevated floating surface (`--lh-float-surface`), subtle border (`--lh-float-border`), and theme-tuned drop shadow (`--lh-float-shadow`).
   - **Floating primary top title bar**: Primary page `TopBar` only (Chat, Plugin View, Chain Table). Equal `12px` top/side inset aligned flush with the top of the floating sidebar, matching radius, surface, border, and shadow.
   - **Right panel stays untouched**: Secondary/inspector `RightPanelRegion` and its inner `TopBar` remain edge-to-edge as-is.
   - **Closed-sidebar top-left button**: When the sidebar is **open**, keep the sidebar header as-is (`LhMark` home link + `PanelLeftCloseIcon`). When the sidebar is **closed**, show the app icon (`LhMark`, `size-6`) at rest instead of `PanelLeftOpenIcon`, and crossfade to `PanelLeftOpenIcon` (`size-4`) on hover (and keyboard `:focus-visible`). Preserve exact click behavior, `aria-label="Open sidebar"`, `Hint`, and lockstep collapse animation across all views.
   - **Unified floating corner radius**: All floating panels, bottom docks, popup menus, popovers, floating windows, and modal dialogs share `var(--lh-float-radius)` (default `12px`), with concentric inner controls using `var(--lh-float-inner-radius)` (`max(4px, calc(var(--lh-float-radius) - 4px))` = `8px`). Pill-shaped controls (`rounded-full`, e.g., model pills, plan chip, chain selection pill) and small inline controls/tooltips (`rounded-md`) stay untouched.
   - **Consistent edge inset on chrome-less views**: Home (Graph & Minimal) and New Session floating top-left/top-right chrome adopt `var(--lh-float-inset)` (`12px`) so all screens share one edge rhythm.
   - **Heading weight default (`700`)**: Align default markdown heading weight (`--lh-heading-weight` and `factorySettings().appearance.mdRendering.headingWeight`) to `700` to match the `bricolage-dm` prototype preset.
   - **Home Graph closed-sidebar button background**: Give the closed-sidebar `SidebarToggle` on Home Graph `bg-background` (matching `RightPanelRevealButton`) so graph edges/nodes do not bleed behind `LhMark`.

---

## Scope

### In Scope
- Single-source CSS tokens, Tailwind v4 `@utility` classes, `--lh-heading-weight: 700` default (synced with `src/core/settings.ts`), and centralized floating-surface rules in `app/globals.css`.
- Floating primary sidebar shell in `components/sidebar.tsx` (desktop inline + clean mobile drawer handling).
- Closed-sidebar reopen button icon crossfade in `SidebarToggle` (`components/sidebar.tsx`).
- Floating primary `TopBar` in `components/top-bar.tsx`, opting out only in `components/right-panel.tsx`.
- Consistent `var(--lh-float-inset)` on Home, Minimal Home, New Session, Graph Chrome, and Plugin Graph Actions.
- Unified `var(--lh-float-radius)` (and concentric `var(--lh-float-inner-radius)`) across:
  - Bottom docks + `ReadingThinkingField` + concentric composer/dock inner controls (including `PluginQuestionDock`).
  - Graph floating chrome/popups + `ChainTableBody` toolbar inputs + chrome-less `SidebarToggle` & `RightPanelRevealButton`.
  - All `MenuShell` menus, `AnchoredPopover` popovers, and `HostDialog` modals via centralized selectors (avoiding 25+ repetitive call-site edits).
  - `FloatingWindow` (undocked frame), `StatsBar` (`.lh-stats-detail`), and `UpdateBanner`.
- Electron merged-chrome compatibility (macOS `trafficLightPosition` & gutters, Windows/Linux WCO margin offset, top-edge `12px` drag strip) and Mobile PWA (`< 640px`) safe-area rules.
- Updating affected unit/render/CSS tests and running `graphify update .`.

### Out of Scope / Exclusions
- Converting the right panel (`RightPanelRegion`) into a floating panel (explicitly deferred).
- Re-implementing typography, themes, or sidebar lesson row padding (already in the working tree on `feat/ui-refresh`).
- Committing `docs/ui-prototype.html` (keep untracked unless the user explicitly asks to commit or delete it).
- Changing non-floating cards/inputs/tooltips or `rounded-full` pills.

---

## Key Files & Codebase References

- **Tokens, `@utility`, Electron & Mobile CSS:** `app/globals.css`
- **Settings Default Heading Weight:** `src/core/settings.ts` (`factorySettings().appearance.mdRendering.headingWeight`: `900` -> `700`)
- **Primary Sidebar, Top Drag Strip & Reopen Toggle:** `components/sidebar.tsx` (`AppShell`, `SidebarProvider`, `SidebarToggle`, `SessionsSidebar`)
- **Electron Chrome:** `electron/main.cjs` (`trafficLightPosition`)
- **Top Bar & Consumers:**
  - `components/top-bar.tsx` (`TopBar`)
  - `components/right-panel.tsx` (`RightPanelRegion` — `floating={false}`; `RightPanelRevealButton` — `floating` radius)
  - `components/chat.tsx` (`TopBar`, `DockOverlay`, `SessionFind`)
  - `components/plugin-view.tsx` (`TopBar`)
  - `components/chain-table.tsx` (`TopBar`, inner toolbar controls)
- **Chrome-less Surfaces & Graph Chrome:**
  - `components/home.tsx`
  - `components/new-session.tsx`
  - `components/graph-view.tsx`
  - `components/minimal-home.tsx`
  - `components/notes-import.tsx`
  - `components/graph-folder-filter.tsx`
  - `components/plugin-chrome.tsx`
- **Docks & Concentric Inner Controls:**
  - `components/chat.tsx`, `components/home.tsx`, `components/new-session.tsx`, `components/plugin-composer.tsx`, `components/reading-thinking.tsx`
  - `components/composer.tsx`, `components/attach-files-button.tsx`, `components/question-dock.tsx`, `components/practice-dock.tsx`, `components/plugin-question-dock.tsx`
- **Centralized Floating Surface Primitives (replaces 25+ individual edits):**
  - `components/menu-shell.tsx` (already emits `data-lh-menu=""` on all 22 `MenuShell` sites)
  - `components/anchored-popover.tsx` (already emits `data-lh-popover=""` on all 6 `AnchoredPopover` sites)
  - `components/host-dialog.tsx` (stamp `data-lh-dialog-frame=""` once in `OpenHostDialog` to cover all 14 `HostDialog` modals)
  - `components/floating-window.tsx`, `components/stats-bar.tsx`, `components/update-banner.tsx`
- **Key Tests to Check / Update:**
  - `tests/render-sidebar.test.tsx`, `tests/render-sidebar-folders.test.tsx`
  - `tests/render-new-session.test.tsx`, `tests/plugin-ui.test.tsx`
  - `tests/page-surface-integration.test.tsx` (both CSS regexes and `w-full` check on `PluginViewScreen`)
  - `tests/plugin-chrome.test.tsx` (`top-11` / `p-2` assertions on `PluginGraphActions`)
  - `tests/render-composer.test.tsx` (`rounded-[10px]` assertion)
  - `tests/plugin-question-components.test.tsx` (`rounded-[10px]` assertion on `thinking-field`)
  - `tests/desktop-platform.test.ts` (`trafficLightPosition` assertion)
  - `tests/settings-pure.test.ts`, `tests/settings.test.ts`, `tests/settings-resolution.test.ts` (default `headingWeight`: `900` -> `700`)
  - `tests/plugin-view-shell.test.tsx`, `tests/plugin-knowledge-picker.test.tsx`
  - `tests/render-settings.test.tsx`, `tests/render-minimal-home.test.tsx`, `tests/light-surfaces.test.tsx`

---

## Implementation Steps

### Step 1 — Define Shared Floating Tokens, Tailwind v4 `@utility` & Centralized Rules (`app/globals.css`)

Keep styling centralized and bloat-free so changing `--lh-float-inset` or `--lh-float-radius` updates the entire app from one place:

1. Add floating tokens in `:root, .dark`:
   ```css
   --lh-float-inset: 12px;
   --lh-float-radius: 12px;
   --lh-float-inner-radius: max(4px, calc(var(--lh-float-radius) - 4px));
   --lh-float-surface: var(--card);
   --lh-float-border: color-mix(in oklab, var(--border) 85%, transparent);
   --lh-float-shadow: 0 8px 24px -6px rgb(0 0 0 / 0.32), 0 2px 6px -2px rgb(0 0 0 / 0.22);
   ```
2. Override shadow in `.light`:
   ```css
   --lh-float-shadow: 0 8px 24px -6px rgb(0 0 0 / 0.10), 0 2px 6px -2px rgb(0 0 0 / 0.06);
   ```
3. Declare reusable surface utilities with Tailwind v4 **`@utility`** (NOT `@layer components`, which loses to `@layer utilities` and is ignored by `tailwind-merge`):
   - `@utility lh-float-panel`: `border: 1px solid var(--lh-float-border); border-radius: var(--lh-float-radius); background: var(--lh-float-surface); box-shadow: var(--lh-float-shadow);`
   - `@utility lh-float-chrome`: translucent glass variant for graph pills/gear/filter (`border: 1px solid var(--lh-float-border); border-radius: var(--lh-float-radius); background: color-mix(in oklab, var(--lh-float-surface) 85%, transparent); box-shadow: var(--lh-float-shadow); backdrop-filter: blur(8px);`)
   - For border-radius overrides on components using `cn(...)` (`<Button>`, `FloatingWindow`, etc.), use Tailwind v4's native CSS-variable utility **`rounded-(--lh-float-radius)`** and **`rounded-(--lh-float-inner-radius)`**, which `twMerge` properly deduplicates against `rounded-md`/`rounded-xl`/`rounded-2xl`.
4. Add one unlayered centralized rule covering all **22 `MenuShell` sites**, all **6 `AnchoredPopover` sites**, and all **14 `HostDialog` modal frames** (excluding `PluginKnowledgePicker`'s full-bleed `.inset-0` wrapper):
   ```css
   [data-lh-menu],
   [data-lh-popover],
   [data-lh-dialog-frame]:not(.inset-0) {
   	border-radius: var(--lh-float-radius);
   	border-color: var(--lh-float-border);
   }
   ```
5. Update default `--lh-heading-weight` from `900` to `700` in `app/globals.css` (lines 100 & 498 fallback) and in `src/core/settings.ts` (`mdRendering.headingWeight: 700` at line 627). Keep validation/clamp range at `100..900`.

### Step 2 — Floating Primary Sidebar & Top Drag Strip (`components/sidebar.tsx`, `electron/main.cjs`, `app/globals.css`)

1. **Preserve total desktop width (`w-72` = 288px)** to avoid churning `SIDEBAR_AUTOCLOSE = 928`, `electron/main.cjs`, `right-panel.tsx`'s `18 * rem` math, and existing width tests:
   - Desktop `<aside>`:
     - Extend `SidebarProvider`'s `.sidebar-motion` transition list from `transition-[width,margin,opacity]` to `transition-[width,margin,padding,opacity]`.
     - When `open`: `relative z-30 w-72 py-[var(--lh-float-inset)] pl-[var(--lh-float-inset)] opacity-100 overflow-visible` (shadow is never clipped while open).
     - When `!open`: `w-0 py-[var(--lh-float-inset)] pl-0 opacity-0 overflow-hidden pointer-events-none`.
   - Desktop inner card `<div>`:
     - Replace `w-72 border-r bg-background` with `lh-float-panel w-[calc(18rem-var(--lh-float-inset))] overflow-hidden` (`276px` inner card + `12px` left inset = `288px` total footprint; `overflow-hidden` clips session rows and overlay scrollbar cleanly to `--lh-float-radius`).
2. **Mobile drawer (`isMobileDrawer`, `< 640px` web)**:
   - Keep slide-over `fixed inset-y-0 left-0` drawer behavior and `translate-x-0` / `-translate-x-full` animation.
   - **Remove `shadow-2xl` from `<aside>`** so no rectangular shadow paints over transparent inset padding.
   - Toggle `overflow-visible` only when `drawerOpen` (use `overflow-hidden` when `!drawerOpen` so no shadow leaks at `-translate-x-full`).
   - Move safe-area clearance to `<aside>` padding (`pt-[max(var(--lh-float-inset),env(safe-area-inset-top))] pb-[max(var(--lh-float-inset),env(safe-area-inset-bottom))] pl-[max(var(--lh-float-inset),env(safe-area-inset-left))] pr-0`) and apply `lh-float-panel overflow-hidden` to the inner drawer card so it clears notches/home indicators cleanly.
3. **Top-edge `12px` drag strip (`AppShell`, `components/sidebar.tsx`)**:
   - Render `<div aria-hidden="true" className="lh-drag fixed inset-x-0 top-0 h-[var(--lh-float-inset)]" />` **first inside `AppShell`** (before `<SessionsSidebar />`) so the `0..12px` inset above the floating sidebar and floating `TopBar` stays draggable in Electron while DOM-order subtraction preserves every later `no-drag` control.
4. **Electron macOS traffic-light alignment (`electron/main.cjs`, `app/globals.css`)**:
   - Shift `trafficLightPosition` in `electron/main.cjs` from `{ x: 16, y: 22.5 }` to `{ x: 28, y: 34.5 }` (offset by the `12px` inset so lights sit centered vertically at `y = 42px` inside the `y = 12..72px` floating sidebar header and `TopBar`).
   - Update `--lh-traffic-lights-width: 104px` and `--lh-traffic-lights-height: 72px` in `app/globals.css` (consumed by `floatingViewport()` in `components/floating-window.tsx`).
   - Update `.lh-electron[data-lh-platform="darwin"] .lh-lights-gutter` to:
     `padding-left: max(1rem, calc(var(--lh-traffic-lights-width) / var(--lh-zoom) - var(--lh-float-inset)));`

### Step 3 — Closed-Sidebar Top-Left Reopen Button (`components/sidebar.tsx`)

Update `SidebarToggle` once so every view (Chat, Home, Minimal Home, New Session, Plugin View, Chain Table) inherits the behavior automatically:

1. Keep `sidebarToggleFootprint(open)`, `Hint label="Open sidebar" action="toggle-sidebar"`, `aria-label="Open sidebar"`, `aria-hidden={open}`, `tabIndex={open ? -1 : 0}`, and `onClick={toggle}` unchanged.
2. Add optional `className?: string` (or `floating?: boolean`) prop so chrome-less headers on `home.tsx` / `new-session.tsx` can pass `rounded-(--lh-float-radius)`, and pass `bg-background` when Home is rendering the graph (`rendering === true`, matching `RightPanelRevealButton`) so graph edges do not bleed behind `LhMark`.
3. Inside `<Button>`, add `group relative` and render two stacked `aria-hidden="true"` spans:
   - Use **`transition-[opacity,scale] duration-120 motion-reduce:transition-none`** (NOT `transition-[opacity,transform]` — Tailwind v4's `scale-92` sets the standalone CSS `scale` property, which does not animate under `transform`).
   - Rest state (app icon): `<LhMark className="size-6" />` — `opacity-100 scale-100 group-hover:opacity-0 group-hover:scale-92 group-focus-visible:opacity-0 group-focus-visible:scale-92`
   - Hover / focus-visible state (open-sidebar icon): `<PanelLeftOpenIcon className="size-4" />` — `opacity-0 scale-92 group-hover:opacity-100 group-hover:scale-100 group-focus-visible:opacity-100 group-focus-visible:scale-100`
4. Open sidebar header (`LhMark` home link + `PanelLeftCloseIcon`) stays completely unchanged.

### Step 4 — Floating Primary Top Title Bar (`components/top-bar.tsx`, `components/right-panel.tsx`, `components/session-find.tsx`, `app/globals.css`)

1. Add `floating = true` prop to `TopBar` in `components/top-bar.tsx`:
   - Pass `floating={false}` in `components/right-panel.tsx` (the **only** secondary/inspector `TopBar`). Right panel stays edge-to-edge and visually untouched.
   - Primary `TopBar` (`floating={true}` — Chat, Plugin View, Chain Table):
     - Apply `lh-top-bar-float lh-float-panel relative z-20 mx-[var(--lh-float-inset)] mt-[var(--lh-float-inset)] px-3.5` (replacing `border-b border-border px-3`).
     - When `companionReveal` is set on a floating `TopBar`, omit `w-full` (use `min-w-0 max-w-full`, letting `flex-col` stretch width naturally) so `w-full` + `mx-[var(--lh-float-inset)]` never causes a `24px` horizontal overflow.
   - Non-floating `TopBar` (`floating={false}`): retains exact existing `border-b border-border px-3` classes.
2. **Do NOT add `z-[1]` to `.lh-chat-session-layout` / `[data-page-main-body]`**:
   - Leave `[data-page-main-body]` at `z-index: auto`. `TopBar` (`relative z-20`) already casts its shadow cleanly over scrolling transcript content while `SurfaceRegion` overlays (`z-index: 101+`) remain un-trapped in `FilePathDropZone`'s outer `isolate` context. (Also required by `tests/page-surface-integration.test.tsx:103-104`.)
3. **`SessionFind` bar (`components/session-find.tsx`)**:
   - Style the inline ⌘F bar beneath the floating `TopBar` as a matching inset card (`mx-[var(--lh-float-inset)] mt-2 rounded-(--lh-float-radius) border border-[var(--lh-float-border)] bg-[var(--lh-float-surface)] px-4`, replacing `border-b border-border px-6`).
4. **Electron & Mobile CSS rules (`app/globals.css`)**:
   - **macOS closed toggle inside floating `TopBar`**: subtract `var(--lh-float-inset)` inside `.lh-top-bar-float .lh-closed-toggle`:
     `margin-left: max(0px, calc(var(--lh-traffic-lights-width) / var(--lh-zoom) - var(--lh-float-inset)));`
   - **macOS chrome-less headers (`Home` / `NewSession`)**: add vertical alignment for `.lh-closed-toggle` so `SidebarToggle` centers with the shifted `trafficLightPosition` (`y = 34.5`).
   - **Windows/Linux WCO (`win32` / `linux`)**: `titleBarOverlay` paints an opaque `#0d1117` native box at `top: 0, right: 0` above WebContents, which would slice off the top-right corner of a floating `TopBar` when the right panel is closed.
     - Offset `margin-right` on `.lh-electron:is([data-lh-platform="win32"], [data-lh-platform="linux"]) header.lh-top-bar-float:has(> [data-right-panel-reveal]:not([hidden]))` to `calc(var(--lh-float-inset) + var(--lh-wco-right, 0px))`.
     - Guard `header.lh-wco-gutter:not(.lh-top-bar-float):has(> [data-right-panel-reveal]:not([hidden]))` so floating bars do not double-pad `--lh-wco-right`.
     - `TopBar`'s `ResizeObserver` then naturally measures `rect.right <= 100vw - wcoRight` and sets `.lh-wco-gutter` padding to `0px`.
   - **Mobile (`@media (max-width: 639px)`)**:
     - Target **`header.lh-top-bar-float`** directly (not `[data-page-frame] header.h-15:...`, which misses portaled `ChainTableOverlay` in `plugin-knowledge-picker.tsx`).
     - Keep `height: 3.75rem` and apply safe-area clearance to margins (`margin-top: max(var(--lh-float-inset), env(safe-area-inset-top))`, `margin-left/right: max(var(--lh-float-inset), env(safe-area-inset-left/right))`).

### Step 5 — Consistent Edge Inset on Chrome-Less Surfaces (`home.tsx`, `new-session.tsx`, `graph-view.tsx`, `minimal-home.tsx`, `plugin-chrome.tsx`, `app/globals.css`)

1. `components/home.tsx` (`TOP_ROW`): change `gap-2 px-3 py-2` to **`gap-3 p-[var(--lh-float-inset)]`** (`gap-3` matches `sidebarToggleFootprint(true)`'s `-mr-3` so `graph-folder-filter-slot` aligns flush with `PluginGraphActions` directly beneath it when the sidebar is open).
2. `components/new-session.tsx` (floating `<header>`): change `px-3 py-2` to `p-[var(--lh-float-inset)]`.
3. `components/graph-view.tsx` and `components/minimal-home.tsx` (`[data-graph-right-chrome]`): change `top-2` to `top-[var(--lh-float-inset)]`.
4. `app/globals.css`:
   - `.lh-wco-floating`: replace `right: calc(0.5rem + ...)` with `right: calc(var(--lh-float-inset) + ...)`.
   - Mobile `[data-graph-right-chrome]` (`@media (max-width: 639px)`): replace `0.5rem` with `var(--lh-float-inset)`.
   - Mobile chrome-less `TOP_ROW` rule (`[data-page-frame] > div > header.top-0, [data-page-main-body] > div > .top-0`): update `padding-top: max(var(--lh-float-inset), env(safe-area-inset-top))` and `padding-left/right: max(var(--lh-float-inset), env(safe-area-inset-left/right))` so it does not override `p-[var(--lh-float-inset)]` back to `8px`.
5. `components/plugin-chrome.tsx` (`PluginGraphActions`):
   - Update `p-2` to `p-[var(--lh-float-inset)]`.
   - Update **`w-[3.25rem]`** to **`w-[calc(2.25rem+2*var(--lh-float-inset))]`** (otherwise `24px` horizontal padding clips the `size-9` buttons inside `overflow-y-auto`).
   - Update `top-11` to `top-[calc(var(--lh-float-inset)+2.25rem)]` (`48px`), AND update the two unlayered CSS overrides in `app/globals.css` (`.lh-plugin-graph-closed` and mobile `[data-testid="plugin-graph-actions"]`) to match `calc(var(--lh-float-inset) + 2.25rem)` (and `max(calc(var(--lh-float-inset) + 2.25rem), calc(44px / var(--lh-zoom)))` on `darwin`) so they don't collapse it back to `44px`.

### Step 6 — Unify Corner Radius & Floating Surface Styling

1. **Centralized dialog stamp (`components/host-dialog.tsx`)**:
   - In `OpenHostDialog`'s `cloneElement(frame, ...)`, add `"data-lh-dialog-frame": ""`. Together with Step 1.4's CSS rule, this covers all **14 `HostDialog` modal dialogs**, all **22 `MenuShell` menus**, and all **6 `AnchoredPopover` popovers** with zero call-site edits.
2. **Bottom docks, `ReadingThinkingField` & concentric inner controls**:
   - Outer dock shell (`rounded-2xl border bg-card shadow-lg` -> `lh-float-panel`):
     - `components/chat.tsx` (`shellRef` dock shell + reconciliation alert banner)
     - `components/home.tsx` (`[data-attachment-composer]`)
     - `components/new-session.tsx` (`[data-attachment-composer]`)
     - `components/plugin-composer.tsx` (composer frame)
   - `components/reading-thinking.tsx` (`ReadingThinkingField`): `rounded-2xl` -> `rounded-(--lh-float-radius)`.
   - Concentric inner controls (`rounded-[10px]` -> `rounded-(--lh-float-inner-radius)`):
     - `components/composer.tsx` (send/stop & next-problem buttons)
     - `components/attach-files-button.tsx` (paperclip trigger button; popup menu `rounded-lg` -> `lh-float-panel`)
     - `components/question-dock.tsx` (thinking box)
     - `components/practice-dock.tsx` (thinking box)
     - `components/plugin-question-dock.tsx` (thinking box)
3. **Graph floating chrome, `ChainTableBody` toolbar & chrome-less icon buttons**:
   - `components/graph-view.tsx`: search pill box, chains pill box, gear button, gear settings popover, cost breakdown card, node detail card (`lh-float-chrome` / `lh-float-panel`); inner search input, chains button, cost button (`rounded-(--lh-float-inner-radius)`).
   - `components/minimal-home.tsx`: chains pill box (`lh-float-chrome`) and inner button (`rounded-(--lh-float-inner-radius)`).
   - `components/notes-import.tsx`: import pill box (`lh-float-chrome`), inner button (`rounded-(--lh-float-inner-radius)`), dropdown menu (`lh-float-panel`).
   - `components/graph-folder-filter.tsx`: trigger button (`rounded-(--lh-float-radius)`) and dropdown panel (`lh-float-chrome`).
   - `components/plugin-chrome.tsx`: `PluginGraphActions` buttons (`lh-float-chrome`), top-bar overflow popover/menu (`rounded-(--lh-float-radius)`).
   - `components/chain-table.tsx`: add-folder button and search input inside floating `TopBar` (`rounded-lg` -> `rounded-(--lh-float-inner-radius)`).
   - `components/home.tsx`: floating `SidebarToggle` (`rounded-(--lh-float-radius)` + `bg-background` when `rendering === true`); `components/new-session.tsx`: floating `SidebarToggle` (`rounded-(--lh-float-radius)`).
   - `components/right-panel.tsx`: floating `RightPanelRevealButton` (`floating={true}` -> add `rounded-(--lh-float-radius)`).
4. **Remaining standalone floating surfaces**:
   - `components/floating-window.tsx`: undocked frame `rounded-xl` -> `rounded-(--lh-float-radius)`.
   - `components/stats-bar.tsx`: `.lh-stats-detail` card `rounded-xl` -> `rounded-(--lh-float-radius)`.
   - `components/update-banner.tsx`: `rounded-lg` -> `rounded-(--lh-float-radius)`.

### Step 7 — Update Affected Tests & Code Graph

1. Update tests with pinned old class/CSS assertions:
   - `tests/desktop-platform.test.ts` (`trafficLightPosition`: `{ x: 28, y: 34.5 }`)
   - `tests/page-surface-integration.test.tsx`:
     - `.lh-wco-floating` regex (`0.5rem` -> `var(--lh-float-inset)`)
     - `header.lh-wco-gutter` regex (if guarded with `:not(.lh-top-bar-float)`)
     - `PluginViewScreen` `TopBar` assertion (`w-full` removed; assert `min-w-0`, `max-w-full`, `lh-top-bar-float`)
   - `tests/plugin-chrome.test.tsx` (`top-11` / `p-2` -> `top-[calc(var(--lh-float-inset)+2.25rem)]` / `p-[var(--lh-float-inset)]`)
   - `tests/render-new-session.test.tsx` (`rounded-2xl` -> `lh-float-panel` / `data-attachment-composer`)
   - `tests/plugin-ui.test.tsx` (`rounded-2xl` -> `lh-float-panel`)
   - `tests/render-composer.test.tsx` (`rounded-[10px]` -> `rounded-(--lh-float-inner-radius)`)
   - `tests/plugin-question-components.test.tsx` (`rounded-[10px]` -> `rounded-(--lh-float-inner-radius)` on `thinking-field`)
   - `tests/settings-pure.test.ts` (lines 40 & 59: default `headingWeight` / `--lh-heading-weight` `900` -> `700`)
   - `tests/settings.test.ts` (line 37: default `headingWeight` `900` -> `700`; clamp-to-`900` test at line 148 stays `900`)
   - `tests/settings-resolution.test.ts` (line 59: default `headingWeight` `900` -> `700`)
2. Add focused render assertions:
   - `SidebarToggle`: renders `LhMark` at rest + `PanelLeftOpenIcon` hover crossfade (`transition-[opacity,scale]`, `motion-reduce:transition-none`) while preserving `aria-label="Open sidebar"` and `sidebar-motion` footprint.
   - `TopBar`: primary renders floating classes (`lh-top-bar-float`, `lh-float-panel`, no `w-full` overflow); `RightPanelRegion` passes `floating={false}` and remains edge-to-edge.
3. Run `graphify update .` after implementation.

---

## Edge Cases & Side Notes

- **Tailwind v4 `rounded-(--var)` vs `@layer components`**: Never put border-radius overrides in `@layer components` when composing with `<Button>` or `cn(...)` — `@layer utilities` always wins and `tailwind-merge` ignores custom class names. Use `@utility` for composite surfaces and `rounded-(--lh-float-radius)` / `rounded-(--lh-float-inner-radius)` for radius overrides.
- **Tailwind v4 `scale-*` animation**: `scale-92` sets the CSS `scale` property, not `transform`. Use `transition-[opacity,scale]`, not `transition-[opacity,transform]`.
- **`[data-page-main-body]` stacking context**: Never add `z-*` or `isolate` to `.lh-chat-session-layout` — it traps `SurfaceRegion` overlays below `TopBar`.
- **Electron WCO opaque box**: On `win32`/`linux`, `titleBarOverlay` sits above WebContents; offsetting the floating `TopBar`'s `margin-right` by `--lh-wco-right` when the right panel is closed prevents the native box from slicing off the card corner.
- **Electron top `12px` drag strip**: Must be first inside `AppShell` so DOM-order subtraction preserves all later `no-drag` controls.
- **Confirmed decisions**:
  - **Markdown heading weight default**: `700` (aligned with `docs/ui-prototype.html` `bricolage-dm` preset; user overrides still accept `100..900`).
  - **Home Graph closed `SidebarToggle` background**: `bg-background` (aligned with `docs/ui-prototype.html` and `RightPanelRevealButton`).
- **Low-RAM local verification (~4 GB host)**: Run scoped `NODE_ENV=test ./node_modules/.bin/tsx --test <file>` sequentially (never full `npm test` or `npm run typecheck` locally); run `eslint` scoped to changed files.

---

## Verification / Done Criteria

1. Scoped tests pass sequentially via `NODE_ENV=test ./node_modules/.bin/tsx --test`:
   - `tests/render-sidebar.test.tsx`
   - `tests/render-sidebar-folders.test.tsx`
   - `tests/render-new-session.test.tsx`
   - `tests/render-minimal-home.test.tsx`
   - `tests/render-composer.test.tsx`
   - `tests/render-settings.test.tsx`
   - `tests/plugin-ui.test.tsx`
   - `tests/plugin-chrome.test.tsx`
   - `tests/plugin-question-components.test.tsx`
   - `tests/plugin-view-shell.test.tsx`
   - `tests/page-surface-integration.test.tsx`
   - `tests/plugin-knowledge-picker.test.tsx`
   - `tests/desktop-platform.test.ts`
   - `tests/light-surfaces.test.tsx`
   - `tests/settings-pure.test.ts`
   - `tests/settings.test.ts`
   - `tests/settings-resolution.test.ts`
2. Scoped `npx eslint <changed files>` passes with 0 errors.
3. Visual verification across Dark (`GitHub Dark`), Light (`GitHub Light`), and a third theme (`Gruvbox Dark` / `LearnHarness`):
   - Chat view: floating primary sidebar + floating top bar + floating dock + untouched edge-to-edge right panel; sidebar open & closed (`LhMark` -> hover `PanelLeftOpenIcon`).
   - Home (Graph & Minimal) & New Session: aligned `12px` edge inset, closed-sidebar button hover crossfade, consistent floating corner radius on graph pills/gear/node detail card/dock/reveal button.
   - Settings modal, Setup dialog, context menus, model picker, popovers: all share `--lh-float-radius` via the centralized CSS rules.
   - Changing `--lh-float-radius` or `--lh-float-inset` in `app/globals.css` updates every floating surface cleanly in lockstep.
4. `graphify update .` finishes cleanly.
