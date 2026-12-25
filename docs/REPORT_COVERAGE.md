# Report Coverage, Evidence Provenance & macOS Mapping

This document describes how `src/report/` projects PR #25 (`core-capture-evidence-and-coverage`) metadata into bilingual (`zh` / `en`) JSON reports, HTML reports, and programmatic summaries.

## 1. Platform & Unit Mapping

- `safePlatformLabel` maps `'web' -> 'Web'`, `'ios' -> 'iOS'`, `'android' -> 'Android'`, `'macos' -> 'macOS'`, and falls back to `'Web'` for unknown values.
- `safeUnitLabel(unit, platform)` preserves explicit `'px' | 'pt' | 'dp'` and falls back to platform defaults when omitted (`'macos'` / `'ios'` -> `'pt'`, `'android'` -> `'dp'`, otherwise `'px'`).
- On `macos`, `analysis.coverage.geometry.mobileRulesApplicable` is `false` and `analysis.coverage.safeArea.status` is `'not-applicable'`.

## 2. Bilingual JSON, HTML & Summary Contract

`src/report/coverage/{format,view,report}.ts` provides `summarizeViewCoverage(view, lang)` and `summarizeReportCoverage(results, lang)` as the single source of truth shared by `buildHtmlReport`, `writeScanReportFiles`, CLI, MCP, and SDK:

- **`report.json`**:
  - Keeps the top-level array of views and preserves `analysis.coverage` verbatim when present (and `undefined` on legacy results).
  - Keeps `analysis.findings` in original analyzer order via `toReportFinding(f, view)` (preserving `review`, `reviewStatus`, nullable unknown `deltaPx`, and `0` vs `null` separation).
  - Adds a bilingual `coverageSummary` (`ViewCoverageSummary`) on each view with `completeCoverageClaimed: false` and a localized non-complete-coverage disclaimer.
- **`report.html`**:
  - Header renders aggregate `summarizeReportCoverage(results, lang)` plus the explicit disclaimer that runtime coverage reflects executed checks only and does not claim complete defect coverage or accuracy.
  - Each view card renders a bilingual **Runtime Coverage & Evidence** panel showing:
    - Atoms (`retained / collected` and `truncated` count).
    - Bounds provenance counts (`visualRect`, `hitRect`, `visibleRect`).
    - Geometry execution (`rails`, `spacing`, `DOM rules`, `mobile rules`, truncation).
    - Safe-area status (`measured`, `configured`, `inferred-default`, `mixed`, `not-applicable`, or `unknown`), per-edge inset/source/confirmed state, and inferred-risk warnings.
    - Optical status (`measured` vs `not-run` vs `unknown`), `evaluated / evaluable`, `eligible`, `skippedOccluded`, `skippedTruncated`, `insufficientEvidence`, and HTML-escaped occluded control details (capped to 12 displayed items).
  - Zero-finding banners append a caveat whenever stages were not run, occluded, truncated, or unrecorded.

## 3. Unknown vs Zero & Inferred Risk Semantics

| Scenario | JSON `coverageSummary` | HTML Rendering |
| --- | --- | --- |
| Legacy result (`analysis.coverage` absent) | `available: false`, numeric counts `null`, `safeArea.status: 'unknown'`, `optical.state: 'unknown'` | `Unknown (Legacy)` badge; never renders `0` as measured coverage |
| Optical not executed (`no-screenshot` / `optical-disabled`) | `optical.state: 'not-run'`, `executed: false`, `evaluable/evaluated/skippedOccluded/skippedTruncated/insufficientEvidence: null`, `occludedAtoms: []` (excluded from executed report-level optical totals) | `Not run (no screenshot)` / `未执行（无截图）` (distinct from `opticalSkipReason`) |
| Optical executed with `0` eligible controls | `optical.state: 'measured'`, `executed: true`, `eligible: 0`, `evaluable: 0`, `evaluated: 0` | `Executed · 0 eligible controls` / `已执行 · 0 个光学候选控件` |
| Safe-area heuristic fallback (`isInferred: true` / `heuristic-default`) | `safeArea.hasInferredRisk: true`; finding `evidence.limitations` includes `'inferred-safe-area'` | Warning highlight in coverage panel and finding evidence basis |

## 4. Current CLI, MCP & SDK Forwarding Status (`v0.9.2`)

All interface surfaces now forward runtime coverage and evidence provenance through the shared SSOT modules (`src/report/coverage/`, `src/report/finding-evidence.ts`, and `src/interfaces/coverage-output.ts`):

- **CLI (`src/interfaces/cli.ts`)**: `scan`, `dev`, `mobile`, and `macos` emit top-level `coverageSummary` and per-view `platform`, normalized `unit`, `coverage`, and `coverageSummary` in both `--json` and text output, along with localized `evidenceSource` and `'inferred-safe-area'` limitations.
- **Stdio MCP (`src/interfaces/mcp/`)**: `layout_probe_scan`, `layout_probe_mobile_scan`, and `layout_probe_macos_scan` return compact per-view `coverage` + `coverageSummary` and top-level `coverageSummary`; `layout_probe_diff` additionally validates v2 `provenance` and coverage comparability via `src/report/diff-core.ts`.
- **SDK (`src/index.ts`)**: Re-exports `summarizeViewCoverage`, `summarizeReportCoverage`, `safePlatformLabel`, `safeUnitLabel`, `formatEvidenceSource`, and `coverageDisclaimer` directly from `src/report/coverage/{format,view,report}.ts` alongside `scanMacOSWindow` for macOS Protocol `1.0.0` offline and live single-window scans. See [interface coverage contract](./INTERFACE_COVERAGE.md).
