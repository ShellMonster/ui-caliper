# UI Caliper (`ui-caliper` / `caliper`)

[![CI](https://github.com/ShellMonster/ui-caliper/actions/workflows/ci.yml/badge.svg)](https://github.com/ShellMonster/ui-caliper/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/ui-caliper)](https://www.npmjs.com/package/ui-caliper)
[![Release](https://img.shields.io/github/v/release/ShellMonster/ui-caliper)](https://github.com/ShellMonster/ui-caliper/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**English** | [简体中文](./README.zh-CN.md) | [Historical benchmarks (200+12 cases and 11 live pages)](./docs/BENCHMARK_REPORT.md)

A cross-platform **invisible pixel-rail geometry, pixel-ink optical centering, spacing, and multi-layer layout analyzer** for **Web (React / Vue / native HTML / Electron / Wails), native iOS, and native Android** (CLI · stdio MCP Server · TypeScript SDK).

Instead of relying on brittle full-page pixel diffs, UI Caliper measures **runtime logical coordinates (`px` / `pt` / `dp`) combined with high-DPI local pixel ink** to automatically catch subtle visual defects that look "off" to the human eye yet are tedious to audit manually: 2–10 px near-miss alignment drifts, uneven sibling gaps, asymmetric card padding, vertically or horizontally off-center text inside pills/buttons/inputs, icon-to-text misalignment, element collisions & clipping, misaligned dropdown/popover layers, and mobile safe-area or touch-target violations — and generates an interactive HTML report featuring a **side-by-side high-DPI redline close-up wall**.

---

## Quick Start

### Installation & Environment Check

```bash
# Option A: Install globally from npm (recommended)
npm i -g ui-caliper

# Option B: Install a specific version from GitHub Releases
npm i -g https://github.com/ShellMonster/ui-caliper/releases/download/v0.5.0/ui-caliper-0.5.0.tgz

# Option C: Clone, build, and link the global `caliper` command from source
pnpm install && pnpm build && npm link

# Before the first Web scan with UI Caliper v0.5.0, install the matching Chromium build
npx playwright@1.64.0 install chromium

# Verify Node / Playwright Chromium / adb / xcrun simctl / idb / WDA toolchain
caliper doctor
```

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

### 3. CI Gate & Config Initialization

```bash
# Generate a default caliper.config.json in the current project
caliper init

# Machine-readable JSON output; exits with code 1 if any layout finding or scan error occurs
caliper scan http://127.0.0.1:4173/ --json --fail-on-finding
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
- `layout_probe_scan`: Scans one or more Web URLs (`urls` required, `viewports`, `exploreLayers`, `maxLayersPerPage`, `checkPillOptical`, `gridStep`, `outDir`).
- `layout_probe_mobile_scan`: Set `platform` to `ios` or `android`. For offline scans, supply `treePath` and optionally a matching `screenshotPath`. Options include `density`, `minTouchTarget`, `safeAreaTop`, `safeAreaBottom`, `gridStep` and `checkPillOptical`.
- `layout_probe_doctor`: Checks Node, Playwright Chromium, and `adb` / `simctl` / `idb` / `WDA` mobile toolchain readiness.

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

Today `pnpm test` runs [offline Web regressions](./docs/REAL_SITE_REGRESSION.md) reconstructed from 7 confirmed hits, 4 past false positives and one missed extraction group, plus a synthetic missed detection. These selected cases cannot establish overall accuracy or recall. [Native regressions](./docs/NATIVE_VALIDATION.md) use minimal trees rebuilt from emulator and simulator observations. They cover geometry only, without validating physical devices or live driver capture.

---

## Architecture Overview

Dependencies flow in one direction. Platforms share the analysis in `src/core/`, which has no parent imports and uses `node:zlib` for PNGs. The Node entry point `analyzeCaptureSnapshot` in `src/runtime/node-pipeline.ts` orchestrates snapshot analysis and writes redlines and crops.

```text
                      ┌─────────────────────────────────────────┐
                      │         interfaces/ (Entry Layer)       │
                      │  cli.ts (caliper CLI) |  mcp.ts (MCP)   │
                      └────────────────────┬────────────────────┘
                                           │
                 ┌─────────────────────────┴─────────────────────────┐
                 ▼                                                   ▼
┌─────────────────────────────────────────┐       ┌─────────────────────────────────┐
│        adapters/ (Platform Capture)     │       │        report/ (Reporting)      │
│  web/     : Playwright DOM + Canvas     │──────▶│ html-report.ts                  │
│             + Watermark Shield (Shadow) │ emits │ (writes report.json/report.html)│
│  android/ : UIAutomator XML + ADB (dp)  │report └─────────────────────────────────┘
│  ios/     : WDA / idb + simctl (pt)     │
│  mobile.ts: Android/iOS orchestrator    │
└────────────────────┬────────────────────┘
                     │ Normalized CaptureSnapshot (atoms + rawScreenshotPng + layer)
                     │ runtime/node-pipeline.ts (Node snapshot analysis and image output)
                     ▼
┌───────────────────────────────────────────────────────────────────────────────────┐
│               core/ (100% Platform-Agnostic Kernel · Zero ../ Imports)            │
│  spatial-index.ts  Zero-dep STR static R-Tree, 4-way nearest, OBB+SAT & SDF       │
│  rails.ts          Sparse global pixel rails (O(N log N) bounded clustering)      │
│  spacing-rules.ts  Spacing / padding / R-Tree+OBB collisions / mobile safe-area   │
│  dom-rules.ts      DOM wrap, horizontal overflow, split tables, media & occlusion │
│  layer-rules.ts    Cross-layer popover anchor alignment, gap & viewport overflow  │
│  pill-optical.ts   SDF + ink-centroid optical centering, WCAG contrast & surface  │
│  crops.ts          Union-bbox close-up crop planner (padding, clamping, merging)  │
│  png-codec.ts      Zero-dependency PNG codec (node:zlib + CRC32 + OOM/zip-bomb)   │
│  offscreen-redline Pure-TS Node offline redline compositor & cropper (1x/2x/3x)   │
│  i18n.ts / pipeline.ts  Bilingual (zh/en) formatter & unified analysis pipeline   │
└───────────────────────────────────────────────────────────────────────────────────┘
```

---

## Rule Catalog (42 Rules)

### 1. Sparse Pixel Rails & Dimension Alignment (6 Rules · `src/core/rails.ts`)

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `x-rail-left-drift` | Web / iOS / Android | Same-region or cross-card left edge drifts off a global X rail (2–10 px/pt/dp near-miss) |
| `x-rail-right-drift` | Web / iOS / Android | Same-region or cross-card right edge drifts off a global X rail |
| `y-rail-row-misalign` | Web / iOS / Android | Controls in the same visual row fail to share a bottom edge or vertical centerline |
| `y-rail-card-top-drift` | Web / iOS / Android | Side-by-side cards have slightly misaligned top edges |
| `y-rail-card-bottom-drift` | Web / iOS / Android | Side-by-side cards have nearly-aligned but drifted bottom edges |
| `row-height-inconsistent` | Web / iOS / Android | Controls on the same visual row have inconsistent heights (e.g., 32px input next to 28px button) |

### 2. Spacing, Block Breathing, Padding, Collisions, Grid & Mobile Guidelines (18 Rules · `src/core/spacing-rules.ts`)

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `sibling-gap-inconsistent` | Web / iOS / Android | Uneven adjacent gaps among sibling elements in a row or column (retains `0`-gap samples) |
| `block-gap-collapsed` | Web / iOS / Android | Adjacent standalone blocks (top bar↔card, card↔card, card↔table) stuck together with `0–4px` collapsed gap (exempts flush-joined lists & full-bleed squared bars) |
| `heading-proximity-violation` | Web / iOS / Android | Gestalt proximity inversion (heading closer to unrelated upper block than its own content below) or cramped `< 2px` above a block |
| `card-padding-asymmetry` | Web / iOS / Android | Asymmetric left vs. right inner padding within a single card or section |
| `card-padding-vertical-asymmetry` | Web / iOS / Android | Asymmetric top vs. bottom card inner padding or cramped edge (`< 4px` vs `>= 10px` opposite) |
| `card-padding-inconsistent` | Web / iOS / Android | Inconsistent left/top/right/bottom inner padding across peer cards at the same nesting depth (isolates nested cards) |
| `viewport-margin-asymmetry` | Web / iOS / Android | Asymmetric left vs. right viewport margins around the main content area |
| `viewport-edge-flush` | Web / iOS / Android | Non-full-bleed top-level card/table/control sitting flush (`<= 1.5px`) against left or right viewport edge |
| `element-overlap` | Web / iOS / Android | Non-ancestor elements or blocks (`control`/`heading`/`card`/`table`) overlapping/colliding (STR R-Tree broad phase + OBB/SAT narrow phase for rotated elements + Web-only `elementsFromPoint` sticky/fixed occlusion probe) |
| `element-crowded` | Web / iOS / Android | Controls, pills, or headings in a row packed uncomfortably close (`< 2px/pt/dp`) |
| `content-clipped-or-overflow` | Web / iOS / Android | Child extends beyond parent bounds (geometry) or glyph ink clips against container edge (pixel) |
| `grid-column-width-drift` | Web / iOS / Android | Side-by-side equal-width cards drifting `3–24px` in width (e.g. missing `min-w-0`) |
| `container-center-drift` | Web / iOS / Android | Sole centered heading or control inside a card drifting `3–20px` off its parent horizontal center |
| `form-label-control-misalign` | Web / iOS / Android | Form `<label>` vertically misaligned with its paired input field or inconsistent horizontal gap across stacked rows |
| `responsive-stretch-overflow` | Web | Single-line input field unconstrained on ultra-wide screens (`>= 1600px` viewport, input `>= 1200px` & `>= 72%` width) |
| `safe-area-violation` | iOS / Android | Interactive control intrudes into notch / Dynamic Island / Home Indicator / system bars (exempts navigation bar subtrees) |
| `touch-target-too-small` | iOS / Android | Raw touch target smaller than iOS `44×44pt` or Android `48×48dp` guidelines (configurable) |
| `spacing-off-grid` | Web / iOS / Android | **Off by default**; enabled via `--grid-step <n>` to verify spacing and card padding align to the grid step |

### 3. Pixel-Ink Optical Centering, Real-Pixel Contrast & Surface Visibility (10 Rules · `src/core/pill-optical.ts`)

Rounded-box SDF clipping and ink centroids help separate visible text from control padding. With optical checks enabled (the default), `scanUrls` requests grayscale text antialiasing via Chromium’s `--disable-lcd-text`, affecting report images too. `analyzeOpenPage`, external screenshots and native captures retain their original rendering. LCD antialiasing can cause false or missed [icon contact detections](./docs/OPTICAL_CONTACT.md).

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `pill-text-vertical-asymmetry` | Web / iOS / Android | Uneven optical top vs. bottom text padding inside a pill or button (visually shifted up/down) |
| `pill-group-text-padding-drift` | Web / iOS / Android | Inconsistent vertical optical text padding across multiple pills on the same row |
| `pill-text-horizontal-asymmetry` | Web / iOS / Android | Asymmetric left vs. right optical padding of content (icon + label) inside a pill or button |
| `icon-text-misalign` | Web / iOS / Android | Icon and text optical centerlines are not vertically aligned inside a button or pill |
| `icon-text-gap-drift` | Web / iOS / Android | Inconsistent icon-to-text spacing across sibling icon+label controls in the same region |
| `icon-text-contact` | Web / SDK with `iconTextHint` | Checks button icon and text ink on the same scanline. `opticalMetrics.iconTextRowGap` of 0 means observed contact, a negative value estimates overlap, and a positive gap raises no warning. Missing evidence leaves contact unknown. |
| `field-text-optical-drift` | Web / iOS / Android | Vertically off-center text inside text inputs / search fields (including border-only white-bg inputs) |
| `field-group-text-inset-drift` | Web / iOS / Android | Left-aligned stacked input fields with mismatched internal left text insets |
| `low-contrast-text` | Web / iOS / Android | Compares sampled text and background colors against WCAG AA thresholds (4.5:1 normal, 3:1 large), independently of icon spacing |
| `surface-boundary-invisible` | Web / iOS / Android | Card surface and border melt into surrounding background across `>= 3/4` edges (negligible luminance delta) |

### 4. Web DOM Layout Integrity & Media Rules (5 Rules · `src/core/dom-rules.ts`)

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `control-unexpected-wrap` | Web | Short single-line button/pill text unexpectedly wraps onto 2+ lines (via read-only `Range.getClientRects()`) |
| `horizontal-page-overflow` | Web | Page `scrollWidth` exceeds viewport width, causing unintended horizontal scrollbars |
| `table-header-cell-misalign` | Web | Table `<th>` column left/right boundaries diverge `>= 2px` from the first visible `<td>` row |
| `image-aspect-distortion` | Web | Broken `<img>` (`naturalWidth === 0`) or aspect ratio distortion `>= 1.18×` without `object-fit: cover/contain` |
| `focus-ring-clipped` | Web | Static clipping risk near a clipping ancestor. Use the keyboard to focus the control and verify the visible ring. |

### 5. Multi-Layer Popover & Overlay Rules (3 Rules · `src/core/layer-rules.ts`)

Web exploration verifies the original control state and reloads the baseline if needed. It never clicks blank areas by coordinates. If a backdrop or style policy prevents reliable isolation, geometry is retained and `opticalSkipReason` explains why optical checks were skipped.

For sibling backdrops, Chromium checks stacking order at the center of each optical candidate. A background behind the controls allows measurement. If a mask covers a control, hit testing is inconclusive, or the bounded scan exceeds its limits (32 masks or 64 controls per frame), the frame keeps geometry and reports `backdrop`.

Layer exploration separates elements by layer and checks overlay geometry. Native layers may share one composite screenshot, so pixels under an overlay can belong to that overlay.

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `popover-anchor-misalign` | Web / iOS / Android | Dropdown/menu/popover edge misses its trigger's left, right, or center reference line by 2–16 px/pt/dp |
| `popover-anchor-gap` | Web / iOS / Android | Dropdown/menu/popover overlaps its trigger, sits flush with zero gap, or floats excessively far away |
| `popover-viewport-overflow` | Web / iOS / Android | Expanded popover, dialog, drawer, or sheet overflows any of the four viewport edges |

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

## Development & Verification

```bash
# Core zero reverse-dependency check + clean build + typecheck + full unit & Chromium integration test suite
! grep -rnE "from ['\"]\.\./" src/core/ && rm -rf dist && pnpm typecheck && pnpm build && pnpm test
pnpm test:perf
```

Check the **exit code** of each command. The full suite requires 5 unique performance samples, and `pnpm test:perf` requires all 25 across five rounds. Missing, duplicate or failed samples produce a nonzero exit even if Vitest JSON says `success: true`. See [performance budgets and verification](./docs/PERFORMANCE.md).

## License

[MIT](./LICENSE) © 2026 ShellMonster
