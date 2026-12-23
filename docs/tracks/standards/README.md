# Track B3 — Standards: L2 Design Tokens & Conventions + L3 Advisories & Cross-View Consistency

This track delivers pure, composable, strictly tier-isolated L2 and L3 modules ready for Step C wiring, without modifying any L0 rule, scoring, redline, crop, or `--fail-on-finding` gate path.

## Module Map & Primary Exports

### L2 Design Tokens, DTCG 2025.10 Compiler & Single-View Conventions (Tier 2)
- `src/core/tokens/v2/validate.ts`: `validateLayoutSpecV2`, `parseInputSpec`, `normalizeHexColor`
  - Enforces `version: 2`, v1 `rules` (`<= 256`), `designTokens` (`<= 256` sets, `<= 256` values/metric, `<= 8,192` total numbers), plus single-view `conventions` (`drawerActions`, `modalActions`, `formLabels`).
- `src/core/tokens/v2/dtcg.ts`: `parseDtcgTokens`
  - Strict W3C Community Group DTCG Format `2025.10` + Color `2025.10` subset (`dimension` `px`/`rem`, `color` `srgb`, inherited `$type`, `$value`, `$root`, `{alias}`, local `#/...` JSON Pointer `$ref`, 3-color DFS cycle detection, memoization, depth/expansion caps; explicitly rejects `$extends`, composite types, external `$ref`, prototype keys, unknown units).
- `src/core/tokens/v2/compile.ts`: `validateTokenMapping`, `compileDtcgToLayoutSpecV2`
  - Explicit `remBase` and explicit `pxToUnitScale` for non-px platforms (`dp` / `pt`) — never guesses `16px` or auto-converts `px` to `dp`/`pt`.
- `src/core/tokens/v2/nearest.ts`: `prepareSortedScale`, `findNearestToken`, `matchTokenValue`
  - Binary-search nearest-token matcher (ties take smaller value, `delta = measured - nearest`, violation iff `|delta| > tolerance`).
- `src/core/tokens/v2/proofs.ts`: `buildPassedSpecProofs`
  - Emits `PassedSpecProof` strictly for verified, non-ambiguous, non-truncated passed samples (`brandColor`, `borderRadius`, `start`, `end`).
- `src/core/tokens/v2/evaluate.ts`: `evaluateTokensV2`
  - Evaluates discrete tokens and single-view RTL-aware action-bar/form-label conventions on real measurements.
- `src/interfaces/tokens/import.ts`: `importTokens`
  - Protected fd/inode CLI/API compiler (`caliper tokens import <file.tokens.json> --mapping <mapping.json> --out <spec.json>`).

### L3 Advisories, Workspace Craft & Offline Cross-View Consistency (Tier 3)
- `src/adapters/web/extractor/page/standards/{telemetry,workspace}.ts`: `collectStandards`, `collectStyleTelemetry`, `collectWorkspaceFacts`
  - Pure browser collectors (zero Node/Playwright imports, zero framework class names, bounded scalar output, safe in null-prototype VM and unshimmed Chromium).
- `src/adapters/web/extractor/wire/standards/decode.ts`: `decodeStandards`
  - Strict closed-record wire decoder rejecting unknown fields, prototype keys, and out-of-range values.
- `src/core/advisories/catalog.ts`: `AI_SLOP_SIGNAL_CATALOG` (`S1`–`S10`), `CRAFT_ADVISORY_CATALOG` (3 craft IDs), `CONSISTENCY_ADVISORY_CATALOG`.
- `src/core/advisories/profile.ts`: `classifySurfaceProfile` (`marketing-landing` vs `app-workspace`, explicit wins, insufficient evidence -> `skipped`).
- `src/core/advisories/{color,structure,typography,gate,craft,run}.ts`: `analyzeAdvisories`
  - `S1`–`S10` across 3 orthogonal dimensions (`color`, `structure`, `type`), bounded `<= 4,096` pixel OKLCh sampling on borrowed frames (never requests extra screenshots), narrow L2 `PassedSpecProof` sample exemption + recomputation, strict co-occurrence gate (`>= 3` signals across `>= 2` dimensions -> 1 summary advisory), and 3 workspace `craft` advisories (`affectsScore: false, affectsGate: false`).
- `src/core/advisories/consistency.ts`: `analyzeCrossViewConsistency`, `CaliperSession`, `createCaliperSession`
  - Strict archetype stratification (`drawer-form`, `modal-confirm`, `modal-form`, `page-form-footer`, `filter-bar`, excluding `detail-drawer`), double deduplication by canonical instance + template, conservative default statistical gate (`minTemplates: 10`, `minConsensusRatio: 0.90`, exact BigInt two-tailed binomial p-value + Benjamini-Hochberg guard) with configurable thresholds and full metadata.

### Request Options & Report Projections
- `src/interfaces/requests/standards/options.ts`: Pure config-only option validators (0 fs/adapter imports).
- `src/report/standards/{tokens,advisories,consistency}.ts`: Structured JSON summaries and XSS-escaped HTML sections (`zh | en`).

## Step C Wiring Notes
1. Wire `collectStandards` into enhanced browser extraction behind explicit `--advisories` / `LayoutSpecV2` demand (never during `mode === 'off'` without v2 spec).
2. Pass verified L2 `PassedSpecProof[]` from `evaluateTokensV2` into `analyzeAdvisories` (structurally compatible with `SpecExemptionProof`) and keep `advisories` strictly isolated from `findings`, `gridScore`, redlines, crops, and `--fail-on-finding`.
3. Expose `importTokens` under `caliper tokens import` and `parseInputSpec` / `parseDtcgTokens` / `analyzeCrossViewConsistency` in root SDK exports during Step C.
