import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { describeFinding, summarizeFinding } from '../src/report/finding-evidence.js';
import * as web from '../src/adapters/web/browser.js';
import {
  analyzeAtomsAndOptical, buildHtmlReport, createPixelImage, handleMcpJsonRpc,
  scanMobileTarget, toReportFinding, writeScanReportFiles,
  type FindingReview, type PageScanResult, type ReportFinding, type ReportLang, type VisualAtom,
} from '../src/index.js';

const viewport = { id: 'demo', label: 'Demo', width: 400, height: 300 };

function button(id: string, top: number): VisualAtom {
  return {
    id, kind: 'control', subKind: 'button', tag: 'button', label: id, selector: `#${id}`,
    regionId: 'main', ancestorAtomIds: [],
    rect: { left: 30, top, width: 120, height: 32, right: 150, bottom: top + 32, midX: 90, midY: top + 16 },
  };
}

function fixture(lang: ReportLang): PageScanResult {
  const flush = button('flush', 40);
  const below = button('summary', viewport.height).rect;
  const analysis = analyzeAtomsAndOptical({
    viewport, lang,
    atoms: [
      { ...flush, clippedFocusEdge: 'top', clippedFocusContainerRect: flush.rect },
      { ...button('unknown', 120), clippedFocusEdge: 'left' },
    ],
    pageMeta: { containerOverflows: [{
      kind: 'silent-clip', containerSelector: 'article', containerLabel: 'article', containerRect: below,
      offenderSelector: 'p', offenderLabel: 'summary', offenderRect: below, direction: 'bottom', overflowPx: 15,
    }] },
  });
  return {
    url: 'about:blank', title: 'Example', scannedAt: '2026-12-13T00:00:00Z', viewport, analysis,
    screenshotPath: 'viewport.png',
  };
}

function pixelView(lang: ReportLang): PageScanResult {
  const image = createPixelImage(400, 300, [255, 255, 255, 255]);
  const fill = (x: number, y: number, width: number, height: number, color: number[]) => {
    for (let row = y; row < y + height; row++) {
      for (let col = x; col < x + width; col++) image.data.set(color, (row * 400 + col) * 4);
    }
  };
  fill(0, 0, 400, 16, [15, 23, 42]);
  fill(30, 40, 120, 32, [241, 245, 249]);
  fill(54, 51, 72, 10, [190, 198, 208]);
  const analysis = analyzeAtomsAndOptical({
    viewport, lang, decodedScreenshot: image,
    atoms: [{ ...button('draft', 40), isPillCandidate: true, subKind: 'pill', text: 'Draft' }],
  });
  return { ...fixture(lang), analysis, screenshotPath: undefined };
}

// Run the CLI entry point against the same offline SDK results as the MCP tool.
async function scanCli(results: PageScanResult[], lang: ReportLang, ...flags: string[]) {
  vi.resetModules();
  const browser = await import('../src/adapters/web/browser.js');
  const scan = vi.spyOn(browser, 'scanUrls').mockResolvedValue({ results });
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const argv = process.argv;
  try {
    process.argv = [...argv.slice(0, 2), 'scan', 'http://127.0.0.1/', '--lang', lang, ...flags];
    await import('../src/interfaces/cli.js');
    expect(scan).toHaveBeenCalledOnce();
    return log.mock.calls.map(([line]) => line).join('\n');
  } finally {
    process.argv = argv;
    log.mockRestore();
    scan.mockRestore();
  }
}

describe('finding evidence at the report boundary', () => {
  it.each(['zh', 'en'] as const)('preserves facts and separate human decisions in %s files', async lang => {
    const view = fixture(lang);
    const raw = view.analysis.findings;
    const review: FindingReview = { outcome: 'design-tradeoff', source: 'Review #7 <script>"fade" & more</script>' };
    const findings = raw.map(f => f.rule === 'content-clipped-or-overflow' ? { ...f, review } : f);
    const reviewed = { ...view, analysis: { ...view.analysis, findings } };
    const dir = await mkdtemp(join(tmpdir(), 'caliper-evidence-'));
    try {
      const files = await writeScanReportFiles([view, reviewed], dir, { lang });
      expect(files.errors).toEqual([]);
      const [original, copy]: { analysis: { findings: ReportFinding[], metrics: unknown } }[] =
        JSON.parse(await readFile(files.reportJsonPath!, 'utf8'));
      const html = await readFile(files.reportHtmlPath!, 'utf8');
      expect(copy.analysis.metrics).toEqual(view.analysis.metrics);
      expect(copy.analysis.findings.map(({ id, rule, severity }) => [id, rule, severity]))
        .toEqual(raw.map(f => [f.id, f.rule, f.severity]));
      const bySubject = (id: string) => original.analysis.findings.find(f => f.subject.id === id);
      expect(bySubject('unknown')).toMatchObject({
        deltaPx: null, reviewStatus: 'unreviewed',
        evidence: { measurement: 'none', limitations: ['static-focus', 'unknown-clearance'] },
      });
      expect(raw.find(f => f.subject.id === 'unknown')?.deltaPx).toBe(0);
      expect(bySubject('flush')).toMatchObject({
        deltaPx: -3, spacingMetrics: { measuredPx: 0 }, reviewStatus: 'unreviewed',
        evidence: { measurement: 'geometry', limitations: ['static-focus'] },
      });
      const clipped = original.analysis.findings.find(f => f.rule === 'content-clipped-or-overflow')!;
      expect(clipped).toMatchObject({
        severity: 'error', deltaPx: 15, reviewStatus: 'unreviewed',
        evidence: { measurement: 'geometry', limitations: ['offscreen-subject', 'unverified-clipping'] },
      });
      expect(clipped).not.toHaveProperty('review');
      expect(copy.analysis.findings.find(f => f.id === clipped.id))
        .toEqual({ ...clipped, reviewStatus: 'reviewed', review });
      expect(html).toContain('<td class="mono">—</td>');
      expect(html).toContain('<td class="mono">-3px</td>');
      expect(html).toContain('Review #7 &lt;script&gt;&quot;fade&quot; &amp; more&lt;/script&gt;');
      expect(html).not.toContain(review.source);
      for (const label of lang === 'zh'
        ? ['几何实测', '静态风险', '主体位于视口外', '设计取舍', '待人工复核', '规则推断']
        : ['Geometry measured', 'Static risk', 'Subject outside the viewport', 'Design tradeoff', 'Needs human review', 'Rule inference']) {
        expect(html).toContain(label);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('requires an explicit source and a known human outcome, even for an error', () => {
    const view = fixture('en');
    const f = view.analysis.findings.find(item => item.severity === 'error')!;
    for (const outcome of ['confirmed-defect', 'false-positive', 'insufficient-evidence', 'capture-error'] as const) {
      const review = { outcome, source: 'QA #7' };
      expect(toReportFinding({ ...f, review }, view)).toMatchObject({ review, reviewStatus: 'reviewed', severity: 'error' });
    }
    for (const review of [{ outcome: 'confirmed-defect', source: ' ' }, { outcome: 'constructor', source: 'QA' }]) {
      expect(() => toReportFinding({ ...f, review: review as FindingReview }, view)).toThrow(TypeError);
    }
  });

  it.each(['zh', 'en'] as const)('uses real pixel measurements even without saved artifacts in %s', lang => {
    const view = pixelView(lang);
    const contrast = view.analysis.findings.find(f => f.rule === 'low-contrast-text')!;
    expect(contrast.opticalMetrics?.contrastRatio).toBe(1.57);
    expect(contrast.deltaPx).toBe(-2.93);
    expect(toReportFinding(contrast, view)).toMatchObject({
      evidence: { measurement: 'pixels', limitations: ['no-saved-screenshot'] }, reviewStatus: 'unreviewed',
    });
    const html = buildHtmlReport([view], { lang });
    expect(html).toContain(lang === 'zh' ? '像素实测' : 'Pixels measured');
    expect(html).toContain(`>${contrast.deltaPx}</td>`);
    expect(html).not.toContain(`>${contrast.deltaPx}:1</td>`);
    expect(html).not.toContain(`>${contrast.deltaPx}px</td>`);
  });

  it.each(['zh', 'en'] as const)('preserves deltas in %s reports and summaries without optional details', async lang => {
    const { analysis, ...page } = pixelView(lang);
    const findings = analysis.findings.map(({ opticalMetrics, ...finding }) => finding);
    const view: PageScanResult = { ...page, analysis: { ...analysis, findings } };
    const dir = await mkdtemp(join(tmpdir(), 'caliper-sparse-'));
    const focus = fixture(lang);
    const sparse = focus.analysis.findings.map(({ spacingMetrics, ...finding }) => finding);
    const results = [view, { ...focus, analysis: { ...focus.analysis, findings: sparse } }, focus];
    const scan = vi.spyOn(web, 'scanUrls').mockResolvedValue({ results });
    try {
      const rawPath = join(dir, 'raw.json');
      await writeFile(rawPath, JSON.stringify(results));
      const inputs: PageScanResult[] = JSON.parse(await readFile(rawPath, 'utf8'));
      const files = await writeScanReportFiles(inputs, dir, { lang });
      expect(files.errors).toEqual([]);
      expect(inputs).toEqual(results);
      const [saved, savedFocus] = JSON.parse(await readFile(files.reportJsonPath!, 'utf8'));
      const html = await readFile(files.reportHtmlPath!, 'utf8');
      const contrast = findings.find(f => f.rule === 'low-contrast-text')!;
      const expected = {
        deltaPx: -2.93, message: contrast.message, reviewStatus: 'unreviewed',
        evidence: { measurement: 'none', limitations: ['no-saved-screenshot'] },
      };
      expect(saved.analysis.findings).toMatchObject([{ ...contrast, ...expected }]);
      expect(saved.analysis.findings[0]).not.toHaveProperty('opticalMetrics');
      expect(html).toContain('<td class="mono">-2.93</td>');
      expect(html).toContain('1.57:1');
      expect(html).toContain(lang === 'zh' ? '缺少实测明细' : 'Measurement details unavailable');
      expect(summarizeFinding(contrast, inputs[0])).toMatchObject(expected);
      const unknown = sparse.find(f => f.subject.id === 'unknown')!;
      expect(unknown.deltaPx).toBe(0);
      expect(unknown).not.toHaveProperty('spacingMetrics');
      const missing = { measurement: 'none', limitations: ['static-focus', 'unknown-clearance'] };
      expect(toReportFinding(unknown, inputs[1])).toMatchObject({ deltaPx: null, evidence: missing });
      expect(savedFocus.analysis.findings).toEqual(expect.arrayContaining([
        expect.objectContaining({ ...unknown, deltaPx: null, evidence: missing }),
        expect.objectContaining({ deltaPx: -3, evidence: missing }),
        expect.objectContaining({ rule: 'content-clipped-or-overflow', deltaPx: 15 }),
      ]));
      expect(html).toContain(lang === 'zh' ? '净距未知' : 'Clearance unknown');
      expect(html).toContain('<td class="mono">—</td>');
      expect(html).toContain('<td class="mono">-3px</td>');
      expect(html).not.toContain('<td class="mono">0px</td>');
      const reply = await handleMcpJsonRpc({
        jsonrpc: '2.0', method: 'tools/call', id: 1,
        params: { name: 'layout_probe_scan', arguments: { urls: ['https://example.org'], lang } },
      });
      const data = JSON.parse((reply?.result as { content: { text: string }[] }).content[0].text);
      expect(data.views[0].findings).toMatchObject([expected]);
      expect(data.views[1].findings).toEqual(expect.arrayContaining([
        expect.objectContaining({ subjectSelector: '#unknown', deltaPx: null, reviewStatus: 'unreviewed', evidence: missing }),
        expect.objectContaining({ subjectSelector: '#flush', deltaPx: -3, evidence: missing }),
      ]));
      expect(data.views[2].findings.find((f: { subjectSelector: string }) => f.subjectSelector === '#unknown')).toMatchObject({
        deltaPx: null, reviewStatus: 'unreviewed', evidence: { measurement: 'none' },
      });
      const cli = JSON.parse(await scanCli(inputs, lang, '--json'));
      for (const i of results.keys()) expect(cli.views[i].findings).toEqual(data.views[i].findings);
      const output = await scanCli(inputs, lang);
      expect(output).toContain(`${unknown.id} focus-ring-clipped (—)`);
      expect(output).toContain('focus-ring-clipped (-3px)');
      expect(output).toContain('low-contrast-text (-2.93)');
    } finally {
      scan.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.each(['zh', 'en'] as const)('keeps real zeros distinct from placeholders in %s', lang => {
    const view = fixture(lang);
    const focus = view.analysis.findings.find(f => f.subject.id === 'flush')!;
    const { spacingMetrics, ...sparse } = focus;
    expect(toReportFinding(sparse, view).deltaPx).toBe(-3);
    expect(toReportFinding({ ...sparse, deltaPx: 2 }, view).deltaPx).toBe(2);
    const measured = { ...focus, spacingMetrics: { ...spacingMetrics!, measuredPx: 3 }, deltaPx: 0 };
    const optical = { ...sparse, rule: 'content-clipped-or-overflow', axis: 'optical', deltaPx: 0 } as const;
    expect(toReportFinding({ ...optical, deltaPx: 2 }, view)).toMatchObject({
      deltaPx: 2, evidence: { measurement: 'none' },
    });
    const image = { ...optical, rule: 'image-aspect-distortion' } as const;
    const broken = { ...image, spacingMetrics: { kind: 'media', measuredPx: 0, expectedPx: 1 } } as const;
    const surface = { ...optical, rule: 'surface-boundary-invisible' } as const;
    for (const [finding, label] of [
      [measured, '0px'], [optical, '0px'], [surface, '0 (ΔL × 100)'], [image, '0%'], [broken, '—'],
    ] as const) {
      expect(summarizeFinding(finding, view).deltaPx).toBe(0);
      const html = buildHtmlReport([{ ...view, analysis: { ...view.analysis, findings: [finding] } }], { lang });
      expect(html).toContain(`<td class="mono">${label}</td>`);
    }
  });

  it('uses singular and plural line counts for wrap deltas', () => {
    const view = fixture('en');
    for (const [deltaPx, label] of [[1, '+1 line'], [2, '+2 lines']] as const) {
      const wrap = toReportFinding({ ...view.analysis.findings[0], rule: 'control-unexpected-wrap', deltaPx }, view);
      expect(describeFinding(wrap, 'en', 'px').delta).toBe(label);
      expect(describeFinding(wrap, 'zh', 'px').delta).toBe(`+${deltaPx} 行`);
    }
  });

  it('agrees across offline CLI, JSON file and mobile MCP without screenshots', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'caliper-cli-evidence-'));
    try {
      const treePath = join(dir, 'tree.xml');
      await writeFile(treePath, `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][400,800]">
        <node class="android.widget.Button" text="Go" clickable="true" bounds="[40,60][68,88]" />
      </node></hierarchy>`);
      const args = [resolve('node_modules/tsx/dist/cli.mjs'), resolve('src/interfaces/cli.ts'), 'mobile',
        '--tree', treePath, '--platform', 'android', '--density', '1', '--out', dir];
      const cli = (...extra: string[]) => execFileSync(process.execPath, [...args, ...extra], { cwd: dir, encoding: 'utf8' });
      const sdk = await scanMobileTarget({ platform: 'android', treePath, density: 1, lang: 'en' });
      const summary = JSON.parse(cli('--json', '--lang', 'en'));
      const [saved] = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8'));
      const reply = await handleMcpJsonRpc({
        jsonrpc: '2.0', method: 'tools/call', id: 2,
        params: { name: 'layout_probe_mobile_scan', arguments: { platform: 'android', treePath, density: 1, lang: 'en' } },
      });
      const mobile = JSON.parse((reply?.result as { content: { text: string }[] }).content[0].text);
      const expectedFinding = {
        rule: 'touch-target-too-small',
        deltaPx: -20,
        message: expect.stringContaining('28×28dp'),
        spacingMetrics: expect.objectContaining({
          kind: 'touch-target',
          expectedPx: 48,
          evidenceSource: 'accessibility-tree',
          unit: 'dp',
        }),
      };
      const expectedReportFinding = {
        ...expectedFinding,
        evidence: { measurement: 'geometry', limitations: ['no-saved-screenshot', 'layout-rect-fallback'] },
        reviewStatus: 'unreviewed',
      };
      expect(sdk.results[0].analysis.findings).toHaveLength(1);
      expect(sdk.results[0].analysis.findings[0].subject.hitRect).toBeUndefined();
      expect(sdk.results[0].analysis.findings[0].subject.boundsEvidence).toEqual({ layout: 'accessibility-tree' });
      expect(saved.analysis.findings[0].subject.hitRect).toBeUndefined();
      expect(saved.analysis.findings[0].subject.boundsEvidence).toEqual({ layout: 'accessibility-tree' });
      expect(sdk.results[0].analysis.findings[0]).toMatchObject(expectedFinding);
      expect(toReportFinding(sdk.results[0].analysis.findings[0], sdk.results[0])).toMatchObject(expectedReportFinding);
      expect(summary.totalFindings).toBeGreaterThan(0);
      expect(summary.totalFindings).toBe(saved.analysis.metrics.findingCount);
      expect(mobile.views[0].findings).toEqual(summary.views[0].findings);
      expect(summary.views[0].findings[0].spacingMetrics).not.toHaveProperty('measuredPx');
      expect(summary.views[0].findings[0]).toMatchObject(expectedReportFinding);
      expect(saved.analysis.findings[0]).toMatchObject(expectedReportFinding);
      expect(mobile.views[0].findings[0]).toMatchObject(expectedReportFinding);
      expect(cli('--lang', 'zh')).toContain('几何实测 · 证据来源：无障碍树 · 未保存对应截图 · 布局框回退，未实测触控热区 · 待人工复核');
      expect(cli('--lang', 'en')).toContain(
        'Geometry measured · Source: Accessibility tree · No screenshot saved for this finding · Layout bounds fallback, actual hit bounds unknown · Needs human review',
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 20_000);
});
