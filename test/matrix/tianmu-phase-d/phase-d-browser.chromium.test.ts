import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  diffScanFindings,
  extractVisualAtomsInBrowser,
  scanUrls,
  VIEWPORT_PRESETS,
} from '../../../src/index.js';
import { closeSharedBrowser, withIsolatedPage } from '../../kit/browser-pool/index.js';

function buildDenseTableHtml(rows: number, includeOccludedRow: boolean): string {
  // 20 rows x 7 text cells + 1 action link = 160+ text elements without hitting maxRowsPerTable=20.
  const trs = Array.from({ length: rows }, (_, i) => {
    const cellStyle = includeOccludedRow && i === 0
      ? 'position:relative;overflow:visible;'
      : '';
    const coverOverlay = includeOccludedRow && i === 0
      ? '<div id="opaque-sibling-cover" style="position:absolute;left:0;top:0;width:140px;height:26px;background:#111827;z-index:2;"></div>'
      : '';
    return `<tr>
      <td style="${cellStyle}padding:2px 6px;height:26px;"><span class="txt-a" style="position:relative;z-index:1;">Row ${i + 1} Alpha</span>${coverOverlay}</td>
      <td style="padding:2px 6px;height:26px;"><span>Metric ${i + 1}00</span></td>
      <td style="padding:2px 6px;height:26px;"><span>Channel ${i + 1}</span></td>
      <td style="padding:2px 6px;height:26px;"><span>Region CN</span></td>
      <td style="padding:2px 6px;height:26px;"><span>Rate 98.${i % 10}%</span></td>
      <td style="padding:2px 6px;height:26px;"><span>Budget 500</span></td>
      <td style="padding:2px 6px;height:26px;"><span>Status Active</span></td>
      <td style="padding:2px 6px;height:26px;"><a href="#edit-${i}" style="color:#1d4ed8;text-decoration:none;font-size:14px;">Edit ${i + 1}</a></td>
    </tr>`;
  }).join('\n');

  const extraButtons = Array.from({ length: 45 }, (_, i) =>
    `<button type="button" style="border:1px solid #d1d5db;background:#fff;color:#111827;height:26px;padding:0 8px;font-size:13px;">Action ${i + 1}</button>`,
  ).join('\n');

  return `<!doctype html><html><body style="margin:0;padding:12px;font-family:sans-serif;background:#fff;color:#111827;">
    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">${extraButtons}</div>
    <table style="border-collapse:collapse;width:1180px;font-size:14px;">
      <thead><tr><th>Name</th><th>Value</th><th>Channel</th><th>Region</th><th>Rate</th><th>Budget</th><th>State</th><th>Ops</th></tr></thead>
      <tbody>${trs}</tbody>
    </table>
  </body></html>`;
}

function buildActionOverflowHtml(): string {
  // 150 bordered <button> followed by 30 borderless <a href> links (> 160 total actions):
  // borderless links MUST receive quota priority over bordered buttons already covered by T0.
  const borderedBtns = Array.from({ length: 150 }, (_, i) =>
    `<button type="button" style="border:1px solid #9ca3af;background:#f3f4f6;color:#111827;height:24px;padding:0 6px;font-size:12px;">Btn ${i + 1}</button>`,
  ).join('');
  const borderlessLinks = Array.from({ length: 30 }, (_, i) =>
    `<a href="#link-${i}" data-testid="borderless-link-${i}" style="color:#1d4ed8;text-decoration:none;font-size:13px;padding:2px 4px;">Link ${i + 1}</a>`,
  ).join('');
  return `<!doctype html><html><body style="margin:0;padding:8px;font-family:sans-serif;background:#fff;">
    <div style="display:flex;flex-wrap:wrap;gap:4px;">${borderedBtns}</div>
    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">${borderlessLinks}</div>
  </body></html>`;
}

function buildDeepFormHtml(): string {
  // 6 sibling form items nested 6-9 levels deep without id or data-testid,
  // plus a deliberate 4px left-drift on field #3 to exercise real diffScanFindings.
  const fields = ['Channel Floor CPM', 'Channel Settle CPM', 'Media Bid', 'Floor Price', 'Cap Daily', 'Budget Limit'];
  const items = fields.map((label, i) => {
    const leftShift = i === 2 ? 'margin-left:4px;' : '';
    return `<div class="form-row">
      <div class="col"><div class="item"><div class="ctrl"><div class="wrap"><div class="inner">
        <div class="shell" style="display:flex;align-items:center;border:1px solid #d1d5db;height:32px;width:320px;padding:0 8px;${leftShift}">
          <input type="text" aria-label="${label}" value="${label}" style="border:0;outline:0;width:100%;font-size:14px;background:transparent;" />
        </div>
      </div></div></div></div></div>
    </div>`;
  }).join('\n');

  // Deep sibling wrappers without aria-label so buildSelector relies purely on structural paths.
  const unlabeled = Array.from({ length: 4 }, (_, i) =>
    `<div class="grp"><div><div><div><div><div><div><div><div>
      <button type="button" style="border:1px solid #d1d5db;background:#fff;color:#111827;height:32px;width:140px;">Step ${i + 1}</button>
    </div></div></div></div></div></div></div></div></div>`,
  ).join('\n');

  return `<!doctype html><html><body style="margin:0;padding:24px;font-family:sans-serif;background:#fff;color:#111827;">
    <main style="display:flex;flex-direction:column;gap:12px;">
      <form style="display:flex;flex-direction:column;gap:10px;">${items}</form>
      <section style="display:flex;gap:12px;">${unlabeled}</section>
    </main>
  </body></html>`;
}

describe('Phase D Chromium E2E: zero false paint/action truncation, deep selector uniqueness, target-group isolation & safe view.url', () => {
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (reqUrl.pathname === '/dense-clean') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(buildDenseTableHtml(20, false));
        return;
      }
      if (reqUrl.pathname === '/dense-occluded') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(buildDenseTableHtml(20, true));
        return;
      }
      if (reqUrl.pathname === '/action-overflow') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(buildActionOverflowHtml());
        return;
      }
      if (reqUrl.pathname === '/deep-form') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(buildDeepFormHtml());
        return;
      }
      if (reqUrl.pathname === '/fail-503') {
        res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><body>Service Unavailable</body></html>');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body style="margin:24px;"><button style="height:32px;padding:0 12px;border:1px solid #111;background:#fff;color:#111;">Save</button></body></html>');
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await closeSharedBrowser();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('scans 140+ text nodes and 60+ actions with 0 false truncation, prioritizes borderless links on overflow, and still catches real sibling occlusion', async () => {
    await withIsolatedPage({ viewport: { width: 1440, height: 900 } }, async (page) => {
      // 1. Dense clean table (20 rows x 8 cells + 45 buttons = 200+ text elements, 65 actions)
      await page.setContent(buildDenseTableHtml(20, false), { waitUntil: 'load' });
      const cleanRaw = await page.evaluate(extractVisualAtomsInBrowser<false>, {
        includeCoverage: true,
        returnJsonString: false as const,
      });
      expect(cleanRaw.budgets?.coverCandidates).toBe(0);
      expect(cleanRaw.budgets?.coverRays).toBeGreaterThan(140);
      expect(cleanRaw.budgets?.coverRays).toBeLessThan(1536);
      expect(cleanRaw.budgets?.truncated).toBe(false);
      expect(cleanRaw.budgets?.truncatedChannels).toEqual([]);
      const cleanActionCount = (cleanRaw.witnesses ?? []).filter((w) => w.kind === 'action').length;
      expect(cleanActionCount).toBeGreaterThanOrEqual(60);

      // 2. Real sibling occlusion inside the same 140+ text dense table MUST still be caught
      await page.setContent(buildDenseTableHtml(20, true), { waitUntil: 'load' });
      const occRaw = await page.evaluate(extractVisualAtomsInBrowser<false>, {
        includeCoverage: true,
        returnJsonString: false as const,
      });
      const coverWitnesses = (occRaw.witnesses ?? []).filter((w) => w.kind === 'cover');
      expect(coverWitnesses.length).toBeGreaterThanOrEqual(1);
      expect(occRaw.budgets?.truncated).toBe(false);

      // 3. Action overflow (> 160 actions): all 30 borderless links get priority over bordered <button>
      await page.setContent(buildActionOverflowHtml(), { waitUntil: 'load' });
      const overflowRaw = await page.evaluate(extractVisualAtomsInBrowser<false>, {
        includeCoverage: true,
        returnJsonString: false as const,
      });
      const overflowActions = (overflowRaw.witnesses ?? []).filter((w) => w.kind === 'action');
      expect(overflowActions).toHaveLength(160);
      const retainedBorderless = overflowActions.filter((w) => !w.wall);
      expect(retainedBorderless).toHaveLength(30);
      expect(overflowRaw.budgets?.truncatedChannels).toContain('action');
    });
  }, 30_000);

  it('produces unique selectors for deeply nested sibling form controls and clean self-diff with zero ambiguous findings', async () => {
    const scanRes = await scanUrls({
      urls: [`${baseUrl}/deep-form`, `${baseUrl}/dense-clean`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      extendedChecks: true,
      opticalV2: true,
      captureScreenshots: 'never',
    });
    expect(scanRes.results).toHaveLength(2);
    expect(scanRes.results[0].analysis.coverage?.geometry.truncated).toBe(false);
    expect(scanRes.results[1].analysis.coverage?.geometry.truncated).toBe(false);
    expect(scanRes.results[0].provenance?.complete).toBe(true);
    expect(scanRes.results[1].provenance?.complete).toBe(true);

    // All 4 deeply nested (9-level) unlabeled sibling buttons must have distinct selectors
    const stepDecisions = scanRes.results[0].analysis.decisions.filter((d) =>
      d.label.includes('Step '),
    );
    expect(stepDecisions).toHaveLength(4);
    const uniqueStepSelectors = new Set(stepDecisions.map((d) => d.selector));
    expect(uniqueStepSelectors.size).toBe(4);

    // Self-diff across deep form + dense table: 0 ambiguous, 0 unverified, 100% persisting
    const changes = diffScanFindings(scanRes.results, scanRes.results, { sameConfiguration: true });
    expect(changes.length).toBeGreaterThanOrEqual(1);
    expect(changes.filter((c) => c.status === 'ambiguous')).toHaveLength(0);
    expect(changes.filter((c) => c.status === 'unverified')).toHaveLength(0);
    expect(changes.every((c) => c.status === 'persisting')).toBe(true);
  }, 45_000);

  it('unifies view.url with hardened sanitizeRouteUrlForProvenance, isolates sibling HTTP 503 failure, and avoids screenshot filename collisions', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'caliper-phase-d-e2e-'));
    try {
      const url1 = `${baseUrl}/detail?id=1625&tab=targeting&token=SUPER_SECRET_1&ak=AK_998877&phone=13800138000`;
      const url2 = `${baseUrl}/detail?id=1626&tab=targeting&code=OAUTH_CODE_2`;
      const failUrl = `${baseUrl}/fail-503?id=9999&api_key=FAIL_SECRET_3`;

      const res = await scanUrls({
        urls: [url1, url2, failUrl],
        viewports: [VIEWPORT_PRESETS['13inch']],
        outDir,
        captureScreenshots: 'always',
        checkPillOptical: false,
      });

      expect(res.results).toHaveLength(3);
      const [v1, v2, vFail] = res.results;

      // view.url === provenance.key.effective, safe params kept, secrets stripped
      expect(v1.url).toBe(`${baseUrl}/detail?id=1625&tab=targeting`);
      expect(v1.url).toBe(v1.provenance?.key.effective);
      expect(v2.url).toBe(`${baseUrl}/detail?id=1626&tab=targeting`);
      expect(v2.url).toBe(v2.provenance?.key.effective);
      expect(vFail.url).toBe(`${baseUrl}/fail-503?id=9999`);
      expect(vFail.error).toBeDefined();

      // Target-group isolation: HTTP 503 on route 3 does NOT contaminate healthy routes 1 & 2
      expect(v1.provenance?.complete).toBe(true);
      expect(v2.provenance?.complete).toBe(true);
      expect(vFail.provenance?.complete).toBe(false);

      // Zero secret leakage across entire serialized report
      const serialized = JSON.stringify(res.results);
      expect(serialized).not.toContain('SUPER_SECRET_1');
      expect(serialized).not.toContain('AK_998877');
      expect(serialized).not.toContain('13800138000');
      expect(serialized).not.toContain('OAUTH_CODE_2');
      expect(serialized).not.toContain('FAIL_SECRET_3');

      // Screenshot filenames use display slug + urlFingerprint slice: distinct & zero query exposure
      expect(typeof v1.screenshotPath).toBe('string');
      expect(typeof v2.screenshotPath).toBe('string');
      const shot1 = v1.screenshotPath!;
      const shot2 = v2.screenshotPath!;
      expect(shot1).not.toBe(shot2);
      expect(existsSync(shot1)).toBe(true);
      expect(existsSync(shot2)).toBe(true);
      expect(basename(shot1)).not.toContain('1625');
      expect(basename(shot2)).not.toContain('1626');
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 45_000);
});
