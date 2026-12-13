# Android Layout Validation Fixture

Minimal, anonymous, offline-buildable **Android View** application (not Jetpack Compose) for reproducing the Android adapter boundary cases compared against PR #27 (`7bf52b5`).

- UI toolkit: classic Android View (`Toolbar`, `LinearLayout`, `ScrollView`, `TextView`, `Button`, `ImageView`), not Jetpack Compose
- Package: `io.uicaliper.fixture.layoutvalidation`
- Permissions: none (zero `<uses-permission>` entries; no network, storage, or personal data access)
- Toolchain: pure local Android SDK (`aapt2`, `javac`, `d8`, `zipalign`, `apksigner`, `keytool`), isolated from the repo's npm/TypeScript build
- Device status: **not yet verified on a live emulator or physical device** (offline build, manifest, and signature checks only)

## Build

```bash
bash tools/native-fixtures/android/build-apk.sh
```

By default the script creates an isolated temporary directory via `mktemp -d` and writes all intermediate files, an ephemeral `debug.keystore`, and `layout-validation-fixture-debug.apk` there without modifying the repository. You can also pass an explicit output directory outside the repo as the first argument.

## Install (for future device verification)

```bash
adb -s <device-serial> install -r <out-dir>/layout-validation-fixture-debug.apk
```

See [docs/ANDROID_FIXTURE_VALIDATION.md](../../../docs/ANDROID_FIXTURE_VALIDATION.md) for the offline verification record, expected adapter scenarios, pending device verification items, and Android View vs. Jetpack Compose differences.
