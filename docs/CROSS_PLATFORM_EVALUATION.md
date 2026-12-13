# Cross-Platform UI Evaluation & Fault-Injection Framework

This document describes the reproducible cross-platform evaluation and single-variable fault-injection harness in `evaluation/` and `test/cross-platform-evaluation.test.ts`.

## 1. Purpose and Non-Negotiable Rules

The harness measures how reliably `ui-caliper`'s public adapters and core analyzers detect known layout defects across **Web**, **Android**, and **iOS**, while providing a typed driver extension slot for **macOS**.

Four strict evaluation invariants govern the harness:

1. **Independent ground truth**: Every `GroundTruthScene` and `GroundTruthFault` is generated purely from deterministic geometric parameters (`evaluation/scenarios.ts`, `evaluation/prng.ts`). Engine outputs are never fed back into ground truth.
2. **Paired clean and single-variable fault cases**: Each scenario emits a clean scene (`expectedFaults: []`) and a paired fault scene that mutates one geometric variable on one target element (or pair).
3. **Strict object and direction matching**: `evaluation/matcher.ts` performs 1-to-1 matching requiring exact rule, exact semantic element identity (`subjectId` and `anchorId` / `allowedAnchorIds`), and exact axis/direction match. Finding counts are never used as a substitute for object localization or direction matching.
4. **End-to-end recall denominator**: Any labeled positive whose required elements were not captured (`uncaptured`), or whose driver returned `skipped`, `unknown`, or `error` (`undecidable`), remains in `totalLabeledPositives` and therefore penalizes `endToEndRecall`. `capturedRecall` is reported separately as a diagnostic only.

## 2. Architecture

- `evaluation/types.ts`: Platform-agnostic ground-truth scene model (`GroundTruthScene`, `GroundTruthElement`, `GroundTruthFault`), `PlatformEvaluationDriver` interface, and metric/report types.
- `evaluation/prng.ts`: Seedable deterministic PRNG (FNV-1a key mixing + Mulberry32) for reproducible coordinates and sibling permutations.
- `evaluation/scenarios.ts`: 11 paired clean/fault scenarios across 4 categories (`geometry`, `spacing`, `collision`, `mobile-safe-area`).
- `evaluation/invariants.ts`: Pure mathematical transforms (`translation`, `enumeration-order`, `density-scale`, `mirror-x`) that transform both scene geometry/order and expected fault annotations in lockstep.
- `evaluation/drivers.ts`: Platform drivers exercising existing public APIs:
  - `web`: emits HTML/CSS with `data-testid`, renders in headless Chromium via Playwright, and calls `analyzeOpenPage(..., { checkPillOptical: false })`.
  - `android`: emits UIAutomator XML (`resource-id="eval:id/..."`, physical pixel bounds scaled by `density`) and calls `parseAndroidUiAutomatorXml` + `analyzeAtomsAndOptical`.
  - `ios`: emits Accessibility JSON (`name`, `rect` in `pt`) and calls `parseIosAccessibilityTree` + `analyzeAtomsAndOptical`.
  - `macos`: first-class `EvaluationPlatform` extension slot in `createDefaultDriverRegistry`. Unregistered runs record `driverStatus: 'skipped'` and count labeled positives as `undecidable` in `endToEndRecall`; registering a custom `PlatformEvaluationDriver` runs all applicable scenarios with zero framework changes.
- `evaluation/matcher.ts`: Semantic ID resolver, geometric direction resolver, and strict 1-to-1 fault matcher.
- `evaluation/metrics.ts`: Aggregation by `overall`, `byPlatform`, `byScenario`, `byRule`, and `byInvariant` (capture rate, precision, end-to-end recall, captured recall, false positives, clean FP rate, object localization rate, P95 / max / mean `deltaPx` deviation, undecidable/uncaptured counts).
- `evaluation/runner.ts` & `evaluation/cli.ts`: Programmatic runner and offline CLI (`pnpm exec tsx evaluation/cli.ts`).

## 3. Coverage Matrix

### Scenarios and Target Rules

| Scenario ID | Category | Target Rule | Platforms | Applicable Invariants |
| --- | --- | --- | --- | --- |
| `geom-x-rail-left-drift` | `geometry` | `x-rail-left-drift` | `web`, `android`, `ios`, `macos` | `base`, `translation`, `enumeration-order`, `density-scale` |
| `geom-y-rail-row-misalign` | `geometry` | `y-rail-row-misalign` | `web`, `android`, `ios`, `macos` | all 5 |
| `geom-row-height-inconsistent` | `geometry` | `row-height-inconsistent` | `web`, `android`, `ios`, `macos` | all 5 |
| `spacing-sibling-gap-inconsistent` | `spacing` | `sibling-gap-inconsistent` | `web`, `android`, `ios`, `macos` | all 5 |
| `spacing-card-padding-asymmetry` | `spacing` | `card-padding-asymmetry` | `web`, `android`, `ios`, `macos` | all 5 |
| `spacing-block-gap-collapsed` | `spacing` | `block-gap-collapsed` | `web`, `android`, `ios`, `macos` | all 5 |
| `collision-element-overlap` | `collision` | `element-overlap` | `web`, `android`, `ios`, `macos` | all 5 |
| `collision-element-crowded` | `collision` | `element-crowded` | `web`, `android`, `ios`, `macos` | all 5 |
| `collision-content-overflow` | `collision` | `content-clipped-or-overflow` | `web`, `android`, `ios`, `macos` | all 5 |
| `mobile-safe-area-violation` | `mobile-safe-area` | `safe-area-violation` | `android`, `ios` | `base`, `enumeration-order`, `density-scale`, `mirror-x` |
| `mobile-touch-target-too-small` | `mobile-safe-area` | `touch-target-too-small` | `android`, `ios` | all 5 |

### Invariant Applicability Notes

- **`translation`**: Shifts every element by `(+dx, +dy)` and expands `viewport.width` by `+2*dx` so horizontal viewport margin symmetry is preserved. Excluded from `mobile-safe-area-violation` because shifting Y changes distance to the viewport safe-area boundary.
- **`enumeration-order`**: Deterministically shuffles sibling emission order within each parent container without altering visual coordinates.
- **`density-scale`**: Varies physical scale factor (`web`: `1x` -> `2x`, `android`: `3x` -> `2x` / `2.625x`, `ios`: `3x` -> `2x`) while keeping logical coordinates invariant.
- **`mirror-x`**: Reflects all coordinates horizontally across `viewport.width` and updates directional ground truth (`left` <-> `right`, signed horizontal `deltaPx` negated). Excluded from `geom-x-rail-left-drift` on variable-width controls because `src/core/rails.ts` intentionally skips right-edge rail drift checks when `|w1 - w2| > xCaptureRadiusPx`.

## 4. Commands

```bash
# 1. Default regression + counterexample falsification tests (Vitest)
pnpm exec vitest run test/cross-platform-evaluation.test.ts

# 2. Default CLI summary (1 seed, 300 paired cases across web/android/ios)
pnpm exec tsx evaluation/cli.ts --preset default

# 3. Scaled offline evaluation (5 seeds, 1,500 paired cases)
pnpm exec tsx evaluation/cli.ts --preset scaled

# 4. Custom offline sweep with JSON report output
pnpm exec tsx evaluation/cli.ts --seeds 10 --platforms web,android,ios --out /tmp/eval-report.json
```

## 5. Measured Results (Base `main f631d31`)

### Default Preset (`seed=42`, 300 cases, 558.58 ms)

| Scope | Cases | Capture% | Precision | E2E Recall | FP | Loc% | P95 Δ | Undecidable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `overall` | 300 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 | 0 |
| `android` | 106 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 | 0 |
| `ios` | 106 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 | 0 |
| `web` | 88 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 | 0 |

### Scaled Preset (`seeds=[101, 202, 303, 404, 505]`, 1,500 cases, 2,033.1 ms)

| Scope | Cases | Capture% | Precision | E2E Recall | FP | Loc% | P95 Δ | Undecidable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `overall` | 1,500 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 | 0 |
| `android` | 530 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.15 | 0 |
| `ios` | 530 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 | 0 |
| `web` | 440 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 | 0 |
| `density-scale` (all platforms) | 310 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.19 | 0 |

Note on the measured Android `P95 Δ = 0.15 dp` (`0.19 dp` under `density-scale`): Android UIAutomator XML encodes physical integer pixel bounds `round(dp * 2.625)` at 420 dpi, and dividing back by `2.625` produces real sub-pixel quantization error up to `0.5 / 2.625 ≈ 0.19 dp`.

## 6. Counterexample / Falsification Coverage

`test/cross-platform-evaluation.test.ts` includes negative-control tests proving the evaluator fails on:

- **Wrong subject object** (exact rule, exact `deltaPx`, exact count `1 === 1`, wrong `subjectId`) -> `status: 'wrong-object'`, `truePositives: 0`, `falsePositives: 1`, `objectLocalizationRate: 0`.
- **Wrong direction** (exact rule and object, wrong direction) -> `status: 'wrong-direction'`, `directionErrors: 1`, `truePositives: 0`.
- **Missed detection** (zero findings on fault scene) -> `status: 'missed'`, `endToEndRecall: 0`.
- **Uncaptured and unknown/skipped positives** -> `status: 'uncaptured'` / `'undecidable'`, counted in `totalLabeledPositives` so `endToEndRecall` drops to `1/3` even while `capturedRecall` is `1.0`.

## 7. Scope Limitations (Synthetic vs. Real-Device Measurement)

**Do not treat synthetic evaluation numbers as real-world device or production accuracy.**

- **Synthetic native trees**: Android XML and iOS Accessibility JSON are generated deterministically from ground-truth rectangles, not captured from live ADB / WDA / `idb` sessions. Real OS accessibility drivers introduce hierarchy noise, clipped scroll views, custom canvas controls, and platform-specific accessibility tree omissions that are not modeled here.
- **No optical pixel checks**: Drivers run with `checkPillOptical: false`; pixel-level ink centering, icon-text contact, WCAG contrast, and watermark isolation are outside this geometric evaluation harness.
- **Single-layer base scenes**: Multi-layer popover/dropdown/dialog isolation and interaction recovery (`exploreLayers`) are not included in this suite.
- **Single-variable faults**: Each fault scene injects one isolated geometric defect; compound multi-fault interactions and production site layout complexity require separate real-site and device regression testing (see `docs/REAL_SITE_REGRESSION.md` and `docs/NATIVE_VALIDATION.md`).
