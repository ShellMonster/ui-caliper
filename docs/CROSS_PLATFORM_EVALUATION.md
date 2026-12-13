# Cross-Platform UI Evaluation & Fault-Injection Framework

This document describes the reproducible cross-platform evaluation and single-variable fault-injection harness in `evaluation/`, `test/cross-platform-evaluation.test.ts`, and `test/macos-evaluation.test.ts`.

## 1. Purpose and Non-Negotiable Rules

The harness measures how reliably `ui-caliper`'s public adapters and core analyzers detect known layout defects across **Web**, **Android**, and **iOS** (default 3-platform gate), plus an explicit opt-in offline **macOS** driver backed by Protocol 1.0.0 AX capture parsing (`--preset four-platform`, `--preset four-platform-scaled`, or `--with-macos-offline`).

Five strict evaluation invariants govern the harness:

1. **Independent ground truth**: Every `GroundTruthScene` and `GroundTruthFault` is generated purely from deterministic geometric parameters (`evaluation/scenarios.ts`, `evaluation/prng.ts`). Engine outputs are never fed back into ground truth.
2. **Paired clean and single-variable fault cases with shared invariant parameters**: Each scenario emits a clean scene (`expectedFaults: []`) and a paired fault scene that mutates one geometric variable (plus necessary derived container geometry to avoid secondary faults). `applyInvariantTransformPair` derives random parameters from `(seed, scenarioId, invariant)` without `variant`, so every `(clean, fault)` pair shares identical translation `(dx, dy)`, viewport size, sibling enumeration order, and scale factor.
3. **Strict rule, object, axis, direction, signed-delta, and rect-relation matching**: `evaluation/matcher.ts` performs 1-to-1 matching requiring exact rule, exact semantic element identity (`subjectId` and `anchorId` / `allowedAnchorIds`), exact `finding.axis`, exact direction, finite signed `deltaPx` within a unit-aware quantization bound, and a valid subject/anchor rectangle geometric relationship. Wrong axis, reversed sign, non-finite values, or out-of-tolerance magnitudes are rejected (`wrong-direction` or `wrong-delta`) and counted as false negatives and false positives.
4. **End-to-end recall and `byRule` clean-sample denominators**: Any labeled positive whose required elements were not captured (`uncaptured`), or whose driver returned `skipped`, `unknown`, or `error` (`undecidable`), remains in `totalLabeledPositives` and penalizes `endToEndRecall`. `byRule` retains all applicable clean cases (`variant === 'clean' && targetRule === rule`) even when zero alarms fire, so 1 false positive across 2 clean cases reports a 50% clean FP rate rather than 100%.
5. **Failure preservation and honest CLI exit**: Per-driver `setup()` failures (such as Chromium launch failure) are caught and recorded as `driverStatus: 'error'` cases on that platform without aborting the remaining platforms. `evaluation/cli.ts` exits non-zero whenever any case has a non-`ok` driver status, false negative, false positive, uncaptured/undecidable positive, or empty suite.

## 2. Architecture

- `evaluation/types.ts`: Platform-agnostic ground-truth scene model (`GroundTruthScene`, `GroundTruthElement`, `GroundTruthFault`), `PlatformEvaluationDriver` interface, per-unit deviation metrics (`UnitDeviationMetrics`), and report types.
- `evaluation/prng.ts`: Seedable deterministic PRNG (FNV-1a key mixing + Mulberry32) for reproducible coordinates and sibling permutations.
- `evaluation/scenarios.ts`: 11 paired clean/fault scenario templates across 4 categories (`geometry`, `spacing`, `collision`, `mobile-safe-area`).
- `evaluation/invariants.ts`: Pure mathematical transforms (`translation`, `enumeration-order`, `density-scale`, `mirror-x`) applied via `applyInvariantTransformPair` so paired clean/fault scenes stay locked together.
- `evaluation/drivers.ts`: Platform drivers exercising existing public APIs:
  - `web`: emits HTML/CSS with `data-testid`, renders in headless Chromium via Playwright, and calls `analyzeOpenPage(..., { checkPillOptical: false })`.
  - `android`: emits UIAutomator XML (`resource-id="eval:id/..."`, physical integer pixel bounds scaled by `density`) and calls `parseAndroidUiAutomatorXml` + `analyzeAtomsAndOptical`.
  - `ios`: emits Accessibility JSON (`name`, `rect` in `pt`) and calls `parseIosAccessibilityTree` + `analyzeAtomsAndOptical`.
  - `macos`: offline Protocol 1.0.0 AX driver (`emitMacosCaptureProtocolJson` + `createMacosEvaluationDriver`) exercising `parseMacOSCaptureResponse` + `buildMacOSSnapshot` + `analyzeAtomsAndOptical` (never fabricating `VisualAtom` directly and never invoking live macOS window capture). Covers `2x` Retina main-display and `1x` external secondary-display scale factors, negative multi-display global coordinates (`globalOriginPt`), and all 9 desktop-applicable scenarios while excluding mobile-only rules (`safe-area-violation`, `touch-target-too-small`). Enabled only via explicit opt-in (`--preset four-platform`, `--preset four-platform-scaled`, `--with-macos-offline`, `enableMacosOfflineDriver: true`, or custom `drivers`); unopted `macos` runs continue to record `driverStatus: 'skipped'` and count labeled positives as `undecidable` in `endToEndRecall`, keeping the original 3-platform default gate unchanged.
- `evaluation/matcher.ts`: Semantic ID resolver, rule-contract axis/direction/signed-delta/rect validator, and unit-aware quantization tolerance calculator (`computeQuantizationTolerance`).
- `evaluation/metrics.ts`: Aggregation by `overall`, `byUnit`, `byPlatform`, `byScenario`, `byRule`, and `byInvariant`, with `deviationByUnit` separating `px`, `dp`, and `pt` P95/max/mean errors so units are never conflated.
- `evaluation/runner.ts` & `evaluation/cli.ts`: Programmatic runner with isolated per-driver setup error handling and offline CLI (`pnpm exec tsx evaluation/cli.ts`).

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

- **`translation`**: Shifts every element by a pair-shared `(+dx, +dy)` and expands `viewport.width` by `+2*dx` so horizontal viewport margin symmetry is preserved. Excluded from `mobile-safe-area-violation` because shifting Y changes distance to the viewport safe-area boundary.
- **`enumeration-order`**: Deterministically shuffles sibling emission order within each parent container using a variant-independent PRNG key without altering visual coordinates.
- **`density-scale`**: Varies physical scale factor (`web`: `1x` -> `2x`, `android`: `3x` -> `2x` / `2.625x`, `ios`: `3x` -> `2x`, `macos`: `2x` -> `1x` with negative secondary-display global coordinates) while keeping logical coordinates invariant.
- **`mirror-x`**: Reflects all coordinates horizontally across `viewport.width` and updates directional ground truth (`left` <-> `right`, signed horizontal `deltaPx` negated). Excluded from `geom-x-rail-left-drift` on variable-width controls because `src/core/rails.ts` intentionally skips right-edge rail drift checks when `|w1 - w2| > xCaptureRadiusPx`.

## 4. Commands

```bash
# 1. Default regression + counterexample falsification tests (Vitest)
pnpm exec vitest run test/cross-platform-evaluation.test.ts test/macos-evaluation.test.ts

# 2. Default 3-platform CLI summary (1 seed, 300 paired cases across web/android/ios)
pnpm exec tsx evaluation/cli.ts --preset default

# 3. Scaled 3-platform offline evaluation (5 seeds, 1,500 paired cases)
pnpm exec tsx evaluation/cli.ts --preset scaled

# 4. Explicit 4-platform offline evaluation including macOS AX Protocol 1.0.0 driver
pnpm exec tsx evaluation/cli.ts --preset four-platform
pnpm exec tsx evaluation/cli.ts --preset four-platform-scaled

# 5. Standalone macOS offline sweep (requires explicit --with-macos-offline opt-in)
pnpm exec tsx evaluation/cli.ts --platforms macos --with-macos-offline

# 6. Custom offline sweep with JSON report output
pnpm exec tsx evaluation/cli.ts --seeds 10 --platforms web,android,ios --out /tmp/eval-report.json
```

## 5. Measured Results (Per-Unit P95 & Max Error)

### Default Preset (`seed=42`, 300 cases, 2,106.74 ms)

| Unit / Platform | Cases | Capture% | Precision | E2E Recall | FP | Loc% | P95 Δ | Max Δ | Undecidable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `dp` (`android`) | 106 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 dp | 0.00 dp | 0 |
| `pt` (`ios`) | 106 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 pt | 0.00 pt | 0 |
| `px` (`web`) | 88 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 px | 0.00 px | 0 |

### Scaled Preset (`seeds=[101, 202, 303, 404, 505]`, 1,500 cases, 8,513.09 ms)

| Unit / Platform | Cases | Capture% | Precision | E2E Recall | FP | Loc% | P95 Δ | Max Δ | Undecidable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `dp` (`android`) | 530 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.15 dp | 0.29 dp | 0 |
| `pt` (`ios`) | 530 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 pt | 0.00 pt | 0 |
| `px` (`web`) | 440 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 px | 0.00 px | 0 |

### Explicit Four-Platform Preset (`--preset four-platform`, `seed=42`, 388 cases, ~1.4 s)

| Unit / Platform | Cases | Capture% | Precision | E2E Recall | FP | Loc% | P95 Δ | Max Δ | Undecidable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `dp` (`android`) | 106 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 dp | 0.00 dp | 0 |
| `pt` (`ios`) | 106 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 pt | 0.00 pt | 0 |
| `pt` (`macos`) | 88 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 pt | 0.00 pt | 0 |
| `px` (`web`) | 88 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 px | 0.00 px | 0 |

### Explicit Four-Platform Scaled Preset (`--preset four-platform-scaled`, `seeds=[101, 202, 303, 404, 505]`, 1,940 cases, ~2.8 s)

| Unit / Platform | Cases | Capture% | Precision | E2E Recall | FP | Loc% | P95 Δ | Max Δ | Undecidable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `dp` (`android`) | 530 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.15 dp | 0.29 dp | 0 |
| `pt` (`ios`) | 530 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 pt | 0.00 pt | 0 |
| `pt` (`macos`) | 440 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 pt | 0.00 pt | 0 |
| `px` (`web`) | 440 | 100.0% | 100.0% | 100.0% | 0 | 100.0% | 0.00 px | 0.00 px | 0 |

*Evidence scope*: Every report includes an `evidenceSummary` (printed under `=== Evidence Scope ===`) explicitly reporting `syntheticOnly=true`, `liveCaptureCases=0`, `geometryOnlyCases`, `opticalCheckedCases=0`, `negativeGlobalCoordCases` (36 in `four-platform`, 180 in `four-platform-scaled`), `excludedInapplicableRules` (`web` and `macos` exclude `safe-area-violation` and `touch-target-too-small`), and raw counts of `uncapturedPositives`, `falsePositives`, `unknownCases`, `skippedCases`, and `errorCases`.

### Android `2.625` Quantization Error Bound

Android UIAutomator XML encodes each rectangle edge as an integer physical pixel `round(dp * density)`. Dividing back by `density` introduces per-edge quantization error up to `0.5 / density`:

- **Single-edge rules** (`safe-area-violation`, comparing one quantized edge against an exact inset): worst-case bound is `0.5 / 2.625 ≈ 0.19 dp`.
- **Two-edge subtraction rules** (`x-rail-left-drift`, `y-rail-row-misalign`, `block-gap-collapsed`, `element-overlap`, `element-crowded`, `content-clipped-or-overflow`, `touch-target-too-small`): subtracting two independently rounded edges doubles the worst-case bound to `2 × (0.5 / 2.625) = 1.0 / 2.625 ≈ 0.38 dp` (explaining the observed `Max Δ = 0.29 dp` in the scaled run, which exceeds the single-edge `0.19 dp` bound).
- **Four-edge combination rules** (`card-padding-asymmetry`, `sibling-gap-inconsistent`, `row-height-inconsistent`): combining four independently rounded edges has theoretical worst-case bound `4 × (0.5 / 2.625) = 2.0 / 2.625 ≈ 0.76 dp`.

`computeQuantizationTolerance(rule, unit, scaleFactor)` derives acceptance bounds strictly from `(rule, unit, scaleFactor)` plus `0.05` intermediate `round2` margin, never from engine output, and records both `unit` and `toleranceReason` on every `FaultMatchDetail`.

## 6. Counterexample / Falsification Coverage

`test/cross-platform-evaluation.test.ts` includes automated negative-control tests proving the evaluator fails on:

- **Wrong subject/anchor object** (exact rule, exact `deltaPx`, exact count `1 === 1`, wrong `subjectId`) -> `status: 'wrong-object'`, `truePositives: 0`, `falsePositives: 1`, `objectLocalizationRate: 0`.
- **Wrong axis across all 11 scenarios** (including Android `seed=101` `x-rail-left-drift` `+6` mutated to `axis: 'y', deltaPx: -999`) -> `status: 'wrong-direction'`, `truePositives: 0`, `falsePositives: 1`.
- **Reversed sign, non-finite `deltaPx`, and out-of-tolerance magnitude across all 11 scenarios** -> `status: 'wrong-direction'` or `'wrong-delta'`, `truePositives: 0`.
- **Broken rectangle geometry relations** (disjoint rects claiming `element-overlap`, contained child claiming `content-clipped-or-overflow`) -> `status: 'wrong-direction'`, `truePositives: 0`.
- **Pair-shared invariant integrity** across all 1,500 scaled scenes (verifying identical viewport, scale factor, element order, and exact clean-vs-fault diffs).
- **`byRule` clean sample retention & denominator integrity**: 1 FP in 2 clean cases yields `0.5` (50%) in both `overall` and `byRule`; cross-rule extra findings penalize precision; uncaptured, `error`, `unknown`, and `skipped` cases remain in `endToEndRecall`.
- **Chromium setup failure & CLI exit code**: simulated Web `setup()` error preserves `web` errors and `android`/`ios` results while `shouldEvaluationFail(report)` returns `true` and CLI exits non-zero.

## 7. Template Deduplication & Real-World Scope Limitations

**Do not treat synthetic evaluation numbers as real-world device or production accuracy.**

- **Parameterized templates vs. unique scenes (order-sensitive vs. ID-sorted deduplication)**:
  - **3-platform scaled (`1,500` cases)** from 11 parameterized scenario templates across 5 seeds × 3 platforms × 5 invariants:
    - Deduplicating by `[platform, viewport, scaleFactor, orderedElements]` (**preserving element emission order**) yields **1,391** unique tuples, because `enumeration-order` emits the same element rectangles in a different sibling order.
    - Deduplicating by `[platform, viewport, scaleFactor, idSortedElements]` (**sorting elements by `id`**) yields **1,094** unique tuples, because `enumeration-order` collapses into `base` while `density-scale` remains distinct by `scaleFactor`.
    - Deduplicating by `[platform, viewport, idSortedElements]` (also ignoring `scaleFactor`) yields **794** unique geometric layouts.
  - **4-platform scaled (`1,940` cases)** adding 440 macOS desktop cases yields **1,803** order-sensitive tuples and **1,418** ID-sorted tuples (of which `macos` accounts for 412 order-sensitive / 324 ID-sorted tuples).
- **Synthetic native trees & Protocol 1.0.0 payloads**: Android XML, iOS Accessibility JSON, and macOS AX Protocol 1.0.0 JSON are generated deterministically offline from ground-truth rectangles, not captured from live ADB / WDA / `idb` / macOS Accessibility / ScreenCaptureKit sessions. Real OS accessibility drivers introduce hierarchy noise, dynamic titlebars/toolbars, clipped scroll views, custom canvas controls, AX truncation, and platform-specific accessibility tree omissions that are not modeled here.
- **No optical pixel checks**: All four drivers run geometry-only (`checkPillOptical: false`, macOS `request.geometryOnly: true`, `screenshot.status: 'skipped_geometry_only'`); pixel-level ink centering, icon-text contact, WCAG contrast, and watermark isolation are outside this geometric evaluation harness.
- **Single-layer base scenes**: Multi-layer popover/dropdown/dialog isolation and interaction recovery (`exploreLayers`) are not included in this suite.
- **Single-variable faults**: Each fault scene injects one isolated geometric defect; compound multi-fault interactions and production site layout complexity require separate real-site and device regression testing (see `docs/BENCHMARK_REPORT.md`).
