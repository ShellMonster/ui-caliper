# Android Layout Validation Fixture

## Status and Scope

- **UI toolkit**: Classic Android View (`Toolbar`, `LinearLayout`, `ScrollView`, `TextView`, `Button`, `ImageView`). This fixture does **not** use Jetpack Compose.
- **Verification status**: **Offline source, build, manifest, and signature checks only; on-device verification incomplete.** During device validation attempts, the device tooling reported that the APK was installed, but the Android system remained unresponsive even after a data-preserving restart. As a result, interactive launch/tap flows were not completed, and no actual on-device hit-target or rendering conclusions were established. Actual on-device rendering, tap interaction, and accessibility tree extraction remain **unverified** and will be appended separately once a healthy device session is available.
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

[MainActivity.java](../tools/native-fixtures/android/src/io/uicaliper/fixture/layoutvalidation/MainActivity.java) constructs six Android View targets plus a top `counter_summary` `TextView` that tracks independent click counts (`wrap1`, `wrap2`, `full`, `hostRow`, `smallIcon`, `parentDel`, `base`). All runtime behavior below is **expected from source inspection and has not yet been executed on a device**.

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

## Pending Device Verification Items

The following checks have **not** been executed and are required before claiming on-device validation:

1. Confirm cold launch of `.MainActivity` without crashes on a healthy Android emulator or physical device (previous device attempts reported APK installation, but the Android system remained unresponsive even after a data-preserving restart).
2. Tap each interactive target (`btn_large_wrap_primary`, `btn_large_wrap_secondary`, `full_bleed_action_row`, `small_icon_host_row`, `standalone_small_icon`, `parent_delegate_row`, `baseline_control_button`) and confirm `counter_summary` increments each counter independently (especially `hostRow` vs. `smallIcon`).
3. Capture a live UIAutomator XML tree and matching screenshot, record exact viewport dimensions and density, and confirm actual bounds (dp) for `toolbar_title`, the wrapped buttons, the full-bleed row, and both 20 dp icons.
4. Run `ui-caliper` Android adapter analysis against the captured tree and screenshot to record actual extracted atoms and findings for GAP-1 through GAP-4.
5. Append the anonymized device capture summary and findings in a follow-up update.
