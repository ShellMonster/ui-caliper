import { afterAll, describe, expect, it } from 'vitest';
import type { ViewportPreset } from '../../../src/core/types/base.js';
import {
  closeSharedBrowser,
  getWorkerBrowserLaunchCount,
  MICRO_FONT_BYTE_LENGTH,
  MICRO_FONT_FAMILY,
  runBatchStaticCases,
  setDeterministicHtml,
  verifyMicroFontMetrics,
  withIsolatedPage,
} from './index.js';

const DESKTOP_VP: ViewportPreset = {
  id: 'pool-desktop',
  label: 'Pool Desktop 1280x800',
  width: 1280,
  height: 800,
};

afterAll(async () => {
  await closeSharedBrowser();
});

describe('Worker-level shared Chromium pool & offline micro-font', () => {
  it('embeds an offline deterministic WOFF2 micro-font strictly under 25 KB covering all required glyph classes', async () => {
    expect(MICRO_FONT_BYTE_LENGTH).toBeGreaterThan(500);
    expect(MICRO_FONT_BYTE_LENGTH).toBeLessThan(25 * 1024);

    await withIsolatedPage({ viewport: { width: 800, height: 400 } }, async (page) => {
      const check = await setDeterministicHtml(
        page,
        `<main style="padding:24px;">
          <p id="sample-upper">HELO</p>
          <p id="sample-x">xoe</p>
          <p id="sample-desc">gjpqy</p>
          <p id="sample-num">0123456789.,€v</p>
          <p id="sample-closed">O8B0</p>
          <p id="sample-cjk">中文测试确定取消</p>
        </main>`,
      );
      expect(check).toBeDefined();
      expect(check!.loaded).toBe(true);
      expect(check!.nonDegenerate).toBe(true);
      expect(check!.sampleWidths.upperFlatTop).toBeGreaterThan(30);
      expect(check!.sampleWidths.lowerXHeight).toBeGreaterThan(20);
      expect(check!.sampleWidths.descenders).toBeGreaterThan(35);
      expect(check!.sampleWidths.digitsAndPunct).toBeGreaterThan(80);
      expect(check!.sampleWidths.closedCounters).toBeGreaterThan(30);
      expect(check!.sampleWidths.cjk).toBeGreaterThan(150);

      const recheck = await verifyMicroFontMetrics(page);
      expect(recheck.sampleWidths).toEqual(check!.sampleWidths);

      const computedFamily = await page.evaluate(
        () => getComputedStyle(document.getElementById('sample-upper')!).fontFamily,
      );
      expect(computedFamily).toContain(MICRO_FONT_FAMILY);
    });
  });

  it('aborts and fails fast when a page attempts any external network request (CDN font or image)', async () => {
    let thrown: unknown;
    try {
      await withIsolatedPage({ viewport: { width: 640, height: 400 } }, async (page) => {
        await setDeterministicHtml(
          page,
          `<main><img src="https://cdn.example.invalid/logo.png" alt="ext" width="40" height="40" /></main>`,
        );
      });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toContain('Zero-external-network guard blocked');
    expect((thrown as Error).message).toContain('https://cdn.example.invalid/logo.png');
  });

  it('isolates multi-section static batch cases via rootSelector while launching Chromium only once per worker', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'clean-row',
          html: `
            <div style="padding:32px;display:flex;gap:16px;">
              <button id="b-a" style="width:120px;height:36px;background:#1e293b;color:#fff;border:0;border-radius:6px;">Save</button>
              <button id="b-b" style="width:120px;height:36px;background:#1e293b;color:#fff;border:0;border-radius:6px;">Cancel</button>
            </div>`,
        },
        {
          id: 'drift-row',
          html: `
            <div style="padding:32px;display:flex;gap:16px;align-items:flex-start;">
              <button id="d-a" style="width:120px;height:36px;background:#1e293b;color:#fff;border:0;border-radius:6px;">Save</button>
              <button id="d-b" style="width:120px;height:36px;margin-top:4px;background:#1e293b;color:#fff;border:0;border-radius:6px;">Cancel</button>
            </div>`,
        },
      ],
      {
        viewport: DESKTOP_VP,
        mode: 'sections',
        analyzeOptions: { checkPillOptical: false },
      },
    );

    const cleanView = results.get('clean-row');
    const driftView = results.get('drift-row');
    expect(cleanView).toBeDefined();
    expect(driftView).toBeDefined();
    expect(cleanView!.analysis.metrics.totalAtoms).toBe(2);
    expect(cleanView!.analysis.findings.filter((f) => f.rule === 'y-rail-row-misalign')).toHaveLength(0);
    expect(driftView!.analysis.metrics.totalAtoms).toBe(2);
    const misalign = driftView!.analysis.findings.find((f) => f.rule === 'y-rail-row-misalign');
    expect(misalign).toBeDefined();
    expect(Math.abs(misalign!.deltaPx)).toBeCloseTo(4, 1);

    // Crucial worker-pool invariant: single Chromium launch across all tests in this worker.
    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});
