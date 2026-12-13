# Android Layout Validation Fixture

## Status and Scope

- **UI toolkit**: Classic Android View (`Toolbar`, `LinearLayout`, `ScrollView`, `TextView`, `Button`, `ImageView`). This fixture does **not** use Jetpack Compose.
- **Verification status**: **Offline build/manifest/signature verified + live Android 14 emulator (`kook_debug`, `emulator-5556`) verification completed** for cold launch, visual layout, coordinates/density, tap & boundary hit-testing, accessibility tree differences, and temporary offline cross-check against PR #34 (`d840799`). Direct `adb uiautomator dump` XML capture, Jetpack Compose, landscape/font-scale variations, and physical hardware remain unverified (see [Unverified Items and Limitations](#unverified-items-and-limitations)).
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
- **Visual rendering**: Cold launch of `.MainActivity` succeeded without crashes. `toolbar_title` (52 chars) rendered on a single line at `14 sp` on the `428.57 dp` viewport; both `btn_large_wrap_primary` and `btn_large_wrap_secondary` (`22 sp`) wrapped to two lines (`209 px = 79.62 dp`).

### 2. Observed Coordinates, Dimensions, and Raw Accessibility Attributes

Captured via `snapshot --raw --json` (`android-helper` backend, `captureMode=interactive-windows`, `density=2.625`):

| Resource ID (`io.uicaliper.fixture.layoutvalidation:id/...`) | Observed Raw `type` | `clickable` / `hittable` | Pixel Rect `[x, y, w, h]` | Logical Size (`dp`) | Notable Observation |
| --- | --- | --- | --- | --- | --- |
| `fixture_toolbar` | `android.view.ViewGroup` | `false` / omitted | `[0, 63, 1125, 147]` | `428.57 x 56.00` | Instantiated as `android.widget.Toolbar`, but exposed as `android.view.ViewGroup` in AccessibilityNodeInfo |
| `toolbar_title` | `android.widget.TextView` | `false` / omitted | `[42, 112, 999, 49]` | `380.57 x 18.67` | 52 chars (`> 40` char threshold); rendered on 1 line at `14 sp` |
| `counter_summary` | `android.widget.TextView` | `false` / omitted | `[42, 242, 1041, 122]` | `396.57 x 46.48` | Live counter readout updated synchronously on every tap |
| `btn_large_wrap_primary` | `android.widget.Button` | `true` / `true` | `[42, 455, 1041, 209]` | `396.57 x 79.62` | Wrapped to 2 lines; exceeds `68 dp` button height cap (GAP-1) |
| `btn_large_wrap_secondary` | `android.widget.Button` | `true` / `true` | `[42, 690, 1041, 209]` | `396.57 x 79.62` | Wrapped to 2 lines; exceeds `68 dp` button height cap (GAP-1) |
| `full_bleed_action_row` | `android.widget.LinearLayout` | `true` / `true` | `[0, 995, 1125, 137]` | `428.57 x 52.19` | `100.0%` viewport width (`> 0.94 vw`, GAP-2); child label `[42, 1037, 1041, 53]` |
| `small_icon_host_row` | `android.widget.LinearLayout` | `true` / `true` | `[42, 1228, 1041, 137]` | `396.57 x 52.19` | Clickable host row containing separately clickable 20 dp icon (GAP-4) |
| `standalone_small_icon` | `android.widget.ImageView` | `true` / `true` | `[993, 1270, 53, 53]` | `20.19 x 20.19` | Distinct interactive child (`content-desc="Standalone small info icon"`) |
| `parent_delegate_row` | `android.widget.LinearLayout` | `true` / `true` | `[42, 1461, 1041, 137]` | `396.57 x 52.19` | Clickable host row with non-clickable 20 dp icon (GAP-4 contrast) |
| `delegated_small_icon` | `android.widget.ImageView` | `false` / omitted | `[993, 1503, 53, 53]` | `20.19 x 20.19` | Non-clickable child (`content-desc="Delegated small icon"`) |
| `baseline_control_button` | `android.widget.Button` | `true` / `true` | `[42, 1694, 1041, 126]` | `396.57 x 48.00` | Standard `48 dp` control baseline |

### 3. Live Tap and Inside/Outside Boundary Verification

Each tap was dispatched via bound `agent-device press <x> <y>` and verified by reading `counter_summary` from `snapshot --raw --json` immediately before and after the tap. Starting state: `Counts: wrap1=0 wrap2=0 full=0 hostRow=0 smallIcon=0 parentDel=0 base=0`.

| # | Test Case | Tap `(x, y)` px | Position Relative to Target Bounds | Expected Delta | Observed Counter Change |
| --- | --- | --- | --- | --- | --- |
| 1 | `toolbar_title` non-clickable | `(540, 136)` | Inside `toolbar_title` `[42..1041, 112..161]` | None | No change (`0/0/0/0/0/0/0`) |
| 2 | `btn_large_wrap_primary` center | `(562, 559)` | Inside `[42..1083, 455..664]` | `wrap1 +1` | `wrap1: 0 -> 1` |
| 3 | `btn_large_wrap_primary` left margin | `(20, 559)` | Outside left edge (`x < 42`) | None | No change |
| 4 | `btn_large_wrap_secondary` center | `(562, 794)` | Inside `[42..1083, 690..899]` | `wrap2 +1` | `wrap2: 0 -> 1` |
| 5 | `full_bleed_action_row` left edge | `(10, 1063)` | Inside edge-to-edge `[0..1125, 995..1132]` | `full +1` | `full: 0 -> 1` (confirms edge hit inside `0..42 px`) |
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

### 4. Raw Accessibility Tree vs. Interactive / Visible Snapshot Differences

Comparing `snapshot --raw --json` against `snapshot -i --json` and the default collapsed agent-facing text tree on the same frame revealed concrete visibility differences:

- **Node counts**: `snapshot --raw --json` emitted **50 nodes** (23 SystemUI status-bar nodes + 27 fixture app-window nodes including `fixture_toolbar`, `toolbar_title`, `statusBarBackground`, and `navigationBarBackground`). `snapshot -i --json` emitted **18 nodes** (all under `ScrollView`), and the default text snapshot collapsed 10 helper nodes to **8 visible interactive nodes**.
- **Toolbar omission in interactive tree**: Both `fixture_toolbar` and `toolbar_title` were **completely absent** from `snapshot -i --json` because neither is clickable/hittable and both sit outside the scrollable `ScrollView`.
- **Standalone vs. delegated icon representation**: In the collapsed text view, `standalone_small_icon` (`clickable=true`) remained an independent interactive node (`@e12 [image] "Standalone small info icon"`), while `delegated_small_icon` (`clickable=false`) was merged into its parent row label (`@e14 [group] "Parent-delegated row with 20dp icon, Delegated small icon"`).

### 5. Temporary Offline Cross-Check Against PR #34 (`d840799`)

Using an ephemeral copy outside the repository, the fixture app window nodes from the live `snapshot --raw --json` (SystemUI stripped, exact observed `parentIndex` hierarchy, bounds, `clickable`, and `resource-id` preserved, paired with the live `1125x2436` PNG at `density=2.625`) were converted into an anonymized XML and analyzed offline against both baseline `b9e4fd1` and PR #34 (`d840799`). **Important caveat**: this reconstructed XML is derived from `agent-device` (`android-helper`) snapshot JSON and must **not** be treated as a direct raw `adb uiautomator dump` XML or a Jetpack Compose semantics tree.

| Parser Revision & Input Variant | Extracted Atoms | Extracted Targets & Findings Summary |
| --- | --- | --- |
| Baseline `b9e4fd1` (observed `fixture_toolbar` = `android.view.ViewGroup`) | **2** | Only `parent_delegate_row` (`396.57x52.19 dp`) and `baseline_control_button` (`396.57x48.00 dp`); **0 findings**. Misses GAP-1 wrapped buttons, GAP-2 full-bleed row, GAP-3 toolbar title, and GAP-4 standalone 20 dp icon. |
| PR #34 `d840799` (observed `fixture_toolbar` = `android.view.ViewGroup`) | **6** | Extracts `btn_large_wrap_primary` (`79.62 dp`), `btn_large_wrap_secondary` (`79.62 dp`), `full_bleed_action_row` (`428.57 dp`), `standalone_small_icon` (`20.19x20.19 dp`, suppressing `small_icon_host_row`), `parent_delegate_row`, and `baseline_control_button`. Emits **3 findings**: `touch-target-too-small` warning on `standalone_small_icon` (`20.19x20.19 dp < 48x48 dp`) and 2 `sibling-gap-inconsistent` errors (`52.57 dp` vs `36.57 dp`, caused by the vertically centered `20.19 dp` icon replacing the `52.19 dp` host row in the sibling column). Still misses `toolbar_title` because `fixture_toolbar` reported `android.view.ViewGroup`. |
| PR #34 `d840799` counterfactual (`fixture_toolbar` class overridden to `android.widget.Toolbar`) | **7** | Additionally extracts `toolbar_title` (`heading/heading`, `inNav=true`, `380.57x18.66 dp`, 52 chars) alongside the same 6 controls and 3 findings—confirming GAP-3 logic succeeds when the toolbar node reports `android.widget.Toolbar`, while exposing a real Android 14 accessibility class-name gap (`android.view.ViewGroup`) under `android-helper`. |

## Unverified Items and Limitations

1. **Direct raw `adb uiautomator dump` XML**: Not executed (device rules restrict UI/screen reads to the bound `agent-device` session). Whether direct `uiautomator dump` on Android 14 emits `android.widget.Toolbar` or `android.view.ViewGroup` for `fixture_toolbar` remains unverified.
2. **Jetpack Compose**: Out of scope for this classic Android View fixture; Compose semantics merging (`Modifier.clickable`, `mergeDescendants`) and `TopAppBar` behavior remain unverified.
3. **Orientation, font scaling, and physical devices**: Only portrait `1125x2436` (`density=2.625`, default font scale) on Android 14 emulator `kook_debug` was tested. Landscape layout, `fontScale > 1.0` (which would force `toolbar_title` to wrap to 2 lines), and physical Android hardware remain unverified.
4. **Repository hygiene**: Screenshots, temporary APKs, raw snapshot JSONs, and reconstructed XMLs were kept in ephemeral/scratch locations outside the repository and are intentionally not committed.
