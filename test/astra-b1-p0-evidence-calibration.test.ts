import { describe, expect, it } from 'vitest';
import { planFindingCrops } from '../src/core/crops.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { renderFindingCropPngFromImage } from '../src/core/offscreen-redline.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { createPixelImage, decodePng } from '../src/core/png-codec.js';
import { buildOverlayDto, formatOverlayFindingBadge } from '../src/core/rails/overlay-dto.js';
import { RULE_CATALOG } from '../src/core/rule-catalog.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { PageScanResult } from '../src/core/types/scan.js';
import { describeFinding, summarizeFinding, toReportFinding } from '../src/report/finding-evidence.js';
import { buildHtmlReport } from '../src/report/html-report.js';

const viewport = { id: 'phone', label: 'Phone', width: 390, height: 844 };
const button: VisualAtom = {
  id: 'buy', label: 'Buy', tag: 'button', kind: 'control', subKind: 'button',
  selector: '#buy', regionId: 'main', ancestorAtomIds: [], rect: makeBoxRect(120, 100, 152, 132),
};

function view(analysis: PageScanResult['analysis']): PageScanResult {
  return { analysis, viewport, url: 'ios://test', title: 'Test', scannedAt: '', screenshotPath: 'test.png' };
}

describe.each(['zh', 'en'] as const)('mobile measurement evidence (%s)', lang => {
  const zh = lang === 'zh';

  function touchRow(analysis: PageScanResult['analysis']) {
    const html = buildHtmlReport([view(analysis)], { lang });
    const row = html.match(/<tr>[\s\S]*?<\/tr>/g)?.find(tr => tr.includes('touch-target-too-small'));
    expect(row).toBeDefined();
    return row!;
  }

  it('uses the measured hit box for the threshold, message, badge and overlay', () => {
    const hitRect = makeBoxRect(114, 98, 154, 138);
    const analysis = analyzeAtomsAndOptical({ atoms: [{ ...button, hitRect }], viewport, platform: 'ios', lang });
    const finding = analysis.findings.find(f => f.rule === 'touch-target-too-small')!;
    expect(finding.message).toContain('40×40pt');
    expect(finding.spacingMetrics?.measuredPx).toBe(40);
    expect(touchRow(analysis)).toContain(zh ? '实测 40pt' : 'measured 40pt');
    expect(finding.message).toContain(zh ? '实测命中框' : 'measured hit bounds');
    expect(finding.message).toContain(zh ? '默认推荐' : 'default recommendation');
    expect(finding.message).toContain('44×44pt');
    expect(finding.message).toContain('28×28pt');
    expect(formatOverlayFindingBadge(finding, 'pt')).toBe(`${finding.id} 40x40<44pt`);
    expect(buildOverlayDto(analysis, [finding], 'pt').findings[0].subjectRect).toEqual(hitRect);
    const report = toReportFinding(finding, view(analysis));
    expect(report.evidence.limitations).toEqual([]);
    expect(describeFinding(report, lang, 'pt').basis).toContain(zh ? '实测命中框' : 'Measured hit bounds');

    const pass = analyzeAtomsAndOptical({
      atoms: [{ ...button, hitRect: makeBoxRect(114, 94, 158, 138) }], viewport, platform: 'ios', lang,
    });
    expect(pass.findings.some(f => f.rule === 'touch-target-too-small')).toBe(false);
  });

  it('keeps inferred hit bounds distinct from measurements and layout fallback', () => {
    const hitRect = makeBoxRect(116, 96, 156, 136);
    const analysis = analyzeAtomsAndOptical({
      atoms: [{ ...button, hitRect, boundsEvidence: { hit: 'heuristic-default' } }],
      viewport, platform: 'ios', lang,
    });
    const finding = analysis.findings.find(f => f.rule === 'touch-target-too-small')!;
    const report = toReportFinding(finding, view(analysis));
    expect(report.evidence).toEqual({ measurement: 'none', limitations: [] });
    expect(report.spacingMetrics).toMatchObject({ expectedPx: 44, evidenceSource: 'heuristic-default', isInferred: true });
    const row = touchRow(analysis);
    expect(row).toContain('40×40pt');
    expect(row).toContain('-4pt');
    expect(row).not.toMatch(/实测\s*\d|\bmeasured\b/i);
    expect(report.spacingMetrics).not.toHaveProperty('measuredPx');
    expect(summarizeFinding(finding, view(analysis)).subjectRect).toEqual(hitRect);
    for (const text of [finding.message, describeFinding(report, lang, 'pt').basis, row]) {
      expect(text.toLowerCase()).toContain(zh ? '估算命中框' : 'estimated hit bounds');
      expect(text).not.toMatch(/实测命中框|布局框回退|measured hit bounds|layout bounds fallback/i);
    }
  });

  it('labels layout fallback and distinguishes configured thresholds from recommendations', () => {
    for (const platform of ['ios', 'android'] as const) {
      const analysis = analyzeAtomsAndOptical({ atoms: [button], viewport, platform, lang });
      const finding = analysis.findings.find(f => f.rule === 'touch-target-too-small')!;
      const unit = platform === 'ios' ? 'pt' : 'dp';
      expect(formatOverlayFindingBadge(finding, unit)).toContain('32x32<');
      expect(finding.message).toContain(zh ? '布局框回退' : 'layout bounds fallback');
      const row = touchRow(analysis);
      expect(row).toContain(zh ? '布局框回退' : 'Layout bounds fallback');
      expect(row).toContain(`32×32${unit}`);
      expect(row).not.toMatch(/实测\s*\d|measured\s+\d/i);
      expect(finding.spacingMetrics).not.toHaveProperty('measuredPx');
      if (platform === 'android') expect(finding.message).toContain(zh ? '建议 48×48dp' : 'recommended 48×48dp');
      const report = toReportFinding(finding, view(analysis));
      expect(report.evidence.limitations).toContain('layout-rect-fallback');
      expect(describeFinding(report, lang, unit).basis).toContain(zh ? '布局框回退' : 'Layout bounds fallback');
    }
    const custom = analyzeAtomsAndOptical({
      atoms: [button], viewport, platform: 'ios', lang, spacingOptions: { minTouchTargetPx: 36 },
    });
    const message = custom.findings.find(f => f.rule === 'touch-target-too-small')!.message;
    expect(message).toContain('36×36pt');
    expect(message).not.toContain('HIG');
  });

  it('labels each violating edge independently of the mixed frame status', () => {
    const analysis = analyzeAtomsAndOptical({
      atoms: [{ ...button, rect: makeBoxRect(5, 5, 385, 839) }], viewport, platform: 'ios', lang,
      snapshotSafeArea: {
        source: 'heuristic-default', insets: { top: 47, bottom: 34, left: 20, right: 20 },
        edgeSources: { top: 'window-insets', left: 'accessibility-tree', right: 'window-insets' },
      },
      spacingOptions: { safeAreaInsets: { right: 30 } },
    });
    expect(analysis.coverage?.safeArea).toMatchObject({
      status: 'mixed', top: { confirmed: true }, bottom: { confirmed: false },
      left: { confirmed: true }, right: { confirmed: true, inset: 30 },
    });
    const safe = analysis.findings.filter(f => f.rule === 'safe-area-violation');
    expect(safe).toHaveLength(4);
    for (const [direction, source, label] of [
      ['top', 'window-insets', zh ? '窗口' : 'window insets'],
      ['bottom', 'heuristic-default', zh ? '估算安全区，请结合真机实测 inset 复核' : 'device insets'],
      ['left', 'accessibility-tree', zh ? '无障碍树' : 'accessibility tree'],
      ['right', 'explicit-config', zh ? '显式配置' : 'explicit config'],
    ]) {
      const f = safe.find(item => item.spacingMetrics?.direction === direction)!;
      const inferred = source === 'heuristic-default';
      expect(f.severity).toBe('error');
      expect(f.spacingMetrics).toMatchObject({ evidenceSource: source, isInferred: inferred });
      const report = toReportFinding(f, view(analysis));
      expect(report.evidence.limitations).toEqual(inferred ? ['inferred-safe-area'] : []);
      for (const text of [f.message, describeFinding(report, lang, 'pt').basis]) {
        expect(text.toLowerCase()).toContain(label);
        expect(text.includes(zh ? '估算' : 'estimated')).toBe(inferred);
      }
    }
  });
});

describe('touch target crop visibility', () => {
  const hitRect = makeBoxRect(120, 700, 152, 740);
  const outside = makeBoxRect(120, 900, 152, 940);

  it('includes the painted hit bounds at the far end of a tall layout box', () => {
    const analysis = analyzeAtomsAndOptical({
      atoms: [{ ...button, rect: makeBoxRect(120, 100, 152, 740), hitRect }], viewport, platform: 'ios',
    });
    const findings = analysis.findings.filter(f => f.rule === 'touch-target-too-small');
    const [{ clip }] = planFindingCrops(findings, viewport);
    expect(clip.y).toBeLessThanOrEqual(hitRect.top);
    expect(clip.y + clip.height).toBeGreaterThanOrEqual(hitRect.bottom);
    const dto = buildOverlayDto(analysis, findings, 'pt');
    expect(dto.findings[0]).toMatchObject({ subjectRect: hitRect, anchorRect: hitRect });
    const source = createPixelImage(viewport.width, viewport.height, [255, 255, 255, 255]);
    const crop = decodePng(renderFindingCropPngFromImage(source, dto, clip));
    const center = ((hitRect.midY - clip.y) * crop.width + hitRect.midX - clip.x) * 4;
    expect(crop.data[center]).toBeGreaterThan(crop.data[center + 2]);
  });

  it.each([
    [outside, hitRect, true], [hitRect, outside, false],
    [hitRect, undefined, true], [outside, undefined, false],
  ] as const)('uses effective bounds for both crop and report visibility %#', (rect, hit, visible) => {
    const analysis = analyzeAtomsAndOptical({ atoms: [{ ...button, rect, hitRect: hit }], viewport, platform: 'ios' });
    const finding = analysis.findings.find(f => f.rule === 'touch-target-too-small')!;
    expect(planFindingCrops([finding], viewport)).toHaveLength(visible ? 1 : 0);
    expect(toReportFinding(finding, view(analysis)).evidence.limitations.includes('offscreen-subject')).toBe(!visible);
  });
});

describe('contrast on the same 3.5:1 pixel sample', () => {
  const image = createPixelImage(240, 200, [255, 255, 255, 255]);
  for (let y = 80; y < 120; y++) {
    for (let x = 60; x < 180; x++) {
      const gray = y >= 94 && y < 106 && x >= 90 && x < 150 ? 255 : 137;
      image.data.set([gray, gray, gray, 255], (y * image.width + x) * 4);
    }
  }

  it.each([
    ['web', 20, 400, false], ['web', 24, 400, true],
    ['web', 19, 700, true], ['web', 19, 699, false],
    ['web', 18.66, 700, false], ['web', 14 * 96 / 72, 700, true],
    ['ios', 18, 400, true], ['macos', 18, 400, true], ['android', 18, 400, true],
    ['ios', 14, 700, true], ['android', 14, 400, false],
  ] as const)('%s size %d weight %d passes = %s', (platform, fontSizePx, fontWeight, passes) => {
    const analysis = analyzeAtomsAndOptical({
      atoms: [{ ...button, rect: makeBoxRect(60, 80, 180, 120), subKind: 'pill',
        isPillCandidate: true, text: 'Buy', fontSizePx, fontWeight }],
      platform, viewport: { width: 240, height: 200 }, decodedScreenshot: image, stats: { probedOpticalAtomIds: ['buy'] },
    });
    expect(analysis.coverage?.optical.contrastPassedAtomIds).toEqual(passes ? ['buy'] : []);
    const warnings = analysis.findings.filter(f => f.rule === 'low-contrast-text');
    expect(warnings).toHaveLength(passes ? 0 : 1);
    if (!passes) expect(warnings[0]).toMatchObject({ opticalMetrics: { contrastRatio: 3.5 }, deltaPx: -1 });
  });
});

it('uses the strongest failing peak without color consensus but never infers a pass', () => {
  const sample = (dark: number, fontSizePx: number) => {
    const image = createPixelImage(240, 200, [230, 230, 230, 255]);
    // Two pixels per bin. Only 17 of 28 bins reach full ink, the others
    // simulate thinner strokes blended with the white background.
    for (let y = 80; y < 120; y++) {
      for (let x = 60; x < 180; x++) {
        const ink = y >= 94 && y < 106 && x >= 92 && x < 148;
        const gray = !ink ? 255 : x < 126 ? dark : dark + 40;
        image.data.set([gray, gray, gray, 255], (y * image.width + x) * 4);
      }
    }
    const analysis = analyzeAtomsAndOptical({
      atoms: [{ ...button, rect: makeBoxRect(60, 80, 180, 120), isPillCandidate: true, text: '下一步', fontSizePx }],
      viewport: { width: 240, height: 200 }, decodedScreenshot: image, stats: { probedOpticalAtomIds: ['buy'] },
    });
    expect(analysis.coverage?.optical.evaluated).toBe(1);
    expect(analysis.coverage?.optical.contrastPassedAtomIds).toEqual([]);
    return analysis.findings.filter(f => f.rule === 'low-contrast-text').map(f => f.opticalMetrics?.contrastRatio);
  };
  expect(sample(136, 11)).toEqual([3.54]);
  expect(sample(136, 24)).toEqual([]); // 3.54 clears the large-text threshold, but weaker bins do not.
  expect(sample(170, 24)).toEqual([2.32]);
});

it('keeps the stretch rule desktop-only in both the catalog and runtime', () => {
  const rule = 'responsive-stretch-overflow';
  const active = (['web', 'macos', 'ios', 'android'] as const).filter(platform =>
    analyzeAtomsAndOptical({
      atoms: [{ ...button, subKind: 'field', rect: makeBoxRect(100, 100, 1600, 144) }],
      viewport: { width: 1800, height: 900 }, platform,
    }).findings.some(f => f.rule === rule));
  expect(active).toEqual(['web', 'macos']);
  expect(RULE_CATALOG[rule].applicablePlatforms).toEqual(active);
});
