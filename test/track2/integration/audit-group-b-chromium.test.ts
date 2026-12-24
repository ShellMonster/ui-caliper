import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { resolve } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VIEWPORT_PRESETS } from '../../../src/core/geometry.js';
import { handleConsentSurface } from '../../../src/adapters/web/coverage/consent.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { decodeExtendedExtractResult } from '../../../src/adapters/web/extractor/wire/decode-extended.js';
import { scanUrls } from '../../../src/adapters/web/browser.js';

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});

afterAll(async () => {
  await browser?.close();
});

async function withHtmlServer(
  handler: (reqUrl: string) => { status?: number; headers?: Record<string, string>; body: string },
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server: Server = createServer((req, res) => {
    const out = handler(req.url ?? '/');
    res.writeHead(out.status ?? 200, {
      'Content-Type': 'text/html; charset=utf-8',
      ...(out.headers ?? {}),
    });
    res.end(out.body);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind local server');
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

describe('Audit Group B — Real Chromium Consent, URL Redaction, Wire Budget, @layer & Sweep (Items 15-22)', () => {
  it('#15: consent dismiss blocks deep >12-level form submit, post-mousedown mutation, full-page CAPTCHA injection, and input value="Manage settings" aria-label="Reject"', async () => {
    // A: 16-level deep button inside a <form> (default type="submit") must NOT be clicked
    const page1 = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      const openDivs = '<div>'.repeat(16);
      const closeDivs = '</div>'.repeat(16);
      await page1.setContent(`<!doctype html><html><body>
        <form id="f" onsubmit="window.__submitted = true; return false;">
          <div role="dialog" style="position:fixed;left:40px;top:40px;width:480px;height:160px;background:#fff;border:1px solid #ccc;">
            <p>We use cookies for analytics.</p>
            ${openDivs}<button id="deep-btn">Reject all</button>${closeDivs}
          </div>
        </form>
      </body></html>`);
      const res1 = await handleConsentSurface(page1, { mode: 'dismiss', ownedPage: true });
      expect(res1.dismissed).toBe(false);
      expect(await page1.evaluate(() => Boolean((window as unknown as { __submitted?: boolean }).__submitted))).toBe(false);
    } finally {
      await page1.close();
    }

    // B: Post-mousedown mutation to type="submit" must abort before mouseup click fires!
    const page2 = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page2.setContent(`<!doctype html><html><body>
        <form id="f" onsubmit="window.__submitted = true; return false;">
          <div role="dialog" style="position:fixed;left:40px;top:40px;width:480px;height:160px;background:#fff;border:1px solid #ccc;">
            <p>We use cookies for analytics.</p>
            <button id="mut-btn" type="button" onmousedown="this.type='submit'">Reject all</button>
          </div>
        </form>
      </body></html>`);
      const res2 = await handleConsentSurface(page2, { mode: 'dismiss', ownedPage: true });
      expect(res2.dismissed).toBe(false);
      expect(res2.actionTaken).toBe('aborted-mutated');
      expect(await page2.evaluate(() => Boolean((window as unknown as { __submitted?: boolean }).__submitted))).toBe(false);
    } finally {
      await page2.close();
    }

    // C: Hover injects visible human-verification text OUTSIDE the consent dialog -> must abort
    const page3 = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page3.setContent(`<!doctype html><html><body>
        <div id="outside"></div>
        <div role="dialog" style="position:fixed;left:40px;top:40px;width:480px;height:160px;background:#fff;border:1px solid #ccc;">
          <p>We use cookies.</p>
          <button id="hover-btn" type="button" onmouseenter="document.getElementById('outside').textContent='Please verify you are human to continue'" onclick="window.__clicked=true">Reject all</button>
        </div>
      </body></html>`);
      const res3 = await handleConsentSurface(page3, { mode: 'dismiss', ownedPage: true });
      expect(res3.dismissed).toBe(false);
      expect(res3.actionTaken).toBe('captcha-blocked');
      expect(await page3.evaluate(() => Boolean((window as unknown as { __clicked?: boolean }).__clicked))).toBe(false);
    } finally {
      await page3.close();
    }

    // D: <input type="button" value="Manage settings" aria-label="Reject"> must NEVER be clicked
    const page4 = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page4.setContent(`<!doctype html><html><body>
        <div role="dialog" style="position:fixed;left:40px;top:40px;width:480px;height:160px;background:#fff;border:1px solid #ccc;">
          <p>We use cookies.</p>
          <input id="inp-btn" type="button" value="Manage settings" aria-label="Reject" onclick="window.__clicked=true" />
        </div>
      </body></html>`);
      const res4 = await handleConsentSurface(page4, { mode: 'dismiss', ownedPage: true });
      expect(res4.dismissed).toBe(false);
      expect(await page4.evaluate(() => Boolean((window as unknown as { __clicked?: boolean }).__clicked))).toBe(false);
    } finally {
      await page4.close();
    }
  });

  it('#16: default scanUrls redacts query strings & fragments cleanly without leaking secrets', async () => {
    await withHtmlServer(
      () => ({
        body: '<!doctype html><html><body><main><h1>Dashboard</h1><button>Go</button></main></body></html>',
      }),
      async (baseUrl) => {
        const { results } = await scanUrls({
          urls: [`${baseUrl}/page?token=TOPSECRET#fragSecret`],
          viewports: [VIEWPORT_PRESETS['13inch']],
          captureScreenshots: 'never',
          checkPillOptical: false,
          waitAfterLoadMs: 0,
        });
        expect(results).toHaveLength(1);
        expect(results[0].url).toBe(`${baseUrl}/page`);
        expect(results[0].url).not.toContain('TOPSECRET');
        expect(results[0].url).not.toContain('fragSecret');
      },
    );
  });

  it('#17: handles 508-char data-testid under --root-cause, 700 control-char testIds under 2 MiB wire cap, and CSS Cascade 5 @layer a.sub vs @layer b', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      const longTestId = 'x'.repeat(508);
      await page.setContent(`<!doctype html><html><head><style>
        @layer a, b;
        @layer b { #layered-box { width: 220px; } }
        @layer a.sub { #layered-box { width: 110px; } }
      </style></head><body>
        <main>
          <button data-testid="${longTestId}" style="width:140px;height:36px;">Click</button>
          <button id="layered-box" style="height:40px;">Layered</button>
        </main>
      </body></html>`);

      const raw = await page.evaluate(
        extractVisualAtomsInBrowser as unknown as (opts: Record<string, unknown>) => string,
        {
          wireVersion: 2,
          returnJsonString: true,
          includeCoverage: true,
          includeDynamicStyles: true,
        },
      );
      const decoded = decodeExtendedExtractResult(raw);
      expect(decoded.dynamicStyles).toBeDefined();
      expect(decoded.dynamicStyles!.truncated).toBe(true);
      for (const t of decoded.dynamicStyles!.targets) {
        expect(t.selector.length).toBeLessThanOrEqual(512);
      }
      const layeredNode = decoded.dynamicStyles!.nodes.find((n) => n.selector === '#layered-box');
      expect(layeredNode?.authoredWidth).toBe('220px');
    } finally {
      await page.close();
    }

    // 700 elements with control-char testIds must stay under 2 MiB wire limit and decode cleanly!
    const pageCtrl = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await pageCtrl.setContent('<!doctype html><html><body><main id="host"></main></body></html>');
      await pageCtrl.evaluate(() => {
        const host = document.getElementById('host')!;
        const ctrl = '\u0001'.repeat(480);
        for (let i = 0; i < 700; i++) {
          const btn = document.createElement('button');
          btn.setAttribute('data-testid', `${i}-${ctrl}`);
          btn.textContent = `B${i}`;
          btn.style.cssText = 'display:inline-block;width:60px;height:28px;margin:2px;';
          host.appendChild(btn);
        }
      });
      const rawCtrl = await pageCtrl.evaluate(
        extractVisualAtomsInBrowser as unknown as (opts: Record<string, unknown>) => string,
        {
          wireVersion: 2,
          returnJsonString: true,
          includeCoverage: true,
          includeWorkspace: true,
          includeStyles: true,
          includeDynamicStyles: true,
        },
      );
      const decodedCtrl = decodeExtendedExtractResult(rawCtrl);
      expect(decodedCtrl.budgets.truncated).toBe(true);
    } finally {
      await pageCtrl.close();
    }
  });

  it('#22: runResponsiveSweep default media extractor runs cleanly under `node --import tsx` with zero __name error', () => {
    const repoRoot = resolve(import.meta.dirname, '../../..');
    const script = `
      import { chromium } from 'playwright';
      import { runResponsiveSweep } from './src/adapters/web/dynamic/sweep.ts';
      const b = await chromium.launch({ headless: true });
      try {
        const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
        await p.setContent('<!doctype html><html><head><style>@media (max-width: 768px) { main { width: 100%; } }</style></head><body><main><button>OK</button></main></body></html>');
        const res = await runResponsiveSweep(p, { baseWidths: [1024, 768], maxWidths: 4, settleMs: 0 });
        if (!res.mediaWidthsDiscovered.includes(768)) throw new Error('Missing discovered media width 768');
        console.log('SWEEP_TSX_OK');
      } finally {
        await b.close();
      }
    `;
    const out = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(out).toContain('SWEEP_TSX_OK');
  });
});
