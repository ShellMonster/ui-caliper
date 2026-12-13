# Offline Native Cross-State Regression Matrix

## Scope and Evidence Boundary

All 16 fixture files under [test/fixtures/native-states/](../test/fixtures/native-states/) are **offline, anonymous, manually reconstructed** Android UIAutomator XML and iOS WDA/idb JSON trees. No physical device, emulator, simulator, or live ADB/WDA/idb session was used to generate them, and no real app text or account data is included.

The regression suite in [test/native-state-matrix.test.ts](../test/native-state-matrix.test.ts) exercises only the public adapter and pipeline entrypoints exported by `src/index.ts`:

- `parseAndroidUiAutomatorXml`, `parseAndroidLayersFromXml`, `loadAndroidDumpSnapshots`
- `parseIosAccessibilityTree`, `parseIosLayersFromTree`, `loadIosDumpSnapshots`
- `analyzeAtomsAndOptical`, `scanMobileTarget`

Every scenario pairs a clean baseline with one or more geometrically injected faults whose expected subject, anchor, rule, delta, unit (`dp` or `pt`), and direction are derived directly from the input coordinates and injected offsets.

## Offline Execution

```sh
pnpm exec vitest run test/native-state-matrix.test.ts
```

## Paired State Matrix

| # | State Dimension | Android Fixture (UIAutomator XML) | iOS Fixture (WDA / idb JSON) | Clean Control Invariants | Injected Faults & Derived Ground Truth |
| --- | --- | --- | --- | --- | --- |
| 1 | Compose / SwiftUI semantic merging | [compose-semantic-merge.android.xml](../test/fixtures/native-states/compose-semantic-merge.android.xml) (`2.75 px/dp`) | [swiftui-semantic-merge.ios.idb.json](../test/fixtures/native-states/swiftui-semantic-merge.ios.idb.json) (idb JSON) | One control atom per merged row; 0 `x-rail-left-drift`, `element-overlap`, `element-crowded`, `touch-target-too-small`. | `+8 dp/pt` left shift on row 2 → `x-rail-left-drift` (`axis: 'x'`, `deltaPx: 8`); row 3 moved up `24 dp/pt` → `element-overlap` (`deltaPx: 8`, `unit: dp/pt`). |
| 2 | Clickable parent-child | [clickable-parent-child.android.xml](../test/fixtures/native-states/clickable-parent-child.android.xml) (`2.625 px/dp`) | [clickable-parent-child.ios.wda.json](../test/fixtures/native-states/clickable-parent-child.ios.wda.json) (WDA JSON) | `ancestorAtomIds` links `CardView`/`Cell` and nested `Button`s; Android clickable `ViewGroup` defers to inner clickable `Button`s; 0 false parent-child overlap. | Shift `"Share"` left into `"Edit"` by `8 dp/pt` → `element-overlap` (`anchor: "Edit"`, `subject: "Share"`, `deltaPx: 8`, `unit: dp/pt`). |
| 3 | Decorative, hidden, and disabled children | [decorative-children.android.xml](../test/fixtures/native-states/decorative-children.android.xml) (`3 px/dp`) | [decorative-children.ios.wda.json](../test/fixtures/native-states/decorative-children.ios.wda.json) (WDA JSON) | Hairlines (`1 px/pt`), decorative `ImageView`/`Image`, `visible-to-user="false"` / `visible: false`, `enabled: false`, and home-indicator slivers are ignored; 0 false positives. | Shift `"Confirm"` into `"Cancel"` → `element-overlap` (`deltaPx: 8`, `unit: dp/pt`); shrink `"Cancel"` height to `36 dp/pt` → `touch-target-too-small` (`deltaPx: -12 dp` / `-8 pt`). |
| 4 | RTL, CJK+EN long text, and large font (`60 dp/pt`) | [rtl-long-text-large-font.android.xml](../test/fixtures/native-states/rtl-long-text-large-font.android.xml) (`3 px/dp`) | [rtl-long-text-large-font.ios.wda.json](../test/fixtures/native-states/rtl-long-text-large-font.ios.wda.json) (WDA JSON) | Right-aligned RTL rails (`XR`) clean; `Toolbar`/`NavigationBar` bilingual heading and back control in nav container; left-anchored menu inside viewport. | Shift row 2 left by `6 dp/pt` → `x-rail-right-drift` (`axis: 'x'`, `deltaPx: -6`); shift menu past left edge by `10 dp/pt` → `popover-viewport-overflow` (`direction: 'left'`, `deltaPx: 10`, `unit: dp/pt`). |
| 5 | Scroll recycling & duplicate offline frames | [scroll-recycled-list.android.xml](../test/fixtures/native-states/scroll-recycled-list.android.xml) (`2 px/dp`) | [scroll-recycled-list.ios.idb.json](../test/fixtures/native-states/scroll-recycled-list.ios.idb.json) (idb JSON) | Off-screen rows pruned (`prunedSubtrees >= 5`), `maxRowsPerList` caps sampled rows (`virtualItemsSampled === 19`), duplicate `resource-id`/`AXUniqueId` rows retain unique `id`/`regionId`; duplicate frame replay via `scanMobileTarget` is identical. | Shift recycled `Row 3` into `Row 2` by `6 dp/pt` → `element-overlap` (`anchor: "Row 2"`, `subject: "Row 3"`, `deltaPx: 6`, `unit: dp/pt`). |
| 6 | Soft keyboard pruning & nested/anchored overlays | [keyboard-and-overlays.android.xml](../test/fixtures/native-states/keyboard-and-overlays.android.xml) (`3 px/dp`) | [keyboard-and-overlays.ios.wda.json](../test/fixtures/native-states/keyboard-and-overlays.ios.wda.json) (WDA JSON) | IME (`com.google.android.inputmethod.latin`) and `XCUIElementTypeKeyboard` pruned (not split as overlay, 0 key false positives); `base` / `sheet` / nested `menu` or `popover` strictly disjoint; structural same-frame iOS `Popover` wrapper deduplicated. | Via `scanMobileTarget` `extraLayers` with `triggerRect`: clean menu = 0 popover findings; `+5 dp/pt` drift → `popover-anchor-misalign` (`axis: 'x'`, `deltaPx: 5`); `8 dp/pt` trigger overlap → `popover-anchor-gap` (`kind: 'overlap'`, `direction: 'vertical'`); `14 dp/pt` bottom clip → `popover-viewport-overflow` (`direction: 'bottom'`). |
| 7 | Portrait & landscape orientation | [landscape-split.android.xml](../test/fixtures/native-states/landscape-split.android.xml) (`2.625 px/dp`, `rotation="1"`) | [landscape-split.ios.wda.json](../test/fixtures/native-states/landscape-split.ios.wda.json) (WDA JSON, `852 × 393 pt`) | Landscape viewport inferred without axis swap (`914.29 × 411.43 dp` / `852 × 393 pt`); `Toolbar`/`NavigationBar` back button exempted from top safe area; menu inside bounds. | Push menu past bottom edge by `8 dp/pt` → `popover-viewport-overflow` (`direction: 'bottom'`, `deltaPx: 8`); move `"Details"` into `32 dp/pt` top safe area (`top: 16`) → `safe-area-violation` (`deltaPx: -16`, `direction: 'top'`, `unit: dp/pt`). |
| 8 | Non-integer densities & scale factors | [fractional-density.android.xml](../test/fixtures/native-states/fractional-density.android.xml) (`2.75 px/dp`, 440 dpi) | [fractional-scale.ios.idb.json](../test/fixtures/native-states/fractional-scale.ios.idb.json) (`414 × 736 pt` + `1080 × 1920 px` PNG → `2.61x`) | Android preserves exact `2.75x` `screenSizePx` and `48 dp` (`132 px`) boundary; iOS infers `2.61x` PNG scale while preserving fractional `pt` (`16.33`, `120.67`) and `44 pt` boundary. | Shrink `"Secondary"` height to `40 dp` (`110 px`) / `36 pt` → `touch-target-too-small` (`subject: "Secondary"`, `deltaPx: -8`, `unit: dp/pt`). |

## Design Boundary Notes

- **IME / Soft Keyboard**: Both adapters intentionally prune system IME windows (`com.android.inputmethod.*` / `keyboard` / `gboard` on Android; `XCUIElementTypeKeyboard` / `Key` on iOS) so keyboard keys do not generate false-positive overlap or touch-target warnings. Detecting keyboard-over-input occlusion is currently out of scope for the static tree adapters.

## Unresolved Adapter Gaps (Coordinator Dispatch Checklist)

The gaps below are encoded as executable `it.fails(...)` reproducers in [test/native-state-matrix.test.ts](../test/native-state-matrix.test.ts) asserting true ground truth (never encoding buggy output as passing). When a fix lands in `src/adapters/`, promote the corresponding `it.fails` to `it`.

| ID | Platform | Current Adapter Cause | Observable Miss | Executable Reproducer |
| --- | --- | --- | --- | --- |
| `GAP-1` | Android & iOS | `Button` height is hard-capped at `68 dp` (`src/adapters/android/index.ts:653`) and `68 pt` (`src/adapters/ios/index.ts:537`). | Multi-line wrapped buttons under Android 1.5x–2.0x Font Scale or iOS Dynamic Type AX1–AX5 (e.g. `76 dp/pt`) are dropped, so a `10 dp/pt` overlap with a sibling button emits 0 findings. | `GAP-1 (Android)` & `GAP-1 (iOS)` |
| `GAP-2` | Android | Generic clickable `ViewGroup`/`View` extraction caps width at `vw * 0.94` (`src/adapters/android/index.ts:690`). | Full-bleed Jetpack Compose clickable list rows or full-width CTA bars (`100%` viewport width, `48 dp` height) are dropped, so an `8 dp` vertical overlap between rows emits 0 findings. | `GAP-2 (Android)` |
| `GAP-3` | Android & iOS | Header `TextView` caps length at `40` chars (`src/adapters/android/index.ts:722`); iOS `StaticText` caps length at `36` chars and width at `260 pt` (`src/adapters/ios/index.ts:555,559`). | Long bilingual or localized `Toolbar`/`NavigationBar` titles on wide or landscape screens are dropped from `atoms`. | `GAP-3 (Android & iOS)` |
| `GAP-4` | Android | Clickable parent `ViewGroup` is skipped when `hasNestedInteractive` is true (`src/adapters/android/index.ts:696`), while a child clickable `ImageView` requires `rect.width >= 28` (`src/adapters/android/index.ts:689`). | A clickable row containing a small `20 × 20 dp` clickable `ImageView` icon drops **both** parent and child, completely missing `touch-target-too-small` (`deltaPx: -28 dp`). | `GAP-4 (Android)` |
