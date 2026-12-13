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

By default the script creates an isolated temporary output directory via `mktemp -d` without modifying the repository, or you can pass an explicit output directory outside the repo as the first argument.

Build isolation and safety guarantees:

- All intermediate artifacts (`res_compiled`, `gen`, `classes`, `dex`, unsigned APKs) and the ephemeral `debug.keystore` are created inside a separate `mktemp -d` working directory and automatically removed on exit (both on success and failure).
- Only the final signed `layout-validation-fixture-debug.apk` is written to the output directory; existing files, subdirectories, and symlinks in an explicit output directory are never deleted or modified.
- If `layout-validation-fixture-debug.apk` already exists (including as a symlink) in the output directory, the script refuses to overwrite it and exits non-zero.
- On build failure or missing Android SDK, the script cleans up its own temporary artifacts without touching pre-existing files.

## Regression Check

```bash
bash tools/native-fixtures/android/test-build-apk.sh
```

Verifies preservation of pre-existing markers, subdirectories, symlinks, and spaces in output paths, refusal on colliding APK files/symlinks, default and explicit signed APK builds without retained intermediates or keystores, and cleanup on missing SDK or mid-build failure.

## Install (for future device verification)

```bash
adb -s <device-serial> install -r <out-dir>/layout-validation-fixture-debug.apk
```

See [docs/ANDROID_FIXTURE_VALIDATION.md](../../../docs/ANDROID_FIXTURE_VALIDATION.md) for the offline verification record, expected adapter scenarios, pending device verification items, and Android View vs. Jetpack Compose differences.
