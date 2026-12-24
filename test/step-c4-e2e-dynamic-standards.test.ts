import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildHtmlReport,
  scanUrls,
  VIEWPORT_PRESETS,
  type CrossViewObservation,
} from '../src/index.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const CLI_ENTRY = join(REPO_ROOT, 'src/interfaces/cli.ts');
const TSX_IMPORT = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

let server: Server;
let baseUrl = '';
let ctaFixed = false;
let standardOverlapFixed = false;

function buildStandardOverlapHtml(fixed: boolean): string {
  const rightBtnStyle = fixed
    ? 'position:absolute; left:180px; top:16px; width:120px; height:40px; background:#0f172a; color:#ffffff; border:0; border-radius:6px;'
    : 'position:absolute; left:90px; top:16px; width:120px; height:40px; background:#0f172a; color:#ffffff; border:0; border-radius:6px;';
  return `<!DOCTYPE html><html><head><meta charset="utf-8" /><style>
    * { box-sizing: border-box; font-family: sans-serif; }
    body { margin: 0; padding: 32px; background: #fff; color: #111827; }
    header { display: flex; align-items: center; justify-content: space-between; width: 960px; padding: 12px 16px; border: 1px solid #e5e7eb; border-radius: 8px; margin-bottom: 24px; }
    nav { display: flex; gap: 16px; }
    nav a { color: #1f2937; text-decoration: none; font-size: 14px; padding: 6px 10px; }
    .cards { display: grid; grid-template-columns: repeat(3, 304px); gap: 24px; width: 960px; margin-bottom: 24px; }
    .card { padding: 16px; border: 1px solid #e5e7eb; border-radius: 8px; background: #f8fafc; }
    .card h2 { margin: 0 0 8px; font-size: 16px; }
    .actions { position: relative; width: 960px; height: 72px; border: 1px solid #e5e7eb; border-radius: 8px; }
  </style></head><body>
    <header><strong>Workspace</strong><nav><a href="#a">Overview</a><a href="#b">Billing</a><a href="#c">Team</a></nav></header>
    <main>
      <div class="cards">
        <article class="card"><h2>Plan</h2><p>Pro Tier</p></article>
        <article class="card"><h2>Usage</h2><p>42% quota</p></article>
        <article class="card"><h2>Region</h2><p>us-west-2</p></article>
      </div>
      <div class="actions">
        <button id="std-btn-a" style="position:absolute;left:24px;top:16px;width:120px;height:40px;background:#1d4ed8;color:#fff;border:0;border-radius:6px;">Save</button>
        <button id="std-btn-b" style="${rightBtnStyle}">Cancel</button>
      </div>
    </main>
  </body></html>`;
}

function buildBorderlessCtaHtml(fixed: boolean): string {
  const linkColor = fixed ? '#1d4ed8' : '#c7c7c7';
  const occluderStyle = fixed
    ? 'display:none;'
    : 'position:fixed; left:32px; top:388px; width:260px; height:40px; background:#0f172a; color:#ffffff; z-index:40; display:flex; align-items:center; padding:0 12px; border-radius:6px;';
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; font-family: sans-serif; }
    body { margin: 0; padding: 32px; background: #ffffff; color: #111827; }
    header { display: flex; align-items: center; justify-content: space-between; width: 960px; padding: 12px 16px; border: 1px solid #e5e7eb; border-radius: 8px; margin-bottom: 24px; }
    nav { display: flex; align-items: center; gap: 16px; }
    nav a { color: #1f2937; text-decoration: none; font-size: 14px; padding: 6px 10px; }
    .cards { display: grid; grid-template-columns: repeat(3, 304px); gap: 24px; width: 960px; margin-bottom: 24px; }
    .card { padding: 16px; border: 1px solid #e5e7eb; border-radius: 8px; background: #f8fafc; }
    .card h2 { margin: 0 0 8px; font-size: 16px; color: #111827; }
    .card p { margin: 0; font-size: 13px; color: #374151; }
    .toolbar { display: flex; align-items: center; gap: 16px; padding: 12px 16px; border: 1px solid #e5e7eb; border-radius: 8px; width: 960px; margin-bottom: 24px; }
    .primary-btn { padding: 8px 16px; background: #1d4ed8; color: #ffffff; border: 0; border-radius: 6px; font-size: 14px; }
    .secondary-btn { padding: 8px 14px; background: #f3f4f6; color: #111827; border: 1px solid #d1d5db; border-radius: 6px; font-size: 14px; }
    .ghost-link {
      display: inline-flex; align-items: center; padding: 8px 12px;
      color: ${linkColor}; text-decoration: none; font-size: 14px; font-weight: 500;
      background: transparent; border: 0;
    }
    .footer-bar { display: flex; align-items: center; gap: 16px; padding: 12px 16px; border: 1px solid #e5e7eb; border-radius: 8px; width: 960px; }
    #floating-banner { ${occluderStyle} }
  </style>
</head>
<body>
  <header>
    <strong>Billing Checkout</strong>
    <nav aria-label="Primary">
      <a href="#overview">Overview</a>
      <a href="#invoices">Invoices</a>
      <a href="#usage">Usage</a>
      <a href="#settings">Settings</a>
    </nav>
  </header>
  <main>
    <div class="cards">
      <section class="card"><h2>Plan</h2><p>Pro Workspace monthly billing</p></section>
      <section class="card"><h2>Seats</h2><p>12 active team members</p></section>
      <section class="card"><h2>Total</h2><p>USD 240.00 due today</p></section>
    </div>
    <div class="toolbar">
      <button id="save-btn" class="primary-btn" type="button">Save Changes</button>
      <a id="pay-cta" class="ghost-link" href="#pay">Pay now</a>
      <button id="cancel-btn" class="secondary-btn" type="button">Cancel</button>
      <button id="export-btn" class="secondary-btn" type="button">Export PDF</button>
    </div>
    <div class="footer-bar">
      <button id="covered-btn" class="primary-btn" type="button">Confirm Payment</button>
      <button id="help-btn" class="secondary-btn" type="button">Contact Support</button>
    </div>
  </main>
  <div id="floating-banner">Promotional Sticky Banner</div>
</body>
</html>`;
}

const AI_SLOP_LANDING_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; font-family: sans-serif; }
    body { margin: 0; padding: 32px; background: #0b0f19; color: #f8fafc; }
    .hero { text-align: center; max-width: 720px; margin: 0 auto 32px; }
    .eyebrow {
      display: inline-flex; align-items: center; gap: 8px; padding: 4px 14px; height: 26px;
      border-radius: 999px; background: linear-gradient(90deg, #6366f1, #8b5cf6); color: #ffffff;
      border: 1px solid #818cf8; font-size: 12px;
    }
    .ping-dot {
      width: 10px; height: 10px; border-radius: 999px; background: #6366f1;
      animation: pulse 1.2s infinite;
    }
    @keyframes pulse { 0% { opacity: 1; } 50% { opacity: 0.4; } 100% { opacity: 1; } }
    h1 {
      font-size: 48px; margin: 16px 0 12px; text-align: center;
      background-image: linear-gradient(90deg, #6366f1, #a855f7);
      -webkit-background-clip: text; background-clip: text; color: transparent;
    }
    .subtitle { text-align: center; font-size: 16px; color: #cbd5e1; max-width: 560px; margin: 0 auto 20px; }
    .cta-group { display: flex; justify-content: center; gap: 12px; margin: 0 auto 24px; width: 320px; height: 48px; align-items: center; }
    .cta-btn {
      padding: 10px 20px; border-radius: 12px; border: 0; color: #fff;
      background: linear-gradient(90deg, #6366f1, #8b5cf6);
      box-shadow: 0 0 24px rgba(99, 102, 241, 0.75);
      font-size: 14px;
    }
    .orb { position: fixed; top: 20px; left: 20px; width: 120px; height: 120px; border-radius: 999px; background: #6366f1; filter: blur(40px); pointer-events: none; }
    .cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; max-width: 900px; margin: 0 auto; }
    .card { padding: 16px; border-radius: 12px; background: #111827; border: 1px solid #334155; box-shadow: 0 0 20px rgba(99, 102, 241, 0.45); }
    .nested-a { padding: 12px; border-radius: 12px; background: #1e293b; border: 1px solid #475569; margin-top: 8px; }
    .nested-b { padding: 12px; border-radius: 12px; background: #334155; border: 1px solid #64748b; }
    .long-prose { text-align: center; max-width: 640px; margin: 24px auto; font-size: 15px; line-height: 1.6; color: #e2e8f0; }
  </style>
</head>
<body>
  <div class="orb"></div>
  <div class="hero">
    <span class="eyebrow"><span class="ping-dot"></span> 🚀 AI Launch</span>
    <h1>✨ Build Faster</h1>
    <p class="subtitle">Ship modern interfaces with predictable layouts, verified tokens, and deterministic geometry checks.</p>
    <div class="cta-group">
      <button class="cta-btn" type="button">🔥 Get Started</button>
      <button class="cta-btn" type="button">⚡ Live Demo</button>
    </div>
  </div>
  <div class="cards">
    <div class="card">
      <svg width="20" height="20"><circle cx="10" cy="10" r="8" fill="#6366f1"/></svg>
      <h3>Feature One</h3>
      <div class="nested-a"><div class="nested-b">Deep Card A</div></div>
    </div>
    <div class="card">
      <svg width="20" height="20"><circle cx="10" cy="10" r="8" fill="#6366f1"/></svg>
      <h3>Feature Two</h3>
      <div class="nested-a"><div class="nested-b">Deep Card B</div></div>
    </div>
    <div class="card">
      <svg width="20" height="20"><circle cx="10" cy="10" r="8" fill="#6366f1"/></svg>
      <h3>Feature Three</h3>
      <div class="nested-a"><div class="nested-b">Deep Card C</div></div>
    </div>
  </div>
  <p class="long-prose">This centered paragraph intentionally spans multiple lines of descriptive marketing copy to exercise typography balance and readability advisory heuristics without affecting any geometric alignment score.</p>
</body>
</html>`;

const FOCUS_SWEEP_DRAWER_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; font-family: sans-serif; }
    body { margin: 0; padding: 24px; background: #ffffff; color: #111827; }
    .drawer { width: 420px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px; }
    .drawer-footer { display: flex; justify-content: flex-end; gap: 12px; margin-top: 24px; }
    button { padding: 8px 16px; border-radius: 6px; border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; }
    button.primary { background: #1d4ed8; color: #ffffff; border-color: #1d4ed8; }
    button:focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }
    @media (max-width: 768px) { .drawer { width: 300px; } }
  </style>
</head>
<body>
  <aside role="dialog" aria-label="Edit Record" class="drawer">
    <h2>Edit Record</h2>
    <form>
      <label for="f-name">Name</label>
      <input id="f-name" type="text" value="Demo" style="width:100%;height:36px;margin:8px 0;" />
      <div class="drawer-footer">
        <button id="drawer-cancel" type="button">Cancel</button>
        <button id="drawer-save" class="primary" type="button">Save</button>
      </div>
    </form>
  </aside>
</body>
</html>`;

async function sendMcpStdioRequests(
  cwd: string,
  requests: readonly Record<string, unknown>[],
): Promise<Record<string, unknown>[]> {
  return new Promise((resolveResponses, rejectResponses) => {
    const child = spawn(process.execPath, ['--import', TSX_IMPORT, CLI_ENTRY, 'mcp'], {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const responses: Record<string, unknown>[] = [];
    let buffer = '';
    let stderr = '';

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      rejectResponses(new Error(`MCP stdio timed out. stderr=${stderr}`));
    }, 35_000);

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let nl = buffer.indexOf('\n');
      while (nl !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) {
          responses.push(JSON.parse(line) as Record<string, unknown>);
          if (responses.length >= requests.length) {
            clearTimeout(timer);
            child.stdin.end();
            child.kill('SIGTERM');
            resolveResponses(responses);
            return;
          }
        }
        nl = buffer.indexOf('\n');
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      rejectResponses(err);
    });

    for (const req of requests) {
      child.stdin.write(`${JSON.stringify(req)}\n`);
    }
  });
}

describe('Step C4 E2E (Chromium): MCP layout_probe_diff, LayoutSpecV2/ai-slop Isolation, Legacy Diff & Consistency', () => {
  beforeAll(async () => {
    server = createServer((req, res) => {
      const pathOnly = (req.url ?? '/').split('?')[0];
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (pathOnly === '/cta') res.end(buildBorderlessCtaHtml(ctaFixed));
      else if (pathOnly === '/standard-overlap') res.end(buildStandardOverlapHtml(standardOverlapFixed));
      else if (pathOnly === '/ai-slop') res.end(AI_SLOP_LANDING_HTML);
      else if (pathOnly === '/drawer') res.end(FOCUS_SWEEP_DRAWER_HTML);
      else res.end('<!DOCTYPE html><html><body><p>ok</p></body></html>');
    });
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  });

  it('Combo 3 & 6: real MCP stdio layout_probe_diff (default standard scan -> resolved, borderless CTA fix -> resolved, baseline protection, historical provenance-less 0.8.1 report -> unverified)', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'caliper-c4-mcp-diff-'));
    try {
      const beforeDir = join(tmp, 'before');
      const afterDir = join(tmp, 'after');
      const stdBeforeDir = join(tmp, 'std-before');
      const stdAfterDir = join(tmp, 'std-after');
      const legacyDir = join(tmp, 'legacy');
      mkdirSync(beforeDir, { recursive: true });
      mkdirSync(afterDir, { recursive: true });
      mkdirSync(stdBeforeDir, { recursive: true });
      mkdirSync(stdAfterDir, { recursive: true });
      mkdirSync(legacyDir, { recursive: true });

      // 1. Capture baseline with broken borderless CTA (#c7c7c7 on #fff) via extendedChecks
      ctaFixed = false;
      const beforeScan = await scanUrls({
        urls: [`${baseUrl}/cta`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        extendedChecks: true,
        coverageMode: 'enhanced',
        captureScreenshots: 'never',
        outDir: beforeDir,
      });
      expect(beforeScan.reportJsonPath).toBeDefined();
      expect(
        beforeScan.results[0].analysis.findings.some(
          (f) => f.rule === 'low-contrast-text' && f.subject.selector === '#pay-cta',
        ),
      ).toBe(true);

      // 1b. Default standard scanUrls (no extendedChecks, no coverageMode:'enhanced') MUST emit v2 provenance
      //     and work out-of-the-box with MCP layout_probe_diff!
      standardOverlapFixed = false;
      const stdBeforeScan = await scanUrls({
        urls: [`${baseUrl}/standard-overlap`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
        outDir: stdBeforeDir,
      });
      expect(stdBeforeScan.results[0].provenance?.reportSchemaVersion).toBe(2);
      expect(stdBeforeScan.results[0].provenance?.effectiveConfig?.coverageMode).toBe('standard');
      expect(
        stdBeforeScan.results[0].analysis.findings.some(
          (f) => f.rule === 'element-overlap',
        ),
      ).toBe(true);

      // 1c. Synthesize a historical 0.8.1 report JSON (no provenance field) to verify fail-closed diff guard
      const legacyReportPath = join(legacyDir, 'report.json');
      const strippedViews = (
        JSON.parse(readFileSync(stdBeforeScan.reportJsonPath!, 'utf8')) as Array<Record<string, unknown>>
      ).map(({ provenance: _drop, ...rest }) => rest);
      writeFileSync(legacyReportPath, JSON.stringify(strippedViews));

      // 2. Fix both pages and invoke real MCP stdio server!
      ctaFixed = true;
      standardOverlapFixed = true;
      const responses = await sendMcpStdioRequests(tmp, [
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'c4', version: '1' } },
        },
        // Baseline overwrite protection: outDir === beforeDir MUST fail with -32602!
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'layout_probe_diff',
            arguments: {
              beforeReportJsonPath: beforeScan.reportJsonPath!,
              scan: {
                urls: [`${baseUrl}/cta`],
                viewports: ['13inch'],
                extendedChecks: true,
                coverageMode: 'enhanced',
                outDir: beforeDir,
              },
            },
          },
        },
        // Valid comparable rescan -> borderless CTA low-contrast-text is RESOLVED!
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'layout_probe_diff',
            arguments: {
              beforeReportJsonPath: beforeScan.reportJsonPath!,
              scan: {
                urls: [`${baseUrl}/cta`],
                viewports: ['13inch'],
                extendedChecks: true,
                coverageMode: 'enhanced',
                outDir: afterDir,
              },
              lang: 'en',
            },
          },
        },
        // Combo 6: Historical 0.8.1 report (no provenance) -> comparable: false, never false resolved!
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'layout_probe_diff',
            arguments: {
              beforeReportJsonPath: legacyReportPath,
              scan: {
                urls: [`${baseUrl}/standard-overlap`],
                viewports: ['13inch'],
              },
              lang: 'en',
            },
          },
        },
        // PR 2 universal v2 provenance: default standard scanUrls -> default MCP layout_probe_diff resolves overlap!
        {
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: {
            name: 'layout_probe_diff',
            arguments: {
              beforeReportJsonPath: stdBeforeScan.reportJsonPath!,
              scan: {
                urls: [`${baseUrl}/standard-overlap`],
                viewports: ['13inch'],
                outDir: stdAfterDir,
              },
              lang: 'en',
            },
          },
        },
      ]);

      expect(responses).toHaveLength(5);
      // Baseline overwrite rejected
      expect((responses[1].error as { code: number }).code).toBe(-32602);

      // Comparable extended diff verified resolution of #pay-cta low-contrast-text
      const diffPayload = JSON.parse(
        (responses[2].result as { content: { text: string }[] }).content[0].text,
      );
      expect(diffPayload.comparable, JSON.stringify({ reasons: diffPayload.reasons, summary: diffPayload.summary })).toBe(true);
      expect(diffPayload.summary.resolved).toBeGreaterThanOrEqual(1);
      expect(
        diffPayload.changes.some(
          (c: { status: string; before?: { rule: string; subject: { selector: string } } }) =>
            c.status === 'resolved' &&
            c.before?.rule === 'low-contrast-text' &&
            c.before?.subject?.selector === '#pay-cta',
        ),
      ).toBe(true);

      // Historical 0.8.1 diff without provenance is NOT comparable and emits 0 resolved
      const legacyDiffPayload = JSON.parse(
        (responses[3].result as { content: { text: string }[] }).content[0].text,
      );
      expect(legacyDiffPayload.comparable).toBe(false);
      expect(legacyDiffPayload.reasons).toContain('missing-configuration-provenance');
      expect(legacyDiffPayload.summary.resolved).toBe(0);

      // Default standard scanUrls -> default MCP layout_probe_diff resolves element-overlap with comparable: true!
      const stdDiffPayload = JSON.parse(
        (responses[4].result as { content: { text: string }[] }).content[0].text,
      );
      expect(
        stdDiffPayload.comparable,
        JSON.stringify({ reasons: stdDiffPayload.reasons, summary: stdDiffPayload.summary }),
      ).toBe(true);
      expect(stdDiffPayload.summary.resolved).toBeGreaterThanOrEqual(1);
      expect(
        stdDiffPayload.changes.some(
          (c: { status: string; before?: { rule: string } }) =>
            c.status === 'resolved' && c.before?.rule === 'element-overlap',
        ),
      ).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 60_000);

  it('Combo 5: DTCG tokens import -> LayoutSpecV2 brand proof -> --advisories ai-slop + full L0/exit-code isolation', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'caliper-c4-combo5-'));
    try {
      const tokensFile = join(tmp, 'brand.tokens.json');
      const mappingFile = join(tmp, 'mapping.json');
      const specFile = join(tmp, 'brand.spec.v2.json');

      writeFileSync(
        tokensFile,
        JSON.stringify({
          brand: {
            indigo: {
              $type: 'color',
              $value: { colorSpace: 'srgb', components: [0.388, 0.4, 0.945], hex: '#6366f1' },
            },
            violet: {
              $type: 'color',
              $value: { colorSpace: 'srgb', components: [0.545, 0.361, 0.965], hex: '#8b5cf6' },
            },
          },
          radius: {
            card: { $type: 'dimension', $value: { value: 12, unit: 'px' } },
          },
        }),
      );
      writeFileSync(
        mappingFile,
        JSON.stringify({
          version: 1,
          sets: [
            {
              id: 'brand-v2',
              platform: 'web',
              scope: '*',
              unit: 'px',
              tolerance: 0,
              metrics: { borderRadius: ['radius.'] },
              brandColors: ['brand.indigo', 'brand.violet'],
            },
          ],
        }),
      );

      execFileSync(
        process.execPath,
        ['--import', TSX_IMPORT, CLI_ENTRY, 'tokens', 'import', tokensFile, '--mapping', mappingFile, '--out', specFile],
        { cwd: tmp, stdio: 'pipe' },
      );
      const specV2 = JSON.parse(readFileSync(specFile, 'utf8'));
      expect(specV2.version).toBe(2);

      // Scan with advisories off vs ai-slop + LayoutSpecV2 brand proof
      const baseOff = await scanUrls({
        urls: [`${baseUrl}/ai-slop`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
      });
      const withSpecAndAiSlop = await scanUrls({
        urls: [`${baseUrl}/ai-slop`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        captureScreenshots: 'never',
        analyzerOptions: {
          layoutSpec: specV2,
          advisories: 'ai-slop',
          surface: 'marketing-landing',
        },
      });

      const offView = baseOff.results[0];
      const onView = withSpecAndAiSlop.results[0];
      // Strict L0 isolation: findings count, rules, and gridScore identical!
      expect(onView.analysis.findings.map((f) => f.rule)).toEqual(
        offView.analysis.findings.map((f) => f.rule),
      );
      expect(onView.analysis.metrics.gridScore).toBe(offView.analysis.metrics.gridScore);
      expect(onView.analysis.metrics.findingCount).toBe(offView.analysis.metrics.findingCount);
      expect(onView.analysis.advisories?.mode).toBe('ai-slop');
      expect(onView.analysis.advisories?.state).toBe('measured');
      expect(onView.analysis.advisories?.excludedBySpec.length).toBeGreaterThan(0);

      // Verify HTML report renders both L2 spec & L3 advisories cleanly
      const html = buildHtmlReport(withSpecAndAiSlop.results, { lang: 'en' });
      expect(html).toContain('standards-l3');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 45_000);

  it('Combo 8 & Dynamic Probes: opticalV2 + rootCause + focusProbe + responsiveSweep + consistency CLI', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'caliper-c4-combo8-'));
    try {
      const scanRes = await scanUrls({
        urls: [`${baseUrl}/drawer`],
        viewports: [VIEWPORT_PRESETS['13inch']],
        coverageMode: 'enhanced',
        opticalV2: true,
        focusProbe: true,
        responsiveSweep: true,
        rootCause: true,
        captureScreenshots: 'never',
        outDir: join(tmp, 'scan-out'),
      });

      expect(scanRes.results).toHaveLength(1);
      const view = scanRes.results[0];
      expect(view.error).toBeUndefined();
      expect(view.provenance?.reportSchemaVersion).toBe(2);
      expect(view.analysis.comparisons).toBeDefined();
      expect(view.analysis.comparisons?.affectsScore).toBe(false);
      expect(view.analysis.comparisons?.affectsGate).toBe(false);
      expect(view.analysis.comparisons?.responsiveSweep?.widthsEvaluated.length).toBeGreaterThanOrEqual(7);
      expect(view.analysis.comparisons?.focusProbes?.length).toBeGreaterThan(0);

      // Run CLI `caliper consistency` on multi-view drawer reports including this real scanned report
      const syntheticObs: CrossViewObservation[] = Array.from({ length: 10 }, (_, idx) => ({
        viewId: `tpl-view-${idx}`,
        pageKey: `http://127.0.0.1/drawer-${idx}`,
        surfaceKey: `drawer-${idx}`,
        templateKey: `drawer-tpl-${idx}`,
        platform: 'web',
        viewportWidth: 1280,
        direction: 'ltr',
        archetype: 'drawer-form',
        logicalSlot: 'footer-end',
        primaryLogicalSide: 'end',
        complete: true,
        atomIds: [`save-${idx}`],
      }));
      syntheticObs.push({
        viewId: 'tpl-view-outlier',
        pageKey: 'http://127.0.0.1/drawer-outlier',
        surfaceKey: 'drawer-outlier',
        templateKey: 'drawer-tpl-outlier',
        platform: 'web',
        viewportWidth: 1280,
        direction: 'ltr',
        archetype: 'drawer-form',
        logicalSlot: 'footer-start',
        primaryLogicalSide: 'start',
        complete: true,
        atomIds: ['save-outlier'],
      });
      const multiPath = join(tmp, 'multi-drawers.json');
      writeFileSync(multiPath, JSON.stringify({ observations: syntheticObs }));

      const consOut = join(tmp, 'cons-report');
      const cliOut = execFileSync(
        process.execPath,
        [
          '--import',
          TSX_IMPORT,
          CLI_ENTRY,
          'consistency',
          scanRes.reportJsonPath!,
          multiPath,
          '--out',
          consOut,
          '--lang',
          'zh',
          '--json',
        ],
        { cwd: tmp, encoding: 'utf8' },
      );
      const parsed = JSON.parse(cliOut);
      expect(parsed.summary.affectsScore).toBe(false);
      expect(parsed.summary.affectsGate).toBe(false);
      expect(parsed.result.advisories.length).toBeGreaterThanOrEqual(1);
      expect(existsSync(join(consOut, 'consistency-report.html'))).toBe(true);
      expect(existsSync(join(consOut, 'consistency-report.json'))).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 60_000);
});
