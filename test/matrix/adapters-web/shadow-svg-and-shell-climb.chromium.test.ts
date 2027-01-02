import { afterAll, describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import {
  closeSharedBrowser,
  setDeterministicHtml,
  withIsolatedPage,
} from '../../kit/browser-pool/index.js';

async function extractDecoded(page: import('playwright').Page) {
  const raw = await page.evaluate(extractVisualAtomsInBrowser as (arg: unknown) => unknown, {
    maxAtoms: 1200,
    maxDomNodes: 15000,
    returnJsonString: true,
  });
  return decodeDomExtractResult(raw);
}

afterAll(async () => {
  await closeSharedBrowser();
});

describe('Web extractor: Shadow DOM depth 1..6 vs 7, visibility deferred recovery, SVG foreignObject, shell climb, AccName, corner dismiss & orientedQuad (shared Chromium)', () => {
  it('extracts open ShadowRoot nesting depths 1..6 plus slotted nodes and deterministically stops at depth 7', async () => {
    await withIsolatedPage({ viewport: { width: 1280, height: 800 } }, async (page) => {
      await setDeterministicHtml(
        page,
        `
        <main style="padding: 24px; background: #ffffff;">
          <div id="shadow-chain-root">
            <button id="slotted-btn" style="padding: 6px 12px; background: #1e293b; color: #fff; border: 0;">Slotted Action</button>
          </div>
        </main>
        `,
      );

      await page.evaluate(() => {
        let host = document.getElementById('shadow-chain-root')!;
        for (let depth = 1; depth <= 7; depth++) {
          const sr = host.attachShadow({ mode: 'open' });
          const wrap = document.createElement('div');
          wrap.style.cssText = 'padding: 4px; display: block;';
          if (depth === 1) {
            const slot = document.createElement('slot');
            wrap.appendChild(slot);
          }
          const btn = document.createElement('button');
          btn.id = `shadow-btn-d${depth}`;
          btn.textContent = `Depth ${depth}`;
          btn.style.cssText = 'display: block; margin: 4px 0; height: 28px; padding: 0 10px;';
          wrap.appendChild(btn);

          const nextHost = document.createElement('div');
          nextHost.id = `shadow-host-d${depth + 1}`;
          wrap.appendChild(nextHost);
          sr.appendChild(wrap);
          host = nextHost;
        }
      });

      const extracted = await extractDecoded(page);
      const labels = extracted.atoms.map((a) => a.text ?? a.label);

      // Slotted button & depths 1..6 must all be extracted
      expect(labels.some((t) => t.includes('Slotted Action'))).toBe(true);
      for (let d = 1; d <= 6; d++) {
        expect(labels.some((t) => t.includes(`Depth ${d}`))).toBe(true);
      }
      // Depth 7 must be deterministically pruned (MAX_SHADOW_DEPTH = 6)
      expect(labels.some((t) => t.includes('Depth 7'))).toBe(false);
    });
  });

  it('recovers visibility:visible descendants under visibility:hidden parents with 0 duplicates and extracts SVG foreignObject HTML button once', async () => {
    await withIsolatedPage({ viewport: { width: 1280, height: 800 } }, async (page) => {
      await setDeterministicHtml(
        page,
        `
        <main style="padding: 24px; background: #ffffff;">
          <div id="hidden-outer" style="visibility: hidden; padding: 12px;">
            <div style="visibility: hidden;">
              <button id="deferred-recovered-btn" style="visibility: visible; height: 34px; padding: 0 14px; background: #0f766e; color: #fff; border: 0;">
                Recovered Visible
              </button>
            </div>
          </div>

          <svg width="240" height="80" style="display: block; margin-top: 20px;">
            <foreignObject x="10" y="10" width="200" height="50">
              <div xmlns="http://www.w3.org/1999/xhtml">
                <button id="fo-btn" style="height: 36px; padding: 0 16px; background: #2563eb; color: #fff; border: 0;">
                  Foreign Object CTA
                </button>
              </div>
            </foreignObject>
          </svg>
        </main>
        `,
      );

      const extracted = await extractDecoded(page);
      const recoveredMatches = extracted.atoms.filter((a) => a.selector.includes('#deferred-recovered-btn'));
      expect(recoveredMatches.length).toBe(1);
      expect(recoveredMatches[0].text).toBe('Recovered Visible');

      const foMatches = extracted.atoms.filter((a) => a.selector.includes('#fo-btn'));
      expect(foMatches.length).toBe(1);
      expect(foMatches[0].text).toBe('Foreign Object CTA');
    });
  });

  it('climbs 1/2/3 ancestor shells for borderless transparent inputs and stops before a 4th outer wrapper', async () => {
    await withIsolatedPage({ viewport: { width: 1280, height: 800 } }, async (page) => {
      await setDeterministicHtml(
        page,
        `
        <main style="padding: 24px; background: #ffffff; display: flex; flex-direction: column; gap: 20px;">
          <!-- 1-level shell (width 240, height 38) -->
          <div id="shell-1" style="width: 240px; height: 38px; border: 1px solid #94a3b8; border-radius: 6px; padding: 4px 10px; box-sizing: border-box; display: flex; align-items: center;">
            <input id="inp-1" type="text" placeholder="Depth 1" style="border: 0; outline: 0; background: transparent; width: 160px; height: 22px;" />
          </div>

          <!-- 3-level shell (width 260, height 40) -->
          <div id="shell-3" style="width: 260px; height: 40px; border: 1px solid #94a3b8; border-radius: 6px; padding: 4px 10px; box-sizing: border-box; display: flex; align-items: center;">
            <div style="display: flex; align-items: center;">
              <div style="display: flex; align-items: center;">
                <input id="inp-3" type="text" placeholder="Depth 3" style="border: 0; outline: 0; background: transparent; width: 160px; height: 22px;" />
              </div>
            </div>
          </div>

          <!-- 4-level outer box must NOT be adopted as the input's visual shell -->
          <div id="shell-4" style="width: 280px; height: 42px; border: 1px solid #94a3b8; border-radius: 6px; padding: 4px 10px; box-sizing: border-box; display: flex; align-items: center;">
            <div><div><div>
              <input id="inp-4" type="text" placeholder="Depth 4" style="border: 0; outline: 0; background: transparent; width: 160px; height: 22px;" />
            </div></div></div>
          </div>
        </main>
        `,
      );

      const extracted = await extractDecoded(page);
      const inp1 = extracted.atoms.find(
        (a) => a.selector.includes('#shell-1') || a.selector.includes('#inp-1'),
      );
      const inp3 = extracted.atoms.find(
        (a) => a.selector.includes('#shell-3') || a.selector.includes('#inp-3'),
      );
      const inp4 = extracted.atoms.find((a) => a.selector.includes('#inp-4'));

      expect(inp1).toBeDefined();
      expect(inp3).toBeDefined();
      expect(inp4).toBeDefined();

      // Depth 1 & Depth 3 adopt their bordered shells (width 240 / 260, height 38 / 40)
      expect(Math.round(inp1!.rect.width)).toBe(240);
      expect(Math.round(inp1!.rect.height)).toBe(38);
      expect(Math.round(inp3!.rect.width)).toBe(260);
      expect(Math.round(inp3!.rect.height)).toBe(40);

      // Depth 4 stops at max 3 climbs and keeps the bare input geometry (never adopting #shell-4)
      expect(extracted.atoms.some((a) => a.selector.includes('#shell-4'))).toBe(false);
      expect(Math.round(inp4!.rect.width)).toBeLessThan(200);
      expect(Math.round(inp4!.rect.height)).toBeLessThan(30);
    });
  });

  it('enforces W3C AccName precedence (aria-label > svg title), corner-dismiss SVG interior intersection t,u knife-edge (0.14 vs 0.16), and -15deg badge orientedQuad', async () => {
    await withIsolatedPage({ viewport: { width: 1280, height: 800 } }, async (page) => {
      await setDeterministicHtml(
        page,
        `
        <main style="padding: 24px; background: #f8fafc; display: flex; gap: 32px; align-items: flex-start;">
          <!-- Card A: SVG corner button whose two diagonal strokes intersect at t=u=0.14 (<= 0.15 -> NOT corner dismiss) -->
          <div id="card-knife-14" style="position: relative; width: 260px; height: 140px; padding: 20px; background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; box-sizing: border-box;">
            <h3 style="margin: 0 0 12px;">Card 0.14</h3>
            <button id="btn-svg-14" style="position: absolute; top: 8px; right: 8px; width: 28px; height: 28px; padding: 4px; background: transparent; border: 0;">
              <svg viewBox="0 0 300 300" width="20" height="20">
                <line x1="100" y1="100" x2="200" y2="200" stroke="#334155" stroke-width="12" />
                <line x1="128" y1="100" x2="28" y2="200" stroke="#334155" stroke-width="12" />
              </svg>
            </button>
            <button id="card-14-action" style="height: 34px; padding: 0 14px; background: #1d4ed8; color: #fff; border: 0;">Open</button>
          </div>

          <!-- Card B: SVG corner button whose two diagonal strokes intersect at t=u=0.16 (> 0.15 -> IS corner dismiss, NOT floatingTool) -->
          <div id="card-knife-16" style="position: relative; width: 260px; height: 140px; padding: 20px; background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; box-sizing: border-box;">
            <h3 style="margin: 0 0 12px;">Card 0.16</h3>
            <button id="btn-svg-16" style="position: absolute; top: 8px; right: 8px; width: 28px; height: 28px; padding: 4px; background: transparent; border: 0;">
              <svg viewBox="0 0 300 300" width="20" height="20">
                <line x1="100" y1="100" x2="200" y2="200" stroke="#334155" stroke-width="12" />
                <line x1="132" y1="100" x2="32" y2="200" stroke="#334155" stroke-width="12" />
              </svg>
            </button>
            <button id="card-16-action" style="height: 34px; padding: 0 14px; background: #1d4ed8; color: #fff; border: 0;">Open</button>
          </div>

          <!-- W3C AccName precedence: aria-label must win over child <svg><title> -->
          <button id="accname-btn" aria-label="Primary Aria Name" style="width: 40px; height: 40px; background: #0f172a; border: 0; border-radius: 8px;">
            <svg viewBox="0 0 24 24" width="20" height="20">
              <title>Fallback Svg Title</title>
              <circle cx="12" cy="12" r="8" fill="#ffffff" />
            </svg>
          </button>

          <!-- Rotated -15deg badge: filtered by untransformed offset dims and emits orientedQuad -->
          <button id="rotated-badge" style="width: 84px; height: 28px; transform: rotate(-15deg); background: #dc2626; color: #fff; border: 0; border-radius: 6px;">
            SALE
          </button>
        </main>
        `,
      );

      const extracted = await extractDecoded(page);

      const btn14 = extracted.atoms.find((a) => a.selector.includes('#btn-svg-14'));
      const btn16 = extracted.atoms.find((a) => a.selector.includes('#btn-svg-16'));
      expect(btn14).toBeDefined();
      expect(btn16).toBeDefined();
      expect(btn14!.isCornerDismissButton).toBeUndefined();
      expect(btn16!.isCornerDismissButton).toBe(true);
      expect(btn16!.isFloatingTool).toBeUndefined();

      const accBtn = extracted.atoms.find((a) => a.selector.includes('#accname-btn'));
      expect(accBtn).toBeDefined();
      expect(accBtn!.label).toContain('Primary Aria Name');
      expect(accBtn!.label).not.toContain('Fallback Svg Title');

      const rotBtn = extracted.atoms.find((a) => a.selector.includes('#rotated-badge'));
      expect(rotBtn).toBeDefined();
      expect(rotBtn!.orientedQuad).toBeDefined();
      expect(rotBtn!.orientedQuad!.length).toBe(8);
      // Verify the orientedQuad is non-axis-aligned (y0 !== y1 for -15deg rotation)
      const [x0, y0, x1, y1] = rotBtn!.orientedQuad!;
      expect(Math.abs(y1 - y0)).toBeGreaterThan(10);
      expect(Math.abs(x1 - x0)).toBeGreaterThan(60);
    });
  });
});
