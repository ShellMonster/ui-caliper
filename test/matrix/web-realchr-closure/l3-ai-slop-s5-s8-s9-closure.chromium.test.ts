import { afterAll, describe, expect, it } from 'vitest';
import type { ViewportPreset } from '../../../src/core/types/base.js';
import {
  closeSharedBrowser,
  getWorkerBrowserLaunchCount,
  runBatchStaticCases,
} from '../../kit/browser-pool/index.js';
import { expectTierIsolation } from '../../kit/contracts/index.js';

const VP: ViewportPreset = {
  id: 'w4-l3-slop-desktop',
  label: 'W4 L3 Slop Desktop 1280x840',
  width: 1280,
  height: 840,
};

const BASE_CSS = '* { box-sizing: border-box; margin: 0; padding: 0; } body { background: #ffffff; color: #0f172a; }';

const SMALL_ICON = `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#6366f1"/></svg>`;
const LARGE_MEDIA_IMG = `<img width="220" height="120" alt="Case preview" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='120'%3E%3Crect width='220' height='120' fill='%23334155'/%3E%3C/svg%3E" style="display:block;" />`;

const LONG_PROSE =
  'This centered marketing paragraph deliberately exceeds one hundred characters of prose copy to test the typography centered long prose signal inside Chromium.';

afterAll(async () => {
  await closeSharedBrowser();
});

describe('W4-2 RealChr Closure [3/4]: L3 ai-slop S5, S8, S9 with co-occurrence gate and hard-negative exemptions', () => {
  it('S5 + S8 + S9: fires co-occurring signals in marketing-landing with strict L0 tier isolation', async () => {
    const slopPageHtml = `<main style="padding:28px 64px;">
      <header style="display:flex;justify-content:space-between;align-items:center;margin-bottom:24px;">
        <nav style="display:flex;gap:16px;">
          <a href="#features" style="font-size:15px;color:#0f172a;text-decoration:none;">✨ Features</a>
          <a href="#pricing" style="font-size:15px;color:#0f172a;text-decoration:none;">⚡ Pricing</a>
        </nav>
        <button style="height:36px;padding:0 16px;background:#4f46e5;color:#fff;border:0;border-radius:8px;font-size:14px;">🚀 Launch Now</button>
      </header>
      <section style="text-align:center;margin-bottom:24px;">
        <h1 style="font-size:24px;line-height:32px;margin-bottom:10px;">🔥 Ship Faster Today</h1>
        <p style="font-size:16px;line-height:24px;width:540px;margin:0 auto 10px;text-align:center;">${LONG_PROSE}</p>
        <p style="font-size:16px;line-height:24px;width:540px;margin:0 auto 10px;text-align:center;">${LONG_PROSE}</p>
        <p style="font-size:16px;line-height:24px;width:540px;margin:0 auto 10px;text-align:center;">${LONG_PROSE}</p>
      </section>
      <section id="feature-grid" style="display:grid;grid-template-columns:repeat(3,1fr);gap:20px;">
        <div id="fc-1" style="padding:20px;border:1px solid #cbd5e1;border-radius:12px;background:#fff;">
          ${SMALL_ICON}<h3 style="margin-top:10px;font-size:18px;">Fast Deploy</h3><p style="margin-top:6px;font-size:14px;">Zero config builds for modern teams.</p>
        </div>
        <div id="fc-2" style="padding:20px;border:1px solid #cbd5e1;border-radius:12px;background:#fff;">
          ${SMALL_ICON}<h3 style="margin-top:10px;font-size:18px;">Edge Scale</h3><p style="margin-top:6px;font-size:14px;">Global distribution out of the box.</p>
        </div>
        <div id="fc-3" style="padding:20px;border:1px solid #cbd5e1;border-radius:12px;background:#fff;">
          ${SMALL_ICON}<h3 style="margin-top:10px;font-size:18px;">Smart Logs</h3><p style="margin-top:6px;font-size:14px;">Instant visibility across every request.</p>
        </div>
      </section>
    </main>`;

    const results = await runBatchStaticCases(
      [
        {
          id: 'slop-off',
          html: slopPageHtml,
          analyzeOptions: { checkPillOptical: false, analyzerOptions: { advisories: 'off' } },
        },
        {
          id: 'slop-landing',
          html: slopPageHtml,
          analyzeOptions: {
            checkPillOptical: false,
            analyzerOptions: { advisories: 'ai-slop', surface: 'marketing-landing' },
          },
        },
        {
          id: 'slop-workspace',
          html: slopPageHtml,
          analyzeOptions: {
            checkPillOptical: false,
            analyzerOptions: { advisories: 'ai-slop', surface: 'app-workspace' },
          },
        },
      ],
      { viewport: VP, mode: 'sequential', sharedCss: BASE_CSS },
    );

    const offAnalysis = results.get('slop-off')!.analysis;
    const landingAnalysis = results.get('slop-landing')!.analysis;
    expectTierIsolation(offAnalysis, landingAnalysis, { requirePopulatedChannels: ['advisories'] });

    const adv = landingAnalysis.advisories!;
    expect(adv.state).toBe('measured');
    expect(adv.mode).toBe('ai-slop');
    expect(adv.items).toHaveLength(1);
    const summary = adv.items[0]!;
    expect(summary.autoFix).toBe(false);
    expect(summary.affectsScore).toBe(false);
    expect(summary.affectsGate).toBe(false);
    const firedIds = 'signals' in summary ? summary.signals.map((s) => s.id) : [];
    expect(firedIds).toContain('S5');
    expect(firedIds).toContain('S8');
    expect(firedIds).toContain('S9');

    // On app-workspace, S9 is explicitly skipped with surface-not-applicable
    const wsAdv = results.get('slop-workspace')!.analysis.advisories!;
    expect(wsAdv.ruleSkips.some((sk) => sk.id === 'S9' && sk.reason === 'surface-not-applicable')).toBe(true);
    const wsFiredIds = wsAdv.items.flatMap((i) => ('signals' in i ? i.signals.map((s) => s.id) : []));
    expect(wsFiredIds).not.toContain('S9');
  });

  it('S5, S8, S9 hard-negatives: asymmetric media/Bento cards, UGC/feed emojis, and editorial h1>=2.1x + short centered quote stay 0 FP', async () => {
    const cleanEditorialHtml = `<main style="padding:32px 64px;">
      <header style="display:flex;justify-content:space-between;align-items:center;margin-bottom:24px;">
        <nav style="display:flex;gap:16px;">
          <a href="#work" style="font-size:15px;color:#0f172a;text-decoration:none;">Archive</a>
          <a href="#about" style="font-size:15px;color:#0f172a;text-decoration:none;">Studio</a>
        </nav>
        <button style="height:36px;padding:0 16px;background:#0f172a;color:#fff;border:0;border-radius:4px;font-size:14px;">Contact</button>
      </header>
      <section style="margin-bottom:24px;">
        <h1 style="font-size:48px;line-height:54px;margin-bottom:12px;">Editorial Architecture</h1>
        <p style="font-size:16px;line-height:24px;text-align:center;width:420px;margin:0 auto;">Short pull quote only.</p>
      </section>
      <section id="media-catalog" style="display:grid;grid-template-columns:2fr 1fr 1fr;gap:16px;margin-bottom:20px;">
        <div style="padding:16px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;">
          ${LARGE_MEDIA_IMG}<h3 style="margin-top:8px;font-size:18px;">Case One</h3>
        </div>
        <div style="padding:16px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;">
          ${LARGE_MEDIA_IMG}<h3 style="margin-top:8px;font-size:18px;">Case Two</h3>
        </div>
        <div style="padding:16px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;">
          ${LARGE_MEDIA_IMG}<h3 style="margin-top:8px;font-size:18px;">Case Three</h3>
        </div>
      </section>
      <section role="feed" aria-label="Chat messages" style="padding:16px;border:1px solid #cbd5e1;border-radius:6px;">
        <div style="display:flex;gap:12px;">
          <button style="height:32px;padding:0 10px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:4px;">🚀</button>
          <button style="height:32px;padding:0 10px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:4px;">✨</button>
          <button style="height:32px;padding:0 10px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:4px;">🔥</button>
          <button style="height:32px;padding:0 10px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:4px;">🎉</button>
        </div>
      </section>
    </main>`;

    const results = await runBatchStaticCases(
      [
        {
          id: 'editorial-hn',
          html: cleanEditorialHtml,
          analyzeOptions: {
            checkPillOptical: false,
            analyzerOptions: { advisories: 'ai-slop', surface: 'marketing-landing' },
          },
        },
      ],
      { viewport: VP, mode: 'sequential', sharedCss: BASE_CSS },
    );

    const adv = results.get('editorial-hn')!.analysis.advisories!;
    expect(adv.state).toBe('measured');
    expect(adv.items).toEqual([]);
    expect(getWorkerBrowserLaunchCount()).toBe(1);
  });
});
