import { describe, expect, it } from 'vitest';
import { checkPerformance } from './performance.js';
import { buildHtmlReport } from '../src/report/html-report.js';
import { handleMcpJsonRpc } from '../src/interfaces/mcp/handlers.js';
import { drawRedlineOnPixelImage } from '../src/core/offscreen-redline.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { createPixelImage } from '../src/core/png-codec.js';
import { buildOverlayDto } from '../src/core/rails/overlay-dto.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { PageScanResult } from '../src/core/types/scan.js';

function atom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    ...overrides,
    id,
    kind: overrides.kind ?? 'control',
    subKind: overrides.subKind ?? 'button',
    tag: overrides.tag ?? 'button',
    label: overrides.label ?? `button "${id}"`,
    text: overrides.text,
    selector: overrides.selector ?? `#${id}`,
    regionId: overrides.regionId ?? 'reg-1',
    ancestorAtomIds: overrides.ancestorAtomIds ?? [],
    inCardHeader: overrides.inCardHeader ?? false,
    isPillCandidate: overrides.isPillCandidate,
    rect: {
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      midX: left + width / 2,
      midY: top + height / 2,
    },
  };
}

describe('Rule 1: sibling-gap-inconsistent', () => {
  it('detects uneven horizontal row & vertical column gaps while ignoring uniform gaps and split toolbars', () => {
    const hRow: VisualAtom[] = [
      atom('b1', 20, 40, 80, 32),
      atom('b2', 112, 40, 80, 32),
      atom('b3', 204, 40, 80, 32),
      atom('b4', 302, 40, 80, 32),
    ];
    const hRes = analyzeSpacingAndGeometry(hRow, { width: 1280, height: 800 });
    const hGap = hRes.findings.filter((f) => f.rule === 'sibling-gap-inconsistent');
    expect(hGap).toHaveLength(1);
    expect(hGap[0].subject.id).toBe('b4');
    expect(hGap[0].anchor.id).toBe('b3');
    expect(hGap[0].deltaPx).toBe(6);
    expect(hGap[0].severity).toBe('error');
    expect(hGap[0].spacingMetrics).toBeDefined();
    expect(hGap[0].spacingMetrics!.direction).toBe('horizontal');

    const vCol: VisualAtom[] = [
      atom('f1', 40, 20, 240, 32, { subKind: 'field', tag: 'input' }),
      atom('f2', 40, 64, 240, 32, { subKind: 'field', tag: 'input' }),
      atom('f3', 40, 108, 240, 32, { subKind: 'field', tag: 'input' }),
      atom('f4', 40, 160, 240, 32, { subKind: 'field', tag: 'input' }),
    ];
    const vRes = analyzeSpacingAndGeometry(vCol, { width: 1280, height: 800 });
    const vGap = vRes.findings.filter((f) => f.rule === 'sibling-gap-inconsistent');
    expect(vGap).toHaveLength(1);
    expect(vGap[0].subject.id).toBe('f4');
    expect(vGap[0].deltaPx).toBe(8);
    expect(vGap[0].spacingMetrics).toBeDefined();
    expect(vGap[0].spacingMetrics!.direction).toBe('vertical');

    const threeRow: VisualAtom[] = [
      atom('t1', 20, 40, 80, 32),
      atom('t2', 112, 40, 80, 32),
      atom('t3', 210, 40, 80, 32),
    ];
    const threeRes = analyzeSpacingAndGeometry(threeRow, { width: 1280, height: 800 });
    expect(threeRes.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(1);

    const splitToolbar: VisualAtom[] = [
      atom('s1', 20, 40, 80, 32),
      atom('s2', 112, 40, 80, 32),
      atom('s3', 420, 40, 80, 32),
    ];
    expect(
      analyzeSpacingAndGeometry(splitToolbar, { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'sibling-gap-inconsistent',
      ),
    ).toHaveLength(0);
  });
});

describe('Rule 2: card-padding-asymmetry & card-padding-inconsistent', () => {
  it('detects single-card L/R asymmetry and cross-card padding drift while protecting left-aligned short content', () => {
    const atoms: VisualAtom[] = [
      atom('card-1', 100, 40, 400, 120, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'r-root' }),
      atom('c1-field', 116, 56, 368, 32, { subKind: 'field', regionId: 'r-c1', ancestorAtomIds: ['card-1'] }),
      atom('card-2', 100, 180, 400, 120, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'r-root' }),
      atom('c2-field', 116, 196, 368, 32, { subKind: 'field', regionId: 'r-c2', ancestorAtomIds: ['card-2'] }),
      atom('card-3', 100, 320, 400, 120, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'r-root' }),
      atom('c3-field', 124, 342, 360, 32, { subKind: 'field', regionId: 'r-c3', ancestorAtomIds: ['card-3'] }),
      atom('card-4', 100, 460, 400, 100, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'r-root' }),
      atom('c4-btn', 116, 476, 100, 32, { subKind: 'button', regionId: 'r-c4', ancestorAtomIds: ['card-4'] }),
    ];

    const res = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    const asym = res.findings.filter((f) => f.rule === 'card-padding-asymmetry');
    const incon = res.findings.filter((f) => f.rule === 'card-padding-inconsistent');

    expect(asym).toHaveLength(1);
    expect(asym[0].subject.id).toBe('card-3');
    expect(asym[0].deltaPx).toBe(8);
    expect(asym.some((f) => f.subject.id === 'card-4')).toBe(false);
    expect(incon.some((f) => f.subject.id === 'card-3' && f.spacingMetrics?.direction === 'left')).toBe(true);
    expect(incon.some((f) => f.subject.id === 'card-3' && f.spacingMetrics?.direction === 'top')).toBe(true);
  });
});

describe('Rule 3: viewport-margin-asymmetry', () => {
  it('flags asymmetric page margins on wide content and ignores narrow sidebars & symmetric layouts', () => {
    const wideAsym = [atom('main-card', 16, 60, 350, 200, { kind: 'card', subKind: 'card', tag: 'div' })];
    const res = analyzeSpacingAndGeometry(wideAsym, { width: 390, height: 844 });
    const vm = res.findings.filter((f) => f.rule === 'viewport-margin-asymmetry');
    expect(vm).toHaveLength(1);
    expect(vm[0].deltaPx).toBe(-8);

    const sidebar = [atom('nav-card', 16, 40, 220, 600, { kind: 'card', subKind: 'card', tag: 'aside' })];
    expect(
      analyzeSpacingAndGeometry(sidebar, { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'viewport-margin-asymmetry',
      ),
    ).toHaveLength(0);

    const symmetric = [atom('sym-card', 24, 40, 1232, 200, { kind: 'card', subKind: 'card', tag: 'div' })];
    expect(
      analyzeSpacingAndGeometry(symmetric, { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'viewport-margin-asymmetry',
      ),
    ).toHaveLength(0);
  });
});

describe('Rule 7 & Rule 8 (geometric): element-overlap, element-crowded, content-clipped-or-overflow', () => {
  it('catches overlapping controls, crowded sibling buttons, and child-overflowing-card while respecting ancestor & joined-input guards', () => {
    const atoms: VisualAtom[] = [
      atom('card-1', 40, 40, 320, 180, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'r0' }),
      atom('ov-a', 56, 60, 100, 32, { regionId: 'r1', ancestorAtomIds: ['card-1'] }),
      atom('ov-b', 142, 68, 100, 32, { regionId: 'r1', ancestorAtomIds: ['card-1'] }),
      atom('cr-a', 56, 120, 80, 32, { subKind: 'button', regionId: 'r2', ancestorAtomIds: ['card-1'] }),
      atom('cr-b', 137, 120, 80, 32, { subKind: 'button', regionId: 'r2', ancestorAtomIds: ['card-1'] }),
      atom('join-input', 56, 170, 160, 32, { subKind: 'field', tag: 'input', regionId: 'r3', ancestorAtomIds: ['card-1'] }),
      atom('join-btn', 216, 170, 72, 32, { subKind: 'button', regionId: 'r3', ancestorAtomIds: ['card-1'] }),
      atom('overflow-btn', 278, 120, 100, 32, { regionId: 'r4', ancestorAtomIds: ['card-1'] }),
    ];

    const res = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    const overlaps = res.findings.filter((f) => f.rule === 'element-overlap');
    const crowded = res.findings.filter((f) => f.rule === 'element-crowded');
    const overflows = res.findings.filter((f) => f.rule === 'content-clipped-or-overflow');

    expect(overlaps).toHaveLength(1);
    expect(overlaps[0].severity).toBe('error');
    expect([overlaps[0].subject.id, overlaps[0].anchor.id].sort()).toEqual(['ov-a', 'ov-b']);

    expect(crowded).toHaveLength(1);
    expect(crowded[0].severity).toBe('warn');
    expect(crowded[0].subject.id).toBe('cr-b');
    expect(crowded.some((f) => f.subject.id === 'join-btn')).toBe(false);

    expect(overflows).toHaveLength(1);
    expect(overflows[0].severity).toBe('error');
    expect(overflows[0].subject.id).toBe('overflow-btn');
    expect(overflows[0].anchor.id).toBe('card-1');
    expect(overflows[0].deltaPx).toBe(18);
  });
});

describe('bounded-work diagnostics and deterministic spacing output', () => {
  it('keeps finding IDs and ordering stable across atom discovery order', () => {
    const atoms = [
      atom('overlap-b', 120, 100, 100, 32),
      atom('overlap-a', 100, 100, 100, 32),
      atom('overlap-c', 140, 100, 100, 32),
    ];
    const summarize = (input: VisualAtom[]) =>
      analyzeSpacingAndGeometry(input, { width: 1280, height: 800 }).findings.map((finding) => ({
        id: finding.id,
        rule: finding.rule,
        subject: finding.subject.id,
        anchor: finding.anchor.id,
        deltaPx: finding.deltaPx,
      }));

    expect(summarize(atoms)).toEqual(summarize([...atoms].reverse()));
  });

  it('reports atom, candidate, and finding truncation when hard bounds are reached', () => {
    const atomTruncated = analyzeSpacingAndGeometry(
      [atom('c', 300, 100, 40, 32), atom('a', 100, 100, 40, 32), atom('b', 200, 100, 40, 32)],
      { width: 1280, height: 800 },
      { maxAtoms: 2 },
    );
    expect(atomTruncated.truncation).toBeDefined();
    expect(atomTruncated.truncation!.atoms).toEqual({ limit: 2, total: 3, retained: 2 });

    const dense = Array.from({ length: 300 }, (_, index) =>
      atom(`dense-${String(index).padStart(3, '0')}`, 100, 100, 100, 32),
    );
    const denseResult = analyzeSpacingAndGeometry(dense, { width: 1280, height: 800 });
    expect(denseResult.truncation).toBeDefined();
    expect(denseResult.truncation!.candidates).toBeDefined();
    expect(denseResult.truncation!.candidates!.truncatedQueries).toBeGreaterThan(0);
    expect(denseResult.truncation!.findings).toEqual(
      expect.objectContaining({ limit: 200, retained: 200 }),
    );
  });
});

describe('Rules 9 & 10: mobile safe-area-violation & touch-target-too-small', () => {
  it('enforces iOS & Android safe areas and minimum touch targets only on mobile platforms', () => {
    const mobileAtoms: VisualAtom[] = [
      atom('top-btn', 16, 20, 48, 48, { tag: 'Button' }),
      atom('bot-btn', 16, 792, 120, 48, { tag: 'Button' }),
      atom('mid-44', 16, 120, 44, 44, { tag: 'Button' }),
      atom('short-bar', 16, 200, 200, 32, { tag: 'Button' }),
      atom('good-btn', 16, 280, 160, 48, { tag: 'Button' }),
    ];

    const iosRes = analyzeSpacingAndGeometry(mobileAtoms, { width: 393, height: 852 }, { platform: 'ios', unit: 'pt' });
    expect(iosRes.findings.filter((f) => f.rule === 'safe-area-violation').map((f) => f.subject.id).sort()).toEqual(['bot-btn', 'top-btn']);
    expect(iosRes.findings.filter((f) => f.rule === 'touch-target-too-small').map((f) => f.subject.id)).toEqual(['short-bar']);

    const androidAtoms = mobileAtoms.map((a) =>
      a.id === 'bot-btn' ? atom('bot-btn', 16, 750, 120, 48, { tag: 'Button' }) : a,
    );
    const andRes = analyzeSpacingAndGeometry(androidAtoms, { width: 360, height: 800 }, { platform: 'android', unit: 'dp' });
    expect(andRes.findings.filter((f) => f.rule === 'safe-area-violation').map((f) => f.subject.id).sort()).toEqual(['bot-btn', 'top-btn']);
    expect(andRes.findings.filter((f) => f.rule === 'touch-target-too-small').map((f) => f.subject.id).sort()).toEqual(['mid-44', 'short-bar']);

    const seRes = analyzeSpacingAndGeometry(
      [atom('se-ok', 16, 20, 44, 44), atom('se-bad', 80, 8, 44, 44)],
      { width: 375, height: 667 },
      { platform: 'ios', unit: 'pt' },
    );
    expect(seRes.findings.filter((f) => f.rule === 'safe-area-violation').map((f) => f.subject.id)).toEqual(['se-bad']);

    const customRes = analyzeSpacingAndGeometry(
      mobileAtoms,
      { width: 393, height: 852 },
      { platform: 'ios', unit: 'pt', safeAreaInsets: { top: 10, bottom: 0 }, minTouchTargetPx: 30 },
    );
    expect(customRes.findings.filter((f) => f.rule === 'safe-area-violation')).toHaveLength(0);
    expect(customRes.findings.filter((f) => f.rule === 'touch-target-too-small')).toHaveLength(0);

    const webRes = analyzeSpacingAndGeometry(mobileAtoms, { width: 393, height: 852 }, { platform: 'web', unit: 'px' });
    expect(webRes.findings.some((f) => f.rule === 'safe-area-violation')).toBe(false);
    expect(webRes.findings.some((f) => f.rule === 'touch-target-too-small')).toBe(false);
  });
});

describe('Rule 11: spacing-off-grid (opt-in via gridStepPx)', () => {
  it('is disabled by default and flags off-grid sibling gaps & card paddings when gridStepPx is enabled', () => {
    const atoms: VisualAtom[] = [
      atom('card', 40, 40, 380, 120, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'root' }),
      atom('g1', 53, 53, 80, 32, { regionId: 'c1', ancestorAtomIds: ['card'] }),
      atom('g2', 146, 53, 80, 32, { regionId: 'c1', ancestorAtomIds: ['card'] }),
      atom('g3', 239, 53, 80, 32, { regionId: 'c1', ancestorAtomIds: ['card'] }),
    ];

    const offRes = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    expect(offRes.findings.filter((f) => f.rule === 'spacing-off-grid')).toHaveLength(0);

    const onRes = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 }, { gridStepPx: 8 });
    const offGrid = onRes.findings.filter((f) => f.rule === 'spacing-off-grid');
    expect(offGrid.length).toBeGreaterThanOrEqual(2);
    expect(offGrid.every((f) => f.severity === 'warn')).toBe(true);

    const cleanAtoms: VisualAtom[] = [
      atom('card', 40, 40, 320, 120, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'root' }),
      atom('c1', 56, 56, 80, 32, { regionId: 'c1', ancestorAtomIds: ['card'] }),
      atom('c2', 152, 56, 80, 32, { regionId: 'c1', ancestorAtomIds: ['card'] }),
      atom('c3', 248, 56, 80, 32, { regionId: 'c1', ancestorAtomIds: ['card'] }),
    ];
    const cleanRes = analyzeSpacingAndGeometry(cleanAtoms, { width: 1280, height: 800 }, { gridStepPx: 8 });
    expect(cleanRes.findings.filter((f) => f.rule === 'spacing-off-grid')).toHaveLength(0);
  });
});

describe('validation, combined O(N log N) stress budget (< 80ms), redline rendering, HTML & MCP', () => {
  it('rejects NaN, Infinity, negative, and out-of-range spacing/grid/mobile options', () => {
    const a = [atom('a', 20, 20, 80, 32)];
    expect(() => analyzeSpacingAndGeometry(a, { width: 1280, height: 800 }, { gridStepPx: Number.NaN })).toThrow(RangeError);
    expect(() => analyzeSpacingAndGeometry(a, { width: 1280, height: 800 }, { gridStepPx: 1 })).toThrow(RangeError);
    expect(() => analyzeSpacingAndGeometry(a, { width: 1280, height: 800 }, { gridStepPx: 64 })).toThrow(RangeError);
    expect(() => analyzeSpacingAndGeometry(a, { width: 1280, height: 800 }, { minTouchTargetPx: -4 })).toThrow(RangeError);
    expect(() => analyzeSpacingAndGeometry(a, { width: 1280, height: 800 }, { safeAreaInsets: { top: Number.POSITIVE_INFINITY } })).toThrow(RangeError);
    expect(() => analyzeSpacingAndGeometry(a, { width: 1280, height: 800 }, { safeAreaInsets: { bottom: 300 } })).toThrow(RangeError);
  });

  it('keeps combined rail + spacing analysis under 80ms for 2,000 grid atoms AND 1,200 densely overlapping cards', ({ task }) => {
    const gridAtoms: VisualAtom[] = [];
    for (let row = 0; row < 250; row++) {
      for (let col = 0; col < 8; col++) {
        gridAtoms.push(
          atom(`cell-${row}-${col}`, 40 + col * 150, 40 + row * 40, 136, 32, {
            regionId: `row-${row}`,
            subKind: col === 7 ? 'button' : 'field',
          }),
        );
      }
    }
    const budgetMs = process.env.CI ? 250 : 80;
    const gridCombined = analyzeAtomsAndOptical({
      atoms: gridAtoms,
      viewport: { width: 1920, height: 1080 },
      analyzerOptions: { maxAtoms: 2000 },
    });
    expect(gridCombined.metrics.totalAtoms).toBe(2000);
    checkPerformance(task, 'combined.grid', gridCombined, budgetMs);

    const overlapping: VisualAtom[] = Array.from({ length: 1200 }, (_, i) =>
      atom(`ov-${i}`, 40 + (i % 20) * 50, 40 + Math.floor(i / 20) * 2, 180, 400, {
        kind: 'card',
        subKind: 'card',
        regionId: 'single-region',
      }),
    );
    const ovCombined = analyzeAtomsAndOptical({
      atoms: overlapping,
      viewport: { width: 1920, height: 1080 },
      analyzerOptions: { maxAtoms: 1200 },
    });
    expect(ovCombined.metrics.totalAtoms).toBe(1200);
    checkPerformance(task, 'combined.dense', ovCombined, budgetMs);
  });

  it('renders offscreen redlines, HTML spacing details safely, and exposes new MCP schema params', async () => {
    const atoms: VisualAtom[] = [
      atom('top-btn', 16, 12, 30, 30, { tag: 'Button', label: '<script>x</script>' }),
      atom('ov-1', 60, 120, 80, 48, { tag: 'Button' }),
      atom('ov-2', 120, 130, 80, 48, { tag: 'Button' }),
    ];
    const analysis = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
    });
    expect(analysis.findings.some((f) => f.rule === 'safe-area-violation')).toBe(true);
    expect(analysis.findings.some((f) => f.rule === 'touch-target-too-small')).toBe(true);
    expect(analysis.findings.some((f) => f.rule === 'element-overlap')).toBe(true);

    const img = createPixelImage(390, 844, [255, 255, 255, 255]);
    const dto = buildOverlayDto(analysis, undefined, 'pt');
    const painted = drawRedlineOnPixelImage(img, dto, { scaleFactor: 1 });
    expect(painted.width).toBe(390);

    const pageResult: PageScanResult = {
      url: 'ios://app',
      title: 'Mobile Check',
      platform: 'ios',
      unit: 'pt',
      viewport: { id: 'iphone', label: 'iPhone', width: 390, height: 844 },
      analysis,
      scannedAt: '2026-11-29T00:00:00Z',
    };
    const html = buildHtmlReport([pageResult]);
    expect(html).toContain('spacing: safe-area');
    expect(html).toContain('spacing: touch-target');
    expect(html).not.toContain('<script>x</script>');

    const list = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const tools = (list?.result as { tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }> }).tools;
    const webTool = tools.find((t) => t.name === 'layout_probe_scan')!;
    const mobTool = tools.find((t) => t.name === 'layout_probe_mobile_scan')!;
    expect(webTool.inputSchema.properties).toHaveProperty('gridStep');
    expect(mobTool.inputSchema.properties).toHaveProperty('gridStep');
    expect(mobTool.inputSchema.properties).toHaveProperty('minTouchTarget');
    expect(mobTool.inputSchema.properties).toHaveProperty('safeAreaTop');
    expect(mobTool.inputSchema.properties).toHaveProperty('safeAreaBottom');
  });
});
