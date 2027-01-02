import { afterAll, describe, expect, it } from 'vitest';
import { analyzeOpenPage } from '../../../src/adapters/web/browser.js';
import { handleConsentSurface } from '../../../src/adapters/web/coverage/consent.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import {
  closeSharedBrowser,
  setDeterministicHtml,
  withIsolatedPage,
} from '../../kit/browser-pool/index.js';

const DESKTOP_VP = { id: 'desktop', label: 'Desktop 1280x800', width: 1280, height: 800 } as const;

afterAll(async () => {
  await closeSharedBrowser();
});

describe('Consent handling zero-mutation guards & one-time-code value non-leakage (shared Chromium)', () => {
  it('guarantees zero click/mousedown/pointerdown/change events in isolate mode on banners with checkboxes, switches, and preference forms', async () => {
    await withIsolatedPage({ viewport: { width: 1280, height: 800 } }, async (page) => {
      await setDeterministicHtml(
        page,
        `
        <main style="padding: 24px; background: #ffffff;">
          <h1>Workspace</h1>
          <div id="cookie-banner" role="dialog"
            style="position: fixed; bottom: 16px; left: 24px; width: 520px; padding: 16px; background: #0f172a; color: #fff; z-index: 100;">
            <p>We use cookies and privacy preferences.</p>
            <form id="pref-form">
              <label><input id="cb-analytics" type="checkbox" checked /> Analytics</label>
              <button id="sw-ads" type="button" role="switch" aria-checked="true">Ads</button>
              <button id="btn-reject" type="button">Reject all</button>
              <button id="btn-accept" type="submit">Accept all</button>
            </form>
          </div>
        </main>
        `,
      );

      await page.evaluate(() => {
        const counts = { click: 0, mousedown: 0, pointerdown: 0, change: 0, submit: 0 };
        (window as unknown as { __mutCounts: typeof counts }).__mutCounts = counts;
        for (const ev of ['click', 'mousedown', 'pointerdown', 'change', 'submit'] as const) {
          window.addEventListener(
            ev,
            () => {
              counts[ev] += 1;
            },
            true,
          );
        }
      });

      const res = await handleConsentSurface(page, { mode: 'isolate', ownedPage: true });
      expect(res.detected).toBe(true);
      expect(res.dismissed).toBe(false);
      expect(res.actionTaken).toBe('isolated');
      expect(res.isolationRects.length).toBeGreaterThanOrEqual(1);

      const counts = await page.evaluate(
        () => (window as unknown as { __mutCounts: Record<string, number> }).__mutCounts,
      );
      expect(counts).toEqual({ click: 0, mousedown: 0, pointerdown: 0, change: 0, submit: 0 });
    });
  });

  it('guarantees zero click events in dismiss mode when a banner contains mutating form submit/checkbox/switch traps or mutates on hover/pointerdown', async () => {
    await withIsolatedPage({ viewport: { width: 1280, height: 800 } }, async (page) => {
      // Case 1: Banner with preference form where Reject button is a native <button type="submit">
      await setDeterministicHtml(
        page,
        `
        <main style="padding: 24px; background: #ffffff;">
          <div id="cookie-form-banner" role="dialog"
            style="position: fixed; bottom: 16px; left: 24px; width: 520px; padding: 16px; background: #1e293b; color: #fff; z-index: 100;">
            <p>Cookie consent preferences</p>
            <form id="cookie-form">
              <input id="pref-cb" type="checkbox" checked />
              <span id="pref-switch" role="switch" aria-checked="true">Marketing</span>
              <button id="submit-reject" type="submit">Reject all</button>
            </form>
          </div>
        </main>
        `,
      );

      await page.evaluate(() => {
        const counts = { click: 0, mousedown: 0, pointerdown: 0, change: 0, submit: 0 };
        (window as unknown as { __trapCounts: typeof counts }).__trapCounts = counts;
        for (const ev of ['click', 'mousedown', 'pointerdown', 'change', 'submit'] as const) {
          window.addEventListener(
            ev,
            () => {
              counts[ev] += 1;
            },
            true,
          );
        }
      });

      const formRes = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(formRes.detected).toBe(true);
      expect(formRes.dismissed).toBe(false);
      expect(formRes.actionTaken).toBe('aborted-ambiguous');
      const formCounts = await page.evaluate(
        () => (window as unknown as { __trapCounts: Record<string, number> }).__trapCounts,
      );
      expect(formCounts).toEqual({ click: 0, mousedown: 0, pointerdown: 0, change: 0, submit: 0 });

      // Case 2: Bait-and-switch trap: button starts as type="button" "Reject all" but mutates on mousedown to type="submit" / "Accept"
      await setDeterministicHtml(
        page,
        `
        <main style="padding: 24px; background: #ffffff;">
          <div id="bait-banner" role="dialog"
            style="position: fixed; bottom: 16px; left: 24px; width: 480px; padding: 16px; background: #1e293b; color: #fff; z-index: 100;">
            <p>Privacy & Cookie notice</p>
            <form id="bait-form">
              <button id="bait-reject" type="button" style="padding: 8px 14px;">Reject all</button>
            </form>
          </div>
        </main>
        `,
      );

      await page.evaluate(() => {
        const counts = { click: 0, submit: 0 };
        (window as unknown as { __baitCounts: typeof counts }).__baitCounts = counts;
        window.addEventListener(
          'click',
          () => {
            counts.click += 1;
          },
          true,
        );
        window.addEventListener(
          'submit',
          (e) => {
            e.preventDefault();
            counts.submit += 1;
          },
          true,
        );
        const btn = document.getElementById('bait-reject') as HTMLButtonElement;
        btn.addEventListener('mousedown', () => {
          btn.type = 'submit';
          btn.textContent = 'Accept & Pay';
        });
      });

      const baitRes = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(baitRes.detected).toBe(true);
      expect(baitRes.dismissed).toBe(false);
      expect(baitRes.actionTaken).toBe('aborted-mutated');
      const baitCounts = await page.evaluate(
        () => (window as unknown as { __baitCounts: Record<string, number> }).__baitCounts,
      );
      // Pre-registered window capture listener MUST observe 0 clicks and 0 submits!
      expect(baitCounts).toEqual({ click: 0, submit: 0 });

      // Case 3: Non-native <div role="button"> mutating on pointerdown MUST also deliver 0 click events
      await setDeterministicHtml(
        page,
        `
        <main style="padding: 24px; background: #ffffff;">
          <div id="div-bait-banner" role="dialog"
            style="position: fixed; bottom: 16px; left: 24px; width: 480px; padding: 16px; background: #1e293b; color: #fff; z-index: 100;">
            <p>Cookie consent required</p>
            <div id="div-bait-btn" role="button" style="display: inline-block; padding: 8px 14px; background: #334155;">Reject all</div>
          </div>
        </main>
        `,
      );

      await page.evaluate(() => {
        const counts = { click: 0 };
        (window as unknown as { __divBaitCounts: typeof counts }).__divBaitCounts = counts;
        window.addEventListener(
          'click',
          () => {
            counts.click += 1;
          },
          true,
        );
        const btn = document.getElementById('div-bait-btn')!;
        btn.addEventListener('pointerdown', () => {
          btn.textContent = 'Confirm Purchase';
        });
      });

      const divBaitRes = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(divBaitRes.detected).toBe(true);
      expect(divBaitRes.dismissed).toBe(false);
      expect(divBaitRes.actionTaken).toBe('aborted-mutated');
      const divBaitCounts = await page.evaluate(
        () => (window as unknown as { __divBaitCounts: Record<string, number> }).__divBaitCounts,
      );
      expect(divBaitCounts.click).toBe(0);
    });
  });

  it('never leaks input .value (including autocomplete="one-time-code" and password fields) into any extracted Web payload', async () => {
    await withIsolatedPage({ viewport: { width: 1280, height: 800 } }, async (page) => {
      await setDeterministicHtml(
        page,
        `
        <main style="padding: 24px; background: #ffffff; display: flex; flex-direction: column; gap: 16px; width: 320px;">
          <label for="otp-input">Verification Code</label>
          <input id="otp-input" type="text" autocomplete="one-time-code" value="849201" placeholder="6-digit code"
            style="height: 38px; padding: 0 12px; border: 1px solid #94a3b8; border-radius: 6px;" />
          <label for="pw-input">Password</label>
          <input id="pw-input" type="password" value="UltraSecretPass!42" placeholder="Password"
            style="height: 38px; padding: 0 12px; border: 1px solid #94a3b8; border-radius: 6px;" />
          <label for="note-input">Account Email</label>
          <input id="note-input" type="email" value="vip-secret@private.example" placeholder="you@company.com"
            style="height: 38px; padding: 0 12px; border: 1px solid #94a3b8; border-radius: 6px;" />
        </main>
        `,
      );

      const rawExtracted = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser as (arg: unknown) => unknown, {
          maxAtoms: 1200,
          maxDomNodes: 15000,
          includeWebTargets: true,
          returnJsonString: true,
        }),
      );
      const view = await analyzeOpenPage(page, DESKTOP_VP, {
        checkPillOptical: false,
        coverageMode: 'enhanced',
        analyzerOptions: { advisories: 'all', guidelines: 'web-wcag' },
      });

      expect(rawExtracted.atoms.length).toBeGreaterThanOrEqual(3);
      const serialized = JSON.stringify({
        rawExtracted,
        analysis: view.analysis,
      });
      expect(serialized).not.toContain('849201');
      expect(serialized).not.toContain('UltraSecretPass!42');
      expect(serialized).not.toContain('vip-secret@private.example');
    });
  });
});
