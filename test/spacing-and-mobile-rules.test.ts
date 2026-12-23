import { describe, expect, it } from 'vitest';
import { checkPerformance } from './performance.js';
import { parseAndroidUiAutomatorXml } from '../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../src/adapters/ios/extract.js';
import { buildHtmlReport } from '../src/report/html-report.js';
import { diffScanFindings } from '../src/report/finding-evidence.js';
import { handleMcpJsonRpc } from '../src/interfaces/mcp/handlers.js';
import { drawRedlineOnPixelImage } from '../src/core/offscreen-redline.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { createPixelImage } from '../src/core/png-codec.js';
import { analyzeRailGrid } from '../src/core/rails/analyze.js';
import { buildOverlayDto } from '../src/core/rails/overlay-dto.js';
import { computeGridScore } from '../src/core/rails/score.js';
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
    // Horizontal row of 4 buttons with gaps 12, 12, 18 -> median 12, 3rd gap +6px
    const hRow: VisualAtom[] = [
      atom('b1', 20, 40, 80, 32),
      atom('b2', 112, 40, 80, 32), // gap 12
      atom('b3', 204, 40, 80, 32), // gap 12
      atom('b4', 302, 40, 80, 32), // gap 18 (+6 vs median 12)
    ];
    const hRes = analyzeSpacingAndGeometry(hRow, { width: 1280, height: 800 });
    const hGap = hRes.findings.filter((f) => f.rule === 'sibling-gap-inconsistent');
    expect(hGap).toHaveLength(1);
    expect(hGap[0].subject.id).toBe('b4');
    expect(hGap[0].anchor.id).toBe('b3');
    expect(hGap[0].deltaPx).toBe(6);
    expect(hGap[0].severity).toBe('error');
    expect(hGap[0].spacingMetrics?.direction).toBe('horizontal');

    // Vertical column of 4 inputs with gaps 12, 12, 20 -> median 12, 3rd gap +8px
    const vCol: VisualAtom[] = [
      atom('f1', 40, 20, 240, 32, { subKind: 'field', tag: 'input' }),
      atom('f2', 40, 64, 240, 32, { subKind: 'field', tag: 'input' }), // gap 12
      atom('f3', 40, 108, 240, 32, { subKind: 'field', tag: 'input' }), // gap 12
      atom('f4', 40, 160, 240, 32, { subKind: 'field', tag: 'input' }), // gap 20 (+8)
    ];
    const vRes = analyzeSpacingAndGeometry(vCol, { width: 1280, height: 800 });
    const vGap = vRes.findings.filter((f) => f.rule === 'sibling-gap-inconsistent');
    expect(vGap).toHaveLength(1);
    expect(vGap[0].subject.id).toBe('f4');
    expect(vGap[0].deltaPx).toBe(8);
    expect(vGap[0].spacingMetrics?.direction).toBe('vertical');

    // 3-element row with gaps 12 and 18 -> emits single deduplicated finding (median 15, delta +3)
    const threeRow: VisualAtom[] = [
      atom('t1', 20, 40, 80, 32),
      atom('t2', 112, 40, 80, 32),
      atom('t3', 210, 40, 80, 32),
    ];
    const threeRes = analyzeSpacingAndGeometry(threeRow, { width: 1280, height: 800 });
    expect(threeRes.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(1);

    // Negative guard: uniform 12px gaps & split toolbar with gap > 120px must NOT flag
    const splitToolbar: VisualAtom[] = [
      atom('s1', 20, 40, 80, 32),
      atom('s2', 112, 40, 80, 32), // gap 12
      atom('s3', 420, 40, 80, 32), // gap 228 (> 120 -> separate group)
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
      // Card 1: symmetric padLeft=16, padRight=16, padTop=16
      atom('card-1', 100, 40, 400, 120, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'r-root' }),
      atom('c1-field', 116, 56, 368, 32, {
        subKind: 'field',
        regionId: 'r-c1',
        ancestorAtomIds: ['card-1'],
      }),
      // Card 2: symmetric padLeft=16, padRight=16, padTop=16
      atom('card-2', 100, 180, 400, 120, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'r-root' }),
      atom('c2-field', 116, 196, 368, 32, {
        subKind: 'field',
        regionId: 'r-c2',
        ancestorAtomIds: ['card-2'],
      }),
      // Card 3: padLeft=24 (+8 vs median 16), padRight=16 (asymmetric by 8!), padTop=22 (+6 vs median 16)
      atom('card-3', 100, 320, 400, 120, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'r-root' }),
      atom('c3-field', 124, 342, 360, 32, {
        subKind: 'field',
        regionId: 'r-c3',
        ancestorAtomIds: ['card-3'],
      }),
      // Card 4: left-aligned short button only (padLeft=16, padRight=284 > 48) -> MUST NOT trigger asymmetry!
      atom('card-4', 100, 460, 400, 100, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'r-root' }),
      atom('c4-btn', 116, 476, 100, 32, {
        subKind: 'button',
        regionId: 'r-c4',
        ancestorAtomIds: ['card-4'],
      }),
    ];

    const res = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    const asym = res.findings.filter((f) => f.rule === 'card-padding-asymmetry');
    const incon = res.findings.filter((f) => f.rule === 'card-padding-inconsistent');

    expect(asym).toHaveLength(1);
    expect(asym[0].subject.id).toBe('card-3');
    expect(asym[0].deltaPx).toBe(8);

    // Card 4 must NOT be flagged for asymmetry
    expect(asym.some((f) => f.subject.id === 'card-4')).toBe(false);

    // Card 3 deviates on both padLeft (+8) and padTop (+6)
    expect(incon.some((f) => f.subject.id === 'card-3' && f.spacingMetrics?.direction === 'left')).toBe(true);
    expect(incon.some((f) => f.subject.id === 'card-3' && f.spacingMetrics?.direction === 'top')).toBe(true);
  });
});

describe('Rule 3: viewport-margin-asymmetry', () => {
  it('flags asymmetric page margins on wide content and ignores narrow sidebars & symmetric layouts', () => {
    // 390px viewport: card from x=16 to x=366 -> leftMargin=16, rightMargin=24 (diff -8)
    const wideAsym = [
      atom('main-card', 16, 60, 350, 200, { kind: 'card', subKind: 'card', tag: 'div' }),
    ];
    const res = analyzeSpacingAndGeometry(wideAsym, { width: 390, height: 844 });
    const vm = res.findings.filter((f) => f.rule === 'viewport-margin-asymmetry');
    expect(vm).toHaveLength(1);
    expect(vm[0].deltaPx).toBe(-8);

    // Negative guard 1: narrow left sidebar on 1280px desktop -> MUST NOT flag
    const sidebar = [atom('nav-card', 16, 40, 220, 600, { kind: 'card', subKind: 'card', tag: 'aside' })];
    expect(
      analyzeSpacingAndGeometry(sidebar, { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'viewport-margin-asymmetry',
      ),
    ).toHaveLength(0);

    // Negative guard 2: symmetric 24px / 24px margins -> MUST NOT flag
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
      // Overlapping pair inside card-1: ox=14, oy=24 (area 336 >= 8) -> error
      atom('ov-a', 56, 60, 100, 32, { regionId: 'r1', ancestorAtomIds: ['card-1'] }),
      atom('ov-b', 142, 68, 100, 32, { regionId: 'r1', ancestorAtomIds: ['card-1'] }),
      // Crowded button pair: gapX = 1px (< 2px) -> warn
      atom('cr-a', 56, 120, 80, 32, { subKind: 'button', regionId: 'r2', ancestorAtomIds: ['card-1'] }),
      atom('cr-b', 137, 120, 80, 32, { subKind: 'button', regionId: 'r2', ancestorAtomIds: ['card-1'] }),
      // Joined search input + submit button with gapX = 0 -> MUST NOT false-flag crowded!
      atom('join-input', 56, 170, 160, 32, { subKind: 'field', tag: 'input', regionId: 'r3', ancestorAtomIds: ['card-1'] }),
      atom('join-btn', 216, 170, 72, 32, { subKind: 'button', regionId: 'r3', ancestorAtomIds: ['card-1'] }),
      // Child protruding 18px beyond card-1 right edge (360) -> content-clipped-or-overflow error!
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
    expect(atomTruncated.truncation?.atoms).toEqual({ limit: 2, total: 3, retained: 2 });

    const dense = Array.from({ length: 300 }, (_, index) =>
      atom(`dense-${String(index).padStart(3, '0')}`, 100, 100, 100, 32),
    );
    const denseResult = analyzeSpacingAndGeometry(dense, { width: 1280, height: 800 });
    expect(denseResult.truncation?.candidates?.truncatedQueries).toBeGreaterThan(0);
    expect(denseResult.truncation?.findings).toEqual(
      expect.objectContaining({ limit: 200, retained: 200 }),
    );
  });
});

describe('Rules 9 & 10: mobile safe-area-violation & touch-target-too-small', () => {
  it('enforces iOS & Android safe areas and minimum touch targets only on mobile platforms', () => {
    const mobileAtoms: VisualAtom[] = [
      // Intrudes iOS 47pt top safe area (top=20) & Android 24dp top safe area
      atom('top-btn', 16, 20, 48, 48, { tag: 'Button' }),
      // Intrudes iOS 34pt bottom safe area (bottom=840 > 818)
      atom('bot-btn', 16, 792, 120, 48, { tag: 'Button' }),
      // Safely positioned 44x44pt button: passes iOS 44pt, fails Android 48dp!
      atom('mid-44', 16, 120, 44, 44, { tag: 'Button' }),
      // Wide-but-short bar (200x32) -> fails both iOS 44pt and Android 48dp!
      atom('short-bar', 16, 200, 200, 32, { tag: 'Button' }),
      // Safe & large 160x48 button -> passes both!
      atom('good-btn', 16, 280, 160, 48, { tag: 'Button' }),
    ];

    // 1. iOS full-screen (393x852pt)
    const iosRes = analyzeSpacingAndGeometry(mobileAtoms, { width: 393, height: 852 }, { platform: 'ios', unit: 'pt' });
    const iosSafe = iosRes.findings.filter((f) => f.rule === 'safe-area-violation');
    const iosTouch = iosRes.findings.filter((f) => f.rule === 'touch-target-too-small');

    expect(iosSafe.map((f) => f.subject.id).sort()).toEqual(['bot-btn', 'top-btn']);
    expect(iosTouch.map((f) => f.subject.id)).toEqual(['short-bar']);

    // 2. Android (360x800dp, with bottom button at 752..800 -> intrudes 16dp gesture bar!)
    const androidAtoms = mobileAtoms.map((a) =>
      a.id === 'bot-btn' ? atom('bot-btn', 16, 750, 120, 48, { tag: 'Button' }) : a,
    );
    const andRes = analyzeSpacingAndGeometry(
      androidAtoms,
      { width: 360, height: 800 },
      { platform: 'android', unit: 'dp' },
    );
    const andSafe = andRes.findings.filter((f) => f.rule === 'safe-area-violation');
    const andTouch = andRes.findings.filter((f) => f.rule === 'touch-target-too-small');

    expect(andSafe.map((f) => f.subject.id).sort()).toEqual(['bot-btn', 'top-btn']);
    expect(andTouch.map((f) => f.subject.id).sort()).toEqual(['mid-44', 'short-bar']);

    // 3. Small-screen iOS (< 780pt, e.g. iPhone SE 375x667): default top=20, bottom=0
    const seRes = analyzeSpacingAndGeometry(
      [atom('se-ok', 16, 20, 44, 44), atom('se-bad', 80, 8, 44, 44)],
      { width: 375, height: 667 },
      { platform: 'ios', unit: 'pt' },
    );
    expect(seRes.findings.filter((f) => f.rule === 'safe-area-violation').map((f) => f.subject.id)).toEqual([
      'se-bad',
    ]);

    // 4. Custom safeAreaInsets & minTouchTargetPx override
    const customRes = analyzeSpacingAndGeometry(
      mobileAtoms,
      { width: 393, height: 852 },
      { platform: 'ios', unit: 'pt', safeAreaInsets: { top: 10, bottom: 0 }, minTouchTargetPx: 30 },
    );
    expect(customRes.findings.filter((f) => f.rule === 'safe-area-violation')).toHaveLength(0);
    expect(customRes.findings.filter((f) => f.rule === 'touch-target-too-small')).toHaveLength(0);

    // 5. Web platform MUST NEVER emit mobile-only rules
    const webRes = analyzeSpacingAndGeometry(mobileAtoms, { width: 393, height: 852 }, { platform: 'web', unit: 'px' });
    expect(webRes.findings.some((f) => f.rule === 'safe-area-violation')).toBe(false);
    expect(webRes.findings.some((f) => f.rule === 'touch-target-too-small')).toBe(false);
  });
});

describe('Rule 11: spacing-off-grid (opt-in via gridStepPx)', () => {
  it('is disabled by default and flags off-grid sibling gaps & card paddings when gridStepPx is enabled', () => {
    const atoms: VisualAtom[] = [
      atom('card', 40, 40, 380, 120, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'root' }),
      // Uniform 13px gaps & 13px left/top card padding -> NOT multiples of 8 (nearest 16, off by -3)
      atom('g1', 53, 53, 80, 32, { regionId: 'c1', ancestorAtomIds: ['card'] }),
      atom('g2', 146, 53, 80, 32, { regionId: 'c1', ancestorAtomIds: ['card'] }),
      atom('g3', 239, 53, 80, 32, { regionId: 'c1', ancestorAtomIds: ['card'] }),
    ];

    // Disabled by default
    const offRes = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    expect(offRes.findings.filter((f) => f.rule === 'spacing-off-grid')).toHaveLength(0);

    // Enabled with gridStepPx = 8
    const onRes = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 }, { gridStepPx: 8 });
    const offGrid = onRes.findings.filter((f) => f.rule === 'spacing-off-grid');
    expect(offGrid.length).toBeGreaterThanOrEqual(2);
    expect(offGrid.every((f) => f.severity === 'warn')).toBe(true);

    // Clean 8px-grid layout (16px padding, 16px gaps) -> 0 off-grid findings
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

    // Offscreen redline renders all new finding annotations cleanly
    const img = createPixelImage(390, 844, [255, 255, 255, 255]);
    const dto = buildOverlayDto(analysis, undefined, 'pt');
    const painted = drawRedlineOnPixelImage(img, dto, { scaleFactor: 1 });
    expect(painted.width).toBe(390);

    // HTML report includes spacing metadata and escapes XSS payloads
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

    // MCP schema exposes gridStep & mobile params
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

describe('Astra review P1 & P2 regression suite', () => {
  it('P1-1: detects cross-region element-overlap and element-crowded via global bounded sweep-line', () => {
    const atoms: VisualAtom[] = [
      // Overlapping controls in different regions
      atom('cross-ov-a', 40, 80, 120, 36, { regionId: 'card-left' }),
      atom('cross-ov-b', 140, 88, 120, 36, { regionId: 'card-right' }),
      // Crowded buttons in different regions (gapX = 1px)
      atom('cross-cr-a', 40, 180, 90, 32, { subKind: 'button', regionId: 'toolbar-1' }),
      atom('cross-cr-b', 131, 180, 90, 32, { subKind: 'button', regionId: 'toolbar-2' }),
    ];

    const res = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    const overlaps = res.findings.filter((f) => f.rule === 'element-overlap');
    const crowded = res.findings.filter((f) => f.rule === 'element-crowded');

    expect(overlaps).toHaveLength(1);
    expect(overlaps[0].crossRegion).toBe(true);
    expect([overlaps[0].subject.id, overlaps[0].anchor.id].sort()).toEqual([
      'cross-ov-a',
      'cross-ov-b',
    ]);

    expect(crowded).toHaveLength(1);
    expect(crowded[0].crossRegion).toBe(true);
    expect(crowded[0].subject.id).toBe('cross-cr-b');
    expect(crowded[0].anchor.id).toBe('cross-cr-a');
  });

  it('P1-2: excludes iOS NavigationBar and Android BottomNavigationView/TabLayout descendants from safe-area-violation', () => {
    // iOS: NavigationBar at top with child back button at y=20 (inside 47pt safe area)
    // plus a real body button intruding y=20 (NOT in nav bar)
    const iosAtoms: VisualAtom[] = [
      atom('ios-nav', 0, 0, 393, 91, { kind: 'card', subKind: 'card', tag: 'NavigationBar' }),
      atom('ios-nav-back', 12, 20, 44, 44, {
        tag: 'Button',
        ancestorAtomIds: ['ios-nav'],
      }),
      atom('ios-nav-tiny', 320, 20, 28, 28, {
        tag: 'Button',
        ancestorAtomIds: ['ios-nav'],
      }),
      atom('ios-body-bad', 140, 20, 60, 44, { tag: 'Button' }),
    ];
    const iosRes = analyzeSpacingAndGeometry(
      iosAtoms,
      { width: 393, height: 852 },
      { platform: 'ios', unit: 'pt' },
    );
    const iosSafe = iosRes.findings.filter((f) => f.rule === 'safe-area-violation');
    expect(iosSafe.map((f) => f.subject.id)).toEqual(['ios-body-bad']);
    // Undersized nav button still reports touch-target-too-small while skipping safe-area-violation
    const iosTouch = iosRes.findings.filter((f) => f.rule === 'touch-target-too-small');
    expect(iosTouch.map((f) => f.subject.id)).toEqual(['ios-nav-tiny']);

    // Android: BottomNavigationView & TabLayout descendants at bottom/top edges
    const androidAtoms: VisualAtom[] = [
      atom('and-tabs', 0, 0, 360, 56, { kind: 'card', subKind: 'card', tag: 'TabLayout' }),
      atom('and-tab-btn', 16, 8, 80, 48, {
        tag: 'Button',
        ancestorAtomIds: ['and-tabs'],
      }),
      atom('and-bnav', 0, 744, 360, 56, {
        kind: 'card',
        subKind: 'card',
        tag: 'BottomNavigationView',
      }),
      atom('and-bnav-home', 20, 750, 60, 48, {
        tag: 'Button',
        ancestorAtomIds: ['and-bnav'],
      }),
      atom('and-body-bad', 180, 750, 80, 48, { tag: 'Button' }),
    ];
    const andRes = analyzeSpacingAndGeometry(
      androidAtoms,
      { width: 360, height: 800 },
      { platform: 'android', unit: 'dp' },
    );
    const andSafe = andRes.findings.filter((f) => f.rule === 'safe-area-violation');
    expect(andSafe.map((f) => f.subject.id)).toEqual(['and-body-bad']);
  });

  it('P1-3: does not false-flag card-padding-inconsistent on nested symmetric cards (outer 24px / inner 16px)', () => {
    const nestedCards: VisualAtom[] = [
      // Outer card: 24px padding all around inner card
      atom('outer-card', 100, 60, 448, 220, {
        kind: 'card',
        subKind: 'card',
        tag: 'div',
        regionId: 'root',
      }),
      // Inner card: sits 24px inside outer-card on all sides -> width 400, height 172
      atom('inner-card', 124, 84, 400, 172, {
        kind: 'card',
        subKind: 'card',
        tag: 'div',
        regionId: 'r-outer',
        ancestorAtomIds: ['outer-card'],
      }),
      // Inner control: sits 16px inside inner-card on all sides (has BOTH inner-card & outer-card in ancestorAtomIds!)
      atom('inner-field', 140, 100, 368, 140, {
        subKind: 'field',
        tag: 'input',
        regionId: 'r-inner',
        ancestorAtomIds: ['outer-card', 'inner-card'],
      }),
    ];

    const res = analyzeSpacingAndGeometry(nestedCards, { width: 1280, height: 800 });
    expect(res.findings.filter((f) => f.rule === 'card-padding-inconsistent')).toHaveLength(0);
    expect(res.findings.filter((f) => f.rule === 'card-padding-asymmetry')).toHaveLength(0);
  });

  it('P1-4: enforces unified [200..7680] x [200..4320] viewport bounds across all public analysis entrypoints', () => {
    const a = [atom('a', 40, 40, 80, 32)];
    const invalidViewports = [
      { width: 1, height: 1 },
      { width: 199, height: 800 },
      { width: 8000, height: 4000 },
      { width: 1280, height: 4321 },
      { width: Number.NaN, height: 800 },
      { width: 1280, height: Number.POSITIVE_INFINITY },
    ];

    for (const vp of invalidViewports) {
      expect(() => analyzeRailGrid(a, vp)).toThrow(RangeError);
      expect(() => analyzeSpacingAndGeometry(a, vp)).toThrow(RangeError);
      expect(() => analyzeAtomsAndOptical({ atoms: a, viewport: vp })).toThrow(RangeError);
    }
  });

  it('P2-5: checks spacing-off-grid on 2-element pairs (11px gap under gridStepPx: 8) without false sibling-gap-inconsistent', () => {
    const twoButtons: VisualAtom[] = [
      atom('pair-1', 40, 60, 80, 32),
      atom('pair-2', 131, 60, 80, 32), // gap = 11px (nearest multiple of 8 is 8 -> +3px off-grid)
    ];

    const res = analyzeSpacingAndGeometry(
      twoButtons,
      { width: 1280, height: 800 },
      { gridStepPx: 8 },
    );
    const offGrid = res.findings.filter((f) => f.rule === 'spacing-off-grid');
    expect(offGrid).toHaveLength(1);
    expect(offGrid[0].spacingMetrics?.measuredPx).toBe(11);
    expect(offGrid[0].spacingMetrics?.expectedPx).toBe(8);
    expect(res.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);
  });

  it('P2-6: preserves zero-gap segments so [0, 0, 8] and [0, 8] field chains catch sibling-gap-inconsistent', () => {
    // 4 stacked fields with vertical gaps: 0, 0, 8 -> median 0, 3rd gap +8px
    const fourFields: VisualAtom[] = [
      atom('zf-1', 40, 40, 240, 32, { subKind: 'field', tag: 'input' }),
      atom('zf-2', 40, 72, 240, 32, { subKind: 'field', tag: 'input' }), // gap 0
      atom('zf-3', 40, 104, 240, 32, { subKind: 'field', tag: 'input' }), // gap 0
      atom('zf-4', 40, 144, 240, 32, { subKind: 'field', tag: 'input' }), // gap 8 (+8 vs median 0)
    ];
    const res4 = analyzeSpacingAndGeometry(fourFields, { width: 1280, height: 800 });
    const gap4 = res4.findings.filter((f) => f.rule === 'sibling-gap-inconsistent');
    expect(gap4).toHaveLength(1);
    expect(gap4[0].subject.id).toBe('zf-4');
    expect(gap4[0].deltaPx).toBe(8);

    // 3 horizontally adjacent fields with gaps: 0, 8 -> median 4, delta +4px
    const threeFields: VisualAtom[] = [
      atom('hf-1', 40, 200, 100, 32, { subKind: 'field', tag: 'input' }),
      atom('hf-2', 140, 200, 100, 32, { subKind: 'field', tag: 'input' }), // gap 0
      atom('hf-3', 248, 200, 100, 32, { subKind: 'field', tag: 'input' }), // gap 8
    ];
    const res3 = analyzeSpacingAndGeometry(threeFields, { width: 1280, height: 800 });
    const gap3 = res3.findings.filter((f) => f.rule === 'sibling-gap-inconsistent');
    expect(gap3).toHaveLength(1);
    expect(gap3[0].subject.id).toBe('hf-3');
    expect(gap3[0].deltaPx).toBe(4);
  });

  it('P1-1 re-review repro: preserves tall height=1000 control across 70+ active fillers (both separate-X and same-bucket) to catch element-overlap', () => {
    // Case A: tall control (height=1000) + 70 horizontally non-overlapping active fillers + overlapping target
    const tall = atom('tall-ctrl', 40, 20, 100, 1000, { regionId: 'r-tall' });
    const fillersA: VisualAtom[] = Array.from({ length: 70 }, (_, i) =>
      atom(`filler-a-${i}`, 200 + i * 14, 22 + i, 10, 960, {
        regionId: `r-fill-${i}`,
      }),
    );
    const targetA = atom('target-a', 60, 820, 100, 40, { regionId: 'r-target' });

    const resA = analyzeSpacingAndGeometry([tall, ...fillersA, targetA], {
      width: 1280,
      height: 1200,
    });
    const ovA = resA.findings.filter(
      (f) =>
        f.rule === 'element-overlap' &&
        [f.subject.id, f.anchor.id].sort().join('|') === 'tall-ctrl|target-a',
    );
    expect(ovA).toHaveLength(1);
    expect(ovA[0].crossRegion).toBe(true);

    // Case B: tall control + 70 non-overlapping shorter active fillers inside the EXACT SAME X bucket [0..160)
    // Min-bottom eviction must evict shorter fillers instead of the tall bottom=1020 control!
    const tallB = atom('tall-b', 4, 20, 20, 1000, { regionId: 'r-tall-b' });
    const fillersB: VisualAtom[] = Array.from({ length: 70 }, (_, i) =>
      atom(`filler-b-${i}`, 28 + i * 1.85, 22 + i, 1.5, 450 + i, { regionId: `r-fb-${i}` }),
    );
    const targetB = atom('target-b', 10, 880, 16, 40, { regionId: 'r-target-b' });

    const resB = analyzeSpacingAndGeometry([tallB, ...fillersB, targetB], {
      width: 1280,
      height: 1200,
    });
    const ovB = resB.findings.filter(
      (f) =>
        f.rule === 'element-overlap' &&
        [f.subject.id, f.anchor.id].sort().join('|') === 'tall-b|target-b',
    );
    expect(ovB).toHaveLength(1);
  });

  it('P1-2 re-review repro: real Android BottomNavigationView/Toolbar XML & iOS NavigationBar/TabBar WDA JSON do not false-flag safe-area-violation', () => {
    // 1. Real Android UIAutomator XML (density=3, 1080x2400px -> 360x800dp; top safe=24dp, bottom safe=16dp -> safe bottom=784dp)
    const androidXml = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node package="com.demo.app" class="android.widget.FrameLayout" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node package="com.demo.app" class="androidx.appcompat.widget.Toolbar" resource-id="com.demo.app:id/top_toolbar" bounds="[0,0][1080,168]" visible-to-user="true">
      <node package="com.demo.app" class="android.widget.ImageButton" resource-id="com.demo.app:id/nav_back" content-desc="返回" bounds="[24,18][168,162]" clickable="true" visible-to-user="true" />
    </node>
    <node package="com.demo.app" class="android.widget.LinearLayout" bounds="[0,168][1080,2400]" visible-to-user="true">
      <node package="com.demo.app" class="android.widget.Button" resource-id="com.demo.app:id/body_intruder" text="正文越界按钮" bounds="[60,2250][480,2394]" clickable="true" visible-to-user="true" />
    </node>
    <node package="com.demo.app" class="com.google.android.material.bottomnavigation.BottomNavigationView" resource-id="com.demo.app:id/bottom_nav" bounds="[0,2232][1080,2400]" visible-to-user="true">
      <node package="com.demo.app" class="android.widget.Button" resource-id="com.demo.app:id/tab_home" text="首页" bounds="[60,2244][300,2388]" clickable="true" visible-to-user="true" />
      <node package="com.demo.app" class="android.widget.Button" resource-id="com.demo.app:id/tab_me" text="我的" bounds="[720,2244][960,2388]" clickable="true" visible-to-user="true" />
    </node>
  </node>
</hierarchy>`;

    const parsedAndroid = parseAndroidUiAutomatorXml(androidXml, {
      density: 3,
      screenWidthPx: 1080,
      screenHeightPx: 2400,
    });
    const navHome = parsedAndroid.atoms.find((a) => a.selector.includes('tab_home'))!;
    const navBack = parsedAndroid.atoms.find((a) => a.selector.includes('nav_back'))!;
    const bodyIntruder = parsedAndroid.atoms.find((a) => a.selector.includes('body_intruder'))!;
    expect(navHome.inNavContainer).toBe(true);
    expect(navBack.inNavContainer).toBe(true);
    expect(bodyIntruder.inNavContainer).toBeUndefined();

    const androidSpacing = analyzeSpacingAndGeometry(
      parsedAndroid.atoms,
      parsedAndroid.viewport,
      { platform: 'android', unit: 'dp' },
    );
    const androidSafe = androidSpacing.findings.filter((f) => f.rule === 'safe-area-violation');
    expect(androidSafe.map((f) => f.subject.selector)).toEqual(['Button#body_intruder']);

    // 2. Real iOS WDA JSON (393x852pt; top safe=47pt, bottom safe=34pt -> safe bottom=818pt)
    const iosWdaJson = {
      value: {
        type: 'XCUIElementTypeApplication',
        name: 'ShopApp',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        isVisible: true,
        children: [
          {
            type: 'XCUIElementTypeNavigationBar',
            name: 'TopNav',
            rect: { x: 0, y: 0, width: 393, height: 91 },
            isVisible: true,
            children: [
              {
                type: 'XCUIElementTypeButton',
                name: 'navBackBtn',
                label: '返回',
                rect: { x: 12, y: 20, width: 44, height: 44 },
                isVisible: true,
                isEnabled: true,
              },
            ],
          },
          {
            type: 'XCUIElementTypeOther',
            rect: { x: 0, y: 0, width: 393, height: 852 },
            isVisible: true,
            children: [
              {
                type: 'XCUIElementTypeButton',
                name: 'bodyTopIntruder',
                label: '正文侵入顶部',
                rect: { x: 120, y: 24, width: 140, height: 44 },
                isVisible: true,
                isEnabled: true,
              },
            ],
          },
          {
            type: 'XCUIElementTypeTabBar',
            name: 'MainTabBar',
            rect: { x: 0, y: 769, width: 393, height: 83 },
            isVisible: true,
            children: [
              {
                type: 'XCUIElementTypeButton',
                name: 'tabHomeBtn',
                label: '首页',
                rect: { x: 24, y: 794, width: 60, height: 48 },
                isVisible: true,
                isEnabled: true,
              },
            ],
          },
        ],
      },
    };

    const parsedIos = parseIosAccessibilityTree(iosWdaJson);
    const iosNavBtn = parsedIos.atoms.find((a) => a.selector.includes('navBackBtn'))!;
    const iosTabBtn = parsedIos.atoms.find((a) => a.selector.includes('tabHomeBtn'))!;
    const iosBodyBtn = parsedIos.atoms.find((a) => a.selector.includes('bodyTopIntruder'))!;
    expect(iosNavBtn.inNavContainer).toBe(true);
    expect(iosTabBtn.inNavContainer).toBe(true);
    expect(iosBodyBtn.inNavContainer).toBeUndefined();

    const iosSpacing = analyzeSpacingAndGeometry(parsedIos.atoms, parsedIos.viewport, {
      platform: 'ios',
      unit: 'pt',
    });
    const iosSafe = iosSpacing.findings.filter((f) => f.rule === 'safe-area-violation');
    expect(iosSafe.map((f) => f.subject.selector)).toEqual(['Button#bodyTopIntruder']);
  });

  it('exempts borderless transparent nav text buttons from element-crowded and isolates aside mini-cards from main card padding', () => {
    const atoms: VisualAtom[] = [
      // Transparent borderless navbar buttons touching at 0px -> exempt
      atom('nav-a', 100, 12, 92, 36, {
        subKind: 'button',
        inNavContainer: true,
        hasDistinctSurface: false,
        regionId: 'nav',
      }),
      atom('nav-b', 192, 12, 96, 36, {
        subKind: 'button',
        inNavContainer: true,
        hasDistinctSurface: false,
        regionId: 'nav',
      }),
      // Chrome-bearing buttons touching at 0px -> still flagged
      atom('cta-a', 600, 12, 92, 36, {
        subKind: 'button',
        hasDistinctSurface: true,
        regionId: 'actions',
      }),
      atom('cta-b', 692, 12, 92, 36, {
        subKind: 'button',
        hasDistinctSurface: true,
        regionId: 'actions',
      }),
      // Aside mini-card (12px padding) vs main cards (24px padding) -> separate tiers, zero FP
      atom('aside-card', 16, 120, 208, 120, {
        kind: 'card',
        subKind: 'card',
        inAsideContainer: true,
        regionId: 'aside',
      }),
      atom('aside-inner', 28, 132, 184, 96, {
        subKind: 'button',
        ancestorAtomIds: ['aside-card'],
        regionId: 'aside-card',
      }),
      atom('main-card-1', 280, 120, 280, 140, {
        kind: 'card',
        subKind: 'card',
        regionId: 'main',
      }),
      atom('main-inner-1', 304, 144, 232, 92, {
        subKind: 'button',
        ancestorAtomIds: ['main-card-1'],
        regionId: 'main-card-1',
      }),
      atom('main-card-2', 584, 120, 280, 140, {
        kind: 'card',
        subKind: 'card',
        regionId: 'main',
      }),
      atom('main-inner-2', 608, 144, 232, 92, {
        subKind: 'button',
        ancestorAtomIds: ['main-card-2'],
        regionId: 'main-card-2',
      }),
    ];

    const res = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    const crowdedIds = res.findings
      .filter((f) => f.rule === 'element-crowded')
      .map((f) => f.subject.id);
    expect(crowdedIds).toEqual(['cta-b']);
    expect(res.findings.filter((f) => f.rule === 'card-padding-inconsistent')).toHaveLength(0);
  });

  it('W2.2/W2.6/W3.3/W3.4/W3.5: suppresses cross-td gap, flat divider sections, sticky-col overlap, tablist heading & form column center FP while preserving TP1 & TP7', () => {
    // 1. W3.3: Buttons across distinct <td> cells in same <tr> must split sibling-gap runs;
    //    uneven gaps within the SAME <td> still fire.
    const crossTdAtoms: VisualAtom[] = [
      atom('c1-b1', 40, 100, 60, 28, { regionId: 'tr-1', inTableBodyCell: true, tableCellId: 'td-1' }),
      atom('c2-b1', 150, 100, 60, 28, { regionId: 'tr-1', inTableBodyCell: true, tableCellId: 'td-2' }),
      atom('c3-b1', 280, 100, 60, 28, { regionId: 'tr-1', inTableBodyCell: true, tableCellId: 'td-3' }),
      // Same cell (td-4) with uneven gaps: 8px vs 16px
      atom('c4-b1', 440, 100, 50, 28, { regionId: 'tr-1', inTableBodyCell: true, tableCellId: 'td-4' }),
      atom('c4-b2', 498, 100, 50, 28, { regionId: 'tr-1', inTableBodyCell: true, tableCellId: 'td-4' }),
      atom('c4-b3', 564, 100, 50, 28, { regionId: 'tr-1', inTableBodyCell: true, tableCellId: 'td-4' }),
    ];
    const tdGapRes = analyzeSpacingAndGeometry(crossTdAtoms, { width: 1280, height: 800 });
    const tdGapFindings = tdGapRes.findings.filter((f) => f.rule === 'sibling-gap-inconsistent');
    expect(tdGapFindings).toHaveLength(1);
    expect(tdGapFindings[0].subject.id).toBe('c4-b3');

    // 2. W2.6: Two flat surface-less sections inside one outer white card (0px divider) -> 0 block-gap-collapsed;
    //    TP7: flat filter section touching rounded summary card (`hasDistinctSurface: true, borderRadiusPx: 8`) -> MUST hit!
    const sectionAtoms: VisualAtom[] = [
      atom('outer-card', 40, 40, 900, 420, {
        kind: 'card',
        subKind: 'card',
        hasDistinctSurface: true,
        borderRadiusPx: 8,
        regionId: 'main',
      }),
      atom('flat-top', 41, 41, 898, 120, {
        kind: 'card',
        subKind: 'card',
        hasDistinctSurface: false,
        borderRadiusPx: 0,
        ancestorAtomIds: ['outer-card'],
        regionId: 'outer-card',
      }),
      atom('flat-bot', 41, 161, 898, 120, {
        kind: 'card',
        subKind: 'card',
        hasDistinctSurface: false,
        borderRadiusPx: 0,
        ancestorAtomIds: ['outer-card'],
        regionId: 'outer-card',
      }),
      // TP7: rounded summary strip card stuck at 0px below flat-bot
      atom('summary-strip-tp7', 41, 281, 898, 80, {
        kind: 'card',
        subKind: 'card',
        hasDistinctSurface: true,
        borderRadiusPx: 8,
        ancestorAtomIds: ['outer-card'],
        regionId: 'outer-card',
      }),
    ];
    const secRes = analyzeSpacingAndGeometry(sectionAtoms, { width: 1280, height: 800 });
    const collapsed = secRes.findings.filter((f) => f.rule === 'block-gap-collapsed');
    expect(collapsed).toHaveLength(1);
    expect(collapsed[0].subject.id).toBe('summary-strip-tp7');
    expect(collapsed[0].anchor.id).toBe('flat-bot');

    // TP7b: 3-section vertical report cards with 24px vs 12px gaps -> sibling-gap-inconsistent MUST hit
    const threeCards: VisualAtom[] = [
      atom('rep-1', 40, 40, 800, 100, { kind: 'card', subKind: 'card', borderRadiusPx: 6, hasDistinctSurface: true }),
      atom('rep-2', 40, 164, 800, 100, { kind: 'card', subKind: 'card', borderRadiusPx: 6, hasDistinctSurface: true }), // gap 24
      atom('rep-3', 40, 276, 800, 100, { kind: 'card', subKind: 'card', borderRadiusPx: 6, hasDistinctSurface: true }), // gap 12
    ];
    expect(
      analyzeSpacingAndGeometry(threeCards, { width: 1280, height: 800 }).findings.filter(
        (f) => f.rule === 'sibling-gap-inconsistent',
      ),
    ).toHaveLength(1);

    // 3. W2.2: Sticky column cell vs non-sticky cell overlap in same row -> 0 element-overlap;
    //    TP1: Topbar two buttons colliding (12.5x24px) -> MUST hit element-overlap!
    const overlapAtoms: VisualAtom[] = [
      atom('scrolled-pill', 980, 240, 64, 24, {
        subKind: 'pill',
        regionId: 'tr-1',
        inTableBodyCell: true,
        inStickyTableCell: false,
      }),
      atom('sticky-action', 1020, 240, 72, 24, {
        subKind: 'button',
        regionId: 'tr-1',
        inTableBodyCell: true,
        inStickyTableCell: true,
      }),
      // TP1: Topbar buttons overlapping 12.5x24px
      atom('topbar-mock-tp1', 1100, 16, 92, 24, { subKind: 'button', regionId: 'topbar', inNavContainer: true }),
      atom('topbar-acct-tp1', 1179.5, 16, 80, 24, { subKind: 'button', regionId: 'topbar', inNavContainer: true }),
    ];
    const ovRes = analyzeSpacingAndGeometry(overlapAtoms, { width: 1280, height: 800 });
    const ovFindings = ovRes.findings.filter((f) => f.rule === 'element-overlap');
    expect(ovFindings).toHaveLength(1);
    expect([ovFindings[0].subject.id, ovFindings[0].anchor.id].sort()).toEqual([
      'topbar-acct-tp1',
      'topbar-mock-tp1',
    ]);

    // 4. W3.4: Heading with visualBelowGapPx=16 (Tab bar) -> 0 heading-proximity-violation;
    //    genuine section h2 closer to upper card (12px) than lower card (28px) -> MUST hit!
    const headingTestAtoms: VisualAtom[] = [
      atom('top-card', 40, 40, 600, 80, { kind: 'card', subKind: 'card', regionId: 'main' }),
      atom('h2-with-tabs', 40, 144, 240, 28, {
        kind: 'heading',
        subKind: 'heading',
        tag: 'h2',
        regionId: 'main',
        visualBelowGapPx: 16, // Tab bar sits 16px below, nearest atom is 98px below
      }),
      atom('tab-section-below', 40, 270, 600, 120, { kind: 'card', subKind: 'card', regionId: 'main' }),
      // Genuine inversion below tab-section-below (gap above=10, gap below=28, no intermediate visual block)
      atom('h2-inverted', 40, 400, 240, 28, {
        kind: 'heading',
        subKind: 'heading',
        tag: 'h2',
        regionId: 'main',
      }),
      atom('lower-card', 40, 456, 600, 100, { kind: 'card', subKind: 'card', regionId: 'main' }),
    ];
    const hRes = analyzeSpacingAndGeometry(headingTestAtoms, { width: 1280, height: 800 });
    const hFindings = hRes.findings.filter((f) => f.rule === 'heading-proximity-violation');
    expect(hFindings).toHaveLength(1);
    expect(hFindings[0].subject.id).toBe('h2-inverted');

    // 5. W3.5: Label-less 2nd Select in left-aligned form column -> 0 container-center-drift;
    //    genuinely centered lone CTA button drifted +8px -> MUST hit!
    const centerTestAtoms: VisualAtom[] = [
      atom('form-card', 100, 40, 700, 220, { kind: 'card', subKind: 'card', regionId: 'main' }),
      atom('form-lbl-1', 140, 70, 180, 32, {
        subKind: 'label',
        tag: 'label',
        ancestorAtomIds: ['form-card'],
        regionId: 'form-card',
      }),
      atom('form-sel-1', 339, 70, 200, 32, {
        subKind: 'field',
        ancestorAtomIds: ['form-card'],
        regionId: 'form-card',
      }),
      // Label-less 2nd Select at exact same left=339 (leftMargin=239, rightMargin=261, midX drift=-11) -> MUST exempt
      atom('form-sel-2', 339, 120, 200, 32, {
        subKind: 'field',
        ancestorAtomIds: ['form-card'],
        regionId: 'form-card',
      }),
      // Separate CTA card with genuinely centered lone button drifted +8px -> MUST hit
      atom('cta-card', 100, 300, 500, 120, { kind: 'card', subKind: 'card', regionId: 'main' }),
      atom('cta-drifted', 298, 344, 120, 32, {
        subKind: 'button',
        ancestorAtomIds: ['cta-card'],
        regionId: 'cta-card',
      }),
    ];
    const cRes = analyzeSpacingAndGeometry(centerTestAtoms, { width: 1280, height: 800 });
    const cFindings = cRes.findings.filter((f) => f.rule === 'container-center-drift');
    expect(cFindings).toHaveLength(1);
    expect(cFindings[0].subject.id).toBe('cta-drifted');
  });

  it('M10 & M11 regressions: two label-less left-shifted peers still fire container-center-drift, and standalone single-sided rounded cards still fire block-gap-collapsed', () => {
    // M10: Two label-less controls inside a plain <div> card sharing left edge:
    // card width=600 (left=100, right=700, midX=400).
    // ctrl-a: width=260 at left=256 -> midX=386 (drift -14px, in 3..20)
    // ctrl-b: width=228 at left=256 -> midX=370 (drift -30px, >20px!)
    // Without a left-side label/heading peer, >=3 column items, or form/list parent, ctrl-a MUST NOT be exempted!
    const m10Atoms: VisualAtom[] = [
      atom('plain-card', 100, 40, 600, 200, { kind: 'card', subKind: 'card', tag: 'div', regionId: 'main' }),
      atom('ctrl-a', 256, 70, 260, 32, {
        subKind: 'button',
        ancestorAtomIds: ['plain-card'],
        regionId: 'plain-card',
      }),
      atom('ctrl-b', 256, 124, 228, 32, {
        subKind: 'button',
        ancestorAtomIds: ['plain-card'],
        regionId: 'plain-card',
      }),
    ];
    const m10Res = analyzeSpacingAndGeometry(m10Atoms, { width: 1280, height: 800 });
    const m10Drifts = m10Res.findings.filter((f) => f.rule === 'container-center-drift');
    expect(m10Drifts).toHaveLength(1);
    expect(m10Drifts[0].subject.id).toBe('ctrl-a');

    // M10b: Three identical-width vertically stacked left-aligned buttons -> explicit 3-item column signal MUST exempt!
    const m10ThreeButtons: VisualAtom[] = [
      atom('btn-col-card', 40, 40, 420, 220, { kind: 'card', subKind: 'card', hasDistinctSurface: true }),
      atom('btn-col-1', 150, 70, 120, 32, { kind: 'control', subKind: 'button', hasDistinctSurface: true }),
      atom('btn-col-2', 150, 114, 120, 32, { kind: 'control', subKind: 'button', hasDistinctSurface: true }),
      atom('btn-col-3', 150, 158, 120, 32, { kind: 'control', subKind: 'button', hasDistinctSurface: true }),
    ];
    const m10bRes = analyzeSpacingAndGeometry(m10ThreeButtons, { width: 1280, height: 800 });
    expect(m10bRes.findings.filter((f) => f.rule === 'container-center-drift')).toHaveLength(0);

    // M11a: Standalone card with top-only border-radius (8,0) stuck at 0px above an independent full-rounded card (8,8) -> MUST fire!
    const m11Standalone: VisualAtom[] = [
      atom('top-round-only', 40, 40, 400, 80, {
        kind: 'card',
        subKind: 'card',
        hasDistinctSurface: true,
        borderRadiusPx: 8,
        topBorderRadiusPx: 8,
        bottomBorderRadiusPx: 0,
        directParentId: 'par-1',
      }),
      atom('independent-below', 40, 120, 400, 80, {
        kind: 'card',
        subKind: 'card',
        hasDistinctSurface: true,
        borderRadiusPx: 8,
        topBorderRadiusPx: 8,
        bottomBorderRadiusPx: 8,
        directParentId: 'par-1',
      }),
    ];
    const m11aRes = analyzeSpacingAndGeometry(m11Standalone, { width: 1280, height: 800 });
    expect(m11aRes.findings.filter((f) => f.rule === 'block-gap-collapsed')).toHaveLength(1);

    // M11b: Complementary rounded cards in DIFFERENT direct parents stuck at 0px -> MUST fire!
    const m11DiffParent: VisualAtom[] = [
      atom('diff-par-top', 40, 40, 400, 80, {
        kind: 'card',
        subKind: 'card',
        hasDistinctSurface: true,
        borderRadiusPx: 8,
        topBorderRadiusPx: 8,
        bottomBorderRadiusPx: 0,
        directParentId: 'par-a',
      }),
      atom('diff-par-bot', 40, 120, 400, 80, {
        kind: 'card',
        subKind: 'card',
        hasDistinctSurface: true,
        borderRadiusPx: 8,
        topBorderRadiusPx: 0,
        bottomBorderRadiusPx: 8,
        directParentId: 'par-b',
      }),
    ];
    const m11bRes = analyzeSpacingAndGeometry(m11DiffParent, { width: 1280, height: 800 });
    expect(m11bRes.findings.filter((f) => f.rule === 'block-gap-collapsed')).toHaveLength(1);

    // M11c: Complementary rounded accordion cards in SAME direct parent with matching width at 0px -> MUST exempt!
    const m11ValidAccordion: VisualAtom[] = [
      atom('acc-top', 40, 40, 400, 80, {
        kind: 'card',
        subKind: 'card',
        hasDistinctSurface: true,
        borderRadiusPx: 8,
        topBorderRadiusPx: 8,
        bottomBorderRadiusPx: 0,
        directParentId: 'par-acc',
      }),
      atom('acc-bot', 40, 120, 400, 80, {
        kind: 'card',
        subKind: 'card',
        hasDistinctSurface: true,
        borderRadiusPx: 8,
        topBorderRadiusPx: 0,
        bottomBorderRadiusPx: 8,
        directParentId: 'par-acc',
      }),
    ];
    const m11cRes = analyzeSpacingAndGeometry(m11ValidAccordion, { width: 1280, height: 800 });
    expect(m11cRes.findings.filter((f) => f.rule === 'block-gap-collapsed')).toHaveLength(0);
  });

  it('exempts frameless desktop top <header> chrome adjacent to <main> inset workspace canvas while still catching stuck content cards inside <main>', () => {
    const atoms: VisualAtom[] = [
      // Top-level frameless titlebar buttons inside <header> (y = 2..28, gapY = 2.5px above workspace canvas)
      atom('hdr-cmd', 460, 2, 320, 26, {
        kind: 'control',
        subKind: 'button',
        regionId: 'reg-header',
        inPageHeader: true,
      }),
      atom('hdr-bell', 1150, 2, 26, 26, {
        kind: 'control',
        subKind: 'button',
        regionId: 'reg-header',
        inPageHeader: true,
      }),
      // Main inset workspace canvas shell below the titlebar (y = 30.5..794, height = 763.5px)
      atom('workspace-canvas', 228, 30.5, 1046, 763.5, {
        kind: 'card',
        subKind: 'card',
        tag: 'div',
        regionId: 'reg-main',
        hasDistinctSurface: true,
        borderRadiusPx: 8,
        isMainWorkspaceCanvas: true,
      }),
      // Genuine stuck content cards INSIDE the workspace canvas (gapY = 1px -> MUST still flag!)
      atom('inner-card-1', 250, 60, 960, 120, {
        kind: 'card',
        subKind: 'card',
        tag: 'section',
        regionId: 'reg-main',
        ancestorAtomIds: ['workspace-canvas'],
        hasDistinctSurface: true,
        borderRadiusPx: 8,
      }),
      atom('inner-card-2', 250, 181, 960, 140, {
        kind: 'card',
        subKind: 'card',
        tag: 'section',
        regionId: 'reg-main',
        ancestorAtomIds: ['workspace-canvas'],
        hasDistinctSurface: true,
        borderRadiusPx: 8,
      }),
    ];

    const res = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    const collapsed = res.findings.filter((f) => f.rule === 'block-gap-collapsed');
    // Zero false positives between top titlebar controls and main workspace canvas
    expect(collapsed.some((f) => f.anchor.id === 'hdr-cmd' || f.anchor.id === 'hdr-bell')).toBe(false);
    // Real stuck content cards inside <main> MUST still fire block-gap-collapsed!
    expect(
      collapsed.some((f) => f.anchor.id === 'inner-card-1' && f.subject.id === 'inner-card-2'),
    ).toBe(true);
  });

  it('still flags block-gap-collapsed when a top header button sticks at 0px to an ordinary large card without <main> or isMainWorkspaceCanvas semantics', () => {
    const atoms: VisualAtom[] = [
      atom('hdr-btn', 120, 0, 180, 30, {
        kind: 'control',
        subKind: 'button',
        tag: 'button',
        regionId: 'reg-header',
        inPageHeader: true,
      }),
      atom('ordinary-large-card', 100, 30, 700, 470, {
        kind: 'card',
        subKind: 'card',
        tag: 'div',
        regionId: 'reg-content',
        hasDistinctSurface: true,
        borderRadiusPx: 8,
      }),
    ];

    const res = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    const collapsed = res.findings.filter((f) => f.rule === 'block-gap-collapsed');
    expect(
      collapsed.some(
        (f) => f.anchor.id === 'hdr-btn' && f.subject.id === 'ordinary-large-card',
      ),
    ).toBe(true);
  });
});

describe('layout peer boundaries', () => {
  const viewport = { width: 1280, height: 800 };
  it('splits header/list groups and wrap lines but keeps actual stack outliers', () => {
    const stack = [20, 76, 116, 156].map((y, i) => atom(String(i), 100, y, 100, 32,
      { controlGroupId: 'list' }));
    const gaps = (items: VisualAtom[]) => analyzeSpacingAndGeometry(items, viewport).findings
      .filter(f => f.rule === 'sibling-gap-inconsistent');
    expect(gaps(stack)).toHaveLength(1);
    expect(gaps([{ ...stack[0], controlGroupId: 'header' }, ...stack.slice(1)])).toHaveLength(0);
    expect(gaps(stack.map(a => ({ ...a, wrapAxis: 'vertical' })))).toHaveLength(0);
  });

  it('keeps grid checks inside a wrapped container and respects visible dividers', () => {
    const pair = [20, 63].map(y => atom('btn' + y, 100, y, 100, 32,
      { controlGroupId: 'wrap', wrapAxis: 'vertical' }));
    const grid = (items: VisualAtom[], separators: VisualAtom['rect'][] = []) =>
      analyzeSpacingAndGeometry(items, viewport, { gridStepPx: 8, separators }).findings
        .filter(f => f.rule === 'spacing-off-grid');
    expect(grid(pair)).toHaveLength(1);
    expect(grid(pair, [atom('line', 100, 58, 100, 1).rect])).toHaveLength(0);
    expect(grid([pair[0], { ...pair[1], controlGroupId: 'other' }])).toHaveLength(0);
  });

  it('separates passive cards and reports a uniform four-side padding change once', () => {
    const cards = [16, 16, 28].map((pad, i) => {
      const x = i * 320 + 20;
      return atom('card' + i, x, 40, 300, 160, {
        kind: 'card', subKind: 'card', contentBounds: atom('content', x + pad, 40 + pad,
          300 - 2 * pad, 160 - 2 * pad).rect,
      });
    });
    const controls = cards.map(c => atom('action' + c.id, c.rect.left + 40, 90, 80, 32,
      { ancestorAtomIds: [c.id] }));
    const check = (count: number) => analyzeSpacingAndGeometry([...cards, ...controls.slice(0, count)], viewport)
      .findings.filter(f => f.rule === 'card-padding-inconsistent');
    expect(check(2)).toHaveLength(0);
    expect(check(3)).toHaveLength(1);
    expect(check(3)[0].deltaPx).toBe(12);
  });

  it('keeps both padding subjects when horizontal and vertical outliers anchor each other', () => {
    const scan = (firstInset: number): PageScanResult => {
      const cards = [[firstInset, 16], [16, 28], [16, 16]].map(([h, v], i) => {
        const x = 20 + 320 * i;
        return atom('ABC'[i], x, 40, 300, 160, {
          kind: 'card', subKind: 'card', contentBounds: atom('body', x + h, 40 + v, 300 - 2 * h, 160 - 2 * v).rect,
        });
      });
      const atoms = [...cards, ...[20, 140, 260].map(x => atom('action' + x, x, 340, 100, 32))];
      return {
        url: 'https://example.test', title: '', scannedAt: '', viewport: { ...viewport, id: 'desktop', label: 'Desktop' },
        analysis: analyzeAtomsAndOptical({ atoms, viewport }),
      };
    };
    const before = scan(16);
    const after = scan(28);
    expect(after.analysis.findings.filter(f => f.rule === 'card-padding-inconsistent')
      .map(f => [f.subject.id, f.anchor.id, f.deltaPx])).toEqual([['A', 'B', 12], ['B', 'A', 12]]);
    expect(diffScanFindings([before], [after], { sameConfiguration: true })
      .find(c => c.before?.rule === 'card-padding-inconsistent' && c.before.subject.id === 'B')?.status)
      .toBe('persisting');
  });

  it('preserves input/button height errors and discounts only repeated peers', () => {
    const field = atom('field', 30, 30, 160, 32, { subKind: 'field', controlTag: 'input' });
    const button = atom('action', 198, 34, 80, 24, { controlGroupId: 'actions' });
    const height = (left: VisualAtom) => analyzeRailGrid([left, button], viewport).findings
      .filter(f => f.rule === 'row-height-inconsistent');
    expect(height({ ...field, subKind: 'segmented' })).toHaveLength(0);
    expect(height(field)).toHaveLength(1);
    const f = { ...height(field)[0], subject: button, severity: 'error' as const };
    const metrics = { totalAtoms: 10, railCoverageRatio: 1, offRailRatio: 0 };
    expect(computeGridScore(metrics, [f, f, f])).toBe(89.5);
    expect(computeGridScore(metrics, [f, { ...f, subject: { ...button, controlGroupId: 'other' } }])).toBe(88);
    const peer = { ...f, subject: { ...button, id: 'peer' } };
    expect(computeGridScore(metrics, [f, peer])).toBe(91);
    expect(computeGridScore(metrics, [f, { ...peer, severity: 'warn' }])).toBe(91.5);
    expect(computeGridScore(metrics, [f, { ...peer, subject: { ...peer.subject, fixedOverlayGroupId: 'modal' } }])).toBe(88);
  });
});
