#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP_ROOT="${TMPDIR:-/tmp}"
TMP_ROOT="${TMP_ROOT%/}"

if [[ $# -gt 1 ]]; then
  echo "Usage: $0 [output_dir]" >&2
  exit 1
fi

CUSTOM_OUT_DIR=""
if [[ $# -eq 1 ]]; then
  if [[ -z "$1" ]]; then
    echo "Error: output directory argument must not be empty." >&2
    exit 1
  fi
  CUSTOM_OUT_DIR="$1"
  if [[ "${CUSTOM_OUT_DIR}" != "/" ]]; then
    CUSTOM_OUT_DIR="${CUSTOM_OUT_DIR%/}"
  fi
  if [[ -e "${CUSTOM_OUT_DIR}" && ! -d "${CUSTOM_OUT_DIR}" ]]; then
    echo "Error: output path exists and is not a directory: ${CUSTOM_OUT_DIR}" >&2
    exit 1
  fi
  TARGET_APP="${CUSTOM_OUT_DIR}/LayoutLabFixture.app"
  if [[ -e "${TARGET_APP}" || -L "${TARGET_APP}" ]]; then
    echo "Error: refusing to overwrite existing app bundle at ${TARGET_APP}" >&2
    exit 1
  fi
fi

ARCH="${SIM_ARCH:-$(uname -m)}"
SDK_PATH="$(xcrun --sdk iphonesimulator --show-sdk-path)"
TARGET="${ARCH}-apple-ios17.0-simulator"

STAGE_DIR="$(mktemp -d "${TMP_ROOT}/ui-caliper-ios-fixture-stage.XXXXXX")"
cleanup() {
  if [[ -n "${STAGE_DIR:-}" && -d "${STAGE_DIR}" ]]; then
    rm -rf "${STAGE_DIR}"
  fi
}
trap cleanup EXIT

STAGE_APP="${STAGE_DIR}/LayoutLabFixture.app"
mkdir -p "${STAGE_APP}"

xcrun --sdk iphonesimulator swiftc \
  -sdk "${SDK_PATH}" \
  -target "${TARGET}" \
  -parse-as-library \
  -framework SwiftUI \
  -framework UIKit \
  "${SCRIPT_DIR}/Sources/FixtureApp.swift" \
  -o "${STAGE_APP}/LayoutLabFixture"

cp "${SCRIPT_DIR}/Info.plist" "${STAGE_APP}/Info.plist"
codesign --force --sign - "${STAGE_APP}" >/dev/null
codesign --verify --strict "${STAGE_APP}" >/dev/null

if [[ -n "${CUSTOM_OUT_DIR}" ]]; then
  mkdir -p "${CUSTOM_OUT_DIR}"
  APP_BUNDLE="${CUSTOM_OUT_DIR}/LayoutLabFixture.app"
  if [[ -e "${APP_BUNDLE}" || -L "${APP_BUNDLE}" ]]; then
    echo "Error: refusing to overwrite existing app bundle at ${APP_BUNDLE}" >&2
    exit 1
  fi
else
  OUT_DIR="$(mktemp -d "${TMP_ROOT}/ui-caliper-ios-fixture-build.XXXXXX")"
  APP_BUNDLE="${OUT_DIR}/LayoutLabFixture.app"
fi

mv "${STAGE_APP}" "${APP_BUNDLE}"
echo "${APP_BUNDLE}"
