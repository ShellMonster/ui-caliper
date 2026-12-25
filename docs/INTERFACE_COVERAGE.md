# Interface Coverage Contract (CLI, MCP & SDK)

This document defines how `src/interfaces/` and `src/index.ts` expose runtime coverage and evidence provenance by reusing `summarizeViewCoverage` and `summarizeReportCoverage` from `src/report/coverage/{format,view,report}.ts` as the single source of truth.

## 1. Shared Single Source of Truth

- `src/interfaces/coverage-output.ts` projects `PageScanResult[]` into CLI JSON, CLI text lines, and compact MCP payloads exclusively through `summarizeViewCoverage`, `summarizeReportCoverage`, and `safeUnitLabel`.
- `src/index.ts` re-exports `summarizeViewCoverage`, `summarizeReportCoverage`, `safePlatformLabel`, `safeUnitLabel`, `formatEvidenceSource`, `coverageDisclaimer`, and their TypeScript types (`ViewCoverageSummary`, `ReportCoverageSummary`, `CoverageSummaryNote`, `SafeAreaEdgeSummary`, `PlatformDisplayLabel`) from `src/report/coverage/{format,view,report}.ts`.

## 2. Platform & Default Unit Normalization

When a view omits `unit`, interfaces fall back by platform via `safeUnitLabel(view.unit, platform)`:

| Platform | Default Unit |
| --- | --- |
| `web` (or omitted) | `px` |
| `ios` | `pt` |
| `android` | `dp` |
| `macos` | `pt` |

## 3. Output Surfaces

### CLI (`caliper scan | dev | mobile | macos`)

- **JSON (`--json`)**:
  - Top level adds `coverageSummary: ReportCoverageSummary` (with `completeCoverageClaimed: false` and localized `disclaimer`).
  - Each item in `views` includes `platform`, normalized `unit`, verbatim `coverage` (`AnalysisCoverage | undefined`), and `coverageSummary: ViewCoverageSummary`.
- **Text (default)**:
  - Under each view summary line, prints a bilingual coverage line (`Coverage [Platform · unit]: ...` / `覆盖率 [Platform · unit]: ...`) plus any `[WARN]` / `[NOTE]` lines from `ViewCoverageSummary.notes`.
  - After all views, prints `[caliper] <summaryLine>` and `[caliper] <disclaimer>` from `summarizeReportCoverage`.

### Stdio MCP (`layout_probe_scan`, `layout_probe_mobile_scan`, `layout_probe_macos_scan`, `layout_probe_diff`)

- All three scan tools return compact JSON payloads containing:
  - Top-level `coverageSummary: ReportCoverageSummary`.
  - Per-view `platform`, normalized `unit`, `coverage: AnalysisCoverage | undefined`, and `coverageSummary: ViewCoverageSummary`.
- `layout_probe_diff` compares a baseline `report.json` against a fresh Web scan using the shared provenance and coverage comparability engine (`src/report/diff-core.ts` / `src/report/dynamic/diff.ts`), returning `comparable: false` and `unverified` whenever provenance or coverage evidence is missing or incomparable.
- Raw control trees (`atoms`, `decisions`, `xRails`, `yRails`, XML hierarchies, raw `axTree` payloads) and redacted input values are never emitted in CLI or MCP compact outputs.

## 4. Invariants & Counter-Example Semantics

- **Missing / Legacy vs Not-Run vs Zero**:
  - Missing `analysis.coverage` (legacy or errored view) produces `coverage: undefined`, `coverageSummary.available: false`, `null` counts, `optical.state: 'unknown'`, and `safeArea.status: 'unknown'`—never fabricated `0` values.
  - Optical skipped (`no-screenshot` or `optical-disabled`) produces `optical.state: 'not-run'`, `executed: false`, `evaluated: null`, `evaluable: null`, and is excluded from aggregate executed optical totals.
  - Optical executed with zero eligible controls produces `optical.state: 'measured'`, `executed: true`, `eligible: 0`, `evaluable: 0`, `evaluated: 0`.
- **Executed-Only Aggregation**:
  - `ReportCoverageSummary.opticalEvaluated`, `opticalEvaluable`, `opticalSkippedOccluded`, and `opticalSkippedTruncated` sum only across views where `optical.state === 'measured'`, and become `null` when `opticalExecutedViews === 0`.
- **Inferred vs Measured Separation**:
  - Heuristic safe-area defaults set `safeArea.status: 'inferred-default'` and `safeArea.hasInferredRisk: true` (raising a `[WARN]` note in CLI text and incrementing `inferredSafeAreaViews`), distinct from `measured`, `configured`, and macOS `not-applicable`.
