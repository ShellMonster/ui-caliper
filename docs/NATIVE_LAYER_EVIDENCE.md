# Native Shared-Screenshot Layer Occlusion Evidence

## Problem and Reproduction

When `loadAndroidDumpSnapshots`, `captureAndroidDeviceSnapshots`, `loadIosDumpSnapshots`, or `captureIosDeviceSnapshots` splits a single native tree dump into isolated layers (`base` plus one or more detected overlays), every layer snapshot receives the same composited `rawScreenshotPng`.

Before core optical analysis knows which regions are painted over by higher layers, a base-layer control located behind an overlay reads the overlay's pixels from the shared PNG.

Offline reproduction in `test/native-layer-evidence.test.ts`:

- **Android (`density = 3`, `dp`)**: A `FrameLayout` base button (`BaseBehind`) and a `PopupWindow$PopupDecorView` item (`PopupItem`) share `[30, 156, 180, 192]dp`. On a synthetic composited PNG where the popup paints an off-center pill at that rect, `measurePillOpticalInImage` returns identical `pillRect`, `inkRect`, `asymmetry`, and `contrastRatio` for both atoms, and `analyzePillOpticalAlignment` flags `BaseBehind` using the popup's pixels.
- **iOS (`scaleFactor = 3`, `pt`)**: A base `Button` (`BaseBehind`) and an `XCUIElementTypePopover > MenuItem` (`PopupItem`) share `[32, 176, 182, 212]pt`. Both atoms yield identical `pillRect`, `inkRect`, and `asymmetry` from the shared PNG, and `analyzePillOpticalAlignment` flags `BaseBehind`.

## Parallel Contract

This adapter increment populates `CaptureSnapshot.opticalOcclusions?: readonly BoxRect[]` in viewport logical coordinates (`dp` for Android, `pt` for iOS) while leaving `src/core/` untouched:

- `src/adapters/native-layer-occlusions.ts` augments `CaptureSnapshot` via TypeScript `declare module '../core/types.js'` without adding parallel public types or `any` casts, and the mobile/Android/iOS adapter entrypoints keep a side-effect import so `dist/index.d.ts` exposes `CaptureSnapshot['opticalOcclusions']` to external SDK consumers.
- When the parallel core PR adds the identical `readonly opticalOcclusions?: readonly BoxRect[]` property to `CaptureSnapshot` in `src/core/types.ts`, TypeScript interface merging accepts both declarations without conflict.
- Original `rawScreenshotPng` buffers are never modified, and no site-specific special cases or geometric rule relaxations are introduced.

## Proven Stacking Rules and Conservative Limitations

`computeSharedFrameOpticalOcclusions` only emits an occlusion rect for candidate layer `B` over target layer `A` when the frame has a shared screenshot (`rawScreenshotPng !== undefined`), more than one layer exists, and stacking is structurally proven:

1. **Ancestor-descendant nesting (Android & iOS)**: An overlay nested inside `base` or inside an outer overlay (for example Android `AlertDialog > DropDownListView`, `BottomSheet > DropDownListView`, or iOS `Sheet > Popover > Menu`) paints above all of its ancestor layers.
2. **Android explicit overlay window elevation**: A secondary top-level Android window with explicit overlay semantics (`PopupWindow`, `PopupDecorView`, `DropDownListView`, `AlertDialog`, `BottomSheet`, or matching overlay `resource-id`)—or an explicit overlay extracted inside a plain secondary container window—paints above `mainRoot` (`base`) and above any overlay embedded inside `mainRoot`. Plain secondary roots (for example two same-size `FrameLayout` roots with no overlay semantics) have no proven z-order and never occlude `base` regardless of XML order.
3. **Viewport clamping and subsumption**: Occlusion rects are clamped to `[0, viewport.width] × [0, viewport.height]` in logical units (`dp` / `pt`). Offscreen-only overlays contribute no rect. Exact duplicates and rects strictly contained inside another occlusion rect for the same layer are pruned. Unclamped `layer.anchor.surfaceRect` values remain intact for `popover-viewport-overflow`.
4. **Missing root frame fallback**: If an overlay root omits bounds/frame (for example a frameless iOS `XCUIElementTypePopover`), its occlusions use only the individual extracted atom rects (clamped and subsumption-pruned), never a union bounding box that would fill unobserved gaps between disjoint controls.

### Conservative Limitations

- **Unordered sibling overlays**: UIAutomator XML and iOS WDA/idb accessibility dumps do not expose reliable z-order or `windowLevel` between sibling overlays (two sibling embedded overlays, two sibling Android secondary windows, or two sibling iOS overlays under `Application` or sibling `XCUIElementTypeWindow`s). Siblings are never assumed to stack in document or collection order, so neither adds the other to `opticalOcclusions`.
- **Translucent backdrops / scrims**: Full-screen dimming scrims painted outside an overlay's reported `surfaceRect` are not reliably represented as distinct geometry in native accessibility trees and are not guessed from site heuristics.

## Shared-Frame Scoping

- `opticalOcclusions` is omitted (`undefined`) when `rawScreenshotPng` is absent (offline tree-only dumps or live screenshot failure), when `splitDetectedLayers: false`, on single-layer frames, and on topmost layers with no proven occluders.
- In `scanMobileTarget`, `extraLayers` are loaded as independent frames with their own `treePath` and optional `screenshotPath`. Independent screenshots or missing screenshots in `extraLayers` never add occlusions to the primary frame or to other `extraLayers`.

## Offline Evidence Matrix (`test/native-layer-evidence.test.ts`)

| Scenario | Platform | Verified Behavior |
| --- | --- | --- |
| Same-coordinate pixel contamination reproduction | Android, iOS | Base & overlay read identical `pillRect`/`inkRect`/`asymmetry`; base emits `opticalOcclusions`; raw PNG bytes unchanged |
| Full, partial, and disjoint base controls | Android, iOS | Exact logical `opticalOcclusions` contains full control, intersects partial control, disjoint from unoccluded control |
| Nested overlays & subsumption | Android, iOS | Outer overlay gets inner overlay rect; protruding child kept on base; strictly contained child subsumed |
| Android window elevation vs embedded overlay | Android | Separate `PopupWindow` occludes embedded `BottomSheet`, not vice versa |
| Unordered sibling overlays | Android, iOS | Base gets all siblings; siblings do not occlude each other (`undefined`) |
| Fractional scaling & viewport clamping | Android (`2.625x`), iOS (`2.5x`) | Exact `round2` logical coordinates, viewport-clamped occlusions, unclamped `anchor.surfaceRect` preserved |
| Missing overlay root frame fallback | iOS, Android | Emits individual observed atom rects without bridging unobserved gaps between disjoint controls |
| Missing screenshot / failed live shot / `splitDetectedLayers: false` | Android, iOS | `opticalOcclusions` is `undefined` on all snapshots |
| Multi-frame `extraLayers` (independent PNG & no PNG) | Android, iOS | Zero cross-frame occlusion leakage; `popover-anchor-misalign` preserved without relaxation |

## Pending End-to-End Core Integration

The following end-to-end assertions cannot be verified on this adapter-only branch and must be validated once merged with the core PR that consumes `CaptureSnapshot.opticalOcclusions`:

1. Suppression of false-positive optical findings (`pill-text-vertical-asymmetry`, `low-contrast-text`, `field-text-optical-drift`, etc.) on base-layer and outer-overlay controls covered by `opticalOcclusions`.
2. Preservation of genuine optical findings on disjoint (unoccluded) base controls and on topmost overlay controls within the same shared screenshot.
3. Policy behavior for partially occluded controls (skip vs clipped-pixel handling) and any report-level optical skip diagnostics emitted by `src/core/pipeline.ts` and `src/runtime/node-pipeline.ts`.
