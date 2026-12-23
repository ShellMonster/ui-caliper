# Track B2 — Optical v2, Dynamic Probes, Root-Cause Attribution & MCP Diff

Track B2 implements independent, composable leaves on top of `BASE` ready for Step C wiring without modifying any shared registries, root SDK exports, or v1 scoring behavior.

## Release Slice Separation (`FINAL_ARCHITECTURE_CONTRACT.md` §8)

### 0.8.3 Acceptance Slice (`--extended-checks` / `extendedChecks: true`)
Borderless interactive action-link contrast channel only (zero experimental APCA / Halo / centroid / dynamic probe activation):
- `src/core/optical/v2/action-text.ts` (`evaluateActionTextWitness`, `sanitizeBorderlessNavLinkInkRect`, `minimumActionContrastRatio`)
- `src/core/optical/v2/run.ts` (`runActionTextSlice083`)
- Consumes B1's frozen `action` witnesses over Range text ROIs, verifies frame alignment and occlusion masks, measures tight pixel ink bounds and interior backdrop (DPR-safe), verifies every line on multiline links, and emits `low-contrast-text` candidates + independent `ProbeVerdict`s without fabricating `contrastPassedAtomIds` or wall-alignment findings.

### 0.8.4 Acceptance Slice (Explicit Opt-In Flags)
1. **Optical Engine v2 (`--optical-v2`)** — `src/core/optical/v2/{apca,halo,icon-centroid,run}.ts`:
   - `apcaContrastLc` (`0.0.98G-4g`, preserving signed polarity) & experimental T1 `apca-readability` reference item builder (`level: 'info'`, `affectsScore: false`, `affectsGate: false`).
   - `measureHaloAnnulusContrast`: 28-bin local outer annulus (`2–4` physical px) with protective text-shadow halo recognition, minimum bin cohesion enforcement (rejecting busy/checkerboard backgrounds), and $P_{15}$ worst-patch summary (`ceil(0.15 * n) - 1`, `provesWholeTextPass: false`).
   - `measureIconVisualCentroid`: 2D contrast-weighted first-moment centroid with dual-confirmation rule (0 FP on optically compensated play triangle `▶`, skips rotated `orientedQuad`).
   - `runOpticalV2`: pure non-mutating orchestrator applying borderless nav-link ink-rect sanity guards and v2 enrichment.
2. **Browser Dynamic Collectors & Wire Decoder** — `src/adapters/web/extractor/page/dynamic/{style,landmarks,media-queries,index}.ts`, `src/adapters/web/extractor/wire/dynamic/decode.ts`:
   - Pure browser TS (`collectDynamic`) verified in null-prototype VM and unshimmed Chromium via `test/support/browser-test-compiler.ts`, enforcing strict same-origin stylesheet policy (even for CORS-readable sheets), active `@media` matching, CSS Media Queries Level 4 `16px` initial font-size for `rem`/`em`, and honest walk truncation reporting.
   - Strict wire validation (`decodeDynamic`) enforcing 2 MiB ceiling on both JSON strings and objects, acyclic ancestor chains, and zero dangling/duplicate references.
3. **Dynamic Probes & Structural Comparisons (`--focus-probe`, `--responsive-sweep`)** — `src/core/dynamic/{focus,sweep,lock-shift,heading,grid,compare}.ts`, `src/adapters/web/dynamic/{focus,sweep,lock-shift,dispatch}.ts`:
   - Read-only CDP `CSS.forcePseudoState` A/B/A' focus probe (`axis: 'spacing'`, max 12 candidates, DPR-aware pixel budget cap, strict zero-drift A/A' check, full-perimeter SC 2.4.13 area accounting, `finally` cleanup, zero `DOM.focus()`).
   - Single-page reload-free Responsive Sweep (`1440..320` + `@media ± 1px`, capped at 12 widths, streaming 3-slot sliding window retaining `<= 3` full summaries, RLG-Lite fracture & non-monotonic crush).
   - `overlay-scroll-lock-shift` (requiring multiple shifted landmarks + scrollbar collapse + clean URL preservation), O(n) bounded `heading-hierarchy-inversion`, sparse masonry-aware `grid-unexpected-hole`, and `compareStates` (strictly `affectsScore: false`, `affectsGate: false`).
4. **Deterministic CSS Root-Cause Attribution (`--root-cause`)** — `src/core/attribution/{catalog,patterns,resolve}.ts`:
   - All 9 contract patterns, strictly `autoFix: false`, `confidence: 'supported' | 'hypothesis'`, strict rule-scoped matching, at most 1 highest-evidence pattern per finding, never inferring authored `1fr` or `100vw` from computed px alone.
5. **MCP `layout_probe_diff`, Request Options & Report Projections** — `src/interfaces/mcp/diff/{schema,read,handle}.ts`, `src/interfaces/requests/dynamic/options.ts`, `src/report/dynamic/{root-cause,diff,compare}.ts`:
   - Authorized root confinement (defaulting to `process.cwd()`), non-blocking regular-file fd read (`O_NONBLOCK | O_NOFOLLOW`, `<= 32 MiB`, rejects symlinks/FIFOs/summary-only/malformed findings before scan launch), symlink/hardlink overwrite protection (`protectedInputPaths`), `scan.guidelines`/`layoutSpec` forwarding, strict plan-wide & cross-frame comparability verification, and paginated `{ comparable, reasons, summary, changes, truncated, nextChangeOffset?, reportPaths }` output.
