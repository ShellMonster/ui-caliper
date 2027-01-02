import { afterAll, describe, expect, it } from 'vitest';
import { analyzeOpenPage } from '../../../src/adapters/web/browser.js';
import { runOverlayScrollLockShiftProbe } from '../../../src/adapters/web/dynamic/lock-shift.js';
import { CSS_ROOT_CAUSE_PATTERNS, ROOT_CAUSE_CATALOG } from '../../../src/core/attribution/catalog.js';
import { compareCandidates, type AttributionCandidate } from '../../../src/core/attribution/patterns.js';
import { resolveCause } from '../../../src/core/attribution/resolve.js';
import { createPixelImage, encodePng } from '../../../src/core/png-codec.js';
import type { ViewportPreset } from '../../../src/core/types/base.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import {
  closeSharedBrowser,
  getWorkerBrowserLaunchCount,
  runBatchStaticCases,
  setDeterministicHtml,
  withIsolatedPage,
} from '../../kit/browser-pool/index.js';

const VP: ViewportPreset = {
  id: 'rc-opt-desktop',
  label: 'Root Cause Optical Desktop 960x680',
  width: 960,
  height: 680,
};

const BASE_CSS = '* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #ffffff; color: #0f172a; }';

const PNG_120X60 = `data:image/png;base64,${encodePng(
  createPixelImage(120, 60, [37, 99, 235, 255]),
).toString('base64')}`;

function stripRootCause(f: LayoutFinding): Record<string, unknown> {
  const { rootCause: _rc, ...rest } = f;
  return rest;
}

afterAll(async () => {
  await closeSharedBrowser();
});

describe('Root-Cause CSS Attribution E2E (#103..#105), Priority Tie-Break (order 0..8), and Zero L0 Mutation', () => {
  it('#103 line-height-padding-vertical-drift (order 6): asymmetric padding TP vs symmetric padding fix & symmetric different-cause negative', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'lh-pad-tp',
          html: `<div style="padding:40px;background:#f1f5f9;">
            <button id="asym-pill" style="display:block;width:180px;height:40px;padding-top:18px;padding-bottom:6px;padding-left:16px;padding-right:16px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-size:16px;line-height:16px;text-align:center;">DEPLOY</button>
          </div>`,
        },
        {
          id: 'lh-pad-fixed',
          html: `<div style="padding:40px;background:#f1f5f9;">
            <button id="sym-pill" style="display:flex;align-items:center;justify-content:center;width:180px;height:40px;padding:12px 16px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-size:16px;line-height:16px;">DEPLOY</button>
          </div>`,
        },
        {
          id: 'lh-pad-diff-cause',
          html: `<div style="padding:40px;background:#f1f5f9;">
            <button id="transform-shift-pill" style="display:flex;align-items:center;justify-content:center;width:180px;height:40px;padding:12px 16px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-size:16px;line-height:16px;">
              <span style="display:inline-block;transform:translateY(6px);">DEPLOY</span>
            </button>
          </div>`,
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
        analyzeOptions: { checkPillOptical: true, rootCause: true },
      },
    );

    const tpHits = results
      .get('lh-pad-tp')!
      .analysis.findings.filter(
        (f) => f.rootCause?.patternId === 'line-height-padding-vertical-drift',
      );
    expect(tpHits.length).toBeGreaterThanOrEqual(1);
    expect(tpHits[0].rule).toBe('pill-text-vertical-asymmetry');
    expect(tpHits[0].rootCause?.confidence).toBe('supported');
    expect(tpHits[0].rootCause?.culpritSelector).toContain('#asym-pill');

    // Symmetric padding -> 0 vertical asymmetry and 0 attribution
    const fixedFindings = results.get('lh-pad-fixed')!.analysis.findings;
    expect(fixedFindings.filter((f) => f.rule === 'pill-text-vertical-asymmetry')).toHaveLength(0);
    expect(
      fixedFindings.filter((f) => f.rootCause?.patternId === 'line-height-padding-vertical-drift'),
    ).toHaveLength(0);

    // Same symptom (pill-text-vertical-asymmetry) caused by inner span translateY(6px) with symmetric button padding & matched line-height -> MUST NOT misattribute
    const diffFindings = results.get('lh-pad-diff-cause')!.analysis.findings;
    expect(diffFindings.some((f) => f.rule === 'pill-text-vertical-asymmetry')).toBe(true);
    expect(
      diffFindings.filter((f) => f.rootCause?.patternId === 'line-height-padding-vertical-drift'),
    ).toHaveLength(0);
  });

  it('#104 missing-scrollbar-gutter-shift (order 7): real Chromium overlay scroll-lock shift TP vs scrollbar-gutter:stable fix & unrelated rule negative', async () => {
    await withIsolatedPage({ viewport: { width: VP.width, height: VP.height } }, async (page) => {
      await setDeterministicHtml(
        page,
        `<header id="top-nav" style="width:100%;height:56px;background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;">
          <nav style="width:680px;display:flex;justify-content:space-between;">
            <span>Brand</span><span>Dashboard</span>
          </nav>
        </header>
        <main id="centered-main" style="width:680px;margin:24px auto;min-height:1100px;background:#f8fafc;border:1px solid #cbd5e1;padding:24px;">
          <h1>Scrollable Document</h1>
          <button id="open-modal" style="margin-top:16px;width:140px;height:38px;background:#0f172a;color:#fff;border:0;">Open Modal</button>
        </main>
        <div id="backdrop" hidden style="position:fixed;inset:0;background:rgba(15,23,42,0.45);display:none;align-items:center;justify-content:center;">
          <div role="dialog" style="width:320px;height:160px;background:#fff;padding:20px;border-radius:8px;">Modal Open</div>
        </div>`,
        {
          extraCss: `${BASE_CSS}
            html { overflow-y: scroll; }
            ::-webkit-scrollbar { width: 16px; background: #e2e8f0; }
            ::-webkit-scrollbar-thumb { background: #64748b; }
            html.locked { overflow-y: hidden; }
          `,
        },
      );

      // 1. Without scrollbar-gutter: stable -> real classic 16px scrollbar disappears on lock, shifting centered landmarks
      const shiftRes = await runOverlayScrollLockShiftProbe(page, {
        openOverlay: async () => {
          await page.evaluate(() => {
            document.documentElement.classList.add('locked');
            const bd = document.getElementById('backdrop')!;
            bd.hidden = false;
            bd.style.display = 'flex';
          });
        },
        closeOverlay: async () => {
          await page.evaluate(() => {
            document.documentElement.classList.remove('locked');
            const bd = document.getElementById('backdrop')!;
            bd.hidden = true;
            bd.style.display = 'none';
          });
        },
      });

      expect(shiftRes.before.scrollbarWidthPx).toBeGreaterThanOrEqual(12);
      expect(shiftRes.comparison.detected).toBe(true);
      expect(shiftRes.comparison.scrollbarDeltaPx).toBeGreaterThanOrEqual(12);

      const causeTp = resolveCause({
        rule: 'overlay-scroll-lock-shift',
        subjectSelector: '#centered-main',
        deltaPx: shiftRes.comparison.maxShiftPx,
        chain: [],
        lockShift: shiftRes.comparison,
        viewportScrollbar: {
          innerWidth: shiftRes.before.innerWidth,
          clientWidth: shiftRes.before.clientWidth,
          scrollbarWidthPx: shiftRes.before.scrollbarWidthPx,
          rootScrollbarGutter: shiftRes.before.rootScrollbarGutter,
          rootOverflowY: shiftRes.before.rootOverflowY,
          bodyOverflowY: shiftRes.before.bodyOverflowY,
        },
        lang: 'en',
      });
      expect(causeTp).toBeDefined();
      expect(causeTp!.patternId).toBe('missing-scrollbar-gutter-shift');
      expect(causeTp!.culpritSelector).toBe('html');
      expect(causeTp!.confidence).toBe('supported');
      expect(causeTp!.suggestedCssFix).toContain('scrollbar-gutter: stable');

      // Same lockShift context on an unrelated rule (e.g. low-contrast-text) MUST NOT attach missing-scrollbar-gutter-shift
      const unrelatedCause = resolveCause({
        rule: 'low-contrast-text',
        subjectSelector: '#open-modal',
        deltaPx: -1.5,
        chain: [],
        lockShift: shiftRes.comparison,
      });
      expect(unrelatedCause).toBeUndefined();

      // 2. Fixed with scrollbar-gutter: stable (native scrollbar gutter, no ::-webkit-scrollbar override) -> 0 shift & 0 attribution
      await setDeterministicHtml(
        page,
        `<main id="stable-main" style="width:680px;margin:24px auto;min-height:1100px;background:#f8fafc;border:1px solid #cbd5e1;padding:24px;">
          <h1>Stable Gutter Document</h1>
        </main>`,
        {
          extraCss: `${BASE_CSS}
            html { overflow-y: scroll; scrollbar-gutter: stable; }
            html.locked { overflow-y: hidden; }
          `,
        },
      );
      const stableRes = await runOverlayScrollLockShiftProbe(page, {
        openOverlay: async () => {
          await page.evaluate(() => document.documentElement.classList.add('locked'));
        },
        closeOverlay: async () => {
          await page.evaluate(() => document.documentElement.classList.remove('locked'));
        },
      });
      expect(stableRes.comparison.detected).toBe(false);
      const causeFixed = resolveCause({
        rule: 'overlay-scroll-lock-shift',
        subjectSelector: '#stable-main',
        deltaPx: stableRes.comparison.maxShiftPx,
        chain: [],
        lockShift: stableRes.comparison,
      });
      expect(causeFixed).toBeUndefined();
    });
  });

  it('#105 missing-object-fit (order 8): object-fit:fill TP (zh & en suggestedCssFix) vs object-fit:cover fix & natural-ratio negative', async () => {
    const results = await runBatchStaticCases(
      [
        {
          id: 'objfit-tp-zh',
          html: `<div style="padding:32px;">
            <img id="distorted-photo" src="${PNG_120X60}" alt="hero" style="display:block;width:240px;height:240px;object-fit:fill;" />
          </div>`,
          analyzeOptions: { lang: 'zh', rootCause: true, checkPillOptical: false },
        },
        {
          id: 'objfit-tp-en',
          html: `<div style="padding:32px;">
            <img id="distorted-photo-en" src="${PNG_120X60}" alt="hero" style="display:block;width:240px;height:240px;object-fit:fill;" />
          </div>`,
          analyzeOptions: { lang: 'en', rootCause: true, checkPillOptical: false },
        },
        {
          id: 'objfit-fixed',
          html: `<div style="padding:32px;">
            <img id="covered-photo" src="${PNG_120X60}" alt="hero" style="display:block;width:240px;height:240px;object-fit:cover;" />
          </div>`,
          analyzeOptions: { lang: 'en', rootCause: true, checkPillOptical: false },
        },
        {
          id: 'objfit-natural-hn',
          html: `<div style="padding:32px;">
            <img id="natural-photo" src="${PNG_120X60}" alt="hero" style="display:block;width:240px;height:120px;object-fit:fill;" />
          </div>`,
          analyzeOptions: { lang: 'en', rootCause: true, checkPillOptical: false },
        },
      ],
      {
        viewport: VP,
        mode: 'sequential',
        sharedCss: BASE_CSS,
      },
    );

    const zhHits = results
      .get('objfit-tp-zh')!
      .analysis.findings.filter((f) => f.rootCause?.patternId === 'missing-object-fit');
    expect(zhHits).toHaveLength(1);
    expect(zhHits[0].rootCause?.suggestedCssFix).toContain('object-fit: cover');
    expect(zhHits[0].rootCause?.summary).toContain('object-fit');

    const enHits = results
      .get('objfit-tp-en')!
      .analysis.findings.filter((f) => f.rootCause?.patternId === 'missing-object-fit');
    expect(enHits).toHaveLength(1);
    expect(enHits[0].rootCause?.suggestedCssFix).toContain('object-fit: cover');
    expect(/[\u4e00-\u9fff]/.test(enHits[0].rootCause!.suggestedCssFix)).toBe(false);

    expect(
      results.get('objfit-fixed')!.analysis.findings.filter((f) => f.rule === 'image-aspect-distortion'),
    ).toHaveLength(0);
    expect(
      results
        .get('objfit-natural-hn')!
        .analysis.findings.filter((f) => f.rule === 'image-aspect-distortion'),
    ).toHaveLength(0);
  });

  it('deterministically breaks multi-pattern ties and keeps L0 findings byte-for-byte identical with --root-cause on vs off', async () => {
    await withIsolatedPage({ viewport: { width: VP.width, height: VP.height } }, async (page) => {
      // Multi-pattern scene: flex-min-width-auto-overflow (strength 90) vs grid-1fr (strength 94) + fixed-height-content-clip (strength 88) + missing-object-fit (strength 95)
      await setDeterministicHtml(
        page,
        `<main style="padding:24px;display:flex;flex-direction:column;gap:20px;">
          <div id="grid-flex-combo" class="combo-grid">
            <div style="height:40px;background:#e2e8f0;">Nav</div>
            <div id="inner-flex" style="display:flex;border:1px solid #94a3b8;">
              <div id="combo-child" style="flex:1 1 0;height:28px;overflow:hidden;">
                <p id="combo-text" style="white-space:nowrap;font-size:15px;line-height:22px;">LongUnbreakableTokenInsideNestedGridAndFlexWithFixedHeight1234567890<br/>SecondClippedLine</p>
              </div>
            </div>
          </div>
          <img id="combo-img" src="${PNG_120X60}" alt="hero" style="display:block;width:240px;height:240px;object-fit:fill;" />
          <div style="display:flex;gap:12px;">
            <button id="b-a" style="width:120px;height:36px;background:#0f172a;color:#fff;border:0;border-radius:6px;">Save</button>
            <button id="b-b" style="width:120px;height:36px;margin-top:4px;background:#0f172a;color:#fff;border:0;border-radius:6px;">Cancel</button>
          </div>
        </main>`,
        {
          extraCss: `${BASE_CSS}
            .combo-grid { display: grid; grid-template-columns: 140px 1fr; width: 400px; gap: 12px; }
          `,
        },
      );

      const withoutRc = await analyzeOpenPage(page, VP, {
        checkPillOptical: false,
        rootCause: false,
      });
      const withRc = await analyzeOpenPage(page, VP, {
        checkPillOptical: false,
        rootCause: true,
      });

      // Byte-for-byte L0 zero-mutation invariant: enabling --root-cause MUST NOT alter count, order, IDs, deltas, or gridScore
      expect(withRc.analysis.metrics.findingCount).toBe(withoutRc.analysis.metrics.findingCount);
      expect(withRc.analysis.metrics.gridScore).toBe(withoutRc.analysis.metrics.gridScore);
      expect(withRc.analysis.findings.length).toBe(withoutRc.analysis.findings.length);
      expect(withRc.analysis.findings.length).toBeGreaterThanOrEqual(3);

      for (let i = 0; i < withoutRc.analysis.findings.length; i++) {
        const baseF = withoutRc.analysis.findings[i];
        const rcF = withRc.analysis.findings[i];
        expect(baseF.rootCause).toBeUndefined();
        expect(rcF.id).toBe(baseF.id);
        expect(rcF.rule).toBe(baseF.rule);
        expect(rcF.deltaPx).toBe(baseF.deltaPx);
        expect(JSON.stringify(stripRootCause(rcF))).toBe(JSON.stringify(stripRootCause(baseF)));
      }

      // Deterministic multi-pattern tie-break check: higher strength/closer supported cause wins cleanly
      const attributed = withRc.analysis.findings.filter((f) => f.rootCause !== undefined);
      expect(attributed.length).toBeGreaterThanOrEqual(2);
      const comboFinding = withRc.analysis.findings.find(
        (f) => f.rule === 'content-clipped-or-overflow' && f.rootCause !== undefined,
      );
      expect(comboFinding).toBeDefined();
      expect(comboFinding!.rootCause!.patternId).toBe('grid-1fr-min-width-auto-overflow');

      // Verify strict canonical order 0..8 tie-breaking when confidence, strength, and ancestorDistance are equal
      expect(CSS_ROOT_CAUSE_PATTERNS).toHaveLength(9);
      for (let i = 0; i < CSS_ROOT_CAUSE_PATTERNS.length; i++) {
        const id = CSS_ROOT_CAUSE_PATTERNS[i];
        expect(ROOT_CAUSE_CATALOG[id].order).toBe(i);
      }
      const equalTier: AttributionCandidate[] = [...CSS_ROOT_CAUSE_PATTERNS]
        .reverse()
        .map((patternId) => ({
          patternId,
          culpritSelector: '#tie',
          confidence: 'supported',
          strength: 90,
          ancestorDistance: 1,
          properties: [],
        }));
      const sortedIds = [...equalTier].sort(compareCandidates).map((c) => c.patternId);
      expect(sortedIds).toEqual([...CSS_ROOT_CAUSE_PATTERNS]);
    });

    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});
