import http from 'node:http';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanPlan } from '../../../src/adapters/web/browser.js';
import { handleConsentSurface } from '../../../src/adapters/web/coverage/consent.js';
import { unpackExtractedVisualAtomsResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { decodeDynamic } from '../../../src/adapters/web/extractor/wire/dynamic/decode.js';
import { MAX_LANDMARK_ROLE_LEN } from '../../../src/adapters/web/extractor/wire/limits.js';
import { decodeStandards } from '../../../src/adapters/web/extractor/wire/standards/decode.js';
import { collectDynamic } from '../../../src/adapters/web/programs/collectDynamic.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { compileTestBrowserEntry } from '../../support/browser-test-compiler.js';

const compiledStandards = compileTestBrowserEntry(
  'src/adapters/web/extractor/page/standards/workspace.ts',
  'collectStandards',
);

let server: http.Server;
let baseUrl = '';
let browser: Browser;

const pages: Record<string, string> = {
  '/consent-mousedown-capture': `<!doctype html><html><body>
    <script>
      window.__windowClicks = 0;
      window.__submitted = 0;
      window.addEventListener('click', () => { window.__windowClicks++; }, true);
    </script>
    <form onsubmit="window.__submitted++; return false;">
      <div role="dialog" aria-modal="true" style="position:fixed;inset:20px;background:#fff;z-index:100;padding:24px;">
        <p>We use cookies for analytics.</p>
        <button id="reject-btn" type="button" onmousedown="this.type='submit'">Reject all</button>
      </div>
    </form>
  </body></html>`,
  '/consent-pointercapture': `<!doctype html><html><body>
    <script>
      window.__windowClicks = 0;
      window.__submitted = 0;
      window.addEventListener('click', () => { window.__windowClicks++; }, true);
    </script>
    <form onsubmit="window.__submitted++; return false;">
      <div role="dialog" aria-modal="true" style="position:fixed;inset:20px;background:#fff;z-index:100;padding:24px;">
        <p>We use cookies for analytics.</p>
        <button id="reject-btn" type="button">Reject all</button>
      </div>
    </form>
    <script>
      const btn = document.getElementById('reject-btn');
      btn.addEventListener('pointerdown', (e) => {
        try { btn.setPointerCapture(e.pointerId); } catch {}
        btn.type = 'submit';
      });
    </script>
  </body></html>`,
  '/plan-order': `<!doctype html><html><body style="margin:24px;"><main><button style="width:120px;height:36px;">Action</button></main></body></html>`,
  '/iframe-shadow-parent': `<!doctype html><html><body style="margin:16px;">
    <iframe id="child-frame" src="/iframe-shadow-child" style="width:400px;height:200px;border:1px solid #ccc;"></iframe>
  </body></html>`,
  '/iframe-shadow-child': `<!doctype html><html><body style="margin:8px;">
    <div id="host"></div>
    <script>
      const sr = document.getElementById('host').attachShadow({ mode: 'open' });
      const b = document.createElement('button');
      b.id = 'target';
      b.textContent = 'Click';
      b.style.cssText = 'width:100px;height:32px;';
      sr.appendChild(b);
    </script>
  </body></html>`,
};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    const html = pages[path];
    if (!html) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind server');
  baseUrl = `http://127.0.0.1:${addr.port}`;
  browser = await chromium.launch({ headless: true });
}, 30_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

describe('Round 3 Micro-Sweep Chromium Regressions (#3, #6, #7, #8, #10, #11)', () => {
  it('#3 delivers literally 0 window-capture click events on mousedown and pointerdown+setPointerCapture mutations', async () => {
    for (const route of ['/consent-mousedown-capture', '/consent-pointercapture']) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      try {
        await page.goto(`${baseUrl}${route}`);
        const res = await handleConsentSurface(page, { mode: 'dismiss' });
        const stats = await page.evaluate(() => ({
          clicks: (window as unknown as { __windowClicks: number }).__windowClicks,
          submitted: (window as unknown as { __submitted: number }).__submitted,
        }));
        expect(res.actionTaken).toBe('aborted-mutated');
        expect(stats.clicks).toBe(0);
        expect(stats.submitted).toBe(0);
      } finally {
        await page.close();
      }
    }
  });

  it('#6 bounds 12,000 direct display:none disabled inputs under role="combobox" to O(budget) style reads and keeps bordered <span> transparent <input>', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 600 } });
    try {
      await page.setContent(`<!doctype html><html><body style="margin:24px;font-family:sans-serif;">
        <div id="combo" role="combobox" style="display:inline-flex;align-items:center;border:1px solid #cbd5e1;height:36px;width:220px;padding:0 8px;">
          <input id="combo-vis" type="text" placeholder="Search" style="border:none;background:transparent;width:100%;" />
        </div>
        <div style="margin-top:20px;">
          <span id="span-wrap" style="display:inline-flex;align-items:center;border:1px solid #94a3b8;height:34px;width:200px;padding:0 8px;background:#fff;">
            <input id="span-inp" type="text" style="border:none;background:transparent;width:100%;height:18px;" />
          </span>
        </div>
        <script>
          const combo = document.getElementById('combo');
          const frag = document.createDocumentFragment();
          for (let i = 0; i < 12000; i++) {
            const inp = document.createElement('input');
            inp.disabled = true;
            inp.style.display = 'none';
            frag.appendChild(inp);
          }
          combo.appendChild(frag);
          window.__gcsCount = 0;
          const origGcs = window.getComputedStyle.bind(window);
          window.getComputedStyle = function(el, pseudo) {
            window.__gcsCount++;
            return origGcs(el, pseudo);
          };
        </script>
      </body></html>`);

      await page.evaluate(extractVisualAtomsInBrowser, { maxDomNodesVisited: 30 });
      const gcsCount = await page.evaluate(() => (window as unknown as { __gcsCount: number }).__gcsCount);
      // Bounded O(budget), NEVER 12,000+ style reads!
      expect(gcsCount).toBeLessThan(1000);

      const fullCap = unpackExtractedVisualAtomsResult(
        await page.evaluate(extractVisualAtomsInBrowser, {}),
      );
      expect(fullCap.atoms.some((a) => a.selector === '#span-wrap')).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('#7 detects 160px-tall 4+1 Query filter bar with <button type="submit"> and rejects 88px-tall Save form with default <button>', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      // 88px-tall Save form with default <button> (implicit submit): MUST be 0 FP
      await page.setContent(`<!doctype html><html><body style="margin:24px;font-family:sans-serif;">
        <form id="short-save-form" style="width:980px;height:88px;display:flex;align-items:center;gap:10px;">
          <input placeholder="First" style="width:130px;height:32px;border:1px solid #cbd5e1;" />
          <input placeholder="Last" style="width:130px;height:32px;border:1px solid #cbd5e1;" />
          <input placeholder="Email" style="width:130px;height:32px;border:1px solid #cbd5e1;" />
          <input placeholder="Phone" style="width:130px;height:32px;border:1px solid #cbd5e1;" />
          <span style="display:inline-flex;align-items:center;gap:6px;"><label for="sv-role">Role</label><select id="sv-role" style="width:110px;height:32px;"><option>User</option></select></span>
          <button style="height:32px;padding:0 14px;">Save</button>
        </form>
      </body></html>`);
      const saveDec = decodeStandards(await page.evaluate(compiledStandards.fn, {}));
      expect(saveDec.workspace?.peerFilterGroups ?? []).toEqual([]);

      // 160px-tall wrapped 4+1 Query filter bar (2+2+1 rows) with <button type="submit">: MUST detect
      await page.setContent(`<!doctype html><html><body style="margin:24px;font-family:sans-serif;">
        <form id="tall-query-bar" style="width:620px;height:160px;display:grid;grid-template-columns:repeat(2, 260px);gap:16px;align-items:center;">
          <input placeholder="App ID" style="width:240px;height:32px;border:1px solid #cbd5e1;" />
          <input placeholder="Ad Unit" style="width:240px;height:32px;border:1px solid #cbd5e1;" />
          <input placeholder="Channel" style="width:240px;height:32px;border:1px solid #cbd5e1;" />
          <input placeholder="Region" style="width:240px;height:32px;border:1px solid #cbd5e1;" />
          <div style="display:flex;align-items:center;gap:6px;"><label for="qf-st">Status</label><select id="qf-st" style="width:150px;height:32px;"><option>All</option></select></div>
          <div><button type="submit" style="height:32px;padding:0 16px;">Query</button></div>
        </form>
      </body></html>`);
      const queryDec = decodeStandards(await page.evaluate(compiledStandards.fn, {}));
      expect((queryDec.workspace?.peerFilterGroups ?? []).length).toBeGreaterThanOrEqual(1);
    } finally {
      await page.close();
    }
  });

  it('#8 recognizes Portuguese Fechar+×, Italian Chiudi, Russian Закрыть, and arbitrary-language × corner close buttons while never exempting <svg aria-label="Help">', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      const renderModal = (btnHtml: string) => `<!doctype html><html><head><style>
        body { margin: 24px; font-family: sans-serif; }
        h2, p { margin: 0; }
        .dlg { position: relative; width: 420px; padding: 20px 24px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; }
        .corner { position: absolute; top: 10px; right: 10px; width: 24px; height: 24px; border: 0; background: transparent; padding: 0; }
      </style></head><body>
        <div id="dlg" role="dialog" aria-modal="true" class="dlg">
          ${btnHtml}
          <h2>Dialog Title</h2>
          <p>Body paragraph content.</p>
        </div>
      </body></html>`;

      for (const btnHtml of [
        '<button id="cbtn" class="corner" type="button" aria-label="Fechar">×</button>',
        '<button id="cbtn" class="corner" type="button" aria-label="Chiudi"><svg width="14" height="14"><path d="M2 2L12 12"/></svg></button>',
        '<button id="cbtn" class="corner" type="button" aria-label="Закрыть"><svg width="14" height="14"><path d="M2 2L12 12"/></svg></button>',
        '<button id="cbtn" class="corner" type="button" aria-label="Sulje">×</button>',
      ]) {
        await page.setContent(renderModal(btnHtml));
        const cap = unpackExtractedVisualAtomsResult(
          await page.evaluate(extractVisualAtomsInBrowser, {}),
        );
        expect(cap.atoms.find((a) => a.selector === '#cbtn')?.isFloatingTool).toBe(true);
        const res = analyzeAtomsAndOptical({ ...cap, checkPillOptical: false });
        expect(
          res.findings.filter(
            (f) =>
              f.subject.selector === '#dlg' &&
              (f.rule === 'card-padding-asymmetry' || f.rule === 'card-padding-vertical-asymmetry'),
          ),
        ).toEqual([]);
      }

      // Negative control: Help icon must NOT be exempted
      await page.setContent(
        renderModal(
          '<button id="cbtn" class="corner" type="button"><svg width="16" height="16" aria-label="Help"><circle cx="8" cy="8" r="7"/></svg></button>',
        ),
      );
      const helpCap = unpackExtractedVisualAtomsResult(
        await page.evaluate(extractVisualAtomsInBrowser, {}),
      );
      expect(helpCap.atoms.find((a) => a.selector === '#cbtn')?.isFloatingTool).toBeUndefined();
    } finally {
      await page.close();
    }
  });

  it('#10 executes exact planned viewport from planCoverage (1200, not 600) when maxObservations=1', async () => {
    const planRes = await scanPlan({
      urls: [`${baseUrl}/plan-order`],
      viewports: [
        { id: 'narrow', label: 'Narrow', width: 600, height: 800 },
        { id: 'wide', label: 'Wide', width: 1200, height: 800 },
      ],
      coverageMode: 'enhanced',
      maxObservations: 1,
      captureScreenshots: 'never',
    });
    expect(planRes.results).toHaveLength(1);
    expect(planRes.results[0].viewport.width).toBe(1200);
  });

  it('#11 caps 65-char landmark role to <= 64 chars (passes decodeDynamic) and builds cross-realm #host >>> #target inside same-origin iframe', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><html><body>
        <header role="${'r'.repeat(65)}" style="width:600px;height:64px;background:#eee;">Top</header>
      </body></html>`);
      const rawDyn = await page.evaluate(collectDynamic, { includeLandmarks: true });
      const decDyn = decodeDynamic(rawDyn);
      expect(decDyn.landmarks).toBeDefined();
      expect(decDyn.landmarks!.truncated).toBe(true);
      expect(decDyn.landmarks!.landmarks[0].role.length).toBeLessThanOrEqual(MAX_LANDMARK_ROLE_LEN);

      await page.goto(`${baseUrl}/iframe-shadow-parent`, { waitUntil: 'networkidle' });
      const compiledSel = compileTestBrowserEntry<void, string>(
        'src/adapters/web/page-shared/selectors.ts',
        'buildSelector',
      );
      const sel = await page.evaluate((fnSrc) => {
        const iframe = document.getElementById('child-frame') as HTMLIFrameElement;
        const host = iframe.contentDocument!.getElementById('host')!;
        const target = host.shadowRoot!.getElementById('target')!;
        const build = new Function(`return (${fnSrc})`)() as (el: Element) => string;
        return build(target);
      }, compiledSel.fn.toString());
      expect(sel).toBe('#host >>> #target');
    } finally {
      await page.close();
    }
  });
});
