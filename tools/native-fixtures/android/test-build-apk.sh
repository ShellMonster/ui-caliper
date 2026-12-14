#!/usr/bin/env bash
set -euo pipefail

# Lightweight regression check for tools/native-fixtures/android/build-apk.sh.
# Runs fully offline with zero device operations and cleans up all temp dirs.

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
BUILD_SCRIPT="$SCRIPT_DIR/build-apk.sh"
APK_NAME="layout-validation-fixture-debug.apk"

TMP_BASE="${TMPDIR:-/tmp}"
TMP_BASE="${TMP_BASE%/}"
TEST_ROOT="$(mktemp -d "$TMP_BASE/ui-caliper-build-apk-test.XXXXXX")"
trap 'rm -rf "$TEST_ROOT"' EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

assert_file_content() {
  local path="$1"
  local expected="$2"
  [[ -f "$path" && ! -L "$path" ]] || fail "Expected regular file at $path"
  local actual
  actual="$(cat "$path")"
  [[ "$actual" == "$expected" ]] || fail "Content mismatch at $path: expected '$expected', got '$actual'"
}

assert_dir_empty() {
  local dir="$1"
  local entries
  entries="$(ls -A "$dir")"
  [[ -z "$entries" ]] || fail "Expected empty directory $dir, found: $entries"
}

SDK_ROOT="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/Library/Android/sdk}}"
BUILD_TOOLS_DIR="$(ls -d "$SDK_ROOT"/build-tools/* 2>/dev/null | sort -V | tail -n 1 || true)"
APKSIGNER="${BUILD_TOOLS_DIR:+$BUILD_TOOLS_DIR/apksigner}"

if [[ ! -d "$SDK_ROOT" || -z "$BUILD_TOOLS_DIR" || ! -x "$APKSIGNER" ]]; then
  fail "Local Android SDK with apksigner is required to run full regression checks (checked $SDK_ROOT)"
fi

# ---------------------------------------------------------------------------
# 1. Pre-populated output directory with spaces, markers, subdirs, symlinks
# ---------------------------------------------------------------------------
SANDBOX_1="$TEST_ROOT/tmp-1"
mkdir -p "$SANDBOX_1"

EXT_DIR="$TEST_ROOT/external target dir"
mkdir -p "$EXT_DIR"
printf 'external-file-sentinel' > "$EXT_DIR/target-file.txt"
printf 'external-dir-sentinel' > "$EXT_DIR/nested.txt"

SPEC_OUT="$TEST_ROOT/out dir with spaces"
mkdir -p \
  "$SPEC_OUT/gen" \
  "$SPEC_OUT/classes" \
  "$SPEC_OUT/dex" \
  "$SPEC_OUT/res_compiled" \
  "$SPEC_OUT/existing sub dir"

printf 'marker-sentinel' > "$SPEC_OUT/keep-marker.txt"
printf 'gen-sentinel' > "$SPEC_OUT/gen/existing.txt"
printf 'classes-sentinel' > "$SPEC_OUT/classes/existing.class"
printf 'dex-sentinel' > "$SPEC_OUT/dex/existing.dex"
printf 'res-sentinel' > "$SPEC_OUT/res_compiled/existing.zip"
printf 'keystore-sentinel' > "$SPEC_OUT/debug.keystore"
printf 'unsigned-unaligned-sentinel' > "$SPEC_OUT/unsigned-unaligned.apk"
printf 'with-dex-sentinel' > "$SPEC_OUT/with-dex.apk"
printf 'unsigned-aligned-sentinel' > "$SPEC_OUT/unsigned-aligned.apk"
printf 'idsig-sentinel' > "$SPEC_OUT/$APK_NAME.idsig"
printf 'nested-sub-sentinel' > "$SPEC_OUT/existing sub dir/nested file.txt"

ln -s "$EXT_DIR/target-file.txt" "$SPEC_OUT/symlink-file"
ln -s "$EXT_DIR" "$SPEC_OUT/symlink-dir"

OUT_1="$(TMPDIR="$SANDBOX_1" bash "$BUILD_SCRIPT" "$SPEC_OUT")"
[[ "$OUT_1" == *"Built signed APK: $SPEC_OUT/$APK_NAME"* ]] || fail "Unexpected build output: $OUT_1"
[[ -f "$SPEC_OUT/$APK_NAME" && ! -L "$SPEC_OUT/$APK_NAME" ]] || fail "Missing built APK in $SPEC_OUT"
"$APKSIGNER" verify "$SPEC_OUT/$APK_NAME"

assert_file_content "$SPEC_OUT/keep-marker.txt" "marker-sentinel"
assert_file_content "$SPEC_OUT/gen/existing.txt" "gen-sentinel"
assert_file_content "$SPEC_OUT/classes/existing.class" "classes-sentinel"
assert_file_content "$SPEC_OUT/dex/existing.dex" "dex-sentinel"
assert_file_content "$SPEC_OUT/res_compiled/existing.zip" "res-sentinel"
assert_file_content "$SPEC_OUT/debug.keystore" "keystore-sentinel"
assert_file_content "$SPEC_OUT/unsigned-unaligned.apk" "unsigned-unaligned-sentinel"
assert_file_content "$SPEC_OUT/with-dex.apk" "with-dex-sentinel"
assert_file_content "$SPEC_OUT/unsigned-aligned.apk" "unsigned-aligned-sentinel"
assert_file_content "$SPEC_OUT/$APK_NAME.idsig" "idsig-sentinel"
assert_file_content "$SPEC_OUT/existing sub dir/nested file.txt" "nested-sub-sentinel"
[[ -L "$SPEC_OUT/symlink-file" ]] || fail "symlink-file was not preserved as symlink"
[[ -L "$SPEC_OUT/symlink-dir" ]] || fail "symlink-dir was not preserved as symlink"
assert_file_content "$EXT_DIR/target-file.txt" "external-file-sentinel"
assert_file_content "$EXT_DIR/nested.txt" "external-dir-sentinel"
assert_dir_empty "$SANDBOX_1"
echo "PASS [1/5]: specified output dir with spaces/markers/subdirs/symlinks preserved & signed APK verified"

# ---------------------------------------------------------------------------
# 2. Same-named APK refusal (regular file, symlink, and dangling symlink)
# ---------------------------------------------------------------------------
SANDBOX_2="$TEST_ROOT/tmp-2"
mkdir -p "$SANDBOX_2"

COLLIDE_FILE_DIR="$TEST_ROOT/collide file dir"
mkdir -p "$COLLIDE_FILE_DIR"
printf 'existing-apk-sentinel' > "$COLLIDE_FILE_DIR/$APK_NAME"
if TMPDIR="$SANDBOX_2" bash "$BUILD_SCRIPT" "$COLLIDE_FILE_DIR" >/dev/null 2>&1; then
  fail "Expected refusal when $APK_NAME already exists as a regular file"
fi
assert_file_content "$COLLIDE_FILE_DIR/$APK_NAME" "existing-apk-sentinel"
assert_dir_empty "$SANDBOX_2"

COLLIDE_SYMLINK_DIR="$TEST_ROOT/collide symlink dir"
mkdir -p "$COLLIDE_SYMLINK_DIR"
printf 'symlink-apk-target' > "$TEST_ROOT/apk-symlink-target.bin"
ln -s "$TEST_ROOT/apk-symlink-target.bin" "$COLLIDE_SYMLINK_DIR/$APK_NAME"
if TMPDIR="$SANDBOX_2" bash "$BUILD_SCRIPT" "$COLLIDE_SYMLINK_DIR" >/dev/null 2>&1; then
  fail "Expected refusal when $APK_NAME already exists as a symlink"
fi
[[ -L "$COLLIDE_SYMLINK_DIR/$APK_NAME" ]] || fail "Colliding APK symlink was modified"
assert_file_content "$TEST_ROOT/apk-symlink-target.bin" "symlink-apk-target"
assert_dir_empty "$SANDBOX_2"

COLLIDE_DANGLING_DIR="$TEST_ROOT/collide dangling dir"
mkdir -p "$COLLIDE_DANGLING_DIR"
DANGLING_TARGET="$TEST_ROOT/must-not-be-created.apk"
ln -s "$DANGLING_TARGET" "$COLLIDE_DANGLING_DIR/$APK_NAME"
if TMPDIR="$SANDBOX_2" bash "$BUILD_SCRIPT" "$COLLIDE_DANGLING_DIR" >/dev/null 2>&1; then
  fail "Expected refusal when $APK_NAME already exists as a dangling symlink"
fi
[[ -L "$COLLIDE_DANGLING_DIR/$APK_NAME" ]] || fail "Dangling APK symlink was removed"
[[ ! -e "$DANGLING_TARGET" ]] || fail "Dangling symlink target was unexpectedly created"
assert_dir_empty "$SANDBOX_2"
echo "PASS [2/5]: existing APK regular file, symlink, and dangling symlink safely refused"

# ---------------------------------------------------------------------------
# 3. Default output directory signed build (no intermediates/keystore retained)
# ---------------------------------------------------------------------------
SANDBOX_3="$TEST_ROOT/tmp-3"
mkdir -p "$SANDBOX_3"

OUT_3="$(TMPDIR="$SANDBOX_3" bash "$BUILD_SCRIPT")"
DEFAULT_APK="${OUT_3##*Built signed APK: }"
[[ -f "$DEFAULT_APK" ]] || fail "Default build APK missing: $DEFAULT_APK"
"$APKSIGNER" verify "$DEFAULT_APK"

DEFAULT_OUT_DIR="$(dirname -- "$DEFAULT_APK")"
DEFAULT_ENTRIES="$(ls -A "$DEFAULT_OUT_DIR")"
[[ "$DEFAULT_ENTRIES" == "$APK_NAME" ]] || fail "Default output dir should contain only $APK_NAME, found: $DEFAULT_ENTRIES"

SANDBOX_3_ENTRIES="$(ls -A "$SANDBOX_3")"
[[ "$SANDBOX_3_ENTRIES" == "$(basename -- "$DEFAULT_OUT_DIR")" ]] || fail "Leaked temp directories in TMPDIR: $SANDBOX_3_ENTRIES"
echo "PASS [3/5]: default output dir signed build contains only final APK and no leaked work dir"

# ---------------------------------------------------------------------------
# 4. Missing Android SDK failure and cleanup
# ---------------------------------------------------------------------------
SANDBOX_4="$TEST_ROOT/tmp-4"
mkdir -p "$SANDBOX_4"
MISSING_SDK="$TEST_ROOT/no-such-sdk"

if ANDROID_SDK_ROOT="$MISSING_SDK" ANDROID_HOME="$MISSING_SDK" TMPDIR="$SANDBOX_4" bash "$BUILD_SCRIPT" >/dev/null 2>&1; then
  fail "Expected failure when Android SDK is missing (default out dir)"
fi
assert_dir_empty "$SANDBOX_4"

MISSING_EXISTING_OUT="$TEST_ROOT/missing sdk existing out"
mkdir -p "$MISSING_EXISTING_OUT"
printf 'keep-on-missing-sdk' > "$MISSING_EXISTING_OUT/marker.txt"
if ANDROID_SDK_ROOT="$MISSING_SDK" ANDROID_HOME="$MISSING_SDK" TMPDIR="$SANDBOX_4" bash "$BUILD_SCRIPT" "$MISSING_EXISTING_OUT" >/dev/null 2>&1; then
  fail "Expected failure when Android SDK is missing (existing out dir)"
fi
assert_file_content "$MISSING_EXISTING_OUT/marker.txt" "keep-on-missing-sdk"
[[ ! -e "$MISSING_EXISTING_OUT/$APK_NAME" ]] || fail "APK should not exist after missing SDK failure"
assert_dir_empty "$SANDBOX_4"

MISSING_NEW_OUT="$TEST_ROOT/missing sdk new out"
if ANDROID_SDK_ROOT="$MISSING_SDK" ANDROID_HOME="$MISSING_SDK" TMPDIR="$SANDBOX_4" bash "$BUILD_SCRIPT" "$MISSING_NEW_OUT" >/dev/null 2>&1; then
  fail "Expected failure when Android SDK is missing (new out dir)"
fi
[[ ! -e "$MISSING_NEW_OUT" ]] || fail "New output dir should not be created when SDK is missing"
assert_dir_empty "$SANDBOX_4"
echo "PASS [4/5]: missing Android SDK fails cleanly with zero leftover files or temp dirs"

# ---------------------------------------------------------------------------
# 5. Mid-build failure cleanup (stub SDK failing at aapt2)
# ---------------------------------------------------------------------------
SANDBOX_5="$TEST_ROOT/tmp-5"
mkdir -p "$SANDBOX_5"
FAKE_SDK="$TEST_ROOT/fake-sdk"
mkdir -p "$FAKE_SDK/build-tools/99.0.0" "$FAKE_SDK/platforms/android-35"
: > "$FAKE_SDK/platforms/android-35/android.jar"
for tool in aapt2 d8 zipalign apksigner; do
  printf '#!/usr/bin/env bash\nexit 1\n' > "$FAKE_SDK/build-tools/99.0.0/$tool"
  chmod +x "$FAKE_SDK/build-tools/99.0.0/$tool"
done

if ANDROID_SDK_ROOT="$FAKE_SDK" ANDROID_HOME="$FAKE_SDK" TMPDIR="$SANDBOX_5" bash "$BUILD_SCRIPT" >/dev/null 2>&1; then
  fail "Expected failure with failing stub aapt2 (default out dir)"
fi
assert_dir_empty "$SANDBOX_5"

FAIL_EXISTING_OUT="$TEST_ROOT/fail existing out"
mkdir -p "$FAIL_EXISTING_OUT"
printf 'keep-on-build-fail' > "$FAIL_EXISTING_OUT/marker.txt"
if ANDROID_SDK_ROOT="$FAKE_SDK" ANDROID_HOME="$FAKE_SDK" TMPDIR="$SANDBOX_5" bash "$BUILD_SCRIPT" "$FAIL_EXISTING_OUT" >/dev/null 2>&1; then
  fail "Expected failure with failing stub aapt2 (existing out dir)"
fi
assert_file_content "$FAIL_EXISTING_OUT/marker.txt" "keep-on-build-fail"
[[ ! -e "$FAIL_EXISTING_OUT/$APK_NAME" ]] || fail "APK should not exist after mid-build failure"
assert_dir_empty "$SANDBOX_5"

FAIL_NEW_OUT="$TEST_ROOT/fail new out"
if ANDROID_SDK_ROOT="$FAKE_SDK" ANDROID_HOME="$FAKE_SDK" TMPDIR="$SANDBOX_5" bash "$BUILD_SCRIPT" "$FAIL_NEW_OUT" >/dev/null 2>&1; then
  fail "Expected failure with failing stub aapt2 (new out dir)"
fi
[[ ! -e "$FAIL_NEW_OUT" ]] || fail "Newly created output dir should be cleaned up on mid-build failure"
assert_dir_empty "$SANDBOX_5"
echo "PASS [5/5]: mid-build failure cleans up working dir and own outputs without touching existing files"

echo "ALL REGRESSION CHECKS PASSED"
