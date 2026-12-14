# Android Layout Validation Fixture

## Status and Scope

- **UI toolkit**: Classic Android View (`Toolbar`, `LinearLayout`, `ScrollView`, `TextView`, `Button`, `ImageView`). This fixture does **not** use Jetpack Compose.
- **Verification status**: **Offline build/manifest/signature verified + live Android 14 emulator (`kook_debug`, `emulator-5556`) verification completed** for cold launch, visual line counts, coordinates/density, discrete-point tap probing, accessibility tree differences, and temporary offline cross-check against PR #34 (`d840799`) and `6d14e16`. Observations come from a single `kook_debug` emulator session via `agent-device` (`android-helper`) and cannot be extrapolated to direct `adb uiautomator dump` XML, Jetpack Compose, or all Android 14 devices/configurations (see [Unverified Items and Limitations](#unverified-items-and-limitations)).
- **Prior emulator attempt history (separate device session)**: An earlier validation attempt on a different emulator reported APK installation, but that emulator's Android system remained unresponsive even after a data-preserving restart, so interactive launch/tap flows were not completed on that instance; the completed live verification below was performed separately on `kook_debug` (`emulator-5556`).
- **Package**: `io.uicaliper.fixture.layoutvalidation` (`MainActivity`, `minSdkVersion=26`, `targetSdkVersion=35`).
- **Permissions**: Zero `<uses-permission>` declarations (`allowBackup="false"`, no network, storage, or personal data access).
- **Build isolation**: [build-apk.sh](../tools/native-fixtures/android/build-apk.sh) compiles resources, Java sources, DEX bytecode, an ephemeral RSA-2048 debug keystore, and the signed APK inside an isolated temporary directory (`mktemp -d` by default). No build artifacts or signing keys are written into the repository.

## Offline Verification Evidence

Reproducible offline commands (run from repository root with a local Android SDK):

```bash
OUT_DIR="$(mktemp -d)"
bash tools/native-fixtures/android/build-apk.sh "$OUT_DIR"
SDK_ROOT="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/Library/Android/sdk}}"
BUILD_TOOLS="$(ls -d "$SDK_ROOT"/build-tools/* | sort -V | tail -n 1)"
"$BUILD_TOOLS/apksigner" verify --verbose --print-certs "$OUT_DIR/layout-validation-fixture-debug.apk"
"$BUILD_TOOLS/aapt2" dump badging "$OUT_DIR/layout-validation-fixture-debug.apk"
"$BUILD_TOOLS/aapt2" dump permissions "$OUT_DIR/layout-validation-fixture-debug.apk"
rm -rf "$OUT_DIR"
```

Observed offline results (local Android SDK `build-tools/36.0.0`, `compileSdkVersion=37`):

| Check | Result |
| --- | --- |
| Offline APK build (`aapt2` -> `javac --release 11` -> `d8` -> `zipalign` -> `apksigner`) | Passed in isolated temporary directory; repo working tree unchanged |
| Signature verification (`apksigner verify --verbose --print-certs`) | Verified (`APK Signature Scheme v2: true`, `v3: true`, ephemeral `CN=Android Debug, O=Fixture, C=US`, RSA 2048) |
| Manifest badging (`aapt2 dump badging`) | `package='io.uicaliper.fixture.layoutvalidation'`, `minSdkVersion=26`, `targetSdkVersion=35`, launchable `.MainActivity` |
| Manifest permissions (`aapt2 dump permissions`) | Zero permissions (`package: io.uicaliper.fixture.layoutvalidation` only) |

## Fixture Scenarios and Expected Behavior

[MainActivity.java](../tools/native-fixtures/android/src/io/uicaliper/fixture/layoutvalidation/MainActivity.java) constructs six Android View targets plus a top `counter_summary` `TextView` that tracks independent click counts (`wrap1`, `wrap2`, `full`, `hostRow`, `smallIcon`, `parentDel`, `base`). The table below summarizes the design expectations from source inspection; actual on-device observations are recorded in [Live Emulator Verification (`kook_debug`, Android 14.0)](#live-emulator-verification-kook_debug-android-140).

| # | Resource ID(s) | View Construction | Expected Adapter / Behavior Comparison (PR #27 `7bf52b5`) |
| --- | --- | --- | --- |
| 1 | `fixture_toolbar`, `toolbar_title` | `Toolbar` (56 dp tall) containing a 52-char `TextView` (`maxLines=2`) | **GAP-3**: Title exceeds the 40-char heading threshold in `src/adapters/android/index.ts`; expected to test long header title recognition and nav-subtree propagation. |
| 2 | `btn_large_wrap_primary`, `btn_large_wrap_secondary` | Two `Button` controls (`22 sp`, `minHeight=76 dp`, multi-line text) | **GAP-1**: Exceeds the 68 dp button height cap in `src/adapters/android/index.ts`; expected to increment `wrap1` and `wrap2` when tapped. |
| 3 | `full_bleed_action_row`, `full_bleed_action_label` | Full-width (`MATCH_PARENT`, 0 horizontal margin, 52 dp tall) clickable `LinearLayout` | **GAP-2**: Width reaches 100% viewport width (`> 0.94 * vw`); expected to increment `full` when tapped. |
| 4 | `small_icon_host_row`, `standalone_small_icon` | Clickable 52 dp `LinearLayout` containing a separately clickable 20 x 20 dp `ImageView` | **GAP-4**: Tests nested interactive icon hit-target detection (`touch-target-too-small`) and host-row suppression when a child is interactive; expected to increment `hostRow` and `smallIcon` independently. |
| 5 | `parent_delegate_row`, `delegated_small_icon` | Clickable 52 dp `LinearLayout` containing a non-clickable 20 x 20 dp `ImageView` | **GAP-4 contrast**: Non-clickable icon delegates tap to parent row; expected not to trigger a standalone small-target finding and to increment `parentDel`. |
| 6 | `baseline_control_button` | Standard 48 dp tall `Button` with 16 dp horizontal margins | Control baseline expected to be extracted normally as a `button` and increment `base` when tapped. |

## Android View vs. Jetpack Compose Differences

Because this fixture uses classic Android View rather than Jetpack Compose, future on-device observations apply directly to View-based apps and differ from Compose in key ways:

- **Class names and resource IDs**: Android View emits concrete widget classes (`android.widget.Toolbar`, `android.widget.Button`, `android.widget.ImageView`, `android.widget.LinearLayout`) and explicit `resource-id` values from `res/values/ids.xml`. Jetpack Compose typically exposes generic `android.view.View` nodes with semantics metadata and optional `testTag` values instead of standard widget class names.
- **Click delegation**: View separates parent and child clickability via `View.setClickable(boolean)`. Compose merges semantics trees via `Modifier.clickable` and `mergeDescendants`, which can collapse child nodes differently in UIAutomator dumps.
- **Toolbar and nav container heuristics**: `src/adapters/android/index.ts` matches `android.widget.Toolbar` by class name for header and navigation subtree propagation; Compose `TopAppBar` does not emit a `Toolbar` class name.

## Live Emulator Verification (`kook_debug`, Android 14.0)

### 1. Device Identity, Viewport, and Density Basis

- **Target device**: Android 14.0 emulator (`name=kook_debug`, `serial=emulator-5556`, `hostId=local`, `physical=false`), opened and driven exclusively through a bound `agent-device` session after installing the isolated-build zero-permission APK (`io.uicaliper.fixture.layoutvalidation`, `apksigner` v2/v3 verified, zero `<uses-permission>` entries).
- **Physical viewport**: `1125 x 2436 px` (confirmed identically by `snapshot --raw --json` `data.viewport` and screenshot PNG dimensions).
- **Scale / density basis**: `androidSnapshot.pixelDensity = 2.625` (420 dpi, `420 / 160 = 2.625`), yielding a logical viewport of `428.57 x 928.00 dp`. Independently corroborated against `MainActivity.java` `Math.round(dp * density)` layout values:
  - `fixture_toolbar`: `dp(56)` -> `147 px` (`56.00 dp`)
  - `baseline_control_button`: `dp(48)` -> `126 px` (`48.00 dp`)
  - `full_bleed_action_row` / `small_icon_host_row` / `parent_delegate_row`: `dp(52)` -> `137 px` (`52.19 dp`)
  - `standalone_small_icon` / `delegated_small_icon`: `dp(20) x dp(20)` -> `53 x 53 px` (`20.19 x 20.19 dp`)
  - Standard `16 dp` horizontal margins: `42 px` (`x = 42`, `width = 1125 - 84 = 1041 px = 396.57 dp`)
- **Visual rendering**: Cold launch of `.MainActivity` succeeded without crashes. In `MainActivity.java`, `toolbar_title` (52 chars) is configured at `14 sp` and `btn_large_wrap_primary` / `btn_large_wrap_secondary` are configured at `22 sp`; the live screenshots only confirm rendered line counts (1 line for `toolbar_title`; 2 lines for both wrapped buttons at `209 px = 79.62 dp`), not the device's system `fontScale` setting.

### 2. Observed Coordinates, Dimensions, and Raw Accessibility Attributes

Captured via `snapshot --raw --json` (`android-helper` backend, `captureMode=interactive-windows`, `density=2.625`):

| Resource ID (`io.uicaliper.fixture.layoutvalidation:id/...`) | Observed Raw `type` | `clickable` / `hittable` | Pixel Rect `[x, y, w, h]` | Logical Size (`dp`) | Notable Observation |
| --- | --- | --- | --- | --- | --- |
| `fixture_toolbar` | `android.view.ViewGroup` | `false` / omitted | `[0, 63, 1125, 147]` | `428.57 x 56.00` | Instantiated as `android.widget.Toolbar`, but exposed as `android.view.ViewGroup` in AccessibilityNodeInfo |
| `toolbar_title` | `android.widget.TextView` | `false` / omitted | `[42, 112, 999, 49]` | `380.57 x 18.67` | 52 chars (`> 40` char threshold); configured at `14 sp` in code, rendered on 1 line in screenshot |
| `counter_summary` | `android.widget.TextView` | `false` / omitted | `[42, 242, 1041, 122]` | `396.57 x 46.48` | Live counter readout updated synchronously on every tap |
| `btn_large_wrap_primary` | `android.widget.Button` | `true` / `true` | `[42, 455, 1041, 209]` | `396.57 x 79.62` | Wrapped to 2 lines; exceeds `68 dp` button height cap (GAP-1) |
| `btn_large_wrap_secondary` | `android.widget.Button` | `true` / `true` | `[42, 690, 1041, 209]` | `396.57 x 79.62` | Wrapped to 2 lines; exceeds `68 dp` button height cap (GAP-1) |
| `full_bleed_action_row` | `android.widget.LinearLayout` | `true` / `true` | `[0, 995, 1125, 137]` | `428.57 x 52.19` | `100.0%` viewport width (`> 0.94 vw`, GAP-2); child label `[42, 1037, 1041, 53]` |
| `small_icon_host_row` | `android.widget.LinearLayout` | `true` / `true` | `[42, 1228, 1041, 137]` | `396.57 x 52.19` | Clickable host row containing separately clickable 20 dp icon (GAP-4) |
| `standalone_small_icon` | `android.widget.ImageView` | `true` / `true` | `[993, 1270, 53, 53]` | `20.19 x 20.19` | Distinct interactive child (helper JSON `label="Standalone small info icon"`, `text=""`) |
| `parent_delegate_row` | `android.widget.LinearLayout` | `true` / `true` | `[42, 1461, 1041, 137]` | `396.57 x 52.19` | Clickable host row with non-clickable 20 dp icon (GAP-4 contrast) |
| `delegated_small_icon` | `android.widget.ImageView` | `false` / omitted | `[993, 1503, 53, 53]` | `20.19 x 20.19` | Non-clickable child (helper JSON `label="Delegated small icon"`, `text=""`) |
| `baseline_control_button` | `android.widget.Button` | `true` / `true` | `[42, 1694, 1041, 126]` | `396.57 x 48.00` | Standard `48 dp` control baseline |

### 3. Live Tap Probing (18 Discrete Points)

Each tap was dispatched via bound `agent-device press <x> <y>` and verified by reading `counter_summary` from `snapshot --raw --json` immediately before and after the tap. Starting state: `Counts: wrap1=0 wrap2=0 full=0 hostRow=0 smallIcon=0 parentDel=0 base=0`.

Across **18 taps**, **12 produced counter increments** and **6 produced no change**:
- On the standalone-icon row, the **2 probed points inside `standalone_small_icon`** (`#8`, `#12`) incremented `smallIcon` only, while the **3 probed surrounding points inside `small_icon_host_row`** (`#9`, `#10`, `#11`) incremented `hostRow` only.
- On the parent-delegated row, tapping both **`delegated_small_icon`** (`#14`) and the **row label area** (`#15`) incremented `parentDel`.
- **Boundary limitation**: These 18 discrete point probes only confirm hit routing at the tested coordinates; they cannot be used to infer complete hit-target boundaries or exact touch-slop perimeters for any view.

| # | Test Case | Tap `(x, y)` px | Position Relative to Target Bounds | Expected Delta | Observed Counter Change |
| --- | --- | --- | --- | --- | --- |
| 1 | `toolbar_title` non-clickable | `(540, 136)` | Inside `toolbar_title` `[42..1041, 112..161]` | None | No change (`0/0/0/0/0/0/0`) |
| 2 | `btn_large_wrap_primary` center | `(562, 559)` | Inside `[42..1083, 455..664]` | `wrap1 +1` | `wrap1: 0 -> 1` |
| 3 | `btn_large_wrap_primary` left margin | `(20, 559)` | Outside left edge (`x < 42`) | None | No change |
| 4 | `btn_large_wrap_secondary` center | `(562, 794)` | Inside `[42..1083, 690..899]` | `wrap2 +1` | `wrap2: 0 -> 1` |
| 5 | `full_bleed_action_row` left edge | `(10, 1063)` | Inside edge-to-edge `[0..1125, 995..1132]` | `full +1` | `full: 0 -> 1` (hit at `x = 10 px`, left of the `42 px` margin line) |
| 6 | `full_bleed_action_row` center | `(562, 1063)` | Inside `[0..1125, 995..1132]` | `full +1` | `full: 1 -> 2` |
| 7 | `full_bleed_action_row` below gap | `(562, 1145)` | Outside bottom edge (`y > 1132`) | None | No change |
| 8 | `standalone_small_icon` center | `(1019, 1296)` | Inside icon `[993..1046, 1270..1323]` | `smallIcon +1` | `smallIcon: 0 -> 1` (`hostRow` stayed `0`) |
| 9 | Just left of `standalone_small_icon` | `(985, 1296)` | `8 px` left of icon, inside `small_icon_host_row` | `hostRow +1` | `hostRow: 0 -> 1` (`smallIcon` stayed `1`) |
| 10 | Just above `standalone_small_icon` | `(1019, 1262)` | `8 px` above icon, inside `small_icon_host_row` | `hostRow +1` | `hostRow: 1 -> 2` (`smallIcon` stayed `1`) |
| 11 | Just right of `standalone_small_icon` | `(1060, 1296)` | `14 px` right of icon, inside `small_icon_host_row` | `hostRow +1` | `hostRow: 2 -> 3` (`smallIcon` stayed `1`) |
| 12 | `standalone_small_icon` inner corner | `(995, 1272)` | `2 px` inside icon top-left corner | `smallIcon +1` | `smallIcon: 1 -> 2` (`hostRow` stayed `3`) |
| 13 | `small_icon_host_row` left margin | `(20, 1296)` | Outside row left edge (`x < 42`) | None | No change |
| 14 | `delegated_small_icon` center | `(1019, 1529)` | Inside non-clickable icon `[993..1046, 1503..1556]` | `parentDel +1` | `parentDel: 0 -> 1` (delegated to parent row) |
| 15 | `parent_delegate_row` label area | `(300, 1529)` | Inside row `[42..1083, 1461..1598]` | `parentDel +1` | `parentDel: 1 -> 2` |
| 16 | `parent_delegate_row` left margin | `(20, 1529)` | Outside row left edge (`x < 42`) | None | No change |
| 17 | `baseline_control_button` center | `(562, 1757)` | Inside `[42..1083, 1694..1820]` | `base +1` | `base: 0 -> 1` |
| 18 | `baseline_control_button` below gap | `(562, 1840)` | Outside bottom edge (`y > 1820`) | None | No change |

Final verified counter readout (confirmed in both `snapshot --raw --json` and `device_screenshot`): `Counts: wrap1=1 wrap2=1 full=2 hostRow=3 smallIcon=2 parentDel=2 base=1`.

### 4. Raw Accessibility Tree vs. Interactive Snapshot Differences

Comparing `snapshot --raw --json` against `snapshot -i --json` on the same frame revealed concrete differences:

- **Node counts**: `snapshot --raw --json` emitted **50 nodes** (23 `com.android.systemui` nodes + **27** `io.uicaliper.fixture.layoutvalidation` app-window nodes, including `fixture_toolbar`, `toolbar_title`, `statusBarBackground`, and `navigationBarBackground`). `snapshot -i --json` emitted **18 nodes** (all under `ScrollView` in `io.uicaliper.fixture.layoutvalidation`), of which **8 had `hittable=true`** (`ScrollView`, `btn_large_wrap_primary`, `btn_large_wrap_secondary`, `full_bleed_action_row`, `small_icon_host_row`, `standalone_small_icon`, `parent_delegate_row`, and `baseline_control_button`).
- **Toolbar absence in interactive tree (observation only)**: Both `fixture_toolbar` and `toolbar_title` were absent from `snapshot -i --json`. This report records the observed absence only and does not speculate on the helper's filtering or collapsing criteria.
- **Standalone vs. delegated icon attributes**: In `snapshot --raw --json`, `standalone_small_icon` reported `clickable=true` and `hittable=true`, while `delegated_small_icon` reported `clickable=false` and omitted `hittable`. In `snapshot -i --json`, `standalone_small_icon` remained `hittable=true` while `delegated_small_icon` omitted `hittable`.

### 5. Temporary Offline Cross-Check Against Old Revisions (`b9e4fd1`, `d840799`, `6d14e16`)

Using an ephemeral copy outside the repository, the 27 app-window nodes from the live `snapshot --raw --json` (SystemUI stripped; paired with the live `1125x2436` PNG at `density=2.625`) were converted into a reconstructed XML and analyzed offline against old revisions: baseline `b9e4fd1`, PR #34 `d840799`, and `6d14e16`. This section records offline observations on those specific historical revisions only and does **not** claim that any newer or latest algorithm revision passes. **Important reconstruction caveats (not attribute-for-attribute identical to the raw snapshot)**:
- This XML was **reconstructed from `agent-device` (`android-helper`) snapshot JSON**, not captured via `adb uiautomator dump`.
- **`focusable` exception on raw node `#29` (`android.widget.ScrollView`)**: While `parentIndex` hierarchy, bounds, `class`, `resource-id`, and `clickable` matched the 27 app-window nodes, raw node `#29` (`android.widget.ScrollView`) had `focusable=true` in `snapshot --raw --json` but `focusable="false"` in the reconstructed XML. Restoring `focusable="true"` on node `#29` produced identical offline results across all three tested revisions (`b9e4fd1`, `d840799`, `6d14e16`) for every case below.
- Because `android-helper` JSON exposes `label` (with `text=""`) rather than a separate `content-desc` field on `ImageView` nodes, `content-desc` for `standalone_small_icon` and `delegated_small_icon` in the reconstructed XML was **mapped from `label`**.
- Results from this reconstructed XML **cannot be extrapolated** to direct `adb uiautomator dump` output, Jetpack Compose trees, or all Android 14 devices/configurations.

| Parser Revision & Input Variant | Extracted Atoms | Extracted Targets & Findings Summary |
| --- | --- | --- |
| Baseline `b9e4fd1` (observed `fixture_toolbar` = `android.view.ViewGroup`) | **2** | Only `parent_delegate_row` (`396.57x52.19 dp`) and `baseline_control_button` (`396.57x48.00 dp`); **0 findings**. Misses GAP-1 wrapped buttons, GAP-2 full-bleed row, GAP-3 toolbar title, and GAP-4 standalone 20 dp icon. |
| PR #34 `d840799` and `6d14e16` (observed `fixture_toolbar` = `android.view.ViewGroup`) | **6** | Identical results on both revisions: extracts `btn_large_wrap_primary` (`79.62 dp`), `btn_large_wrap_secondary` (`79.62 dp`), `full_bleed_action_row` (`428.57 dp`), `standalone_small_icon` (`20.19x20.19 dp`, suppressing `small_icon_host_row`), `parent_delegate_row`, and `baseline_control_button`. Emits **3 findings**: **1 true-positive `touch-target-too-small` warning** on `standalone_small_icon` (`20.19x20.19 dp < 48x48 dp`, retained) and **2 false-positive `sibling-gap-inconsistent` errors** (`52.57 dp` vs `36.57 dp` median; see breakdown below). Still misses `toolbar_title` because `fixture_toolbar` reported `android.view.ViewGroup`. |
| PR #34 `d840799` and `6d14e16` counterfactual (`fixture_toolbar` class overridden to `android.widget.Toolbar`) | **7** | Additionally extracts `toolbar_title` (`heading/heading`, `inNav=true`, `380.57x18.66 dp`, 52 chars) alongside the same 6 controls and 3 findings (1 `touch-target-too-small` warning + 2 false-positive `sibling-gap-inconsistent` errors), confirming GAP-3 extraction triggers when `android.widget.Toolbar` is present, whereas this `kook_debug` `android-helper` snapshot reported `android.view.ViewGroup`. |

#### False-Positive `sibling-gap-inconsistent` Breakdown, `clickable="true"` Shift Expectations, and `clickable="false"` Counterfactual Controls (Old Revisions `d840799` and `6d14e16`)

The synthetic XML perturbations below are **offline geometric checks only**, kept separate from the unperturbed live emulator capture in Sections 1–4. They do **not** claim that any newer or latest algorithm revision passes.

- **Why the 2 `sibling-gap-inconsistent` errors are false positives on old revisions `d840799` and `6d14e16`**: In the actual layout, `small_icon_host_row` (`y = 1228..1365 px`) has an even **`96 px = 36.57 dp`** gap on both sides (`1228 - 1132 = 96 px` below `full_bleed_action_row` and `1461 - 1365 = 96 px` above `parent_delegate_row`), matching the `96 px = 36.57 dp` gap between `parent_delegate_row` and `baseline_control_button`. Because both `d840799` and `6d14e16` suppress `small_icon_host_row` and keep only the vertically centered `standalone_small_icon` (`y = 1270..1323 px`), the icon's **`42 px = 16.00 dp`** vertical inset inside the host row (`1270 - 1228 = 42 px` top; `1365 - 1323 = 42 px` bottom) is added to both adjacent gaps, inflating them to **`96 + 42 = 138 px = 52.57 dp`** (`+16.00 dp` vs the `36.57 dp` median). The **`touch-target-too-small` warning** on `standalone_small_icon` (`20.19x20.19 dp < 48x48 dp`) remains valid and should be retained.
- **Independent expected behavior — `standalone_small_icon` `clickable="true"` with whole-row vertical shift `0 / +21 / -21 px` (separate from `clickable="false"` controls and live device sampling)**: Shifting `small_icon_host_row` and its children together while keeping `standalone_small_icon` `clickable="true"` defines three independent geometric expectations (against the `96 px = 36.57 dp` median gap), with the `touch-target-too-small` risk on `standalone_small_icon` (`20.19x20.19 dp < 48x48 dp`) retained at **all three positions**:

  | Whole-Row Shift (`small_icon_host_row` + children, `clickable="true"`) | Independent Expected Neighbor Gaps (Above / Below) | Independent Expected `touch-target-too-small` | Observed on Old Revisions `d840799` and `6d14e16` (Offline) |
  | --- | --- | --- | --- |
  | `0 px` (`0.00 dp`) | **`36.57 dp` / `36.57 dp`** (`0.00` / `0.00 dp` delta; 0 spacing errors) | Retained on `standalone_small_icon` | 2 false-positive `+16 dp` (`52.57 dp`) spacing errors + `touch-target-too-small` warning |
  | `+21 px` (`+8.00 dp`, downward) | **`44.57 dp` / `28.57 dp`** (`+8.00` / `-8.00 dp` delta; 2 spacing errors) | Retained on `standalone_small_icon` | Only 1 `+8 dp` (`44.57 dp`) spacing error (`parent_delegate_row`) + `touch-target-too-small` warning |
  | `-21 px` (`-8.00 dp`, upward) | **`28.57 dp` / `44.57 dp`** (`-8.00` / `+8.00 dp` delta; reversed, 2 spacing errors) | Retained on `standalone_small_icon` | Only 1 `+8 dp` (`44.57 dp`) spacing error (`standalone_small_icon`) + `touch-target-too-small` warning |

- **Separate `clickable="false"` counterfactual controls (old revisions `d840799` and `6d14e16`)**:
  - **Control 1 — disabling `clickable` on `standalone_small_icon` (`0 px` shift)**: Setting `clickable="false"` on `standalone_small_icon` in the reconstructed XML (verified identically on both `d840799` and `6d14e16`, both when `focusable="true"` is left unchanged and when `focusable="false"` is also set) causes the adapter to extract `small_icon_host_row` instead of `standalone_small_icon` (still 6 atoms) and clears both false-positive `sibling-gap-inconsistent` errors (along with the `touch-target-too-small` warning, yielding `0 findings`).
  - **Control 2 — `±21 px` (`±8.00 dp`) host-row vertical shift under `clickable="false"`**: Under the `standalone_small_icon` `clickable="false"` control (where `small_icon_host_row` is extracted and no `touch-target-too-small` warning applies), shifting `small_icon_host_row` and its children by `+21 px` (`+8.00 dp`) produces neighbor gaps of `44.57 dp` (`+8 dp`) above and `28.57 dp` (`-8 dp`) below vs the `36.57 dp` median; shifting by `-21 px` (`-8.00 dp`) produces `28.57 dp` (`-8 dp`) above and `44.57 dp` (`+8 dp`) below. Both old revisions `d840799` and `6d14e16` emit the two expected `±8 dp` `sibling-gap-inconsistent` errors under this `clickable="false"` control.

## Unverified Items and Limitations

1. **Direct raw `adb uiautomator dump` XML, Android 14 generality, and newer algorithm revisions**: Direct `adb uiautomator dump` was not executed (device rules restrict UI/screen reads to the bound `agent-device` session). The offline cross-check used XML reconstructed from `agent-device` (`android-helper`) JSON (with icon `content-desc` mapped from `label` and `focusable="false"` on node `#29` `ScrollView`, where restoring `focusable="true"` did not change results on `b9e4fd1`, `d840799`, or `6d14e16`). Whether direct `uiautomator dump` or other Android 14 devices/builds emit `android.widget.Toolbar` or `android.view.ViewGroup` for `fixture_toolbar`, and whether any newer/latest algorithm revision satisfies the `clickable="true"` whole-row shift expectations above, remain unverified.
2. **Jetpack Compose**: Out of scope for this classic Android View fixture; Compose semantics merging (`Modifier.clickable`, `mergeDescendants`) and `TopAppBar` behavior remain unverified.
3. **Orientation, system `fontScale`, and physical devices**: Only portrait `1125x2436` (`density=2.625`) on Android 14 emulator `kook_debug` was tested. The emulator's system `fontScale` setting was not directly queried or verified (`14 sp` and `22 sp` are source-code configurations in `MainActivity.java`, and screenshots only confirm rendered line counts). Landscape layout, font-scale variations, and physical Android hardware remain unverified.
4. **Hit-target boundary completeness**: The 18 live taps probed discrete coordinates only and do not establish complete hit-target boundaries or touch-slop edges for any view.
5. **Repository hygiene**: Screenshots, temporary APKs, raw snapshot JSONs, and reconstructed XMLs were kept in ephemeral/scratch locations outside the repository and are intentionally not committed.
