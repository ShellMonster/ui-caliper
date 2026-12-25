# UI Caliper (`ui-caliper` / `caliper`)

[![CI](https://github.com/ShellMonster/ui-caliper/actions/workflows/ci.yml/badge.svg)](https://github.com/ShellMonster/ui-caliper/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/ui-caliper)](https://www.npmjs.com/package/ui-caliper)
[![Release](https://img.shields.io/github/v/release/ShellMonster/ui-caliper)](https://github.com/ShellMonster/ui-caliper/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**English** | [简体中文](./README.zh-CN.md) | [Online Site Corpus (1,216 sites)](./docs/ONLINE_SITE_CORPUS.md) | [Cross-Platform Evaluation](./docs/CROSS_PLATFORM_EVALUATION.md) | [Historical benchmarks (200+12 cases and 11 live pages)](./docs/BENCHMARK_REPORT.md)

A cross-platform **invisible pixel-rail geometry, pixel-ink optical centering, spacing, and multi-layer layout analyzer** for **Web (React / Vue / native HTML / Electron / Wails), native iOS, native Android, and native macOS 14+ windows** (CLI · stdio MCP Server · TypeScript SDK).

> **Release scope (`v0.9.2`)**: `ui-caliper@0.9.2` ships Web (`px`), iOS (`pt`), Android (`dp`), and native macOS 14+ window scanning (`pt`) on a five-layer zero-exemption architecture DAG (L0 unified 46-rule catalog, L1 geometry, L2 single `LayoutSpec` v2 + W3C DTCG 2025.10 token imports, L3 AI Slop/Craft/cross-page consensus) with full-repo SSOT guards, single flat DOM wire schema (`DomExtractResult`), unified Web scan runner (`scan/runner.ts` + read-only loopback CDP `scan/cdp-runner.ts`), lazy-loaded CLI subcommands with strict native flag validation, `--extended-checks` live audits, second-generation zero-dependency optics (APCA / halo / icon centroid) and dynamic probes (`:focus-visible`, responsive sweep, overlay & grid), 9-category deterministic CSS root-cause attribution, and the `layout_probe_diff` MCP tool.

> **What the npm tarball contains**: Only `dist/` (the compiled four-platform JS/TS entry points for `caliper` CLI, stdio MCP server, and the SDK), `README.md`, `README.zh-CN.md`, `LICENSE`, and `package.json`. The source repository adds what the tarball omits: the self-built Swift capture helper under [`tools/macos-capture/`](./tools/macos-capture/) (required for live macOS window capture; offline `caliper macos --capture` works without it), the native fixture samples under [`tools/native-fixtures/`](./tools/native-fixtures/), the deterministic four-platform synthetic evaluation harness under [`evaluation/`](./evaluation/) ([docs](./docs/CROSS_PLATFORM_EVALUATION.md)), the 1,216-site online corpus ([`docs/ONLINE_SITE_CORPUS.md`](./docs/ONLINE_SITE_CORPUS.md) / [`docs/corpus/sites.json`](./docs/corpus/sites.json)), the corpus benchmark runner under [`scripts/`](./scripts/), and the full test suite. To get the `v0.9.2` source: `git clone --depth 1 --branch v0.9.2 https://github.com/ShellMonster/ui-caliper.git` or download [v0.9.2.tar.gz](https://github.com/ShellMonster/ui-caliper/archive/refs/tags/v0.9.2.tar.gz). `npm pack ui-caliper@0.9.2` and the Release asset `ui-caliper-0.9.2.tgz` are install packages only — they do not contain the source tree (including `docs/corpus/` and `scripts/`).

Instead of relying on brittle full-page pixel diffs, UI Caliper measures **runtime logical coordinates (`px` / `pt` / `dp`) combined with high-DPI local pixel ink** to automatically catch subtle visual defects that look "off" to the human eye yet are tedious to audit manually: 2–10 px near-miss alignment drifts, uneven sibling gaps, asymmetric card padding, vertically or horizontally off-center text inside pills/buttons/inputs, icon-to-text misalignment, element collisions & clipping, misaligned dropdown/popover layers, and mobile safe-area or touch-target violations — and generates an interactive HTML report featuring a **side-by-side high-DPI redline close-up wall**.

---

## Quick Start

### Installation & Environment Check

```bash
# Option A: Install globally from npm
npm i -g ui-caliper

# Option B: Install a specific version from GitHub Releases
npm i -g https://github.com/ShellMonster/ui-caliper/releases/download/v0.9.2/ui-caliper-0.9.2.tgz

# Option C: In this checkout, build and link the global `caliper` command from source
pnpm install && pnpm build && npm link

# Before the first Web scan with UI Caliper v0.9.2, install the matching Chromium build
npx playwright@1.64.0 install chromium

# Verify Node / Playwright Chromium / adb / xcrun simctl / idb / WDA toolchain
caliper doctor
```

> **CLI lazy loading & strict flag validation**: `caliper` lazily loads subcommands so `--version`, `--help`, and argument-error exits complete without importing Playwright. `caliper mobile` and `caliper macos` enforce strict per-platform option allowlists and reject Web/Dev/cross-platform flags or unexpected positional arguments instead of silently ignoring them.

### 1. Web Scanning (Multi-Viewport, Safe Multi-Layer Exploration & Optional Grid)

```bash
# Scan live URLs or a local dev server and open the interactive redline close-up report
caliper scan http://127.0.0.1:5173/#/dashboard http://127.0.0.1:5173/#/settings \
  --viewports 13inch,27inch-1080p,iphone-15 \
  --explore-layers \
  --max-layers 6 \
  --grid-step 8 \
  --lang en \
  --out ./reports/web-check \
  --open

# One-shot workflow: start dev server -> wait until ready -> scan all routes -> tear down process tree
caliper dev "pnpm preview --host 127.0.0.1 --port 4173" \
  --port 4173 \
  --routes "#/dashboard,#/settings" \
  --viewports 13inch,27inch-1080p \
  --explore-layers \
  --open
```

Built-in viewport presets: `13inch` (1280×800), `14inch` (1440×900), `27inch-1080p` (1920×1080), `27inch-2k` (2560×1440), `iphone-15` (393×852), `pixel-8` (412×915), or any custom `WxH` (e.g., `1024x768`).

After each automatic interaction, `--explore-layers` checks the URL, selected tabs, control states, and visible overlays. If recovery fails, it reloads the page. Exploration stops if the initial state cannot be verified.

#### Web readiness and isolation

| CLI (`scan` / `dev`) | MCP (`layout_probe_scan`) | Behavior without config overrides |
| --- | --- | --- |
| `--ready-selector <css>` | `readySelector` | Wait for the first match to be visible. This skips the default best-effort `networkidle` wait (up to 5 s). |
| `--wait <ms>` | `waitAfterLoadMs` | Extra delay after readiness, 0–60000 ms, default 300. |
| `--wait-for-fonts` | `waitForFonts` | Then wait for `document.fonts.ready` for up to 1500 ms. |
| `--timeout <ms>` | `timeoutMs` | Total budget per URL and viewport, including layers, 1000–120000 ms. Default 25000 for `scan` and MCP. `dev` defaults to 30000 and also applies this limit separately to server startup. |
| `--allow-http-error-status` | `allowHttpErrorStatus` | Measure HTTP error pages intentionally. By default the committed main HTTP document must have status 200–399. Navigation failures and missing responses still fail. |
| `--allow-service-workers` | `allowServiceWorkers` | Opt in to allowing Service Workers (e.g., local MSW mock apps). Default `false` blocks Service Workers. |
| `--concurrency <n>` | `concurrency` | Set an integer limit of 1–4 concurrent isolated pages (default 1), subject to the pixel budget. Each target gets its own `BrowserContext`. Results retain input order within each viewport. |
| `--shared-session` | `sharedSession` | Run serially and reuse a page within each browser profile. |
| `--mobile-emulation` | `mobileEmulation` | Enable touch, mobile layout and a mobile user agent for `iphone-15` and `pixel-8` only. Measurements remain Web `px`. |

Check `partial`, `allFailed` and `failures` in CLI JSON or MCP before interpreting a zero finding count. Inspect `httpStatus`, `phase`, `timings`, `layerAttempts` and `imageErrors` where present. Geometry can survive a failed screenshot or an oversized frame. See `opticalSkipReason` for `screenshot-failed` or `pixel-limit-exceeded`.

#### Enhanced coverage, sessions, optical v2 & dynamic probes

Options follow strict precedence in the CLI: **`explicit CLI flags > caliper.config.json > defaults`** (`false` and `0` are preserved; boolean flags support `--no-*` negation pairs). CLI commands auto-load `caliper.config.json` from the current working directory (including `advisories` and `surface`), whereas the programmatic SDK (`scanUrls`) takes explicit options and does **not** auto-read `caliper.config.json` from `process.cwd()`. Both default `standard` and `enhanced` Web scans emit lightweight `provenance.reportSchemaVersion: 2` with sanitized plan/config identity and completeness metadata (default `standard` scans add zero extra waits or screenshots). All credentials, userinfo, sensitive query parameters (auth/token/secret/key/PII/opaque tokens), non-route fragments, and `/devtools/browser/<secret>` paths are redacted: ordinary non-sensitive query parameters (such as `?sort=asc`) are preserved in `provenance`, while display URLs, error summaries, and `redirectedFrom` strip query strings altogether.

| CLI flag (`scan` / `dev`) | Purpose & safety boundaries |
| --- | --- |
| `--coverage-mode standard\|enhanced` | Default `standard`. `enhanced` enables quiescence, same-origin `<iframe>` (depth 2), SPA LIFO recovery, and 0-DOM `pixel-fallback`. An explicit `--coverage-mode standard` always takes precedence and stays in `standard` mode (never implicitly promoted by `--folds` or `--full-page`). |
| `--folds <1..8>` / `--[no-]full-page` | Multi-fold capture (`--full-page` caps at 5; mutually exclusive with `--folds`). When `--coverage-mode` is omitted, `--folds > 1` or `--full-page` automatically enters `enhanced` coverage mode. |
| `--color-scheme light\|dark\|both` | Runs each color scheme in its own isolated `BrowserContext`. |
| `--consent-mode isolate\|dismiss` | Default `isolate` (zero clicks). `dismiss` uses a scoped anti-CAPTCHA / anti-submit handler on owned pages only (never exposed in MCP). |
| `--[no-]mobile-emulation` | Phone presets auto-emulate in `enhanced` mode; explicit `--mobile-emulation` or `--no-mobile-emulation` always wins. |
| `--storage-state <path>` | Loads Playwright storage state via bounded `O_NOFOLLOW` fd read and protects it from output overwrite (never exposed in MCP). |
| `--cdp-url <url>` | Borrows a local loopback Chromium tab through a zero-dependency read-only CDP filter proxy. Mutually exclusive with `storageState`, `sharedSession`, scrolling, viewport/scheme mutation, `dismiss`, `exploreLayers`, `focusProbe`, and `responsiveSweep`. Never sends `Browser.close` or `Page.setFontFamilies`; keeps the original tab alive on disconnect/cancel (never exposed in MCP). |
| `--max-observations <n>` / `--budget-ms <n>` | Caps total observation slots (default `32`) and per-target budget (`1000..120000`, default `25000`). |
| `--extended-checks` | Enables the 4 additive L0 extended rules (`sibling-text-occluded`, `empty-chart-canvas`, `token-mid-break`, `sticky-column-mid-clip`), plus extended borderless action-link contrast (`low-contrast-text`) and drawer double-V glued buttons (`element-crowded`). |
| `--[no-]optical-v2` | Adds experimental APCA `Lc`, Halo P15, and 2D icon-centroid telemetry. **Never replaces WCAG contrast ratio, pass/fail, or severity.** |
| `--[no-]focus-probe` | CDP `:focus-visible` WCAG 2.2 SC 2.4.11/2.4.13 check on owned Chromium only (`<= 12` candidates, A/B/A' invariance). |
| `--[no-]responsive-sweep` | Single owned page sweep (`1440..320` + same-origin `@media` ±1, up to 12 widths; mutually exclusive with `folds > 1` or `exploreLayers`). |
| `--[no-]root-cause` | Attaches deterministic CSS root-cause attribution (9 patterns) as optional `rootCause` metadata after finding ID assignment; zero auto-writes. |

#### Web extraction

- **Bounded open `ShadowRoot` penetration**: Recursively traverses open Web Components (`depth <= 6`) with flat-tree `<slot>` ancestry, occlusion-safe hit testing, and Shadow-aware multi-layer pixel isolation.
- **Multilingual & RTL (`dir="rtl"`) precision**: Mirrors X-rail anchoring onto the right edge for RTL containers, supports right-placed form labels, and compensates optical vertical centering for Arabic/Persian scripts and all-descender short labels.
- **Non-`<dialog>` fixed overlay isolation & occlusion culling**: Automatically isolates fixed Cookie/Consent banners and fullscreen onboarding overlays (`fixedOverlayGroupId`) from base-page collisions/rails/optical groups, culls backface-hidden elements, and records foreground occlusion masks (`opticalOcclusions`).
- **Extraction confidence, SPA hydration & `tsx` support**: Reports per-view `extractionConfidence` (`'normal' | 'low-coverage' | 'unscorable'`), retries cold-start SPA hydration when the first pass yields zero atoms, and runs cleanly under direct `tsx` invocation.
- **Report writes** — A failed report write surfaces in `reportWriteErrors`, with a nonzero CLI exit or MCP `isError: true`.

### 2. Native Android / iOS Scanning (Live Device/Simulator + Offline Dump)

```bash
# Native Android (live ADB device or emulator; auto-normalizes to logical dp & renders offline redline PNGs)
caliper mobile --platform android --out ./reports/android --open

# Native iOS (via WebDriverAgent or Meta idb + simctl; logical pt)
caliper mobile --platform ios \
  --udid booted \
  --wda-url http://127.0.0.1:8100 \
  --out ./reports/ios \
  --open

# Offline mode (consumes exported UIAutomator XML / WDA JSON / idb JSON + screenshot PNG; ideal for CI/Appium)
caliper mobile --platform android \
  --tree ./window_dump.xml \
  --screenshot ./screen.png \
  --density 3 \
  --min-touch-target 48 \
  --out ./reports/android-ci
```

### 2b. Native macOS Window Scanning

```bash
# Offline mode (works on Linux / macOS / Windows without Swift; Protocol 1.0.0 JSON + optional explicit PNG)
caliper macos --capture ./capture.json --screenshot ./window.png --out ./reports/macos-offline --lang en

# Live macOS 14+ single-window scan (captures only the targeted window; geometry-only by default; never prompts for permissions)
caliper macos --bundle-id com.example.App --window-title "Settings" --out ./reports/macos-live

# Live macOS 14+ scan with explicit screenshot opt-in (opt out via --include-screenshot=false / --no-include-screenshot; --geometry-only is NOT a caliper macos flag)
caliper macos --pid 12345 --window-id 4096 --include-screenshot --out ./reports/macos-optical
```

- **Self-built helper on demand (separate defaults from `caliper macos`)**: Live macOS capture uses the standalone Swift Package in `tools/macos-capture/` (`ui-caliper-macos-capture`, macOS 14.0+, Protocol `1.0.0`, logical `pt`), built separately so default `npm`/`pnpm` installs require no Swift/Xcode toolchain. `caliper macos` does **not** accept `--geometry-only`—it is geometry-only by default (opt in with `--include-screenshot`, or explicitly opt out with `--no-include-screenshot` / `--include-screenshot=false`). By contrast, running `ui-caliper-macos-capture capture` directly defaults to attempting a screenshot (`--geometry-only` defaults to `false`), so direct helper runs must pass `--geometry-only` to skip `ScreenCaptureKit`.
- **Explicit target & privacy boundaries**: Live scans capture only the single explicitly targeted window (`--pid`, `--bundle-id`, or `--window-id`) and never prompt for or mutate Accessibility or Screen Recording permissions (Screen Recording denial degrades cleanly to geometry-only). `--window-id` uses a single-window CoreGraphics lookup; when only `--pid` / `--bundle-id` is supplied without `--window-id`, CoreGraphics reads the on-screen window catalog and filters immediately by target PID before inspecting window details. Accessibility text redaction (`AXSecureTextField` always redacted; editable inputs redacted by default) protects JSON fields and subtrees only and does **not** alter or mask pixels in a `ScreenCaptureKit` PNG—keep `caliper macos` at its geometry-only default / `--no-include-screenshot` (or pass `--geometry-only` when invoking the Swift helper directly) whenever pixel-level screenshot privacy is required. In offline mode, `screenshot.filePath` inside capture JSON is metadata only and is never auto-read from disk. See [macOS usage](./docs/MACOS_USAGE.md) and [macOS capture helper](./docs/MACOS_CAPTURE.md).

### 3. CI Gate & Config Initialization

```bash
# Generate a default caliper.config.json in the current project
caliper init

# Exit 1 for any T0 finding or scan error
caliper scan http://127.0.0.1:4173/ --json --fail-on-finding
```

### 4. Layout checks by tier (Four-Layer Isolation)

| Tier | Enabled by | Per-view output |
| --- | --- | --- |
| T0 / L0 · Defects | Default analysis (42 core rules) + optional `--extended-checks` (+4 extended rules, 46 total in `RULE_CATALOG`) | `findings[]` for geometry, layers, and available pixel evidence. Only L0 affects `gridScore`, redlines/crops, and `--fail-on-finding`. |
| T1 / L1 · Platform references | `--guidelines <profile>` (default `off`) | `guidelines.items[]` for review only (`level: "info"`, `autoFix: false`, plus optional v2 focus/APCA references), or `state: "skipped"` with `skipReason`. |
| T2 / L2 · Project contract | `--layout-spec <path>` (`LayoutSpec` `version: 2`) | `specViolations[]` for margin/token/convention deviations, `specSkips`, and scoped `passedProofs` (T2→T3). |
| T3 / L3 · Craft & design advisories | `--advisories off\|craft\|ai-slop\|all` + `--surface auto\|marketing-landing\|app-workspace` | `advisories` channel (non-scoring craft / 10-signal S1–S10 `ai-slop` co-occurrence advisories) plus offline cross-view `caliper consistency`. |

All optional tiers and dynamic observations (`comparisons` channel: `overlay-scroll-lock-shift`, `heading-hierarchy-inversion`, `grid-unexpected-hole`, plus `--focus-probe` and `--responsive-sweep` results — never L0 extended rules) are **strictly isolated from L0**: they never pollute `findings`, `findingCount`, `gridScore`, redlines/crops, `--screenshots on-finding`, MCP legacy pagination, or `--fail-on-finding` exit codes, and enabling `--advisories`, `--guidelines`, or `LayoutSpec` never silently enables extra T0 checks or alters the browser User-Agent. In the CLI, `advisories` and `surface` may also be configured via `caliper.config.json` (`--guidelines` and `--layout-spec` are passed as CLI flags); in the SDK (`scanUrls`), pass them explicitly via `analyzerOptions` without auto-loading `caliper.config.json`.

#### T1 platform references

Choose `--guidelines off|auto|material3|ios-hig|web-wcag|macos-hig`. `auto` selects the profile below by platform. A website in a mobile viewport still uses `web-wcag`.

| Platform and profile | Rule | What to review |
| --- | --- | --- |
| Android · `material3` | `compact-body-margin` | [Material 3](https://developer.android.com/design/ui/mobile/guides/layout-and-content/content-structure) uses **16 dp** as the reference for start and end body margins on compact single-column base views narrower than **600 dp**. |
| Android · `material3` | `android-touch-target-spacing` | [Google Accessibility](https://support.google.com/accessibility/android/answer/7101858) recommends at least **8 dp** between adjacent touch targets. Without an enabled, non-label control, this rule contributes to neither `eligible` nor `skipped`. Otherwise, the rule skips if fewer than two measured `hitRect` targets remain or the candidate search is truncated. It excludes missing or estimated bounds and touching or overlapping pairs. |
| Web · `web-wcag` | `web-target-size-minimum` | [W3C WCAG 2.2 SC 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum) sets a **24×24 CSS px** minimum. For smaller targets, the spacing exception uses a **24 CSS px diameter** circle centered on each target. The circle must not overlap other targets or the circles of other undersized targets. Tangency is allowed. |
| iOS · `ios-hig` | `ios-layout-margins` | Compare single-column body margins on the base layer with measured [UIKit](https://developer.apple.com/documentation/uikit/uiview/layoutmargins) `layoutMarginsGuide` or `readableContentGuide` insets. Without a supplied horizontal guide value the check skips with `missing-layout-margins-guide`. It never assumes 16 or 20 pt. |
| macOS · `macos-hig` | `macos-pointer-target-size` | [Apple HIG Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility) recommends **28×28 pt** by default. The check uses the **20×20 pt** minimum. When `hitRect` is missing, reviews label the layout fallback as `measured.bounds: "layout"`. Estimated hit bounds are labeled `"estimated"`. |

**Web scope.** The browser excludes inline prose links and targets fully obscured by non-overlay elements in the same layer. In multi-layer scans, the base layer ignores occlusion by excluded overlays so the underlying page can be measured independently. Targets are compared only within the same surface. Each extraction allows up to 2,048 hit-test attempts and 2,560 rays. Truncated sampling skips the rule with `candidates-truncated`. Equivalent controls on the same page, user agent controls and essential presentation still need human review. This check cannot certify WCAG conformance.

**Body margins.** The reference is the content pane (viewport by default). A passing project rule suppresses only matching covered edges. On iOS, supply optional physical insets in pt on the JSON tree object or snapshot, for example `layoutMargins: { left: 20, right: 20, source: 'layout-margins-guide' }`. The SDK's `analyzerOptions.layoutMargins` takes precedence over the snapshot. Only supplied `left` and `right` edges are compared. Optional `source` accepts `layout-margins-guide`, `readable-content-guide` or `explicit`.

**Reading results.** All T1 rules share a limit of 20 items per view. `guidelines.coverage` counts `eligible`, `evaluated` and `skipped` rules. `truncated` counts both rules skipped for truncated candidates and items omitted by the limit. If any rule ran, `state` is `"measured"` even if another rule was skipped. If none ran, check `guidelines.skipReason`. When an explicit cross-platform profile (e.g. `--guidelines material3` on Web) or unit does not match the scanned platform, the view skips all T1 checks: `guidelines.state` is `"skipped"`, `guidelines.skipReason` reports `profile-mismatch` or `unit-mismatch`, and `ruleSkips` is omitted. Otherwise, `guidelines.ruleSkips[]` lists the `ruleId` and `skipReason` for any skipped rules.

#### T2 project contract example

Save this as `layout.json`. It requires at least 16 dp on each side of the main body for Android viewports narrower than 600 dp. The example assumes a dump at density 3.

```json
{
  "version": 2,
  "rules": [{
    "id": "orders",
    "platform": "android",
    "scope": "main",
    "reference": "viewport",
    "width": { "maxExclusive": 600 },
    "pageMargin": { "unit": "dp", "startMin": 16, "endMin": 16 }
  }]
}
```

```bash
caliper mobile --platform android --tree ./window_dump.xml --density 3 \
  --guidelines auto --layout-spec ./layout.json --json --fail-on-finding
```

`LayoutSpec` (`version: 2`) accepts up to 256 margin `rules` with unique IDs (and requires at least one non-empty section among `rules`, `designTokens`, or `conventions`). For the same platform and scope, viewport `width` intervals (`min` inclusive, `maxExclusive` exclusive) must be disjoint. Use `scope: "main"` or match a unique captured value, e.g. `{"testId":"orders"}`, `{"regionId":"body"}` or `{"selector":"#orders"}`. A selector matches stored metadata.

- `reference` accepts `viewport`, `contentPane` or `safeContentPane`. The last intersects the pane with the safe area and skips checks missing trusted insets on required sides. `direction` can override the reading order (`ltr` or `rtl`).
- `pageMargin.unit` must match the platform (Web `px`, Android `dp`, iOS/macOS `pt`). Choose `exact` for both edges or one or more of `startMin`, `startMax`, `endMin`, `endMax`. Optional `tolerance` defaults to 0.

#### T2 `LayoutSpec` (version 2), DTCG token import & T3 offline consistency

`LayoutSpec` (`version: 2`) combines page margin `rules` with `designTokens` (spacing/radius/font-size/control-height/brand colors), single-view `drawerActions` / `modalActions` / `formLabels` conventions, and scoped T2→T3 brand proofs (e.g., exempting intentional brand palette signals in `--advisories ai-slop`).

```bash
# Compile W3C DTCG 2025.10 tokens into a validated LayoutSpec (version 2) file
caliper tokens import ./design.tokens.json --mapping ./mapping.json --out ./layout-spec.v2.json

# Run L2 token/convention checks + L3 ai-slop advisories (zero effect on L0 gridScore or --fail-on-finding)
caliper scan http://127.0.0.1:4173/ \
  --layout-spec ./layout-spec.v2.json \
  --advisories ai-slop \
  --surface marketing-landing \
  --fail-on-finding

# Offline cross-view consistency analysis (stratified, order-independent, BH-adjusted exact binomial)
caliper consistency ./reports/view-a/report.json ./reports/view-b/report.json \
  --out ./reports/consistency \
  --lang en
```

---

## AI Agent / MCP Server Integration

UI Caliper ships with a zero-extra-dependency stdio JSON-RPC MCP Server (`caliper mcp`) that plugs directly into Claude Code, Cursor, Codex, T3 Code, and other MCP clients so AI agents can automatically run geometric and optical self-checks after editing UI code:

```json
{
  "mcpServers": {
    "ui-caliper": {
      "command": "caliper",
      "args": ["mcp"]
    }
  }
}
```

Exposed MCP tools:
- `layout_probe_scan`: Scans one or more Web URLs (`urls` required; supports safe Web options including `viewports`, `coverageMode`, `folds`, `fullPage`, `colorScheme`, `maxObservations`, `budgetMs`, `extendedChecks`, `opticalV2`, `focusProbe`, `responsiveSweep`, `rootCause`, `exploreLayers`, `maxLayersPerPage`, `checkPillOptical`, `captureCrops`, `waitAfterLoadMs`, `timeoutMs`, `gridStep`, `guidelines`, `layoutSpec` (`version: 2`), `advisories`, `surface`, `outDir`, `lang`). Strictly rejects privileged options (`cdpUrl`, `storageState`, `consentMode: 'dismiss'`, arbitrary scripts, executable paths).
- `layout_probe_diff`: Compares an existing `beforeReportJsonPath` against a fresh Web `scan` (`{ beforeReportJsonPath, scan, maxChanges?, changeOffset?, statusFilter?, lang? }`, pagination `1..10000` default `200`). Reads baselines via `O_NONBLOCK | O_NOFOLLOW` confined to the authorized root (rejecting FIFOs/symlinks), blocks overwriting the baseline report, derives `scan` from the strict MCP Web security whitelist, and enforces full provenance comparability (legacy 0.8.1 reports without provenance return `comparable: false` and `unverified` — never false `resolved`).
- `layout_probe_mobile_scan`: Set `platform` to `ios` or `android`. For offline scans, supply `treePath` and optionally a matching `screenshotPath`. Options include `density`, `minTouchTarget`, `safeAreaTop`, `safeAreaBottom`, `gridStep`, `checkPillOptical`, `captureCrops`, `timeoutMs`, `outDir`, and `lang`.
- `layout_probe_macos_scan`: Scans a macOS Protocol `1.0.0` offline capture (`captureJsonPath`, optional explicit `screenshotPath`) or one explicit live window (`pid` / `bundleId` / `windowId`, optional `windowTitle`, `includeScreenshot: false` by default). Rejects executable overrides and mobile-only parameters.
- `layout_probe_doctor`: Checks Node, Playwright Chromium, and `adb` / `simctl` / `idb` / `WDA` mobile toolchain readiness (plus macOS capture helper & read-only permission status).

All scan tools enforce strict parameter allowlist validation, return compact per-view and top-level `coverageSummary` metadata (defaulting units to `px` / `pt` / `dp` / `pt` for `web` / `ios` / `android` / `macos`), and surface `reportWriteErrors` with `isError: true` if report output fails. See [interface coverage contract](./docs/INTERFACE_COVERAGE.md).

### Compact responses and pagination

All three scan tools accept `guidelines` and an inline `layoutSpec` object. For example, use these `tools/call` parameters for the same Android dump:

```json
{
  "name": "layout_probe_mobile_scan",
  "arguments": {
    "platform": "android", "treePath": "./window_dump.xml", "density": 3,
    "guidelines": "auto", "maxFindings": 20, "findingOffset": 0,
    "layoutSpec": {
      "version": 2,
      "rules": [{
        "id": "orders", "platform": "android", "scope": "main",
        "reference": "viewport", "width": { "maxExclusive": 600 },
        "pageMargin": { "unit": "dp", "startMin": 16, "endMin": 16 }
      }]
    }
  }
}
```

Parse `result.content[0].text` as JSON. `views[].findings[]` includes compact evidence such as `axis`, `deltaKind`, `subjectRect`, selectors and available `testId` / `anchorTestId`. A scan sets `isError: true` if all views fail or a report write fails. Check `partial` for individual failures.

- `maxFindings` limits T0 findings **across all views** (integer 1–10000, all retained findings if omitted). `findingOffset` is a nonnegative integer, default 0. Check `totalFindings` and `truncated`. If `nextFindingOffset` is present, pass it as `findingOffset` to continue.
- Each page request scans again. Dynamic results can change, and any positive offset sets `truncated` even on the last page. Set `outDir` to keep the full report from one scan.

### Comparing scans (MCP `layout_probe_diff` & SDK)

Use MCP `layout_probe_diff` for automated baseline-vs-rescan verification, or call `diffScanFindings(before.results, after.results, { sameConfiguration: true })` in the SDK on **full scan results** after confirming equal settings. Both match comparable views, then the rule, axis, subject and anchor by `testId` or selector. Positional selectors also require the same kind and matching nonempty normalized label. Duplicate matches yield `ambiguous`, and missing identity or inadequate coverage yields `unverified`. When **both** scans lack v2 `provenance` (e.g. legacy 0.8.1 reports), SDK `diffScanFindings(..., { sameConfiguration: true })` relies on the caller's explicit `sameConfiguration: true` attestation, whereas MCP `layout_probe_diff` (`diffExtendedScanViews`) strictly requires v2 `provenance` on both sides and returns `comparable: false` with `unverified` (never false `resolved`); one-sided missing provenance is non-comparable in both.

A disappearing `low-contrast-text` finding is `resolved` only with a previous probe and a subsequent pixel pass for that same target (`coverage.optical.probedOpticalAtomIds` and `contrastPassedAtomIds`, mapped through each scan’s decisions). Visibility, exemption or a different control passing at the same position cannot confirm a fix. Other one-sided pixel findings remain `unverified`. Verified changes can also be `new` or `persisting`.

[![MCP Server](https://glama.ai/mcp/servers/badge/ShellMonster/ui-caliper)](https://glama.ai/mcp/servers/ShellMonster/ui-caliper)

---

## Visual Showcase

### Interactive HTML Report · Side-by-Side Redline Close-Up Wall

![Interactive HTML report side-by-side redline close-up wall](docs/assets/en/demo-report-wall.png)

### Typical Detection Close-Ups (Captured Directly by UI Caliper)

| Cross-Card Invisible X-Rail Drift (`x-rail-right-drift` / `x-rail-left-drift`) | Same-Row Baseline Drift & Height Mismatch (`y-rail-row-misalign` / `row-height-inconsistent`) |
| :---: | :---: |
| ![Cross-card right-edge drift](docs/assets/en/demo-cross-card-drift.png) | ![Same-row bottom misalignment and height inconsistency](docs/assets/en/demo-row-misalign.png) |
| **Pill Text Vertical Optical Asymmetry (`pill-text-vertical-asymmetry`)** | **Uneven Sibling Spacing (`sibling-gap-inconsistent`)** |
| ![Pill text optical vertical ink padding detection](docs/assets/en/demo-pill-optical.png) | ![Uneven sibling spacing in a row](docs/assets/en/demo-sibling-gap.png) |
| **Multi-Layer Dropdown Auto-Exploration (`popover-anchor-misalign` + option spacing)** | **Redline Legend** |
| ![Dropdown popover misalignment and internal option spacing](docs/assets/en/demo-dropdown-layer.png) | <ul><li><strong>Blue Box</strong>: Reference anchor / visual pill boundary / popover trigger</li><li><strong>Red / Amber Box</strong>: Off-rail element / actual ink bounding box / misaligned overlay</li><li><strong>Dashed Rails &amp; Rulers</strong>: Invisible pixel rails, top/bottom optical padding, and gap delta callouts</li></ul> |

### Native iOS and Android redlines

We recreated [anonymized native layouts](docs/NATIVE_VALIDATION.md) offline and deliberately changed the touch targets. UI Caliper generated these redlines from synthetic screens and matching view trees.

**iOS · Settings rows overlap by 6 pt** (`element-overlap`)

![The red band marks a 6 pt overlap between Notifications and Sounds & Haptics](docs/assets/en/demo-ios-overlap.png)

**Android · Bottom navigation has an 8 dp gap** (`sibling-gap-inconsistent`)

![Timer and Stopwatch touch targets are 8 dp apart while the other targets touch](docs/assets/en/demo-android-gap.png)

---

## Benchmark & Real-World Validation

The [historical benchmark](./docs/BENCHMARK_REPORT.md) covered 200 blind cases, 12 targeted cases and 11 live pages. The figures below describe that run and its rule set.

| Evaluation Suite | Key Result |
| :--- | :--- |
| **200-Case Blind Benchmark** (140 defect + 60 clean, 6 viewports + multi-layer) | **95.1% Recall (176/185)** · **88.3% Clean Zero-Finding (53/60)** · **32/38 rules at 0 FP** |
| └ **Batch 2 Unseen Generalization** (100 unseen cases) | **97.5% Recall (77/79)** · **96.9% Full-Case Hit (63/65)** |
| **12 Targeted Real-World & Algorithm Cases** (sticky occlusion, 45° OBB+SAT, split tables, descenders) | **100% Bug Recall (8/8)** · **1 FP across 4 complex clean dashboards** |
| **Core Pure-TS Engine Speed** (80 / 2,000 grid / 1,200 dense overlap atoms) | **0.50ms** / **4.36ms** / **6.34ms** (STR R-Tree + OBB/SAT) |

`pnpm test` includes [offline Web regressions](./docs/REAL_SITE_REGRESSION.md) reconstructed from 7 confirmed hits, 4 past false positives and one missed extraction group, plus a synthetic missed detection. These selected cases cannot establish overall accuracy or recall. [Native regressions](./docs/NATIVE_VALIDATION.md) use minimal trees rebuilt from emulator and simulator observations. They cover geometry only, without validating physical devices or live driver capture.

Additional validation suites and fixture records:
- **1,216-Site Online Corpus & Wave 1–4 Wild-Web Precision Hardening** ([docs/ONLINE_SITE_CORPUS.md](./docs/ONLINE_SITE_CORPUS.md)): Backed by the single-source manifest [`docs/corpus/sites.json`](./docs/corpus/sites.json) (**1,216 sites = 1,203 `active` + 13 `blocked-waf`** across 18 industry categories, 18 language tags including 8 `ar`/`he`/`fa` RTL sites, and tiers 0–3. The **741 rejected candidates** in `rejectedCandidates` are counted separately). Four waves of live blind audits drove targeted precision fixes locked in by `test/wave1-p0-regressions.test.ts` through `test/wave4-r3-algorithm-regressions.test.ts`, with a zero-dependency batch runner (`node scripts/run-corpus-benchmark.mjs`).
- **Cross-platform synthetic evaluation** ([docs/CROSS_PLATFORM_EVALUATION.md](./docs/CROSS_PLATFORM_EVALUATION.md)): Deterministic single-variable fault-injection harness across Web, Android, and iOS (`300` default / `1,500` scaled cases) plus the four-platform scaled preset (`--preset four-platform-scaled`, **`1,940/1,940` cases captured in the documented synthetic geometry baseline** including offline macOS Protocol `1.0.0`). **Synthetic geometric scores do not represent live-site or real-device accuracy** (geometry-only, single-layer, synthetic trees).
- **Offline native cross-state matrix** ([docs/NATIVE_STATE_MATRIX.md](./docs/NATIVE_STATE_MATRIX.md)): 23 offline tests across manually reconstructed Android XML and iOS WDA/idb trees covering semantic merging, RTL/large-font controls, scroll recycling, orientations, and non-integer scales.
- **Native fixture samples**: [iOS SwiftUI simulator validation](./docs/IOS_FIXTURE_VALIDATION.md) ([fixture README](./tools/native-fixtures/ios/README.md)) records live iOS Simulator checks via `agent-device` raw-tree reconstruction in memory (**not** direct live WDA or `idb` capture). [Android View fixture validation](./docs/ANDROID_FIXTURE_VALIDATION.md) ([fixture README](./tools/native-fixtures/android/README.md)) records a self-built Android View fixture on an Android 14 emulator (18 taps exercised and offline-reviewed via XML reconstructed from the `agent-device` raw tree); **direct UIAutomator dump, Jetpack Compose, and physical devices have not been verified**, and neither sample claims complete touch-target measurement.

---

## Architecture Overview

Web calls `analyzeAtomsAndOptical` directly. Native adapters pass `CaptureSnapshot` through `analyzeCaptureSnapshot` in `src/runtime/node-pipeline.ts` to the same core. Android, iOS and macOS reuse decoded pixels within a frame for analysis, redlines and local crops. The recursive AST check for `src/core/` allows only `node:` modules and relative imports that resolve inside `src/core/`.

```text
                      ┌──────────────────────────────────────────────────┐
                      │            interfaces/ (Entry Layer)             │
                      │  cli.ts | mcp/ | request-schema.ts (allowlist)   │
                      └───────────────────────┬──────────────────────────┘
                                              │
                 ┌────────────────────────────┴────────────────────────────┐
                 ▼                                                         ▼
┌─────────────────────────────────────────────┐       ┌─────────────────────────────────┐
│          adapters/ (Platform Capture)       │       │        report/ (Reporting)      │
│  web/     : Playwright extractor/ (Shadow)  │──────▶│ html-report.ts + html/          │
│             + redline/page/ + layers/page/  │ emits │ coverage/ + diff-core.ts        │
│             + shields/page/ (WM/Overlay)    │report │ (writes report.json/report.html)│
│  android/ : UIAutomator XML + ADB (dp)      │       └─────────────────────────────────┘
│  ios/     : WDA / idb + simctl (pt)         │
│  macos/   : AX Protocol 1.0.0 (pt)          │
│  shared   : native-xml-scanner.ts, mobile.ts│
└────────────────────┬────────────────────────┘
                     │ Web → core directly, native → CaptureSnapshot
                     │ runtime/node-pipeline.ts (Node snapshot analysis and image output)
                     ▼
┌───────────────────────────────────────────────────────────────────────────────────┐
│               core/ (100% Platform-Agnostic Kernel · No Reverse Deps)            │
│  rule-catalog.ts   Single-source runtime metadata catalog for all 46 rules (42+4) │
│  guideline-catalog.ts / guidelines.ts  Versioned T1 references and T2 checks      │
│  target-guidelines.ts  T1 target size and spacing for Web, Android and macOS      │
│  geometry.ts       Shared geometry, BoxRect validation, viewport presets & WCAG   │
│  spatial-index.ts  Zero-dep STR static R-Tree, 4-way nearest, OBB+SAT & SDF       │
│  rails/            Sparse global pixel rails (O(N log N) bounded clustering)      │
│  rules/spacing/    Spacing / padding / R-Tree+OBB collisions / mobile safe-area   │
│  rules/dom/        DOM wrap, horizontal overflow, split tables, media & occlusion │
│  layer-rules.ts    Cross-layer popover anchor alignment, gap & viewport overflow  │
│  optical/          SDF + ink-centroid optical centering, WCAG/APCA v2 & halo      │
│  evidence/         Bounds/safe-area provenance, extractionConfidence & occ cap    │
│  crops.ts          Union-bbox close-up crop planner (padding, clamping, merging)  │
│  png-codec.ts      Zero-dependency PNG codec (node:zlib + CRC32 + OOM/zip-bomb)   │
│  offscreen-redline Pure-TS Node offline redline compositor & cropper (1x/2x/3x)   │
│  i18n.ts / pipeline/  Bilingual (zh/en) formatter & unified analysis pipeline     │
└───────────────────────────────────────────────────────────────────────────────────┘
```

---

## Rule Catalog (46 Rules: 42 Core + 4 Extended)

Desktop `macos` (`pt`) shares the platform-agnostic rail, spacing, optical (when an explicit screenshot is provided), and layer rules while disabling Web-only DOM rules and mobile-only `safe-area-violation` / `touch-target-too-small`.

**Comparing scores.** For findings other than text contrast, `gridScore` halves the penalty on each repeat (full, ½, ¼, …) with the same rule, severity, region, overlay, subject kind and group (`controlGroupId`, falling back to `directParentId`). Ungrouped findings retain full weight. Text contrast uses separate severity and ratio buckets with a total penalty capped at 18. Compare scores from the same analyzer version and configuration. Discounts leave individual findings intact.

### 1. Sparse Pixel Rails & Dimension Alignment (6 Rules · `src/core/rails/`)

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `x-rail-left-drift` | Web / iOS / Android / macOS | Same-region or cross-card left edge drifts off a global X rail (default 2–10 px/pt/dp within a region, 2–8 across regions; mirrors onto right edge for RTL containers) |
| `x-rail-right-drift` | Web / iOS / Android / macOS | Same-region or cross-card right edge drifts off a global X rail (supports RTL right-anchored alignment) |
| `y-rail-row-misalign` | Web / iOS / Android / macOS | Controls in the same visual row fail to share a bottom edge or vertical centerline |
| `y-rail-card-top-drift` | Web / iOS / Android / macOS | Side-by-side cards have slightly misaligned top edges |
| `y-rail-card-bottom-drift` | Web / iOS / Android / macOS | Side-by-side cards have nearly-aligned but drifted bottom edges |
| `row-height-inconsistent` | Web / iOS / Android / macOS | Compares same-row heights, including inputs beside buttons. Segmented tracks and pills each compare only with their own kind. Buttons in different known groups are excluded when either has a wrap axis. |

### 2. Spacing, Block Breathing, Padding, Collisions, Grid & Mobile Guidelines (18 Rules · `src/core/rules/spacing/`)

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `sibling-gap-inconsistent` | Web / iOS / Android / macOS | Compares adjacent gaps, including zero, within a row or column. Distinct control groups, visible separators and the cross axis of wrapping flex containers split the sequence. Web uses writing mode and flex direction for in-flow items. |
| `block-gap-collapsed` | Web / iOS / Android / macOS | Adjacent standalone blocks (top bar↔card, card↔card, card↔table) separated by less than 4 logical units (`0 ≤ gap < 4`) (exempts flush-joined lists & full-bleed squared bars) |
| `heading-proximity-violation` | Web / iOS / Android / macOS | Gestalt proximity inversion (heading closer to unrelated upper block than its own content below) or cramped `< 2px` above a block |
| `card-padding-asymmetry` | Web / iOS / Android / macOS | Asymmetric left vs. right inner padding within a single card or section |
| `card-padding-vertical-asymmetry` | Web / iOS / Android / macOS | Asymmetric top vs. bottom card inner padding or cramped edge (`< 4px` vs `>= 10px` opposite) |
| `card-padding-inconsistent` | Web / iOS / Android / macOS | Compares each side by nesting depth, sidebar, overlay and presence of controls other than labels or pills. Equal signed deviations merge only for the same subject and anchor, in that order. |
| `viewport-margin-asymmetry` | Web / iOS / Android / macOS | Asymmetric left vs. right viewport margins around the main content area |
| `viewport-edge-flush` | Web / iOS / Android / macOS | Non-full-bleed top-level card/table/control sitting flush (`0–1.5px`) against left or right viewport edge |
| `element-overlap` | Web / iOS / Android / macOS | Non-ancestor elements or blocks (`control`/`heading`/`card`/`table`) overlapping/colliding (STR R-Tree broad phase + OBB/SAT narrow phase for rotated elements + Web-only `elementsFromPoint` sticky/fixed occlusion probe) |
| `element-crowded` | Web / iOS / Android / macOS | Controls, pills, or headings in a row packed uncomfortably close (`< 2px/pt/dp`) |
| `content-clipped-or-overflow` | Web / iOS / Android / macOS | Child extends beyond parent bounds (geometry), Web DOM text/table overhang or silent hard clipping (`Range` measurement), or glyph ink clips against container edge (pixel) |
| `grid-column-width-drift` | Web / iOS / Android / macOS | Side-by-side equal-width cards drifting `3–24px` in width (e.g. missing `min-w-0`) |
| `container-center-drift` | Web / iOS / Android / macOS | Sole centered heading or control inside a card drifting `3–20px` off its parent horizontal center |
| `form-label-control-misalign` | Web / iOS / Android / macOS | Form `<label>` vertically misaligned with its paired input field or inconsistent horizontal gap across stacked rows (supports both LTR and RTL layouts) |
| `responsive-stretch-overflow` | Web / macOS | Field width ≥1200 and ≥72% of viewport width, height ≤56, viewport width ≥1600 (Web px or macOS pt). |
| `safe-area-violation` | iOS / Android | Control crosses a safe edge by more than one logical unit, excluding navigation subtrees. Check each edge’s source and confirmation before acting on an estimate. |
| `touch-target-too-small` | iOS / Android | Effective bounds (`hitRect`, else layout `rect`) fall short on either axis by more than 0.5 units. Defaults use the iOS recommendation `44×44pt` (Apple HIG minimum `28×28pt`) and Android recommendation `48×48dp`. Override with `--min-touch-target` (16–96). |
| `spacing-off-grid` | Web / iOS / Android / macOS | **Off by default.** `--grid-step <n>` checks card padding and adjacent gaps, even for two items. Valid gaps between wrapped lines in the same group remain eligible unless separated by a visible divider. |

For touch findings, only measured hit bounds populate `spacingMetrics.measuredPx`. A `hitRect` with `boundsEvidence.hit` set to `heuristic-default` is estimated (`isInferred: true`). With only layout bounds, the actual touch area is unknown. Redlines and crops use the same effective bounds.

Mixed window and accessibility-tree insets use `snapshot.safeArea.edgeSources`. In `coverage.safeArea`, inspect each edge’s `source` and `confirmed`. Explicit overrides and measured edges take precedence over unconfirmed `heuristic-default` estimates for missing top/bottom edges. Missing lateral edges stay unknown.

### 3. Pixel-Ink Optical Centering, Real-Pixel Contrast & Surface Visibility (10 Rules · `src/core/optical/`)

Rounded-box SDF clipping and ink centroids help separate visible text from control padding. With optical checks enabled (the default), `scanUrls` requests grayscale text antialiasing via Chromium’s `--disable-lcd-text`, affecting report images too. `analyzeOpenPage`, external screenshots and native captures retain their original rendering. LCD antialiasing can cause false or missed [icon contact detections](./docs/OPTICAL_CONTACT.md).

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `pill-text-vertical-asymmetry` | Web / iOS / Android / macOS | Checks vertical text balance. For pills of 2–5 ASCII letters, digits or periods containing a digit, with at least 3 units of space above and below, the minimum centroid shift is the larger of the normal threshold and 1.5 units. |
| `pill-group-text-padding-drift` | Web / iOS / Android / macOS | Compares vertical text padding within one region and overlay for matching subtype, control tag and group. Width ratio must be ≤3, height difference ≤4 units and vertical overlap ≥50% of the shorter height. |
| `pill-text-horizontal-asymmetry` | Web / iOS / Android / macOS | Asymmetric left vs. right optical padding of content (icon + label) inside a pill or button |
| `icon-text-misalign` | Web / iOS / Android / macOS | Icon and text optical centerlines are not vertically aligned inside a button or pill |
| `icon-text-gap-drift` | Web / iOS / Android / macOS | Inconsistent icon-to-text spacing across sibling icon+label controls in the same region |
| `icon-text-contact` | Web / iOS / Android / macOS | Requires `iconTextHint`. Checks button icon and text ink on the same scanline. `opticalMetrics.iconTextRowGap` of 0 means observed contact, a negative value estimates overlap, and a positive gap raises no warning. Missing evidence leaves contact unknown. |
| `field-text-optical-drift` | Web / iOS / Android / macOS | Vertically off-center text inside text inputs / search fields (including border-only white-bg inputs) |
| `field-group-text-inset-drift` | Web / iOS / Android / macOS | Left-aligned stacked input fields with mismatched internal left text insets |
| `low-contrast-text` | Web / iOS / Android / macOS | For eligible text samples with contrast >1.05:1, checks 4.5:1 for normal text or 3:1 for large text. WCAG 2.2 SC 1.4.3 large text on Web starts at 24 CSS px regular or 14 × 96/72 ≈ 18.67 CSS px bold (weight ≥700). Native thresholds are 18 pt/sp regular or 14 pt/sp bold. Thresholds use unrounded ratios. Reports truncate to two decimals when rounding would turn a failure into a pass. Each occupied horizontal bin contributes one peak ink color. Without a common foreground across at least two thirds of the bins, the scan records no contrast pass. If every peak falls below the applicable threshold, it reports the highest measured ratio as a failure. |
| `surface-boundary-invisible` | Web / iOS / Android / macOS | Card surface and border melt into surrounding background across `>= 3/4` edges (negligible luminance delta) |

### 4. Web DOM Layout Integrity & Media Rules (5 Rules · `src/core/rules/dom/`)

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `control-unexpected-wrap` | Web | Short single-line button/pill text unexpectedly wraps onto 2+ lines (via read-only `Range.getClientRects()`) |
| `horizontal-page-overflow` | Web | Page `scrollWidth` exceeds viewport width, causing unintended horizontal scrollbars |
| `table-header-cell-misalign` | Web | Table `<th>` column left/right boundaries diverge `>= 2px` from the first visible `<td>` row |
| `image-aspect-distortion` | Web | Broken `<img>` (`naturalWidth === 0`) or aspect ratio distortion `>= 1.18×`. The distortion check skips SVG sources and `object-fit` values `cover`, `contain`, `scale-down` and `none`. |
| `focus-ring-clipped` | Web | Static clipping risk near a clipping ancestor. Use the keyboard to focus the control and verify the visible ring. |

### 5. Multi-Layer Popover & Overlay Rules (3 Rules · `src/core/layer-rules.ts`)

Web exploration verifies the original control state and reloads the baseline if needed. It never clicks blank areas by coordinates. If a backdrop or style policy prevents reliable isolation, geometry is retained and `opticalSkipReason` explains why optical checks were skipped.

For sibling backdrops, Chromium checks stacking order at the center of each optical candidate. A background behind the controls allows measurement. If a mask covers a control, hit testing is inconclusive, or the bounded scan exceeds its limits (32 masks or 64 controls per frame), the frame keeps geometry and reports `backdrop`.

Layer exploration separates elements by layer and checks overlay geometry. Native layers may share one composite screenshot, so pixels under an overlay can belong to that overlay. When generated native layer occlusion masks exceed `MAX_OPTICAL_OCCLUSIONS` (256), optical checks conservatively degrade to `not-run` with `disabledReason: 'occlusion-limit-exceeded'` (`occlusionCount` / `occlusionLimit`), preserving geometry checks while leaving optical defects unverified.

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `popover-anchor-misalign` | Web / iOS / Android / macOS | Dropdown/menu/popover edge misses its trigger's left, right, or center reference line by 2–16 px/pt/dp |
| `popover-anchor-gap` | Web / iOS / Android / macOS | Dropdown/menu/popover overlaps its trigger, sits flush with zero gap, or floats excessively far away |
| `popover-viewport-overflow` | Web / iOS / Android / macOS | Expanded popover, dialog, drawer, or sheet overflows any of the four viewport edges |

---

## TypeScript SDK

Use Node ESM with `ui-caliper` installed in the project. The Web example expects a local server on port 5173. The snapshot helper runs without a browser and needs `rawScreenshotPng` for pixel checks.

```ts
import {
  analyzeCaptureSnapshot,
  scanUrls,
  type CaptureSnapshot,
  VIEWPORT_PRESETS,
} from 'ui-caliper';

// 1. Web multi-layer scan (also supports declarative custom layer interactions)
const webReport = await scanUrls({
  urls: ['http://127.0.0.1:5173/'],
  viewports: [VIEWPORT_PRESETS['13inch']],
  exploreLayers: true,
  maxLayersPerPage: 6,
  analyzerOptions: { gridStepPx: 8 },
  outDir: './reports/web',
});
console.log(webReport.reportHtmlPath, webReport.reportWriteErrors);

// 2. Analyze a custom platform snapshot in Node
export function analyzeSnapshot(snapshot: CaptureSnapshot) {
  return analyzeCaptureSnapshot(snapshot, {
    outDir: './reports/custom',
    checkPillOptical: true,
  });
}
```

Direct calls to `analyzePillOpticalAlignment` take the first `maxPillsChecked` eligible candidates in input order. Both `analyzeAtomsAndOptical` and `analyzeCaptureSnapshot` put atoms in canonical order first.

In `scanUrls`, elements matching `extractOptions.cardSelectors` must still pass the visibility and geometry checks for cards.

The SDK also exports `UI_CALIPER_VERSION` (package version SSOT), `parseLayoutSpec` (`LayoutSpec` `version: 2`), `parseDtcgTokens` (W3C DTCG 2025.10 compiler), `analyzeCrossViewConsistency` (offline cross-view consistency engine), the unified 46-rule runtime catalog and shared helpers (`CORE_FINDING_RULES`, `EXTENDED_ONLY_FINDING_RULES`, `FINDING_RULES`, `RULE_CATALOG`, `deriveExtractionConfidence`, `formatConfidenceScoreLabel`, `parseViewportSpec`), `scanMacOSWindow` (offline Protocol `1.0.0` and live macOS `pt`; see [macOS usage](./docs/MACOS_USAGE.md)), caller-supplied native measurements via `MobileScanOptions['nativeMeasurements']` for Android/iOS safe-area and view bounds (`NativeCaptureMeasurements` is not a top-level package export; see [native bounds evidence](./docs/NATIVE_BOUNDS.md)), and shared coverage helpers (`summarizeViewCoverage`, `summarizeReportCoverage`, `safePlatformLabel`, `safeUnitLabel`, `formatEvidenceSource`, `coverageDisclaimer`; see [interface coverage contract](./docs/INTERFACE_COVERAGE.md)). `scanMacOSWindow` returns `MacOSScanOutcome` without a `coverageSummary` field—compute it via `summarizeReportCoverage(result.results)` (only CLI JSON/text and MCP responses embed `coverageSummary` directly):

```ts
import {
  scanMacOSWindow,
  scanMobileTarget,
  summarizeReportCoverage,
  type MobileScanOptions,
} from 'ui-caliper';

const nativeMeasurements: MobileScanOptions['nativeMeasurements'] = {
  windowSafeAreaInsets: { top: 44, bottom: 34 },
};
const mobileResult = await scanMobileTarget({
  platform: 'ios',
  treePath: './tree.json',
  nativeMeasurements,
});
const macosResult = await scanMacOSWindow({ captureJsonPath: './capture.json' });
const coverage = summarizeReportCoverage(macosResult.results);
console.log(mobileResult.results.length, coverage.completeCoverageClaimed);
```

### Upgrade notes (v0.6.0 → v0.7.0)

- **Web extraction & precision**: Adds bounded open `ShadowRoot` traversal (`depth <= 6`, flat-tree `<slot>` ancestry), RTL (`dir="rtl"`) right-anchored X-rails & form label pairing, Arabic/Persian and all-descender optical centering compensation, non-`<dialog>` fixed Cookie/overlay subtree isolation (`fixedOverlayGroupId`), `extractionConfidence` tiers, SPA cold-start hydration retry, and `tsx` runtime compatibility.
- **SSOT & strict interface contracts**: Exposes `FINDING_RULES`, `RULE_CATALOG`, `deriveExtractionConfidence`, `formatConfidenceScoreLabel`, and `parseViewportSpec`. All MCP scan tools now enforce strict parameter allowlists, `caliper scan --timeout` covers navigation, and `reportWriteErrors` triggers non-zero CLI exit / MCP `isError: true`.
- **Disabled controls across all 4 platforms**: Visible disabled controls now retain geometric alignment/spacing checks while remaining exempt from `low-contrast-text` and mobile `touch-target-too-small`.

### Upgrade notes (v0.5.0 → v0.6.0)

- New `macos` platform, `caliper macos` command, `layout_probe_macos_scan` MCP tool, and `scanMacOSWindow` SDK API. Live capture targets a single explicit window only and never prompts for permissions.
- CLI (`--json` & text) and MCP scan responses now include a `coverageSummary` (`completeCoverageClaimed: false`); SDK scan results expose it via `summarizeReportCoverage(result.results)`.

### Upgrade notes (v0.4.3 → v0.5.0)

- Findings in `report.json` and CLI/MCP summaries may include evidence and review metadata. Treat `deltaPx: null` as unknown, distinct from a measured zero. Examples include a zero placeholder for unknown focus clearance and a missing `icon-text-contact` gap. Reports may retain an explicit delta even when optional details are missing.
- New optical and evidence categories, including icon-text contact checks, may add findings on pages that previously looked clean.
- Optical metrics remain estimates based on visible ink and geometry; screenshots and close-up crops should still be reviewed for borderline cases.

### R-Tree migration (v0.4.1 → v0.4.3)

**This is a breaking change for direct callers of `buildSpatialIndex`.** Each `SpatialItem` now requires a stable `orderKey` unique within the index. Use a non-empty string or a finite number. Numbers are converted with `String()`, so `1` and `"1"` count as duplicates.

```ts
import { buildSpatialIndex } from 'ui-caliper';

const item = { minX: 0, minY: 0, maxX: 40, maxY: 20, value: { id: 'save' } };
const index = buildSpatialIndex([{ ...item, orderKey: item.value.id }]);
```

---

## Report Artifacts

- `report.json` is an array of views. Each view has `analysis.metrics`, `analysis.perf` and `analysis.findings[]`. CLI `--json` and MCP summaries expose `views[].findings[]`. Each finding includes `evidence.measurement`, `evidence.limitations` and `reviewStatus` (initially `unreviewed`). `spacingMetrics`, `opticalMetrics` and a sourced `review` are optional.
- Report and summary `deltaPx` can be `null` for unknown icon contact or a missing focus clearance with a zero placeholder. For focus, `spacingMetrics.measuredPx` of 0 gives −3 against the recommended 3 px. Contrast deltas are ratio differences. See [finding evidence and review](./docs/FINDING_EVIDENCE.md).
- Keep `report.html` beside `screenshots/`. Match a view’s `screenshotPath` to its overview and `crops[].findingIds` to findings with `cropScreenshotPath`. Crops can be shared or omitted (default limit 12 per view). The default `--screenshots on-finding` saves images only for views with findings. `--screenshots never` disables saving, while `--no-pill-optical` disables optical checks. A Web view’s `opticalSkipReason` records isolation failures even when geometry is available.
- **Runtime coverage & safe-area evidence**: CLI (`--json` & text) and MCP return `coverageSummary` (`completeCoverageClaimed: false`) directly; SDK scan results (such as `scanMacOSWindow`) do not include a `coverageSummary` field—call `summarizeReportCoverage(result.results)` (or `summarizeViewCoverage(view)`). Coverage separates `measured`, `not-run` (`no-screenshot`, `optical-disabled`, `occlusion-limit-exceeded`), and `unknown` (never fabricating `0` for missing/legacy data) and does not claim complete touch-target measurement. Native safe-area provenance follows `explicit-config` > `window-insets` > `accessibility-tree` (edge-flush system bars only; never guesses IME/keyboards, app bars, notches, Dynamic Island, or iOS home indicator) > `heuristic-default` (`confirmed: false`). The aggregate is `inferred-default` only when all present edges are estimated, and `mixed` when configured, measured or estimated categories are combined. `macos` reports `not-applicable`. See [interface coverage contract](./docs/INTERFACE_COVERAGE.md) and [native bounds evidence](./docs/NATIVE_BOUNDS.md).

## Development & Verification

```bash
# Clean build + full typecheck (src + evaluation + test) + surface/product/pack checks + unit & Chromium suite
rm -rf dist && pnpm typecheck && pnpm build && node scripts/sdk-surface.mjs && node scripts/check-product.mjs && node scripts/smoke-pack.mjs && pnpm test
pnpm test:perf

# Verify 1,216-site online corpus JSON <-> Markdown sync (or regenerate stats & doc)
pnpm corpus:check
pnpm corpus:sync

# Reproduce the four-platform synthetic geometry baseline
pnpm exec tsx evaluation/cli.ts --preset four-platform-scaled

# Run a bounded live-site smoke benchmark against Tier 0 golden sites
node scripts/run-corpus-benchmark.mjs --tier tier0-golden --limit 5
```

`pnpm test` includes `test/architecture-ssot.test.ts` for recursive `src/core/` import checks, 46-rule `RULE_CATALOG` parity, English labels and descriptions under `--lang en`, and byte-for-byte sync between `docs/corpus/sites.json` and `docs/ONLINE_SITE_CORPUS.md`.

Check the **exit code** of each command. The full suite requires 8 unique performance samples, and `pnpm test:perf` requires all 40 across five rounds. Local budgets are <80 ms for core grid and dense-overlap scenarios, <50 ms for the Chromium virtual list and 5,000-atom form-indexing checks, and <40 ms for 5,000-card comparison. Missing, duplicate or failed samples produce a nonzero exit even if Vitest JSON says `success: true`. See [performance budgets and verification](./docs/PERFORMANCE.md).

## License

[MIT](./LICENSE) © 2026 ShellMonster
