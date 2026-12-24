import http from 'node:http';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleConsentSurface } from '../../../src/adapters/web/coverage/consent.js';
import { decodeDynamic } from '../../../src/adapters/web/extractor/wire/dynamic/decode.js';
import { MAX_STYLE_SELECTOR_LEN } from '../../../src/adapters/web/extractor/wire/limits.js';
import { collectDynamic } from '../../../src/adapters/web/programs/collectDynamic.js';

let server: http.Server;
let baseUrl = '';
let browser: Browser;

const pages: Record<string, string> = {
  '/mousedown-submit': `<!doctype html><html><body>
    <form id="f" onsubmit="window.__submitted = (window.__submitted || 0) + 1; return false;">
      <div role="dialog" aria-modal="true" style="position:fixed;inset:20px;background:#fff;z-index:100;padding:24px;">
        <p>We use cookies for analytics and personalization.</p>
        <button id="reject-btn" type="button" onmousedown="this.type='submit'">Reject all</button>
      </div>
    </form>
  </body></html>`,
  '/pointerdown-capture': `<!doctype html><html><body>
    <form id="f" onsubmit="window.__submitted = (window.__submitted || 0) + 1; return false;">
      <div role="dialog" aria-modal="true" style="position:fixed;inset:20px;background:#fff;z-index:100;padding:24px;">
        <p>We use cookies on this site.</p>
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
  '/tail-captcha': `<!doctype html><html><body>
    <div id="filler">${'lorem ipsum '.repeat(900)}</div>
    <div role="dialog" aria-modal="true" style="position:fixed;inset:20px;background:#fff;z-index:100;padding:24px;">
      <p>Cookie consent preferences</p>
      <button id="reject-btn" type="button">Reject all</button>
    </div>
    <script>
      document.getElementById('reject-btn').addEventListener('pointerenter', () => {
        if (!document.getElementById('late-captcha')) {
          const d = document.createElement('div');
          d.id = 'late-captcha';
          d.textContent = 'Please verify you are human before continuing.';
          document.body.appendChild(d);
        }
      });
    </script>
  </body></html>`,
  '/long-landmark': `<!doctype html><html><body>
    <main data-testid="${'x'.repeat(508)}" style="width:600px;height:300px;background:#eee;">
      <p>Content</p>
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

describe('Round 2 Group 2 Chromium regressions (#8, #11)', () => {
  it('#8A blocks mousedown mutation to type=submit with 0 form submissions', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.goto(`${baseUrl}/mousedown-submit`);
      const res = await handleConsentSurface(page, { mode: 'dismiss' });
      const submitted = await page.evaluate(() => (window as unknown as { __submitted?: number }).__submitted ?? 0);
      expect(submitted).toBe(0);
      expect(res.actionTaken).toBe('aborted-mutated');
    } finally {
      await page.close();
    }
  });

  it('#8B blocks pointerdown setPointerCapture + type=submit with 0 form submissions', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.goto(`${baseUrl}/pointerdown-capture`);
      const res = await handleConsentSurface(page, { mode: 'dismiss' });
      const submitted = await page.evaluate(() => (window as unknown as { __submitted?: number }).__submitted ?? 0);
      expect(submitted).toBe(0);
      expect(res.actionTaken).toBe('aborted-mutated');
    } finally {
      await page.close();
    }
  });

  it('#8C detects human-verification text appended past char 8000 after hover', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.goto(`${baseUrl}/tail-captcha`);
      const res = await handleConsentSurface(page, { mode: 'dismiss' });
      expect(res.actionTaken).toBe('captcha-blocked');
    } finally {
      await page.close();
    }
  });

  it('#11 clamps 508-char landmark data-testid selector to <= 512 and passes decodeDynamic', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.goto(`${baseUrl}/long-landmark`);
      const raw = await page.evaluate(collectDynamic, { includeLandmarks: true });
      const decoded = decodeDynamic(raw);
      expect(decoded.landmarks).toBeDefined();
      expect(decoded.landmarks!.truncated).toBe(true);
      expect(decoded.landmarks!.landmarks.length).toBeGreaterThan(0);
      for (const lm of decoded.landmarks!.landmarks) {
        expect(lm.selector.length).toBeLessThanOrEqual(MAX_STYLE_SELECTOR_LEN);
      }
    } finally {
      await page.close();
    }
  });
});
