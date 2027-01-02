# UI Caliper

**English** | [简体中文](./README.zh-CN.md)

[![CI](https://github.com/ShellMonster/ui-caliper/actions/workflows/ci.yml/badge.svg)](https://github.com/ShellMonster/ui-caliper/actions/workflows/ci.yml) [![npm version](https://img.shields.io/npm/v/ui-caliper)](https://www.npmjs.com/package/ui-caliper) [![Release](https://img.shields.io/github/v/release/ShellMonster/ui-caliper)](https://github.com/ShellMonster/ui-caliper/releases) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE) [![MCP Server](https://glama.ai/mcp/servers/badge/ShellMonster/ui-caliper)](https://glama.ai/mcp/servers/ShellMonster/ui-caliper)

**A deterministic UI layout & optical caliper for frontend engineers and AI coding agents — zero LLM hallucination, zero brittle full-page pixel diffs.** Measures runtime coordinates (`px` / `pt` / `dp`) and local pixel ink across **Web, iOS, Android, and macOS 14+** to catch subtle misalignments, uneven spacing, overlaps, off-center pill/button text, and low contrast with automatic redlines (`ui-caliper` / `caliper` · CLI · stdio MCP Server · TypeScript SDK).

![UI Caliper interactive HTML report showing side-by-side redline close-ups](docs/assets/en/demo-report-wall.png)

> **What the redlines show:** **Blue box** = reference anchor / visual pill boundary / popover trigger · **Red / amber box** = off-rail element / actual text ink box / misaligned overlay · **Dashed rails & rulers** = exact pixel-level delta callouts and close-up evidence crops.

<details>
<summary><strong>More redline close-ups: Web drifts, optical centering, dropdown layers &amp; native iOS / Android</strong></summary>

#### Web Detection Close-Ups (Captured Directly by UI Caliper)

| Cross-Card X-Rail Drift (`x-rail-right-drift` / `x-rail-left-drift`) | Same-Row Baseline Drift & Height Mismatch (`y-rail-row-misalign` / `row-height-inconsistent`) |
| :---: | :---: |
| ![Cross-card right-edge drift](docs/assets/en/demo-cross-card-drift.png) | ![Same-row bottom misalignment and height inconsistency](docs/assets/en/demo-row-misalign.png) |
| **Pill Text Vertical Optical Asymmetry (`pill-text-vertical-asymmetry`)** | **Uneven Sibling Spacing (`sibling-gap-inconsistent`)** |
| ![Pill text optical vertical ink padding detection](docs/assets/en/demo-pill-optical.png) | ![Uneven sibling spacing in a row](docs/assets/en/demo-sibling-gap.png) |
| **Multi-Layer Dropdown Auto-Exploration (`popover-anchor-misalign` + option spacing)** | **Redline Legend** |
| ![Dropdown popover misalignment and internal option spacing](docs/assets/en/demo-dropdown-layer.png) | <ul><li><strong>Blue Box</strong>: Reference anchor / visual pill boundary / popover trigger</li><li><strong>Red / Amber Box</strong>: Off-rail element / actual ink bounding box / misaligned overlay</li><li><strong>Dashed Rails &amp; Rulers</strong>: Invisible pixel rails, top/bottom optical padding, and gap delta callouts</li></ul> |

#### Native iOS & Android Redlines

Recreated offline from [anonymized native layouts](./docs/NATIVE_VALIDATION.md) with deliberately altered touch targets; UI Caliper generated these redlines from synthetic screens and matching view trees.

| iOS · Settings rows overlap by 6 pt (`element-overlap`) | Android · Bottom navigation has an 8 dp gap (`sibling-gap-inconsistent`) |
| :---: | :---: |
| ![The red band marks a 6 pt overlap between Notifications and Sounds & Haptics](docs/assets/en/demo-ios-overlap.png) | ![Timer and Stopwatch touch targets are 8 dp apart while the other targets touch](docs/assets/en/demo-android-gap.png) |

</details>

---

## 30-Second Quick Start

### 1. Run from CLI

```bash
# Try right away (installs matching Chromium on first Web scan if needed)
npx playwright@1.64.0 install chromium
npx ui-caliper scan http://127.0.0.1:5173/ --viewports 13inch,iphone-15 --explore-layers --open

# Or install globally (`caliper`) and check local toolchain readiness
npm i -g ui-caliper
caliper doctor
```

Common one-liners:

```bash
# Start a local dev server -> wait until ready -> scan routes -> tear down process tree
caliper dev "pnpm preview --host 127.0.0.1 --port 4173" \
  --port 4173 --routes "#/dashboard,#/settings" --viewports 13inch,27inch-1080p --explore-layers --open

# CI gate: create caliper.config.json, then fail the build on any T0 defect or scan error
caliper init
caliper scan http://127.0.0.1:4173/ --json --fail-on-finding
```

Built-in viewport presets: `13inch` (1280×800), `14inch` (1440×900), `27inch-1080p` (1920×1080), `27inch-2k` (2560×1440), `iphone-15` (393×852), `pixel-8` (412×915), or any custom `WxH` (e.g., `1024x768`).

> **Alternate install & lazy CLI**: Install a release tarball via `npm i -g https://github.com/ShellMonster/ui-caliper/releases/download/v0.10.2/ui-caliper-0.10.2.tgz`, or link from source via `pnpm install && pnpm build && npm link`. `caliper` lazily loads subcommands (`--version`/`--help` never import Playwright), and `caliper mobile` / `caliper macos` enforce strict per-platform flag allowlists.

### 2. Connect AI Coding Agents via MCP

Zero-extra-dependency stdio JSON-RPC MCP Server (`caliper mcp`) for **Claude Code, Cursor, Codex, T3 Code**, and other MCP clients — let agents self-check UI geometry and pixel contrast right after editing code:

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

| MCP Tool | Purpose |
| :--- | :--- |
| `layout_probe_scan` | Scan Web URLs with safe options (`viewports`, `coverageMode`, `folds`, `fullPage`, `colorScheme`, `extendedChecks`, `opticalV2`, `focusProbe`, `responsiveSweep`, `themeSwitchProbe`, `rootCause`, `exploreLayers`, `guidelines`, `layoutSpec` v2, `advisories`, `surface`, `outDir`, `lang`). Rejects privileged flags (`cdpUrl`, `storageState`, `consentMode: 'dismiss'`, scripts, executable paths). |
| `layout_probe_diff` | Compare `beforeReportJsonPath` against a fresh Web `scan` (`mode`: `"regression"` default or `"cross-state"` for paired anchor stability & theme-switch diffs; `maxChanges` 1–10000 default 200, `changeOffset`, `statusFilter`). Reads baselines via `O_NONBLOCK \| O_NOFOLLOW` within the authorized root, prevents baseline overwrite, and enforces full v2 provenance comparability. |
| `layout_probe_mobile_scan` | Scan native `ios` or `android` targets (live or offline `treePath` + optional `screenshotPath`, `density`, `minTouchTarget`, `safeAreaTop`/`Bottom`, `guidelines`, `layoutSpec`, `advisories: "craft"`). |
| `layout_probe_macos_scan` | Scan macOS Protocol `1.0.0` offline captures (`captureJsonPath`, optional explicit `screenshotPath`) or one explicit live window (`pid` / `bundleId` / `windowId`, `includeScreenshot: false` by default, `guidelines`, `layoutSpec`, `advisories: "craft"`). |
| `layout_probe_doctor` | Check Node, Playwright Chromium, `adb` / `simctl` / `idb` / `WDA`, and macOS capture helper / read-only permission status. |

<details>
<summary><strong>MCP compact responses, pagination &amp; inline LayoutSpec example</strong></summary>

All three scan tools accept `guidelines` and an inline `layoutSpec` (`version: 2`) object, enforce strict parameter allowlists, return per-view and top-level `coverageSummary` (`px` / `pt` / `dp` / `pt`), and set `isError: true` if all views fail or `reportWriteErrors` occurs (check `partial` for individual failures):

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

- Parse `result.content[0].text` as JSON. `views[].findings[]` includes compact evidence (`axis`, `deltaKind`, `subjectRect`, selectors, `testId` / `anchorTestId`).
- `maxFindings` limits T0 findings **across all views** (integer 1–10000; all retained findings if omitted). `findingOffset` defaults to 0. Check `totalFindings`, `truncated`, and `nextFindingOffset`.
- Each page request scans again (any positive offset sets `truncated`, even on the last page). Pass `outDir` to persist the full report from one scan. See [interface coverage contract](./docs/INTERFACE_COVERAGE.md).

</details>

---

## What It Catches

### 50 Deterministic L0 Rules (46 Core + 4 `--extended-checks`)

| Category | Count | Platforms | Example Defects Caught |
| :--- | :---: | :---: | :--- |
| **Sparse Pixel Rails & Row Alignment** | 6 | Web / iOS / Android / macOS | 2–10 px cross-card X-rail edge drifts (LTR & RTL), same-row baseline/center misalignment, inconsistent row heights (`x-rail-left-drift`, `y-rail-row-misalign`, `row-height-inconsistent`) |
| **Spacing, Padding, Collisions & Mobile** | 18 | Web / iOS / Android / macOS* | Uneven sibling gaps, collapsed block gaps, asymmetric/inconsistent card padding, R-Tree + OBB/SAT overlaps, crowding, clipping/overflow, form label-control/chip misalignment, optional `--grid-step`, plus iOS/Android safe-area & touch-target checks |
| **Typography & Column Control Heights** | 4 | Web / iOS / Android / macOS | Structured peer font-size drift (`peer-font-size-drift`), same-container heading inversion (`heading-size-inversion`), cramped line/control boxes (`text-line-box-cramped`), and stacked column control visual height drift (`column-control-height-inconsistent`) |
| **Pixel-Ink Optical & Real Contrast** | 10 | Web / iOS / Android / macOS | Off-center text inside pills/buttons/inputs via rounded-box SDF & ink centroid, icon-text misalignment/contact, real-pixel WCAG 2.2 `low-contrast-text` (4.5:1 / 3:1), invisible card boundaries |
| **Web DOM Integrity & Media** | 5 | Web | Unexpected button/pill wrap, horizontal page overflow, split `<th>`/`<td>` table misalignment, broken/distorted images (`>= 1.18×`), static focus-ring clipping risk |
| **Multi-Layer Popovers & Overlays** | 3 | Web / iOS / Android / macOS | Dropdown/popover trigger misalignment, zero-gap/overlapping/floating anchor gap, overlay viewport overflow (`popover-anchor-misalign`, `popover-anchor-gap`, `popover-viewport-overflow`) |
| **Extended Live Audits (`--extended-checks`)** | 4 | Web | `sibling-text-occluded`, `empty-chart-canvas`, `token-mid-break` (incl. unit quantities like `1234.0 MB`), `sticky-column-mid-clip`, plus extended borderless action-link contrast (`low-contrast-text`) and drawer double-V glued buttons (`element-crowded`) |

*\* `responsive-stretch-overflow` applies to Web/macOS; `safe-area-violation` and `touch-target-too-small` apply to iOS/Android only.*

<details>
<summary><strong>Full 50-rule catalog, scoring discounts, typography, optical &amp; layer details</strong></summary>

Desktop `macos` (`pt`) shares the platform-agnostic rail, spacing, optical (when an explicit screenshot is provided), and layer rules while disabling Web-only DOM rules and mobile-only `safe-area-violation` / `touch-target-too-small`.

**Comparing scores.** For findings other than text contrast, `gridScore` halves the penalty on each repeat (full, ½, ¼, …) with the same rule, severity, region, overlay, subject kind and group (`controlGroupId`, falling back to `directParentId`). Ungrouped findings retain full weight. Text contrast uses separate severity and ratio buckets with a total penalty capped at 18. Compare scores from the same analyzer version and configuration. Discounts leave individual findings intact.

#### 1. Sparse Pixel Rails & Dimension Alignment (6 Rules · `src/core/rails/`)

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `x-rail-left-drift` | Web / iOS / Android / macOS | Same-region or cross-card left edge drifts off a global X rail (default 2–10 px/pt/dp within a region, 2–8 across regions; mirrors onto right edge for RTL containers) |
| `x-rail-right-drift` | Web / iOS / Android / macOS | Same-region or cross-card right edge drifts off a global X rail (supports RTL right-anchored alignment) |
| `y-rail-row-misalign` | Web / iOS / Android / macOS | Controls in the same visual row fail to share a bottom edge or vertical centerline |
| `y-rail-card-top-drift` | Web / iOS / Android / macOS | Side-by-side cards have slightly misaligned top edges |
| `y-rail-card-bottom-drift` | Web / iOS / Android / macOS | Side-by-side cards have nearly-aligned but drifted bottom edges |
| `row-height-inconsistent` | Web / iOS / Android / macOS | Compares same-row heights, including inputs beside buttons. Segmented tracks and pills each compare only with their own kind. Buttons in different known groups are excluded when either has a wrap axis. |

#### 2. Spacing, Block Breathing, Padding, Collisions, Grid & Mobile Guidelines (18 Rules · `src/core/rules/spacing/`)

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
| `form-label-control-misalign` | Web / iOS / Android / macOS | Form `<label>` vertically misaligned with its paired input field or centered chip (LTR & RTL) or inconsistent horizontal gap across stacked rows |
| `responsive-stretch-overflow` | Web / macOS | Field width ≥1200 and ≥72% of viewport width, height ≤56, viewport width ≥1600 (Web px or macOS pt). |
| `safe-area-violation` | iOS / Android | Control crosses a safe edge by more than one logical unit, excluding navigation subtrees. Check each edge’s source and confirmation before acting on an estimate. |
| `touch-target-too-small` | iOS / Android | Effective bounds (`hitRect`, else layout `rect`) fall short on either axis by more than 0.5 units. Defaults use the iOS recommendation `44×44pt` (Apple HIG minimum `28×28pt`) and Android recommendation `48×48dp`. Override with `--min-touch-target` (16–96). |
| `spacing-off-grid` | Web / iOS / Android / macOS | **Off by default.** `--grid-step <n>` checks card padding and adjacent gaps, even for two items. Valid gaps between wrapped lines in the same group remain eligible unless separated by a visible divider. |

For touch findings, only measured hit bounds populate `spacingMetrics.measuredPx`. A `hitRect` with `boundsEvidence.hit` set to `heuristic-default` is estimated (`isInferred: true`). With only layout bounds, the actual touch area is unknown. Redlines and crops use the same effective bounds. Mixed window and accessibility-tree insets use `snapshot.safeArea.edgeSources` (`coverage.safeArea` reports per-edge `source` and `confirmed`).

#### 3. Pixel-Ink Optical Centering, Real-Pixel Contrast & Surface Visibility (10 Rules · `src/core/optical/`)

With optical checks enabled (default), `scanUrls` requests grayscale text antialiasing via Chromium’s `--disable-lcd-text` (affecting report images too). `analyzeOpenPage`, external screenshots, and native captures retain original rendering; LCD antialiasing can cause false or missed [icon contact detections](./docs/OPTICAL_CONTACT.md).

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `pill-text-vertical-asymmetry` | Web / iOS / Android / macOS | Checks vertical text balance. For pills of 2–5 ASCII letters, digits or periods containing a digit, with at least 3 units of space above and below, the minimum centroid shift is the larger of the normal threshold and 1.5 units. |
| `pill-group-text-padding-drift` | Web / iOS / Android / macOS | Compares vertical text padding within one region and overlay for matching subtype, control tag and group. Width ratio must be ≤3, height difference ≤4 units and vertical overlap ≥50% of the shorter height. |
| `pill-text-horizontal-asymmetry` | Web / iOS / Android / macOS | Asymmetric left vs. right optical padding of content (icon + label) inside a pill or button |
| `icon-text-misalign` | Web / iOS / Android / macOS | Icon and text optical centerlines are not vertically aligned inside a button or pill |
| `icon-text-gap-drift` | Web / iOS / Android / macOS | Inconsistent icon-to-text spacing across sibling icon+label controls in the same region |
| `icon-text-contact` | Web / iOS / Android / macOS | Requires `iconTextHint`. Checks button icon and text ink on the same scanline (`iconTextRowGap` = 0 means observed contact, negative estimates overlap, positive raises no warning; missing evidence leaves contact unknown). |
| `field-text-optical-drift` | Web / iOS / Android / macOS | Vertically off-center text inside text inputs / search fields (including border-only white-bg inputs) |
| `field-group-text-inset-drift` | Web / iOS / Android / macOS | Left-aligned stacked input fields with mismatched internal left text insets |
| `low-contrast-text` | Web / iOS / Android / macOS | For eligible text samples with contrast >1.05:1, checks 4.5:1 for normal text or 3:1 for large text (Web WCAG 2.2 SC 1.4.3: ≥24 CSS px regular or 14 × 96/72 ≈ 18.67 CSS px bold ≥700; native: 18 pt/sp regular or 14 pt/sp bold). Uses unrounded ratios (truncates to 2 decimals if rounding would mask a failure). Each occupied horizontal bin contributes one peak ink color; `< 2/3` agreement records no contrast pass, and if all peaks fail, reports the highest measured ratio. |
| `surface-boundary-invisible` | Web / iOS / Android / macOS | Card surface and border melt into surrounding background across `>= 3/4` edges (negligible luminance delta) |

#### 4. Web DOM Layout Integrity & Media Rules (5 Core + 4 Extended · `src/core/rules/dom/`)

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `control-unexpected-wrap` | Web | Short single-line button/pill text unexpectedly wraps onto 2+ lines (via read-only `Range.getClientRects()`) |
| `horizontal-page-overflow` | Web | Page `scrollWidth` exceeds viewport width, causing unintended horizontal scrollbars |
| `table-header-cell-misalign` | Web | Table `<th>` column left/right boundaries diverge `>= 2px` from the first visible `<td>` row |
| `image-aspect-distortion` | Web | Broken `<img>` (`naturalWidth === 0`) or aspect ratio distortion `>= 1.18×` (skips SVG and `object-fit` `cover`/`contain`/`scale-down`/`none`) |
| `focus-ring-clipped` | Web | Static clipping risk near a clipping ancestor. Use the keyboard to focus the control and verify the visible ring. |
| `sibling-text-occluded` *(extended)* | Web | Enabled via `--extended-checks`: sibling text occluded by neighboring elements |
| `empty-chart-canvas` *(extended)* | Web | Enabled via `--extended-checks`: visibly empty chart `<canvas>` containers |
| `token-mid-break` *(extended)* | Web | Enabled via `--extended-checks`: mid-token line breaks inside compact chips/tokens and structured unit quantities (e.g. `1234.0 MB`) |
| `sticky-column-mid-clip` *(extended)* | Web | Enabled via `--extended-checks`: sticky table columns clipping content mid-glyph |

#### 5. Multi-Layer Popover & Overlay Rules (3 Rules · `src/core/layer-rules.ts`)

Web exploration verifies original control state, reloads baseline if needed, and never clicks blank areas by coordinates. For sibling backdrops, Chromium checks stacking order at each optical candidate center (bounded to 32 masks / 64 controls per frame; inconclusive/occluded frames keep geometry and report `opticalSkipReason: 'backdrop'`). When native layer occlusion masks exceed `MAX_OPTICAL_OCCLUSIONS` (256), optical checks conservatively degrade to `not-run` (`disabledReason: 'occlusion-limit-exceeded'`).

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `popover-anchor-misalign` | Web / iOS / Android / macOS | Dropdown/menu/popover edge misses its trigger's left, right, or center reference line by 2–16 px/pt/dp |
| `popover-anchor-gap` | Web / iOS / Android / macOS | Dropdown/menu/popover overlaps its trigger, sits flush with zero gap, or floats excessively far away |
| `popover-viewport-overflow` | Web / iOS / Android / macOS | Expanded popover, dialog, drawer, or sheet overflows any of the four viewport edges |

#### 6. Typography Consistency & Column Control Visual Height (4 Rules · `src/core/rules/typography/`)

| Rule ID | Platforms | What It Detects |
| :--- | :---: | :--- |
| `peer-font-size-drift` | Web / iOS / Android / macOS | Structured same-container peer font-size drift (segmented tabs, buttons, nav items, form labels, field values, table headers, card titles, list primaries, and same-level headings isolated by `headingLevel` and surface parity; exempts unique enlarged active tabs and CJK/uppercase-ASCII optical compensation) |
| `heading-size-inversion` | Web / iOS / Android / macOS | Same-container higher-rank heading rendered smaller than an adjacent lower-rank heading (exempts short single-line eyebrows and display kickers above `>= 32` display titles at `>= 2.0×`) |
| `text-line-box-cramped` | Web / iOS / Android / macOS | Multi-line leading squeeze (`< 1.05×` with `>= 0.5` deficit for regular text `< 24`; `< 0.90×` with `>= 1.0` deficit for display titles `>= 24`) or cramped single-line boxed controls (`< 1.15×`), skipping `sr-only` text and tiny `<= 16×16` pagination dots |
| `column-control-height-inconsistent` | Web / iOS / Android / macOS | Vertically aligned structured form/action controls (`button`, `select`, `input`, `segmented`, native controls) drifting in painted visual height within the same form or container |

</details>

### Four-Layer Strict Isolation (L0 / L1 / L2 / L3)

| Tier | Enabled by | Per-View Output |
| :--- | :--- | :--- |
| **T0 / L0 · Defects** | Default (46 core rules) + optional `--extended-checks` (+4 rules, 50 total in `RULE_CATALOG`) | `findings[]` for geometry, typography, layers, and pixel evidence. **Only L0 affects `gridScore`, redlines/crops, and `--fail-on-finding`.** |
| **T1 / L1 · Platform references** | `--guidelines off\|auto\|material3\|ios-hig\|web-wcag\|macos-hig` (default `off`) | `guidelines.items[]` across 12 cataloged checks (5 target/margin + 5 cross-platform readable font size + `inline-control-visual-height-range` + `icon-control-accessible-name`, plus optional v2 focus/APCA references), `level: "info"`, `autoFix: false`, or `state: "skipped"` with `skipReason`. |
| **T2 / L2 · Project contract** | `--layout-spec <path>` (`LayoutSpec` `version: 2`) + `caliper tokens import` | `specViolations[]` for margin/token (incl. DTCG `$type: "typography"`)/convention (`typographyRoles`, `controlHeights`, `siblingSpacing`, `maxTextLines`, `edgeToEdgeSurfaces`, `darkSurfaceSlots`, `equalWidthGroups`, drawer/modal/form) deviations, `specSkips`, and scoped `passedProofs` (T2→T3). |
| **T3 / L3 · Craft & design advisories** | `--advisories off\|craft\|ai-slop\|all` (`craft` enabled on Web, Mobile & macOS) + `--surface auto\|marketing-landing\|app-workspace` | `advisories` channel (non-scoring craft advisories incl. `type-scale-sprawl`, `workspace-heading-body-scale-imbalance`, `control-font-proportion-imbalance`, `vertical-rhythm-gap-outlier`, `mobile-list-row-boxed-control-bloat`, `dark-icon-glare-patch`, plus 10-signal S1–S10 `ai-slop` co-occurrence) and offline cross-view `caliper consistency` (incl. 11-dimension cross-view typography consensus). |

All optional tiers and dynamic observations (`comparisons` channel: `overlay-scroll-lock-shift`, `heading-hierarchy-inversion`, `grid-unexpected-hole`, plus `--focus-probe` and `--responsive-sweep` — never L0 extended rules) are **strictly isolated from L0**: they never pollute `findings`, `findingCount`, `gridScore`, redlines/crops, `--screenshots on-finding`, MCP legacy pagination, or `--fail-on-finding` exit codes, and never silently enable extra T0 checks or alter the browser User-Agent. In the CLI, `advisories` and `surface` may also be configured via `caliper.config.json` (`--guidelines` and `--layout-spec` are passed as CLI flags); in the SDK (`scanUrls`), pass them explicitly via `analyzerOptions`.

<details>
<summary><strong>T1 platform reference rules, T2 LayoutSpec v2 / DTCG tokens &amp; T3 consistency commands</strong></summary>

#### T1 Platform References (`--guidelines`)

`auto` selects the profile by platform (a website in a mobile viewport still uses `web-wcag`). All T1 rules share a limit of 20 items per view (`guidelines.coverage` tracks `eligible`, `evaluated`, `skipped`, and `truncated`). If any rule ran, `state` is `"measured"`; cross-platform profile/unit mismatches skip the whole view (`profile-mismatch` / `unit-mismatch`, omitting `ruleSkips`).

| Platform & Profile | Rule | What to Review |
| :--- | :--- | :--- |
| Android · `material3` | `compact-body-margin` | [Material 3](https://developer.android.com/design/ui/mobile/guides/layout-and-content/content-structure) **16 dp** start/end body margin reference on compact single-column base views `< 600 dp`. |
| Android · `material3` | `android-touch-target-spacing` | [Google Accessibility](https://support.google.com/accessibility/android/answer/7101858) **8 dp** minimum gap between adjacent measured `hitRect` touch targets (skips if `< 2` targets or truncated; excludes estimated bounds and touching/overlapping pairs). |
| Web · `web-wcag` | `web-target-size-minimum` | [W3C WCAG 2.2 SC 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum) **24×24 CSS px** minimum with **24 CSS px diameter** spacing-circle exception (tangency allowed). Up to 2,048 hit-test attempts / 2,560 rays (`candidates-truncated` skips the rule); not a WCAG certification. |
| iOS · `ios-hig` | `ios-layout-margins` | Compare single-column base body margins against measured [UIKit](https://developer.apple.com/documentation/uikit/uiview/layoutmargins) `layoutMarginsGuide` / `readableContentGuide` insets (`analyzerOptions.layoutMargins` takes precedence over snapshot; skips with `missing-layout-margins-guide` if omitted, never guesses 16/20 pt). |
| macOS · `macos-hig` | `macos-pointer-target-size` | [Apple HIG Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility) **20×20 pt** minimum (**28×28 pt** recommended). Labels layout fallback as `measured.bounds: "layout"` and estimated bounds as `"estimated"`. |
| Web · `web-wcag` | `web-minimum-readable-font-size` / `prose-line-height-and-measure` | Flags sub-threshold CJK (`< 12 px`) / Latin (`< 11 px`) copy (exempting footnotes) and out-of-range multi-line prose line-height/measure as non-scoring info. |
| iOS / Android / macOS | `ios-hig-typography-minimum` / `material3-typography-minimum` / `macos-hig-typography-minimum` | Native platform minimum readable font-size references when optional native `typography` telemetry is provided. |
| All 4 Platforms | `inline-control-visual-height-range` / `icon-control-accessible-name` | Reviews compact inline control painted visual height ranges and icon-only interactive controls missing accessible names. |

#### T2 `LayoutSpec` (`version: 2`), W3C DTCG 2025.10 Token Import & T3 Offline Consistency

`LayoutSpec` (`version: 2`) combines up to 256 disjoint-width margin `rules` (`reference`: `viewport` / `contentPane` / `safeContentPane`; `direction`: `ltr`/`rtl`; `pageMargin.unit` matching platform), `designTokens` (spacing/radius/font-size/control-height/brand colors, plus W3C DTCG 2025.10 composite `$type: "typography"` compilation), single-view conventions (`drawerActions`, `modalActions`, `formLabels`, `typographyRoles`, `controlHeights`, `siblingSpacing`, `maxTextLines`, `edgeToEdgeSurfaces`, `darkSurfaceSlots`, `equalWidthGroups`), and scoped T2→T3 proofs (at least one non-empty section required). Passing project rules suppress only matching covered edges in T1 body-margin hints or matching L3 craft advisories.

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

</details>

---

## Common Workflows

### 1. Enhanced Web Coverage, Optical v2 & Dynamic Probes

CLI options follow strict precedence: **`explicit CLI flags > caliper.config.json > defaults`** (`false` and `0` are preserved; boolean flags support `--no-*`). CLI commands auto-load `caliper.config.json` from the current working directory (including `advisories` and `surface`), whereas the programmatic SDK (`scanUrls`) takes explicit options and does **not** auto-read `caliper.config.json` from `process.cwd()`.

Both `standard` and `enhanced` Web scans emit lightweight `provenance.reportSchemaVersion: 2` (default `standard` adds zero extra waits or screenshots). Credentials, userinfo, sensitive query parameters, non-route fragments, and `/devtools/browser/<secret>` paths are redacted: ordinary non-sensitive query parameters (such as `?sort=asc`) are preserved in `provenance`, while display URLs, error summaries, and `redirectedFrom` strip query strings altogether.

```bash
# Multi-fold enhanced scan with optical v2 (APCA / halo / icon centroid), focus probe & CSS root-cause hints
caliper scan http://127.0.0.1:5173/ \
  --coverage-mode enhanced --folds 3 --color-scheme both \
  --extended-checks --optical-v2 --focus-probe --root-cause \
  --out ./reports/enhanced --open
```

<details>
<summary><strong>Full Web CLI flags (readiness, isolation, enhanced coverage, CDP &amp; probes) &amp; extraction notes</strong></summary>

#### Web Readiness & Isolation

| CLI (`scan` / `dev`) | MCP (`layout_probe_scan`) | Behavior without config overrides |
| --- | --- | --- |
| `--ready-selector <css>` | `readySelector` | Wait for the first match to be visible (skips default best-effort `networkidle` wait up to 5 s). |
| `--wait <ms>` | `waitAfterLoadMs` | Extra delay after readiness, 0–60000 ms, default 300. |
| `--wait-for-fonts` | `waitForFonts` | Wait for `document.fonts.ready` up to 1500 ms. |
| `--timeout <ms>` | `timeoutMs` | Total budget per URL and viewport, including layers (1000–120000 ms; default 25000 for `scan`/MCP, 30000 for `dev` plus server startup). |
| `--allow-http-error-status` | `allowHttpErrorStatus` | Measure HTTP error pages intentionally (default requires HTTP 200–399). |
| `--allow-service-workers` | `allowServiceWorkers` | Opt in to Service Workers (e.g., local MSW mock apps); default `false` blocks them. |
| `--concurrency <n>` | `concurrency` | 1–4 concurrent isolated `BrowserContext` pages (default 1), preserving input order per viewport. |
| `--shared-session` | `sharedSession` | Run serially and reuse a page within each browser profile. |
| `--mobile-emulation` | `mobileEmulation` | Enable touch, mobile layout, and mobile UA for `iphone-15` / `pixel-8` only (measurements remain Web `px`). |

Check `partial`, `allFailed`, `failures`, `httpStatus`, `phase`, `timings`, `layerAttempts`, `imageErrors`, and `opticalSkipReason` (`screenshot-failed` / `pixel-limit-exceeded`) before interpreting a zero finding count. Failed report writes surface in `reportWriteErrors` (nonzero CLI exit / MCP `isError: true`).

#### Enhanced Coverage, Sessions, Optical v2 & Dynamic Probes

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
| `--[no-]responsive-sweep` | Single owned page sweep (`1440..320` + same-origin `@media` ±1, up to 12 widths) with cross-breakpoint typography scaling and narrow-viewport degradation diagnostics (mutually exclusive with `folds > 1` or `exploreLayers`). |
| `--[no-]theme-switch-probe` | Same-page live light↔dark theme-switch regression probe (`A -> B -> A'` with restoration check; mutually exclusive with `--cdp-url`; exposed in CLI, SDK, and MCP `layout_probe_scan`). |
| `--[no-]root-cause` | Attaches deterministic CSS root-cause attribution (9 patterns) as optional `rootCause` metadata after finding ID assignment; zero auto-writes. |

#### Web Extraction Highlights

- **Bounded open `ShadowRoot` penetration** (`depth <= 6`, flat-tree `<slot>` ancestry, occlusion-safe hit testing, Shadow-aware layer pixel isolation).
- **Multilingual & RTL (`dir="rtl"`) precision** (right-anchored X-rails, right-placed form labels, Arabic/Persian & all-descender optical centering compensation).
- **Non-`<dialog>` fixed overlay isolation & occlusion culling** (`fixedOverlayGroupId`, backface-hidden culling, `opticalOcclusions`).
- **Extraction confidence & SPA hydration**: Reports `extractionConfidence` (`'normal' | 'low-coverage' | 'unscorable'`), retries cold-start SPA hydration on zero atoms, and runs cleanly under direct `tsx`.

</details>

### 2. Baseline Diff Regression (`layout_probe_diff` & SDK)

Use MCP `layout_probe_diff` for automated baseline-vs-rescan verification, or `diffScanFindings(before.results, after.results, { sameConfiguration: true })` in the SDK on **full scan results**:

- Matches comparable views, rule, axis, subject, and anchor (`testId` or selector; positional selectors also require matching kind and nonempty normalized label). Duplicate matches yield `ambiguous`; missing identity or inadequate coverage yields `unverified`.
- **Provenance guard**: When **both** scans lack v2 `provenance` (e.g., legacy 0.8.1 reports), SDK `diffScanFindings(..., { sameConfiguration: true })` relies on the caller's explicit attestation, whereas MCP `layout_probe_diff` (`diffExtendedScanViews`) strictly requires v2 `provenance` on both sides and returns `comparable: false` with `unverified` — **never false `resolved`**. One-sided missing provenance is non-comparable in both.
- **Contrast fix proof**: A disappearing `low-contrast-text` finding is `resolved` only with a previous probe and a subsequent pixel pass for that same target (`probedOpticalAtomIds` and `contrastPassedAtomIds`); other one-sided pixel findings stay `unverified`.
- **Cross-state anchor & theme diff**: Pass `mode: "cross-state"` to `layout_probe_diff` (or call `compareCrossStateViews` / `compareAnchorStability` / `compareThemeSwitch` in SDK) to verify anchor stability and light↔dark theme regressions across paired states without altering `mode: "regression"` semantics.

### 3. Native Mobile (Android / iOS) & macOS 14+ Scanning

```bash
# Android live ADB (logical dp) & offline UIAutomator XML + PNG
caliper mobile --platform android --out ./reports/android --open
caliper mobile --platform android --tree ./window_dump.xml --screenshot ./screen.png --density 3 --min-touch-target 48 --out ./reports/android-ci

# iOS live (WebDriverAgent or Meta idb + simctl; logical pt)
caliper mobile --platform ios --udid booted --wda-url http://127.0.0.1:8100 --out ./reports/ios --open

# macOS offline Protocol 1.0.0 JSON (works on Linux / macOS / Windows without Swift)
caliper macos --capture ./capture.json --screenshot ./window.png --out ./reports/macos-offline --lang en

# macOS 14+ live single-window scan (geometry-only by default; opt in with --include-screenshot)
caliper macos --bundle-id com.example.App --window-title "Settings" --out ./reports/macos-live
caliper macos --pid 12345 --window-id 4096 --include-screenshot --out ./reports/macos-optical
```

- **Optional native `typography` & `visualBounds` protocol**: Android XML (`font-size`, `font-weight`, `line-height`, `text-color`, `line-count`, `visual-bounds`), iOS Accessibility JSON (`typography`, `visualFrame`), and macOS Protocol `1.0.0` (`typography`, `visualFrameLocalPt`; automatically stripped on redacted secure fields) unlock L0 typography rules, L1 readable minimums, L2 `typographyRoles`/`controlHeights`, and L3 `craft` advisories on native snapshots while remaining 100% backward-compatible when omitted (`coverage.typography.state: "not-run"`).
- **macOS helper & privacy boundaries**: Live macOS capture uses the optional Swift Package in [`tools/macos-capture/`](./tools/macos-capture/) (`ui-caliper-macos-capture`, Protocol `1.0.0`, logical `pt`), built separately so `npm`/`pnpm` installs need no Swift/Xcode. `caliper macos` does **not** accept `--geometry-only` — it is geometry-only by default (opt in with `--include-screenshot`, opt out with `--no-include-screenshot` / `--include-screenshot=false`), whereas running `ui-caliper-macos-capture capture` directly attempts a screenshot unless `--geometry-only` is passed. Live scans target a single explicit window, never prompt for permissions (Screen Recording denial degrades to geometry-only), and Accessibility text redaction protects JSON only — **not** PNG pixels. Offline `screenshot.filePath` inside JSON is metadata only and never auto-read. See [macOS usage](./docs/MACOS_USAGE.md) and [macOS capture helper](./docs/MACOS_CAPTURE.md).

### 4. TypeScript SDK

```ts
import {
  analyzeCaptureSnapshot,
  scanMacOSWindow,
  scanMobileTarget,
  scanUrls,
  summarizeReportCoverage,
  VIEWPORT_PRESETS,
  type CaptureSnapshot,
  type MobileScanOptions,
} from 'ui-caliper';

// 1. Web multi-layer scan (does not auto-read caliper.config.json from cwd)
const webReport = await scanUrls({
  urls: ['http://127.0.0.1:5173/'],
  viewports: [VIEWPORT_PRESETS['13inch']],
  exploreLayers: true,
  maxLayersPerPage: 6,
  analyzerOptions: { gridStepPx: 8 },
  outDir: './reports/web',
});

// 2. Native mobile / macOS + shared coverage summary
const nativeMeasurements: MobileScanOptions['nativeMeasurements'] = {
  windowSafeAreaInsets: { top: 44, bottom: 34 },
};
const mobileResult = await scanMobileTarget({ platform: 'ios', treePath: './tree.json', nativeMeasurements });
const macosResult = await scanMacOSWindow({ captureJsonPath: './capture.json' });
const coverage = summarizeReportCoverage(macosResult.results);

// 3. Analyze a custom CaptureSnapshot in Node (pass rawScreenshotPng for pixel checks)
export function analyzeSnapshot(snapshot: CaptureSnapshot) {
  return analyzeCaptureSnapshot(snapshot, { outDir: './reports/custom', checkPillOptical: true });
}
```

> Key SDK exports also include `UI_CALIPER_VERSION`, `parseLayoutSpec`, `parseDtcgTokens`, `analyzeCrossViewConsistency`, `analyzeCrossViewTypographyConsistency`, `buildCrossViewTypographyObservations`, `detectSweepTypographyScaling`, `detectSweepNarrowDegradations`, `runThemeSwitchProbe`, `compareThemeSwitch`, `compareAnchorStability`, `compareCrossStateViews`, `analyzeDarkSurfaceGlare`, `CORE_FINDING_RULES`, `EXTENDED_ONLY_FINDING_RULES`, `FINDING_RULES`, `RULE_CATALOG`, `deriveExtractionConfidence`, `formatConfidenceScoreLabel`, `parseViewportSpec`, and coverage helpers (`summarizeViewCoverage`, `summarizeReportCoverage`, `safePlatformLabel`, `safeUnitLabel`, `formatEvidenceSource`, `coverageDisclaimer`). `scanMacOSWindow` returns `MacOSScanOutcome` without `coverageSummary` — compute it via `summarizeReportCoverage(result.results)`. Direct calls to `analyzePillOpticalAlignment` take the first `maxPillsChecked` eligible candidates in input order (`analyzeAtomsAndOptical` and `analyzeCaptureSnapshot` canonicalize first); `extractOptions.cardSelectors` matches must still pass card visibility/geometry checks.

---

## Benchmark & Real-World Validation

| Evaluation Suite | Key Result & Scope Boundary |
| :--- | :--- |
| **1,216-Site Online Corpus** ([docs](./docs/ONLINE_SITE_CORPUS.md) / [`sites.json`](./docs/corpus/sites.json)) | **1,216 sites = 1,203 `active` + 13 `blocked-waf`** across 18 industries, 18 languages (incl. 8 `ar`/`he`/`fa` RTL), tiers 0–3 (**741 `rejectedCandidates`** counted separately). Wave 1–4 blind audits locked into `test/wave1-p0-regressions.test.ts`–`wave4-r3-algorithm-regressions.test.ts`, with `node scripts/run-corpus-benchmark.mjs`. |
| **Cross-Platform Synthetic Evaluation** ([docs](./docs/CROSS_PLATFORM_EVALUATION.md)) | Single-variable fault injection across Web/Android/iOS (`300` / `1,500` cases) + four-platform scaled preset (`--preset four-platform-scaled`, **`1,940/1,940`** documented synthetic geometry baseline incl. offline macOS Protocol `1.0.0`). **Synthetic scores do not represent live-site or real-device accuracy.** |
| **Historical Benchmark** ([docs](./docs/BENCHMARK_REPORT.md)) | 200 blind cases: **95.1% Recall (176/185)** · **88.3% Clean Zero-Finding (53/60)** · **32/38 rules 0 FP** (Batch 2 unseen: **97.5% Recall**); 12 targeted cases: **100% Bug Recall (8/8)**, 1 FP across 4 clean dashboards. |
| **Core Pure-TS Engine Speed** ([docs](./docs/PERFORMANCE.md)) | **0.50 ms** (80 atoms) / **4.36 ms** (2,000 grid) / **6.34 ms** (1,200 dense overlap) via zero-dependency STR R-Tree + OBB/SAT. |

Additional regression & fixture records: [offline Web regressions](./docs/REAL_SITE_REGRESSION.md) (7 confirmed hits, 4 past FPs, 1 missed group + 1 synthetic control; not for overall accuracy/recall estimation), [native geometry regressions](./docs/NATIVE_VALIDATION.md), [23-test native cross-state matrix](./docs/NATIVE_STATE_MATRIX.md), [iOS SwiftUI simulator validation](./docs/IOS_FIXTURE_VALIDATION.md) ([fixture](./tools/native-fixtures/ios/README.md); `agent-device` raw-tree reconstruction in memory, **not** direct live WDA/`idb` capture), and [Android View fixture validation](./docs/ANDROID_FIXTURE_VALIDATION.md) ([fixture](./tools/native-fixtures/android/README.md); Android 14 emulator 18-tap offline XML review — **direct UIAutomator dump, Jetpack Compose, and physical devices unverified**).

---

## Documentation & Reference

| Topic | Document |
| :--- | :--- |
| Engineering spec, platform rules & extraction details | [docs/ENGINEERING_REFERENCE.md](./docs/ENGINEERING_REFERENCE.md) |
| Online 1,216-site corpus & Wave 1–4 audits | [docs/ONLINE_SITE_CORPUS.md](./docs/ONLINE_SITE_CORPUS.md) · [docs/corpus/sites.json](./docs/corpus/sites.json) |
| Cross-platform synthetic & historical benchmarks | [docs/CROSS_PLATFORM_EVALUATION.md](./docs/CROSS_PLATFORM_EVALUATION.md) · [docs/BENCHMARK_REPORT.md](./docs/BENCHMARK_REPORT.md) |
| macOS usage & Swift capture helper | [docs/MACOS_USAGE.md](./docs/MACOS_USAGE.md) · [docs/MACOS_CAPTURE.md](./docs/MACOS_CAPTURE.md) |
| Coverage, finding evidence, optical contact & native bounds | [docs/INTERFACE_COVERAGE.md](./docs/INTERFACE_COVERAGE.md) · [docs/FINDING_EVIDENCE.md](./docs/FINDING_EVIDENCE.md) · [docs/OPTICAL_CONTACT.md](./docs/OPTICAL_CONTACT.md) · [docs/NATIVE_BOUNDS.md](./docs/NATIVE_BOUNDS.md) |
| Performance budgets & verification | [docs/PERFORMANCE.md](./docs/PERFORMANCE.md) |

<details>
<summary><strong>Architecture overview (five-layer zero-exemption DAG)</strong></summary>

Web calls `analyzeAtomsAndOptical` directly. Native adapters pass `CaptureSnapshot` through `analyzeCaptureSnapshot` in `src/runtime/node-pipeline.ts` to the same core. Android, iOS, and macOS reuse decoded pixels within a frame for analysis, redlines, and local crops. Recursive AST guards (`test/architecture-ssot.test.ts`) allow `src/core/` to import only `node:` modules and relative paths resolving inside `src/core/`.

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
│  rule-catalog.ts   Single-source runtime metadata catalog for all 50 rules (46+4) │
│  guideline-catalog.ts / guidelines.ts  Versioned T1 (12 checks) and T2 checks     │
│  typography-roles.ts / control-visual-metrics.ts  Cross-platform type & height    │
│  target-guidelines.ts  T1 target size and spacing for Web, Android and macOS      │
│  geometry.ts       Shared geometry, BoxRect validation, viewport presets & WCAG   │
│  spatial-index.ts  Zero-dep STR static R-Tree, 4-way nearest, OBB+SAT & SDF       │
│  rails/            Sparse global pixel rails (O(N log N) bounded clustering)      │
│  rules/spacing/    Spacing / padding / R-Tree+OBB collisions / mobile safe-area   │
│  rules/typography/ Peer font drift, heading inversion, line-box & column heights  │
│  rules/dom/        DOM wrap, horizontal overflow, split tables, media & occlusion │
│  layer-rules.ts    Cross-layer popover anchor alignment, gap & viewport overflow  │
│  dynamic/          Cross-breakpoint sweep, theme-switch & anchor stability        │
│  optical/          SDF + ink-centroid optical centering, WCAG/APCA v2, halo & ROI │
│  evidence/         Bounds/safe-area provenance, extractionConfidence & occ cap    │
│  crops.ts          Union-bbox close-up crop planner (padding, clamping, merging)  │
│  png-codec.ts      Zero-dependency PNG codec (node:zlib + CRC32 + OOM/zip-bomb)   │
│  offscreen-redline Pure-TS Node offline redline compositor & cropper (1x/2x/3x)   │
│  i18n.ts / pipeline/  Bilingual (zh/en) formatter & unified analysis pipeline     │
└───────────────────────────────────────────────────────────────────────────────────┘
```

</details>

<details>
<summary><strong>Report artifacts, coverage provenance &amp; development verification</strong></summary>

#### Report Artifacts

- `report.json` is an array of views (`analysis.metrics`, `analysis.perf`, `analysis.findings[]`). Findings carry `evidence.measurement`, `evidence.limitations`, and `reviewStatus` (initially `unreviewed`), with optional `spacingMetrics`, `opticalMetrics`, and `review`. `deltaPx` can be `null` for unknown icon contact or missing focus clearance with a zero placeholder (see [finding evidence](./docs/FINDING_EVIDENCE.md)).
- Keep `report.html` beside `screenshots/`. Default `--screenshots on-finding` saves images only for views with findings (`--screenshots never` disables saving; `--no-pill-optical` disables optical checks; default crop cap 12/view).
- `coverageSummary` (`completeCoverageClaimed: false`) separates `measured`, `not-run` (`no-screenshot`, `optical-disabled`, `occlusion-limit-exceeded`), and `unknown` (never fabricating `0`). Native safe-area precedence: `explicit-config` > `window-insets` > `accessibility-tree` (edge-flush system bars only; never guesses IME/app bars/notches/Dynamic Island/home indicator) > `heuristic-default` (`confirmed: false`); aggregate is `inferred-default` when all edges are estimated, `mixed` when combined, and `not-applicable` on `macos`.

#### Development & Verification

```bash
# Clean build + full typecheck + SDK/product/pack checks + unit & Chromium suite
rm -rf dist && pnpm typecheck && pnpm build && node scripts/sdk-surface.mjs && node scripts/check-product.mjs && node scripts/smoke-pack.mjs && pnpm test
pnpm test:perf

# Verify 1,216-site online corpus JSON <-> Markdown sync (or regenerate stats & doc)
pnpm corpus:check
pnpm corpus:sync

# Reproduce the four-platform synthetic geometry baseline / bounded Tier 0 smoke benchmark
pnpm exec tsx evaluation/cli.ts --preset four-platform-scaled
node scripts/run-corpus-benchmark.mjs --tier tier0-golden --limit 5
```

`pnpm test` runs `test/architecture-ssot.test.ts` (recursive `src/core/` import guards, 50-rule `RULE_CATALOG` parity, `--lang en` copy checks, and byte-for-byte `sites.json` ↔ `ONLINE_SITE_CORPUS.md` sync). Check the **exit code** of each command: full suite requires 8 unique performance samples and `pnpm test:perf` requires 40 across 5 rounds (local budgets: `<80 ms` core grid/overlap, `<50 ms` Chromium virtual list & 5,000-atom form indexing, `<40 ms` 5,000-card comparison).

</details>

<details>
<summary><strong>Release scope (v0.10.2), npm tarball contents &amp; upgrade notes (v0.4.1 → v0.10.2)</strong></summary>

- **What's new in `v0.10.2`**:
  - **15 generalized root-cause fixes** calibrated against a 115-route / 230-view React 19 + Ant Design 6 admin suite: dual-channel optical contrast for 14px thin-stroke CJK text (`single.ts` + `v2/action-text.ts`), `sticky-column-mid-clip` detection for split `32px` headers (`overflow:hidden` + `overflow-x:auto`), two-line stacked table-cell role classification, viewport edge clipping & native AX flush-edge height exemptions, weak-surface/borderless icon-button & Switch same-row exemptions, `flex-wrap` partial tail-row FP elimination, direct `Text`-node `Range` measurement in modals, `LayoutScope` `"*"` wildcard & `combobox` form control recognition, `inline-filter-bar` detection, overlay ray/coverage quota & target-group isolation with fail-closed single-atom diffing, and `ScanView.url` secret-safe query preservation with hashed screenshot filenames.
  - **High-signal test architecture & governance**: 420 test files / 3,009 passing tests across 7 balanced CI shards, 72-cluster real-UI 4-state corpus + 24-cluster SHA-256 sealed holdout, zero-violation AST anti-slop guard decoupled from shard weights, hardened mutation-runner outcome classification, and 85 macOS Swift capture tests.
- **Release scope (`v0.10.0` → `v0.10.1`)**: Web (`px`), iOS (`pt`), Android (`dp`), and macOS 14+ (`pt`) on a five-layer zero-exemption architecture DAG — L0 50-rule catalog (46 core + 4 extended, adding cross-platform typography consistency & column control visual height calibrated against 1,203 live sites), L1 12 platform references (adding cross-platform readable font sizes, inline visual height ranges, and accessible names for icon-only controls), L2 `LayoutSpec` v2 with W3C DTCG 2025.10 composite `$type: "typography"` & 7 new conventions (`typographyRoles`, `controlHeights`, `siblingSpacing`, `maxTextLines`, `edgeToEdgeSurfaces`, `darkSurfaceSlots`, `equalWidthGroups`), L3 craft advisories unlocked for mobile/macOS (type-scale sprawl, control visual bloat, local-ROI dark surface glare, 11-dimension cross-view typography consistency), optional native `typography` + `visualBounds` protocol across Android/iOS/macOS, cross-breakpoint typography scaling & narrow-viewport degradation diagnostics, `--theme-switch-probe` live light↔dark probing, `layout_probe_diff` `mode: "cross-state"` anchor stability diffing, and `v0.10.1` 2D regular-grid SSOT + modal backdrop optical occlusion + macOS icon-button classification.
- **What the npm tarball contains**: Only `dist/`, `README.md`, `LICENSE`, and `package.json`. The source repo additionally provides [`tools/macos-capture/`](./tools/macos-capture/), [`tools/native-fixtures/`](./tools/native-fixtures/), [`evaluation/`](./evaluation/), [`docs/corpus/sites.json`](./docs/corpus/sites.json), [`scripts/`](./scripts/), and tests. Clone `v0.10.2` via `git clone --depth 1 --branch v0.10.2 https://github.com/ShellMonster/ui-caliper.git` or [v0.10.2.tar.gz](https://github.com/ShellMonster/ui-caliper/archive/refs/tags/v0.10.2.tar.gz) (`npm pack ui-caliper@0.10.2` and `ui-caliper-0.10.2.tgz` are install packages only).
- **v0.9.0 → v0.9.2**: Five-layer zero-exemption DAG, single flat DOM wire schema (`DomExtractResult`), unified Web scan runner (`scan/runner.ts` + read-only loopback CDP `scan/cdp-runner.ts`), lazy-loaded CLI, `--extended-checks`, optical v2, dynamic probes, 9-category CSS root-cause attribution, and `layout_probe_diff`.
- **v0.6.0 → v0.7.0**: Bounded open `ShadowRoot` (`depth <= 6`), RTL X-rails & form labels, Arabic/Persian & descender optical compensation, `fixedOverlayGroupId`, `extractionConfidence`, SPA hydration retry, `tsx` compatibility, strict MCP allowlists, `reportWriteErrors` exit/error signaling, and disabled controls retaining geometry checks across all 4 platforms while exempt from `low-contrast-text` / `touch-target-too-small`.
- **v0.5.0 → v0.6.0**: Added `macos` platform (`caliper macos`, `layout_probe_macos_scan`, `scanMacOSWindow`) and `coverageSummary` (`completeCoverageClaimed: false`).
- **v0.4.3 → v0.5.0**: Added evidence & review metadata (`deltaPx: null` means unknown, distinct from measured zero) and `icon-text-contact`.
- **v0.4.1 → v0.4.3 (R-Tree breaking change)**: Direct callers of `buildSpatialIndex` must supply a unique `orderKey` (non-empty string or finite number; numbers stringify via `String()`, so `1` and `"1"` collide) on each `SpatialItem`.

</details>

## License

[MIT](./LICENSE) © 2026 ShellMonster
