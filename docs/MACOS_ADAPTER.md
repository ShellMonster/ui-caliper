# macOS Native Capture Adapter (`src/adapters/macos/`)

TypeScript adapter that consumes Protocol `1.0.0` JSON emitted by `ui-caliper-macos-capture` (`tools/macos-capture/`, introduced in PR #23) and produces UI Caliper single-window snapshots with real `platform: 'macos'` and logical `unit: 'pt'`.

## 1. Architecture and Type Bridge

Shared core types (`src/core/types.ts`) are evolved in a parallel track, so this module stays strictly self-contained under `src/adapters/macos/` without modifying shared files or spoofing `'ios'`:

- `MacOSCaptureSnapshot` extends `Omit<CaptureSnapshot, 'platform' | 'unit'>` with literal `platform: 'macos'`, `unit: 'pt'`, and a structured `macos: MacOSSnapshotEvidence` block.
- All atoms (`VisualAtom`), geometry (`BoxRect`), `PageDomMeta`, `PerfStats`, and `DeviceInfo` are imported directly from `src/core/types.ts` with zero `any` types.
- Once `PlatformKind` in `src/core/types.ts` adds `'macos'`, `MacOSCaptureSnapshot` is directly assignable to `CaptureSnapshot`.

```text
src/adapters/macos/
├── types.ts          # Protocol 1.0.0 types, MacOSCaptureSnapshot, evidence, MacOSCaptureAdapterError
├── protocol.ts       # Bounded JSON parser + schema/geometry/depth/node validation
├── mapper.ts         # AX -> VisualAtom[] + PageDomMeta + explicit PNG validator + offline loader
├── helper-client.ts  # Read-only subprocess wrapper for ui-caliper-macos-capture
└── index.ts          # Public barrel for downstream SDK / CLI / MCP integration
```

## 2. Security, Privacy, and Bounded Parsing Guarantees

1. **Bounded protocol parsing (`parseMacOSCaptureResponse`)**:
   - Enforces byte size cap (`maxBytes`, default `20 MB`) before `JSON.parse`.
   - Enforces AX tree `maxDepth` (default `128`) and `maxNodes` (default `50,000`), plus display (`32`) and warning (`256`) limits.
   - Requires `schemaVersion === '1.0.0'`, `platform === 'macos'`, `unit === 'pt'`, finite numbers, valid enum values, geometrically consistent `RectPt` (`right`, `bottom`, `midX`, `midY`), and `(0, 0)` window-local origin matching `coordinateSpace.globalOriginPt`.
2. **Untrusted `screenshot.filePath` is metadata only**:
   - `response.screenshot.filePath` embedded inside JSON is **never** opened or read from disk.
   - PNG bytes are accepted **only** when explicitly provided by the caller (`options.screenshotPng` Buffer or `loadMacOSOfflineSnapshot({ screenshotPath })`), size-checked (`<= 64 MB`), decoded via `src/core/png-codec.ts` (CRC32 + zip-bomb + 40M pixel caps), and verified against `window.frameLocalPt`, `scaleFactor`, and `screenshot.physicalSizePx`.
3. **Defense-in-depth input privacy**:
   - `AXSecureTextField` (by role or subrole) is redacted unconditionally, even if a payload supplies a raw `value` or the caller passes `redactInputValues: false`.
   - Editable inputs (`AXTextField`, `AXTextArea`, `AXComboBox`, `AXSearchField`) are redacted by default (`redactInputValues: true`).
4. **Explicit target & read-only OS permissions**:
   - `captureMacOSWindow` rejects calls without `pid`, `bundleId`, or `windowId` before spawning the helper.
   - `checkMacOSCapturePermissions` invokes `check-permissions --compact` and never prompts or mutates Accessibility or Screen Recording permissions.

## 3. Coordinate Space, Clipping, Multi-Scale, and Evidence Mapping

- **Window-local coordinates**: Every `VisualAtom.rect` uses `clippedLocalPt` (default) or `frameLocalPt` (`geometryRectMode: 'unclipped'`) in logical `pt` relative to the target window's `(0, 0)` origin, even when the window lives on a secondary monitor with negative global coordinates.
- **Clipping -> core rules**: Any node with `isClippedByWindow: true` records exact edge overflow distances (`> 0.5pt`) in `snapshot.macos.clippedNodes` and emits a `silent-clip` entry in `snapshot.pageMeta.containerOverflows` so `analyzeDomLayoutRules` surfaces `content-clipped-or-overflow` automatically.
- **Multi-scale Retina**: `scaleFactor` and integer `screenSizePx` are resolved from the validated explicit PNG when present, or from `screenshot.scaleFactor` / `window.coordinateSpace.scaleFactor` / `screenshot.physicalSizePx` in geometry-only mode.
- **Context propagation**:
  - `inTitlebar` -> `VisualAtom.inPageHeader = true`, `regionId = 'region-titlebar'`
  - `inToolbar || inNavigation` -> `VisualAtom.inNavContainer = true`
  - Docked sidebar `AXList` / `AXOutline` -> `pageMeta.hasDockedSidebar = true` and `inAsideContainer = true` on list rows
- **Degradation & truncation evidence**:
  - `status === 'degraded'` (e.g., Accessibility granted, Screen Recording denied) returns `{ ok: true, degraded: true, snapshot }` with full AX geometry, `rawScreenshotPng: undefined`, `deviceInfo.screenshotError` populated from `screenshot.failureReason`, and `snapshot.macos.permissions` / `warnings` preserved.
  - `status === 'error'` (e.g., `ax_permission_denied`) throws `MacOSCaptureAdapterError` in `buildMacOSSnapshot` or returns `{ ok: false, error, permissions, response, warnings }` in `adaptMacOSCaptureResponse` / `captureMacOSWindow`.
  - Truncated trees preserve `truncation.reason` (`max_nodes` | `max_depth` | `timeout`), pruned counts, `maxDepthReached`, `adapterAtomsTruncated`, and `tree_truncated` warnings.

## 4. Public API for Downstream SDK / CLI / MCP Integration

| Export | Purpose |
| --- | --- |
| `parseMacOSCaptureResponse(raw, options?)` | Strict bounded parser for Protocol `1.0.0` JSON string, `Buffer`, or object. |
| `extractMacOSAtoms(response, options?)` | Pure mapper producing `{ atoms, clippedNodes, pageMeta, adapterRedactedNodeCount, adapterAtomsTruncated, virtualItemsSampled }`. |
| `validateExplicitMacOSScreenshotPng(png, response)` | Validates caller-supplied PNG bytes, CRC32, dimensions, and logical scale factor. |
| `buildMacOSSnapshot(response, options?)` | Builds `MacOSCaptureSnapshot`; throws `MacOSCaptureAdapterError` on `status: 'error'` or invalid PNG. |
| `adaptMacOSCaptureResponse(input, options?)` | Non-throwing parse + adapt returning discriminated `MacOSAdaptResult` (recommended for CLI / MCP). |
| `loadMacOSOfflineSnapshot(options)` | Bounded offline loader (`captureJsonPath` + optional explicit `screenshotPath`). |
| `getMacOSCaptureHelperVersion(options?)` | Queries `ui-caliper-macos-capture version --compact`. |
| `checkMacOSCapturePermissions(options?)` | Read-only `check-permissions --compact` query for `doctor` / MCP diagnostics. |
| `captureMacOSWindow(options)` | Safe live single-window capture returning `MacOSAdaptResult` (manages private temp PNG lifecycle). |
| `captureMacOSWindowSnapshot(options)` | Throwing convenience wrapper around `captureMacOSWindow`. |

### Example: Downstream Offline & Core Analysis Wiring

```ts
import { loadMacOSOfflineSnapshot } from './src/adapters/macos/index.js';
import { analyzeDomLayoutRules } from './src/core/dom-rules.js';
import { analyzeRailGrid } from './src/core/rails.js';

const snapshot = await loadMacOSOfflineSnapshot({
  captureJsonPath: 'test/fixtures/macos-capture/multi-display-negative-coords.json',
  // screenshotPath is optional and must be explicitly supplied by the caller
});

const railAnalysis = analyzeRailGrid(snapshot.atoms, snapshot.viewport);
const domAnalysis = analyzeDomLayoutRules(snapshot.atoms, snapshot.viewport, snapshot.pageMeta, {
  unit: snapshot.unit,
  lang: 'en',
});
```

### Example: Downstream Live CLI / MCP Wiring

```ts
import { captureMacOSWindow, checkMacOSCapturePermissions } from './src/adapters/macos/index.js';

const perms = await checkMacOSCapturePermissions({ binaryPath });
if (!perms.permissions.accessibility) {
  // Report actionable ax_permission_denied guidance without prompting OS dialogs
}

const result = await captureMacOSWindow({
  binaryPath,
  pid: targetPid,
  windowId: targetWindowId,
  geometryOnly: !perms.permissions.screenRecording,
});

if (!result.ok) {
  // Structured result.error.code, result.permissions, result.warnings
} else {
  // result.snapshot (platform: 'macos', unit: 'pt'), result.degraded
}
```
