import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { scanMobileTarget } from '../adapters/mobile.js';
import { scanUrls, VIEWPORT_PRESETS } from '../adapters/web/browser.js';
import type { AnalyzerOptions, ViewportPreset } from '../core/types.js';

const execFileAsync = promisify(execFile);

export interface MobileToolchainDiagnostics {
  readonly adbAvailable: boolean;
  readonly simctlAvailable: boolean;
  readonly idbAvailable: boolean;
  readonly wdaReachable: boolean;
}

export interface DoctorCheckResult {
  readonly ok: boolean;
  readonly nodeVersion: string;
  readonly chromiumExecutable: string;
  readonly chromiumExists: boolean;
  readonly chromiumLaunchOk: boolean;
  readonly mobile: MobileToolchainDiagnostics;
  readonly error?: string;
}

async function commandExists(cmd: string, args: string[]): Promise<boolean> {
  try {
    await execFileAsync(cmd, args, { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

async function checkWdaReachable(wdaUrl = 'http://127.0.0.1:8100'): Promise<boolean> {
  try {
    const res = await fetch(`${wdaUrl.replace(/\/+$/, '')}/status`, {
      signal: AbortSignal.timeout(1200),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function runDoctor(): Promise<DoctorCheckResult> {
  const nodeVersion = process.version;
  let chromiumExecutable = '';
  let chromiumExists = false;
  let chromiumLaunchOk = false;
  let error: string | undefined;

  const mobilePromise = Promise.all([
    commandExists('adb', ['version']),
    commandExists('xcrun', ['simctl', 'help']),
    commandExists('idb', ['--help']),
    checkWdaReachable(),
  ]).then(([adbAvailable, simctlAvailable, idbAvailable, wdaReachable]) => ({
    adbAvailable,
    simctlAvailable,
    idbAvailable,
    wdaReachable,
  }));

  try {
    chromiumExecutable = chromium.executablePath();
    chromiumExists = Boolean(chromiumExecutable) && existsSync(chromiumExecutable);
    if (chromiumExists) {
      const browser = await chromium.launch({ headless: true });
      try {
        chromiumLaunchOk = browser.isConnected();
      } finally {
        await browser.close();
      }
    } else {
      error = 'Playwright Chromium binary not found. Run: pnpm exec playwright install chromium';
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  const mobile = await mobilePromise;

  return {
    ok: chromiumExists && chromiumLaunchOk,
    nodeVersion,
    chromiumExecutable,
    chromiumExists,
    chromiumLaunchOk,
    mobile,
    error,
  };
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function resolveViewportsFromInput(raw: unknown): ViewportPreset[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return [VIEWPORT_PRESETS['13inch'], VIEWPORT_PRESETS['27inch-1080p']];
  }
  return raw.map((item) => {
    const token = String(item).trim();
    if (VIEWPORT_PRESETS[token]) return VIEWPORT_PRESETS[token];
    const match = /^(\d+)x(\d+)$/i.exec(token);
    if (match) {
      const width = Number(match[1]);
      const height = Number(match[2]);
      return { id: `${width}x${height}`, label: `${width}×${height}`, width, height };
    }
    throw new Error(`Invalid viewport "${token}"`);
  });
}

const MCP_TOOLS = [
  {
    name: 'layout_probe_scan',
    description:
      'Scan one or more web URLs with the global 2D pixel-rail geometric layout analyzer. Detects off-rail misalignments, cross-card edge drift, and same-row control height inconsistencies, and captures zoomed redline crops + HTML/JSON reports.',
    inputSchema: {
      type: 'object',
      properties: {
        urls: {
          type: 'array',
          items: { type: 'string' },
          description: 'HTTP(S) URLs to scan (e.g. ["http://127.0.0.1:5173/#/settings"]).',
        },
        viewports: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Viewport presets (13inch, 14inch, 27inch-1080p, 27inch-2k) or WxH (e.g. "1280x800"). Default: ["13inch", "27inch-1080p"].',
        },
        outDir: {
          type: 'string',
          description: 'Optional output directory for report.json, report.html, and cropped redline PNGs.',
        },
        captureCrops: {
          type: 'boolean',
          description: 'Capture zoomed redline crops around every finding (default true).',
        },
        checkPillOptical: {
          type: 'boolean',
          description: 'Measure optical text/icon/field alignment inside pills, buttons & input fields (default true).',
        },
        gridStep: {
          type: 'number',
          description: 'Optional strict spacing grid step in px (2..32, e.g. 4 or 8). Disabled when omitted.',
        },
        exploreLayers: {
          type: 'boolean',
          description:
            'Safely expand visible dropdowns, menus, and inactive tab panels as isolated layers with cross-layer anchor checks (default false).',
        },
        maxLayersPerPage: {
          type: 'number',
          description: 'Maximum explored layers per page (integer 1..20, default 6).',
        },
        waitAfterLoadMs: {
          type: 'number',
          description: 'Extra settle delay in ms after networkidle (default 250).',
        },
        lang: {
          type: 'string',
          enum: ['zh', 'en'],
          description: 'Report & diagnostic message language: "zh" (default) or "en".',
        },
      },
      required: ['urls'],
    },
  },
  {
    name: 'layout_probe_mobile_scan',
    description:
      'Scan a native iOS or Android screen (live device/simulator OR exported tree XML/JSON + screenshot PNG) with the shared 2D pixel-rail engine, spacing/padding/collision/mobile-spec rules, and pixel-verified optical text/icon/field analyzer.',
    inputSchema: {
      type: 'object',
      properties: {
        platform: {
          type: 'string',
          enum: ['ios', 'android'],
          description: 'Target native platform ("ios" or "android").',
        },
        serial: {
          type: 'string',
          description: 'Optional Android ADB device serial for live capture.',
        },
        udid: {
          type: 'string',
          description: 'Optional iOS simulator UDID or "booted" for live capture.',
        },
        iosDriver: {
          type: 'string',
          enum: ['auto', 'wda', 'idb'],
          description: 'Preferred iOS accessibility tree driver (default "auto").',
        },
        wdaUrl: {
          type: 'string',
          description: 'WebDriverAgent base URL for iOS live capture (default "http://127.0.0.1:8100").',
        },
        treePath: {
          type: 'string',
          description: 'Offline mode: absolute path to UIAutomator XML (Android) or WDA/idb JSON/XML (iOS).',
        },
        screenshotPath: {
          type: 'string',
          description: 'Offline mode: absolute path to matching device screenshot PNG.',
        },
        density: {
          type: 'number',
          description: 'Optional Android density multiplier (dp divisor) or iOS scaleFactor.',
        },
        outDir: {
          type: 'string',
          description: 'Optional output directory for report.json, report.html, and redline PNGs.',
        },
        checkPillOptical: {
          type: 'boolean',
          description: 'Measure optical text/icon/field alignment inside pills, buttons & input fields (default true).',
        },
        gridStep: {
          type: 'number',
          description: 'Optional strict spacing grid step in pt/dp (2..32, e.g. 4 or 8). Disabled when omitted.',
        },
        minTouchTarget: {
          type: 'number',
          description: 'Optional minimum touch-target size override in pt/dp (16..96). Default: iOS 44pt, Android 48dp.',
        },
        safeAreaTop: {
          type: 'number',
          description: 'Optional top safe-area inset override in pt/dp (0..200).',
        },
        safeAreaBottom: {
          type: 'number',
          description: 'Optional bottom safe-area inset override in pt/dp (0..200).',
        },
        lang: {
          type: 'string',
          enum: ['zh', 'en'],
          description: 'Report & diagnostic message language: "zh" (default) or "en".',
        },
      },
      required: ['platform'],
    },
  },
  {
    name: 'layout_probe_doctor',
    description: 'Check Node.js, Playwright Chromium, and native iOS/Android toolchain availability.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
] as const;

export async function handleMcpJsonRpc(req: JsonRpcRequest): Promise<Record<string, unknown> | null> {
  const id = req.id;
  const method = req.method ?? '';

  // Notifications have no id and expect no response
  if (id === undefined) {
    return null;
  }

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'ui-caliper', version: '0.3.0' },
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
    }

    if (method === 'tools/call') {
      const params = (req.params ?? {}) as { name?: string; arguments?: Record<string, unknown> };
      const toolName = params.name ?? '';
      const args = params.arguments ?? {};

      if (toolName === 'layout_probe_doctor') {
        const diag = await runDoctor();
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(diag, null, 2) }],
            isError: !diag.ok,
          },
        };
      }

      if (toolName === 'layout_probe_scan') {
        const urls = Array.isArray(args.urls) ? args.urls.map(String).filter(Boolean) : [];
        if (urls.length === 0) {
          throw new Error('urls must be a non-empty string array');
        }
        const viewports = resolveViewportsFromInput(args.viewports);
        const outDir = typeof args.outDir === 'string' && args.outDir.trim() ? args.outDir.trim() : undefined;
        const captureCrops = typeof args.captureCrops === 'boolean' ? args.captureCrops : true;
        const checkPillOptical = typeof args.checkPillOptical === 'boolean' ? args.checkPillOptical : true;
        const waitAfterLoadMs =
          typeof args.waitAfterLoadMs === 'number' ? args.waitAfterLoadMs : 250;
        if (args.exploreLayers !== undefined && typeof args.exploreLayers !== 'boolean') {
          throw new RangeError('exploreLayers must be a boolean');
        }
        const exploreLayers = args.exploreLayers === true;
        let maxLayersPerPage: number | undefined;
        if (args.maxLayersPerPage !== undefined) {
          if (
            typeof args.maxLayersPerPage !== 'number' ||
            !Number.isInteger(args.maxLayersPerPage) ||
            args.maxLayersPerPage < 1 ||
            args.maxLayersPerPage > 20
          ) {
            throw new RangeError(
              `maxLayersPerPage must be an integer in [1, 20], got ${String(args.maxLayersPerPage)}`,
            );
          }
          maxLayersPerPage = args.maxLayersPerPage;
        }
        const langArg =
          args.lang === 'zh' || args.lang === 'en'
            ? args.lang
            : args.lang !== undefined
              ? (() => {
                  throw new RangeError(`lang must be "zh" or "en", got ${String(args.lang)}`);
                })()
              : undefined;
        const analyzerOptions: AnalyzerOptions | undefined =
          args.gridStep !== undefined || langArg !== undefined
            ? { gridStepPx: args.gridStep as number | undefined, lang: langArg }
            : undefined;

        const { results, reportJsonPath, reportHtmlPath } = await scanUrls({
          urls,
          viewports,
          outDir,
          captureScreenshots: outDir ? 'on-finding' : 'never',
          captureCrops: Boolean(outDir) && captureCrops,
          analyzerOptions,
          lang: langArg,
          checkPillOptical,
          exploreLayers,
          maxLayersPerPage,
          waitAfterLoadMs,
        });

        const compact = {
          reportJsonPath,
          reportHtmlPath,
          views: results.map((r) => ({
            url: r.url,
            platform: r.platform ?? 'web',
            unit: r.unit ?? 'px',
            viewport: `${r.viewport.id} (${r.viewport.width}x${r.viewport.height})`,
            layer: r.layer,
            error: r.error,
            metrics: r.analysis.metrics,
            perf: r.analysis.perf,
            crops: r.crops?.map((c) => ({
              id: c.id,
              findingIds: c.findingIds,
              severity: c.severity,
              screenshotPath: c.screenshotPath,
              clip: c.clip,
            })),
            findings: r.analysis.findings.map((f) => ({
              id: f.id,
              rule: f.rule,
              severity: f.severity,
              deltaPx: f.deltaPx,
              crossRegion: f.crossRegion,
              subjectSelector: f.subject.selector,
              anchorSelector: f.anchor.selector,
              message: f.message,
              opticalMetrics: f.opticalMetrics,
              spacingMetrics: f.spacingMetrics,
              cropScreenshotPath: f.cropScreenshotPath,
            })),
          })),
        };

        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(compact, null, 2) }],
            isError: false,
          },
        };
      }

      if (toolName === 'layout_probe_mobile_scan') {
        const platform = args.platform === 'ios' || args.platform === 'android' ? args.platform : null;
        if (!platform) {
          throw new Error('platform must be "ios" or "android"');
        }
        const outDir = typeof args.outDir === 'string' && args.outDir.trim() ? args.outDir.trim() : undefined;
        const checkPillOptical = typeof args.checkPillOptical === 'boolean' ? args.checkPillOptical : true;
        const iosDriver =
          args.iosDriver === 'wda' || args.iosDriver === 'idb' || args.iosDriver === 'auto'
            ? args.iosDriver
            : 'auto';

        const langArg =
          args.lang === 'zh' || args.lang === 'en'
            ? args.lang
            : args.lang !== undefined
              ? (() => {
                  throw new RangeError(`lang must be "zh" or "en", got ${String(args.lang)}`);
                })()
              : undefined;
        const mobileAnalyzerOptions: AnalyzerOptions | undefined =
          args.gridStep !== undefined ||
          args.minTouchTarget !== undefined ||
          args.safeAreaTop !== undefined ||
          args.safeAreaBottom !== undefined ||
          langArg !== undefined
            ? {
                gridStepPx: args.gridStep as number | undefined,
                minTouchTargetPx: args.minTouchTarget as number | undefined,
                lang: langArg,
                safeAreaInsets:
                  args.safeAreaTop !== undefined || args.safeAreaBottom !== undefined
                    ? {
                        top: args.safeAreaTop as number | undefined,
                        bottom: args.safeAreaBottom as number | undefined,
                      }
                    : undefined,
              }
            : undefined;

        const { results, reportJsonPath, reportHtmlPath } = await scanMobileTarget({
          platform,
          serial: typeof args.serial === 'string' ? args.serial : undefined,
          udid: typeof args.udid === 'string' ? args.udid : undefined,
          iosDriver,
          wdaUrl: typeof args.wdaUrl === 'string' ? args.wdaUrl : undefined,
          treePath: typeof args.treePath === 'string' ? args.treePath : undefined,
          screenshotPath: typeof args.screenshotPath === 'string' ? args.screenshotPath : undefined,
          density: typeof args.density === 'number' ? args.density : undefined,
          outDir,
          captureScreenshots: outDir ? 'on-finding' : 'never',
          captureCrops: Boolean(outDir),
          analyzerOptions: mobileAnalyzerOptions,
          lang: langArg,
          checkPillOptical,
        });

        const compact = {
          reportJsonPath,
          reportHtmlPath,
          views: results.map((r) => ({
            url: r.url,
            platform: r.platform,
            unit: r.unit,
            scaleFactor: r.scaleFactor,
            deviceInfo: r.deviceInfo,
            viewport: `${r.viewport.id} (${r.viewport.width}x${r.viewport.height})`,
            layer: r.layer,
            error: r.error,
            metrics: r.analysis.metrics,
            perf: r.analysis.perf,
            screenshotPath: r.screenshotPath,
            crops: r.crops?.map((c) => ({
              id: c.id,
              findingIds: c.findingIds,
              severity: c.severity,
              screenshotPath: c.screenshotPath,
              clip: c.clip,
            })),
            findings: r.analysis.findings.map((f) => ({
              id: f.id,
              rule: f.rule,
              severity: f.severity,
              deltaPx: f.deltaPx,
              crossRegion: f.crossRegion,
              subjectSelector: f.subject.selector,
              anchorSelector: f.anchor.selector,
              message: f.message,
              opticalMetrics: f.opticalMetrics,
              spacingMetrics: f.spacingMetrics,
              cropScreenshotPath: f.cropScreenshotPath,
            })),
          })),
        };

        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(compact, null, 2) }],
            isError: false,
          },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown tool: ${toolName}` },
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
    };
  }
}

/**
 * Runs a lightweight JSON-RPC 2.0 MCP server over stdin/stdout (newline-delimited JSON).
 */
export function startStdioMcpServer(): void {
  let buffer = '';
  process.stdin.setEncoding('utf8');

  const processLine = async (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`,
      );
      return;
    }
    const response = await handleMcpJsonRpc(parsed);
    if (response) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  };

  let chain = Promise.resolve();
  process.stdin.on('data', (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      chain = chain.then(() => processLine(line));
    }
  });

  process.stdin.on('end', () => {
    if (buffer.trim()) {
      chain = chain.then(() => processLine(buffer));
    }
  });
}
