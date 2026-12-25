import http from 'node:http';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanUrls } from '../../../src/adapters/web/browser.js';
import { handleConsentSurface } from '../../../src/adapters/web/coverage/consent.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { decodeDynamic } from '../../../src/adapters/web/extractor/wire/dynamic/decode.js';
import { MAX_LANDMARK_ROLE_LEN, MAX_LANDMARK_TAG_LEN } from '../../../src/adapters/web/extractor/wire/limits.js';
import { buildSelector } from '../../../src/adapters/web/page-shared/selectors.js';
import { collectDynamic } from '../../../src/adapters/web/programs/collectDynamic.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';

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
  '/tall-3200': `<!doctype html><html><body style="margin:0;height:3200px;"><main style="padding:24px;"><button style="width:120px;height:36px;">Top CTA</button></main></body></html>`,
  '/tall-menu': `<!doctype html><html><body style="margin:0;height:2000px;"><main style="padding:24px;">
    <button id="menu-trigger" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="action-menu" style="width:120px;height:36px;">Actions</button>
    <div id="action-menu" role="menu" hidden style="position:fixed;top:72px;left:24px;width:180px;background:#fff;border:1px solid #d9d9d9;padding:8px;">
      <button role="menuitem" type="button" style="display:block;width:100%;height:32px;">Export CSV</button>
      <button role="menuitem" type="button" style="display:block;width:100%;height:32px;">Duplicate</button>
    </div>
    <script>
      const trig = document.getElementById('menu-trigger');
      const menu = document.getElementById('action-menu');
      trig.addEventListener('click', () => {
        const open = menu.hasAttribute('hidden');
        if (open) menu.removeAttribute('hidden'); else menu.setAttribute('hidden', '');
        trig.setAttribute('aria-expanded', String(open));
      });
    </script>
  </main></body></html>`,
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

      const fullCap = decodeDomExtractResult(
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
      const saveDec = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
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
      const queryDec = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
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
        const cap = decodeDomExtractResult(
          await page.evaluate(extractVisualAtomsInBrowser, {}),
        );
        const cbtn = cap.atoms.find((a) => a.selector === '#cbtn');
        expect(cbtn?.isCornerDismissButton).toBe(true);
        expect(cbtn?.isFloatingTool).toBeUndefined();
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
      const helpCap = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser, {}),
      );
      const helpBtn = helpCap.atoms.find((a) => a.selector === '#cbtn');
      expect(helpBtn?.isCornerDismissButton).toBeUndefined();
      expect(helpBtn?.isFloatingTool).toBeUndefined();
    } finally {
      await page.close();
    }
  });

  it('#10 executes exact planned viewport from planCoverage (600, matching explicit order) when maxObservations=1', async () => {
    const planRes = await scanUrls({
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
    expect(planRes.results[0].viewport.width).toBe(600);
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
      const childFrame = page.frame({ url: /iframe-shadow-child/ });
      expect(childFrame).toBeTruthy();
      const childCap = decodeDomExtractResult(
        await childFrame!.evaluate(extractVisualAtomsInBrowser<true>, {
          returnJsonString: true as const,
        }),
      );
      expect(childCap.atoms.some((a) => a.selector === '#target')).toBe(true);
      // Direct cross-realm ShadowRoot check on page-shared/selectors buildSelector (no instanceof ShadowRoot)
      const foreignDoc = {
        nodeType: 9,
        querySelectorAll: () => [foreignHost],
      };
      const foreignHost = {
        nodeType: 1,
        id: 'host',
        tagName: 'DIV',
        localName: 'div',
        parentElement: null,
        ownerDocument: foreignDoc,
        getAttribute: () => null,
        getRootNode: () => foreignDoc,
      };
      const foreignShadow = {
        nodeType: 11,
        host: foreignHost,
        querySelectorAll: () => [foreignTarget],
      };
      const foreignTarget = {
        nodeType: 1,
        id: 'target',
        tagName: 'BUTTON',
        localName: 'button',
        parentElement: null,
        ownerDocument: foreignDoc,
        getAttribute: () => null,
        getRootNode: () => foreignShadow,
      };
      expect(buildSelector(foreignTarget as unknown as Element)).toBe('#host >>> #target');
    } finally {
      await page.close();
    }
  });

  it('A1: recognizes Close settings (× & SVG), Fechar configurações (× & SVG), and Finnish Sulje + X-SVG with 0 card-padding FP', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      const renderDialog = (btnHtml: string) => `<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 0; background: #f5f5f5; }
        #dlg { position: relative; width: 480px; margin: 40px auto; background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 20px 24px; }
        .corner { position: absolute; top: 12px; right: 12px; width: 32px; height: 32px; border: 0; background: transparent; display: flex; align-items: center; justify-content: center; }
        h2, p { margin: 0; }
      </style></head><body>
        <div id="dlg" role="dialog" aria-modal="true">
          ${btnHtml}
          <h2 style="font-size:18px;margin-bottom:12px;">Dialog Settings</h2>
          <p style="font-size:14px;line-height:1.5;">Symmetric 20px 24px dialog body.</p>
        </div>
      </body></html>`;

      const xSvg = '<svg width="14" height="14" viewBox="0 0 14 14"><line x1="2" y1="2" x2="12" y2="12" stroke="currentColor" stroke-width="2"/><line x1="12" y1="2" x2="2" y2="12" stroke="currentColor" stroke-width="2"/></svg>';
      const xPathSvg = '<svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 2L12 12M12 2L2 12" stroke="currentColor" stroke-width="2"/></svg>';

      for (const btnHtml of [
        '<button id="cbtn" class="corner" type="button" aria-label="Close settings">×</button>',
        `<button id="cbtn" class="corner" type="button" aria-label="Close settings">${xSvg}</button>`,
        '<button id="cbtn" class="corner" type="button" aria-label="Fechar configurações">×</button>',
        `<button id="cbtn" class="corner" type="button" aria-label="Fechar configurações">${xPathSvg}</button>`,
        `<button id="cbtn" class="corner" type="button" aria-label="Sulje">${xSvg}</button>`,
      ]) {
        await page.setContent(renderDialog(btnHtml));
        const cap = decodeDomExtractResult(
          await page.evaluate(extractVisualAtomsInBrowser, {}),
        );
        const cbtn = cap.atoms.find((a) => a.selector === '#cbtn');
        expect(cbtn?.isCornerDismissButton).toBe(true);
        expect(cbtn?.isFloatingTool).toBeUndefined();
        const res = analyzeAtomsAndOptical({ ...cap, checkPillOptical: false });
        expect(
          res.findings.filter(
            (f) =>
              f.subject.selector === '#dlg' &&
              (f.rule === 'card-padding-asymmetry' || f.rule === 'card-padding-vertical-asymmetry'),
          ),
        ).toEqual([]);
      }
    } finally {
      await page.close();
    }
  });

  it('A2: eliminates 160px/161px button-width cliff and detects Chinese 查询 and SVG aria-label="Query" filter bars', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      // 1) 88px-tall single-row Save form at BOTH 160px and 161px button width -> 0 FP
      for (const btnWidth of [160, 161]) {
        await page.setContent(`<!doctype html><html><body style="margin:24px;">
          <form id="save-form" style="display:flex;gap:8px;align-items:center;height:88px;width:960px;">
            <input style="width:120px;height:32px;" placeholder="A"/>
            <input style="width:120px;height:32px;" placeholder="B"/>
            <input style="width:120px;height:32px;" placeholder="C"/>
            <input style="width:120px;height:32px;" placeholder="D"/>
            <label for="e-in" style="font-size:13px;">Name</label>
            <input id="e-in" style="width:120px;height:32px;"/>
            <button style="width:${btnWidth}px;height:32px;">Save</button>
          </form>
        </body></html>`);
        const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        });
        const decoded = decodeDomExtractResult(raw);
        expect(decoded.workspace?.peerFilterGroups ?? []).toHaveLength(0);
      }

      // 2) 160px-tall 2-column type="submit" Query filter bar at 160px & 161px, Chinese 查询, and SVG aria-label="Query" -> all detected!
      const filterCases = [
        { btnHtml: '<button type="submit" style="width:160px;height:32px;">Query</button>' },
        { btnHtml: '<button type="submit" style="width:161px;height:32px;">Query</button>' },
        { btnHtml: '<button type="submit" style="width:120px;height:32px;">查询</button>' },
        { btnHtml: '<button type="submit" aria-label="Query" style="width:40px;height:32px;"><svg width="16" height="16"><circle cx="7" cy="7" r="5"/></svg></button>' },
      ];
      for (const fc of filterCases) {
        await page.setContent(`<!doctype html><html><body style="margin:24px;">
          <form id="filter-bar" style="display:grid;grid-template-columns:repeat(2,280px);gap:12px;width:620px;height:160px;align-content:start;">
            <div style="display:flex;align-items:center;gap:6px;"><label for="f1">Status</label><input id="f1" style="width:160px;height:32px;"/></div>
            <div><input placeholder="Owner" style="width:180px;height:32px;"/></div>
            <div><input placeholder="Keyword" style="width:180px;height:32px;"/></div>
            <div><input placeholder="Region" style="width:180px;height:32px;"/></div>
            <div><input placeholder="Tag" style="width:180px;height:32px;"/></div>
            <div>${fc.btnHtml}</div>
          </form>
        </body></html>`);
        const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        });
        const decoded = decodeDomExtractResult(raw);
        expect(decoded.workspace?.peerFilterGroups.length).toBeGreaterThanOrEqual(1);
      }
    } finally {
      await page.close();
    }
  });

  it('B1 E2E: preserves duplicate URL/viewport fold=[0,0] on 3200px page and fold-0 menu layer slot under maxObservations=3', async () => {
    const dupUrlRes = await scanUrls({
      urls: [`${baseUrl}/tall-3200`, `${baseUrl}/tall-3200`],
      viewports: [{ id: 'sq', label: '600x600', width: 600, height: 600 }],
      coverageMode: 'enhanced',
      folds: 1,
      captureScreenshots: 'never',
    });
    expect(dupUrlRes.results).toHaveLength(2);
    expect(dupUrlRes.results.map((v) => v.foldIndex ?? 0)).toEqual([0, 0]);
    expect(dupUrlRes.results.map((v) => v.scrollY ?? 0)).toEqual([0, 0]);

    const dupVpRes = await scanUrls({
      urls: [`${baseUrl}/tall-3200`],
      viewports: [
        { id: 'sq', label: '600x600', width: 600, height: 600 },
        { id: 'sq', label: '600x600', width: 600, height: 600 },
      ],
      coverageMode: 'enhanced',
      folds: 1,
      captureScreenshots: 'never',
    });
    expect(dupVpRes.results).toHaveLength(2);
    expect(dupVpRes.results.map((v) => v.foldIndex ?? 0)).toEqual([0, 0]);

    const menuRes = await scanUrls({
      urls: [`${baseUrl}/tall-menu`],
      viewports: [{ id: 'desk', label: '1280x800', width: 1280, height: 800 }],
      coverageMode: 'enhanced',
      folds: 2,
      exploreLayers: true,
      maxLayersPerPage: 1,
      maxObservations: 3,
      captureScreenshots: 'never',
    });
    // Fold 0 gets layerSlots=2 (base + menu layer!), fold 1 gets layerSlots=1 (base only)
    expect(menuRes.results.some((v) => v.layer && v.layer.kind !== 'base')).toBe(true);
  }, 30_000);

  it('B3 E2E: caps 65-char custom element tag cleanly in collectDynamic style & landmark channels', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      const longTag = `x-${'a'.repeat(63)}`;
      await page.setContent(`<!doctype html><html><body>
        <${longTag} id="t" role="main" style="display:block;width:400px;height:120px;background:#eef;">Custom Tag</${longTag}>
      </body></html>`);
      const rawDyn = await page.evaluate(collectDynamic, {
        includeStyles: true,
        includeLandmarks: true,
        targetSelectors: ['#t'],
      });
      const decDyn = decodeDynamic(rawDyn);
      expect(decDyn.styles?.nodes.length).toBeGreaterThan(0);
      expect(decDyn.styles!.truncated).toBe(true);
      expect(decDyn.styles!.nodes[0].tag.length).toBeLessThanOrEqual(MAX_LANDMARK_TAG_LEN);
      expect(decDyn.landmarks!.landmarks[0].tag.length).toBeLessThanOrEqual(MAX_LANDMARK_TAG_LEN);
    } finally {
      await page.close();
    }
  });

  it('Round 4 #1: rejects endpoint-touching chevron M5 2L11 8M11 8L5 14 (aria-label="下一项") while keeping real crossing X icons', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      const renderDlg = (btnHtml: string) => `<!doctype html><html><head><style>
        * { box-sizing: border-box; }
        body { margin: 0; background: #f5f5f5; }
        #dlg { position: relative; width: 480px; margin: 40px auto; background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 20px 24px; }
        .corner { position: absolute; top: 12px; right: 12px; width: 32px; height: 32px; border: 0; background: transparent; display: flex; align-items: center; justify-content: center; }
        h2, p { margin: 0; }
      </style></head><body>
        <div id="dlg" role="dialog" aria-modal="true">
          ${btnHtml}
          <h2 style="font-size:18px;margin-bottom:12px;">Dialog</h2>
          <p style="font-size:14px;line-height:1.5;">Body text.</p>
        </div>
      </body></html>`;

      // Chevron arrow touching only at endpoint (11,8) MUST NOT be treated as corner dismiss icon
      await page.setContent(
        renderDlg(
          '<button id="cbtn" class="corner" type="button" aria-label="下一项"><svg width="16" height="16" viewBox="0 0 16 16"><path d="M5 2L11 8M11 8L5 14" stroke="currentColor" stroke-width="2" fill="none"/></svg></button>',
        ),
      );
      const chevronCap = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser, {}),
      );
      const chevronBtn = chevronCap.atoms.find((a) => a.selector === '#cbtn');
      expect(chevronBtn?.isCornerDismissButton).toBeUndefined();
      expect(chevronBtn?.isFloatingTool).toBeUndefined();

      // Real interior-crossing X path MUST still pass
      await page.setContent(
        renderDlg(
          '<button id="cbtn" class="corner" type="button" aria-label="Sulje"><svg width="16" height="16" viewBox="0 0 16 16"><path d="M3 3L13 13M13 3L3 13" stroke="currentColor" stroke-width="2" fill="none"/></svg></button>',
        ),
      );
      const xCap = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser, {}),
      );
      const xBtn = xCap.atoms.find((a) => a.selector === '#cbtn');
      expect(xBtn?.isCornerDismissButton).toBe(true);
      expect(xBtn?.isFloatingTool).toBeUndefined();
    } finally {
      await page.close();
    }
  });

  it('Round 4 #2: AccName precedence keeps button aria-label="Query" over child <svg aria-hidden="true"><title>Magnifier</title></svg> across 40/160/161px', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      for (const w of [40, 160, 161]) {
        await page.setContent(`<!doctype html><html><body style="margin:24px;">
          <form id="filter-bar" style="display:grid;grid-template-columns:repeat(2,280px);gap:12px;width:620px;height:160px;align-content:start;">
            <div style="display:flex;align-items:center;gap:6px;"><label for="f1">Status</label><input id="f1" style="width:160px;height:32px;"/></div>
            <div><input placeholder="Owner" style="width:180px;height:32px;"/></div>
            <div><input placeholder="Keyword" style="width:180px;height:32px;"/></div>
            <div><input placeholder="Region" style="width:180px;height:32px;"/></div>
            <div><input placeholder="Tag" style="width:180px;height:32px;"/></div>
            <div><button type="submit" aria-label="Query" style="width:${w}px;height:32px;"><svg aria-hidden="true" width="16" height="16"><title>Magnifier</title><circle cx="7" cy="7" r="5"/></svg></button></div>
          </form>
        </body></html>`);
        const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        });
        const decoded = decodeDomExtractResult(raw);
        expect(decoded.workspace?.peerFilterGroups.length).toBeGreaterThanOrEqual(1);
      }
    } finally {
      await page.close();
    }
  });

  it('Round 4 #3: non-native div[role="button"] mutating on mousedown produces 0 window-capture click events and restores DOM cleanly', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><html><body>
        <script>
          window.__windowClicks = 0;
          window.addEventListener('click', () => { window.__windowClicks++; }, true);
        </script>
        <div role="dialog" aria-modal="true" style="position:fixed;inset:20px;background:#fff;z-index:100;padding:24px;">
          <p>We use cookies for analytics.</p>
          <div id="div-reject" role="button" tabindex="0" style="display:inline-block;padding:8px 16px;border:1px solid #ccc;cursor:pointer;">Reject all</div>
        </div>
        <script>
          const d = document.getElementById('div-reject');
          d.addEventListener('mousedown', () => { d.textContent = 'Accept all'; });
        </script>
      </body></html>`);
      const res = await handleConsentSurface(page, { mode: 'dismiss', ownedPage: true });
      expect(res.dismissed).toBe(false);
      expect(res.actionTaken).toBe('aborted-mutated');
      const state = await page.evaluate(() => ({
        clicks: (window as unknown as { __windowClicks: number }).__windowClicks,
        connected: Boolean(document.getElementById('div-reject')?.isConnected),
      }));
      expect(state.clicks).toBe(0);
      expect(state.connected).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('Round 4 #6: CSS-escapes special #id selectors (<button id="a:b">, <button id="abc.123">) so includeDynamicStyles yields valid targets', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.setContent(`<!doctype html><html><body style="margin:24px;">
        <button id="a:b" style="width:120px;height:36px;">Colon ID</button>
        <button id="abc.123" style="width:120px;height:36px;margin-left:16px;">Dot ID</button>
      </body></html>`);
      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeDynamicStyles: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      const targetSelectors = (decoded.dynamicStyles?.targets ?? []).map((t) => t.selector);
      expect(targetSelectors).toContain('#a\\:b');
      expect(targetSelectors).toContain('#abc\\.123');
    } finally {
      await page.close();
    }
  });
});
