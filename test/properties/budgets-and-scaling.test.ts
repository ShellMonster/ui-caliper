import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  analyzeTypographyRules,
  diffScanFindings,
  MAX_OPTICAL_OCCLUSIONS,
  MAX_TYPOGRAPHY_SAMPLES,
  parseLayoutSpec,
} from '../../src/index.js';
import {
  computeSharedFrameOpticalOcclusionPlan,
  MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET,
  type NativeLayerOcclusionNode,
} from '../../src/adapters/native-layer-occlusions.js';
import {
  MAX_TEXT_LINE_RECTS_PER_ATOM,
  sliceBoundedTextLineRects,
} from '../../src/core/evidence/bounds.js';
import { makeBoxRect } from '../../src/core/geometry.js';
import { MAX_FINDINGS } from '../../src/core/rails/canonical.js';
import { SpacingEvalSession } from '../../src/core/rules/spacing/context.js';
import { checkFormLabelControlMisalign } from '../../src/core/rules/spacing/forms.js';
import { buildBoundedSpatialIndex } from '../../src/core/spatial-index.js';
import { MAX_GUIDELINE_ITEMS } from '../../src/core/target-guidelines.js';
import { evaluateTokensV2 } from '../../src/core/tokens/v2/evaluate.js';
import type { VisualAtom } from '../../src/core/types/atom.js';
import type { BoxRect } from '../../src/core/types/bounds.js';
import type { ScanView } from '../../src/core/types/scan.js';
import type { TypographySample } from '../../src/core/types/typography.js';
import { UI_CALIPER_VERSION } from '../../src/core/version.js';
import { box, makeAtom, renderSyntheticPillImage } from './harness.js';

function makeValidProvenance(viewId: string): NonNullable<ScanView['provenance']> {
  return {
    reportSchemaVersion: 2,
    configurationKey: 'cfg-budget-test',
    detectorVersion: UI_CALIPER_VERSION,
    planKey: 'plan-budget-test',
    urlFingerprint: 'sha256:budget',
    sessionFingerprint: 'sha256:none',
    planned: 1,
    ordinal: 0,
    complete: true,
    key: {
      ordinal: 0,
      requested: `https://example.test/${viewId}`,
      effective: `https://example.test/${viewId}`,
      platform: 'web',
      profile: '1280x800',
      width: 1280,
      height: 800,
      scheme: 'light',
      motion: 'no-preference',
      step: 0,
      fold: 0,
      scrollX: 0,
      scrollY: 0,
      layerPath: ['base'],
    },
  };
}

describe('L-B.5 Budgets B-1/B/B+1 Proof Safety & Operation-Slope Anti-O(N²)', () => {
  it('enforces MAX_FINDINGS (300) truncation without fabricating resolved diff verdicts and retains overflow priority', () => {
    const viewport = { width: 1280, height: 4000 };
    // Combine 199 spacing overlap pairs (< MAX_SPACING_FINDINGS=200) + K unique-X rail drift groups
    // (each 3-atom group at distinct X produces 1 x-rail-left-drift without merging rails).
    // K = 101 => exact 300 (B, no truncation); K = 113 => 312 -> capped at 300 with overflow preserved.
    const makeMixedFindingsAtoms = (railGroups: number): VisualAtom[] => {
      const atoms: VisualAtom[] = [];
      for (let i = 0; i < 199; i++) {
        const x = 20 + (i % 10) * 120;
        const y = 20 + Math.floor(i / 10) * 90;
        const reg = `ov-${i}`;
        atoms.push(
          makeAtom(`oa-${i}`, x, y, 70, 32, { regionId: reg, directParentId: reg, controlGroupId: reg }),
          makeAtom(`ob-${i}`, x + 30, y + 10, 70, 32, { regionId: reg, directParentId: reg, controlGroupId: reg }),
        );
      }
      for (let i = 0; i < railGroups; i++) {
        const x = 2000 + i * 200;
        const y = 2000 + i * 200;
        const reg = `rl-${i}`;
        atoms.push(
          makeAtom(`ra-${i}`, x, y, 80, 32, { regionId: reg, directParentId: reg, controlGroupId: reg }),
          makeAtom(`rb-${i}`, x, y + 40, 80, 32, { regionId: reg, directParentId: reg, controlGroupId: reg }),
          makeAtom(`rc-${i}`, x + 4, y + 80, 76, 32, { regionId: reg, directParentId: reg, controlGroupId: reg }),
        );
      }
      return atoms;
    };

    const belowCap = analyzeAtomsAndOptical({
      atoms: makeMixedFindingsAtoms(100), // 199 + 100 = 299 (B - 1)
      viewport,
      platform: 'web',
      unit: 'px',
      analyzerOptions: { maxAtoms: 2000 },
    });
    expect(belowCap.findings.length).toBe(MAX_FINDINGS - 1);
    expect(belowCap.coverage?.geometry.truncated).toBe(false);

    const atCap = analyzeAtomsAndOptical({
      atoms: makeMixedFindingsAtoms(101), // 199 + 101 = 300 (B)
      viewport,
      platform: 'web',
      unit: 'px',
      analyzerOptions: { maxAtoms: 2000 },
    });
    expect(atCap.findings.length).toBe(MAX_FINDINGS);
    expect(atCap.coverage?.geometry.truncated).toBe(false);

    const overCapAtoms = makeMixedFindingsAtoms(102); // 199 + 102 + overflow = 302 (B + 1+)
    const overCap = analyzeAtomsAndOptical({
      atoms: overCapAtoms,
      viewport,
      platform: 'web',
      unit: 'px',
      pageMeta: { horizontalOverflowPx: 220, horizontalOverflowSelector: '#wide-banner' },
      analyzerOptions: { maxAtoms: 2000 },
    });
    expect(overCap.findings.length).toBe(MAX_FINDINGS);
    expect(overCap.coverage?.geometry.truncated).toBe(true);
    // High-priority page overflow signal must survive truncation
    expect(overCap.findings.some((f) => f.rule === 'horizontal-page-overflow')).toBe(true);

    // Truncated view in diff must NEVER mark missing findings as resolved
    const cleanAfter = analyzeAtomsAndOptical({
      atoms: [makeAtom('a-0', 40, 20, 80, 30)],
      viewport,
      platform: 'web',
      unit: 'px',
    });
    const beforeView: ScanView = {
      url: 'https://example.test/b',
      title: 'Before',
      platform: 'web',
      unit: 'px',
      scaleFactor: 1,
      viewport: { id: '1280x4000', label: '1280x4000', width: 1280, height: 4000 },
      analysis: overCap,
      provenance: makeValidProvenance('b'),
      scannedAt: '2027-01-01T00:00:00.000Z',
    };
    const afterView: ScanView = {
      ...beforeView,
      analysis: cleanAfter,
    };
    const changes = diffScanFindings([beforeView], [afterView], { sameConfiguration: true });
    expect(changes.length).toBeGreaterThan(0);
    expect(changes.some((c) => c.status === 'resolved')).toBe(false);
  });

  it('enforces MAX_OPTICAL_OCCLUSIONS (256) and sibling propagation budget (256) B-1/B/B+1 without fabricating optical passes', () => {
    const viewport = { width: 1280, height: 800 };
    const pillRect = box(40, 40, 140, 40);
    const inkRect = box(60, 51, 100, 18);
    const img = renderSyntheticPillImage({
      widthLogical: 1280,
      heightLogical: 800,
      scaleFactor: 2,
      pillRect,
      inkRect,
      bgRgba: [226, 232, 240, 255],
      pillRgba: [24, 58, 122, 255],
      inkRgba: [255, 255, 255, 255],
    });
    const atom = makeAtom('opt-1', 40, 40, 140, 40, {
      text: 'Action',
      fontSizePx: 14,
      hasDistinctSurface: true,
      borderRadiusPx: 0,
    });

    // Exactly B = 256 non-overlapping occlusions outside the atom -> optical runs cleanly
    const masks256: BoxRect[] = Array.from({ length: MAX_OPTICAL_OCCLUSIONS }, (_, i) =>
      box(300 + (i % 16) * 20, 200 + Math.floor(i / 16) * 20, 10, 10),
    );
    const atB = analyzeAtomsAndOptical({
      atoms: [atom],
      viewport,
      platform: 'web',
      unit: 'px',
      scaleFactor: 2,
      stats: { probedOpticalAtomIds: ['opt-1'] },
      decodedScreenshot: img,
      opticalOcclusions: masks256,
    });
    expect(atB.coverage?.optical.executed).toBe(true);
    expect(atB.coverage?.optical.contrastPassedAtomIds).toContain('opt-1');

    // B + 1 = 257 direct masks rejected by validator; overflow marker degrades conservatively with zero pass proofs
    const masks257 = [...masks256, box(1000, 700, 10, 10)];
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [atom],
        viewport,
        decodedScreenshot: img,
        opticalOcclusions: masks257,
      }),
    ).toThrow(RangeError);

    const degraded = analyzeAtomsAndOptical({
      atoms: [atom],
      viewport,
      scaleFactor: 2,
      stats: { probedOpticalAtomIds: ['opt-1'] },
      decodedScreenshot: img,
      opticalOcclusionOverflow: { count: MAX_OPTICAL_OCCLUSIONS + 1, limit: MAX_OPTICAL_OCCLUSIONS, scope: 'layer' },
    });
    expect(degraded.coverage?.optical.executed).toBe(false);
    expect(degraded.coverage?.optical.disabledReason).toBe('occlusion-limit-exceeded');
    expect(degraded.coverage?.optical.occlusionCount).toBe(MAX_OPTICAL_OCCLUSIONS + 1);
    expect(degraded.coverage?.optical.contrastPassedAtomIds).toBeUndefined();

    // Sibling backdrop propagation budget B = 256:
    // Create K siblings with disjoint small backdrops so cumulative suffix refs = 2+3+...+K crosses 256.
    // For K=23: suffix sizes from right are 1(free, single-rect path), 2, 3, ..., 22 -> sum(2..22) = 252 <= 256.
    // For K=24: sum(2..23) = 275 > 256 -> triggers sibling-propagation truncation!
    const buildSiblings = (k: number): NativeLayerOcclusionNode[] => {
      const nodes: NativeLayerOcclusionNode[] = [{ parentLayerIndex: null, role: 'base', atoms: [] }];
      for (let i = 0; i < k; i++) {
        nodes.push({
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'host', childIndex: i },
          backdropRects: [box(20 + (i % 10) * 30, 100 + Math.floor(i / 10) * 30, 12, 12)],
          atoms: [],
        });
      }
      return nodes;
    };

    const planWithin = computeSharedFrameOpticalOcclusionPlan(buildSiblings(23), viewport, true);
    expect(planWithin.siblingBackdropPropagationTruncated).toBe(false);
    expect(planWithin.overflowByLayer.every((o) => o === undefined)).toBe(true);

    const planOver = computeSharedFrameOpticalOcclusionPlan(buildSiblings(24), viewport, true);
    expect(planOver.siblingBackdropPropagationTruncated).toBe(true);
    const sibOverflow = planOver.overflowByLayer.find((o) => o?.scope === 'sibling-propagation');
    expect(sibOverflow).toBeDefined();
    expect(sibOverflow!.limit).toBe(MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET);
    expect(sibOverflow!.count).toBeGreaterThan(MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET);

    const degradedSib = analyzeAtomsAndOptical({
      atoms: [atom],
      viewport,
      scaleFactor: 2,
      stats: { probedOpticalAtomIds: ['opt-1'] },
      decodedScreenshot: img,
      opticalOcclusionOverflow: sibOverflow,
    });
    expect(degradedSib.coverage?.optical.executed).toBe(false);
    expect(degradedSib.coverage?.optical.disabledReason).toBe('occlusion-propagation-budget-exceeded');
    expect(degradedSib.coverage?.optical.occlusionCount).toBeUndefined();
    expect(degradedSib.coverage?.optical.contrastPassedAtomIds).toBeUndefined();
  });

  it('enforces MAX_GUIDELINE_ITEMS (20), MAX_TYPOGRAPHY_SAMPLES (512), and 64/65 textLineRects cap with zero forged passedProofs', () => {
    const viewport = { width: 1280, height: 1200 };

    // 1. MAX_GUIDELINE_ITEMS: 20 vs 21 adjacent small Web targets (gap 4px fails WCAG 24px spacing circle exception)
    const makeSmallTargets = (n: number): VisualAtom[] =>
      Array.from({ length: n }, (_, i) =>
        makeAtom(`t-${i}`, 20 + (i % 10) * 20, 20 + Math.floor(i / 10) * 20, 16, 16, {
          text: `t${i}`,
          fontSizePx: 16,
        }),
      );
    const g20 = analyzeAtomsAndOptical({
      atoms: makeSmallTargets(20),
      webTargets: makeSmallTargets(20),
      viewport,
      platform: 'web',
      unit: 'px',
      analyzerOptions: { guidelines: 'web-wcag' },
    });
    const g21 = analyzeAtomsAndOptical({
      atoms: makeSmallTargets(21),
      webTargets: makeSmallTargets(21),
      viewport,
      platform: 'web',
      unit: 'px',
      analyzerOptions: { guidelines: 'web-wcag' },
    });
    expect(g20.guidelines?.items.length).toBe(MAX_GUIDELINE_ITEMS);
    expect(g20.guidelines?.coverage.truncated).toBe(0);
    expect(g21.guidelines?.items.length).toBe(MAX_GUIDELINE_ITEMS);
    expect(g21.guidelines?.coverage.truncated).toBe(1);

    // 2. MAX_TYPOGRAPHY_SAMPLES: 512 vs 513
    const makeSamples = (n: number): TypographySample[] =>
      Array.from({ length: n }, (_, i) => ({
        sampleId: `ts-${i}`,
        selector: `#ts-${i}`,
        label: `p ${i}`,
        role: 'body-prose' as const,
        fontSize: 16,
        lineHeight: 24,
        fontWeight: 400,
        script: 'latin' as const,
        unit: 'px' as const,
        source: 'css-computed' as const,
        rect: box(20, 20 + (i % 40) * 20, 120, 18),
      }));
    const t512 = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: makeSamples(MAX_TYPOGRAPHY_SAMPLES),
      platform: 'web',
      unit: 'px',
      lang: 'en',
    });
    const t513 = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: makeSamples(MAX_TYPOGRAPHY_SAMPLES + 1),
      platform: 'web',
      unit: 'px',
      lang: 'en',
    });
    expect(t512.coverage.truncated).toBe(false);
    expect(t512.coverage.samplesRetained).toBe(MAX_TYPOGRAPHY_SAMPLES);
    expect(t513.coverage.truncated).toBe(true);
    expect(t513.coverage.samplesRetained).toBe(MAX_TYPOGRAPHY_SAMPLES);

    // 3. MAX_TEXT_LINE_RECTS_PER_ATOM (64 / 65) + zero tail read + no false passedProofs
    const lines64 = Array.from({ length: MAX_TEXT_LINE_RECTS_PER_ATOM }, (_, i) =>
      box(20, 20 + i * 16, 200, 14),
    );
    const sliced64 = sliceBoundedTextLineRects(lines64);
    expect(sliced64.truncated).toBe(false);
    expect(sliced64.examined).toBe(64);

    let tailReadHits = 0;
    const lines65 = [...lines64] as BoxRect[];
    Object.defineProperty(lines65, 64, {
      enumerable: true,
      configurable: true,
      get() {
        tailReadHits++;
        return box(20, 20 + 64 * 16, 200, 14);
      },
    });
    lines65.length = 65;
    const sliced65 = sliceBoundedTextLineRects(lines65);
    expect(sliced65.truncated).toBe(true);
    expect(sliced65.examined).toBe(64);
    expect(tailReadHits).toBe(0);

    // maxTextLines spec must never emit a passedProof when textLineRects exceeded 64 lines
    const lineSpec = parseLayoutSpec({
      version: 2,
      conventions: {
        maxTextLines: [{ scope: '#long-text', maxLines: 20 }],
      },
    });
    const longAtom = makeAtom('long-text', 20, 20, 220, 1060, {
      kind: 'heading',
      subKind: undefined,
      tag: 'h2',
      text: 'Long text',
      textLineRects: [...lines64, box(20, 20 + 64 * 16, 200, 14)],
    });
    const evalLong = evaluateTokensV2({
      spec: lineSpec,
      specAlreadyValidated: true,
      platform: 'web',
      unit: 'px',
      viewportWidth: viewport.width,
      viewKey: 'v-long',
      scopeId: 'doc:0',
      retainedAtoms: [longAtom],
      truncated: true,
    });
    expect(evalLong.passedProofs).toHaveLength(0);
  });

  it('guards operation-count scaling slope (no O(N²) blowup) across 250 / 500 / 1000 / 2000 adversarial inputs', () => {
    const scales = [250, 500, 1000, 2000] as const;

    const assertSubQuadraticSlope = (label: string, counts: readonly number[]) => {
      for (let i = 1; i < counts.length; i++) {
        const prev = Math.max(1, counts[i - 1]);
        const ratio = counts[i] / prev;
        // O(N²) doubles by ~4.0x per 2x N; O(N) / O(N log N) stays well under 2.75x
        expect(ratio, `${label} blew up from ${prev} to ${counts[i]} (${ratio.toFixed(2)}x)`).toBeLessThan(2.75);
      }
    };

    // 1. Co-located stacked atoms: bounded spatial query entries visited stays linear in N
    const colocatedOps = scales.map((n) => {
      const items = Array.from({ length: n }, (_, i) => ({
        minX: 100,
        minY: 100,
        maxX: 200,
        maxY: 140,
        orderKey: i,
        value: i,
      }));
      const idx = buildBoundedSpatialIndex(items);
      let totalEntries = 0;
      for (let i = 0; i < n; i++) {
        const q = idx.queryBounded(100, 100, 200, 140, { maxResults: 16, maxEntriesVisited: 64 });
        totalEntries += q.entriesVisited;
      }
      return totalEntries;
    });
    assertSubQuadraticSlope('co-located-spatial-ops', colocatedOps);

    // 2. Same-Y distant-X atoms: rail + directional spatial index work stays sub-quadratic
    const sameYOps = scales.map((n) => {
      const atoms = Array.from({ length: n }, (_, i) =>
        makeAtom(`sy-${i}`, i * 240, 100, 100, 36, { directParentId: 'strip', controlGroupId: 'strip' }),
      );
      const idx = buildBoundedSpatialIndex(
        atoms.map((a, i) => ({
          minX: a.rect.left,
          minY: a.rect.top,
          maxX: a.rect.right,
          maxY: a.rect.bottom,
          orderKey: i,
          value: a,
        })),
      );
      let visited = 0;
      for (let i = 0; i < n; i++) {
        const q = idx.nearestBounded(atoms[i].rect, 'right', () => true, {
          maxDistance: 300,
          maxEntriesVisited: 64,
        });
        visited += q.entriesVisited;
      }
      return visited;
    });
    assertSubQuadraticSlope('same-Y-distant-X-ops', sameYOps);

    // 3. Staggered occlusion masks: measure real spatial index visited entries/nodes AND sibling propagation ref cap
    const maskSpatialOps = scales.map((n) => {
      const masks = Array.from({ length: n }, (_, i) =>
        makeBoxRect((i % 25) * 40, Math.floor(i / 25) * 24, (i % 25) * 40 + 18, Math.floor(i / 25) * 24 + 14),
      );
      const maskIdx = buildBoundedSpatialIndex(
        masks.map((m, i) => ({ minX: m.left, minY: m.top, maxX: m.right, maxY: m.bottom, orderKey: i, value: m })),
      );
      let realVisited = 0;
      for (let i = 0; i < n; i++) {
        const probe = box((i % 25) * 40 - 2, Math.floor(i / 25) * 24 - 2, 22, 18);
        const q = maskIdx.queryBounded(probe.left, probe.top, probe.right, probe.bottom, {
          maxResults: 16,
          maxEntriesVisited: 64,
        });
        realVisited += q.entriesVisited + q.nodesVisited;
      }
      expect(realVisited).toBeGreaterThan(n);
      return realVisited;
    });
    assertSubQuadraticSlope('staggered-occlusion-spatial-ops', maskSpatialOps);

    // Also verify cumulative propagated backdrop refs in computeSharedFrameOpticalOcclusionPlan stay strictly capped
    const propagationCounts = [8, 16, 24, 32].map((layers) => {
      const nodes: NativeLayerOcclusionNode[] = [{ parentLayerIndex: null, role: 'base', atoms: [] }];
      for (let i = 0; i < layers; i++) {
        nodes.push({
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'stack', childIndex: i },
          backdropRects: [box(10 + (i % 8) * 40, 20 + Math.floor(i / 8) * 40, 14, 14)],
          atoms: [],
        });
      }
      const plan = computeSharedFrameOpticalOcclusionPlan(nodes, { width: 1280, height: 800 }, true);
      const totalRefs = plan.occlusionsByLayer
        .slice(1)
        .reduce((sum, list) => sum + (list ? list.length : 0), 0);
      expect(totalRefs).toBeLessThanOrEqual(MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET + layers);
      return totalRefs;
    });
    expect(propagationCounts[0]).toBeGreaterThan(0);

    // 4. Dense form label-control matching: use real subKind='label' + instrument rect reads to prove sub-quadratic work
    const instrumentRectReads = (rawAtoms: readonly VisualAtom[]) => {
      let reads = 0;
      const wrapped = rawAtoms.map((a) => {
        const rawRect = a.rect;
        const copy: Record<string, unknown> = { ...a };
        delete copy.rect;
        Object.defineProperty(copy, 'rect', {
          enumerable: true,
          configurable: true,
          get() {
            reads++;
            return rawRect;
          },
        });
        return copy as unknown as VisualAtom;
      });
      return { wrapped, getReads: () => reads, reset: () => { reads = 0; } };
    };

    const denseFormReads = scales.map((n) => {
      const atoms: VisualAtom[] = [];
      for (let i = 0; i < n / 2; i++) {
        const col = i % 4;
        const row = Math.floor(i / 4);
        const x = 40 + col * 320;
        const y = 20 + row * 48;
        // Alternate slight vertical misalignment so checkFormLabelControlMisalign executes full matching & emits findings
        const yShift = i % 10 === 0 ? 11 : 6;
        atoms.push(
          makeAtom(`lbl-${i}`, x, y + yShift, 80, 20, {
            kind: 'heading',
            subKind: 'label',
            tag: 'label',
            text: `Field ${i}`,
            directParentId: 'dense-form',
          }),
          makeAtom(`fld-${i}`, x + 92, y, 160, 32, {
            kind: 'control',
            subKind: 'field',
            tag: 'input',
            directParentId: 'dense-form',
          }),
        );
      }
      const inst = instrumentRectReads(atoms);
      const session = new SpacingEvalSession(inst.wrapped, { width: 1440, height: 4000 }, { platform: 'web', maxAtoms: 3000 });
      const fieldAtoms = session.canonicalAtoms.filter((a) => a.subKind === 'field');
      inst.reset();
      checkFormLabelControlMisalign(session, fieldAtoms);
      const reads = inst.getReads();
      expect(session.finalize().findings.some((f) => f.rule === 'form-label-control-misalign')).toBe(true);
      expect(reads).toBeGreaterThan(n);
      return reads;
    });
    assertSubQuadraticSlope('dense-form-rect-reads', denseFormReads);
  });
});
