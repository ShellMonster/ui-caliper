#!/usr/bin/env bash
set -euo pipefail

# Offline, zero-dependency Android View APK builder using local Android SDK tools.
# Outputs all intermediate artifacts, ephemeral keystore, and final APK to an
# isolated temporary directory outside the repository by default.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -n "${1:-}" ]]; then
  mkdir -p "$1"
  OUT_DIR="$(cd "$1" && pwd)"
else
  OUT_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ui-caliper-android-fixture.XXXXXX")"
fi

SDK_ROOT="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/Library/Android/sdk}}"
if [[ ! -d "$SDK_ROOT" ]]; then
  echo "Android SDK not found at: $SDK_ROOT" >&2
  exit 1
fi

BUILD_TOOLS_DIR="$(ls -d "$SDK_ROOT"/build-tools/* 2>/dev/null | sort -V | tail -n 1 || true)"
PLATFORM_DIR="$(ls -d "$SDK_ROOT"/platforms/android-* 2>/dev/null | sort -V | tail -n 1 || true)"

if [[ -z "$BUILD_TOOLS_DIR" || -z "$PLATFORM_DIR" ]]; then
  echo "Missing Android build-tools or platform android.jar under $SDK_ROOT" >&2
  exit 1
fi

ANDROID_JAR="$PLATFORM_DIR/android.jar"
AAPT2="$BUILD_TOOLS_DIR/aapt2"
D8="$BUILD_TOOLS_DIR/d8"
ZIPALIGN="$BUILD_TOOLS_DIR/zipalign"
APKSIGNER="$BUILD_TOOLS_DIR/apksigner"

rm -rf \
  "$OUT_DIR/res_compiled" \
  "$OUT_DIR/gen" \
  "$OUT_DIR/classes" \
  "$OUT_DIR/dex" \
  "$OUT_DIR/unsigned-unaligned.apk" \
  "$OUT_DIR/with-dex.apk" \
  "$OUT_DIR/unsigned-aligned.apk" \
  "$OUT_DIR/debug.keystore" \
  "$OUT_DIR/layout-validation-fixture-debug.apk" \
  "$OUT_DIR/layout-validation-fixture-debug.apk.idsig"
mkdir -p "$OUT_DIR/res_compiled" "$OUT_DIR/gen" "$OUT_DIR/classes" "$OUT_DIR/dex"

# 1. Compile and link resources
"$AAPT2" compile --dir "$SCRIPT_DIR/res" -o "$OUT_DIR/res_compiled/res.zip"
"$AAPT2" link \
  -I "$ANDROID_JAR" \
  --manifest "$SCRIPT_DIR/AndroidManifest.xml" \
  --java "$OUT_DIR/gen" \
  -o "$OUT_DIR/unsigned-unaligned.apk" \
  "$OUT_DIR/res_compiled/res.zip"

# 2. Compile Java sources targeting bytecode 11
javac \
  --release 11 \
  -classpath "$ANDROID_JAR" \
  -d "$OUT_DIR/classes" \
  "$OUT_DIR/gen/io/uicaliper/fixture/layoutvalidation/R.java" \
  "$SCRIPT_DIR/src/io/uicaliper/fixture/layoutvalidation/MainActivity.java"

# 3. Convert .class files to classes.dex
CLASS_FILES=()
while IFS= read -r -d '' f; do
  CLASS_FILES+=("$f")
done < <(find "$OUT_DIR/classes" -name '*.class' -print0)

"$D8" \
  --min-api 26 \
  --lib "$ANDROID_JAR" \
  --output "$OUT_DIR/dex" \
  "${CLASS_FILES[@]}"

# 4. Package classes.dex into the APK
cp "$OUT_DIR/unsigned-unaligned.apk" "$OUT_DIR/with-dex.apk"
(cd "$OUT_DIR/dex" && zip -q -u "$OUT_DIR/with-dex.apk" classes.dex)

# 5. Zipalign
"$ZIPALIGN" -f 4 "$OUT_DIR/with-dex.apk" "$OUT_DIR/unsigned-aligned.apk"

# 6. Sign with an ephemeral local debug keystore (never committed)
KEYSTORE="$OUT_DIR/debug.keystore"
keytool -genkeypair \
  -keystore "$KEYSTORE" \
  -storepass android \
  -keypass android \
  -alias androiddebugkey \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000 \
  -dname "CN=Android Debug,O=Fixture,C=US" \
  >/dev/null 2>&1

FINAL_APK="$OUT_DIR/layout-validation-fixture-debug.apk"
"$APKSIGNER" sign \
  --ks "$KEYSTORE" \
  --ks-pass pass:android \
  --ks-key-alias androiddebugkey \
  --key-pass pass:android \
  --out "$FINAL_APK" \
  "$OUT_DIR/unsigned-aligned.apk"

"$APKSIGNER" verify "$FINAL_APK"
echo "Built signed APK: $FINAL_APK"
