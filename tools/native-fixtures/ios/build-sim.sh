#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="${1:-${TMPDIR:-/tmp}/ui-caliper-ios-fixture-build}"
APP_BUNDLE="${OUT_DIR}/LayoutLabFixture.app"
ARCH="${SIM_ARCH:-$(uname -m)}"
SDK_PATH="$(xcrun --sdk iphonesimulator --show-sdk-path)"
TARGET="${ARCH}-apple-ios17.0-simulator"

rm -rf "${APP_BUNDLE}"
mkdir -p "${APP_BUNDLE}"

xcrun --sdk iphonesimulator swiftc \
  -sdk "${SDK_PATH}" \
  -target "${TARGET}" \
  -parse-as-library \
  -framework SwiftUI \
  -framework UIKit \
  "${SCRIPT_DIR}/Sources/FixtureApp.swift" \
  -o "${APP_BUNDLE}/LayoutLabFixture"

cp "${SCRIPT_DIR}/Info.plist" "${APP_BUNDLE}/Info.plist"
codesign --force --sign - "${APP_BUNDLE}" >/dev/null 2>&1 || true

echo "${APP_BUNDLE}"
