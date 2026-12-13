# Capture Evidence & Runtime Coverage Contract

This document defines the shared cross-platform contract for geometry bounds, safe-area evidence, optical occlusions, macOS platform semantics, and runtime coverage reporting in `ui-caliper`.

## 1. Bounds Semantics & Provenance (`VisualAtom`)

All coordinates are in same-layer viewport logical units (`px` on Web, `pt` on iOS/macOS, `dp` on Android).

| Field | Semantics | Consumer Rules |
| --- | --- | --- |
| `rect` (required) | Canonical **layout bounds** | Rail alignment, sibling gaps, card padding, parent overflow, `element-overlap` (with OBB/SAT), fallback when specialized bounds are omitted |
| `visualRect` (optional) | Painted / rendered **visual bounds** (e.g. visual pill inside expanded hit-slop, or chrome extending beyond layout box) | `element-crowded` (clipped by `visibleRect` when both exist and intersect; also evaluated when layout bounds have sub-threshold overlap `ox > 0` and visual gap is in `[0, 2)`, while preserving legacy `ox <= 0` behavior when no explicit visual bounds are provided); R-Tree coarse filter uses `union(rect, visualRect)` so neither layout overlaps nor visual crowding pairs are missed |
| `hitRect` (optional) | Interactive **hit / touch target bounds** (e.g. iOS 44pt expanded hit area, Android `TouchDelegate`) | `touch-target-too-small` (iOS/Android only; falls back to `rect` when omitted) |
| `visibleRect` (optional) | Clipped **visible bounds** within viewport or scroll/clip ancestors | Optical occlusion intersection (`visibleRect` -> `visualRect` -> `rect`), visual crowding clipping |
| `opticalMetrics.inkRect` | Pixel-measured tight glyph ink bounds (existing) | Optical centering and icon-text checks |
| `boundsEvidence` (optional) | Per-bound provenance (`layout`, `visual`, `hit`, `visible`) | Surfaced in `SpacingAnnotation.evidenceSource` without fabricating unprovided sources |

Allowed `GeometryEvidenceSource` values:
`'dom-layout' | 'dom-paint' | 'accessibility-tree' | 'native-view' | 'window-insets' | 'pixel-refined' | 'explicit-config' | 'heuristic-default'`.

## 2. Platform & Unit Defaults (`PlatformKind`)

`PlatformKind` supports `'web' | 'ios' | 'android' | 'macos'`.

- Default unit: `'px'` (`web`), `'pt'` (`ios`, `macos`), `'dp'` (`android`).
- Mobile-only rules (`safe-area-violation`, `touch-target-too-small`) activate **strictly** on `'ios'` and `'android'`. `'macos'` is a desktop platform and never inherits mobile touch-target or mobile safe-area rules.
- Conflicting platforms between `input.platform` (or `snapshot.platform`) and `spacingOptions.platform` are rejected with `RangeError` so execution and `coverage.geometry.mobileRulesApplicable` never disagree.

## 3. Safe-Area Priority & Inferred vs Measured Evidence

`CaptureSnapshot.safeArea` carries `{ insets: SafeAreaInsets, source: 'window-insets' | 'accessibility-tree' | 'heuristic-default' }`.

Per-edge resolution priority (mobile `'ios'` / `'android'` only):
1. `spacingOptions.safeAreaInsets` (`source: 'explicit-config'`, `confirmed: true`)
2. `analyzerOptions.safeAreaInsets` (`source: 'explicit-config'`, `confirmed: true`)
3. `snapshot.safeArea.insets` (`source: snapshot.safeArea.source`, `confirmed: source !== 'heuristic-default'`)
4. Heuristic platform defaults (`source: 'heuristic-default'`, `confirmed: false`):
   - iOS: `top = viewport.height >= 780 ? 47 : 20`, `bottom = viewport.height >= 780 ? 34 : 0`
   - Android: `top = 24`, `bottom = 16`

When a heuristic default triggers `safe-area-violation`, `spacingMetrics.isInferred` is `true`, `spacingMetrics.evidenceSource` is `'heuristic-default'`, and the diagnostic message explicitly marks it as an unmeasured fallback.

All four edges (`top`, `bottom`, `left`, `right`) are enforced on `'ios'` and `'android'` whenever their resolved inset is `> 0`:
- `top` / `bottom` emit `spacingMetrics.direction` `'top' | 'bottom'` and `safeAreaLineY`.
- `left` / `right` emit `spacingMetrics.direction` `'left' | 'right'` and `safeAreaLineX`.
- Navigation bar shells and their descendant controls (`inNavContainer: true` or nav container tag/ancestor) are exempted across all four edges.

## 4. Optical Occlusions (`CaptureSnapshot.opticalOcclusions`)

`CaptureSnapshot.opticalOcclusions?: readonly BoxRect[]` lists same-layer viewport logical rectangles of foreground overlays/sheets/popovers that cover pixels in this layer's screenshot (hard cap: `MAX_OPTICAL_OCCLUSIONS = 256`).

- **Optical pixel rules**: Eligible controls and surface-boundary cards (`checkSurfaceBoundary !== false`) whose resolved visible bounds (`visibleRect ?? visualRect ?? rect`) intersect any occlusion rect (`overlap >= 0.5` in both axes) are excluded from pixel optical measurement. Exact `O(M log M)` sweep-line union area classifies each skip on the **unrounded** ratio (`rawRatio > 0` is occluded; `rawRatio >= 0.99` is `'occluded-full'`, otherwise `'occluded-partial'`), while reporting `occludedRatio` rounded to 4 decimals.
- **No-screenshot / disabled posture**: When `decodedScreenshot` is absent or `checkPillOptical === false`, occlusion computation is skipped (`skippedOccluded: 0`, `occludedAtoms: []`) while input validation (`opticalOcclusions`, bounds, `iconTextHint`) still runs.
- **Geometry & collision preservation**: Occluded controls still participate in rails, spacing, `element-overlap`, `element-crowded`, `safe-area-violation`, and `touch-target-too-small`. Heading `element-overlap` findings whose intersection ROI is occluded are **not** suppressed by `hasVisualOverlapInk`.
- **Boundary validation**: All public entrypoints (`analyzeRailGrid`, `analyzeSpacingAndGeometry`, `analyzeAtomsAndOptical`, `resolveSafeAreaInsets`, `evaluateOpticalOcclusion`, `analyzeCaptureSnapshot`) reject non-finite numbers, inconsistent `BoxRect` coordinates, invalid platforms, conflicting `spacingOptions.platform`, and `opticalOcclusions.length > 256` with `RangeError` / `TypeError`. `iconTextHint` on occluded atoms is still validated.

## 5. Runtime Coverage (`RailGridAnalysis.coverage`)

`analyzeAtomsAndOptical` populates `analysis.coverage` (`AnalysisCoverage`):
- `completeCoverageClaimed: false` — runtime stats only report executed checks and never claim full defect coverage without human ground-truth annotations.
- `atoms`: `{ collected, retained, truncated }`
- `bounds`: `{ withVisualRect, withHitRect, withVisibleRect }`
- `geometry`: `{ railsExecuted, spacingExecuted, domRulesExecuted, mobileRulesApplicable, truncated }`
- `safeArea`: `{ applicable, status, top?, bottom?, left?, right? }` where `status` is `'measured' | 'configured' | 'inferred-default' | 'mixed' | 'not-applicable'`. Unexecuted spacing rules report `status: 'not-applicable'`.
- `optical`: `{ executed, disabledReason?, eligible, skippedOccluded, skippedTruncated, evaluable, evaluated, insufficientEvidence, occludedAtoms }`, derived directly from actual execution of both optical tracks — controls (`maxPillsChecked`, default 120) and cards (`MAX_SURFACE_CARDS_CHECKED = 60` when `checkSurfaceBoundary !== false`) — with independent budgets and per-atom deduplication so `eligible === skippedOccluded + skippedTruncated + evaluable` and `evaluable === evaluated + insufficientEvidence` when `executed === true`.

## 6. Integration Points for Other Agents

- **Android / iOS Adapters (`src/adapters/android/`, `src/adapters/ios/`, `src/adapters/mobile.ts`)**:
  - Populate `CaptureSnapshot.safeArea` from real window/display insets (`source: 'window-insets'`) or accessibility system bars (`source: 'accessibility-tree'`).
  - Populate `CaptureSnapshot.opticalOcclusions` on base/parent layers with the logical `surfaceRect`s of foreground popovers/dialogs/sheets extracted from the same frame.
  - Populate `VisualAtom.hitRect` / `visualRect` / `visibleRect` + `boundsEvidence` when native view/accessibility trees expose distinct bounds.
- **macOS Adapter**:
  - Emit `CaptureSnapshot` with `platform: 'macos'`, `unit: 'pt'`, and logical window coordinates; mobile touch/safe-area rules are automatically disabled in core.
- **Report & UI (`src/report/html-report.ts`, `src/report/finding-evidence.ts`)**:
  - Map `platform === 'macos'` to a `'macOS'` display badge.
  - Render `analysis.coverage` (atoms collected/retained/truncated, optical eligible/evaluable/evaluated/occluded/truncated, safe-area `status` & `confirmed` vs `isInferred`) without presenting `inferred-default` or unexecuted stages as measured results.
