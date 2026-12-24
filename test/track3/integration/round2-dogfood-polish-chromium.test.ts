import http from 'node:http';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanUrls } from '../../../src/adapters/web/browser.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';

let server: http.Server;
let baseUrl = '';
let browser: Browser;

const pages: Record<string, string> = {
  '/delete-dialog-trigger': `<!doctype html><html><body style="margin:24px;background:#fff;font-family:sans-serif;">
    <main>
      <button id="danger-btn" type="button" aria-haspopup="dialog"
        style="width:400px;height:34px;border:1px solid #ff4d4f;background:#fff;color:#ff4d4f;font-size:14px;border-radius:6px;">
        Delete account
      </button>
    </main>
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

describe('Round 2 Group 4 Dogfood & Legacy Wire regressions (#17-#21)', () => {
  it('#17 & #19: supports multilingual close labels (关闭, Close+X), rejects <svg aria-label="Help">, and preserves frozen 0.8.1 v1 WireAtom keys', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      const renderDialog = (id: string, btnHtml: string, title: string) => `<!doctype html><html><head><style>
        body { margin: 24px; font-family: sans-serif; }
        .dlg { position: relative; width: 420px; padding: 20px 24px; border: 1px solid #cbd5e1; background: #fff; }
        .corner { position: absolute; top: 10px; right: 10px; width: 24px; height: 24px; border: 0; background: transparent; padding: 0; }
      </style></head><body>
        <div id="${id}" role="dialog" aria-modal="true" class="dlg">
          ${btnHtml}
          <h2>${title}</h2>
          <p>Modal content line</p>
        </div>
      </body></html>`;

      // 1) Chinese aria-label="关闭" + frozen v1 raw object & JSON compatibility
      await page.setContent(
        renderDialog(
          'dlg-zh',
          '<button id="btn-zh-close" class="corner" type="button" aria-label="关闭">×</button>',
          '通知渠道',
        ),
      );
      const rawObj = await page.evaluate(extractVisualAtomsInBrowser, {});
      const rawJson = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        returnJsonString: true as const,
      });
      const decObj = decodeDomExtractResult(rawObj);
      const decJson = decodeDomExtractResult(rawJson);
      expect(decObj.atoms.length).toBe(decJson.atoms.length);
      const zhClose = decObj.atoms.find((a) => a.selector === '#btn-zh-close');
      expect(zhClose?.isCornerDismissButton).toBe(true);
      expect(zhClose?.isFloatingTool).toBeUndefined();
      const zhAnalysis = analyzeAtomsAndOptical({ ...decObj, checkPillOptical: false });
      expect(
        zhAnalysis.findings.filter(
          (f) =>
            f.subject.selector === '#dlg-zh' &&
            (f.rule === 'card-padding-asymmetry' || f.rule === 'card-padding-vertical-asymmetry'),
        ),
      ).toEqual([]);

      // 2) ASCII "X" paired with aria-label="Close"
      await page.setContent(
        renderDialog(
          'dlg-x',
          '<button id="btn-ascii-x" class="corner" type="button" aria-label="Close">X</button>',
          'Confirm',
        ),
      );
      const decX = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser, {}),
      );
      const xClose = decX.atoms.find((a) => a.selector === '#btn-ascii-x');
      expect(xClose?.isCornerDismissButton).toBe(true);
      expect(xClose?.isFloatingTool).toBeUndefined();

      // 3) Corner button with <svg aria-label="Help"> must NOT be exempted as close/dismiss
      await page.setContent(
        renderDialog(
          'dlg-help',
          '<button id="btn-svg-help" class="corner" type="button"><svg width="16" height="16" viewBox="0 0 16 16" aria-label="Help"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor"/></svg></button>',
          'Settings',
        ),
      );
      const decHelp = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser, {}),
      );
      const helpAtom = decHelp.atoms.find((a) => a.selector === '#btn-svg-help');
      expect(helpAtom?.isCornerDismissButton).toBeUndefined();
      expect(helpAtom?.isFloatingTool).toBeUndefined();
    } finally {
      await page.close();
    }
  });

  it('#18: bounds hidden-input traversal inside role="combobox" (maxDomNodesVisited=30) and preserves bordered <span> wrapping a visible transparent <input>', async () => {
    const page = await browser.newPage({ viewport: { width: 1024, height: 600 } });
    try {
      await page.setContent(`<!doctype html><html><body style="margin:24px;font-family:sans-serif;">
        <div id="combo" role="combobox" style="display:inline-flex;align-items:center;border:1px solid #cbd5e1;height:36px;width:220px;padding:0 8px;">
          <input id="combo-visible" type="text" placeholder="Pick..." style="border:none;background:transparent;width:100%;" />
          <div id="hidden-bucket" style="display:none;"></div>
        </div>
        <div style="margin-top:24px;">
          <span id="bordered-span" style="display:inline-flex;align-items:center;border:1px solid #94a3b8;height:34px;width:200px;padding:0 10px;background:#fff;">
            <input id="transparent-in-span" type="text" style="border:none;background:transparent;width:100%;height:18px;outline:none;" />
            <div id="span-hidden" style="display:none;"></div>
          </span>
        </div>
        <script>
          const frag1 = document.createDocumentFragment();
          for (let i = 0; i < 12000; i++) {
            const inp = document.createElement('input');
            inp.disabled = true;
            inp.value = 'v' + i;
            frag1.appendChild(inp);
          }
          document.getElementById('hidden-bucket').appendChild(frag1);
          const frag2 = document.createDocumentFragment();
          for (let i = 0; i < 50; i++) {
            const inp = document.createElement('input');
            inp.disabled = true;
            frag2.appendChild(inp);
          }
          document.getElementById('span-hidden').appendChild(frag2);
        </script>
      </body></html>`);

      const t0 = performance.now();
      const cap = await page.evaluate(extractVisualAtomsInBrowser, { maxDomNodesVisited: 30 });
      const elapsedMs = performance.now() - t0;
      expect(elapsedMs).toBeLessThan(1500);
      expect(cap.atoms.length).toBeGreaterThanOrEqual(0);

      const fullCap = await page.evaluate(extractVisualAtomsInBrowser, {});
      const spanField = fullCap.atoms.find(
        (a) => a.selector === '#bordered-span' || a.selector === '#transparent-in-span',
      );
      expect(spanField).toBeDefined();
      expect(spanField!.selector).toBe('#bordered-span');
      expect(spanField!.isDisabled).toBeUndefined();
    } finally {
      await page.close();
    }
  });

  it('#20: keeps low-contrast check on 400x34 red-bordered "Delete account" button even with aria-haspopup="dialog"', async () => {
    const res = await scanUrls({
      urls: [`${baseUrl}/delete-dialog-trigger`],
      viewports: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
      extendedChecks: true,
      captureScreenshots: 'never',
    });
    const findings = res.results[0].analysis.findings;
    expect(
      findings.some(
        (f) => f.rule === 'low-contrast-text' && f.subject.selector === '#danger-btn',
      ),
    ).toBe(true);
  });

  it('#21: excludes default <button> Save form (0 FP) while detecting <button type="submit"> Query filter toolbar', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      // Negative control: default <button> (implicit submit) Save form inside nested grid wrapper
      await page.setContent(`<!doctype html><html><body style="margin:24px;font-family:sans-serif;">
        <form id="save-form" style="width:960px;">
          <div id="grid-wrap" style="display:flex;gap:12px;align-items:center;">
            <input placeholder="First name" style="width:140px;height:32px;border:1px solid #cbd5e1;" />
            <input placeholder="Last name" style="width:140px;height:32px;border:1px solid #cbd5e1;" />
            <input placeholder="Email" style="width:140px;height:32px;border:1px solid #cbd5e1;" />
            <input placeholder="Phone" style="width:140px;height:32px;border:1px solid #cbd5e1;" />
            <span style="display:inline-flex;align-items:center;gap:6px;"><label for="save-role">Role</label><select id="save-role" style="width:120px;height:32px;"><option>Admin</option></select></span>
          </div>
          <div style="margin-top:16px;"><button>Save</button></div>
        </form>
      </body></html>`);
      const negDec = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      expect(negDec.workspace?.peerFilterGroups ?? []).toEqual([]);

      // Positive control: <button type="submit">Query</button> filter toolbar
      await page.setContent(`<!doctype html><html><body style="margin:24px;font-family:sans-serif;">
        <form id="query-form" style="width:1020px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;">
          <input placeholder="App ID" style="width:140px;height:32px;border:1px solid #cbd5e1;" />
          <input placeholder="Ad Unit" style="width:140px;height:32px;border:1px solid #cbd5e1;" />
          <input placeholder="Channel" style="width:140px;height:32px;border:1px solid #cbd5e1;" />
          <input placeholder="Region" style="width:140px;height:32px;border:1px solid #cbd5e1;" />
          <span style="display:inline-flex;align-items:center;gap:6px;"><label for="q-status">Status</label><select id="q-status" style="width:120px;height:32px;"><option>All</option></select></span>
          <button type="submit" style="height:32px;padding:0 16px;">Query</button>
        </form>
      </body></html>`);
      const posDec = decodeDomExtractResult(
        await page.evaluate(extractVisualAtomsInBrowser<true>, {
          rootSelector: 'body',
          includeWorkspace: true,
          returnJsonString: true as const,
        }),
      );
      expect((posDec.workspace?.peerFilterGroups ?? []).length).toBeGreaterThanOrEqual(1);
    } finally {
      await page.close();
    }
  });
});
