import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/adapters/mobile.js', () => ({
  scanMobileTarget: vi.fn(async () => ({ results: [] })),
}));

vi.mock('../src/adapters/web/browser.js', async () => {
  const actual = await vi.importActual<typeof import('../src/adapters/web/browser.js')>(
    '../src/adapters/web/browser.js',
  );
  return {
    ...actual,
    scanUrls: vi.fn(async () => ({ results: [] })),
  };
});

import { planFindingCrops } from '../src/core/crops.js';
import { buildHtmlReport } from '../src/report/html-report.js';
import { scanMobileTarget } from '../src/adapters/mobile.js';
import { scanUrls } from '../src/adapters/web/browser.js';
import { handleMcpJsonRpc } from '../src/interfaces/mcp/handlers.js';
import { MAX_MCP_REQUEST_BYTES } from '../src/interfaces/mcp/protocol.js';
import { UI_CALIPER_VERSION } from '../src/core/version.js';
import {
  parseConfigFile,
  parseMobileDensity,
  parseScanRequest,
} from '../src/interfaces/request-schema.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { LayoutFinding } from '../src/core/types/l0/finding.js';
import type { PageScanResult } from '../src/core/types/scan.js';

function atom(id: string, left: number, top: number, width: number, height: number): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${id}"`,
    selector: `#${id}`,
    regionId: 'r1',
    ancestorAtomIds: [],
    rect: {
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      midX: left + width / 2,
      midY: top + height / 2,
    },
  };
}

function makeFinding(
  id: string,
  subject: VisualAtom,
  anchor: VisualAtom,
  overrides: Partial<LayoutFinding> = {},
): LayoutFinding {
  return {
    id,
    rule: overrides.rule ?? 'y-rail-row-misalign',
    axis: overrides.axis ?? 'y',
    severity: overrides.severity ?? 'error',
    subject,
    anchor,
    railCoord: overrides.railCoord ?? anchor.rect.bottom,
    deltaPx: overrides.deltaPx ?? -5,
    crossRegion: overrides.crossRegion ?? false,
    message: overrides.message ?? `finding ${id}`,
    spacingMetrics: overrides.spacingMetrics,
  };
}

describe('planFindingCrops', () => {
  it('skips offscreen subjects before padding, merging or spending the crop budget', () => {
    const viewport = { width: 390, height: 844 };
    const visible = atom('visible', 33, 795.58, 324, 46.08);
    const below = atom('below', 33, 950.84, 324, 46.08);
    const offscreen = makeFinding('F-2', below, below, { deltaPx: 61 });
    const onScreen = makeFinding('F-1', visible, visible, { severity: 'warn' });
    const touching = makeFinding('F-3', atom('above', 0, -32, 100, 32), visible);
    const findings = [offscreen, touching, onScreen];

    expect(planFindingCrops([offscreen], viewport)).toEqual([]);
    expect(planFindingCrops(findings, viewport, { maxCropsPerPage: 1 })).toEqual([
      { id: 'CROP-1', findings: [onScreen], severity: 'warn', clip: { x: 0, y: 694, width: 390, height: 150 } },
    ]);
    expect(findings.map((f) => f.id)).toEqual(['F-2', 'F-3', 'F-1']);
  });

  it('keeps subpixel geometry without assuming painted pixels and ignores offscreen anchors', () => {
    const viewport = { width: 1280, height: 800 };
    const subject = atom('partial', 1200, 799.5, 200, 200);
    const visible = atom('visible', 1200, 799.5, 80, 0.5);
    const outside = atom('outside', 1280, 520, 100, 32);
    const [crop] = planFindingCrops([makeFinding('F-1', subject, outside)], viewport);
    expect(crop.clip).toEqual(planFindingCrops([makeFinding('F-1', visible, visible)], viewport)[0].clip);
    expect(crop.clip).toEqual({ x: 960, y: 660, width: 320, height: 140 });
    expect(planFindingCrops([makeFinding('F-2', outside, subject)], viewport)).toEqual([]);
  });

  it('keeps an oversized subject in the image even when padding exceeds the crop limits', () => {
    const subject = atom('large', 400, 300, 2000, 1000);
    const [crop] = planFindingCrops(
      [makeFinding('F-1', subject, subject)],
      { width: 1280, height: 800 },
      { padX: 240, padY: 240, maxWidth: 160, maxHeight: 120 },
    );
    expect(crop.clip).toEqual({ x: 400, y: 300, width: 160, height: 120 });
  });

  it('separates the sidebar seam from the opposite viewport edge on a wide header', () => {
    const header = atom('header', 300, 0, 1140, 57);
    const sidebar = atom('sidebar', 0, 0, 300, 900);
    const gap = makeFinding('F-1', header, sidebar, {
      rule: 'block-gap-collapsed', axis: 'spacing',
      spacingMetrics: { kind: 'gap', direction: 'horizontal', highlightRect: atom('seam', 299, 0, 4, 57).rect },
    });
    const edge = makeFinding('F-7', header, header, {
      rule: 'viewport-edge-flush', axis: 'spacing', severity: 'warn',
      spacingMetrics: { kind: 'margin', direction: 'right' },
    });
    const viewport = { width: 1440, height: 900 };
    const crops = planFindingCrops([gap, edge], viewport);
    expect(crops.map(c => c.findings)).toEqual([[gap], [edge]]);
    expect(crops[0].clip).toEqual({ x: 252, y: 0, width: 960, height: 161 });
    expect(crops[1].clip.x + crops[1].clip.width).toBe(1440);
    expect(planFindingCrops([edge, gap], viewport, { maxCropsPerPage: 1 })).toEqual([crops[0]]);
  });

  it.each([
    { direction: 'horizontal', anchor: atom('left', -40, 780, 238, 60) },
    { direction: 'horizontal', anchor: atom('right', 1402, 780, 238, 60) },
    { direction: 'vertical', anchor: atom('above', 1290, -40, 70, 138) },
    { direction: 'vertical', anchor: atom('below', 1290, 902, 70, 138) },
  ] as const)('shows both sides of a $direction gap with a cropped reference ($anchor.id)', ({ direction, anchor }) => {
    const subject = atom('large', 200, 100, 1200, 800);
    const gap = makeFinding('gap', subject, anchor, {
      rule: 'block-gap-collapsed', axis: 'spacing', spacingMetrics: { kind: 'gap', direction },
    });
    const [{ clip }] = planFindingCrops([gap], { width: 1600, height: 1000 }, {
      maxWidth: 160, maxHeight: 120, padX: 240, padY: 240,
    });
    for (const { rect } of [subject, anchor]) {
      expect(Math.min(clip.x + clip.width, rect.right) - Math.max(clip.x, rect.left)).toBeGreaterThan(0);
      expect(Math.min(clip.y + clip.height, rect.bottom) - Math.max(clip.y, rect.top)).toBeGreaterThan(0);
    }
  });

  it('keeps the entire subject when there is only a little room left for the reference', () => {
    const subject = atom('subject', 400, 100, 150, 30);
    const anchor = atom('anchor', 50, 100, 348, 30);
    const gap = makeFinding('gap', subject, anchor, {
      rule: 'sibling-gap-inconsistent', axis: 'spacing', spacingMetrics: { kind: 'gap', direction: 'horizontal' },
    });
    const [{ clip }] = planFindingCrops([gap], { width: 1280, height: 800 }, { maxWidth: 160 });
    expect(clip.x).toBeLessThan(anchor.rect.right);
    expect(clip.x + clip.width).toBe(subject.rect.right);
  });

  it.each(['left', 'right', 'top', 'bottom'] as const)('frames the %s edge of a clipped oversized subject', direction => {
    const subject = atom('large', -200, -100, 2000, 1200);
    const outside = atom('outside', -240, 30, 240, 60);
    const edge = makeFinding('edge', subject, outside, {
      rule: 'focus-ring-clipped', axis: 'spacing', spacingMetrics: { kind: 'focus-clip', direction },
    });
    const [{ clip }] = planFindingCrops([edge], { width: 1440, height: 900 });
    expect(clip.x).toBe(direction === 'right' ? 1440 - clip.width : 0);
    expect(clip.y).toBe(direction === 'bottom' ? 900 - clip.height : 0);
  });

  it('computes clamped union clips with min size & merges heavily overlapping findings into one crop', () => {
    const search = atom('search', 10, 12, 220, 28);
    const btn = atom('btn', 240, 17, 100, 32);
    // Two findings on the exact same pair: row misalignment + height inconsistency
    const f1 = makeFinding('F-1', search, btn, { rule: 'y-rail-row-misalign', severity: 'error', deltaPx: -5 });
    const f2 = makeFinding('F-2', search, btn, {
      rule: 'row-height-inconsistent',
      axis: 'size',
      severity: 'warn',
      deltaPx: -4,
    });

    const crops = planFindingCrops([f1, f2], { width: 1280, height: 800 });
    expect(crops).toHaveLength(1);
    expect(crops[0].findings.map((f) => f.id)).toEqual(['F-1', 'F-2']);
    expect(crops[0].clip.x).toBe(0); // clamped safely at viewport left
    expect(crops[0].clip.y).toBe(0); // clamped safely at viewport top
    expect(crops[0].clip.width).toBeGreaterThanOrEqual(320);
    expect(crops[0].clip.height).toBeGreaterThanOrEqual(140);
    expect(crops[0].clip.x + crops[0].clip.width).toBeLessThanOrEqual(1280);
    expect(crops[0].clip.y + crops[0].clip.height).toBeLessThanOrEqual(800);
  });

  it('focuses on subject when anchor & subject exceed maxWidth and respects maxCropsPerPage', () => {
    const farFindings: LayoutFinding[] = [];
    for (let i = 0; i < 6; i++) {
      const s = atom(`s-${i}`, 60, 60 + i * 110, 100, 32);
      const a = atom(`a-${i}`, 1140, 65 + i * 110, 100, 32); // 1180px wide union > maxWidth 960
      farFindings.push(makeFinding(`F-${i + 1}`, s, a, { deltaPx: -5 }));
    }

    const crops = planFindingCrops(farFindings, { width: 1280, height: 800 }, { maxCropsPerPage: 3 });
    expect(crops).toHaveLength(3);
    for (const c of crops) {
      expect(c.clip.width).toBeLessThanOrEqual(960);
      expect(c.clip.x).toBeLessThanOrEqual(60);
    }
  });
});

describe('HTML report side-by-side crop wall', () => {
  it('renders side-by-side crop cards and escapes crop titles safely', () => {
    const s = atom('s', 100, 100, 200, 32);
    const a = atom('a', 320, 105, 100, 32);
    const below = atom('below', 353, 811, 342, 46);
    const fake: PageScanResult = {
      url: 'http://127.0.0.1:4173/',
      title: 'Demo',
      viewport: { id: '13inch', label: '13 寸', width: 1280, height: 800 },
      scannedAt: '2026-11-29T00:00:00Z',
      crops: [
        {
          id: 'CROP-1',
          findingIds: ['F-1'],
          rules: ['y-rail-row-misalign'],
          severity: 'error',
          clip: { x: 52, y: 36, width: 416, height: 140 },
          screenshotPath: '/tmp/out/screenshots/crops/13inch_1_crop-1.png',
          summary: '搜索框 <script>alert(1)</script> 偏高 5px',
        },
      ],
      analysis: {
        viewport: { width: 1280, height: 800 },
        xRails: [],
        yRails: [],
        decisions: [],
        findings: [makeFinding('F-1', s, a), makeFinding('F-2', below, a)],
        metrics: {
          totalAtoms: 2,
          totalXRails: 2,
          totalYRails: 2,
          strongXRails: 0,
          strongYRails: 0,
          alignedEdgeCount: 0,
          offRailEdgeCount: 1,
          newRailEdgeCount: 7,
          railCoverageRatio: 0,
          offRailRatio: 0.13,
          findingCount: 2,
          crossRegionFindingCount: 0,
          gridScore: 88,
        },
        perf: { atomsExtracted: 2, xRailCount: 2, yRailCount: 2, analysisTimeMs: 0.4 },
      },
    };
    const html = buildHtmlReport([fake]);
    expect(html).toContain('class="crop-grid"');
    expect(html).toContain('screenshots/crops/13inch_1_crop-1.png');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('finding F-2');
    expect(html.match(/主体位于视口外/g)).toHaveLength(1);
    expect(buildHtmlReport([fake], { lang: 'en' }).match(/Subject outside the viewport/g)).toHaveLength(1);
  });
});

describe('MCP stdio JSON-RPC handler', () => {
  it('responds to initialize, ping, tools/list, and unknown tool gracefully', async () => {
    const init = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect((init?.result as { serverInfo: { name: string } }).serverInfo.name).toBe('ui-caliper');

    const list = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tools = (list?.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    expect(tools).toContain('layout_probe_scan');
    expect(tools).toContain('layout_probe_doctor');

    const unknown = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'does_not_exist', arguments: {} },
    });
    expect((unknown?.error as { code: number }).code).toBe(-32601);

    // Notification (no id) returns null
    const notif = await handleMcpJsonRpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(notif).toBeNull();
  });

  it('validates config and shared request values at the boundary', () => {
    expect(() => parseConfigFile({ maxLayersPerPage: 21 })).toThrow(/maxLayersPerPage/);
    expect(() => parseConfigFile({ viewports: ['9000x800'] })).toThrow(/out of supported bounds/);
    expect(() => parseConfigFile({ viewports: [] })).toThrow(/cannot be empty/);
    expect(() => parseConfigFile({ lang: 'fr' })).toThrow(/lang/);
    expect(() => parseScanRequest({ viewports: [] })).toThrow(/cannot be empty/);

    const parsed = parseScanRequest({
      viewports: ['1280x800'],
      waitAfterLoadMs: 600,
      timeoutMs: 10_000,
      maxLayersPerPage: 4,
      lang: 'en',
    });
    expect(parsed.viewports[0].id).toBe('1280x800');
    expect(parsed.waitAfterLoadMs).toBe(600);
    expect(parsed.timeoutMs).toBe(10_000);
    expect(parsed.maxLayersPerPage).toBe(4);
    expect(parsed.lang).toBe('en');
  });

  it('wires timeoutMs, captureCrops schema, and unknown-key rejection consistently across MCP tools', async () => {
    const webScanMock = vi.mocked(scanUrls);
    webScanMock.mockClear();

    const list = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 20, method: 'tools/list' });
    const tools = (
      list?.result as { tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }> }
    ).tools;
    const webTool = tools.find((tool) => tool.name === 'layout_probe_scan');
    const mobileTool = tools.find((tool) => tool.name === 'layout_probe_mobile_scan');
    expect(webTool?.inputSchema.properties).toHaveProperty('timeoutMs');
    expect(mobileTool?.inputSchema.properties).toHaveProperty('captureCrops');

    const emptyViewports = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 21,
      method: 'tools/call',
      params: {
        name: 'layout_probe_scan',
        arguments: { urls: ['http://example.test/'], viewports: [] },
      },
    });
    expect(emptyViewports?.error).toBeUndefined();
    expect(webScanMock).toHaveBeenCalledWith(
      expect.objectContaining({
        timeoutMs: 25_000,
      }),
    );
    // Omitted / empty viewports MUST stay undefined so scanUrls -> planCoverage preserves
    // canonical default order ['13inch', '27inch-1080p'] instead of treating defaults as explicit.
    expect(webScanMock.mock.calls[0]?.[0]?.viewports).toBeUndefined();

    webScanMock.mockClear();
    const customTimeout = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 22,
      method: 'tools/call',
      params: {
        name: 'layout_probe_scan',
        arguments: { urls: ['http://example.test/'], timeoutMs: 12_000 },
      },
    });
    expect(customTimeout?.error).toBeUndefined();
    expect(webScanMock).toHaveBeenCalledWith(
      expect.objectContaining({ timeoutMs: 12_000 }),
    );

    webScanMock.mockClear();
    const unknownKey = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 220,
      method: 'tools/call',
      params: {
        name: 'layout_probe_scan',
        arguments: { urls: ['http://example.test/'], bogusParam: true },
      },
    });
    expect(unknownKey?.error).toEqual({
      code: -32602,
      message: 'Unsupported or disallowed parameter "bogusParam" for layout_probe_scan',
    });
    expect(webScanMock).not.toHaveBeenCalled();
  });

  it('keeps the MCP mobile timeout default and adapter-specific density ranges', async () => {
    const mobileScanMock = vi.mocked(scanMobileTarget);
    mobileScanMock.mockClear();

    const defaultTimeout = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 23,
      method: 'tools/call',
      params: {
        name: 'layout_probe_mobile_scan',
        arguments: { platform: 'android' },
      },
    });
    expect(defaultTimeout?.error).toBeUndefined();
    expect(mobileScanMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ timeoutMs: 15_000 }),
    );

    const explicitTimeout = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 24,
      method: 'tools/call',
      params: {
        name: 'layout_probe_mobile_scan',
        arguments: { platform: 'android', timeoutMs: 22_000 },
      },
    });
    expect(explicitTimeout?.error).toBeUndefined();
    expect(mobileScanMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ timeoutMs: 22_000 }),
    );

    const androidDensity = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 25,
      method: 'tools/call',
      params: {
        name: 'layout_probe_mobile_scan',
        arguments: { platform: 'android', density: 20 },
      },
    });
    expect(androidDensity?.error).toBeUndefined();

    const iosDensity = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 26,
      method: 'tools/call',
      params: {
        name: 'layout_probe_mobile_scan',
        arguments: { platform: 'ios', density: 10 },
      },
    });
    expect(iosDensity?.error).toBeUndefined();

    expect(parseMobileDensity(0.25, 'android')).toBe(0.25);
    expect(parseMobileDensity(20, 'android')).toBe(20);
    expect(() => parseMobileDensity(20.01, 'android')).toThrow(/density/);
    expect(parseMobileDensity(0.5, 'ios')).toBe(0.5);
    expect(parseMobileDensity(10, 'ios')).toBe(10);
    expect(() => parseMobileDensity(0.25, 'ios')).toThrow(/density/);
  });

  it('rejects malformed MCP values before scanning', async () => {
    const invalidLayerCount = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'layout_probe_scan',
        arguments: {
          urls: ['http://127.0.0.1:4173/'],
          maxLayersPerPage: 21,
        },
      },
    });
    expect(invalidLayerCount?.error).toEqual({
      code: -32602,
      message: expect.stringContaining('maxLayersPerPage'),
    });

    const invalidLanguage = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'layout_probe_mobile_scan',
        arguments: { platform: 'ios', lang: 'fr' },
      },
    });
    expect(invalidLanguage?.error).toEqual({
      code: -32602,
      message: expect.stringContaining('lang'),
    });
  });

  it('rejects oversized newline-delimited MCP requests and keeps later ordering', async () => {
    const oversized = `{"jsonrpc":"2.0","id":99,"method":"ping","padding":"${'x'.repeat(
      MAX_MCP_REQUEST_BYTES,
    )}"}\n`;
    const valid = '{"jsonrpc":"2.0","id":100,"method":"ping"}\n';
    const child = spawn(
      process.execPath,
      [resolve('node_modules/tsx/dist/cli.mjs'), resolve('src/interfaces/cli.ts'), 'mcp'],
      { cwd: resolve('.'), stdio: ['pipe', 'pipe', 'pipe'] },
    );
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stdin.end(oversized + valid);
    await new Promise<void>((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('MCP child process timed out'));
      }, 15_000);
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('close', () => {
        clearTimeout(timer);
        resolvePromise();
      });
    });

    const responses = stdout
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { id: number | null; error?: { code: number } });
    expect(responses[0]).toMatchObject({ id: null, error: { code: -32600 } });
    expect(responses[1]).toEqual({ jsonrpc: '2.0', id: 100, result: {} });
  });

  it('keeps valid MCP protocol compatibility and uses package metadata version', async () => {
    const init = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 6, method: 'initialize' });
    expect((init?.result as { serverInfo: { version: string } }).serverInfo.version).toBe(
      UI_CALIPER_VERSION,
    );
    const ping = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 7, method: 'ping' });
    expect(ping).toEqual({ jsonrpc: '2.0', id: 7, result: {} });
  });
});
