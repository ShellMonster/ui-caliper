import { expect, it } from 'vitest';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import type { PageScanResult } from '../src/core/types/scan.js';
import { buildHtmlReport } from '../src/report/html-report.js';

const viewport = { id: '13inch', label: 'Test', width: 400, height: 300 } as const;
const page: PageScanResult = {
  url: 'about:blank', title: 'Test', viewport, scannedAt: '2026-12-01T00:00:00Z',
  analysis: analyzeAtomsAndOptical({ atoms: [], viewport }),
};

it.each([
  ['zh', '已跳过光学检测', '遮罩可能影响截图', '未能隔离其他图层'],
  ['en', 'Optical checks skipped', 'a backdrop may affect the screenshot', 'other layers could not be isolated'],
] as const)('explains each optical skip reason only on affected pages in %s', (lang, skipped, backdrop, failed) => {
  const html = buildHtmlReport([
    { ...page, opticalSkipReason: 'backdrop' },
    { ...page, opticalSkipReason: 'layer-isolation-failed' },
    page,
  ], { lang });
  const cards = html.split('<section class="card">').slice(1);
  expect(cards).toHaveLength(3);
  expect(cards[0]).toContain(skipped);
  expect(cards[0]).toContain(backdrop);
  expect(cards[0]).not.toContain(failed);
  expect(cards[1]).toContain(skipped);
  expect(cards[1]).toContain(failed);
  expect(cards[1]).not.toContain(backdrop);
  expect(cards[2]).not.toContain(skipped);
  expect(html).not.toMatch(/CSP|Content Security Policy|内容安全策略/i);
});
