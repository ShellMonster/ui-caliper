# Anonymous iOS SwiftUI Layout Fixture (`LayoutLabFixture`)

Self-contained, anonymous SwiftUI app for validating `ui-caliper` iOS layout and accessibility assumptions on an iOS Simulator without modifying system settings (Dynamic Type or locale) or affecting the npm package build.

- Bundle ID: `dev.uicaliper.fixture.layoutlab`
- Scenarios:
  1. `LargeFont`: multi-line wrapped buttons under local `.environment(\.dynamicTypeSize, .accessibility3)` (`Baseline` vs `Fault` with `+8 pt` leading drift and `10 pt` vertical overlap).
  2. `NavTitle`: short 9-char title (`Workspace`) vs 47-char title (`Account Security & Billing Preferences Overview`).
  3. `Merge`: SwiftUI `Button` child semantic merging (`Baseline` vs `Fault` with `+8 pt` leading drift and `8 pt` overlap) plus an `.accessibilityElement(children: .contain)` comparison row.
  4. `RTL`: local `.environment(\.layoutDirection, .rightToLeft)` + `.accessibility1` bilingual buttons (`Baseline` vs `Fault` with `6 pt` right-rail shift and left-edge menu overflow).

## Build (Simulator)

```bash
chmod +x tools/native-fixtures/ios/build-sim.sh
APP_PATH="$(tools/native-fixtures/ios/build-sim.sh)"
echo "Built: ${APP_PATH}"
```

The script compiles into `${TMPDIR:-/tmp}/ui-caliper-ios-fixture-build` by default so no build artifacts enter the repository.

## Install on a Booted Simulator

```bash
xcrun simctl install <SIMULATOR_UDID> "${APP_PATH}"
```

Use your device automation session (e.g., `agent-device open dev.uicaliper.fixture.layoutlab --relaunch`) to launch, interact, capture snapshots, and take screenshots. See [docs/IOS_FIXTURE_VALIDATION.md](../../../docs/IOS_FIXTURE_VALIDATION.md) for measured geometry and WDA/idb comparison notes.
