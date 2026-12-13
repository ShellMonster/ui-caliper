import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical, buildOverlayDto, createPixelImage, drawRedlineOnPixelImage,
  renderRailCanvasOverlayInBrowser, toReportFinding, writeScanReportFiles,
  type LayoutFinding, type PageScanResult, type ReportFinding, type ReportLang,
} from '../src/index.js';
import { describeFinding, summarizeFinding } from '../src/report/finding-evidence.js';

const viewport = { id: 'test', label: 'Test', width: 400, height: 200 };

// A 2x frame with a blue icon, dark text and a half-covered edge pixel on overlapping rows.
function scan(gap: number, lang: ReportLang): PageScanResult {
  const image = createPixelImage(800, 400, [255, 255, 255, 255]);
  function block(left: number, width: number, height: number, color: number[]) {
    for (let y = 160 - height; y < 160 + height; y++) {
      for (let x = left * 2; x < (left + width) * 2; x++) image.data.set(color, (y * 800 + x) * 4);
    }
    return { left, width, height, right: left + width, top: 80 - height / 2, bottom: 80 + height / 2,
      midX: left + width / 2, midY: 80 };
  }
  const rect = block(40, 100, 32, [225, 225, 225]);
  const icon = block(52, 16, 16, [0, 116, 230]);
  const text = block(icon.right + gap, 56, 10, [26, 30, 36]);
  if (gap < 0) block(text.left, 0.5, 10, [13, 73, 133]);
  const analysis = analyzeAtomsAndOptical({
    viewport, lang, scaleFactor: 2, decodedScreenshot: image,
    atoms: [{
      id: 'select', kind: 'control', subKind: 'button', tag: 'button', label: 'Select', text: 'Select',
      selector: 'button', regionId: 'toolbar', ancestorAtomIds: [], hasLeadingIcon: true, rect,
      iconTextHint: { icon, text: { ...text, top: 72, bottom: 88, height: 16 }, textColor: [26, 30, 36] },
    }],
  });
  return { url: 'about:blank', title: 'Test', scannedAt: '2026-12-13T00:00:00Z', viewport, analysis };
}

const contact = (f: LayoutFinding | ReportFinding) => f.rule === 'icon-text-contact';

describe('icon contact evidence', () => {
  it.each([
    [-2.5, 0, 'pixel-estimate'],
    [0, -2.5, 'pixels'],
  ] as const)('uses the same-row gap %s when the SDK supplies a conflicting delta of %s', (gap, deltaPx, measurement) => {
    const view = scan(gap, 'en');
    const raw = { ...view.analysis.findings.find(contact)!, deltaPx };
    const report = toReportFinding(raw, view);
    const expected = { deltaPx: gap, evidence: { measurement } };
    expect(report).toMatchObject(expected);
    expect(summarizeFinding(raw, view)).toMatchObject(expected);
    expect(describeFinding(report, 'en', 'px')).toMatchObject({
      basis: expect.stringContaining(`Same-row icon and text gap ${gap}px`), delta: `${gap}px`,
    });
    expect(raw.deltaPx).toBe(deltaPx);
  });

  it('never substitutes a nonzero SDK delta for an absent or non-finite contact gap', () => {
    const view = scan(-2.5, 'en');
    const f = view.analysis.findings.find(contact)!;
    for (const opticalMetrics of [undefined, ...[undefined, NaN, Infinity, -Infinity].map(
      iconTextRowGap => ({ ...f.opticalMetrics!, iconTextRowGap }),
    )]) {
      const report = toReportFinding({ ...f, opticalMetrics }, view);
      expect(report).toMatchObject({
        deltaPx: null, evidence: { measurement: 'none', limitations: ['no-saved-screenshot', 'unknown-clearance'] },
      });
      expect(describeFinding(report, 'en', 'px').delta).toBe('—');
    }
  });

  it.each(['zh', 'en'] as const)('keeps estimated overlap separate from touch and unknown in %s', async lang => {
    const overlap = scan(-2.5, lang);
    const touch = scan(0, lang);
    expect(scan(1, lang).analysis.findings.some(contact)).toBe(false);
    const f = overlap.analysis.findings.find(contact)!;
    expect(f).toMatchObject({ deltaPx: -2.5, opticalMetrics: { iconTextRowGap: -2.5 } });
    const unknown = { ...f, message: '', deltaPx: 0, opticalMetrics: { ...f.opticalMetrics!, iconTextRowGap: undefined } };
    const views = [overlap, touch, { ...overlap, analysis: { ...overlap.analysis, findings: [unknown] } }];
    const dir = await mkdtemp(join(tmpdir(), 'contact-report-'));
    try {
      const files = await writeScanReportFiles(views, dir, { lang });
      expect(files.errors).toEqual([]);
      const saved: { analysis: { findings: ReportFinding[] } }[] = JSON.parse(await readFile(files.reportJsonPath!, 'utf8'));
      const html = await readFile(files.reportHtmlPath!, 'utf8');
      const rows = html.split('<tr>').filter(row => row.includes('>icon-text-contact<')).map(row => row.split('</tr>')[0]);
      expect(rows).toHaveLength(3);
      const expected = [
        [-2.5, 'pixel-estimate', ['no-saved-screenshot', 'unverified-icon-overlap']],
        [0, 'pixels', ['no-saved-screenshot']],
        [null, 'none', ['no-saved-screenshot', 'unknown-clearance']],
      ] as const;
      for (const [i, view] of views.entries()) {
        const raw = view.analysis.findings.find(contact)!;
        const result = saved[i].analysis.findings.find(contact)!;
        const [deltaPx, measurement, limitations] = expected[i];
        const facts = { deltaPx, evidence: { measurement, limitations }, reviewStatus: 'unreviewed' };
        expect(result).toMatchObject(facts);
        expect(summarizeFinding(raw, view)).toMatchObject(facts);
        const { basis, delta } = describeFinding(result, lang, 'px');
        expect(rows[i]).toContain(basis);
        expect(rows[i]).toContain(`<td class="mono">${delta}</td>`);
        expect(rows[i]).not.toMatch(/上留白|optical: T:/);
      }
      expect(rows[0]).toContain(lang === 'zh' ? '单帧像素估计' : 'Single-frame pixel estimate');
      expect(rows[0]).toContain('-2.5px');
      expect(rows[0]).not.toMatch(/像素实测|Pixels measured/);
      expect(rows[1]).toContain(lang === 'zh' ? '图文同行净距 0px' : 'Same-row icon and text gap 0px');
      expect(rows[2]).toContain(lang === 'zh' ? '净距未知' : 'Clearance unknown');
      expect(rows[2]).toContain('>—</td>');
      expect(rows[2]).not.toContain('0px');
      expect(toReportFinding({ ...f, rule: 'pill-text-horizontal-asymmetry' }, overlap).evidence)
        .toEqual({ measurement: 'pixels', limitations: ['no-saved-screenshot'] });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

it('draws contact badges without vertical padding rulers on Web and offline', async () => {
  const { analysis } = scan(-2.5, 'en');
  const f = analysis.findings.find(contact)!;
  const om = f.opticalMetrics!;
  const blank = createPixelImage(viewport.width, viewport.height, [255, 255, 255, 255]);
  const options = { showHud: false };
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, offline: true });
    await page.evaluate(() => {
      const draw = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (label, x, y) {
        document.title = label;
        draw.call(this, label, x, y);
      };
    });
    const vertical = { ...f, rule: 'pill-text-vertical-asymmetry', deltaPx: 0 } as const;
    const cases: [LayoutFinding, string][] = [
      [f, 'icon-gap est:-2.5px'],
      [{ ...f, opticalMetrics: { ...om, unit: 'pt' } }, 'icon-gap est:-2.5pt'],
      [{ ...f, deltaPx: 0, opticalMetrics: { ...om, unit: 'dp', iconTextRowGap: 0 } }, 'icon-touch:0dp'],
      [{ ...f, deltaPx: 0, opticalMetrics: { ...om, iconTextRowGap: undefined } }, 'icon-gap unknown'],
      [{ ...f, deltaPx: 0, opticalMetrics: undefined }, 'icon-gap unknown'],
      [vertical, `T:${om.topGap} B:${om.bottomGap}px (0px)`],
    ];
    const x = Math.round(om.inkRect.midX);
    const ys = [om.pillRect.top + 4, om.pillRect.bottom - 4];
    for (const [finding, badge] of cases) {
      const dto = buildOverlayDto(analysis, [finding]);
      const label = `${finding.id} ${badge}`;
      await page.evaluate(renderRailCanvasOverlayInBrowser, { dto, options });
      expect(await page.title()).toBe(label);
      const strokes = await page.evaluate(({ x, ys }) => {
        const ctx = document.querySelector('canvas')!.getContext('2d')!;
        return ys.map(y => ctx.getImageData(x, y, 1, 1).data[3] > 128);
      }, { x, ys });
      expect(strokes).toEqual([!contact(finding), !contact(finding)]);

      const image = drawRedlineOnPixelImage(blank, dto, options);
      const colors = ys.map(y => Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 3)));
      if (contact(finding)) expect(colors).toEqual([colors[0], colors[0]]);
      else expect(colors).toEqual([[14, 165, 233], [217, 119, 6]]);

      // Render the expected text as an ID to compare all 5x7 glyphs without copying the font.
      const reference = drawRedlineOnPixelImage(blank, buildOverlayDto(analysis, [{ ...vertical, id: label }]), options);
      const left = om.pillRect.left;
      const top = om.pillRect.top - 17;
      const width = 10 + label.length * 6 - 1;
      for (let y = top; y < top + 13; y++) {
        const start = (y * image.width + left) * 4;
        const end = start + width * 4;
        expect(image.data.slice(start, end)).toEqual(reference.data.slice(start, end));
        expect(image.data[end + 1]).toBe(255);
      }
    }
  } finally {
    await browser.close();
  }
});
