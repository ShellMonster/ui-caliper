#!/usr/bin/env bash
set -euo pipefail

# Offline, zero-dependency Android View APK builder using local Android SDK tools.
# All intermediate build files and the ephemeral debug keystore are isolated in a
# temporary working directory that is always removed on exit. Only the final signed
# APK is written to the output directory, without modifying any pre-existing files.

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
APK_NAME="layout-validation-fixture-debug.apk"
TMP_BASE="${TMPDIR:-/tmp}"
TMP_BASE="${TMP_BASE%/}"

if [[ $# -gt 1 ]]; then
  echo "Usage: $0 [output-dir]" >&2
  exit 1
fi

SPECIFIED_OUT_ARG=""
HAS_SPECIFIED_OUT=0
if [[ $# -eq 1 ]]; then
  if [[ -z "$1" ]]; then
    echo "Output directory argument must not be empty." >&2
    exit 1
  fi
  SPECIFIED_OUT_ARG="$1"
  HAS_SPECIFIED_OUT=1
  if [[ ( -e "$SPECIFIED_OUT_ARG" || -L "$SPECIFIED_OUT_ARG" ) && ! -d "$SPECIFIED_OUT_ARG" ]]; then
    echo "Output path exists and is not a directory: $SPECIFIED_OUT_ARG" >&2
    exit 1
  fi
fi

BUILD_SUCCEEDED=0
WORK_DIR=""
OUT_DIR=""
FINAL_APK=""
CREATED_FINAL_APK=0
CREATED_DEFAULT_OUT_DIR=0
CREATED_SPECIFIED_OUT_DIR=0

cleanup() {
  local status=$?
  if [[ -n "$WORK_DIR" && -d "$WORK_DIR" ]]; then
    rm -rf "$WORK_DIR"
  fi
  if [[ "$BUILD_SUCCEEDED" -ne 1 ]]; then
    if [[ "$CREATED_FINAL_APK" -eq 1 && -n "$FINAL_APK" ]]; then
      rm -f "$FINAL_APK"
    fi
    if [[ "$CREATED_DEFAULT_OUT_DIR" -eq 1 && -n "$OUT_DIR" && -d "$OUT_DIR" ]]; then
      rm -rf "$OUT_DIR"
    elif [[ "$CREATED_SPECIFIED_OUT_DIR" -eq 1 && -n "$OUT_DIR" && -d "$OUT_DIR" ]]; then
      rmdir "$OUT_DIR" 2>/dev/null || true
    fi
  fi
  return "$status"
}
trap cleanup EXIT

# Pre-flight: if an explicit output directory already exists, refuse early when
# the target APK path already exists (including as a symlink or broken symlink).
if [[ "$HAS_SPECIFIED_OUT" -eq 1 && -d "$SPECIFIED_OUT_ARG" ]]; then
  EXISTING_OUT_DIR="$(cd -- "$SPECIFIED_OUT_ARG" && pwd)"
  if [[ -e "$EXISTING_OUT_DIR/$APK_NAME" || -L "$EXISTING_OUT_DIR/$APK_NAME" ]]; then
    echo "Refusing to overwrite existing path: $EXISTING_OUT_DIR/$APK_NAME" >&2
    exit 1
  fi
fi

# Validate local Android SDK and required host tools before creating any directories.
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

if [[ ! -f "$ANDROID_JAR" || ! -x "$AAPT2" || ! -x "$D8" || ! -x "$ZIPALIGN" || ! -x "$APKSIGNER" ]]; then
  echo "Incomplete Android SDK tools under $SDK_ROOT" >&2
  exit 1
fi

for tool in javac keytool zip; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Required tool not found on PATH: $tool" >&2
    exit 1
  fi
done

if [[ "$HAS_SPECIFIED_OUT" -eq 1 ]]; then
  if [[ ! -d "$SPECIFIED_OUT_ARG" ]]; then
    mkdir -p -- "$SPECIFIED_OUT_ARG"
    CREATED_SPECIFIED_OUT_DIR=1
  fi
  OUT_DIR="$(cd -- "$SPECIFIED_OUT_ARG" && pwd)"
else
  OUT_DIR="$(mktemp -d "$TMP_BASE/ui-caliper-android-fixture.XXXXXX")"
  CREATED_DEFAULT_OUT_DIR=1
fi

FINAL_APK="$OUT_DIR/$APK_NAME"
if [[ -e "$FINAL_APK" || -L "$FINAL_APK" ]]; then
  echo "Refusing to overwrite existing path: $FINAL_APK" >&2
  exit 1
fi

WORK_DIR="$(mktemp -d "$TMP_BASE/ui-caliper-android-build.XXXXXX")"
mkdir -p "$WORK_DIR/res_compiled" "$WORK_DIR/gen" "$WORK_DIR/classes" "$WORK_DIR/dex"

# 1. Compile and link resources
"$AAPT2" compile --dir "$SCRIPT_DIR/res" -o "$WORK_DIR/res_compiled/res.zip"
"$AAPT2" link \
  -I "$ANDROID_JAR" \
  --manifest "$SCRIPT_DIR/AndroidManifest.xml" \
  --java "$WORK_DIR/gen" \
  -o "$WORK_DIR/unsigned-unaligned.apk" \
  "$WORK_DIR/res_compiled/res.zip"

# 2. Compile Java sources targeting bytecode 11
javac \
  --release 11 \
  -classpath "$ANDROID_JAR" \
  -d "$WORK_DIR/classes" \
  "$WORK_DIR/gen/io/uicaliper/fixture/layoutvalidation/R.java" \
  "$SCRIPT_DIR/src/io/uicaliper/fixture/layoutvalidation/MainActivity.java"

# 3. Convert .class files to classes.dex
CLASS_FILES=()
while IFS= read -r -d '' f; do
  CLASS_FILES+=("$f")
done < <(find "$WORK_DIR/classes" -name '*.class' -print0)

"$D8" \
  --min-api 26 \
  --lib "$ANDROID_JAR" \
  --output "$WORK_DIR/dex" \
  "${CLASS_FILES[@]}"

# 4. Package classes.dex into the APK
cp "$WORK_DIR/unsigned-unaligned.apk" "$WORK_DIR/with-dex.apk"
(cd "$WORK_DIR/dex" && zip -q -u "$WORK_DIR/with-dex.apk" classes.dex)

# 5. Zipalign
"$ZIPALIGN" -f 4 "$WORK_DIR/with-dex.apk" "$WORK_DIR/unsigned-aligned.apk"

# 6. Sign with an ephemeral local debug keystore inside WORK_DIR (never retained)
KEYSTORE="$WORK_DIR/debug.keystore"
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

STAGED_APK="$WORK_DIR/$APK_NAME"
"$APKSIGNER" sign \
  --ks "$KEYSTORE" \
  --ks-pass pass:android \
  --ks-key-alias androiddebugkey \
  --key-pass pass:android \
  --out "$STAGED_APK" \
  "$WORK_DIR/unsigned-aligned.apk"

"$APKSIGNER" verify "$STAGED_APK"

# 7. Atomically claim and publish only the final signed APK without following symlinks
if ! ( set -o noclobber; : > "$FINAL_APK" ) 2>/dev/null; then
  echo "Refusing to overwrite existing path: $FINAL_APK" >&2
  exit 1
fi
CREATED_FINAL_APK=1

cat "$STAGED_APK" > "$FINAL_APK"
"$APKSIGNER" verify "$FINAL_APK"

BUILD_SUCCEEDED=1
echo "Built signed APK: $FINAL_APK"
