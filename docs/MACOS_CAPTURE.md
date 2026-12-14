# macOS Native Capture Helper (`ui-caliper-macos-capture`)

Standalone Swift helper for capturing native macOS application window accessibility geometry and optional single-window screenshots for UI Caliper.

- **Package location**: `tools/macos-capture/`
- **Protocol schema version**: `1.0.0`
- **Platform / unit**: `macos` / logical `pt`
- **Minimum macOS**: macOS 14.0+ (uses public `AXUIElement`, `CoreGraphics`, `AppKit`, and `ScreenCaptureKit` `SCScreenshotManager`)
- **Zero default install overhead**: Kept as an independent Swift Package built on demand; default `npm install` / `pnpm install` does not require Xcode or Swift toolchains.

## 1. Security, Privacy, and Permission Boundaries

1. **Explicit target required & scoped lookup**: Every capture must specify `--pid`, `--bundle-id`, or `--window-id`. The helper resolves explicit `--pid` / `--bundle-id` targets before touching CoreGraphics window lists, never enumerates arbitrary desktop trees, and narrows CoreGraphics queries to the target:
   - When `--window-id` is supplied, the helper queries CoreGraphics strictly via `CGWindowListCopyWindowInfo([.optionIncludingWindow], windowId)` (single-window lookup, no global catalog read). If the window belongs to a different PID than requested, foreign `title`/`ownerName` fields are not read.
   - **OS API boundary (PID-only lookup & ScreenCaptureKit)**: CoreGraphics does not expose a PID-scoped `CGWindowListOption`; when only `--pid` / `--bundle-id` is passed (without `--window-id`), the helper reads the on-screen window catalog and filters immediately on `kCGWindowOwnerPID == targetPid` before reading any `kCGWindowName`, `kCGWindowOwnerName`, or bounds. Likewise, macOS 14 `ScreenCaptureKit` requires `SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)` to obtain an `SCWindow`; the helper selects strictly by `windowID == targetWindowId && owningApplication?.processID == targetPid` without inspecting or retaining metadata for other windows.
2. **Strict PID and window verification (no order-based guessing)**: When both `--pid` (or `--bundle-id`) and `--window-id` are passed, the helper verifies that the `CGWindow` owning PID matches the requested PID and rejects mismatches with `pid_window_mismatch`. When multiple windows of the same PID share the same frame (within `8pt`) and `CGWindow` titles are nil or empty, all paths (`--window-id`, `--window-title`, and combined `--window-id` + `--window-title`) refuse to pre-filter AX titles or guess by array ordering and fail with `window_ambiguous` (exit code `4`) without taking a screenshot.
3. **Never prompts or mutates OS permissions**:
   - Accessibility is checked strictly via `AXIsProcessTrusted()` (never `AXIsProcessTrustedWithOptions` with prompt).
   - Screen Recording is checked strictly via `CGPreflightScreenCaptureAccess()` (never `CGRequestScreenCaptureAccess()`). `SCShareableContent` is not called when preflight returns `false`.
4. **Fail-fast AX, graceful screenshot degradation**:
   - If Accessibility is denied, capture fails immediately with `status: "error"`, `error.code: "ax_permission_denied"`, and exit code `3`.
   - If Accessibility is granted and Screen Recording is denied, capture degrades cleanly to geometry-only (`status: "degraded"`, `screenshot.status: "permission_denied"`, `screenshot.failureReason` populated, exit code `0`).
5. **Sensitive input redaction & read-time subtree pruning**:
   - `AXSecureTextField` (by role or subrole) is **always** redacted regardless of `--no-redact-inputs`: leakable text attributes (`value`, `title`, `label`) are neither read nor emitted (`valueRedacted: true`), and its child subtree (e.g., nested `AXStaticText`) is pruned at read time without calling `loadChildren`.
   - Editable input controls (`AXTextField`, `AXTextArea`, `AXComboBox`, `AXSearchField`) apply the same read-time attribute redaction and descendant subtree pruning by default (`redactInputValues: true`). Passing `--no-redact-inputs` opts in for non-secure inputs only; `AXSecureTextField` and its descendants remain unconditionally protected.
   - **Screenshot pixel privacy distinction**: AX redaction protects accessibility JSON fields and subtrees only. It does **not** mask or blur pixels inside a `ScreenCaptureKit` PNG screenshot (while macOS renders `NSSecureTextField` characters as bullets, visible text in ordinary inputs remains visible in PNG captures). Pass `--geometry-only` whenever pixel-level screenshot privacy is required.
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
| `--max-depth <int>` | `24` | `1..64`. Probes child count via `AXUIElementGetAttributeValueCount` without materializing deeper children; records `truncationReason = "max_depth"`. |
| `--max-nodes <int>` | `2000` | `1..10000`. Bounds both emitted nodes (`maxNodes`) and real visited nodes (`visitBudget = max(maxNodes * 8, maxNodes + 16)`), reading children in batches of up to 64; stops with `truncationReason = "max_nodes"`. |
| `--timeout-ms <int>` | `10000` | `100..60000`. Single monotonic deadline shared across CG window lookup, AX window lookup, AX traversal (with `AXUIElementSetMessagingTimeout`), screenshot capture, and pre-commit destination preparation (directory creation and cross-filesystem copy). Both deadline expiry (`error.code = "timeout"`) and caller task cancellation (`error.code = "cancelled"`) are re-checked atomically right before the final same-filesystem `rename`, aborting with `status = "error"` (exit code `5`, no final screenshot written or overwritten, temporary staging/commit files cleaned up). Distinct from non-timeout screenshot degradation (`status = "degraded"`, exit code `0`). |
| `--no-redact-inputs` | `false` | Emits non-secure editable field values and descendants. `AXSecureTextField` and its descendants remain unconditionally redacted and pruned at read time. |
| `--compact` / `--pretty` | `--pretty` | Minified single-line vs. pretty-printed JSON. |

### Exit Codes

| Exit Code | Meaning | `error.code` values |
| --- | --- | --- |
| `0` | Success (`ok`) or geometry-only degradation (`degraded`) | omitted (`undefined` / `null`) |
| `2` | Invalid arguments or missing explicit target | `invalid_arguments`, `target_required` |
| `3` | Accessibility permission denied | `ax_permission_denied` |
| `4` | Target resolution or window/PID matching failure | `app_not_found`, `window_not_found`, `window_ambiguous`, `pid_window_mismatch` |
| `5` | AX traversal, cancellation, timeout, or internal failure | `ax_traversal_failed`, `timeout`, `cancelled`, `internal_error` |

## 4. JSON Protocol (`schemaVersion: "1.0.0"`)

All outputs on stdout are valid UTF-8 JSON with deterministic sorted keys.

### Optional / Nullable Key Serialization (`1.0.0` Compatibility Contract)

Swift's `JSONEncoder` encodes `Optional` properties with `encodeIfPresent`, meaning **optional keys whose value is absent (`nil`) are omitted from the serialized JSON object** rather than emitted as `"key": null`. This preserves wire compatibility across all `1.0.0` fixtures and consumers:

- **Producers (`ui-caliper-macos-capture`)**: Omit absent optional keys (`?` below).
- **Decoders (Swift `CaptureJSONCodec.decode` and downstream TypeScript adapters)**: MUST accept **both** omitted keys and explicit `null` values (e.g., TypeScript `field?: T | null` with `field ?? null`).

Keys omitted when absent by type:
- `CaptureResponse`: `display`, `window`, `root`, `stats`, `error`
- `CaptureRequest`: `pid`, `bundleId`, `windowId`, `windowTitle`, `screenshotOutPath`
- `WindowMetadata`: `bundleId`, `appName`, `subrole`
- `ScreenshotInfo`: `format`, `filePath`, `scaleFactor`, `logicalSizePt`, `physicalSizePx`, `contentRectLocalPt`, `failureReason`
- `AXNodeSnapshot`: `parentId`, `subrole`, `title`, `label`, `identifier`, `value`, `selected`
- `CaptureStats`: `truncationReason` (omitted when `truncated === false`)
- `CaptureError`: `details`

### Top-Level `CaptureResponse`

| Field | Type | Presence | Description |
| --- | --- | --- | --- |
| `schemaVersion` | `"1.0.0"` | required | Semantic version of this helper protocol. |
| `platform` | `"macos"` | required | Constant platform identifier. |
| `unit` | `"pt"` | required | All geometry coordinates are in logical points (`pt`). |
| `status` | `"ok" \| "degraded" \| "error"` | required | Overall outcome. `degraded` means AX geometry succeeded while screenshot was denied or failed. |
| `capturedAt` | `string` | required | ISO-8601 UTC timestamp with fractional seconds. |
| `permissions` | `{ accessibility: boolean, screenRecording: boolean }` | required | Read-only permission snapshot at capture time. |
| `request` | `CaptureRequest` | required | Echo of normalized request parameters and bounds (absent optional request fields omitted). |
| `display` | `DisplayMetadata` | optional (omitted when absent) | Target display holding the largest intersection area with the window. |
| `displays` | `DisplayMetadata[]` | required | Active display geometry list (empty array on early error). |
| `window` | `WindowMetadata` | optional (omitted when absent) | Verified window metadata, global/local frames, chrome heights, and coordinate transform. |
| `screenshot` | `ScreenshotInfo` | required | Screenshot status (`status` always present; optional metadata fields omitted when absent). |
| `root` | `AXNodeSnapshot` | optional (omitted when absent) | Bounded, visible-subtree accessibility tree rooted at the target `AXWindow`. |
| `stats` | `CaptureStats` | optional (omitted when absent) | Traversal counts, pruning counts, redaction count, optional `truncationReason`, and elapsed time (`ms`). |
| `warnings` | `CaptureWarning[]` | required | Non-fatal conditions (`window_clipped_by_display`, `tree_truncated`, `screenshot_permission_denied`, `screenshot_capture_failed`). |
| `error` | `CaptureError` | optional (omitted when `status !== "error"`) | Structured error (`code`, `message`, optional `details`) when `status === "error"`. |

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
| `id`, `parentId?`, `depth` | `string`, `string` (optional), `number` | Deterministic preorder IDs (`ax-1`, `ax-2`, ...). `parentId` omitted on root. |
| `role`, `subrole?` | `string`, `string` (optional) | Raw Apple `AXRole` / `AXSubrole`. `subrole` omitted when absent. |
| `roleCategory` | `AXRoleCategory` | Normalized bucket: `window`, `titlebar`, `toolbar`, `navigation`, `list`, `table`, `container`, `card`, `heading`, `button`, `field`, `segmented`, `text`, `image`, `overlay`, `other`. |
| `title?`, `label?`, `identifier?` | `string` (optional) | `kAXTitleAttribute`, `kAXDescriptionAttribute`, `kAXIdentifierAttribute` (omitted when absent; `title` and `label` omitted on redacted inputs). |
| `value?`, `valueRedacted` | `string` (optional), `boolean` | Redacted inputs omit `value` (plus `title` and `label`), set `valueRedacted: true`, and prune descendants (`children: []`). |
| `enabled`, `focused`, `selected?` | `boolean`, `boolean`, `boolean` (optional) | Element interaction state (`selected` omitted when absent). |
| `frameGlobalPt`, `frameLocalPt`, `clippedLocalPt` | `RectPt` | Global, window-local, and window-clipped logical `pt` rects. |
| `isClippedByWindow` | `boolean` | `true` when the node extends past the window frame by `> 0.5pt`. |
| `inTitlebar`, `inToolbar`, `inNavigation` | `boolean` | Subtree context flags for downstream UI Caliper `inNavContainer` / `inPageHeader` mapping. |
| `children` | `AXNodeSnapshot[]` | Visible child subtrees within `maxDepth`, `maxNodes`, and `visitBudget`. |

## 5. TypeScript Adapter Consumption Guide

Downstream TypeScript integration (`src/adapters/macos/`) can spawn `ui-caliper-macos-capture` via `execFile` (with timeout) and map `CaptureResponse` into UI Caliper's `CaptureSnapshot`:

- **Optional-key decoding notice**: Type optional fields as `field?: T | null` and normalize with `?? null` / `?? undefined` (e.g., `response.error ?? null`, `response.root ?? null`, `node.value ?? null`, `stats.truncationReason ?? null`) because Swift omits absent optional keys in `1.0.0` JSON.
- `platform`: `'macos'` (once `PlatformKind` is extended in the TypeScript integration phase)
- `unit`: `'pt'`
- `scaleFactor`: `response.screenshot.scaleFactor ?? response.window?.coordinateSpace.scaleFactor ?? 1`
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
  - `swift build` and `swift test` in `tools/macos-capture/` (unit and regression tests across 4 suites: negative-coordinate global-to-local transforms, multi-display scale selection, strict PID/window matching, ambiguity rejection for same-PID/same-frame windows with nil/empty CG titles across `--window-id`, `--window-title`, and combined `--window-id` + `--window-title` in both orderings, mismatch rejection, scoped window lookup, visible subtree pruning, window clipping, bounded visit budget (`maxNodes=2` + 5,000 hidden children -> 18 visits, `max_nodes` truncation), depth-cap count probing without child materialization, shared deadline timeout and caller task cancellation across blocking CG lookup, AX window lookup, `loadChildren`, pre-write/post-write screenshot stages, and pre-commit destination preparation / cross-device copy without late writes, overwrites, or leftover staging/commit temp files, read-time input/descendant redaction, protocol JSON key-omission + explicit-null decoding compatibility, permission denial/degradation with preserved screenshot geometry, and round-trip verification of all 5 fixtures).
  - Compiled CLI smoke tests (`version`, `check-permissions`, missing-target `target_required` exit 2).
  - Live end-to-end capture against the disposable synthetic `ui-caliper-macos-fixture-app` window (`--geometry-only` default redaction, `--no-redact-inputs` confirming `AXSecureTextField` stays redacted while ordinary input emits, and `--max-nodes 3 --max-depth 2` bounded truncation).
- **Not verified on live OS hardware in this environment**:
  - Physical multi-display setups with mixed 1x/2x monitors and negative monitor origins (verified via unit tests and `multi-display-negative-coords.json`).
  - Live OS-level denied Accessibility / denied Screen Recording runs (host session had both permissions granted; denial and degradation paths are verified via injected `PermissionProvider` unit tests and fixtures).
  - macOS versions older than 14.0 (package targets `.macOS(.v14)` for `SCScreenshotManager`).

