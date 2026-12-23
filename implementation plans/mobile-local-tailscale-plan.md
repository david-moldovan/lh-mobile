# Mobile Support Plan (Local Server + Tailscale)

## Goal

Make LearnHarness cleanly usable on a phone as an **installed PWA (standalone web app)** connecting over Tailscale to a single backend local server running on the user's computer, covering all core learning flows (sidebar navigation, teaching & practice chats, question answering, side questions, knowledge graph & chains overlay, and model selector) without adding extra features or altering desktop behavior. Opening the URL in a mobile browser tab prompts the user to add LearnHarness to their Home Screen rather than running inside browser chrome.

## Context & Decisions

- **Runtime model**: A single standalone backend local server (`next start`, or `next dev` while iterating) is the sole owner of the data/auth profile. The Electron desktop app and the mobile-facing server are **never** run at the same time (JSON/JSONL storage has no cross-process locking; see `docs/architecture.md`).
- **Network & transport**: Access goes over Tailscale using `tailscale serve` (HTTPS on `*.ts.net`, proxying to the local Next.js server on IPv4 loopback `127.0.0.1:3000`).
  - Why HTTPS via `tailscale serve` instead of raw `http://100.x.y.z:3000`: mobile browsers require a secure context (HTTPS) for microphone/dictation (`getUserMedia`) and clipboard APIs, and `tailscale serve` supplies TLS + tailnet ACLs without exposing the server to the LAN or public internet.
  - Why explicit `LH_PUBLIC_ORIGINS` instead of trusting `X-Forwarded-Proto`: `src/server/desktop-access.ts` forbids trusting forwarded-origin headers because they are spoofable on direct HTTP access. Additionally, Next.js 16 constructs `request.url` from `x-forwarded-proto` when present, whereas raw `Request` objects in unit tests or proxies stripping that header have `url.protocol === "http:"`. An explicit `LH_PUBLIC_ORIGINS` allowlist makes origin checks deterministic and safe across both runtime and tests.
- **PWA-only on mobile (`< 640px`, non-Electron)**:
  - Mobile access is strictly standalone PWA (`display-mode: standalone` or iOS `navigator.standalone === true`). When opened in a mobile browser tab (`< 640px`, `!IS_ELECTRON`, not standalone), render a full-screen install gate asking the user to install / Add to Home Screen instead of the app UI.
  - Desktop browsers (`>= 640px`) and Electron are **never** gated (keeping `npm run dev`, `desktop:dev`, and `scripts/smoke-session-scroll.mjs` working untouched).
  - Include a minimal pass-through service worker (`public/sw.js` with zero offline caching) only so Android Chrome reliably triggers `beforeinstallprompt` — no offline cache, background sync, or push notifications.
- **No extra auth layer yet**: Rely on Tailscale tailnet ACLs plus the existing browser-only Host/Origin/Sec-Fetch-Site checks.
- **Mobile breakpoint is `< 640px` (`(max-width: 639px)` / Tailwind `max-sm:`), NOT `768px`**:
  - `scripts/smoke-session-scroll.mjs` runs `scripts/lib/narrow-composer-smoke.mjs` in **plain browser mode** (`desktop = false`) at **`640px`, `660px`, and `680px`**, asserting inline sidebar (`>= 287.5px`) and inline right panel (`quizGeometry.pane === 128`, `stage === "truncated"`).
  - Keeping all mobile drawer/overlay/layout changes strictly below `640px` covers every phone portrait viewport (360–430px, up to 639px) while leaving `>= 640px` and all existing desktop smoke tests intact.
- **Keep `package.json` loopback defaults intact**: `tests/browser-api-access.test.ts` asserts that `scripts.dev`, `scripts.start`, and `scripts["desktop:dev"]` bind to `-H localhost`. Pass `-H 127.0.0.1` on the CLI when launching for `tailscale serve`.
- **Preserve Electron behavior**: Guard mobile drawer / full-screen right-panel rules with `!IS_ELECTRON` / `html:not(.lh-electron)` so Electron keeps `SIDEBAR_AUTOCLOSE = 928`, `expandWindow`, drag masks, and split-pane layout untouched.
- **Preserve existing SSR / layout test assertions**: Keep required class tokens (`w-[920px]`, `w-48`, `treeRowLayout` strings, `QC_CONFIDENCE_TRACK` `h-4`, `GraphChromeRow`'s 3 `graph-chrome-fade-in` nodes, `aria-disabled` on non-desktop paperclip) and layer mobile overrides with `max-sm:` or `@media (max-width: 639px)` CSS.
- **Do not modify `.lh-composer-fit` / `StatsBar` container-query thresholds**: `scripts/lib/narrow-composer-smoke.mjs` already sweeps `.lh-composer-fit` pixel-by-pixel across Chat, Quiz, Home, and `/chat/new` with zero overflow.

## Scope

### In Scope

1. **Tailscale HTTPS origin + `next dev` compatibility**: Opt-in `LH_PUBLIC_ORIGINS` in `src/server/desktop-access.ts` (forwarding `env` properly) and `allowedDevOrigins` from `LH_ALLOWED_HOSTS` in `next.config.ts`.
2. **Startup / operator documentation**: "Tailscale (mobile browser)" subsection and `LH_PUBLIC_ORIGINS` env entry in `docs/development.md` (with single-owner warning, `-H 127.0.0.1`, and low-RAM Linux build heap flag).
3. **PWA manifest, icons, minimal pass-through SW, & mobile browser install gate**: `app/manifest.ts`, PNG icons generated via `scripts/make-icons.mjs` (`192`, `512`, `apple-touch-icon` `180`), `appleWebApp` metadata in `app/layout.tsx`, zero-cache `public/sw.js` for Android `beforeinstallprompt`, and a full-screen `PwaInstallGate` shown only in mobile browser tabs (`< 640px`, `!IS_ELECTRON`, not standalone).
4. **Viewport metadata, safe areas, `100dvh`, & iOS zoom guard**: `app/layout.tsx` `viewport` export + scoped `@media (pointer: coarse) and (max-width: 639px)` input font-size rule + minimal `env(safe-area-inset-*)` + `100vh` → `100dvh` fixes.
5. **Sidebar overlay drawer (`< 640px`, non-Electron)**: Closed by default without mutating desktop `lh:sidebar-open`, proper `InteractionLayersProvider` placement, inline-vs-overlay state separation (no background header jump), explicit close handlers on every nav/plugin/settings action, and 500ms touch long-press for row/folder context menus on iOS Safari.
6. **Chat, `TopBar`, `MenuShell`, `SetupDialog`, `AttachFilesButton`, `ConfidenceControl`, `RightPanelRegion`, & lock-screen stream recovery**: Concrete targeted fixes listed below.
7. **Home, `GraphView`, `GraphCanvas`, `MinimalHome`, & `ChainTableOverlay` (`< 640px`)**: Compact icon-only chrome + wrapped search, `d3-zoom` touch filter + multi-touch/`pointercancel` tracking, node detail card bottom clearance, `autoFocus` guard on coarse pointers, and `ChainTableBody` width fixes.
8. **Minimal `SettingsDialog` layout (`< 640px`)**: Horizontal scrollable top nav tab strip and viewport-sized modal, keeping existing test-asserted class tokens.

### Out of Scope / Exclusions

- Simultaneous desktop Electron + mobile server access.
- App-level login, pairing codes, PINs, or multi-user auth.
- Remote file/photo upload replacement for desktop path attachments (`window.lh.getPathForFile`).
- Offline caching, offline mode, background sync, or push notifications (the service worker is pass-through only).
- Running the full app inside a mobile browser tab (mobile is PWA-only; desktop browsers `>= 640px` remain normal).
- Rewriting or redesigning individual Settings sub-pages or plugin UIs.
- Remote ChatGPT OAuth callback routing (initial ChatGPT login still happens on the server machine's `127.0.0.1`).
- Custom mobile gesture frameworks or separate `/m` mobile routes.
- Touch-specific JS changes to `FloatingWindow` resize handles (8px edge handles already clear `p-3` header controls).

## Key Files & Codebase References

| Area | File & Symbols | Exact Issue / Constraint |
| --- | --- | --- |
| Origin & host guard | `src/server/desktop-access.ts` (`subscriptionRequestOrigin`, `browserHostAllowed`, `browserAPIRefusal`, `apiRequestRefusal`) | `browserAPIRefusal(request, env)` at line 76 calls `subscriptionRequestOrigin(request)` **without forwarding `env`**. Cross-scheme `host` comparison breaks default ports (`:80` vs `:443`). Callers: `proxy.ts`, `src/server/web-subscription-http.ts`, `src/server/custom-provider-http.ts`, `src/server/antigravity.ts`, `src/server/claude-code.ts`, `src/server/batch-stt.ts`, `src/server/custom-stt-key.ts`, `src/server/plugin-transport.ts`. |
| Dev origin gate | `next.config.ts` | Next.js 16 `blockCrossSiteDEV` returns HTTP 403 on `/_next/*` and `/__nextjs*` (HMR/assets) unless the MagicDNS hostname is in `allowedDevOrigins`. |
| Origin tests | `tests/browser-api-access.test.ts` | Passes synthetic `env` directly to `browserAPIRefusal(req, env)`; asserts `package.json` scripts keep `-H localhost`. |
| Docs | `docs/development.md` (lines 35–71) | Add "Tailscale (mobile PWA)" subsection + `LH_PUBLIC_ORIGINS` table row. |
| PWA shell & icons | `app/manifest.ts` (new), `public/sw.js` (new), `components/pwa-install-gate.tsx` (new), `scripts/make-icons.mjs`, `build/icon-flat.svg` | No manifest, PNG home-screen icons, or mobile install gate yet. `scripts/make-icons.mjs` already uses `@resvg/resvg-js` to render crisp PNGs from `build/icon-flat.svg`. `proxy.ts` only matches `/api*`, so `/manifest.webmanifest`, `/icons/*`, and `/sw.js` pass through untouched. |
| Root layout & CSS | `app/layout.tsx`, `app/globals.css` | Missing `viewport` export. `.lh-stats-detail` (line 433) uses `100vh`. `.lh-input` (line 528) uses `font-size: var(--lh-prose-size)`. `.lh-right-panel` (line 1100) is **unlayered CSS** that overrides Tailwind v4 utilities. `[data-top-bar-flow]` (line 1165) only enables flex scroll when `data-right-panel-reveal` is visible. |
| Sidebar | `components/sidebar.tsx`, `components/plugin-chrome.tsx` (`PluginGraphActions` lines 103–112) | `SidebarProvider` wraps `AppShell`, while `InteractionLayersProvider` lives **inside** `AppShell` (line 1221). Calling `useInteractionLayer` inside `SidebarProvider` throws. `SidebarToggle`, `SidebarToggleSpacer`, and `PluginGraphActions` read `useSidebar().open`. `session-search` (line 969) is `h-6`. Delete/Export/Folder actions live only in `onContextMenu` (unreachable on iOS Safari without long-press). |
| Chat header & resync | `components/chat.tsx` (lines 1660–1790, 2140–2252), `components/session-core.ts` (`STREAM_DROPPED` line 129, lines 827–918, `replaceMessages` line 1287) | Rename `<input>` (line 2178) hardcodes `text-3xl min-w-[8ch] shrink-0`. `useServerResync` (line 1721) only calls `fetchJobsRef.current()` — never reattaches to an in-flight turn or clears a client `STREAM_DROPPED` error when a phone unlocks. `STREAM_DROPPED` is currently unexported. |
| Menu & dialogs | `components/menu-shell.tsx` (lines 135–145), `components/anchored-popup-placement.ts` (line 88), `components/floating-window.tsx`, `components/setup-dialog.tsx` (lines 157, 183, 448, 469, 499, 508, 541, 579), `components/settings/settings-dialog.tsx` (lines 413, 446–480) | `MenuShell` auto-focuses `input` on open (pops keyboard when tapping model pill). `SetupDialog` double-pads Stage 1 (`px-6` + `px-6`), uses `w-[22rem]` menus without `fitViewport`/`max-w`, and uses `min-w-40` in Stage 2. `tests/render-settings.test.tsx:70-71` asserts `w-48` and `w-[920px]`. |
| Paperclip & confidence | `components/attach-files-button.tsx` (lines 58, 162–169), `components/confidence-rail.tsx` (lines 78–98) | `AttachFilesButton` ignores clicks when `!desktop`, and `AttachmentPopup` only enables Escape dismissal when `open` (not `notice`). `tests/composer-attach.test.tsx:176,289,291` checks `aria-disabled` and click behavior. `ConfidenceControl` shares `QC_CONFIDENCE_TRACK` (`h-4`) with `questionCardStandIn`. |
| Right panel | `components/right-panel.tsx` (line 148), `components/right-panel-state.ts` (lines 663–669), `components/page-surface-frame.tsx` (line 9) | Inline `style={{ width: "calc(var(--lh-panel-width) - 1px)" }}` + unlayered `.lh-right-panel`. `SurfaceRegion` / `chromeStyle` render at `pageSurfaceRank(order)` (`101 + order`), beating `z-40`. |
| Home & graph | `components/home.tsx` (lines 210, 279, 316), `components/graph-view.tsx` (lines 378, 399, 479, 513, 798–880, 930–953, 1532, 1622–1680), `components/notes-import.tsx` (lines 113–116), `components/minimal-home.tsx` | `Home` sets `autoFocus` on `<Composer>`. `Chains` (`~78px`) + `Extract files…` (`~125px`) + gear (`36px`) = `255px`, colliding with `GraphFolderFilterControl` and `RightPanelRevealButton` at `360px` even with search on row 2. `GraphSettingsControl` uses `w-72` without `max-w` and `max-h-[60vh]`. `observeNodeCardPosition` has no bottom dock clearance. `tests/render-graph-chrome.test.tsx:140-149,231-285` asserts 3 `graph-chrome-fade-in` elements and 3-arg `observeNodeCardPosition`. |
| Graph canvas | `components/graph-canvas.ts` (lines 697–722, 959–1060) | `e.preventDefault()` on `pointerdown` does **not** suppress `touchstart` in `d3-zoom` (`zoom.js:84,316`), so 1-finger node drag pans the camera simultaneously. With `touch-none`, a 2-finger pinch does not fire `pointercancel`, and missing `pointerId`/multi-touch tracking thrashes `n.fx`/`n.fy` and persists corrupted positions. |
| Chains overlay | `components/chain-table.tsx` (lines 312–335, 543–585) | `TopBar` totals `396px` fixed (`w-56` `shrink-0` search), pushing `chain-table-close` (`✕`) off `360–390px` screens. Statement rows leave only `90px` (`54px` inside a folder) for prose due to trailing `w-14` + `w-20` `TreeCell`s. `tests/render-chain-table.test.tsx` pins exact `treeRowLayout` strings and `TreeGuide` `left` offsets. |

## Implementation Steps

### Step 1: Tailscale HTTPS Origin Support & `next dev` Origin Allowlist

1. **`src/server/desktop-access.ts`**:
   - Change signature to `subscriptionRequestOrigin(request: Request, env: Record<string, string | undefined> = process.env): string | undefined`.
   - Forward `env` from `browserAPIRefusal(request, env)` (line 76): `subscriptionRequestOrigin(request, env)`.
   - Add a small helper `parsePublicOrigins(raw: string | undefined): URL[]`:
     - Split on `,`, trim each token, skip empty entries, strip at most one trailing `/`.
     - Parse with `new URL(entry)` (ignore invalid entries). Accept only if `protocol` is `"http:"` or `"https:"`, `!username`, `!password`, `pathname === "/"`, `!search`, and `!hash`.
   - Inside `subscriptionRequestOrigin(request, env)`:
     - Keep existing `host = request.headers.get("host") ?? url.host` and `addressed` validation (return `undefined` if invalid).
     - When `browserOnlyMode(env)` is true, check each `entry` in `parsePublicOrigins(env.LH_PUBLIC_ORIGINS)`: parse `new URL(`${entry.protocol}//${host}`)` inside `try/catch` (validating no `username`/`password`, `pathname === "/"`, no `search`/`hash`); if its `.origin === entry.origin`, **return `entry.origin` unconditionally regardless of `url.protocol`** (handles both Next.js 16's `https:` `initURL` and unit-test/proxy `http:` `request.url`, and compares default ports under `entry.protocol` so `Host: myhost.ts.net:80` never matches `https://myhost.ts.net` while `Host: myhost.ts.net:443` does).
     - Otherwise return `addressed.origin`.
   - **Never** read `X-Forwarded-Proto` or `X-Forwarded-Host`, and add no CORS headers.
   - Keep `browserHostAllowed()` unchanged (`LH_ALLOWED_HOSTS` remains the single Host allowlist).
   - Confirm existing callers (`web-subscription-http.ts`, `custom-provider-http.ts`, `antigravity.ts`, `claude-code.ts`) continue using the default `env = process.env`.
2. **`next.config.ts`**:
   - Derive `const allowedDevOrigins = (process.env.LH_ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);`.
   - Set `allowedDevOrigins: allowedDevOrigins.length ? allowedDevOrigins : undefined` on `nextConfig` so `next dev` serves `/_next/*` and HMR over Tailscale without HTTP 403 from `blockCrossSiteDEV`.
3. **`tests/browser-api-access.test.ts`**:
   - Add unit tests for `LH_PUBLIC_ORIGINS` passed via synthetic `env` to `browserAPIRefusal(req, env)` and `subscriptionRequestOrigin(req, env)`:
     - Accepts matching `https://` `Origin` for `POST`/`PUT`/`PATCH`/`DELETE` when `request.url` is `http://` **and** when `request.url` is `https://`.
     - Accepts explicit default port `Host: myhost.ts.net:443` for `https://myhost.ts.net`.
     - Rejects `Host: myhost.ts.net:80` against `https://myhost.ts.net` (cross-scheme default-port trap).
     - Rejects wrong host, wrong non-default port, `http://` browser origin when `https://` is configured, `origin: null`, `sec-fetch-site: cross-site`, and malformed entries (paths, queries, credentials, wildcards).
     - Trailing slash and uppercase hostname in `LH_PUBLIC_ORIGINS` normalize properly.
     - Desktop secret mode (`LH_DESKTOP_SERVER=1` / `LH_DESKTOP_API_SECRET`) is unaffected.

### Step 2: Document Local Server + Tailscale Setup

Update `docs/development.md`:
- Add `LH_PUBLIC_ORIGINS` to the configuration env table (exact comma-separated origins, no wildcards, browser-only mode).
- Add a **"Tailscale (mobile PWA)"** subsection directly under **"Other devices on your network"**:
  - **Single-owner warning**: Quit the Electron desktop app before starting the server if pointing `LH_DATA_DIR` / `LH_AUTH_FILE` at `~/.config/LearnHarness/{data,auth.json}`.
  - Build and launch commands (explicitly passing **`-H 127.0.0.1`** so `tailscale serve` reaches IPv4 even if `localhost` resolves to `::1`, and noting `NODE_OPTIONS=--max-old-space-size=4096` for low-RAM Linux builds):
    ```sh
    NODE_OPTIONS=--max-old-space-size=4096 npm run build
    LH_DATA_DIR="$HOME/.config/LearnHarness/data" \
    LH_AUTH_FILE="$HOME/.config/LearnHarness/auth.json" \
    LH_ALLOWED_HOSTS="<machine>.<tailnet>.ts.net" \
    LH_PUBLIC_ORIGINS="https://<machine>.<tailnet>.ts.net" \
    npm start -- -H 127.0.0.1
    ```
    (Note: omitting `LH_DATA_DIR`/`LH_AUTH_FILE` uses the repo-root `data/` and `auth.json`.)
  - Make explicit that **both** `LH_ALLOWED_HOSTS` (Host check) and `LH_PUBLIC_ORIGINS` (Origin check for writes) are required for `tailscale serve`.
  - Tailscale Serve commands: `tailscale serve --bg http://127.0.0.1:3000`, `tailscale serve status`, and `tailscale serve reset`.
  - Note that mobile access is **PWA-only**: open `https://<machine>.<tailnet>.ts.net` once in Safari/Chrome on the phone, add it to the Home Screen, and launch it from the Home Screen icon. Plain HTTP (`http://100.x.y.z:3000`) cannot be installed as a PWA and breaks mic/dictation and clipboard APIs. Initial ChatGPT OAuth login still happens on the server machine's `127.0.0.1`.

### Step 3: PWA Manifest, Icons, Pass-Through Service Worker, & Mobile Install Gate

1. **Generate PWA PNG icons (`scripts/make-icons.mjs`)**:
   - Extend `scripts/make-icons.mjs` (which already renders from `build/icon-flat.svg` via `@resvg/resvg-js`) to also write:
     - `public/icons/icon-192.png` (`192×192`)
     - `public/icons/icon-512.png` (`512×512`)
     - `public/icons/apple-touch-icon.png` (`180×180`)
   - Run `node scripts/make-icons.mjs` and commit the generated PNGs (matching how `build/icon.png` and `build/icon.ico` are committed).
2. **Web App Manifest (`app/manifest.ts`)**:
   - Export default `manifest(): MetadataRoute.Manifest`:
     - `name: "LearnHarness"`, `short_name: "LearnHarness"`, `description: "An agent harness for learning."`
     - `start_url: "/"`, `scope: "/"`, `display: "standalone"`
     - `background_color: "#141414"`, `theme_color: "#141414"`
     - `icons`: `[{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" }, { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" }]`.
3. **Minimal pass-through service worker (`public/sw.js`)**:
   - Write a minimal no-cache service worker (`install` → `self.skipWaiting()`, `activate` → `self.clients.claim()`, no `caches` API / no `fetch` interception that could serve stale assets) so Android Chrome reliably fires `beforeinstallprompt`.
4. **Root metadata (`app/layout.tsx`)**:
   - Add `appleWebApp: { capable: true, title: "LearnHarness", statusBarStyle: "black-translucent" }` and `icons: { apple: "/icons/apple-touch-icon.png" }` to `metadata` (leaving `app/icon.svg` untouched).
   - Add `themeColor: "#141414"` to the `viewport` export in Step 4.
5. **PWA-only mobile install gate (`components/pwa-install-gate.tsx`, mounted in `app/layout.tsx`)**:
   - Wrap the app shell inside `PwaInstallGate` (client component):
     - Register `/sw.js` once on mount when `"serviceWorker" in navigator && !IS_ELECTRON && window.isSecureContext` (silent catch on failure).
     - Compute `isMobileBrowserTab`: `!IS_ELECTRON && window.matchMedia("(max-width: 639px)").matches && !(window.matchMedia("(display-mode: standalone)").matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone))`.
     - Subscribe to `change` events on both media queries and to `window` `"beforeinstallprompt"` (storing the deferred event and calling `e.preventDefault()`) and `"appinstalled"`.
     - Initialize to `false` on SSR to avoid hydration mismatch; evaluate in `useLayoutEffect` so mobile browser tabs do not flash the full app before showing the gate.
     - When `isMobileBrowserTab` is `true`, render a clean full-screen (`min-h-dvh`) gate using the app's theme tokens (`bg-background text-foreground`, `LhMark` logo, safe-area padding) instead of the app UI:
       - Heading: **"Install LearnHarness"** and one-line explanation that mobile runs as an installed Home Screen app.
       - If `!window.isSecureContext`: show a clear notice that HTTPS (e.g., `tailscale serve`) is required to install.
       - Else if `beforeinstallprompt` was captured (Android Chrome/Edge): show a primary **"Add to Home Screen"** button calling `deferredPrompt.prompt()`.
       - Else if iOS Safari (`/iPad|iPhone|iPod/.test(navigator.userAgent)`): show concise 2-step instructions (**Tap the Share button → Add to Home Screen**, then open LearnHarness from your Home Screen).
       - Else (other mobile browsers): show generic fallback instructions (**Open your browser menu → Install app / Add to Home Screen**, then launch from your Home Screen).
     - When `isMobileBrowserTab` is `false` (desktop browser `>= 640px`, Electron, or installed mobile PWA), render `{children}` untouched.

### Step 4: Viewport Metadata, Safe Areas, `100dvh`, & iOS Input Zoom Guard

1. **`app/layout.tsx`**:
   - Export `viewport: Viewport` (imported from `"next"`) with:
     ```ts
     export const viewport: Viewport = {
     	width: "device-width",
     	initialScale: 1,
     	viewportFit: "cover",
     	interactiveWidget: "resizes-content",
     };
     ```
2. **`app/globals.css`**:
   - Under `@media (pointer: coarse) and (max-width: 639px)`:
     - On `.lh-input`, set `font-size: max(16px, var(--lh-prose-size, 16px));` (prevents iOS focus zoom without shrinking larger reading sizes).
     - On `input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="color"]), textarea, select`, set `font-size: 16px;` (covers `session-search`, `model-search`, `chain-table-search`, graph search, `side-thread-input`, `setup-key-input`, Settings inputs).
   - Replace `max-height: calc(100vh - 4rem)` in `.lh-stats-detail` (line 433) with `calc(100dvh - 4rem)` (WebKit ignores `max-height: stretch` on line 434).
   - Apply minimal `env(safe-area-inset-*)` padding (using `max(...)` with existing padding so non-notched devices stay identical) on edge-anchored chrome: `TopBar` / Home floating `TOP_ROW`, mobile sidebar drawer `<aside>`, Home & Chat bottom composer wrappers, and mobile `RightPanelRegion`.
3. **`components/sidebar.tsx`**:
   - Bump `session-search` input (line 969) with `max-sm:h-8` so `16px` text on coarse touch pointers doesn't clip descenders.

### Step 5: Mobile Overlay Sidebar Drawer (`< 640px`, Non-Electron Only)

1. **`SidebarProvider` (`components/sidebar.tsx`)**:
   - Define `const MOBILE_DRAWER_QUERY = "(max-width: 639px)";`.
   - Add `isMobileDrawer` and `drawerOpen` state (both initialized `false` for SSR parity).
   - Inside the single mount `useEffect` (before/alongside `localStorage.getItem(STORAGE_KEY)` so mobile never flashes 1 frame of inline `open = true`):
     - If `!IS_ELECTRON`, evaluate `window.matchMedia(MOBILE_DRAWER_QUERY)` (`setIsMobileDrawer(mql.matches)`), subscribe to its `"change"` event, and when transitioning into mobile reset `drawerOpen` to `false` without modifying `localStorage` (`lh:sidebar-open`).
   - Keep `SidebarContext.open` strictly meaning **inline** sidebar occupation: `open: !isMobileDrawer && open && !narrow`! This prevents `SidebarToggle`, `SidebarToggleSpacer`, and `PluginGraphActions` from reflowing/jumping underneath an open overlay drawer.
   - Extend `SidebarContext` with `{ isMobileDrawer: boolean; drawerOpen: boolean; close: () => void }` (keeping `requestedOpen: isMobileDrawer ? false : open` so `RightPanelRegion` never thinks a closed mobile drawer occupies space).
   - Make `toggle()` flip `drawerOpen` when `isMobileDrawer` is true (never writing `lh:sidebar-open`), and make `close()` set `drawerOpen` to `false`.
2. **`SessionsSidebar` (`components/sidebar.tsx`)**:
   - **CRITICAL**: Do NOT call `useInteractionLayer` inside `SidebarProvider` (it sits outside `InteractionLayersProvider`, which is mounted in `AppShell`). Call it inside `SessionsSidebar`:
     ```ts
     const asideRef = useRef<HTMLElement>(null);
     const drawerLayer = useInteractionLayer({
     	kind: "view",
     	enabled: isMobileDrawer && drawerOpen,
     	rootRef: asideRef,
     	onClose: () => { close(); return "closed"; },
     });
     ```
     Wrap `<aside>`'s inner content in `<InteractionLayerOwner.Provider value={isMobileDrawer && drawerOpen ? drawerLayer.id : null}>` so `MenuShell` context menus (`session-context-menu`, `folder-context-menu`) and dialogs opened from the drawer inherit ownership cleanly. (Never use `kind: "modal"` without the owner provider, or menus inside the drawer become ineligible.)
   - Render `<aside>` when `isMobileDrawer`:
     - Keep `<aside>` mounted (do not unmount — plugin action clicks must complete dispatch even as the drawer closes).
     - Fixed overlay drawer: `fixed inset-y-0 left-0 w-72 max-w-[calc(100vw-3rem)] shadow-2xl transition-transform duration-200`, `style={{ zIndex: pageSurfaceRank(drawerLayer.order) }}` (or `INTERACTION_LAYER_Z_BASE` / coherent rank above `TopBar` and Home's `chromeStyle` header, while keeping `MenuShell`/`DeleteSessionDialog`/`SettingsDialog` above it). Closed state: `-translate-x-full pointer-events-none`, `inert`, `aria-hidden="true"`. Open state: `translate-x-0`.
     - Render a backdrop scrim (`fixed inset-0 bg-black/40`, `zIndex` just below `<aside>`, `onClick={close}`, `aria-hidden="true"`) only while `isMobileDrawer && drawerOpen`.
     - Remember safe-area top/bottom/left padding inside the drawer.
   - **Auto-close coverage** (do **not** rely only on `usePathname()`, and do **not** add `useSearchParams()` which risks Suspense requirements):
     - Backstop `useEffect` calling `close()` when `pathname` changes (while `isMobileDrawer`).
     - Explicit `close()` calls when `isMobileDrawer` on:
       1. `SessionRow` click (even when tapping the already-active session).
       2. Home `<Link href="/">` click (even when already on `/`).
       3. Teaching (`newSession`) and Practice buttons (handles `/chat/new` ↔ `/chat/new?mode=practice` where `pathname` is unchanged).
       4. `Settings` button (`openSettings()`).
       5. `PluginSidebarActions` wrapper `onClickCapture`: if `isMobileDrawer && e.target instanceof Element && e.target.closest("button:not(:disabled):not([aria-disabled='true'])")`, call `close()` (because plugin surfaces mount inside `contentRoot` behind the drawer without changing `pathname`; `<aside>` remains mounted so the button's `onClick` completes normally).
   - **Touch long-press for context menus (iOS Safari)**:
     - On `SessionRow` and `SidebarFolderRow`, add a 500ms touch-only long-press handler (`e.pointerType === "touch"`) calling `openContext` / `openFolderContext` with the row anchor/position; cancel timer on `pointermove` (> 8px travel), `pointerup`, `pointercancel`, or list scroll, and suppress the synthetic follow-up `click` when the long-press fired. Adds zero extra DOM/chrome and preserves `tests/render-sidebar.test.tsx`.

### Step 6: Chat, `TopBar`, `MenuShell`, `SetupDialog`, `AttachFilesButton`, `ConfidenceControl`, `RightPanelRegion`, & Stream Resync

1. **Chat `TopBar` (`components/chat.tsx`, `app/globals.css`)**:
   - Scale **both** the non-renaming title `<button>` (line 2199) and the rename `<input>` (line 2178) with `max-sm:text-lg` (leaving `text-3xl` on `sm:` and above).
   - Allow rename `<input>` to shrink on `< 640px` (`max-sm:shrink max-sm:min-w-[4ch]`) and relax the header spacer (`min-w-4` → `min-w-4 max-sm:min-w-0`).
   - In `app/globals.css`, extend the `[data-top-bar-flow]` horizontal scroll rail rule (line 1165) to apply under `@media (max-width: 639px)` even when `[data-right-panel-reveal]` is `[hidden]`, with slightly tighter `gap: 0.5rem` so title, `Plan`, `CoverageRing`, `PhaseChip`, and plugin actions never overflow `360px`.
2. **`MenuShell` & `visualViewport` (`components/menu-shell.tsx`, `components/anchored-popup-placement.ts`, `components/floating-window.tsx`)**:
   - In `components/menu-shell.tsx:135-141`, skip auto-focusing `input, textarea` when `window.matchMedia("(pointer: coarse)").matches` — focus `el` (`menuRef.current`) instead so tapping the model selector pill does not immediately pop the virtual keyboard over the dropdown (tapping the search box still focuses it on demand).
   - Listen to `window.visualViewport` (`resize` and `scroll`) inside `useAnchoredPlacement` (`components/anchored-popup-placement.ts:88`) and `FloatingWindow` (`components/floating-window.tsx`) so fixed popups and floating side questions clamp above the iOS Safari virtual keyboard when an input *is* focused.
3. **`SetupDialog` (`components/setup-dialog.tsx`)**:
   - On `data-testid="setup-dialog"` (line 448), layer `max-sm:w-[calc(100vw-1rem)] max-sm:max-w-none max-sm:max-h-[90dvh]`.
   - Remove the duplicate outer `px-6 py-5` padding around `{keysBody}` (line 469; `SetupKeysBody` already applies `px-6 py-5` at line 157).
   - In Stage 2, add `min-w-0` on the slot container (line 499) and `max-sm:min-w-0` on the slot trigger (line 508).
   - Pass `fitViewport` and `max-w-[calc(100vw-1rem)]` to `setup-key-provider-menu` (line 183) and `setup-menu-${slot}` (line 541) — and apply the same `fitViewport` / `max-w-[calc(100vw-1rem)]` check to `SettingsDialog`'s `MenuShell` calls (`components/settings/agent-section.tsx:669,682`, `keys-section.tsx`, `appearance-section.tsx`).
4. **`AttachFilesButton` (`components/attach-files-button.tsx`, `tests/composer-attach.test.tsx`)**:
   - Keep `aria-disabled={!desktop}` (asserted by `tests/composer-attach.test.tsx:176,291`).
   - When `!desktop`, clicking `[data-testid="attach-files"]` toggles `setNotice((n) => (n ? "" : BROWSER_NOTICE))`.
   - Update `AttachmentPopup` (lines 58, 169): set `enabled: open || Boolean(notice)` and `close={() => { setOpen(false); setNotice(""); }}` so pressing `Escape` dismisses the notice instead of falling through to chat turn abort.
   - Update `tests/composer-attach.test.tsx:289` to verify clicking in non-desktop mode toggles the notice while `pickerClicks` stays `0`.
5. **`ConfidenceControl` (`components/confidence-rail.tsx`)**:
   - Keep `QC_CONFIDENCE_TRACK`'s `h-4` class untouched (`questionCardStandIn` in `components/question-dock.tsx` mirrors it for layout measurement).
   - Expand only the transparent `<input type="range">` touch hit target vertically: replace `inset-0 h-4` with `inset-x-0 -top-2 h-8 touch-pan-x` so dragging the slider thumb by finger doesn't accidentally scroll the dock.
6. **`RightPanelRegion` mobile sheet (`components/right-panel.tsx`, `app/globals.css`)**:
   - In `app/globals.css`, add an **unlayered** `@media (max-width: 639px)` rule scoped to `html:not(.lh-electron) .lh-right-panel:not([hidden])` setting:
     - `position: fixed; inset: 0; width: 100%; --lh-panel-width: calc(100% + 1px);`
     - Safe-area padding as needed (keeping `.lh-right-panel[hidden]` untouched).
     - Hide `.lh-right-panel::before` and `[role="separator"]` resize handle on mobile.
     (Unlayered CSS is required so it beats both `.lh-right-panel` at line 1100 and Tailwind v4 utilities, and `--lh-panel-width: calc(100% + 1px)` overrides the inline `calc(var(--lh-panel-width) - 1px)` on `[data-right-panel-inner]`.)
   - In `components/right-panel.tsx`, detect `!IS_ELECTRON && matchMedia("(max-width: 639px)")` and register an enabled `useInteractionLayer({ kind: "view", enabled: isMobile && open, rootRef: region, onClose: () => { state?.hide(); return "closed"; } })`; apply `zIndex: pageSurfaceRank(layer.order)` while open on mobile so it stacks properly relative to `PageSurfaceFrame` / Home's `chromeStyle` header (which sit at `101 + order`, above `z-40`) and closes cleanly on Escape.
7. **Lock-screen / backgrounded-tab SSE stream recovery (`components/session-core.ts`, `components/chat.tsx`)**:
   - Export `STREAM_DROPPED` from `components/session-core.ts` (line 129) so `components/chat.tsx` checks the exact canonical string (no duplicate literal).
   - Add a `reconcileAfterDisconnect` callback in `components/chat.tsx` called from both `useServerResync` (line 1721, alongside `fetchJobsRef.current()`) and a `document` `visibilitychange` listener when `document.visibilityState === "visible"`:
     - If `localStreamRef.current` is true, return.
     - Fetch/read the record via `readRecord().catch(() => undefined)`.
     - If `!record`, return.
     - If `record.turnInFlight`, call `clearError(); attachToRunningTurn();`.
     - Otherwise, if `statusRef.current === "error"` with `error === STREAM_DROPPED` and `!record.turnError`, call `clearError(); continueIfOwed(record.messages);`.
   - Also in the `turn-settled` handler (line 1756–1784), if `error === STREAM_DROPPED` (stale transport drop) and `!localStreamRef.current`, clear the error and sync so a settled turn never stays stuck on the dropped-connection error card.

### Step 7: Home, Knowledge Graph, `MinimalHome`, & Chains Overlay (`< 640px`)

1. **`Home` (`components/home.tsx`)**:
   - Guard `<Composer autoFocus>` (line 279) with `!isCoarsePointer` (`matchMedia("(pointer: coarse)").matches` read on mount/client) so visiting `/` on a phone does not pop the virtual keyboard over the knowledge graph.
   - Check `components/home.tsx` bottom composer dock spacing with `env(safe-area-inset-bottom)`.
2. **`GraphChromeRow`, `NotesImportControl`, `MinimalHome`, & `GraphSettingsControl` (`components/graph-view.tsx`, `components/notes-import.tsx`, `components/minimal-home.tsx`)**:
   - Wrap `"Chains"` (`components/graph-view.tsx:862`) and `{importing ? "Extracting…" : "Extract files…"}` (`components/notes-import.tsx:115`) in `<span className="max-sm:sr-only">` so on `< 640px` they become compact `36px` icon buttons (`3 × 36px + 16px = 124px` total) that fit cleanly beside `SidebarToggle` + `GraphFolderFilterControl` + `RightPanelRevealButton` at `360px`, while keeping exact DOM text / accessible names. Apply the same mobile sizing to `MinimalHome` (`graph.rendering === false`).
   - Keep the **single** search box inside `GraphChromeRow` (preserving `tests/render-graph-chrome.test.tsx:140-149`, which asserts exactly 3 `graph-chrome-fade-in` elements and `"Search nodes…"`). On `< 640px`, wrap the parent flex row (`max-sm:flex-wrap max-sm:justify-end`) and put `max-sm:order-last max-sm:w-full` on the search container so it sits cleanly on row 2 directly under the icon row.
   - On `GraphSettingsControl` panel (`components/graph-view.tsx:479`), add `max-w-[calc(100vw-1.5rem)]` (matching `GraphCostControl` line 378) and change `max-h-[60vh]` → `max-h-[60dvh]` on both `GraphCostControl` (line 399? verify exact line around 351–513) and `GraphSettingsControl` (line 479).
3. **`GraphCanvas` touch gestures & `pointercancel` (`components/graph-canvas.ts`)**:
   - Add a `.filter((event) => ...)` on `this.zoomBehavior` (line 697):
     - If `event.type === "touchstart"`: when `event.touches.length >= 2`, return `true` (two-finger pinch always works, even over nodes); when `event.touches.length === 1`, compute canvas-relative coordinates for `event.touches[0]` and return `!this.pickAt(x, y)` (so dragging a node with 1 finger does NOT pan the camera simultaneously).
     - For non-touch events, keep d3-zoom's default: `(!event.ctrlKey || event.type === "wheel") && !event.button`.
   - Track `private activePointers = new Set<number>()`, `private dragPointerId: number | null = null`, and `private downPointerId: number | null = null`.
   - Add helper `cancelActivePointer()`: releases pointer capture if set, clears `dragId` / `dragPointerId` / `dragOrigin` / `downPos` / `downPointerId`, clears `n.fx = null; n.fy = null` on the dragged node, resets `canvas.style.cursor = ""`, and if `this.simActive`, calls `this.sim?.alphaTarget(0)` + `this.markDirty()`.
   - In `onPointerDown`: track `e.pointerId` in `activePointers`; if `activePointers.size > 1`, call `cancelActivePointer()` and return immediately (so placing a second finger to pinch never thrashes `n.fx`/`n.fy` or commits corrupted positions). Record `dragPointerId = e.pointerId` or `downPointerId = e.pointerId`.
   - In `onPointerMove` and `onPointerUp`: ignore events where `e.pointerId` does not match `dragPointerId` / `downPointerId` (and delete `e.pointerId` from `activePointers` on `pointerup`).
   - Register `canvas.addEventListener("pointercancel", this.onPointerCancel)` (lines 713–717) and remove it in cleanup (lines 934–936); `onPointerCancel` deletes `e.pointerId` from `activePointers` and calls `cancelActivePointer()` if it matches the tracked pointer.
4. **Node detail card bottom dock clearance (`components/graph-view.tsx`, `components/home.tsx`)**:
   - Extend `observeNodeCardPosition(card, container, anchor, bottomClearance = 0)` (default `0` preserves the 3-arg tests in `tests/render-graph-chrome.test.tsx:231-285`) so vertical clamping/flipping treats `container.clientHeight - bottomClearance - 8` as the bottom edge.
   - Pass the measured height of Home's bottom composer dock (via prop/ref or measuring `[data-attachment-composer]`'s ancestor dock) from `GraphView`, and add `max-h-[calc(100dvh-11rem)] overflow-y-auto` on the node detail card (`components/graph-view.tsx:1678`).
5. **`ChainTableBody` (`components/chain-table.tsx`, `app/globals.css`)**:
   - Change the `TopBar` search wrapper (line 318) from `relative shrink-0` to `relative min-w-0 flex-1 max-w-56` and `<input>` (line 328) from `w-56` to `w-full` so `chain-table-close` (`✕`) never gets pushed off `360–390px` screens.
   - Do **not** alter `treeRowLayout` class strings or `TreeGuide` `left` offsets (pinned by `tests/render-chain-table.test.tsx`). Instead, hide the `Created` (`w-20`) column and empty trailing `w-14` / `w-20` `TreeCell`s on `[data-chain-statement]` rows under `@media (max-width: 639px)` in `app/globals.css` so statement Markdown/KaTeX gets readable width on phones.
   - Clamp `chain-selection-bar` (line 583) with `max-w-[calc(100%-1.5rem)] flex-wrap justify-center`.

### Step 8: Minimal `SettingsDialog` Mobile Layout (`< 640px`)

In `components/settings/settings-dialog.tsx`:
- Keep `w-[920px]` on `settings-dialog` (line 413) and `w-48` on `settings-nav` (line 446) because `tests/render-settings.test.tsx:70-71` asserts both exact class tokens.
- Layer mobile overrides alongside them:
  - `settings-dialog`: add `max-sm:w-[calc(100vw-1rem)] max-sm:max-w-none max-sm:h-[90dvh] max-sm:max-h-[90dvh]`.
  - Inner flex container (line 441): add `max-sm:flex-col`.
  - `settings-nav`: add `max-sm:w-full max-sm:flex-row max-sm:overflow-x-auto max-sm:overflow-y-hidden max-sm:border-r-0 max-sm:border-b`.
  - Nav buttons: add `max-sm:whitespace-nowrap`.
  - Nav `<hr>` dividers (lines 452, 469): add `max-sm:hidden` (prevents vertical misalignment of plugin items in row layout).

## Edge Cases & Side Notes

- **Single-process rule**: Running `npm start` against `~/.config/LearnHarness/{data,auth.json}` while Electron is open can corrupt JSON/JSONL records. Always quit Electron first.
- **`LH_ALLOWED_HOSTS` vs `LH_PUBLIC_ORIGINS`**: `tailscale serve` requires **both** env vars matching the MagicDNS hostname (`LH_ALLOWED_HOSTS=<host>.ts.net` and `LH_PUBLIC_ORIGINS=https://<host>.ts.net`). `next dev` additionally reuses `LH_ALLOWED_HOSTS` via `nextConfig.allowedDevOrigins`.
- **Streamed plugin document route**: `proxy.ts` exempts `/api/plugins/:id/documents/markdown`, which calls `apiRequestRefusal` directly inside its route handler; both share `src/server/desktop-access.ts`, so Step 1 covers all API routes uniformly.
- **Line-number drift note**: Exact line numbers referenced above are from the commit audited during planning; locate symbols (`subscriptionRequestOrigin`, `GraphChromeRow`, `observeNodeCardPosition`, etc.) if lines have shifted slightly.

## Verification / Done Criteria

1. **Automated checks**:
   - `npm test` passes (including new `LH_PUBLIC_ORIGINS` tests in `tests/browser-api-access.test.ts`, updated `tests/composer-attach.test.tsx`, and unmodified `tests/render-settings.test.tsx`, `tests/render-graph-chrome.test.tsx`, `tests/render-chain-table.test.tsx`, `tests/render-sidebar.test.tsx`).
   - `npm run typecheck` passes.
   - `npm run lint` passes (respecting `eslint.config.mjs`).
   - `NODE_OPTIONS=--max-old-space-size=4096 npm run build` succeeds.
   - `node --test scripts/smoke-session-scroll.mjs` passes (verifies `640px`, `660px`, `680px` and desktop remain completely intact).
   - Run `graphify update .` after code edits.
2. **Mobile viewport verification (360×740, 390×844, 430×932)**:
   - **PWA gate**: In a normal mobile browser tab (`< 640px`, non-standalone), confirm the full-screen install gate renders with zero app flash, shows the install button when `beforeinstallprompt` fires (or iOS Share / fallback instructions otherwise), and does **not** appear at `>= 640px` or in Electron.
   - **Standalone PWA mode** (emulate `display-mode: standalone` in DevTools/Playwright for automated checks):
     - Zero unintended horizontal page overflow on `/`, `/chat/new`, `/chat/[id]`, `ChainTableOverlay`, `SetupDialog`, and `SettingsDialog`.
     - Sidebar starts closed with zero 1-frame inline flash, opens as overlay drawer above Home/Chat headers without shifting underlying headers, closes on backdrop tap / Escape / active-row tap / Home / Teaching↔Practice / Settings / plugin button click, supports 500ms touch long-press for row/folder menus, and never mutates desktop `lh:sidebar-open`.
     - Chat header (`TopBar`) keeps title (both display and rename modes), `Plan`, `CoverageRing`, and `PhaseChip` reachable with horizontal scroll when needed.
     - Tapping the model pill does not force the virtual keyboard open on coarse pointers; `SetupDialog` and `SettingsDialog` menus clamp inside the viewport without double padding.
     - `AttachFilesButton` toggles the desktop-only notice on click and dismisses on Escape.
     - `ConfidenceControl` drags smoothly by finger without scrolling the question dock.
     - `RightPanelRegion` opens as a full-screen overlay sheet above headers/surfaces and closes on Escape.
     - Home does not auto-focus the composer on coarse pointers; top chrome fits cleanly at `360px` (even with folder filter and right-panel reveal button) with search on row 2; `GraphCanvas` handles 1-finger node drag without camera pan, 2-finger pinch over nodes without thrashing/persisting positions, and `pointercancel` cleanup; node detail card clears the bottom composer dock; `ChainTableOverlay` keeps `✕` visible and statements readable.
3. **Real-phone Tailscale Serve verification**:
   - Launch with `LH_ALLOWED_HOSTS` + `LH_PUBLIC_ORIGINS` + `npm start -- -H 127.0.0.1` + `tailscale serve --bg http://127.0.0.1:3000`.
   - Open `https://<machine>.<tailnet>.ts.net` in the phone browser → confirm the install gate appears, install / Add to Home Screen, and launch from the Home Screen icon → confirm LearnHarness opens full-screen without browser chrome.
   - Confirm `GET` pages/API load cleanly and `POST`/`PUT`/`DELETE` succeed (no 403) when creating a session, switching models, sending messages, and answering questions.
   - Confirm locking the phone / switching apps mid-turn and returning recovers automatically (reattaches if still running, or clears `STREAM_DROPPED` and adopts the settled turn).
   - Confirm dictation (`getUserMedia`) works over `https://*.ts.net` (if configured).
