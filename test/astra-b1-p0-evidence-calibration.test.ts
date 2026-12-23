import { describe, expect, it } from 'vitest';
import { makeBoxRect } from '../src/core/geometry.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { createPixelImage } from '../src/core/png-codec.js';
import { buildOverlayDto, formatOverlayFindingBadge } from '../src/core/rails.js';
import { RULE_CATALOG } from '../src/core/rule-catalog.js';
import type { PageScanResult, VisualAtom } from '../src/core/types.js';
import { describeFinding, toReportFinding } from '../src/report/finding-evidence.js';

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

  it('uses the measured hit box for the threshold, message, badge and overlay', () => {
    const hitRect = makeBoxRect(114, 98, 154, 138);
    const analysis = analyzeAtomsAndOptical({ atoms: [{ ...button, hitRect }], viewport, platform: 'ios', lang });
    const finding = analysis.findings.find(f => f.rule === 'touch-target-too-small')!;
    expect(finding.message).toContain('40×40pt');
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

  it('labels layout fallback and distinguishes configured thresholds from recommendations', () => {
    for (const platform of ['ios', 'android'] as const) {
      const analysis = analyzeAtomsAndOptical({ atoms: [button], viewport, platform, lang });
      const finding = analysis.findings.find(f => f.rule === 'touch-target-too-small')!;
      const unit = platform === 'ios' ? 'pt' : 'dp';
      expect(formatOverlayFindingBadge(finding, unit)).toContain('32x32<');
      expect(finding.message).toContain(zh ? '布局框回退' : 'layout bounds fallback');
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
