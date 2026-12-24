import { spawnSync } from 'node:child_process';
import { linkSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical, buildHtmlReport, buildOverlayDto, GUIDELINE_CATALOG, handleMcpJsonRpc,
  measureBodyMargins, planFindingCrops, parseLayoutSpec, parseAndroidUiAutomatorXml, createPixelImage, encodePng,
  type AnalyzerOptions, type CoreAtomAnalysisInput, type GuidelineItem, type LayoutSpec, type LayoutSpecRule,
  type PageMarginSpec, type PageScanResult, type SpecViolation, type VisualAtom,
} from '../src/index.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { buildCliSummaryJson, buildCompactMcpView } from '../src/interfaces/coverage-output.js';

const viewport = { width: 390, height: 844 };
function cards(left = 8, right = left): VisualAtom[] {
  return Array.from({ length: 6 }, (_, i) => ({
    id: 'a' + i, kind: 'card', tag: 'CardView', label: 'Item ' + i, selector: '#item' + i,
    testId: 'orders.' + i, regionId: 'region-' + i, ancestorAtomIds: [],
    rect: makeBoxRect(left, 60 + 110 * i, viewport.width - right, 150 + 110 * i),
  }));
}
function scan(options?: AnalyzerOptions, input: Partial<CoreAtomAnalysisInput> = {}) {
  return analyzeAtomsAndOptical({ atoms: cards(), platform: 'android', viewport, analyzerOptions: options, ...input });
}
function view(analysis: PageScanResult['analysis']): PageScanResult {
  return { analysis, platform: 'android', url: 'android://test', title: 'Test', scannedAt: '',
    viewport: { ...viewport, label: 'test', id: 'mobile' } };
}
function spec(margin: Omit<PageMarginSpec, 'unit'>, rule: Partial<LayoutSpecRule> = {}): LayoutSpec {
  return { version: 2, rules: [{ id: 'orders', platform: 'android', scope: 'main', reference: 'viewport',
    pageMargin: { unit: 'dp', ...margin }, ...rule }] };
}

describe('independent compact body measurements', () => {
  it('keeps existing output absent when disabled, including CLI, MCP and HTML', () => {
    for (const options of [undefined, { guidelines: 'off' } as const]) {
      const result = view(scan(options));
      for (const value of [result.analysis, buildCliSummaryJson([result]).views[0],
        buildCompactMcpView(result, 'en', { fallbackPlatform: 'android' })]) {
        for (const field of ['guidelines', 'specViolations', 'specSkips']) expect(value).not.toHaveProperty(field);
      }
      expect(buildHtmlReport([result])).not.toMatch(/平台参考|项目规格/);
    }
  });

  it('preserves every T0 finding, order, score, crop assignment and overlay even with a real defect', () => {
    const atoms = cards();
    atoms[1] = { ...atoms[1], rect: makeBoxRect(8, 120, 382, 210) };
    const off = scan({ guidelines: 'off' }, { atoms });
    const hints = atoms.map(a => ({ ...a, role: 'region', horizontalScroll: true }));
    const annotated = scan(undefined, { atoms: hints, stats: { samplingTruncated: true } });
    expect(annotated.findings).toStrictEqual(off.findings);
    expect(annotated.perf).not.toHaveProperty('samplingTruncated');
    expect(off.findings.length).toBeGreaterThan(0);
    const crops = planFindingCrops(off.findings, viewport);
    expect(crops.length).toBeGreaterThan(0);
    for (const layoutSpec of [undefined, spec({ exact: 20 })]) {
      const on = scan({ guidelines: 'material3', layoutSpec }, { atoms });
      expect(on.findings).toStrictEqual(off.findings);
      expect(on.metrics).toStrictEqual(off.metrics);
      expect(planFindingCrops(on.findings, viewport)).toStrictEqual(crops);
      expect(buildOverlayDto(on)).toStrictEqual(buildOverlayDto(off));
    }
  });

  it('emits one unscored review per main body and preserves signed logical margins', () => {
    const result = scan({ guidelines: 'auto' });
    expect(result.guidelines).toMatchObject({
      version: 1, profile: 'material3', state: 'measured',
      coverage: { eligible: 1, evaluated: 1, skipped: 0, truncated: 0 },
      items: [{ id: 'compact-body-margin', measured: { start: 8, end: 8 }, referenceValue: 16,
        basis: 'platform-recommendation', level: 'info', action: 'review', unit: 'dp',
        autoFix: false, affectsScore: false, affectsGate: false }],
    });
    for (const margin of [16, 24]) {
      expect(scan({ guidelines: 'auto' }, { atoms: cards(margin) }).guidelines).toMatchObject({ state: 'measured', items: [] });
    }
    const rtl = scan({ guidelines: 'material3', direction: 'rtl' }, { atoms: cards(8, 14) });
    expect(rtl.guidelines?.items[0].measured).toEqual({ start: 14, end: 8 });
    expect(measureBodyMargins({ left: -3, right: 385 }, { left: 0, right: 390 }, 'rtl')).toEqual({ start: 5, end: -3 });
  });

  it('distinguishes inapplicability, low coverage, exclusions and conflicting evidence', () => {
    const cases: [Partial<CoreAtomAnalysisInput>, string][] = [
      [{ viewport: { ...viewport, width: 640 } }, 'non-compact-width'],
      [{ platform: 'web' }, 'no-applicable-rules'],
      [{ platform: 'ios' }, 'missing-layout-margins-guide'],
      [{ platform: 'macos' }, 'no-applicable-rules'],
      [{ atoms: cards().slice(0, 2) }, 'low-coverage'],
      [{ atoms: [], stats: { domNodesVisited: 60 } }, 'unscorable'],
      [{ stats: { budgetReached: true } }, 'candidates-truncated'],
      [{ layer: { id: 'modal', kind: 'dialog', index: 1, label: 'Modal' } }, 'non-base-layer'],
      [{ pageMeta: { hasDockedSidebar: true } }, 'docked-sidebar'],
      [{ atoms: cards(0) }, 'full-bleed'],
      [{ atoms: cards().map(a => ({ ...a, tag: 'ImageView' })) }, 'full-bleed'],
      [{ atoms: cards().map(a => ({ ...a, fullBleed: true })) }, 'full-bleed'],
      [{ atoms: cards().map(a => ({ ...a, regionId: 'single' })) }, 'insufficient-evidence'],
      [{ atoms: cards().map((a, i) => i ? { ...a, ancestorAtomIds: ['a0'] } : a) }, 'insufficient-evidence'],
      [{ atoms: cards().map((a, i) => i ? a : cards(12)[0]) }, 'conflicting-edges'],
      [{ atoms: cards(8, 220) }, 'ambiguous-columns'],
    ];
    for (const flag of ['inNavContainer', 'inPageHeader', 'inTableCell', 'carousel', 'horizontalScroll', 'isFloatingTool']) {
      cases.push([{ atoms: cards().map(a => ({ ...a, [flag]: true })) }, 'insufficient-evidence']);
    }
    for (const [input, skipReason] of cases) {
      expect(scan({ guidelines: 'auto' }, input).guidelines, skipReason).toMatchObject({ state: 'skipped', skipReason, items: [] });
    }
    expect(scan({ guidelines: 'material3' }, { platform: 'web' }).guidelines?.skipReason).toBe('profile-mismatch');
    expect(() => scan({ guidelines: 'invalid' } as unknown as AnalyzerOptions)).toThrow(/guidelines/);
  });
});

describe('layoutSpec v1', () => {
  it('checks minimums with inclusive tolerance and suppresses the platform recommendation for a covered body', () => {
    const layoutSpec = spec({ startMin: 16, endMin: 16, tolerance: 0.5 });
    for (const value of [15.5, 24]) {
      const result = scan({ layoutSpec }, { atoms: cards(value) });
      expect(result.specViolations).toEqual([]);
      expect(result.specSkips).toBeUndefined();
    }
    const result = scan({ layoutSpec, guidelines: 'auto' }, { atoms: cards(15.4, 24) });
    expect(result.specViolations).toMatchObject([{ ruleId: 'orders', scope: 'main', measured: { start: 15.4, end: 24 },
      expected: layoutSpec.rules![0].pageMargin, unit: 'dp', basis: 'project-spec', delta: { end: 0 } }]);
    expect((result.specViolations![0] as SpecViolation).delta.start).toBeCloseTo(-0.6);
    expect((result.guidelines?.items[0] as GuidelineItem | undefined)?.reviewSides).toEqual(['start']);
    const passed = scan({ layoutSpec: spec({ startMin: 8, endMin: 8 }), guidelines: 'auto' });
    expect(passed.specViolations).toEqual([]);
    expect(passed.guidelines).toMatchObject({ skipReason: 'project-spec', items: [] });
  });

  it('uses unique metadata even on sparse pages, respects roles, direction and window breakpoints', () => {
    const atoms = [cards(8, 12)[0]];
    for (const scope of ['orders.0', { testId: 'orders.0' }, { regionId: 'region-0' }, { selector: '#item0' }]) {
      const rule = { scope, width: { min: 390, maxExclusive: 391 } };
      const range = spec({ startMin: 8, startMax: 10, endMax: 12 }, rule);
      expect(scan({ layoutSpec: range }, { atoms }).specSkips).toBeUndefined();
      expect(scan({ layoutSpec: range }, { atoms }).specViolations).toEqual([]);
      expect((scan({ layoutSpec: range, direction: 'rtl' }, { atoms }).specViolations?.[0] as SpecViolation | undefined)?.delta.start).toBe(2);
      const exact = spec({ exact: 10, tolerance: 1 }, rule);
      expect((scan({ layoutSpec: exact }, { atoms }).specViolations?.[0] as SpecViolation | undefined)?.delta).toEqual({ start: -2, end: 2 });
      expect(scan({ layoutSpec: exact }, { atoms, viewport: { ...viewport, width: 391 } }).specSkips?.[0].skipReason).toBe('not-applicable');
    }
    const excluded = spec({ exact: 16 }, { scope: 'orders.0', excludeRoles: ['fullBleed'] });
    expect(scan({ layoutSpec: excluded }, { atoms: [{ ...atoms[0], fullBleed: true }] })).toMatchObject({
      specViolations: [], specSkips: [{ skipReason: 'excluded-role' }],
    });
    const duplicate = cards().map(a => ({ ...a, testId: 'orders.0' }));
    expect(scan({ layoutSpec: excluded }, { atoms: duplicate }).specSkips?.[0].skipReason).toBe('ambiguous-scope');
  });

  it('does not confuse one card with the entire inferred body and accepts a direct sparse main scope', () => {
    const one = spec({ exact: 8 }, { scope: 'orders.0' });
    expect(scan({ layoutSpec: one, guidelines: 'auto' }).guidelines?.items).toHaveLength(1);
    const atoms = [{ ...cards()[0], role: 'main' }];
    const direct = scan({ layoutSpec: spec({ exact: 10 }), guidelines: 'auto' }, { atoms });
    expect(direct.guidelines?.skipReason).toBe('low-coverage');
    expect((direct.specViolations?.[0] as SpecViolation | undefined)?.delta).toEqual({ start: -2, end: -2 });
    expect(scan({ layoutSpec: spec({ exact: 10 }) }, { atoms: cards().slice(0, 2) }).specSkips?.[0].skipReason)
      .toBe('low-coverage');
  });

  it('intersects measured safe area and pane without inventing unknown insets', () => {
    const layoutSpec = spec({ exact: 16 }, { scope: 'orders.0', reference: 'safeContentPane' });
    const options = { layoutSpec, contentPane: makeBoxRect(12, 0, 386, 844), enableSpacingRules: false };
    const atoms = cards(20, 18);
    expect(scan(options, { atoms }).specSkips?.[0].skipReason).toBe('unknown-safe-area');
    const result = scan(options, { atoms, snapshotSafeArea: { source: 'window-insets', insets: { left: 5, right: 10 } } });
    expect(result.specViolations?.[0].measured).toEqual({ start: 8, end: 8 });
  });

  it('rejects malformed fields and overlapping breakpoints before evaluation', () => {
    const rule = spec({ exact: 8 }).rules![0];
    const bad: [unknown, RegExp][] = [
      [{ version: 1, rules: [rule] }, /version/], [{ rules: [rule, rule] }, /id/],
      [{ rules: [rule, { ...rule, id: 'other' }] }, /width overlaps/],
      [{ rules: [{ ...rule, width: { min: 600, maxExclusive: 600 } }] }, /width.min/],
      [{ rules: [{ ...rule, scope: { testId: 'a', selector: 'b' } }] }, /scope/],
      [{ rules: [{ ...rule, extra: true }] }, /extra/],
    ];
    for (const [fields, error] of bad) expect(() => parseLayoutSpec({ version: 2, ...fields as object })).toThrow(error);
    for (const margin of [{ exact: NaN }, { exact: Infinity }, { exact: 8, tolerance: -1 }, { exact: 8, unit: 'pt' },
      { startMin: 12, startMax: 11 }, { exact: 4, endMin: 6 }, {}, { typo: 4 }]) {
      expect(() => parseLayoutSpec({ version: 2, rules: [{ ...rule, pageMargin: { unit: 'dp', ...margin } }] })).toThrow(/pageMargin/);
    }
  });
});

describe('independent reports and scan interfaces', () => {
  it('escapes dynamic evidence and selects links exclusively from the catalog', () => {
    const attack = '"><img src=x onerror=alert(1)>';
    const atoms = cards();
    atoms[0] = { ...atoms[0], selector: attack };
    const reference = scan({ guidelines: 'auto' }).guidelines!;
    const project = scan({ layoutSpec: spec({ exact: 16 }, { id: attack, scope: attack }) }, { atoms });
    const html = buildHtmlReport([view({ ...project, guidelines: {
      ...reference, items: reference.items.map(item => ({ ...item, scope: attack, source: 'javascript:alert(1)', message: attack })),
    } })], { lang: 'en' });
    expect(html).toContain('Project Spec');
    expect(html).toContain('Platform Guidelines');
    expect(html).toContain('&quot;&gt;&lt;img');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('javascript:');
    expect(html).toContain(`href="${GUIDELINE_CATALOG['compact-body-margin'].source}"`);
  });

  it('scans the same offline Android tree through CLI, report files and compact MCP', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'caliper-b2-'));
    try {
      const treePath = join(dir, 'tree.xml');
      const layoutSpec = spec({ startMin: 16, endMin: 16 });
      const specPath = join(dir, 'spec.json');
      writeFileSync(specPath, JSON.stringify(layoutSpec));
      writeFileSync(treePath, '<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][390,844]">' +
        cards().map(({ rect }, i) =>
          `<node class="androidx.cardview.widget.CardView" resource-id="card${i}" bounds="[8,${rect.top}][382,${rect.bottom}]" />`
        ).join('') + '</node></hierarchy>');
      const cli = (...extra: string[]) => spawnSync(process.execPath, [
        '--import', 'tsx', 'src/interfaces/cli.ts', 'mobile', '--platform', 'android', '--tree', treePath,
        '--density', '1', '--out', dir, '--guidelines', 'auto', '--fail-on-finding', ...extra,
      ], { encoding: 'utf8' });
      const onlyT1 = cli();
      expect(onlyT1.status, onlyT1.stderr).toBe(0);
      expect(onlyT1.stdout).toContain('布局问题 0 | 平台参考 1（不计分）');
      expect(readFileSync(join(dir, 'report.html'), 'utf8')).toContain('平台参考');
      const both = cli('--layout-spec', specPath, '--json');
      expect(both.status, both.stderr).toBe(0);
      const payload = JSON.parse(both.stdout);
      expect(payload.totalFindings).toBe(0);
      expect(payload.views[0].specViolations).toMatchObject([{ ruleId: 'orders' }]);
      expect(readFileSync(join(dir, 'report.html'), 'utf8')).toContain('项目规格');
      expect(readFileSync(join(dir, 'report.json'), 'utf8')).toContain('"specViolations"');
      const mcp = (args: object) => handleMcpJsonRpc({
        jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'layout_probe_mobile_scan',
          arguments: { platform: 'android', treePath, density: 1, ...args } },
      });
      const response = await mcp({ guidelines: 'auto', layoutSpec });
      const result = response!.result as { content: { text: string }[] };
      const compact = JSON.parse(result.content[0].text);
      expect(compact.views[0].specViolations).toEqual(payload.views[0].specViolations);
      expect(compact.views[0].guidelines).toEqual(payload.views[0].guidelines);
      for (const bad of [{ guidelines: 'android' }, { layoutSpec: { version: 2 } }, { layoutSpec: spec({ exact: -1 }) }]) {
        expect(await mcp(bad)).toMatchObject({ error: { code: -32602 } });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);
});

describe('margin evidence and per-side overrides', () => {
  it('accepts decimal equality and inclusive tolerance without hiding real violations', () => {
    for (const [value, margin] of [
      [15.2, { exact: 15.2 }],
      [15.9, { startMin: 16, endMin: 16, tolerance: 0.1 }],
      [16.1, { startMax: 16, endMax: 16, tolerance: 0.1 }],
    ] as const) {
      const result = scan({ layoutSpec: spec(margin) }, { atoms: cards(value) });
      expect(result.specSkips).toBeUndefined();
      expect(result.specViolations).toEqual([]);
    }
    expect(scan({ layoutSpec: spec({ exact: 16, tolerance: 0.5 }) }, { atoms: cards(15.4) }).specViolations).toHaveLength(1);
  });

  it('requires trusted evidence only for constrained physical sides, including mirrored scopes', () => {
    const run = (margin: Omit<PageMarginSpec, 'unit'>, direction: 'ltr' | 'rtl' = 'ltr') => scan({
      layoutSpec: spec(margin, { reference: 'safeContentPane', direction }), safeAreaInsets: { left: 8 },
    }, { atoms: cards(24), snapshotSafeArea: { source: 'heuristic-default', insets: { right: 0 } } });
    for (const result of [run({ exact: 16 }), run({ endMin: 16 }), run({ startMin: 16 }, 'rtl')]) {
      expect(result.specViolations).toEqual([]);
      expect(result.specSkips).toEqual([{ ruleId: 'orders', skipReason: 'unknown-safe-area-right' }]);
    }
    expect(run({ startMin: 16 }).specSkips).toBeUndefined();
    expect(run({ endMin: 16 }, 'rtl').specSkips).toBeUndefined();
    expect(run({ startMin: 17 }).specViolations?.[0].measured).toEqual({ start: 16 });
    expect(run({ endMin: 17 }, 'rtl').specViolations?.[0].measured).toEqual({ end: 16 });
  });

  it('keeps a recommendation for the ungoverned edge and maps rule-level RTL to page direction', () => {
    const layoutSpec = spec({ startMin: 16 });
    const result = scan({ layoutSpec, guidelines: 'auto' }, { atoms: cards(24, 8) });
    expect(result.specViolations).toEqual([]);
    expect(result.guidelines?.items).toMatchObject([{ measured: { start: 24, end: 8 }, reviewSides: ['end'] }]);
    const rtl = spec({ startMin: 8 }, { direction: 'rtl' });
    expect((scan({ layoutSpec: rtl, guidelines: 'auto' }).guidelines?.items[0] as GuidelineItem | undefined)?.reviewSides).toEqual(['start']);
    expect(scan({ layoutSpec: rtl, guidelines: 'auto' }, { atoms: cards(24, 8) }).guidelines?.items).toEqual([]);
  });

  it('does not infer the page edges after dropping a horizontally clipped card', () => {
    const atoms = cards();
    atoms[2] = { ...atoms[2], visibleRect: makeBoxRect(16, 280, 382, 370) };
    expect(scan({ guidelines: 'auto' }, { atoms }).guidelines).toMatchObject({
      state: 'skipped', skipReason: 'horizontally-clipped', items: [],
    });
    atoms[2] = { ...cards()[2], horizontalScroll: true };
    expect(scan({ guidelines: 'auto' }, { atoms }).guidelines?.skipReason).toBe('horizontal-scroll');
  });
});

function androidList(count: number, container = 'RecyclerView', attrs = '') {
  return `<hierarchy><node class="${container}" ${attrs} bounds="[0,0][390,2440]">` +
    Array.from({ length: count }, (_, i) =>
      `<node class="androidx.cardview.widget.CardView" resource-id="card${i}" bounds="[${i === 20 ? 20 : 8},${60 + 110 * i}][382,${150 + 110 * i}]" />`
    ).join('') + '</node></hierarchy>';
}

describe('adapter evidence completeness', () => {
  it('distinguishes 20 complete Android rows from 21 sampled rows and adapter atom caps', () => {
    const layoutSpec = spec({ exact: 16 }, { scope: 'card0' });
    const run = (count: number, maxAtoms?: number) => {
      const parsed = parseAndroidUiAutomatorXml(androidList(count), { density: 1, maxAtoms });
      return scan({ guidelines: 'auto', layoutSpec }, parsed);
    };
    expect(run(20).guidelines?.items).toHaveLength(1);
    for (const result of [run(21), run(7, 6)]) {
      expect(result.guidelines).toMatchObject({ state: 'skipped', skipReason: 'candidates-truncated', coverage: { truncated: 1 } });
      expect(result.specSkips?.[0].skipReason).toBe('candidates-truncated');
      expect(result.specViolations).toEqual([]);
    }
  });

  it('never trusts scope uniqueness after core or upstream truncation', () => {
    const layoutSpec = spec({ exact: 16 }, { scope: { testId: 'orders.0' } });
    const atoms = [...cards(), { ...cards()[0], id: 'extra', rect: makeBoxRect(8, 720, 382, 810) }];
    expect(scan({ layoutSpec }, { atoms }).specSkips?.[0].skipReason).toBe('ambiguous-scope');
    for (const result of [
      scan({ layoutSpec, maxAtoms: 6 }, { atoms }),
      ...[{ budgetReached: true }, { virtualItemsSampled: 20 }, { tableRowsSampled: 20 }, { stopReason: 'max-atoms' }]
        .map(stats => scan({ layoutSpec }, { stats })),
    ]) {
      expect(result.specSkips?.[0].skipReason).toBe('candidates-truncated');
      expect(result.specViolations).toEqual([]);
    }
  });

  it('propagates horizontal Android ancestors through nested wrappers', () => {
    for (const [container, attrs] of [['HorizontalScrollView', ''], ['ViewPager2', ''], ['RecyclerView', 'orientation="horizontal"']]) {
      const parsed = parseAndroidUiAutomatorXml(androidList(6, container, attrs), { density: 1 });
      expect(parsed.atoms).toHaveLength(6);
      expect(parsed.atoms.every(a => a.horizontalScroll)).toBe(true);
      expect(scan({ guidelines: 'material3' }, parsed).guidelines).toMatchObject({ state: 'skipped', items: [] });
    }
    const nested = androidList(6).replace('<hierarchy>', '<hierarchy><node class="HorizontalScrollView" bounds="[0,0][390,2440]">')
      .replace('</hierarchy>', '</node></hierarchy>');
    expect(parseAndroidUiAutomatorXml(nested, { density: 1 }).atoms[0].horizontalScroll).toBe(true);
  });

  it('honors explicit ARIA roles and actual Web row truncation across the evaluate boundary', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport });
      const button = '<button role="checkbox" data-testid="agree">Agree</button>';
      await page.setContent(button);
      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, { returnJsonString: true as const });
      const extracted = decodeDomExtractResult(raw);
      expect(extracted.atoms[0].role).toBe('checkbox');
      expect(() => decodeDomExtractResult({ ...extracted, atoms: [{ ...extracted.atoms[0], role: 1 }] } as never)).toThrow(/role/);
      const check = (excludeRoles: string[]) => spec({}, {
        platform: 'web', scope: 'agree', excludeRoles, pageMargin: { exact: 80, unit: 'px' },
      });
      expect(analyzeAtomsAndOptical({ ...extracted, analyzerOptions: { layoutSpec: check([]) } }).specViolations).toHaveLength(1);
      for (const role of ['checkbox', 'button']) {
        expect(analyzeAtomsAndOptical({ ...extracted, analyzerOptions: { layoutSpec: check([role]) } }))
          .toMatchObject({ specViolations: [], specSkips: [{ skipReason: 'excluded-role' }] });
      }
      for (const markup of [
        '<table><tbody>' + ('<tr><td>' + button + '</td></tr>').repeat(2) + '</tbody></table>',
        ('<div role="listitem">' + button + '</div>').repeat(2),
      ]) {
        await page.setContent(markup);
        const sampled = decodeDomExtractResult(await page.evaluate(extractVisualAtomsInBrowser, { maxRowsPerTable: 1 }));
        expect(sampled.stats.samplingTruncated).toBe(true);
        expect(analyzeAtomsAndOptical({ ...sampled, analyzerOptions: { layoutSpec: check([]) } }).specSkips?.[0].skipReason)
          .toBe('candidates-truncated');
      }
    } finally {
      await browser.close();
    }
  }, 30000);
});

it.each(['startup', 'symlink', 'route'])('protects both spec identities during dev rotation (%s)', async rotation => {
  const listener = createServer();
  await new Promise<void>((resolve, reject) => listener.once('error', reject).listen(0, '127.0.0.1', resolve));
  const address = listener.address();
  await new Promise<void>(resolve => listener.close(() => resolve()));
  if (!address || typeof address === 'string') throw new Error('Expected a TCP port');

  const dir = mkdtempSync(join(tmpdir(), 'caliper-spec-rotation-'));
  try {
    const input = join(dir, 'spec.json');
    const original = JSON.stringify(spec({}, {
      platform: 'web', scope: 'save', pageMargin: { exact: 80, unit: 'px' },
    }));
    const replacement = JSON.stringify(spec({}, {
      platform: 'web', scope: 'save', pageMargin: { exact: 16, unit: 'px' },
    }));
    const source = rotation === 'symlink' ? join(dir, 'base.json') : input;
    writeFileSync(source, original);
    if (source !== input) symlinkSync(source, input);
    linkSync(source, join(dir, 'report.html'));
    writeFileSync(join(dir, 'serve.cjs'), `
      const fs = require('node:fs');
      const onRequest = ${rotation === 'route'};
      function rotate() {
        fs.renameSync('spec.json', 'backup.json');
        fs.writeFileSync('spec.json', ${JSON.stringify(replacement)});
        fs.linkSync('spec.json', 'report.json');
      }
      if (!onRequest) rotate();
      require('node:http').createServer((req, res) => {
        // The readiness probe visits / before the browser indexes scan inputs.
        if (onRequest && req.url === '/orders' && !fs.existsSync('backup.json')) rotate();
        res.setHeader('Content-Type', 'text/html');
        res.end('<button data-testid="save">Save</button>');
      }).listen(${address.port}, '127.0.0.1');
    `);
    const result = spawnSync(process.execPath, [
      '--import', 'tsx', 'src/interfaces/cli.ts', 'dev', `"${process.execPath}" serve.cjs`,
      '--cwd', dir, '--port', String(address.port), '--viewports', '13inch', '--screenshots', 'never',
      '--routes', '/orders', '--layout-spec', input, '--out', dir, '--json',
    ], { encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(1);
    const payload = JSON.parse(result.stdout);
    expect(payload.views[0].specViolations).toMatchObject([{ ruleId: 'orders' }]);
    expect(readFileSync(join(dir, 'backup.json'), 'utf8')).toBe(original);
    expect(readFileSync(input, 'utf8')).toBe(replacement);
    expect(payload.reportWriteErrors).toEqual([
      expect.stringMatching(/report\.json.*conflicts with scan input/),
      expect.stringMatching(/report\.html.*conflicts with scan input/),
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60000);

it('protects layout spec inputs from native and Web reports and native PNG aliases', () => {
  const dir = mkdtempSync(join(tmpdir(), 'caliper-spec-paths-'));
  try {
    const tree = join(dir, 'tree.xml');
    writeFileSync(tree, androidList(6));
    const source = join(dir, 'source.json');
    const raw = JSON.stringify(spec({ exact: 8 }));
    writeFileSync(source, raw);
    const mobile = ['mobile', '--platform', 'android', '--density', '1', '--tree', tree];
    const run = (outDir: string, args: string[], input = source) => spawnSync(process.execPath, [
      '--import', 'tsx', 'src/interfaces/cli.ts', ...args, '--layout-spec', input, '--out', outDir, '--json',
    ], { encoding: 'utf8' });
    const conflict = (outDir: string, args: string[], input = source) => {
      const result = run(outDir, args, input);
      expect(result.status, result.stderr).toBe(1);
      expect(JSON.parse(result.stdout).reportWriteErrors).toContainEqual(expect.stringMatching(/conflicts with scan input/));
      expect(readFileSync(input, 'utf8')).toBe(raw);
    };
    const direct = mkdtempSync(join(dir, 'direct-'));
    const same = join(direct, 'report.json');
    writeFileSync(same, raw);
    conflict(direct, mobile, same);
    const aliases = mkdtempSync(join(dir, 'aliases-'));
    linkSync(source, join(aliases, 'report.html'));
    symlinkSync(source, join(aliases, 'report.json'));
    conflict(aliases, mobile);
    const page = join(dir, 'page.html');
    writeFileSync(page, '<button>Save</button>');
    conflict(aliases, ['scan', pathToFileURL(page).href, '--viewports', '13inch', '--screenshots', 'never']);
    const png = join(dir, 'source.png');
    writeFileSync(png, encodePng(createPixelImage(390, 2440)));
    const shots = [...mobile, '--screenshot', png, '--screenshots', 'always', '--no-crops', '--no-pill-optical'];
    const out = join(dir, 'shots');
    const first = run(out, shots);
    expect(first.status, first.stderr).toBe(0);
    const shot = JSON.parse(first.stdout).views[0].screenshotPath;
    expect(shot).toMatch(/\.png$/);
    rmSync(shot);
    linkSync(source, shot);
    conflict(out, shots);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60000);
