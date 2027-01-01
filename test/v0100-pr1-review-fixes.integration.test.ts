import { createServer, type Server } from 'node:http';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanUrls } from '../src/adapters/web/browser.js';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { diffScanFindings } from '../src/report/finding-evidence.js';

describe('v0.10.0 PR1 Blind-Review Fixes (Chromium Integration)', () => {
  let browser: Browser;
  let page: Page;
  let server: Server;
  let baseUrl: string;
  let crampedMode = true;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1280, height: 800 }, offline: true });

    server = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      const lh = crampedMode ? '13px' : '22px';
      if (req.url === '/cramped') {
        res.end(`<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
          <header style="display:flex;align-items:center;gap:12px;margin-bottom:24px">
            <h1 style="margin:0;font-size:24px">Mail</h1>
            <button style="font:14px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Compose</button>
            <button style="font:14px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Sync</button>
            <button style="font:14px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Help</button>
            <button style="font:14px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Drafts</button>
            <button style="font:14px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Sent</button>
          </header>
          <main style="display:flex;flex-direction:column;gap:16px">
            <p id="prose-1" class="prose" style="width:220px;font-size:16px;line-height:${lh};margin:0">
              This paragraph wraps across multiple lines so line-box detection verifies default scan diff proofs cleanly.
            </p>
            <div style="display:flex;gap:12px">
              <button style="font:14px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Archive</button>
              <button style="font:14px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Delete</button>
              <button style="font:14px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Snooze</button>
              <button style="font:14px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Label</button>
            </div>
          </main>
        </body></html>`);
      } else {
        res.end('<!doctype html><html><body></body></html>');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it('#3 default scan preserves bounded typography probeVerdicts and proves resolved in diffScanFindings', async () => {
    crampedMode = true;
    const before = await scanUrls({
      urls: [`${baseUrl}/cramped`],
      viewports: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
      captureScreenshots: 'never',
    });
    expect(before.results[0].analysis.findings.some((f) => f.rule === 'text-line-box-cramped')).toBe(true);
    expect((before.results[0].probeVerdicts ?? []).length).toBeGreaterThan(0);

    crampedMode = false;
    const after = await scanUrls({
      urls: [`${baseUrl}/cramped`],
      viewports: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
      captureScreenshots: 'never',
    });
    expect(after.results[0].analysis.findings.some((f) => f.rule === 'text-line-box-cramped')).toBe(false);

    const changes = diffScanFindings(before.results, after.results, { sameConfiguration: true });
    expect(changes.find((c) => c.before?.rule === 'text-line-box-cramped')?.status).toBe('resolved');
  }, 30_000);

  it('#4 skips sub-0.5px rounded-to-0 and fully transparent text without failing wire decode', async () => {
    await page.setContent(`<!doctype html><html><body style="font-family:Arial,sans-serif">
      <p id="micro" style="font-size:0.001px;line-height:20px">Hello</p>
      <p id="ghost" style="font-size:16px;line-height:12px;color:rgba(0,0,0,0);width:120px">Invisible paragraph text wrapping lines</p>
      <p id="ok" style="font-size:16px;line-height:24px">Visible text</p>
    </body></html>`);
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);
    expect(decoded.typographySamples?.some((s) => s.label === 'Hello')).toBe(false);
    expect(decoded.typographySamples?.some((s) => s.label.includes('Invisible'))).toBe(false);
    expect(decoded.typographySamples?.some((s) => s.label === 'Visible text')).toBe(true);
  });

  it('#6 nested mixed font sizes in button marks ambiguousMixedStyle and skips peer drift', async () => {
    await page.setContent(`<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
      <div role="toolbar" style="display:flex;gap:8px">
        <button style="font:16px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">One</button>
        <button style="font:16px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Two</button>
        <button style="font:16px Arial;padding:8px 12px;border:1px solid #cbd5e1;background:#fff">Three</button>
        <button id="mixed" style="padding:8px 12px;border:1px solid #cbd5e1;background:#fff">
          <span style="font:700 18px Arial">Confirm</span><span style="font:10px Arial">Sub</span>
        </button>
      </div>
    </body></html>`);
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);
    const mixedSample = decoded.typographySamples?.find((s) => s.label.includes('Confirm'));
    expect(mixedSample?.ambiguousMixedStyle).toBe(true);
    const analysis = analyzeAtomsAndOptical({
      atoms: decoded.atoms,
      typographySamples: decoded.typographySamples,
      viewport: decoded.viewport,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      checkPillOptical: false,
    });
    expect(analysis.findings.filter((f) => f.rule === 'peer-font-size-drift')).toHaveLength(0);
  });

  it('#7 explicit aria-selected="false" overrides private data-state="active"', async () => {
    await page.setContent(`<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
      <div role="tablist" style="display:flex;gap:8px">
        <button role="tab" aria-selected="false" data-state="active" style="font:11.5px Arial;padding:8px">Tab A</button>
        <button role="tab" aria-selected="true" style="font:13.5px Arial;padding:8px">Tab B</button>
      </div>
    </body></html>`);
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);
    const tabA = decoded.typographySamples?.find((s) => s.label === 'Tab A');
    expect(tabA?.isSelected).not.toBe(true);
  });

  it('#8 same article h3 (atom) + h4 (non-atom) share groupContainerId and trigger inversion', async () => {
    await page.setContent(`<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
      <article style="border:1px solid #cbd5e1;padding:16px;width:320px">
        <h3 style="margin:0 0 8px;font-size:14px">Smaller Card H3</h3>
        <h4 style="margin:0;font-size:20px">Larger Card H4</h4>
      </article>
    </body></html>`);
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);
    const h3 = decoded.typographySamples?.find((s) => s.label.includes('Smaller Card H3'));
    const h4 = decoded.typographySamples?.find((s) => s.label.includes('Larger Card H4'));
    expect(h3?.groupContainerId).toBeTruthy();
    expect(h3?.groupContainerId).toBe(h4?.groupContainerId);
    const analysis = analyzeAtomsAndOptical({
      atoms: decoded.atoms,
      typographySamples: decoded.typographySamples,
      viewport: decoded.viewport,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      checkPillOptical: false,
    });
    expect(analysis.findings.some((f) => f.rule === 'heading-size-inversion')).toBe(true);
  });

  it('#9 separate articles inside same form do not merge headings across cards', async () => {
    await page.setContent(`<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
      <form style="display:flex;flex-direction:column;gap:12px">
        <article style="border:1px solid #cbd5e1;padding:12px;width:320px">
          <h4 style="margin:0;font-size:14px">Card One Heading</h4>
        </article>
        <article style="border:1px solid #cbd5e1;padding:12px;width:320px">
          <h5 style="margin:0;font-size:20px">Card Two Subheading</h5>
        </article>
      </form>
    </body></html>`);
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);
    const h4 = decoded.typographySamples?.find((s) => s.label.includes('Card One'));
    const h5 = decoded.typographySamples?.find((s) => s.label.includes('Card Two'));
    expect(h4?.groupContainerId).toBeTruthy();
    expect(h5?.groupContainerId).toBeTruthy();
    expect(h4?.groupContainerId).not.toBe(h5?.groupContainerId);
    const analysis = analyzeAtomsAndOptical({
      atoms: decoded.atoms,
      typographySamples: decoded.typographySamples,
      viewport: decoded.viewport,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      checkPillOptical: false,
    });
    expect(analysis.findings.filter((f) => f.rule === 'heading-size-inversion')).toHaveLength(0);
  });

  it('#10 empty card emits typographySamples: [] with specSkip and zero fontSizes violation, and budgetReached propagates truncated', async () => {
    await page.setContent(`<!doctype html><html><body>
      <article style="width:300px;height:120px;border:1px solid #cbd5e1;font-size:19px"></article>
    </body></html>`);
    const emptyRaw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const emptyDecoded = decodeDomExtractResult(emptyRaw);
    expect(emptyDecoded.typographySamples).toEqual([]);
    const emptyAnalysis = analyzeAtomsAndOptical({
      atoms: emptyDecoded.atoms,
      typographySamples: emptyDecoded.typographySamples,
      viewport: emptyDecoded.viewport,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      analyzerOptions: {
        layoutSpec: {
          version: 2,
          designTokens: [
            {
              id: 'type-scale',
              platform: 'web',
              scope: '*',
              unit: 'px',
              tolerance: 0.25,
              values: { fontSize: [14, 16] },
            },
          ],
        },
      },
      checkPillOptical: false,
    });
    expect(emptyAnalysis.specViolations ?? []).toHaveLength(0);
    expect(emptyAnalysis.specSkips?.some((s) => s.skipReason.includes('no-font-size-samples'))).toBe(true);

    const filler = Array.from({ length: 1200 }, () => '<div></div>').join('');
    await page.setContent(`<!doctype html><html><body style="font-family:Arial,sans-serif">
      <p>First</p>${filler}<p>Last</p>
    </body></html>`);
    const truncRaw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      maxDomNodesVisited: 100,
      returnJsonString: true as const,
    });
    const truncDecoded = decodeDomExtractResult(truncRaw);
    expect(truncDecoded.typographyTruncated).toBe(true);
    const truncAnalysis = analyzeAtomsAndOptical({
      atoms: truncDecoded.atoms,
      typographySamples: truncDecoded.typographySamples,
      typographyTruncated: truncDecoded.typographyTruncated,
      viewport: truncDecoded.viewport,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      checkPillOptical: false,
    });
    expect(truncAnalysis.coverage?.typography?.truncated).toBe(true);
  });

  it('#18 multi-line <td> cell is classified as field-value and does not emit prose-line-height-and-measure', async () => {
    await page.setContent(`<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif">
      <table style="table-layout:fixed;width:80px;border-collapse:collapse">
        <tr><td style="font:16px/18px Arial">Several words wrapping inside table cell</td></tr>
      </table>
    </body></html>`);
    const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
      includeCoverage: true,
      returnJsonString: true as const,
    });
    const decoded = decodeDomExtractResult(raw);
    const td = decoded.typographySamples?.find((s) => s.label.includes('Several words'));
    expect(td?.role).toBe('field-value');
    const analysis = analyzeAtomsAndOptical({
      atoms: decoded.atoms,
      typographySamples: decoded.typographySamples,
      viewport: decoded.viewport,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      analyzerOptions: { guidelines: 'web-wcag' },
      checkPillOptical: false,
    });
    expect(
      (analysis.guidelines?.items ?? []).filter((g) => g.id === 'prose-line-height-and-measure'),
    ).toHaveLength(0);
  });
});
