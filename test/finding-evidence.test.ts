import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as web from '../src/adapters/web/browser.js';
import {
  analyzeAtomsAndOptical, buildHtmlReport, createPixelImage, handleMcpJsonRpc,
  toReportFinding, writeScanReportFiles,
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
    const view = { ...fixture(lang), analysis, screenshotPath: undefined };
    const contrast = analysis.findings.find(f => f.rule === 'low-contrast-text')!;
    expect(contrast?.opticalMetrics?.contrastRatio).toBeGreaterThan(1);
    expect(toReportFinding(contrast, view)).toMatchObject({
      evidence: { measurement: 'pixels', limitations: ['no-saved-screenshot'] }, reviewStatus: 'unreviewed',
    });
    const html = buildHtmlReport([view], { lang });
    expect(html).toContain(lang === 'zh' ? '像素实测' : 'Pixels measured');
    expect(html).toContain(`>${contrast.deltaPx}:1</td>`);
    expect(html).not.toContain(`>${contrast.deltaPx}px</td>`);
  });

  it('keeps unknown focus deltas out of web MCP summaries', async () => {
    const scan = vi.spyOn(web, 'scanUrls').mockResolvedValue({ results: [fixture('en')] });
    try {
      const reply = await handleMcpJsonRpc({
        jsonrpc: '2.0', method: 'tools/call', id: 1,
        params: { name: 'layout_probe_scan', arguments: { urls: ['https://example.org'], lang: 'en' } },
      });
      const data = JSON.parse((reply?.result as { content: { text: string }[] }).content[0].text);
      expect(data.views[0].findings.find((f: { subjectSelector: string }) => f.subjectSelector === '#unknown')).toMatchObject({
        deltaPx: null, reviewStatus: 'unreviewed', evidence: { measurement: 'none' },
      });
    } finally {
      scan.mockRestore();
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
      const summary = JSON.parse(cli('--json', '--lang', 'en'));
      const [saved] = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8'));
      const reply = await handleMcpJsonRpc({
        jsonrpc: '2.0', method: 'tools/call', id: 2,
        params: { name: 'layout_probe_mobile_scan', arguments: { platform: 'android', treePath, density: 1, lang: 'en' } },
      });
      const mobile = JSON.parse((reply?.result as { content: { text: string }[] }).content[0].text);
      expect(summary.totalFindings).toBeGreaterThan(0);
      expect(summary.totalFindings).toBe(saved.analysis.metrics.findingCount);
      expect(mobile.views[0].findings).toEqual(summary.views[0].findings);
      expect(summary.views[0].findings[0]).toMatchObject({
        evidence: { measurement: 'geometry', limitations: ['no-saved-screenshot'] }, reviewStatus: 'unreviewed',
      });
      expect(cli('--lang', 'zh')).toContain('几何实测 · 未保存对应截图 · 待人工复核');
      expect(cli('--lang', 'en')).toContain('Geometry measured · No screenshot saved for this finding · Needs human review');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
