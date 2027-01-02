import { afterAll, describe, expect, it } from 'vitest';
import { analyzeOpenPage } from '../../../src/adapters/web/browser.js';
import type { ViewportPreset } from '../../../src/core/types/base.js';
import type { GuidelineItem } from '../../../src/core/types/l1/guideline.js';
import {
  closeSharedBrowser,
  getWorkerBrowserLaunchCount,
  setDeterministicHtml,
  withIsolatedPage,
} from '../../kit/browser-pool/index.js';
import { expectTierIsolation } from '../../kit/contracts/index.js';

const VP: ViewportPreset = {
  id: 'l1-desktop',
  label: 'L1 Desktop 1200x760',
  width: 1200,
  height: 760,
};

const BASE_CSS = '* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #ffffff; color: #0f172a; padding: 32px; }';

afterAll(async () => {
  await closeSharedBrowser();
});

describe('L1 Chromium E2E (RealChr=0 Closure): #056 web-minimum-readable-font-size & #061 inline-control-visual-height-range', () => {
  it('#056 web-minimum-readable-font-size: CJK 11/12px & Latin 10/11px knife-edges, code/sup/footnote exemptions, and strict L0 tier isolation', async () => {
    await withIsolatedPage({ viewport: { width: VP.width, height: VP.height } }, async (page) => {
      await setDeterministicHtml(
        page,
        `<main>
          <article id="typo-card" style="width:760px;padding:24px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;">
            <h1 style="font-size:24px;line-height:32px;margin-bottom:16px;">可读字号实测标题</h1>
            <p id="cjk-11" style="font-size:11px;line-height:18px;margin-bottom:12px;">中文正文测试字号低于十二像素应当给出参考提示信息。</p>
            <p id="cjk-12" style="font-size:12px;line-height:20px;margin-bottom:12px;">中文正文测试字号恰好十二像素满足可读下限要求。</p>
            <p id="latin-10" style="font-size:10px;line-height:16px;margin-bottom:12px;">Latin body paragraph rendered at ten pixels falls below readable floor.</p>
            <p id="latin-11" style="font-size:11px;line-height:18px;margin-bottom:12px;">Latin body paragraph rendered at eleven pixels meets readable floor.</p>
            <p id="normal-with-exempt" style="font-size:14px;line-height:22px;margin-bottom:12px;">
              Inline formula reference <code id="inline-code" style="font-size:9px;">x=1</code> and citation <sup id="inline-sup" style="font-size:9px;">[1]</sup> stay readable.
            </p>
            <small id="footnote-note" role="note" class="footnote" style="display:block;font-size:9px;line-height:14px;">Footnote disclaimer text.</small>
          </article>
        </main>`,
        { extraCss: BASE_CSS, lang: 'zh-CN' },
      );

      const baseView = await analyzeOpenPage(page, VP, {
        checkPillOptical: false,
        analyzerOptions: { guidelines: 'off' },
      });
      const l1View = await analyzeOpenPage(page, VP, {
        checkPillOptical: false,
        analyzerOptions: { guidelines: 'auto' },
      });

      // Tier isolation invariant: enabling L1 must NOT mutate L0 findings, count, or gridScore.
      expectTierIsolation(baseView.analysis, l1View.analysis, {
        requirePopulatedChannels: ['guidelines'],
      });

      const guidelines = l1View.analysis.guidelines!;
      expect(guidelines.state).toBe('measured');
      expect(guidelines.profile).toBe('web-wcag');

      type TypographyGuidelineItem = Extract<GuidelineItem, { readonly reference: 'typography' }>;
      const minFontItems = guidelines.items.filter(
        (item): item is TypographyGuidelineItem =>
          'reference' in item &&
          item.reference === 'typography' &&
          item.id === 'web-minimum-readable-font-size',
      );
      const flaggedSelectors = minFontItems.flatMap((item) => item.selectors ?? []);

      // Positive knife-edges: CJK 11px (<12) and Latin 10px (<11) MUST be flagged
      expect(flaggedSelectors.some((s) => s.includes('#cjk-11'))).toBe(true);
      expect(flaggedSelectors.some((s) => s.includes('#latin-10'))).toBe(true);

      const cjkItem = minFontItems.find((i) => i.selectors?.some((s) => s.includes('#cjk-11')))!;
      expect(cjkItem.level).toBe('info');
      expect(cjkItem.autoFix).toBe(false);
      expect(cjkItem.affectsScore).toBe(false);
      expect(cjkItem.affectsGate).toBe(false);
      expect(cjkItem.referenceValue).toBe(12);
      expect(cjkItem.measured).toMatchObject({ fontSize: 11, script: 'cjk' });

      const latinItem = minFontItems.find((i) => i.selectors?.some((s) => s.includes('#latin-10')))!;
      expect(latinItem.referenceValue).toBe(11);
      expect(latinItem.measured).toMatchObject({ fontSize: 10 });

      // Negative knife-edges & exemptions: CJK 12px, Latin 11px, <code>, <sup>, footnote MUST NOT be flagged
      expect(flaggedSelectors.some((s) => s.includes('#cjk-12'))).toBe(false);
      expect(flaggedSelectors.some((s) => s.includes('#latin-11'))).toBe(false);
      expect(flaggedSelectors.some((s) => s.includes('#inline-code'))).toBe(false);
      expect(flaggedSelectors.some((s) => s.includes('#inline-sup'))).toBe(false);
      expect(flaggedSelectors.some((s) => s.includes('#footnote-note'))).toBe(false);
    });
  });

  it('#061 inline-control-visual-height-range: 52px bloated solid box TP vs 40px knife-edge & transparent 44px hit-wrapper over 32px painted pill 0 FP', async () => {
    await withIsolatedPage({ viewport: { width: VP.width, height: VP.height } }, async (page) => {
      await setDeterministicHtml(
        page,
        `<main>
          <div style="display:flex;gap:24px;align-items:center;">
            <button id="bloated-btn" style="width:140px;height:52px;background:#0f172a;color:#ffffff;border:0;border-radius:8px;font-size:13px;line-height:18px;">Submit</button>
            <button id="knife-40-btn" style="width:140px;height:40px;background:#0f172a;color:#ffffff;border:0;border-radius:8px;font-size:13px;line-height:18px;">Filter</button>
            <button id="expanded-hit-btn" style="position:relative;display:inline-flex;align-items:center;justify-content:center;width:140px;height:44px;padding:6px 0;background:transparent;border:0;">
              <span style="display:inline-flex;align-items:center;justify-content:center;width:132px;height:32px;background:#1e293b;color:#ffffff;border-radius:6px;font-size:13px;line-height:16px;">Compact</span>
            </button>
          </div>
        </main>`,
        {
          extraCss: `${BASE_CSS}
            #expanded-hit-btn::after {
              content: '';
              position: absolute;
              inset: 0;
              pointer-events: auto;
            }`,
        },
      );

      const baseView = await analyzeOpenPage(page, VP, {
        checkPillOptical: false,
        analyzerOptions: { guidelines: 'off' },
      });
      const l1View = await analyzeOpenPage(page, VP, {
        checkPillOptical: false,
        analyzerOptions: { guidelines: 'auto' },
      });

      expectTierIsolation(baseView.analysis, l1View.analysis, {
        requirePopulatedChannels: ['guidelines'],
      });

      const guidelines = l1View.analysis.guidelines!;
      expect(guidelines.state).toBe('measured');

      type ControlHeightGuidelineItem = Extract<
        GuidelineItem,
        { readonly reference: 'controlHeight' }
      >;
      const heightItems = guidelines.items.filter(
        (item): item is ControlHeightGuidelineItem =>
          'reference' in item &&
          item.reference === 'controlHeight' &&
          item.id === 'inline-control-visual-height-range',
      );
      const flaggedSelectors = heightItems.flatMap((i) => i.selectors ?? []);

      // Positive TP: 52px visible solid box with 13px text exceeds Web compact max (40px)
      expect(flaggedSelectors.some((s) => s.includes('#bloated-btn'))).toBe(true);
      const bloatItem = heightItems.find((i) => i.selectors?.some((s) => s.includes('#bloated-btn')))!;
      expect(bloatItem.level).toBe('info');
      expect(bloatItem.autoFix).toBe(false);
      expect(bloatItem.affectsScore).toBe(false);
      expect(bloatItem.affectsGate).toBe(false);
      expect(bloatItem.referenceValue).toBe(40);
      expect(bloatItem.measured).toMatchObject({ visualHeight: 52, fontSize: 13 });

      // Knife-edge negative: 40px exactly equals Web maxCompact (40px) => 0 FP
      expect(flaggedSelectors.some((s) => s.includes('#knife-40-btn'))).toBe(false);

      // Hard-Negative: 44px transparent hit wrapper around a 32px visible painted pill => 0 FP
      expect(flaggedSelectors.some((s) => s.includes('#expanded-hit-btn'))).toBe(false);
    });

    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});
