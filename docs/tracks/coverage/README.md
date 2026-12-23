# Track B1 — Coverage Runtime & 0.8.3/0.8.4 Slice (`feat/coverage-runtime`)

Pure, composable, independently tested coverage modules ready for Step C wiring without modifying any central registry, SDK barrel, CLI parser, or pipeline entry.

## Step C Integration Entrypoints

| Entrypoint | Module | Purpose |
| --- | --- | --- |
| `collectCoverage` | `src/adapters/web/extractor/page/coverage/index.ts` | Single-pass read-only browser collector (`paint`, `action`, `chart`, `token`, `sticky`, `frames`, `recall`, `safe-proto`) |
| `decodeCoverage` | `src/adapters/web/extractor/wire/coverage/decode.ts` | Strict closed-record wire v2 decoder rejecting getters, Symbols, prototype tampering, cycles, and over-budget payloads |
| `runCoverage` | `src/core/rules/coverage/run.ts` | Pure L0 evaluator orchestrating `sibling-text-occluded`, `empty-chart-canvas`, `token-mid-break`, `sticky-column-mid-clip`, and double-V glued buttons (`element-crowded`) |
| `analyzePixelFallback` | `src/core/pixel-fallback.ts` | Zero-dep 0-DOM pixel fallback (`dominantSurface`, `nonUniformInkRatio`, `estimatedContentBounds`, Sobel `edgeInkClips`) — evidence only |
| `classifyUnscorableReason` | `src/core/coverage/classify.ts` | Deterministic 10-value `UnscorableReason` taxonomy |
| `planCoverage` | `src/adapters/web/coverage/plan.ts` | Deterministic observation planner (`scheme -> width -> fold -> layer`, `<= 32` cap, mobile preset policy, mutual exclusions) |
| `runCoverageOnPage` / `prepareCoverageSession` | `src/adapters/web/coverage/dispatch.ts` | Composable runtime combining `--storage-state`, `--cdp-url` read-only lease, composite quiescence, consent handling, multi-fold traversal + sticky dedup, and SPA LIFO recovery |
| `parseCoverageOptions` | `src/interfaces/requests/coverage/options.ts` | Pure option validation (zero `node:fs` / adapter imports) |
| `projectCoverageContext` / `projectWitnessEvidence` | `src/report/coverage-features/{context,paint}.ts` | Bilingual (`zh|en`), XSS-safe report projections |

## Budgets & Guardrails

- Pre-cull `cover` witnesses: `<= 64` candidates, `<= 320` rays, `>= 3` dispersed interior hits on same opaque non-overlay sibling front.
- Action text witnesses: `<= 48`; chart `plot` witnesses: `<= 8` (inner plot `>= 120×60`, strict `> 99%` uniform + zero credible data ink); token `break` witnesses: `<= 128`; sticky `pin` witnesses: `<= 32`; same-origin frames: depth `<= 2`, max `4` visible frames.
- `--cdp-url` strictly targets local loopback hosts, rejects mutating/multi-fold/sweep/consent-dismiss combinations, and detaches cleanly without ever closing user tabs.
