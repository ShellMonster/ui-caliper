import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical, analyzeCaptureSnapshot, analyzeOpenPage, buildHtmlReport, buildOverlayDto,
  GUIDELINE_CATALOG, loadIosDumpSnapshot, parseIosAccessibilityTree, parseIosLayersFromTree,
  planFindingCrops, RULE_CATALOG, type AnalyzerOptions, type CoreAtomAnalysisInput,
  type PageScanResult, type PlatformKind, type VisualAtom,
} from '../src/index.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { buildCliSummaryJson, buildCompactMcpView, formatCliViewCoverageLines } from '../src/interfaces/coverage-output.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { unpackExtractedVisualAtomsResult } from '../src/adapters/web/extractor/wire/decode.js';

const viewport = { id: 'mobile', label: 'Mobile', width: 390, height: 844 };
const layoutMargins = { left: 20, right: 20, source: 'layout-margins-guide' } as const;
function button(id: string, x: number, size = 20, extra: Partial<VisualAtom> = {}): VisualAtom {
  return { id, tag: 'button', kind: 'control', subKind: 'button', label: id, selector: '#' + id,
    regionId: id, ancestorAtomIds: [], rect: makeBoxRect(x, 60, x + size, 60 + size), ...extra };
}
function cards(left = 12, right = left): VisualAtom[] {
  return Array.from({ length: 6 }, (_, i) => button('card' + i, 0, 0, {
    tag: 'Cell', kind: 'card', subKind: 'card', rect: makeBoxRect(left, 150 + 100 * i, 390 - right, 230 + 100 * i),
  }));
}
function scan(platform: PlatformKind, atoms: VisualAtom[], options: AnalyzerOptions = {}, input: Partial<CoreAtomAnalysisInput> = {}) {
  return analyzeAtomsAndOptical({ platform, viewport, atoms, analyzerOptions: { guidelines: 'auto', ...options }, ...input });
}
const web = (...buttons: VisualAtom[]) => scan('web', [...cards(), ...buttons]).guidelines!;
const hit = (id: string, left: number, top = 48) => button(id, left + 12, 24, {
  hitRect: makeBoxRect(left, top, left + 48, top + 48), boundsEvidence: { hit: 'native-view' },
});
const android = (...buttons: VisualAtom[]) => scan('android', [...cards(16), ...buttons]).guidelines!;
const ios = (left: number, right = left, options: AnalyzerOptions = {}) =>
  scan('ios', cards(left, right), { layoutMargins, ...options }).guidelines!;
const mac = (...buttons: VisualAtom[]) => scan('macos', [...cards(), ...buttons]).guidelines!;

const webPage = `<style>button{width:20px;height:20px;padding:0;border:0}h2{margin:20px}</style>
  <div><button id="first"></button><button style="margin-left:3px" id="second"></button></div>
  <p>Visit <a href="#a">A</a><a href="#b">B</a> now</p>
  <button disabled></button><button hidden></button><div role="checkbox" style="width:16px;height:16px"></div>
  ${'<h2>Heading</h2>'.repeat(6)}`;

describe('WCAG 2.2 target geometry, separate from rail extraction', () => {
  it('uses CSS px, circle tangency and circle to rectangle distance', () => {
    expect(web(button('a', 30, 24), button('b', 54, 24))).toMatchObject({ profile: 'web-wcag', state: 'measured', items: [] });
    expect(web(button('a', 30), button('b', 54 - 1e-10)).items).toEqual([]);
    expect(web(button('a', 30), button('b', 54)).items).toEqual([]);
    expect(web(button('a', 30), button('b', 53)).items).toMatchObject([
      { id: 'web-target-size-minimum', measured: { centerDistance: 23 } },
      { id: 'web-target-size-minimum', measured: { centerDistance: 23 } },
    ]);
    expect(web(button('a', 30, 16)).items).toEqual([]);
    expect(web(button('a', 30, 16), button('b', 49, 40)).items).toMatchObject([
      { id: 'web-target-size-minimum', measured: { rectangleDistance: 11 }, exceptions: expect.stringContaining('等效控件') },
    ]);
    expect(web(button('a', 30, 16), button('b', 50, 40)).items).toEqual([]);
  });
  it('excludes inline prose, hidden, inactive, nested and other overlay targets', () => {
    for (const extra of [{ tag: 'a', isInlineLink: true }, { isDisabled: true }, { ancestorAtomIds: ['a'] },
      { tag: 'div', subKind: 'segmented' as const }, { fixedOverlayGroupId: 'other' }]) {
      expect(web(button('a', 30), button('b', 53, 20, extra)).items).toEqual([]);
    }
    expect(web(button('a', -21), button('b', 1)).items).toEqual([]);
  });
  it('collects small controls and ARIA roles without changing T0 or the legacy wire format', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport });
      await page.setContent(webPage);
      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, { includeWebTargets: true, returnJsonString: true as const });
      const data = unpackExtractedVisualAtomsResult(raw);
      expect(data.webTargets?.map(a => a.tag)).toEqual(['BUTTON', 'BUTTON', 'DIV']);
      expect(() => unpackExtractedVisualAtomsResult(raw.replace('"webTargets":[{', '"webTargets":[{"bad":0,'))).toThrow();
      const off = await analyzeOpenPage(page, viewport, { checkPillOptical: false });
      const on = await analyzeOpenPage(page, viewport, { checkPillOptical: false, analyzerOptions: { guidelines: 'auto' } });
      expect(on.analysis.guidelines).toMatchObject({ profile: 'web-wcag', state: 'measured', items: [
        { id: 'web-target-size-minimum' }, { id: 'web-target-size-minimum' },
      ] });
      expect(on.analysis.metrics).toEqual(off.analysis.metrics);
      expect(on.analysis.findings).toStrictEqual(off.analysis.findings);
      const legacy = { viewport: data.viewport, atoms: data.atoms, stats: { domNodesVisited: 20,
        prunedSubtrees: 0, tableRowsSampled: 0, virtualItemsSampled: 0, extractTimeMs: 1 } };
      expect(unpackExtractedVisualAtomsResult(legacy)).toEqual(legacy);
    } finally { await browser.close(); }
  });
});

describe('measured Android hit bounds', () => {
  it('isolates the spacing rule, excludes overlap and compares unordered pairs once', () => {
    for (const x of [40, 68, 76, 76 - 1e-10]) expect(android(hit('a', 20), hit('b', x)).items).toEqual([]);
    expect(android(hit('b', 74), hit('a', 20)).items).toMatchObject([
      { id: 'android-touch-target-spacing', atomIds: ['a', 'b'], measured: { gap: 6, width: 48 } },
    ]);
    expect(android(hit('a', 20), hit('b', 71, 100)).items).toMatchObject([{ measured: { gap: 5 } }]);
    expect(android(hit('a', 20), { ...hit('b', 74), fixedOverlayGroupId: 'popover' }).items).toEqual([]);
  });
  it('records independent skips and combines both measured rules with a shared cap', () => {
    const unknown = [button('x', 20), { ...hit('b', 74), boundsEvidence: { hit: 'heuristic-default' as const } }];
    expect(android(...unknown)).toMatchObject({ state: 'measured', items: [], coverage: { evaluated: 1, skipped: 1 },
      ruleSkips: [{ ruleId: 'android-touch-target-spacing', skipReason: 'missing-measured-hit-rect' }] });
    const pairs = Array.from({ length: 24 }, (_, i) => hit('t' + i, 20 + (i % 4) * 54, 50 + Math.floor(i / 4) * 54));
    const both = scan('android', [...cards(), ...pairs], { enableSpacingRules: false }).guidelines!;
    expect(both.coverage).toMatchObject({ evaluated: 2, skipped: 0, truncated: 19 });
    expect(both.items).toHaveLength(20);
    expect(both.items[0].id).toBe('compact-body-margin');
    expect(both.items[1].id).toBe('android-touch-target-spacing');
    const only = scan('android', pairs).guidelines!;
    expect(only).toMatchObject({ state: 'measured', coverage: { evaluated: 1, skipped: 1 } });
    expect(only.items[0].id).toBe('android-touch-target-spacing');
    expect(scan('android', pairs.map(({ hitRect, ...a }) => a)).guidelines)
      .toMatchObject({ state: 'skipped', items: [], skipReason: 'missing-measured-hit-rect' });
  });
});

describe('UIKit guide insets', () => {
  it('requires real margins and honors logical edges, RTL and passing project overrides', () => {
    expect(scan('ios', cards()).guidelines).toMatchObject({ state: 'skipped', skipReason: 'missing-layout-margins-guide' });
    expect(ios(12).items).toMatchObject([{ id: 'ios-layout-margins', measured: { start: 12, end: 12 },
      reviewSides: ['start', 'end'], guideSource: 'layout-margins-guide' }]);
    expect(ios(20).items).toEqual([]);
    expect(ios(20 - 1e-10).items).toEqual([]);
    expect(ios(12, 18, { direction: 'rtl', layoutMargins: { left: 10, right: 20 } }).items)
      .toMatchObject([{ measured: { start: 18, end: 12 }, referenceValue: { start: 20, end: 10 }, reviewSides: ['start'] }]);
    expect(ios(12, 12, { direction: 'rtl', layoutSpec: { version: 1, rules: [{ platform: 'ios', id: 'override',
      reference: 'viewport', scope: 'main', direction: 'ltr', pageMargin: { unit: 'pt', startMin: 10 } }] } }).items)
      .toMatchObject([{ reviewSides: ['start'] }]);
  });
  it('validates JSON and caller measurements, including split and runtime snapshots', async () => {
    const tree = { type: 'Application', frame: { x: 0, y: 0, width: 390, height: 844 }, layoutMargins };
    expect(parseIosAccessibilityTree(JSON.stringify(tree)).layoutMargins).toEqual(layoutMargins);
    expect(parseIosLayersFromTree(tree, { layoutMargins: { left: 9 } })[0].layoutMargins).toEqual({ left: 9 });
    for (const bad of [{ left: -1 }, { right: NaN }, { bottom: Infinity }, { top: null }, { source: 'default' }, { extra: 1 }]) {
      expect(() => parseIosAccessibilityTree({ ...tree, layoutMargins: bad })).toThrow(/layoutMargins/);
      expect(() => ios(12, 12, { layoutMargins: bad as unknown as typeof layoutMargins })).toThrow(/layoutMargins/);
    }
    const { analysis } = await analyzeCaptureSnapshot({ platform: 'ios', viewport, layoutMargins, atoms: cards(),
      title: 'iOS', target: 'ios://fixture', unit: 'pt', scaleFactor: 2 }, { analyzerOptions: { guidelines: 'ios-hig' } });
    expect(analysis.guidelines?.items).toMatchObject([{ id: 'ios-layout-margins' }]);
  });
});

it('uses macOS pointer sizes and labels actual, estimated and layout evidence', () => {
  expect(mac(button('a', 25, 20), button('b', 50, 19, { isDisabled: true }),
    button('text', 80, 14, { subKind: 'label' }), hit('c', 120)).items).toEqual([]);
  expect(mac(button('a', 25, 19)).items).toMatchObject([{ id: 'macos-pointer-target-size',
    message: expect.stringMatching(/28×28pt.*20×20pt/), measured: { bounds: 'layout', width: 19 } }]);
  expect(mac(button('a', 25, 30, { hitRect: makeBoxRect(26, 60, 45, 79) })).items)
    .toMatchObject([{ measured: { bounds: 'measured', width: 19 } }]);
});

for (const platform of ['web', 'ios', 'android', 'macos'] as const) {
  it(`keeps ${platform} T0 unchanged and projects safe, unscored evidence`, () => {
    const atoms = [...cards(), ...(platform === 'android' ? [hit('a', 20), hit('b', 74)] : [button('a', 30, 19), button('b', 51)])];
    const options = { layoutMargins, guidelines: ({ web: 'web-wcag', ios: 'ios-hig', android: 'material3', macos: 'macos-hig' } as const)[platform] };
    const off = scan(platform, atoms, { guidelines: 'off' }, { lang: 'en' });
    const on = scan(platform, atoms, options, { lang: 'en' });
    expect(Object.keys(RULE_CATALOG)).toHaveLength(42);
    expect(off).not.toHaveProperty('guidelines');
    expect(on.findings).toStrictEqual(off.findings);
    expect(on.metrics).toEqual(off.metrics);
    expect(buildOverlayDto(on)).toEqual(buildOverlayDto(off));
    expect(planFindingCrops(on.findings, viewport)).toEqual(planFindingCrops(off.findings, viewport));
    const guidelines = on.guidelines!;
    expect(guidelines.items.length).toBeGreaterThan(0);
    const view: PageScanResult = { platform, viewport, url: platform + '://fixture', title: '', scannedAt: '', analysis: on };
    expect(buildCliSummaryJson([view]).views[0].guidelines).toEqual(guidelines);
    expect(buildCompactMcpView(view, 'en', { fallbackPlatform: platform }).guidelines).toEqual(guidelines);
    const html = buildHtmlReport([{ ...view, analysis: { ...on, guidelines: { ...guidelines, items:
      guidelines.items.map(item => ({ ...item, source: 'javascript:alert(1)', message: '<img src=x>' })) } } }]);
    expect(html).not.toMatch(/javascript:alert|<img src=x>/);
    expect(html).toContain('&lt;img src=x&gt;');
    for (const item of guidelines.items) {
      expect(item).toMatchObject({ level: 'info', basis: 'platform-recommendation', autoFix: false, affectsScore: false, affectsGate: false });
      expect(formatCliViewCoverageLines(view, 'en').join(' ')).toContain(item.id);
      const rule = GUIDELINE_CATALOG[item.id as Exclude<keyof typeof GUIDELINE_CATALOG, 'version'>];
      expect(html).toContain(`href="${rule.source}"`);
    }
    for (const stats of [{ budgetReached: true }, { samplingTruncated: true }]) {
      expect(scan(platform, atoms, options, { stats }).guidelines).toMatchObject({ state: 'skipped', skipReason: 'candidates-truncated', items: [] });
    }
    expect(scan(platform, atoms, { ...options, maxAtoms: 6 }).guidelines).toMatchObject({ state: 'skipped', skipReason: 'candidates-truncated' });
    expect(scan(platform, atoms.slice(-2), options).guidelines).toMatchObject({ state: 'skipped', skipReason: 'low-coverage' });
  });
}

it('keeps --fail-on-finding at zero for T1-only scans on all platforms', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'caliper-c-p2-'));
  try {
    const webPath = join(dir, 'page.html');
    writeFileSync(webPath, webPage);
    const androidPath = join(dir, 'android.xml');
    writeFileSync(androidPath, '<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][390,844]">' +
      cards().map(({ rect }, i) =>
        `<node class="androidx.cardview.widget.CardView" resource-id="card${i}" bounds="[12,${rect.top}][378,${rect.bottom}]" />`
      ).join('') + '</node></hierarchy>');
    const iosPath = join(dir, 'ios.json');
    writeFileSync(iosPath, JSON.stringify({ type: 'Application', frame: { x: 0, y: 0, width: 390, height: 844 }, layoutMargins,
      children: cards().map(({ rect }, i) => ({ type: 'Cell', name: 'cell' + i,
        frame: { x: 12, y: rect.top, width: 366, height: 80 }, children: [{ type: 'StaticText' }, { type: 'StaticText' }] })) }));
    expect((await loadIosDumpSnapshot({ treePath: iosPath })).layoutMargins).toEqual(layoutMargins);
    const macPath = join(dir, 'macos.json');
    const capture = JSON.parse(readFileSync('test/fixtures/macos-capture/permission-degraded-geometry-only.json', 'utf8'));
    const template = capture.root.children[1];
    capture.root.children = Array.from({ length: 6 }, (_, i) => {
      const x = 50 + i * 80;
      const frame = makeBoxRect(x, 100, x + 19, 119);
      return { ...template, id: 'ax-' + (i + 2), identifier: 'btn' + i, clippedLocalPt: frame,
        frameLocalPt: frame, frameGlobalPt: makeBoxRect(x + 120, 180, x + 139, 199) };
    });
    capture.stats.nodesEmitted = capture.stats.nodesVisited = 7;
    writeFileSync(macPath, JSON.stringify(capture));
    for (const args of [
      ['scan', pathToFileURL(webPath).href, '--viewports', '390x844', '--no-pill-optical'],
      ['mobile', '--platform', 'ios', '--tree', iosPath],
      ['mobile', '--platform', 'android', '--tree', androidPath, '--density', '1'],
      ['macos', '--capture', macPath],
    ]) {
      const cli = spawnSync(process.execPath, ['--import', 'tsx', 'src/interfaces/cli.ts', ...args, '--out', dir,
        '--guidelines', 'auto', '--fail-on-finding', '--json'], { encoding: 'utf8' });
      expect(cli.status, cli.stderr + cli.stdout.slice(0, 1200)).toBe(0);
      const payload = JSON.parse(cli.stdout);
      expect(payload.totalFindings).toBe(0);
      expect(payload.views[0].guidelines.items.length, JSON.stringify(payload.views[0].guidelines)).toBeGreaterThan(0);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30000);
