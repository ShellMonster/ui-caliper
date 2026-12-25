import { describe, expect, it } from 'vitest';
import { analyzeCrossViewConsistency } from '../src/core/advisories/consistency.js';
import { analyzeAdvisories } from '../src/core/advisories/run.js';
import type { StandardsStyleFacts } from '../src/core/advisories/types.js';
import {
  matchRootCausePatterns,
  type AttributionStyleNode,
} from '../src/core/attribution/patterns.js';
import { makeBoxRect } from '../src/core/geometry.js';
import type { Rgb } from '../src/core/optical/primitives.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { createPixelImage, type PixelImage } from '../src/core/png-codec.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import { compileDtcgToLayoutSpecV2 } from '../src/core/tokens/v2/compile.js';
import { parseDtcgTokens } from '../src/core/tokens/v2/dtcg.js';
import { findNearestToken, matchTokenValue } from '../src/core/tokens/v2/nearest.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { BoxRect } from '../src/core/types/bounds.js';
import type { FocusReadabilityReferenceItem } from '../src/core/types/l1/focus.js';
import type { ExtractedPageContext } from '../src/core/types/observation.js';
import type { Witness } from '../src/core/types/paint.js';

function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  extra: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: id,
    selector: `#${id}`,
    regionId: 'reg-1',
    ancestorAtomIds: [],
    rect: makeBoxRect(left, top, left + width, top + height),
    ...extra,
  };
}

function paintRect(
  img: PixelImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgb: Rgb,
): void {
  const xEnd = Math.min(img.width, x0 + w);
  const yEnd = Math.min(img.height, y0 + h);
  for (let y = Math.max(0, y0); y < yEnd; y++) {
    for (let x = Math.max(0, x0); x < xEnd; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
}

function makeEmptyStyles(overrides: Partial<StandardsStyleFacts> = {}): StandardsStyleFacts {
  return {
    gradientCount: 0,
    gradientSurfaceAtomIds: [],
    gradientTextCount: 0,
    gradientTextAtomIds: [],
    stackedGradientButtonCount: 0,
    stackedGradientButtonAtomIds: [],
    blurOrbCount: 0,
    blurOrbAtomIds: [],
    restingGlowCount: 0,
    restingGlowAtomIds: [],
    restingGlowColors: [],
    nestedCardChains: [],
    iconCardGroups: [],
    eyebrowPillCount: 0,
    eyebrowPillAtomIds: [],
    infinitePingDotCount: 0,
    infinitePingDotAtomIds: [],
    heroSlots: {
      detected: false,
      centeredEyebrow: false,
      centeredHeadline: false,
      centeredSubtitle: false,
      centeredCtaGroup: false,
      centeredPreviewMedia: false,
      atomIds: [],
    },
    structuralEmojiCount: 0,
    structuralEmojiAtomIds: [],
    centeredLongProseCount: 0,
    centeredLongProseAtomIds: [],
    radiusSamples: [],
    concentricPairs: [],
    truncated: false,
    nodesVisited: 10,
    ...overrides,
  };
}

function makeStyleNode(overrides: Partial<AttributionStyleNode> = {}): AttributionStyleNode {
  return {
    selector: '#el',
    tag: 'div',
    display: 'block',
    position: 'static',
    minWidth: 'auto',
    overflow: 'visible',
    overflowX: 'visible',
    overflowY: 'visible',
    flexShrink: '1',
    flexWrap: 'nowrap',
    flexDirection: 'row',
    gridTemplateColumns: 'none',
    lineHeight: '20px',
    paddingTop: '0px',
    paddingBottom: '0px',
    width: '100px',
    height: '40px',
    objectFit: 'fill',
    scrollbarGutter: 'auto',
    fontSize: '14px',
    scrollWidth: 100,
    clientWidth: 100,
    scrollHeight: 40,
    clientHeight: 40,
    ...overrides,
  };
}

describe('v0.9.2 PR1 Core P2 Regressions', () => {
  it('[P2-1] indexes separators by coordinate to avoid O(N^2) scans while preserving separator splits', () => {
    let reads = 0;
    const seps: BoxRect[] = Array.from({ length: 400 }, (_, i) => {
      const raw = makeBoxRect(1000 + i * 2, 10, 1001 + i * 2, 40);
      return new Proxy(raw, {
        get(target, prop, receiver) {
          reads++;
          return Reflect.get(target, prop, receiver);
        },
      });
    });
    const atoms = Array.from({ length: 60 }, (_, i) =>
      makeAtom(`G-${i}`, 10 + i * 20, 12, 12, 24),
    );
    const res = analyzeSpacingAndGeometry(atoms, { width: 2000, height: 800 }, { separators: seps });
    expect(reads).toBeLessThan(4_000);
    expect(res.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);

    const splitAtoms = [
      makeAtom('S1', 10, 10, 40, 28),
      makeAtom('S2', 58, 10, 40, 28),
      makeAtom('S3', 114, 10, 40, 28),
      makeAtom('S4', 162, 10, 40, 28),
    ];
    const sep = makeBoxRect(105, 10, 107, 38);
    expect(
      analyzeSpacingAndGeometry(splitAtoms, { width: 800, height: 400 }, { separators: [sep] })
        .findings.filter((f) => f.rule === 'sibling-gap-inconsistent'),
    ).toHaveLength(0);
    expect(
      analyzeSpacingAndGeometry(splitAtoms, { width: 800, height: 400 })
        .findings.filter((f) => f.rule === 'sibling-gap-inconsistent')
        .length,
    ).toBeGreaterThan(0);
  });

  it('[P2-2] requires both upper top and lower bottom outer border-radius to exempt flush stacked cards', () => {
    const topOnly = [
      makeAtom('C1', 40, 40, 300, 80, {
        kind: 'card',
        subKind: 'card',
        directParentId: 'p1',
        hasDistinctSurface: true,
        borderRadiusPx: 8,
        topBorderRadiusPx: 8,
        bottomBorderRadiusPx: 0,
      }),
      makeAtom('C2', 40, 120, 300, 80, {
        kind: 'card',
        subKind: 'card',
        directParentId: 'p1',
        hasDistinctSurface: true,
        borderRadiusPx: 0,
        topBorderRadiusPx: 0,
        bottomBorderRadiusPx: 0,
      }),
    ];
    expect(
      analyzeSpacingAndGeometry(topOnly, { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'block-gap-collapsed',
      ),
    ).toHaveLength(1);

    const botOnly = [
      makeAtom('D1', 40, 40, 300, 80, {
        kind: 'card',
        subKind: 'card',
        directParentId: 'p2',
        hasDistinctSurface: true,
        borderRadiusPx: 0,
        topBorderRadiusPx: 0,
        bottomBorderRadiusPx: 0,
      }),
      makeAtom('D2', 40, 120, 300, 80, {
        kind: 'card',
        subKind: 'card',
        directParentId: 'p2',
        hasDistinctSurface: true,
        borderRadiusPx: 8,
        topBorderRadiusPx: 0,
        bottomBorderRadiusPx: 8,
      }),
    ];
    expect(
      analyzeSpacingAndGeometry(botOnly, { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'block-gap-collapsed',
      ),
    ).toHaveLength(1);
  });

  it('[P2-3] ignores horizontally stacked overlapping cards in grid-column-width-drift while flagging side-by-side drift', () => {
    const stacked = [
      makeAtom('ST1', 20, 30, 200, 100, { kind: 'card', subKind: 'card' }),
      makeAtom('ST2', 20, 30, 200, 100, { kind: 'card', subKind: 'card' }),
      makeAtom('ST3', 20, 30, 210, 100, { kind: 'card', subKind: 'card' }),
    ];
    expect(
      analyzeSpacingAndGeometry(stacked, { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'grid-column-width-drift',
      ),
    ).toHaveLength(0);

    const sideBySide = [
      makeAtom('SB1', 20, 30, 200, 100, { kind: 'card', subKind: 'card' }),
      makeAtom('SB2', 240, 30, 200, 100, { kind: 'card', subKind: 'card' }),
      makeAtom('SB3', 460, 30, 210, 100, { kind: 'card', subKind: 'card' }),
    ];
    expect(
      analyzeSpacingAndGeometry(sideBySide, { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'grid-column-width-drift',
      ),
    ).toHaveLength(1);
  });

  it('[P2-4] records mergedFindingsDropped on extension merge truncation without polluting coverage.geometry.truncation.spacing', () => {
    const atoms: VisualAtom[] = [];
    for (let i = 0; i < 240; i++) {
      const y = 10 + i * 16;
      atoms.push(makeAtom(`L-${i}`, 20, y, 40, 10));
      atoms.push(makeAtom(`R-${i}`, 80, y + 4, 40, 10));
      atoms.push(makeAtom(`M-${i}`, 140, y, 40, 10));
    }
    const witnesses: Witness[] = Array.from({ length: 120 }, (_, i) => ({
      kind: 'break',
      frameId: 'f0',
      subject: {
        id: `brk-${i}`,
        scope: 'doc:0',
        container: 'main',
        selector: `#tok-${i}`,
        label: '2026-12-25',
        rect: makeBoxRect(300, 10 + i * 20, 380, 28 + i * 20),
      },
      token: 'date',
      length: 10,
      offset: 4,
      lines: [
        makeBoxRect(300, 10 + i * 20, 340, 20 + i * 20),
        makeBoxRect(300, 20 + i * 20, 340, 28 + i * 20),
      ],
    }));
    const extCtx: ExtractedPageContext = {
      key: {
        ordinal: 0,
        requested: 'v0',
        effective: 'v0',
        platform: 'web',
        profile: 'default',
        width: 1280,
        height: 4000,
        scheme: 'no-preference',
        motion: 'no-preference',
        step: 0,
        fold: 0,
        scrollX: 0,
        scrollY: 0,
        layerPath: [],
      },
      generation: 1,
      frameId: 'f0',
      unit: 'px',
      scaleFactor: 1,
      scopes: [
        {
          id: 'doc:0',
          kind: 'document',
          compareGroup: 'doc',
          transform: [1, 0, 0, 1, 0, 0],
          clip: makeBoxRect(0, 0, 1280, 4000),
        },
      ],
      atoms,
      targets: { state: 'not-run', reason: 'not-requested' },
      masks: { state: 'measured', data: [], truncated: false },
      witnesses: { state: 'measured', data: witnesses, truncated: false },
      styles: { state: 'not-run', reason: 'not-requested' },
      workspace: { state: 'not-run', reason: 'not-requested' },
      stats: { domNodesVisited: 500, prunedSubtrees: 0, tableRowsSampled: 0, virtualItemsSampled: 0 },
    };

    const res = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 1280, height: 4000 },
      analyzerOptions: { enableSpacingRules: false },
      checkPillOptical: false,
      extendedChecks: true,
      extendedContext: extCtx,
    });
    expect(res.coverage?.geometry.spacingExecuted).toBe(false);
    expect(res.coverage?.geometry.truncated).toBe(true);
    expect(res.coverage?.geometry.truncation?.spacing).toBeUndefined();
    expect(res.coverage?.geometry.truncation?.mergedFindingsDropped ?? 0).toBeGreaterThan(0);
  });

  it('[P2-5] includes optical v1 and v2 runtime in analysis.perf.analysisTimeMs', () => {
    const img = createPixelImage(1280, 800, [245, 245, 245, 255]);
    const atoms: VisualAtom[] = [];
    for (let i = 0; i < 40; i++) {
      const col = i % 5;
      const row = Math.floor(i / 5);
      const x = 20 + col * 240;
      const y = 20 + row * 80;
      paintRect(img, x, y, 180, 40, [255, 255, 255]);
      paintRect(img, x + 20, y + 12, 120, 16, [20, 20, 20]);
      atoms.push(
        makeAtom(`OPT-${i}`, x, y, 180, 40, {
          text: 'Button Label',
          fontSizePx: 14,
          fontWeight: 500,
          hasDistinctSurface: true,
          isPillCandidate: true,
        }),
      );
    }

    const t0 = performance.now();
    const res = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 1280, height: 800 },
      decodedScreenshot: img,
      opticalV2: true,
    });
    const wallMs = performance.now() - t0;
    expect(res.coverage?.optical.executed).toBe(true);
    expect(res.perf.analysisTimeMs).toBeGreaterThan(0);
    expect(res.perf.analysisTimeMs).toBeGreaterThanOrEqual(wallMs * 0.25);
  });

  it('[P2-6] preserves profile-mismatch skipped state when Web guidelines=material3 is combined with opticalV2 and focusReferences', () => {
    const img = createPixelImage(400, 200, [255, 255, 255, 255]);
    paintRect(img, 20, 20, 160, 40, [240, 240, 240]);
    paintRect(img, 40, 32, 100, 16, [180, 180, 180]);
    const btn = makeAtom('B-M3', 20, 20, 160, 40, {
      text: 'Submit',
      fontSizePx: 14,
      hasDistinctSurface: true,
      isPillCandidate: true,
    });
    const focusRef: FocusReadabilityReferenceItem = {
      id: 'focus-appearance',
      level: 'info',
      basis: 'platform-recommendation',
      action: 'review',
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      source: 'WCAG 2.2 SC 2.4.13',
      message: 'focus ref',
      atomIds: ['B-M3'],
      limitations: [],
      measured: {
        areaCssPx2: 100,
        requiredAreaCssPx2: 400,
        ratio: 3,
      },
    };
    const res = analyzeAtomsAndOptical({
      atoms: [btn],
      viewport: { width: 400, height: 200 },
      platform: 'web',
      decodedScreenshot: img,
      opticalV2: true,
      focusReferences: [focusRef],
      analyzerOptions: { guidelines: 'material3' },
    });
    expect(res.guidelines?.state).toBe('skipped');
    expect(res.guidelines?.skipReason).toBe('profile-mismatch');
    expect(res.guidelines?.profile).toBe('material3');
    expect(res.guidelines?.items).toEqual([]);
  });

  it('[P2-7] avoids false supported attribution on var(--tracks, 1fr) and position:absolute flex children', () => {
    const gridVarMatches = matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#item',
      deltaPx: 40,
      chain: [
        makeStyleNode({ selector: '#item', minWidth: 'auto', scrollWidth: 300, clientWidth: 200 }),
        makeStyleNode({
          selector: '#grid',
          display: 'grid',
          authoredGridTemplateColumns: 'var(--tracks, 1fr)',
          scrollWidth: 300,
          clientWidth: 200,
        }),
      ],
    });
    expect(gridVarMatches.some((c) => c.patternId === 'grid-1fr-min-width-auto-overflow')).toBe(false);

    const gridDirectMatches = matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#item',
      deltaPx: 40,
      chain: [
        makeStyleNode({ selector: '#item', minWidth: 'auto', scrollWidth: 300, clientWidth: 200 }),
        makeStyleNode({
          selector: '#grid',
          display: 'grid',
          authoredGridTemplateColumns: 'var(--sidebar, 240px) 1fr',
          scrollWidth: 300,
          clientWidth: 200,
        }),
      ],
    });
    expect(
      gridDirectMatches.some(
        (c) => c.patternId === 'grid-1fr-min-width-auto-overflow' && c.confidence === 'supported',
      ),
    ).toBe(true);

    const absFlexMatches = matchRootCausePatterns({
      rule: 'content-clipped-or-overflow',
      subjectSelector: '#abs-child',
      deltaPx: 20,
      chain: [
        makeStyleNode({
          selector: '#abs-child',
          position: 'absolute',
          flexShrink: '1',
          scrollWidth: 160,
          clientWidth: 100,
        }),
        makeStyleNode({ selector: '#flex', display: 'flex', flexWrap: 'nowrap', flexDirection: 'row' }),
      ],
    });
    expect(absFlexMatches.some((c) => c.patternId === 'flex-shrink-crushing')).toBe(false);

    const staticFlexMatches = matchRootCausePatterns({
      rule: 'content-clipped-or-overflow',
      subjectSelector: '#flow-child',
      deltaPx: 20,
      chain: [
        makeStyleNode({
          selector: '#flow-child',
          position: 'static',
          flexShrink: '1',
          scrollWidth: 160,
          clientWidth: 100,
        }),
        makeStyleNode({ selector: '#flex', display: 'flex', flexWrap: 'nowrap', flexDirection: 'row' }),
      ],
    });
    expect(
      staticFlexMatches.some(
        (c) => c.patternId === 'flex-shrink-crushing' && c.confidence === 'supported',
      ),
    ).toBe(true);
  });

  it('[P2-8] handles IEEE-754 boundary tolerance (16.1 vs [16] tol 0.1) and tie-breaks smaller ([8.2, 8.4] at 8.3)', () => {
    expect(matchTokenValue([16], 16.1, 0.1).passed).toBe(true);
    expect(matchTokenValue([16], 16.101, 0.1).passed).toBe(false);
    expect(findNearestToken([8.2, 8.4], 8.3).nearest).toBe(8.2);
    expect(findNearestToken([8.2, 8.4], 8.31).nearest).toBe(8.4);
  });

  it('[P2-9] rejects contradicting DTCG color components/alpha vs hex while allowing consistent colors within 1-bit quantization', () => {
    const makeDtcg = (colorVal: Record<string, unknown>) => ({
      color: {
        $type: 'color',
        brand: { $value: colorVal },
      },
    });
    const mapping = {
      version: 1 as const,
      sets: [
        {
          id: 'brand',
          platform: 'web' as const,
          scope: '*' as const,
          unit: 'px' as const,
          tolerance: 0,
          brandColors: ['color.brand'],
        },
      ],
    };

    expect(() =>
      parseDtcgTokens(
        makeDtcg({ colorSpace: 'srgb', components: [1, 0, 0], alpha: 1, hex: '#0000ff00' }),
      ),
    ).toThrow(RangeError);
    expect(() =>
      compileDtcgToLayoutSpecV2(
        makeDtcg({ colorSpace: 'srgb', components: [1, 0, 0], alpha: 1, hex: '#ff000000' }),
        mapping,
      ),
    ).toThrow(RangeError);

    const okSemi = parseDtcgTokens(
      makeDtcg({ colorSpace: 'srgb', components: [1, 0, 0], alpha: 0.5, hex: '#ff0000' }),
    );
    expect(okSemi.tokens['color.brand'].type === 'color' && okSemi.tokens['color.brand'].hex).toBe(
      '#ff000080',
    );
    const okQuant = parseDtcgTokens(
      makeDtcg({ colorSpace: 'srgb', components: [0.5, 0.5, 0.5], hex: '#7f7f7f' }),
    );
    expect(okQuant.tokens['color.brand'].type).toBe('color');
  });

  it('[P2-10] keeps skipped S1 strictly excluded from evaluated count so evaluated + skipped === eligible', () => {
    const grayImg = createPixelImage(64, 64, [240, 240, 240, 255]);
    const res = analyzeAdvisories({
      mode: 'ai-slop',
      surface: 'marketing-landing',
      styles: makeEmptyStyles(),
      pixels: grayImg,
    });
    expect(res).toBeDefined();
    expect(res!.state).toBe('measured');
    expect(res!.ruleSkips).toContainEqual({ id: 'S1', reason: 'insufficient-chromatic-samples' });
    expect(res!.coverage.eligible).toBe(10);
    expect(res!.coverage.skipped).toBe(1);
    expect(res!.coverage.evaluated).toBe(9);
    expect(res!.coverage.evaluated + res!.coverage.skipped).toBe(res!.coverage.eligible);
  });

  it('[P2-11] counts all template pages independently of pageKey naming and enforces explicit maxOutlierClusterCount', () => {
    const makeDistinctPageObs = (secondPageName: string) => {
      const obs = [];
      for (let i = 0; i < 9; i++) {
        obs.push({
          viewId: `v-${i}`,
          pageKey: 'A',
          surfaceKey: `s-${i}`,
          templateKey: `tpl-${i}`,
          platform: 'web' as const,
          viewportWidth: 1440,
          direction: 'ltr' as const,
          archetype: 'drawer-form' as const,
          logicalSlot: 'footer-end',
          primaryLogicalSide: 'end' as const,
        });
      }
      obs.push({
        viewId: 'v-0-second',
        pageKey: secondPageName,
        surfaceKey: 's-0-second',
        templateKey: 'tpl-0',
        platform: 'web' as const,
        viewportWidth: 1440,
        direction: 'ltr' as const,
        archetype: 'drawer-form' as const,
        logicalSlot: 'footer-end',
        primaryLogicalSide: 'end' as const,
      });
      obs.push({
        viewId: 'v-out',
        pageKey: 'A',
        surfaceKey: 's-out',
        templateKey: 'tpl-out',
        platform: 'web' as const,
        viewportWidth: 1440,
        direction: 'ltr' as const,
        archetype: 'drawer-form' as const,
        logicalSlot: 'footer-start',
        primaryLogicalSide: 'end' as const,
      });
      return obs;
    };

    const resZ = analyzeCrossViewConsistency(makeDistinctPageObs('Z'), { minDistinctPages: 2 });
    const res0 = analyzeCrossViewConsistency(makeDistinctPageObs('0'), { minDistinctPages: 2 });
    expect(resZ.advisories.length).toBe(1);
    expect(res0.advisories.length).toBe(resZ.advisories.length);

    const obs20 = Array.from({ length: 20 }, (_, i) => ({
      viewId: `v20-${i}`,
      pageKey: `p-${i}`,
      surfaceKey: `s-${i}`,
      templateKey: `t-${i}`,
      platform: 'web' as const,
      viewportWidth: 1440,
      direction: 'ltr' as const,
      archetype: 'modal-confirm' as const,
      logicalSlot: i < 18 ? 'footer-end' : 'footer-start',
      primaryLogicalSide: 'end' as const,
    }));

    const defaultRes = analyzeCrossViewConsistency(obs20);
    expect(defaultRes.advisories.some((a) => a.trait === 'slot')).toBe(true);

    const strictRes = analyzeCrossViewConsistency(obs20, { maxOutlierClusterCount: 1 });
    expect(strictRes.advisories.some((a) => a.trait === 'slot')).toBe(false);
    expect(strictRes.buckets.find((b) => b.trait === 'slot')?.skipReason).toBe('bimodal-subpattern');
  });
});
