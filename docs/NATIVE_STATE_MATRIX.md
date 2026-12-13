# Offline Native Cross-State Regression Matrix

## Scope and Evidence Boundary

All 16 fixture files under [test/fixtures/native-states/](../test/fixtures/native-states/) are **offline, anonymous, manually reconstructed** Android UIAutomator XML and iOS WDA/idb JSON trees. No physical device, emulator, simulator, or live ADB/WDA/idb session was used to generate them, and no real app text or account data is included.

The regression suite in [test/native-state-matrix.test.ts](../test/native-state-matrix.test.ts) exercises only the public adapter and pipeline entrypoints exported by `src/index.ts`:

- `parseAndroidUiAutomatorXml`, `parseAndroidLayersFromXml`, `loadAndroidDumpSnapshots`
- `parseIosAccessibilityTree`, `parseIosLayersFromTree`, `loadIosDumpSnapshots`
- `analyzeAtomsAndOptical`, `scanMobileTarget`

Every scenario pairs a clean baseline (asserting `0` findings across all rules) with one or more geometrically injected faults whose **complete allowed finding multiset**—rule, axis, subject, anchor, delta, unit (`dp` or `pt`), and direction, including geometrically valid companion findings—is derived directly from the input coordinates and injected offsets. Any missing, duplicated, or unexpected extra finding (such as a spurious `element-crowded`) fails the test.

## Offline Execution

Default regression matrix (16 active paired tests; 7 unresolved gap tests clearly marked skipped/pending acceptance, never `it.fails`):

```sh
pnpm exec vitest run test/native-state-matrix.test.ts
```

Run the unresolved adapter gap reproducers as normal assertions (expected to fail on the current baseline until the corresponding adapter fixes land):

```sh
UI_CALIPER_RUN_UNRESOLVED_GAPS=1 pnpm exec vitest run test/native-state-matrix.test.ts -t "Unresolved adapter gaps"
```

When the corresponding Android/iOS adapter fixes are integrated, remove the `UI_CALIPER_RUN_UNRESOLVED_GAPS` gate in [test/native-state-matrix.test.ts](../test/native-state-matrix.test.ts) so all 7 gap tests run as default normal tests.

## Paired State Matrix

| # | State Dimension | Android Fixture (UIAutomator XML) | iOS Fixture (WDA / idb JSON) | Clean Control Invariants | Injected Faults & Derived Ground-Truth Multiset |
| --- | --- | --- | --- | --- | --- |
| 1 | Compose / SwiftUI semantic merging | [compose-semantic-merge.android.xml](../test/fixtures/native-states/compose-semantic-merge.android.xml) (`2.75 px/dp`) | [swiftui-semantic-merge.ios.idb.json](../test/fixtures/native-states/swiftui-semantic-merge.ios.idb.json) (idb JSON) | One control atom per merged row; exact `[]` findings. | `+8 dp/pt` horizontal shift on row 2 → exact multiset `{ x-rail-left-drift (+8), x-rail-right-drift (+8), viewport-margin-asymmetry (+7.27 dp / +8 pt) }`; row 3 (with synced Android subtree) moved up `24 dp/pt` → exact `{ element-overlap (deltaPx: 8, unit: dp/pt) }`. |
| 2 | Clickable parent-child | [clickable-parent-child.android.xml](../test/fixtures/native-states/clickable-parent-child.android.xml) (`2.625 px/dp`) | [clickable-parent-child.ios.wda.json](../test/fixtures/native-states/clickable-parent-child.ios.wda.json) (WDA JSON) | `ancestorAtomIds` links `CardView`/`Cell` and nested `Button`s; Android clickable `ViewGroup` defers to inner clickable `Button`s; exact `[]` findings. | Shift `"Share"` left into `"Edit"` by `8 dp/pt` → exact `{ element-overlap (anchor: "Edit", subject: "Share", deltaPx: 8, unit: dp/pt) }`. |
| 3 | Decorative, hidden, and disabled children | [decorative-children.android.xml](../test/fixtures/native-states/decorative-children.android.xml) (`3 px/dp`) | [decorative-children.ios.wda.json](../test/fixtures/native-states/decorative-children.ios.wda.json) (WDA JSON) | Hairlines (`1 px/pt`), decorative `ImageView`/`Image`, `visible-to-user="false"` / `visible: false`, `enabled: false`, and home-indicator slivers are ignored; exact `[]` findings. | Shift `"Confirm"` into `"Cancel"` → exact `{ element-overlap (deltaPx: 8, unit: dp/pt) }`; shrink `"Cancel"` height to `36 dp/pt` → exact `{ touch-target-too-small (-12 dp / -8 pt), y-rail-row-misalign (+12 dp/pt) }`. |
| 4 | RTL, CJK+EN long text, and large font (`60 dp/pt`) | [rtl-long-text-large-font.android.xml](../test/fixtures/native-states/rtl-long-text-large-font.android.xml) (`3 px/dp`) | [rtl-long-text-large-font.ios.wda.json](../test/fixtures/native-states/rtl-long-text-large-font.ios.wda.json) (WDA JSON) | Right-aligned RTL rails (`XR`) clean; `Toolbar`/`NavigationBar` bilingual heading and back control in nav container; left-anchored menu bounds verified; exact `[]` findings on base and menu. | Shift row 2 left by `6 dp/pt` → exact `{ x-rail-right-drift (deltaPx: -6) }`; shift menu and its child items past left edge by `10 dp/pt` → exact `{ popover-viewport-overflow (direction: 'left', deltaPx: 10, unit: dp/pt) }`. |
| 5 | Scroll recycling & duplicate offline frames | [scroll-recycled-list.android.xml](../test/fixtures/native-states/scroll-recycled-list.android.xml) (`2 px/dp`) | [scroll-recycled-list.ios.idb.json](../test/fixtures/native-states/scroll-recycled-list.ios.idb.json) (idb JSON) | Off-screen rows pruned (`prunedSubtrees >= 5`), `maxRowsPerList` caps sampled rows (`virtualItemsSampled === 19`), duplicate `resource-id`/`AXUniqueId` rows retain unique `id`/`regionId`; duplicate frame replay via `scanMobileTarget` is identical with `[]` findings. | Shift recycled `Row 3` into `Row 2` by `6 dp/pt` → exact `{ element-overlap (anchor: "Row 2", subject: "Row 3", deltaPx: 6, unit: dp/pt) }`. |
| 6 | Soft keyboard pruning & nested/anchored overlays | [keyboard-and-overlays.android.xml](../test/fixtures/native-states/keyboard-and-overlays.android.xml) (`3 px/dp`) | [keyboard-and-overlays.ios.wda.json](../test/fixtures/native-states/keyboard-and-overlays.ios.wda.json) (WDA JSON) | IME (`com.google.android.inputmethod.latin`) and `XCUIElementTypeKeyboard` pruned (not split as overlay, 0 key false positives); `base` / `sheet` / nested `menu` or `popover` strictly disjoint with `[]` findings; structural same-frame iOS `Popover` wrapper deduplicated. | Via `scanMobileTarget` `extraLayers`: each layer is verified by `label`, `kind`, `anchor.triggerRect`, and `anchor.surfaceRect` with exact finding multisets: `clean` → `[]`, `drift` → `{ popover-anchor-misalign (+5) }`, `overlap` → `{ popover-anchor-gap (8, overlap/vertical) }`, `overflow` → `{ popover-viewport-overflow (14, bottom) }`. |
| 7 | Portrait & landscape orientation | [landscape-split.android.xml](../test/fixtures/native-states/landscape-split.android.xml) (`2.625 px/dp`, `rotation="1"`) | [landscape-split.ios.wda.json](../test/fixtures/native-states/landscape-split.ios.wda.json) (WDA JSON, `852 × 393 pt`) | Landscape viewport inferred without axis swap (`914.29 × 411.43 dp` / `852 × 393 pt`); `Back` extracted with `inNavContainer === true` inside the top safe area (`rect.top < 32`) and exempted; menu bounds inside viewport; exact `[]` findings. | Push menu and its child items past bottom edge by `8 dp/pt` → exact `{ popover-viewport-overflow (direction: 'bottom', deltaPx: 8) }`; move `"Details"` into `32 dp/pt` top safe area (`top: 16`) → exact `{ safe-area-violation (deltaPx: -16, direction: 'top', unit: dp/pt) }`. |
| 8 | Non-integer densities & scale factors | [fractional-density.android.xml](../test/fixtures/native-states/fractional-density.android.xml) (`2.75 px/dp`, 440 dpi) | [fractional-scale.ios.idb.json](../test/fixtures/native-states/fractional-scale.ios.idb.json) (`414 × 736 pt` + `1080 × 1920 px` PNG → `2.61x`) | Android preserves exact `2.75x` `screenSizePx` and `48 dp` (`132 px`) boundary; iOS infers `2.61x` PNG scale while preserving fractional `pt` (`16.33`, `120.67`) and `44 pt` boundary; exact `[]` findings. | Shrink `"Secondary"` height to `40 dp` (`110 px`) / `36 pt` on the same row as `"Primary"` → exact `{ touch-target-too-small (-8), row-height-inconsistent (-8), y-rail-row-misalign (-8) }`. |

## Design Boundary Notes

- **IME / Soft Keyboard**: Both adapters intentionally prune system IME windows (`com.android.inputmethod.*` / `keyboard` / `gboard` on Android; `XCUIElementTypeKeyboard` / `Key` on iOS) so keyboard keys do not generate false-positive overlap or touch-target warnings. Detecting keyboard-over-input occlusion is currently out of scope for the static tree adapters.
- **Declared Bounds vs. Runtime Touch Area**: Offline UIAutomator XML and WDA/idb trees expose only declared accessibility/layout bounds, not runtime `TouchDelegate` or hit-slop expansions. Touch-target findings derived from offline trees represent declared-bounds risk.

## Unresolved Adapter Gaps (Pending Acceptance)

The gaps below are encoded as normal-assertion tests gated behind `UI_CALIPER_RUN_UNRESOLVED_GAPS=1` in [test/native-state-matrix.test.ts](../test/native-state-matrix.test.ts) (never `it.fails`, so unexpected parse or runtime errors cannot pass silently). On the current baseline, running with `UI_CALIPER_RUN_UNRESOLVED_GAPS=1` fails all 7 tests on their expected ground-truth assertions.

| ID | Platform | Current Adapter Cause | Observable Miss | Reproducer Case |
| --- | --- | --- | --- | --- |
| `GAP-1` | Android & iOS | Non-square `Button` height is capped at `68 dp` on Android (`src/adapters/android/index.ts:653`, with a square clickable exception `width === height <= 80 dp`) and flat `68 pt` on iOS (`src/adapters/ios/index.ts:537`). | Multi-line wrapped non-square buttons under Android 1.5x–2.0x Font Scale or iOS Dynamic Type AX1–AX5 (e.g. `76 dp/pt` tall) are dropped, so a `10 dp/pt` overlap with a sibling button emits 0 findings. | `GAP-1 (Android)` & `GAP-1 (iOS)` |
| `GAP-2` | Android | Generic clickable `ViewGroup`/`View` extraction caps width at `vw * 0.94` (`src/adapters/android/index.ts:690`). | Full-bleed Jetpack Compose clickable list rows or full-width CTA bars (`100%` viewport width, `48 dp` height) are dropped, so an `8 dp` vertical overlap between rows emits 0 findings. | `GAP-2 (Android)` |
| `GAP-3a` | Android | Header `TextView` caps text length at `40` chars (`src/adapters/android/index.ts:722`). | Long localized `Toolbar` titles (`> 40` chars, valid `&amp;`-escaped XML) are dropped from `atoms`, while an otherwise identical `<= 40`-char title extracts as `heading`. | `GAP-3a (Android)` |
| `GAP-3b` | iOS | Header `StaticText` caps text length at `36` chars (`src/adapters/ios/index.ts:555`). | Long `NavigationBar` titles (`> 36` chars) within legal `<= 260 pt` width are dropped from `atoms`, while an otherwise identical `<= 36`-char title extracts as `heading`. | `GAP-3b (iOS char cap)` |
| `GAP-3c` | iOS | Header `StaticText` caps width at `260 pt` (`src/adapters/ios/index.ts:559`). | Wide `NavigationBar` titles (`> 260 pt`) within legal `<= 36` chars are dropped from `atoms`, while an otherwise identical `260 pt` title extracts as `heading`. | `GAP-3c (iOS width cap)` |
| `GAP-4` | Android | Clickable parent `ViewGroup` is skipped when `hasNestedInteractive` is true (`src/adapters/android/index.ts:696`), while a child clickable `ImageView` requires `rect.width >= 28` (`src/adapters/android/index.ts:689`). | Contrasting two XML structures: when the `20 × 20 dp` child `ImageView` is `clickable="false"` (parent-delegated), the `48 dp` parent `ViewGroup` extracts cleanly; when the child is declared `clickable="true"`, **both** parent and child are dropped, missing the `-28 dp` declared-bounds touch-target risk (`20 dp` vs `48 dp` minimum, without claiming runtime `TouchDelegate` hit area). | `GAP-4 (Android)` |
