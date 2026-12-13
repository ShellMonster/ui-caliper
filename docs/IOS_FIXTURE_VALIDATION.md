# iOS SwiftUI Fixture Validation (`LayoutLabFixture`)

## Goal & Scope

This document records live iOS Simulator verification of an anonymous, self-contained SwiftUI fixture app ([tools/native-fixtures/ios/](../tools/native-fixtures/ios/), bundle ID `dev.uicaliper.fixture.layoutlab`) built to cross-check the offline iOS regression assumptions in PR #27 (`7bf52b5`, `docs/NATIVE_STATE_MATRIX.md`) against real iOS SwiftUI accessibility output.

- **No npm build impact**: `tsconfig.json` compiles only `src/**/*.ts`, and `package.json` publishes only `dist/`, `README.md`, and `LICENSE`.
- **No system-setting mutation**: Dynamic Type (`.accessibility3`, `.accessibility1`) and RTL (`.rightToLeft`) are scoped strictly inside scenario subtrees via SwiftUI `.environment(...)`.
- **No committed artifacts**: `build-sim.sh` builds and strictly ad-hoc signs in an isolated temporary staging directory and outputs into a fresh `${TMPDIR:-/tmp}/ui-caliper-ios-fixture-build.XXXXXX` directory by default (or a caller-specified directory without overwriting an existing `LayoutLabFixture.app`); no `.app` bundles, screenshots, or caches are tracked.

## Test Environment & Capture Method

- **Device**: Booted `iPhone 17` Simulator (`iOS 27.2`), logical viewport `402 × 874 pt`, screenshot `1206 × 2622 px` (`3x` scale).
- **Build & Install**: Compiled via `tools/native-fixtures/ios/build-sim.sh` (`xcrun --sdk iphonesimulator swiftc`, target `arm64-apple-ios17.0-simulator`, 0 warnings) and installed via `xcrun simctl install <UDID> <APP_PATH>`.
- **Driving & Measurement**: All launches, taps, accessibility tree captures (`snapshot --raw --json` and `snapshot --json`), and screen checks used `agent-device` (`simulator-ax-bridge`) and `device_screenshot`.
- **Adapter Check & Verification Scope**: Live `agent-device snapshot --raw --json` flat node lists were reconstructed in memory into WDA-shaped nested JSON (`XCUIElementType*` + `rect`/`name`/`label`/`value`/`children`) and passed through `parseIosAccessibilityTree` and `analyzeAtomsAndOptical` (`src/index.ts`) at `402 × 874 pt`. **All live measurements in this document are scoped strictly to `agent-device` raw-tree reconstruction; direct live WDA / `idb` capture was not executed or verified.**

## Measured Geometry, Identifiers & Adapter Outcomes

### 1. Multi-line Large-Font Buttons (`LargeFont` — PR #27 `GAP-1`)

Scenario subtree uses `.environment(\.dynamicTypeSize, .accessibility3)` with three full-width wrapped buttons (`padding(.horizontal, 16)`, `VStack(spacing: 12)`).

| Control (`accessibilityIdentifier`) | Visible Label | Baseline Rect (`x, y, w × h` pt) | Fault Rect (`x, y, w × h` pt) | Injected Fault |
| --- | --- | --- | --- | --- |
| `btn_large_primary` | `Confirm multi-line large font action request` | `16, 226.3, 370 × 168.0` | `16, 226.3, 370 × 168.0` | Anchor (`x = 16`) |
| `btn_large_secondary` | `Export detailed accessibility layout summary` | `16, 406.3, 370 × 168.0` | `24, 406.3, 362 × 168.0` | `+8.0 pt` leading drift |
| `btn_large_tertiary` | `Review wrapped secondary confirmation step` | `16, 586.3, 370 × 168.0` | `16, 564.3, 370 × 168.0` | `10.0 pt` vertical overlap (`574.3 - 564.3`) |

- **Adapter outcome**: `parseIosAccessibilityTree` extracts **0 / 3** large-font buttons because `src/adapters/ios/index.ts:537` caps `Button` height at `<= 68 pt`, while real `.accessibility3` 3-line buttons measure **`168.0 pt`** (more than `2×` the `76 pt` modeled in `7bf52b5`). Both the `+8 pt` drift and `10 pt` overlap emit **0 findings**.

### 2. Long Navigation Title (`NavTitle` — PR #27 `GAP-3`)

Uses `NavigationStack` with `.navigationBarTitleDisplayMode(.inline)` and a trailing `ToolbarItem` button (`nav_action_btn`, `"Done"`, `316.7, 66, 65.3 × 36.0 pt`).

| Mode | Node Type & Parent | AX `label` (length) | Measured Rect (`x, y, w × h` pt) | Visually Rendered | Adapter Extraction |
| --- | --- | --- | --- | --- | --- |
| `Baseline` | `StaticText` under `NavigationBar` | `Workspace` (9 chars) | `156.3, 73.7, 89.0 × 20.7` | Full text | Extracted (`kind: heading`) |
| `Fault` | `StaticText` under `NavigationBar` | `Account Security & Billing Preferences Overview` (47 chars) | `16.0, 73.7, 284.7 × 20.7` | Truncated with `...` (`Account Security & Billing Prefere...`) | **Dropped** (`> 36` chars and `> 260 pt` width at `src/adapters/ios/index.ts:555,559`) |

- **Observation**: The system `NavigationBar` carries the title string as its own `identifier`, whereas the child `StaticText` (`UILabel`) has an empty `identifier` and retains the full untruncated string in `label` even when visually ellipsized.

### 3. SwiftUI Child Control Semantic Merging (`Merge` — PR #27 Scenario #1)

Three `Button` rows containing `HStack { Image(systemName:); VStack { Text(title); Text(subtitle) } }`, plus an unmerged `.accessibilityElement(children: .contain)` comparison container (`row_contain_comparison`) hosting `Button#btn_inner_edit`.

| Control (`accessibilityIdentifier`) | AX `type` & Merged `label` | Baseline Rect (`x, y, w × h` pt) | Fault Rect (`x, y, w × h` pt) | Adapter Outcome (`Fault`) |
| --- | --- | --- | --- | --- |
| `row_merge_account` | `Button` — `"Account Plan, Standard workspace tier"` | `16, 226.3, 370 × 56.7` | `16, 226.3, 370 × 56.7` | Extracted (1 atom; child `StaticText`s ignored) |
| `row_merge_billing` | `Button` — `"Billing History, Monthly statements"` | `16, 295.0, 370 × 56.7` | `24, 295.0, 362 × 56.7` | Extracted -> `x-rail-left-drift` (`deltaPx: 8`) |
| `row_merge_security` | `Button` — `"Security Keys, Hardware tokens"` | `16, 363.7, 370 × 56.7` | `16, 343.7, 370 × 56.7` | Extracted -> `element-overlap` (`deltaPx: 8`) |
| `row_contain_comparison` | `Other` (no label) | `16, 432.3, 370 × 60.0` | `16, 412.3, 370 × 60.0` | Container ignored (`Other` is not `Cell`/`Group`); child `btn_inner_edit` (`56 × 44 pt`) extracted |

- **Observation**: Real SwiftUI `Button` concatenates child `Text` labels with `", "` on the `Button` node **and** still emits child `StaticText` nodes under the `Button` in the raw accessibility tree (for example, `"Account Plan"` at `68, 236.3` and `"Standard workspace tier"` at `68, 258.7`). Because `src/adapters/ios/index.ts` ignores non-header `StaticText` without pill/badge identifiers, one atom per row is preserved and both `+8 pt` drift and `8 pt` overlap are detected accurately.

### 4. Local RTL + Bilingual Text + Large Font (`RTL` — PR #27 Scenario #4)

Scenario subtree uses `.environment(\.layoutDirection, .rightToLeft)` and `.environment(\.dynamicTypeSize, .accessibility1)`.

| Control (`accessibilityIdentifier`) | AX `type` & Text | Baseline Rect (`x, y, w × h` pt) | Fault Raw Rect (`x, y, w × h` pt) | Right Edge / Overflow |
| --- | --- | --- | --- | --- |
| `btn_rtl_primary` | `Button` — `تأكيد الطلب — 确认提交双语长文本订单 Confirm` | `50, 226.3, 336 × 87.7` | `50, 226.3, 336 × 87.7` | `XR = 386.0 pt` (dropped: `87.7 > 68 pt`) |
| `btn_rtl_secondary` | `Button` — `تصدير التقرير — 导出中英文混合报表 Export` | `74, 328.0, 312 × 87.7` | `68, 328.0, 312 × 87.7` | `XR = 380.0 pt` (`-6.0 pt` shift; dropped: `87.7 > 68 pt`) |
| `field_rtl_address` | `TextField` — `value: "عنوان الشحن / 收件地址"` | `74, 432.7, 312 × 42.0` | `74, 432.7, 312 × 42.0` | `XR = 386.0 pt` (extracted; `touch-target-too-small: -2 pt`) |
| `btn_rtl_menu` | `Button` — `المزيد` | `16, 491.7, 96 × 48.0` | `16, 491.7, 96 × 48.0` | Extracted |
| `panel_rtl_menu` | `Other` (container) | `16, 553.7, 192 × 110.0` | **`-10, 553.7, 192 × 110.0`** | `-10.0 pt` left overflow (clipped to `x = 0` in non-raw snapshot) |
| `menu_rtl_opt1` / `opt2` | `Button` — `خيار ١ — 选项一` / `خيار ٢ — 选项二` | `22, 559.7 / 611.7, 180 × 46.0` | **`-4, 559.7 / 611.7, 180 × 46.0`** | `-4.0 pt` left overflow (clipped to `x = 0` in non-raw snapshot) |

- **Adapter outcome**: Even at `.accessibility1`, bilingual wrapped buttons reach `87.7 pt` and are dropped by `GAP-1`, so `x-rail-right-drift` (`-6 pt`) on `btn_rtl_secondary` is missed. Also note that SwiftUI mirrors `.offset(x:)` inside `.rightToLeft` (positive `x` moves visually left).

## Reconstructed Fixtures vs `agent-device` vs Expected WDA / idb Adapter Behavior

> Note: Only the `agent-device` (`simulator-ax-bridge`) column below reflects live simulator measurements (via raw tree reconstruction). The WDA / `idb` column summarizes current `src/adapters/ios/index.ts` parser expectations and has **not** been verified via direct live WDA or `idb` capture.

| Dimension | Offline Reconstructed (`7bf52b5`) | `agent-device` (`simulator-ax-bridge`, measured) | WDA / idb Adapter Expectations (`src/adapters/ios/index.ts`, unverified live) |
| --- | --- | --- | --- |
| Tree structure | Nested `children` (WDA `{ value }` or idb `[...]`) | Flat `nodes[]` with `index` / `parentIndex` | Expects nested `children` (WDA JSON/XML or idb JSON) |
| Type & ID fields | `XCUIElementType*` + `name` (WDA) / `AXUniqueId` (idb) | Short `type` (`Button`), `identifier`, `role` (`SwiftUI.AccessibilityNode`), `subrole`, `hittable` | Reads WDA `type`, `name`, `label`, `value`, `rect` or idb `type`, `role`, `AXUniqueId`, `AXLabel`, `frame` |
| Overflowing rects | Preserved verbatim (`x < 0` or `x + w > vw`) | Regular `snapshot --json` **clips** to viewport (`x = -10 -> 0`); `snapshot --raw --json` preserves raw frames (`x = -10`) | Assumes unclipped raw coordinates from WDA/idb (not verified live here) |
| SwiftUI `Button` children | Single `Button` with `Image` + `StaticText` (`AXLabel: "Account Plan"`) | `Button` joins child text with `", "` and retains child `StaticText` nodes; unlabeled SF Symbols have no label | Parser assumes `Button` + child `StaticText` handling; actual live WDA/idb child flattening was not verified here |
| `TextField` placeholder | Put in `label` (`rtl-long-text-large-font.ios.wda.json`) | Empty `label`; placeholder exposed in `value` | Supported via `label \|\| value \|\| name` fallback (not verified live against WDA/idb here) |
| System chrome noise | Omitted in minimal fixtures | Real `UISegmentedControl` emits both `SegmentedControl` (`31 pt`) and abutting child `Button` segments (`32 pt`, `0 pt` gap); iOS 27.2 `Toolbar` (`_UIFloatingBarContainerView`) spans full `402 × 874 pt`; nav bar `ToolbarItem` button is `36 pt` tall | If live WDA/idb exposes equivalent UIKit/SwiftUI chrome, the current parser would emit `element-crowded` and `touch-target-too-small` findings on system segmented controls and `36 pt` bar buttons (not verified live here) |
| Custom inline panels | Modeled as `XCUIElementTypeMenu` + `MenuItem` | SwiftUI inline `.contain` container exposes `Other` + `Button` | `parseIosLayersFromTree` only splits `Menu`/`Popover`/`Alert`/`Sheet`/`Dialog`; custom `Other` panels stay in `base` layer |

## Limitations

1. **No direct live WDA/idb capture**: Live measurements were collected exclusively through `agent-device` (`simulator-ax-bridge`) raw accessibility trees reconstructed in memory into WDA-shaped nested JSON to exercise `parseIosAccessibilityTree`. Direct capture from a running WebDriverAgent HTTP server or `idb` companion has **not** been verified.
2. **Local environment scoping**: Because `.environment(\.dynamicTypeSize)` and `.environment(\.layoutDirection)` are applied only inside scenario views (to avoid changing Simulator system settings), the `NavigationBar` itself remains in the host simulator's default LTR direction and default font size.
3. **Inline menu vs native popover**: `panel_rtl_menu` is an inline SwiftUI container (`type: "Other"`) rather than a native `.popover` / `Menu` overlay window, so it validates raw negative-coordinate overflow and clipping differences rather than `parseIosLayersFromTree` overlay splitting.
