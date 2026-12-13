# Report Coverage, Evidence Provenance & macOS Mapping

This document describes how `src/report/` projects PR #25 (`core-capture-evidence-and-coverage`) metadata into bilingual (`zh` / `en`) JSON reports, HTML reports, and programmatic summaries.

## 1. Platform & Unit Mapping

- `safePlatformLabel` maps `'web' -> 'Web'`, `'ios' -> 'iOS'`, `'android' -> 'Android'`, `'macos' -> 'macOS'`, and falls back to `'Web'` for unknown values.
- `safeUnitLabel(unit, platform)` preserves explicit `'px' | 'pt' | 'dp'` and falls back to platform defaults when omitted (`'macos'` / `'ios'` -> `'pt'`, `'android'` -> `'dp'`, otherwise `'px'`).
- On `macos`, `analysis.coverage.geometry.mobileRulesApplicable` is `false` and `analysis.coverage.safeArea.status` is `'not-applicable'`.

## 2. Bilingual JSON, HTML & Summary Contract

`src/report/coverage-summary.ts` provides `summarizeViewCoverage(view, lang)` and `summarizeReportCoverage(results, lang)` as the single source of truth shared by `buildHtmlReport` and `writeScanReportFiles`:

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

## 4. Existing CLI / MCP Forwarding & Follow-Up Interface Tasks

Without modifying `src/interfaces/` in this PR, the current forwarding state is:

- **Already forwarded via `src/report/finding-evidence.ts`**:
  - `summarizeFinding` (used by `src/interfaces/cli.ts` `--json` and `src/interfaces/mcp.ts` `layout_probe_scan` / `layout_probe_mobile_scan`) already returns `spacingMetrics` (including `evidenceSource` and `isInferred`) and `evidence.limitations` (now including `'inferred-safe-area'`).
  - `describeFinding` (used by `src/interfaces/cli.ts` text output) now surfaces localized `evidenceSource` and `'inferred-safe-area'` limitation text.
- **Not yet forwarded (deferred to follow-up `src/interfaces/` PR)**:
  - `src/interfaces/cli.ts` (`printSummary` JSON views at lines ~108-120 and text summary at lines ~134-149) does not yet include `coverage: r.analysis.coverage` or `coverageSummary`, and its platform/unit fallback defaults to `'web'` / `'px'` when omitted.
  - `src/interfaces/mcp.ts` (`layout_probe_scan` compact views at lines ~421-438 and `layout_probe_mobile_scan` compact views at lines ~527-547) does not yet forward `coverage: r.analysis.coverage` or `coverageSummary`.
  - `src/interfaces/mcp.ts` (`layout_probe_mobile_scan` at line ~453) and `src/interfaces/cli.ts` (`mobile` subcommand) only accept `'ios' | 'android'`; exposing macOS scanning requires a dedicated interface/adapter follow-up.
  - `src/index.ts` does not yet re-export `summarizeViewCoverage` / `summarizeReportCoverage` (deferred if public library consumers need them outside `src/report/coverage-summary.ts`).
