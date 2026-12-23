import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical, buildHtmlReport, buildOverlayDto, GUIDELINE_CATALOG, handleMcpJsonRpc,
  measureBodyMargins, planFindingCrops, validateLayoutSpec,
  type AnalyzerOptions, type CoreAtomAnalysisInput, type LayoutSpec, type LayoutSpecRule,
  type PageMarginSpec, type PageScanResult, type VisualAtom,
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
  return { version: 1, rules: [{ id: 'orders', platform: 'android', scope: 'main', reference: 'viewport',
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
      [{ platform: 'ios' }, 'no-applicable-rules'],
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
      expected: layoutSpec.rules[0].pageMargin, unit: 'dp', basis: 'project-spec', delta: { end: 0 } }]);
    expect(result.specViolations![0].delta.start).toBeCloseTo(-0.6);
    expect(result.guidelines?.items).toEqual([]);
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
      expect(scan({ layoutSpec: range, direction: 'rtl' }, { atoms }).specViolations?.[0].delta.start).toBe(2);
      const exact = spec({ exact: 10, tolerance: 1 }, rule);
      expect(scan({ layoutSpec: exact }, { atoms }).specViolations?.[0].delta).toEqual({ start: -2, end: 2 });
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
    expect(direct.specViolations?.[0].delta).toEqual({ start: -2, end: -2 });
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
    const rule = spec({ exact: 8 }).rules[0];
    const bad: [unknown, RegExp][] = [
      [{ version: 2 }, /version/], [{ rules: [rule, rule] }, /id/],
      [{ rules: [rule, { ...rule, id: 'other' }] }, /width overlaps/],
      [{ rules: [{ ...rule, width: { min: 600, maxExclusive: 600 } }] }, /width.min/],
      [{ rules: [{ ...rule, scope: { testId: 'a', selector: 'b' } }] }, /scope/],
      [{ rules: [{ ...rule, extra: true }] }, /extra/],
    ];
    for (const [fields, error] of bad) expect(() => validateLayoutSpec({ version: 1, ...fields as object })).toThrow(error);
    for (const margin of [{ exact: NaN }, { exact: Infinity }, { exact: 8, tolerance: -1 }, { exact: 8, unit: 'pt' },
      { startMin: 12, startMax: 11 }, { exact: 4, endMin: 6 }, {}, { typo: 4 }]) {
      expect(() => validateLayoutSpec({ version: 1, rules: [{ ...rule, pageMargin: { unit: 'dp', ...margin } }] })).toThrow(/pageMargin/);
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
