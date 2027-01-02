import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  analyzeCrossViewConsistency,
  analyzeRailGrid,
  analyzeSpacingAndGeometry,
  analyzeTypographyRules,
} from '../../src/index.js';
import { detectRegularGrids } from '../../src/core/regular-grid.js';
import type { VisualAtom } from '../../src/core/types/atom.js';
import type { CrossViewObservation } from '../../src/core/advisories/types.js';
import type { TypographySample } from '../../src/core/types/typography.js';
import {
  box,
  canonicalFindingSignatures,
  createPrng,
  makeAtom,
  rotateArray,
  runProperty,
  shuffleDeterministic,
  shrinkArrayCandidates,
} from './harness.js';

const VIEWPORT = { width: 1280, height: 900 } as const;

function buildCompositeLayoutAtoms(): VisualAtom[] {
  const atoms: VisualAtom[] = [];
  // 1. Rail alignment: 4 left-aligned cards/buttons + 1 misaligned by 4px + 1 height drift
  atoms.push(
    makeAtom('col-1', 40, 40, 140, 36, { directParentId: 'grp-col', controlGroupId: 'grp-col' }),
    makeAtom('col-2', 40, 96, 140, 36, { directParentId: 'grp-col', controlGroupId: 'grp-col' }),
    makeAtom('col-3', 40, 152, 140, 36, { directParentId: 'grp-col', controlGroupId: 'grp-col' }),
    makeAtom('col-4', 44, 208, 140, 36, { directParentId: 'grp-col', controlGroupId: 'grp-col' }),
  );
  // 2. Horizontal sibling row with non-uniform gap (12, 12, 24) and row height drift
  atoms.push(
    makeAtom('row-1', 260, 40, 100, 36, { directParentId: 'grp-row', controlGroupId: 'grp-row' }),
    makeAtom('row-2', 372, 40, 100, 36, { directParentId: 'grp-row', controlGroupId: 'grp-row' }),
    makeAtom('row-3', 484, 40, 100, 36, { directParentId: 'grp-row', controlGroupId: 'grp-row' }),
    makeAtom('row-4', 608, 40, 100, 41, { directParentId: 'grp-row', controlGroupId: 'grp-row' }),
  );
  // 3. Co-located / overlapping atoms at identical coordinates
  atoms.push(
    makeAtom('dup-a', 260, 140, 110, 36, { directParentId: 'grp-overlap' }),
    makeAtom('dup-b', 260, 140, 110, 36, { directParentId: 'grp-overlap' }),
  );
  // 4. Equidistant twin anchors flanking a shifted middle control
  atoms.push(
    makeAtom('eq-top', 460, 140, 120, 36, { directParentId: 'grp-eq', controlGroupId: 'grp-eq' }),
    makeAtom('eq-mid', 464, 200, 120, 36, { directParentId: 'grp-eq', controlGroupId: 'grp-eq' }),
    makeAtom('eq-bot', 460, 260, 120, 36, { directParentId: 'grp-eq', controlGroupId: 'grp-eq' }),
  );
  // 5. Regular 3x3 grid of button controls (gap 8px <= MAX_CELL_GAP_PX)
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      atoms.push(
        makeAtom(`grid-${r}-${c}`, 40 + c * 92, 360 + r * 44, 84, 36, {
          kind: 'control',
          subKind: 'button',
          tag: 'button',
          directParentId: 'grp-grid',
          regionId: 'grid-region',
        }),
      );
    }
  }
  return atoms;
}

function buildTypographySamples(): { atoms: VisualAtom[]; samples: TypographySample[] } {
  const atoms: VisualAtom[] = [];
  const samples: TypographySample[] = [];
  // Peer heading group with 1 outlier font size (20, 20, 20, 16) + heading inversion (h1 < h2)
  const peerSizes = [20, 20, 20, 16];
  for (let i = 0; i < peerSizes.length; i++) {
    const id = `peer-h-${i}`;
    const rect = box(40, 40 + i * 48, 220, 28);
    atoms.push(
      makeAtom(id, rect.left, rect.top, rect.width, rect.height, {
        kind: 'heading',
        subKind: undefined,
        tag: 'h2',
        headingLevel: 2,
        text: `Section Heading ${i}`,
        fontSizePx: peerSizes[i],
        directParentId: 'typo-list',
      }),
    );
    samples.push({
      sampleId: `s-${id}`,
      atomId: id,
      selector: `#${id}`,
      label: `Section Heading ${i}`,
      role: 'section-heading',
      fontSize: peerSizes[i],
      lineHeight: peerSizes[i] * 1.4,
      fontWeight: 600,
      script: 'latin',
      unit: 'px',
      source: 'css-computed',
      headingLevel: 2,
      regionId: 'main',
      groupContainerId: 'typo-list',
      rect,
    });
  }
  const h1Rect = box(40, 320, 260, 24);
  const h2Rect = box(40, 360, 260, 36);
  atoms.push(
    makeAtom('inv-h1', h1Rect.left, h1Rect.top, h1Rect.width, h1Rect.height, {
      kind: 'heading',
      subKind: undefined,
      tag: 'h1',
      headingLevel: 1,
      text: 'Main Title',
      fontSizePx: 18,
      regionId: 'inv-region',
      directParentId: 'inv-card',
    }),
    makeAtom('inv-h2', h2Rect.left, h2Rect.top, h2Rect.width, h2Rect.height, {
      kind: 'heading',
      subKind: undefined,
      tag: 'h2',
      headingLevel: 2,
      text: 'Larger Subtitle',
      fontSizePx: 28,
      regionId: 'inv-region',
      directParentId: 'inv-card',
    }),
  );
  samples.push(
    {
      sampleId: 's-inv-h1',
      atomId: 'inv-h1',
      selector: '#inv-h1',
      label: 'Main Title',
      role: 'page-title',
      fontSize: 18,
      lineHeight: 24,
      fontWeight: 700,
      script: 'latin',
      unit: 'px',
      source: 'css-computed',
      headingLevel: 1,
      regionId: 'inv-region',
      groupContainerId: 'inv-card',
      rect: h1Rect,
    },
    {
      sampleId: 's-inv-h2',
      atomId: 'inv-h2',
      selector: '#inv-h2',
      label: 'Larger Subtitle',
      role: 'section-heading',
      fontSize: 28,
      lineHeight: 36,
      fontWeight: 600,
      script: 'latin',
      unit: 'px',
      source: 'css-computed',
      headingLevel: 2,
      regionId: 'inv-region',
      groupContainerId: 'inv-card',
      rect: h2Rect,
    },
  );
  return { atoms, samples };
}

function buildCrossViewObservations(): CrossViewObservation[] {
  const obs: CrossViewObservation[] = [];
  // 14 templates with strong action-bar consensus (13 footer-end vs 1 footer-start) so joint BH passes
  for (let i = 0; i < 14; i++) {
    obs.push({
      observationKind: 'action-bar',
      viewId: `v-ab-${i}`,
      pageKey: `/page-${i}`,
      appKey: 'app-a',
      surfaceKey: `dialog-${i}`,
      templateKey: `tpl-${i}`,
      platform: 'web',
      viewportWidth: 1280,
      colorScheme: 'light',
      direction: 'ltr',
      archetype: 'drawer-form',
      logicalSlot: i === 13 ? 'inline-form-start' : 'footer-end',
      primaryLogicalSide: i === 13 ? 'start' : 'end',
      gapPx: 12,
      complete: true,
      atomIds: [`btn-a-${i}`, `btn-b-${i}`],
    });
  }
  // 14 templates with strong 11-dim typography consensus (13 x 14px vs 1 x 18px)
  for (let i = 0; i < 14; i++) {
    obs.push({
      observationKind: 'typography',
      viewId: `v-ty-${i}`,
      pageKey: `/doc-${i}`,
      appKey: 'app-a',
      surfaceKey: `body-${i}`,
      templateKey: `ty-tpl-${i}`,
      platform: 'web',
      viewportWidth: 1280,
      viewportBucket: 'xl',
      containerWidth: 1280,
      containerWidthBucket: 'xl',
      colorScheme: 'light',
      fontScaleBucket: '1.00',
      script: 'latin',
      unit: 'px',
      layer: 'base',
      role: 'button-solid',
      slot: 'primary',
      state: 'default',
      dominantFontSize: i === 13 ? 18 : 14,
      dominantShare: 1,
      sampleCount: 4,
      isSplit: false,
      complete: true,
      sampleIds: [`txt-${i}`],
    });
  }
  return obs;
}

describe('L-B.1 Input Permutation Invariance', () => {
  it('keeps rails, spacing, and full L0 pipeline invariant across reverse, rotations, and 16 deterministic permutations', () => {
    const baseAtoms = buildCompositeLayoutAtoms();
    const baseRail = analyzeRailGrid(baseAtoms, VIEWPORT);
    const baseSpacing = analyzeSpacingAndGeometry(baseAtoms, VIEWPORT, { platform: 'web' });
    const basePipeline = analyzeAtomsAndOptical({
      atoms: baseAtoms,
      viewport: VIEWPORT,
      platform: 'web',
      unit: 'px',
    });

    // Prior non-empty baseline assertions
    expect(baseRail.findings.length).toBeGreaterThanOrEqual(2);
    expect(baseSpacing.findings.length).toBeGreaterThanOrEqual(2);
    expect(basePipeline.findings.length).toBeGreaterThanOrEqual(4);

    const expectedRailSigs = canonicalFindingSignatures(baseRail.findings);
    const expectedSpacingSigs = canonicalFindingSignatures(baseSpacing.findings);
    const expectedPipeSigs = canonicalFindingSignatures(basePipeline.findings);

    const rng = createPrng(20270102);
    const permutations: VisualAtom[][] = [
      [...baseAtoms].reverse(),
      rotateArray(baseAtoms, 1),
      rotateArray(baseAtoms, Math.floor(baseAtoms.length / 2)),
      rotateArray(baseAtoms, baseAtoms.length - 1),
    ];
    for (let k = 0; k < 16; k++) {
      permutations.push(shuffleDeterministic(baseAtoms, rng));
    }

    for (const permuted of permutations) {
      const rail = analyzeRailGrid(permuted, VIEWPORT);
      const spacing = analyzeSpacingAndGeometry(permuted, VIEWPORT, { platform: 'web' });
      const pipe = analyzeAtomsAndOptical({
        atoms: permuted,
        viewport: VIEWPORT,
        platform: 'web',
        unit: 'px',
      });

      expect(canonicalFindingSignatures(rail.findings)).toEqual(expectedRailSigs);
      expect(rail.metrics.gridScore).toBe(baseRail.metrics.gridScore);
      expect(canonicalFindingSignatures(spacing.findings)).toEqual(expectedSpacingSigs);
      expect(canonicalFindingSignatures(pipe.findings)).toEqual(expectedPipeSigs);
      expect(pipe.metrics.gridScore).toBe(basePipeline.metrics.gridScore);
    }
  });

  it('keeps regular-grid detection invariant under arbitrary atom permutations', () => {
    const baseAtoms = buildCompositeLayoutAtoms();
    const emptyAnc = new Map<string, ReadonlySet<string>>();
    const baseGrid = detectRegularGrids(baseAtoms, emptyAnc);
    expect(baseGrid.grids.length).toBeGreaterThan(0);

    const sig = (res: ReturnType<typeof detectRegularGrids>) =>
      res.grids
        .map((g) => ({
          bounds: g.bounds,
          colCount: g.colCount,
          cellWidth: g.cellWidth,
          cellHeight: g.cellHeight,
          bodyIds: [...g.bodyAtomIds].sort(),
        }))
        .sort((a, b) => a.bounds.top - b.bounds.top || a.bounds.left - b.bounds.left);

    const expected = sig(baseGrid);
    runProperty({
      name: 'regular-grid-permutation',
      seed: 10101,
      trials: 16,
      generate: (rng) => shuffleDeterministic(baseAtoms, rng),
      check: (shuffled) => {
        const got = sig(detectRegularGrids(shuffled, emptyAnc));
        return JSON.stringify(got) === JSON.stringify(expected)
          ? null
          : `grid partition drifted: got ${got.length} grids`;
      },
      shrink: (sample) => shrinkArrayCandidates(sample, 9),
      summarize: (sample) => sample.map((a) => a.id),
    });
  });

  it('keeps typography rules invariant across sample and atom permutations', () => {
    const { atoms, samples } = buildTypographySamples();
    const base = analyzeTypographyRules({
      retainedAtoms: atoms,
      typographySamples: samples,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      viewportWidth: VIEWPORT.width,
    });
    expect(base.findings.length).toBeGreaterThanOrEqual(2);
    const expected = canonicalFindingSignatures(base.findings);

    const rng = createPrng(30303);
    for (let i = 0; i < 16; i++) {
      const res = analyzeTypographyRules({
        retainedAtoms: shuffleDeterministic(atoms, rng),
        typographySamples: shuffleDeterministic(samples, rng),
        platform: 'web',
        unit: 'px',
        lang: 'en',
        viewportWidth: VIEWPORT.width,
      });
      expect(canonicalFindingSignatures(res.findings)).toEqual(expected);
    }
  });

  it('keeps offline BH cross-view consistency (action-bar + 11-dim typography) invariant across view shuffles', () => {
    const baseObs = buildCrossViewObservations();
    const base = analyzeCrossViewConsistency(baseObs, { lang: 'en' });
    expect(base.advisories.length).toBeGreaterThan(0);
    expect((base.typographyAdvisories ?? []).length).toBeGreaterThan(0);

    const normalizeConsistency = (res: ReturnType<typeof analyzeCrossViewConsistency>) => ({
      totals: res.totals,
      advisories: res.advisories.map((a) => [
        a.bucketKey,
        a.trait,
        a.consensusValue,
        a.outlierValue,
        a.pValue,
        a.bhAdjustedPValue,
      ]),
      typographyAdvisories: (res.typographyAdvisories ?? []).map((a) => [
        a.bucketKey,
        a.consensusFontSize,
        a.outlierFontSize,
        a.pValue,
        a.bhAdjustedPValue,
      ]),
    });

    const expected = normalizeConsistency(base);
    const rng = createPrng(40404);
    const variants: CrossViewObservation[][] = [
      [...baseObs].reverse(),
      rotateArray(baseObs, 7),
    ];
    for (let i = 0; i < 16; i++) {
      variants.push(shuffleDeterministic(baseObs, rng));
    }

    for (const variant of variants) {
      expect(normalizeConsistency(analyzeCrossViewConsistency(variant, { lang: 'en' }))).toEqual(
        expected,
      );
    }
  });
});
