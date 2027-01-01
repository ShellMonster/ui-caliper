import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanUrls } from '../src/adapters/web/browser.js';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { VIEWPORT_PRESETS } from '../src/core/geometry.js';
import { handleDiff } from '../src/interfaces/mcp/diff/handle.js';
import { diffScanFindings } from '../src/report/finding-evidence.js';

function renderBtn(id: string, label: string, heightPx: number): string {
  return `<button id="${id}" type="button" style="display:block;box-sizing:border-box;width:180px;height:${heightPx}px;padding:0 12px;border:1px solid #cbd5e1;background:#fff;color:#111;font:14px Arial,sans-serif;text-align:left">${label}</button>`;
}

function renderForm(attrs: string, buttonsHtml: string): string {
  return `<form ${attrs} style="display:flex;flex-direction:column;gap:12px;width:220px;margin:0">${buttonsHtml}</form>`;
}

describe('v0.10.0 PR2 Round-3 Form-ID Uniqueness & Hashing (Chromium Integration)', () => {
  let server: Server;
  let browser: Browser;
  let baseUrl: string;
  let tmpRoot: string;
  const routes = new Map<string, string>();

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    tmpRoot = mkdtempSync(join(tmpdir(), 'caliper-pr2-form-id-'));
    server = createServer((req, res) => {
      const html = routes.get(req.url ?? '/') ?? '<!doctype html><html><body></body></html>';
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  const extractAtomFormIds = async (url: string) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
      await page.goto(url);
      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        includeCoverage: true,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      return {
        aFormId: decoded.atoms.find((a) => a.selector.includes('#a1'))?.formId,
        bFormId: decoded.atoms.find((a) => a.selector.includes('#b1'))?.formId,
      };
    } finally {
      await page.close();
    }
  };

  const wrap = (body: string) =>
    `<!doctype html><html><body style="margin:0;padding:24px;font-family:Arial,sans-serif"><main style="display:flex;gap:32px;align-items:flex-start">${body}</main></body></html>`;

  const extractMcpChanges = (resp: Record<string, unknown>) => {
    const result = resp.result as { content?: Array<{ text?: string }> } | undefined;
    const payload = JSON.parse(result?.content?.[0]?.text ?? '{}') as {
      changes?: Array<{ before?: { rule?: string }; status?: string; reason?: string }>;
    };
    return payload.changes ?? [];
  };

  it('#1 prioritizes data-testid over shared aria-label across adjacent forms (0 false positives)', async () => {
    routes.set(
      '/testid-same',
      wrap(
        renderForm(
          'aria-label="Preferences" data-testid="A"',
          renderBtn('a1', 'Save A', 36) + renderBtn('a2', 'Reset A', 36) + renderBtn('a3', 'Export A', 36),
        ) +
          renderForm('aria-label="Preferences" data-testid="B"', renderBtn('b1', 'Apply B', 48)),
      ),
    );

    const scan = await scanUrls({
      urls: [`${baseUrl}/testid-same`],
      viewports: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
      captureScreenshots: 'never',
    });
    const view = scan.results[0];
    expect(view.analysis.findings.filter((f) => f.rule === 'column-control-height-inconsistent')).toHaveLength(0);
    const { aFormId, bFormId } = await extractAtomFormIds(`${baseUrl}/testid-same`);
    expect(aFormId).toBe('form[data-testid="A"]');
    expect(bFormId).toBe('form[data-testid="B"]');
  }, 30_000);

  it('#2 falls back to distinct ephemeral form-N on duplicate aria-label (0 FP same-page; unverified on cross-form move + reorder)', async () => {
    routes.set(
      '/dup-aria-same',
      wrap(
        renderForm(
          'aria-label="Preferences"',
          renderBtn('a1', 'Save A', 36) + renderBtn('a2', 'Reset A', 36) + renderBtn('a3', 'Export A', 36),
        ) + renderForm('aria-label="Preferences"', renderBtn('b1', 'Apply B', 48)),
      ),
    );

    const samePage = await scanUrls({
      urls: [`${baseUrl}/dup-aria-same`],
      viewports: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
      captureScreenshots: 'never',
    });
    const sameView = samePage.results[0];
    expect(sameView.analysis.findings.filter((f) => f.rule === 'column-control-height-inconsistent')).toHaveLength(0);
    const { aFormId: sameAId, bFormId: sameBId } = await extractAtomFormIds(`${baseUrl}/dup-aria-same`);
    expect(sameAId).toMatch(/^form-\d+$/);
    expect(sameBId).toMatch(/^form-\d+$/);
    expect(sameAId).not.toBe(sameBId);

    // Move unchanged 48px control from A -> B and reorder B before A.
    const path = '/dup-aria-diff';
    const beforeHtml = wrap(
      renderForm(
        'aria-label="Preferences"',
        renderBtn('a1', 'Save A', 36) +
          renderBtn('a2', 'Reset A', 36) +
          renderBtn('a3', 'Export A', 36) +
          renderBtn('moved', 'Moved CTA', 48),
      ) +
        renderForm(
          'aria-label="Preferences"',
          renderBtn('b1', 'Apply B', 48) + renderBtn('b2', 'Cancel B', 48) + renderBtn('b3', 'Close B', 48),
        ),
    );
    const afterHtml = wrap(
      renderForm(
        'aria-label="Preferences"',
        renderBtn('b1', 'Apply B', 48) +
          renderBtn('b2', 'Cancel B', 48) +
          renderBtn('b3', 'Close B', 48) +
          renderBtn('moved', 'Moved CTA', 48),
      ) +
        renderForm(
          'aria-label="Preferences"',
          renderBtn('a1', 'Save A', 36) + renderBtn('a2', 'Reset A', 36) + renderBtn('a3', 'Export A', 36),
        ),
    );
    routes.set(path, beforeHtml);
    const beforeDir = join(tmpRoot, 'dup-aria-before');
    const before = await scanUrls({
      urls: [`${baseUrl}${path}`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never',
      outDir: beforeDir,
    });
    expect(
      before.results[0].analysis.findings.some(
        (f) => f.rule === 'column-control-height-inconsistent' && f.subject.selector.includes('#moved'),
      ),
    ).toBe(true);

    routes.set(path, afterHtml);
    const after = await scanUrls({
      urls: [`${baseUrl}${path}`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never',
    });
    expect(after.results[0].analysis.findings.filter((f) => f.rule === 'column-control-height-inconsistent')).toHaveLength(0);

    const sdkChanges = diffScanFindings(before.results, after.results, { sameConfiguration: true });
    const sdkMoved = sdkChanges.find((c) => c.before?.rule === 'column-control-height-inconsistent');
    expect(sdkMoved?.status).toBe('unverified');

    const mcpResp = await handleDiff(
      1,
      {
        beforeReportJsonPath: before.reportJsonPath!,
        scan: {
          urls: [`${baseUrl}${path}`],
          viewports: ['13inch'],
          outDir: join(tmpRoot, 'dup-aria-after'),
        },
      },
      { readOptions: { allowedRootDir: tmpRoot } },
    );
    const mcpMoved = extractMcpChanges(mcpResp).find((c) => c.before?.rule === 'column-control-height-inconsistent');
    expect(mcpMoved?.status).toBe('unverified');
    expect(mcpMoved?.reason).toBe('target-group-mismatch');
  }, 45_000);

  it('#3 hashes long form ids (>64 chars) to avoid truncation collision (0 FP same-page; unverified on cross-form move + reorder)', async () => {
    const idA = `${'x'.repeat(64)}A`;
    const idB = `${'x'.repeat(64)}B`;
    routes.set(
      '/long-id-same',
      wrap(
        renderForm(
          `id="${idA}"`,
          renderBtn('a1', 'Save A', 36) + renderBtn('a2', 'Reset A', 36) + renderBtn('a3', 'Export A', 36),
        ) + renderForm(`id="${idB}"`, renderBtn('b1', 'Apply B', 48)),
      ),
    );

    const samePage = await scanUrls({
      urls: [`${baseUrl}/long-id-same`],
      viewports: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
      captureScreenshots: 'never',
    });
    const sameView = samePage.results[0];
    expect(sameView.analysis.findings.filter((f) => f.rule === 'column-control-height-inconsistent')).toHaveLength(0);
    const { aFormId, bFormId } = await extractAtomFormIds(`${baseUrl}/long-id-same`);
    expect(aFormId).toMatch(/^form#x{32}#[0-9a-f]{16}$/);
    expect(bFormId).toMatch(/^form#x{32}#[0-9a-f]{16}$/);
    expect(aFormId).not.toBe(bFormId);

    const path = '/long-id-diff';
    routes.set(
      path,
      wrap(
        renderForm(
          `id="${idA}"`,
          renderBtn('a1', 'Save A', 36) +
            renderBtn('a2', 'Reset A', 36) +
            renderBtn('a3', 'Export A', 36) +
            renderBtn('moved', 'Moved CTA', 48),
        ) +
          renderForm(
            `id="${idB}"`,
            renderBtn('b1', 'Apply B', 48) + renderBtn('b2', 'Cancel B', 48) + renderBtn('b3', 'Close B', 48),
          ),
      ),
    );
    const before = await scanUrls({
      urls: [`${baseUrl}${path}`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never',
      outDir: join(tmpRoot, 'long-id-before'),
    });
    expect(
      before.results[0].analysis.findings.some(
        (f) => f.rule === 'column-control-height-inconsistent' && f.subject.selector.includes('#moved'),
      ),
    ).toBe(true);

    routes.set(
      path,
      wrap(
        renderForm(
          `id="${idB}"`,
          renderBtn('b1', 'Apply B', 48) +
            renderBtn('b2', 'Cancel B', 48) +
            renderBtn('b3', 'Close B', 48) +
            renderBtn('moved', 'Moved CTA', 48),
        ) +
          renderForm(
            `id="${idA}"`,
            renderBtn('a1', 'Save A', 36) + renderBtn('a2', 'Reset A', 36) + renderBtn('a3', 'Export A', 36),
          ),
      ),
    );
    const after = await scanUrls({
      urls: [`${baseUrl}${path}`],
      viewports: [VIEWPORT_PRESETS['13inch']],
      captureScreenshots: 'never',
    });
    expect(after.results[0].analysis.findings.filter((f) => f.rule === 'column-control-height-inconsistent')).toHaveLength(0);

    const sdkChanges = diffScanFindings(before.results, after.results, { sameConfiguration: true });
    const sdkMoved = sdkChanges.find((c) => c.before?.rule === 'column-control-height-inconsistent');
    expect(sdkMoved?.status).toBe('unverified');

    const mcpResp = await handleDiff(
      2,
      {
        beforeReportJsonPath: before.reportJsonPath!,
        scan: {
          urls: [`${baseUrl}${path}`],
          viewports: ['13inch'],
          outDir: join(tmpRoot, 'long-id-after'),
        },
      },
      { readOptions: { allowedRootDir: tmpRoot } },
    );
    const mcpMoved = extractMcpChanges(mcpResp).find((c) => c.before?.rule === 'column-control-height-inconsistent');
    expect(mcpMoved?.status).toBe('unverified');
    expect(mcpMoved?.reason).toBe('target-group-mismatch');
  }, 45_000);
});
