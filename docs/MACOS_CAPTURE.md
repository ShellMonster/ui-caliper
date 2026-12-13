# macOS Native Capture Helper (`ui-caliper-macos-capture`)

Standalone Swift helper for capturing native macOS application window accessibility geometry and optional single-window screenshots for UI Caliper.

- **Package location**: `tools/macos-capture/`
- **Protocol schema version**: `1.0.0`
- **Platform / unit**: `macos` / logical `pt`
- **Minimum macOS**: macOS 14.0+ (uses public `AXUIElement`, `CoreGraphics`, `AppKit`, and `ScreenCaptureKit` `SCScreenshotManager`)
- **Zero default install overhead**: Kept as an independent Swift Package built on demand; default `npm install` / `pnpm install` does not require Xcode or Swift toolchains.

## 1. Security, Privacy, and Permission Boundaries

1. **Explicit target required**: Every capture must specify `--pid`, `--bundle-id`, or `--window-id`. The helper never enumerates or captures the desktop, personal applications, or arbitrary window trees.
2. **Strict PID and window verification**: When both `--pid` (or `--bundle-id`) and `--window-id` are passed, the helper verifies that the on-screen `CGWindow` owning PID matches the requested PID and rejects mismatches with `pid_window_mismatch`.
3. **Never prompts or mutates OS permissions**:
   - Accessibility is checked strictly via `AXIsProcessTrusted()` (never `AXIsProcessTrustedWithOptions` with prompt).
   - Screen Recording is checked strictly via `CGPreflightScreenCaptureAccess()` (never `CGRequestScreenCaptureAccess()`). `SCShareableContent` is not called when preflight returns `false`.
4. **Fail-fast AX, graceful screenshot degradation**:
   - If Accessibility is denied, capture fails immediately with `status: "error"`, `error.code: "ax_permission_denied"`, and exit code `3`.
   - If Accessibility is granted and Screen Recording is denied, capture degrades cleanly to geometry-only (`status: "degraded"`, `screenshot.status: "permission_denied"`, `screenshot.failureReason` populated, exit code `0`).
5. **Sensitive input redaction**:
   - `AXSecureTextField` (by role or subrole) is **always** redacted (`value: null`, `valueRedacted: true`).
   - Editable input controls (`AXTextField`, `AXTextArea`, `AXComboBox`, `AXSearchField`) are redacted by default (`redactInputValues: true`). Passing `--no-redact-inputs` opts in for non-secure inputs only.
6. **Zero network / upload**: The helper performs local read-only inspection only and writes PNG output only when `--screenshot-out <path>` is explicitly provided.

## 2. Build, Test, and Run Commands

All commands run from `tools/macos-capture/`:

```bash
# Build CLI and synthetic fixture app
cd tools/macos-capture
swift build

# Run unit and fixture verification tests
swift test

# Check current OS permissions without prompting
.build/debug/ui-caliper-macos-capture check-permissions

# Print protocol version
.build/debug/ui-caliper-macos-capture version

# Capture an explicit window (geometry + screenshot when authorized)
.build/debug/ui-caliper-macos-capture capture \
  --pid <PID> \
  --window-id <CGWindowID> \
  --screenshot-out /tmp/caliper-window.png

# Capture geometry only (skips ScreenCaptureKit)
.build/debug/ui-caliper-macos-capture capture \
  --pid <PID> \
  --window-title "UI Caliper Synthetic Fixture" \
  --geometry-only
```

### Disposable Synthetic Fixture App

For safe local testing without touching personal apps or real windows, `tools/macos-capture/` ships a rebuildable native AppKit sample app (`ui-caliper-macos-fixture-app`). It opens a single non-sensitive synthetic window with a titlebar, `NSToolbar`, sidebar `NSTableView`, buttons, text/secure fields, and an intentionally clipped control, prints its `{"pid":...,"windowId":...,"title":...}` JSON to stdout, and auto-exits after `--duration-sec`:

```bash
cd tools/macos-capture
.build/debug/ui-caliper-macos-fixture-app \
  --title "UI Caliper Synthetic Fixture" \
  --width 720 \
  --height 460 \
  --duration-sec 15
```

## 3. CLI Options and Exit Codes

### Subcommands

| Subcommand | Description |
| --- | --- |
| `check-permissions [--compact]` | Emits `{ schemaVersion, platform, permissions: { accessibility, screenRecording } }` without prompting. |
| `version [--compact]` | Emits `{ schemaVersion, platform, unit }`. |
| `capture [options]` | Captures a single explicitly targeted window and emits a `CaptureResponse` JSON document on stdout. |

### `capture` Flags

| Flag | Default | Bounds / Notes |
| --- | --- | --- |
| `--pid <int>` | — | Positive process ID. At least one of `--pid`, `--bundle-id`, `--window-id` is required. |
| `--bundle-id <string>` | — | macOS bundle identifier (resolved via `NSRunningApplication`). |
| `--window-id <uint>` | — | `CGWindowID`. Verified against PID if also supplied. |
| `--window-title <string>` | — | Exact window title match (disambiguates multi-window apps). |
| `--geometry-only` | `false` | Skips ScreenCaptureKit and returns AX geometry only (`screenshot.status = "skipped_geometry_only"`). |
| `--screenshot-out <path>` | — | Optional file path to write the captured window PNG. |
| `--max-depth <int>` | `24` | `1..64`. Deeper children are pruned and `truncationReason = "max_depth"` is recorded. |
| `--max-nodes <int>` | `2000` | `1..10000`. Traversal stops at cap with `truncationReason = "max_nodes"`. |
| `--timeout-ms <int>` | `10000` | `100..60000`. Monotonic clock deadline; stops with `truncationReason = "timeout"`. |
| `--no-redact-inputs` | `false` | Emits non-secure editable field values. `AXSecureTextField` remains unconditionally redacted. |
| `--compact` / `--pretty` | `--pretty` | Minified single-line vs. pretty-printed JSON. |

### Exit Codes

| Exit Code | Meaning | `error.code` values |
| --- | --- | --- |
| `0` | Success (`ok`) or geometry-only degradation (`degraded`) | `null` |
| `2` | Invalid arguments or missing explicit target | `invalid_arguments`, `target_required` |
| `3` | Accessibility permission denied | `ax_permission_denied` |
| `4` | Target resolution or window/PID matching failure | `app_not_found`, `window_not_found`, `window_ambiguous`, `pid_window_mismatch` |
| `5` | AX traversal or internal failure | `ax_traversal_failed`, `timeout`, `internal_error` |

## 4. JSON Protocol (`schemaVersion: "1.0.0"`)

All outputs on stdout are valid UTF-8 JSON with deterministic sorted keys.

### Top-Level `CaptureResponse`

| Field | Type | Description |
| --- | --- | --- |
| `schemaVersion` | `"1.0.0"` | Semantic version of this helper protocol. |
| `platform` | `"macos"` | Constant platform identifier. |
| `unit` | `"pt"` | All geometry coordinates are in logical points (`pt`). |
| `status` | `"ok" \| "degraded" \| "error"` | Overall outcome. `degraded` means AX geometry succeeded while screenshot was denied or failed. |
| `capturedAt` | `string` | ISO-8601 UTC timestamp with fractional seconds. |
| `permissions` | `{ accessibility: boolean, screenRecording: boolean }` | Read-only permission snapshot at capture time. |
| `request` | `CaptureRequest` | Echo of normalized request parameters and bounds. |
| `display` | `DisplayMetadata \| null` | Target display holding the largest intersection area with the window. |
| `displays` | `DisplayMetadata[]` | Active display geometry list (hardware bounds, visible bounds, `backingScaleFactor`, `physicalSizePx`). |
| `window` | `WindowMetadata \| null` | Verified window metadata, global/local frames, chrome heights, and coordinate transform. |
| `screenshot` | `ScreenshotInfo` | Screenshot status, scale factor, logical `pt` size, original `physicalSizePx`, `contentRectLocalPt`, and `failureReason`. |
| `root` | `AXNodeSnapshot \| null` | Bounded, visible-subtree accessibility tree rooted at the target `AXWindow`. |
| `stats` | `CaptureStats \| null` | Traversal counts, pruning counts, redaction count, truncation reason, and elapsed time (`ms`). |
| `warnings` | `CaptureWarning[]` | Non-fatal conditions (`window_clipped_by_display`, `tree_truncated`, `screenshot_permission_denied`, `screenshot_capture_failed`). |
| `error` | `CaptureError \| null` | Structured error (`code`, `message`, optional `details`) when `status === "error"`. |

### Coordinate Space and Multi-Display Scaling

- **Global coordinates (`frameGlobalPt`)**: CoreGraphics / AX top-left-origin logical `pt` (`globalYAxis: "down"`). Secondary displays placed to the left or above the main display produce **negative `left` and/or `top` coordinates**.
- **Window-local coordinates (`frameLocalPt`)**: Computed by subtracting `window.coordinateSpace.globalOriginPt` (`window.frameGlobalPt.left`, `window.frameGlobalPt.top`) from each node's `frameGlobalPt`. The window itself always has `frameLocalPt.left === 0` and `frameLocalPt.top === 0`.
- **Clipping**:
  - `window.visibleFrameGlobalPt` / `window.visibleFrameLocalPt` intersect the window with its primary display's `boundsGlobalPt`; `window.isClippedByDisplay` is `true` if the window extends past display bounds by `> 0.5pt`.
  - Each `AXNodeSnapshot` includes `clippedLocalPt` (intersected with `window.frameLocalPt`) and `isClippedByWindow`. Completely off-window nodes (zero intersection) are pruned and counted in `stats.prunedOffscreenCount`.
- **Content region and chrome**: `window.titlebarHeightPt` and `window.toolbarHeightPt` are derived from top-level `AXTitleBar` / window traffic-light buttons and `AXToolbar` geometry. `window.contentRectLocalPt` starts below that top chrome (`top = titlebarHeightPt + toolbarHeightPt`).
- **Physical pixel preservation**: `display.physicalSizePx` and `screenshot.physicalSizePx` preserve the exact integer pixel dimensions before any logical rounding. When a screenshot is captured, `screenshot.scaleFactor` reports the actual pixel-to-pt ratio (`physicalSizePx.width / logicalSizePt.width`).

### `RectPt` Shape

Every rectangle (`frameGlobalPt`, `frameLocalPt`, `clippedLocalPt`, `contentRectLocalPt`, etc.) uses the exact `BoxRect` field set expected by UI Caliper's `src/core/types.ts`:

```json
{
  "left": 16,
  "top": 52,
  "right": 196,
  "bottom": 84,
  "width": 180,
  "height": 32,
  "midX": 106,
  "midY": 68
}
```

### `AXNodeSnapshot` Fields

| Field | Type | Notes |
| --- | --- | --- |
| `id`, `parentId`, `depth` | `string`, `string \| null`, `number` | Deterministic preorder IDs (`ax-1`, `ax-2`, ...). |
| `role`, `subrole` | `string`, `string \| null` | Raw Apple `AXRole` / `AXSubrole`. |
| `roleCategory` | `AXRoleCategory` | Normalized bucket: `window`, `titlebar`, `toolbar`, `navigation`, `list`, `table`, `container`, `card`, `heading`, `button`, `field`, `segmented`, `text`, `image`, `overlay`, `other`. |
| `title`, `label`, `identifier` | `string \| null` | `kAXTitleAttribute`, `kAXDescriptionAttribute`, `kAXIdentifierAttribute`. |
| `value`, `valueRedacted` | `string \| null`, `boolean` | Redacted inputs emit `value: null` and `valueRedacted: true`. |
| `enabled`, `focused`, `selected` | `boolean`, `boolean`, `boolean \| null` | Element interaction state. |
| `frameGlobalPt`, `frameLocalPt`, `clippedLocalPt` | `RectPt` | Global, window-local, and window-clipped logical `pt` rects. |
| `isClippedByWindow` | `boolean` | `true` when the node extends past the window frame by `> 0.5pt`. |
| `inTitlebar`, `inToolbar`, `inNavigation` | `boolean` | Subtree context flags for downstream UI Caliper `inNavContainer` / `inPageHeader` mapping. |
| `children` | `AXNodeSnapshot[]` | Visible child subtrees within `maxDepth` and `maxNodes`. |

## 5. TypeScript Adapter Consumption Guide

Downstream TypeScript integration (`src/adapters/macos/`) can spawn `ui-caliper-macos-capture` via `execFile` (with timeout) and map `CaptureResponse` into UI Caliper's `CaptureSnapshot`:

- `platform`: `'macos'` (once `PlatformKind` is extended in the TypeScript integration phase)
- `unit`: `'pt'`
- `scaleFactor`: `response.screenshot.scaleFactor ?? response.window.coordinateSpace.scaleFactor`
- `screenSizePx`: `response.screenshot.physicalSizePx`
- `viewport`: `{ id: 'macos-window', label: response.window.title, width: Math.round(response.window.frameLocalPt.width), height: Math.round(response.window.frameLocalPt.height) }`
- `atoms`: Walk `response.root` and map `roleCategory` to `AtomKind` / `subKind`, using `clippedLocalPt` (or `frameLocalPt`) directly as `BoxRect`, propagating `inToolbar || inNavigation` to `inNavContainer` and `inTitlebar` to `inPageHeader`.
- `deviceInfo.screenshotError`: Populate from `response.screenshot.failureReason` when `response.status === "degraded"`.
- `stats`: Map `nodesVisited`, `prunedHiddenCount + prunedOffscreenCount`, and `elapsedMs` to `PerfStats`.

## 6. Canonical Example Fixtures

Deterministic, anonymous JSON fixtures live in `test/fixtures/macos-capture/` and are verified on every `swift test` run:

| Fixture | Scenario Covered |
| --- | --- |
| `test/fixtures/macos-capture/multi-display-negative-coords.json` | Dual-display (2x main + 1x secondary at negative X/Y), global-to-local translation, window display clipping, titlebar, toolbar, sidebar list, and clipped button. |
| `test/fixtures/macos-capture/retina-window-full.json` | 2x Retina window with `physicalSizePx` (`1440x920`), `scaleFactor: 2`, content region below titlebar/toolbar, and redacted `AXTextField` + `AXSecureTextField`. |
| `test/fixtures/macos-capture/permission-degraded-geometry-only.json` | Accessibility granted, Screen Recording denied -> `status: "degraded"`, `screenshot.status: "permission_denied"`, `failureReason` preserved, full AX geometry intact. |
| `test/fixtures/macos-capture/ax-permission-denied-error.json` | Accessibility denied -> `status: "error"`, `error.code: "ax_permission_denied"`, `screenshot.status: "not_attempted"`. |
| `test/fixtures/macos-capture/bounded-truncation.json` | `--geometry-only` with `maxNodes: 3` -> `stats.truncated: true`, `truncationReason: "max_nodes"`, `tree_truncated` warning. |

## 7. Verification and Known Limits

- **Verified locally**:
  - `swift build` and `swift test` in `tools/macos-capture/` (18 tests across 4 suites passing: negative-coordinate global-to-local transforms, multi-display scale selection, strict PID/window matching, ambiguity and mismatch rejection, visible subtree pruning, window clipping, `maxDepth`/`maxNodes`/`timeoutMs` truncation, sensitive input redaction, permission denial/degradation paths, and round-trip verification of all 5 fixtures).
  - Compiled CLI smoke tests (`version`, `check-permissions`, missing-target `target_required` exit 2, non-existent PID `app_not_found` exit 4).
  - Live end-to-end capture against the disposable synthetic `ui-caliper-macos-fixture-app` window (AX geometry + `ScreenCaptureKit` PNG capture, `--geometry-only` mode, 2 redacted input fields, 34 emitted AX nodes in ~30ms).
- **Not verified on live OS hardware in this environment**:
  - Physical multi-display setups with mixed 1x/2x monitors and negative monitor origins (verified via unit tests and `multi-display-negative-coords.json`).
  - Live OS-level denied Accessibility / denied Screen Recording runs (host session had both permissions granted; denial and degradation paths are verified via injected `PermissionProvider` unit tests and fixtures).
  - macOS versions older than 14.0 (package targets `.macOS(.v14)` for `SCScreenshotManager`).

