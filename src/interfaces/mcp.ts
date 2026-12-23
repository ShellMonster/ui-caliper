import { GUIDELINE_PROFILES } from '../core/guideline-catalog.js';
import { validateGuidelineProfile, validateLayoutSpec } from '../core/guidelines.js';
import type { Readable, Writable } from 'node:stream';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { MacOSCaptureAdapterError } from '../adapters/macos/index.js';
import {
  checkMacOSToolchain,
  scanMacOSWindow,
  summarizeMacOSCaptureError,
  summarizeMacOSEvidence,
  type MacOSToolchainDiagnostics,
} from '../adapters/macos/scan.js';
import { scanMobileTarget } from '../adapters/mobile.js';
import { scanUrls } from '../adapters/web/browser.js';
import { buildCompactMcpScanPayload } from './coverage-output.js';
import {
  buildAnalyzerOptionsFromInput,
  DEFAULT_WEB_NAV_TIMEOUT_MS,
  DEFAULT_WEB_WAIT_AFTER_LOAD_MS,
  parseBoundedNumber,
  parseMobileDensity,
  parseScanRequest,
} from './request-schema.js';

const execFileAsync = promisify(execFile);
const packageMetadata = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
) as { version?: unknown };
export const UI_CALIPER_VERSION =
  typeof packageMetadata.version === 'string' ? packageMetadata.version : 'unknown';
export const MAX_MCP_REQUEST_BYTES = 1024 * 1024;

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
  readonly macos: MacOSToolchainDiagnostics;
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
  const macosPromise = checkMacOSToolchain();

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

  const [mobile, macos] = await Promise.all([mobilePromise, macosPromise]);

  return {
    ok: chromiumExists && chromiumLaunchOk,
    nodeVersion,
    chromiumExecutable,
    chromiumExists,
    chromiumLaunchOk,
    mobile,
    macos,
    error,
  };
}

export interface JsonRpcRequest {
  readonly jsonrpc?: unknown;
  readonly id?: unknown;
  readonly method?: unknown;
  readonly params?: unknown;
}

class McpInvalidParamsError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireRecord(value: unknown, fieldName: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new McpInvalidParamsError(`${fieldName} must be an object`);
  }
  return value;
}

function optionalMcpString(
  args: Record<string, unknown>,
  fieldName: string,
): string | undefined {
  const value = args[fieldName];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim()) {
    throw new McpInvalidParamsError(`${fieldName} must be a non-empty string`);
  }
  return value;
}

function optionalMcpBoolean(
  args: Record<string, unknown>,
  fieldName: string,
): boolean | undefined {
  const value = args[fieldName];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw new McpInvalidParamsError(`${fieldName} must be a boolean`);
  }
  return value;
}

function withInvalidParams<T>(parse: () => T): T {
  try {
    return parse();
  } catch (err) {
    if (err instanceof McpInvalidParamsError) throw err;
    throw new McpInvalidParamsError(err instanceof Error ? err.message : String(err));
  }
}

const nonNegative = { type: 'number', minimum: 0 };
const standardProperties = {
  guidelines: { type: 'string', enum: GUIDELINE_PROFILES, description: 'Optional platform references (off by default). Never scored.' },
  layoutSpec: {
    type: 'object', additionalProperties: false, required: ['version', 'rules'],
    properties: {
      version: { const: 1 },
      rules: {
        type: 'array', maxItems: 256, items: {
          type: 'object', additionalProperties: false,
          required: ['id', 'platform', 'scope', 'reference', 'pageMargin'],
          properties: {
            id: { type: 'string', minLength: 1 },
            platform: { enum: ['web', 'android', 'ios', 'macos'] },
            scope: { oneOf: [
              { type: 'string', description: 'main or exact testId, regionId or selector' },
              ...['testId', 'regionId', 'selector'].map(key => ({
                type: 'object', additionalProperties: false, required: [key], properties: { [key]: { type: 'string' } },
              })),
            ] },
            reference: { enum: ['viewport', 'contentPane', 'safeContentPane'] },
            direction: { enum: ['ltr', 'rtl'] },
            excludeRoles: { type: 'array', maxItems: 64, items: { type: 'string' } },
            width: { type: 'object', additionalProperties: false, properties: { min: nonNegative, maxExclusive: nonNegative } },
            pageMargin: {
              type: 'object', additionalProperties: false, required: ['unit'],
              description: 'Specify exact or one or more min/max bounds, in platform units.',
              properties: {
                unit: { enum: ['px', 'dp', 'pt'] }, exact: nonNegative, tolerance: nonNegative,
                startMin: nonNegative, startMax: nonNegative, endMin: nonNegative, endMax: nonNegative,
              },
            },
          },
        },
      },
    },
  },
};

const paginationProperties = {
  maxFindings: { type: 'integer', minimum: 1, maximum: 10000,
    description: 'Maximum findings across views. Set outDir to retain the full report.' },
  findingOffset: { type: 'integer', minimum: 0,
    description: 'Skip this many findings on a fresh scan. Dynamic pages may change between scans.' },
};

const MCP_TOOLS = [
  {
    name: 'layout_probe_scan',
    description:
      'Scan one or more web URLs with UI Caliper (42 rules across global 2D pixel-rails, spacing/padding/collision/overflow, DOM integrity, pixel-ink optical centering/contrast, and multi-layer popover checks), capturing zoomed redline crops + HTML/JSON reports.',
    inputSchema: {
      type: 'object',
      properties: {
        ...paginationProperties,
        ...standardProperties,
        readySelector: { type: 'string', description: 'Wait for this visible selector instead of network idle.' },
        waitForFonts: { type: 'boolean', description: 'Wait up to 1500ms for document fonts.' },
        allowHttpErrorStatus: { type: 'boolean', description: 'Measure HTTP error pages intentionally.' },
        mobileEmulation: { type: 'boolean', description: 'Enable touch, mobile layout and mobile UA on phone presets (Web px).' },
        sharedSession: { type: 'boolean', description: 'Serially reuse a page within a browser profile.' },
        concurrency: { type: 'integer', minimum: 1, maximum: 4 },
        urls: {
          type: 'array',
          items: { type: 'string' },
          description: 'HTTP(S) URLs to scan (e.g. ["http://127.0.0.1:5173/#/settings"]).',
        },
        viewports: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Viewport presets (13inch, 14inch, 27inch-1080p, 27inch-2k, iphone-15, pixel-8) or WxH (e.g. "1280x800"). Default: ["13inch", "27inch-1080p"].',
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
          description: `Extra settle delay in ms after readiness (default ${DEFAULT_WEB_WAIT_AFTER_LOAD_MS}).`,
        },
        timeoutMs: {
          type: 'number',
          description: `Per-page timeout in ms (1000..120000, default ${DEFAULT_WEB_NAV_TIMEOUT_MS}).`,
        },
        lang: {
          type: 'string',
          enum: ['zh', 'en'],
          description: 'Report & diagnostic message language: "zh" (default) or "en".',
        },
      },
      required: ['urls'],
      additionalProperties: false,
    },
  },
  {
    name: 'layout_probe_mobile_scan',
    description:
      'Scan a native iOS or Android screen (live device/simulator OR exported tree XML/JSON + screenshot PNG) with the shared 2D pixel-rail engine, spacing/padding/collision/mobile-spec rules, and pixel-verified optical text/icon/field analyzer.',
    inputSchema: {
      type: 'object',
      properties: {
        ...paginationProperties,
        ...standardProperties,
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
        timeoutMs: {
          type: 'number',
          description: 'Optional operation timeout in ms (1000..120000, default 15000).',
        },
        outDir: {
          type: 'string',
          description: 'Optional output directory for report.json, report.html, and redline PNGs.',
        },
        captureCrops: {
          type: 'boolean',
          description: 'Capture zoomed redline crops around every finding when a screenshot is available (default true).',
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
      additionalProperties: false,
    },
  },
  {
    name: 'layout_probe_macos_scan',
    description:
      'Scan a native macOS window in offline mode (explicit Protocol 1.0.0 capture JSON + optional explicit PNG, works on Linux without Swift) or live macOS mode (explicit single-window target via pid/bundleId/windowId, geometry-only by default unless includeScreenshot is true). Uses logical pt units without mobile touch/safe-area rules.',
    inputSchema: {
      type: 'object',
      properties: {
        ...paginationProperties,
        ...standardProperties,
        captureJsonPath: {
          type: 'string',
          description:
            'Offline mode: path to a Protocol 1.0.0 capture JSON file (works on any OS without Swift).',
        },
        screenshotPath: {
          type: 'string',
          description:
            'Offline mode: optional explicit PNG path matching captureJsonPath (JSON screenshot.filePath is never auto-read).',
        },
        pid: {
          type: 'number',
          description: 'Live macOS mode: explicit target process ID.',
        },
        bundleId: {
          type: 'string',
          description: 'Live macOS mode: explicit target bundle identifier (e.g. "com.apple.TextEdit").',
        },
        windowId: {
          type: 'number',
          description: 'Live macOS mode: explicit target CGWindowID.',
        },
        windowTitle: {
          type: 'string',
          description: 'Live macOS mode: optional window title filter to disambiguate a single window.',
        },
        includeScreenshot: {
          type: 'boolean',
          description:
            'Live macOS mode: explicitly opt in to ScreenCaptureKit window screenshot (default false, geometry-only).',
        },
        geometryRectMode: {
          type: 'string',
          enum: ['clipped', 'unclipped'],
          description: 'Window-local atom geometry mode: "clipped" (default) or "unclipped".',
        },
        maxDepth: {
          type: 'number',
          description: 'Live macOS mode: bounded AX tree depth (integer 1..64).',
        },
        maxNodes: {
          type: 'number',
          description: 'Live macOS mode: bounded AX node cap (integer 1..10000).',
        },
        redactInputValues: {
          type: 'boolean',
          description:
            'Redact non-secure editable input values in atoms (default true; AXSecureTextField is always redacted).',
        },
        timeoutMs: {
          type: 'number',
          description: 'Live macOS mode: capture helper timeout in ms (integer 100..60000, default 10000).',
        },
        outDir: {
          type: 'string',
          description: 'Optional output directory for report.json, report.html, and optional redline PNGs.',
        },
        captureCrops: {
          type: 'boolean',
          description: 'Capture zoomed redline crops around findings when a screenshot is available (default true).',
        },
        checkPillOptical: {
          type: 'boolean',
          description: 'Measure optical alignment inside pills/buttons/inputs when a screenshot is available (default true).',
        },
        gridStep: {
          type: 'number',
          description: 'Optional strict spacing grid step in pt (2..32, e.g. 4 or 8). Disabled when omitted.',
        },
        lang: {
          type: 'string',
          enum: ['zh', 'en'],
          description: 'Report & diagnostic message language: "zh" (default) or "en".',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'layout_probe_doctor',
    description:
      'Check Node.js, Playwright Chromium, native iOS/Android, and macOS capture toolchain availability.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
] as const;

const MCP_ALLOWED_KEYS_BY_TOOL = new Map<string, ReadonlySet<string>>(
  MCP_TOOLS.map((tool) => [tool.name, new Set(Object.keys(tool.inputSchema.properties))]),
);

function assertAllowedMcpKeys(toolName: string, args: Record<string, unknown>): void {
  const allowed = MCP_ALLOWED_KEYS_BY_TOOL.get(toolName);
  if (!allowed) return;
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) {
      throw new McpInvalidParamsError(
        `Unsupported or disallowed parameter "${key}" for ${toolName}`,
      );
    }
  }
}

export async function handleMcpJsonRpc(req: unknown): Promise<Record<string, unknown> | null> {
  if (!isRecord(req)) {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request' },
    };
  }
  const request = req as JsonRpcRequest;
  const id = request.id;
  const method = typeof request.method === 'string' ? request.method : '';

  // Notifications have no id and expect no response
  if (id === undefined) {
    return null;
  }

  if (
    (request.jsonrpc !== undefined && request.jsonrpc !== '2.0') ||
    (id !== null && typeof id !== 'string' && typeof id !== 'number')
  ) {
    return {
      jsonrpc: '2.0',
      id: id === undefined ? null : id,
      error: { code: -32600, message: 'Invalid Request' },
    };
  }

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'ui-caliper', version: UI_CALIPER_VERSION },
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
      const params = requireRecord(request.params ?? {}, 'params');
      const toolName = params.name;
      if (typeof toolName !== 'string' || !toolName) {
        throw new McpInvalidParamsError('params.name must be a non-empty string');
      }
      const args = requireRecord(params.arguments ?? {}, 'params.arguments');

      if (toolName === 'layout_probe_doctor') {
        const diag = await runDoctor();
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(diag) }],
            isError: !diag.ok,
          },
        };
      }

      const standards = withInvalidParams(() => {
        const { guidelines, layoutSpec } = args;
        if (guidelines !== undefined) validateGuidelineProfile(guidelines);
        if (layoutSpec !== undefined) validateLayoutSpec(layoutSpec);
        return { guidelines, layoutSpec };
      });
      const pagination = withInvalidParams(() => ({
        maxFindings: parseBoundedNumber(args.maxFindings, 'maxFindings', 1, 10000, true),
        findingOffset: parseBoundedNumber(args.findingOffset, 'findingOffset', 0, Number.MAX_SAFE_INTEGER, true),
      }));
      if (toolName === 'layout_probe_scan') {
        withInvalidParams(() => assertAllowedMcpKeys(toolName, args));
        const urls = withInvalidParams(() => {
          if (!Array.isArray(args.urls) || args.urls.length === 0) {
            throw new McpInvalidParamsError('urls must be a non-empty string array');
          }
          return args.urls.map((url, index) => {
            if (typeof url !== 'string' || !url.trim()) {
              throw new McpInvalidParamsError(`urls[${index}] must be a non-empty string`);
            }
            return url;
          });
        });
        const common = withInvalidParams(() =>
          parseScanRequest(
            {
              viewports:
                Array.isArray(args.viewports) && args.viewports.length === 0
                  ? undefined
                  : args.viewports,
              outDir: args.outDir,
              captureCrops: args.captureCrops,
              checkPillOptical: args.checkPillOptical,
              maxLayersPerPage: args.maxLayersPerPage,
              readySelector: args.readySelector,
              waitForFonts: args.waitForFonts,
              allowHttpErrorStatus: args.allowHttpErrorStatus,
              sharedSession: args.sharedSession,
              mobileEmulation: args.mobileEmulation,
              concurrency: args.concurrency,
              waitAfterLoadMs: args.waitAfterLoadMs,
              timeoutMs: args.timeoutMs,
              exploreLayers: args.exploreLayers,
              gridStepPx: args.gridStep,
              lang: args.lang,
            },
            {
              waitAfterLoadMs: DEFAULT_WEB_WAIT_AFTER_LOAD_MS,
              timeoutMs: DEFAULT_WEB_NAV_TIMEOUT_MS,
            },
          ),
        );
        const analyzerOptions = { ...buildAnalyzerOptionsFromInput(common, { includeMobile: false }), ...standards };

        const { results, reportJsonPath, reportHtmlPath, reportWriteErrors } = await scanUrls({
          urls,
          viewports: common.viewports,
          outDir: common.outDir,
          captureScreenshots: common.outDir ? common.screenshots : 'never',
          captureCrops: Boolean(common.outDir) && common.captureCrops,
          analyzerOptions,
          lang: common.lang,
          checkPillOptical: common.checkPillOptical,
          exploreLayers: common.exploreLayers,
          maxLayersPerPage: common.maxLayersPerPage,
          readySelector: common.readySelector,
          waitForFonts: common.waitForFonts,
          allowHttpErrorStatus: common.allowHttpErrorStatus,
          sharedSession: common.sharedSession,
          mobileEmulation: common.mobileEmulation,
          concurrency: common.concurrency,
          waitAfterLoadMs: common.waitAfterLoadMs,
          timeoutMs: common.timeoutMs,
        });

        const writeErrors = reportWriteErrors ?? [];
        const hasReportWriteErrors = writeErrors.length > 0;
        const compact = buildCompactMcpScanPayload(results, {
          fallbackPlatform: 'web',
          includeScreenshotPath: true,
          ...pagination,
          reportJsonPath,
          reportHtmlPath,
          lang: common.lang,
          includeLayer: true,
          ...(hasReportWriteErrors
            ? {
                extraFields: {
                  reportWriteErrors: writeErrors,
                  error: {
                    code: 'report_write_failed',
                    message: writeErrors.join('; '),
                  },
                },
              }
            : {}),
        });

        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(compact) }],
            isError: hasReportWriteErrors || compact.allFailed === true,
          },
        };
      }

      if (toolName === 'layout_probe_mobile_scan') {
        withInvalidParams(() => assertAllowedMcpKeys(toolName, args));
        const platform = withInvalidParams(() => {
          if (args.platform !== 'ios' && args.platform !== 'android') {
            throw new McpInvalidParamsError('platform must be "ios" or "android"');
          }
          return args.platform;
        });
        const common = withInvalidParams(() =>
          parseScanRequest(
            {
              outDir: args.outDir,
              captureCrops: args.captureCrops,
              checkPillOptical: args.checkPillOptical,
              timeoutMs: args.timeoutMs,
              gridStepPx: args.gridStep,
              minTouchTargetPx: args.minTouchTarget,
              safeAreaTop: args.safeAreaTop,
              safeAreaBottom: args.safeAreaBottom,
              lang: args.lang,
            },
            { timeoutMs: 15_000 },
          ),
        );
        const iosDriver = withInvalidParams(() => {
          if (args.iosDriver === undefined) return 'auto' as const;
          if (args.iosDriver !== 'auto' && args.iosDriver !== 'wda' && args.iosDriver !== 'idb') {
            throw new McpInvalidParamsError('iosDriver must be "auto", "wda", or "idb"');
          }
          return args.iosDriver;
        });
        const density = withInvalidParams(() =>
          parseMobileDensity(args.density, platform, 'density'),
        );
        const mobileAnalyzerOptions = { ...buildAnalyzerOptionsFromInput(common, {
          includeMobile: true,
        }), ...standards };

        const { results, reportJsonPath, reportHtmlPath, reportWriteErrors } =
          await scanMobileTarget({
            platform,
            serial: optionalMcpString(args, 'serial'),
            udid: optionalMcpString(args, 'udid'),
            iosDriver,
            wdaUrl: optionalMcpString(args, 'wdaUrl'),
            treePath: optionalMcpString(args, 'treePath'),
            screenshotPath: optionalMcpString(args, 'screenshotPath'),
            density,
            scaleFactor: density,
            outDir: common.outDir,
            captureScreenshots: common.outDir ? common.screenshots : 'never',
            captureCrops: Boolean(common.outDir) && common.captureCrops,
            analyzerOptions: mobileAnalyzerOptions,
            lang: common.lang,
            checkPillOptical: common.checkPillOptical,
            cropOptions: { maxCropsPerPage: common.maxCropsPerPage },
            timeoutMs: common.timeoutMs,
          });

        const writeErrors = reportWriteErrors ?? [];
        const hasReportWriteErrors = writeErrors.length > 0;
        const compact = buildCompactMcpScanPayload(results, {
          fallbackPlatform: platform,
          ...pagination,
          reportJsonPath,
          reportHtmlPath,
          lang: common.lang,
          includeDeviceMeta: true,
          includeLayer: true,
          includeScreenshotPath: true,
          ...(hasReportWriteErrors
            ? {
                extraFields: {
                  reportWriteErrors: writeErrors,
                  error: {
                    code: 'report_write_failed',
                    message: writeErrors.join('; '),
                  },
                },
              }
            : {}),
        });

        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(compact) }],
            isError: hasReportWriteErrors || compact.allFailed === true,
          },
        };
      }

      if (toolName === 'layout_probe_macos_scan') {
        const parsed = withInvalidParams(() => {
          assertAllowedMcpKeys(toolName, args);

          const captureJsonPath = optionalMcpString(args, 'captureJsonPath');
          const screenshotPath = optionalMcpString(args, 'screenshotPath');
          const pid = parseBoundedNumber(args.pid, 'pid', 1, 2_147_483_647, true);
          const bundleId = optionalMcpString(args, 'bundleId');
          const windowId = parseBoundedNumber(args.windowId, 'windowId', 1, 4_294_967_295, true);
          const windowTitle = optionalMcpString(args, 'windowTitle');
          const includeScreenshot = optionalMcpBoolean(args, 'includeScreenshot');
          const maxDepth = parseBoundedNumber(args.maxDepth, 'maxDepth', 1, 64, true);
          const maxNodes = parseBoundedNumber(args.maxNodes, 'maxNodes', 1, 10_000, true);
          const redactInputValues = optionalMcpBoolean(args, 'redactInputValues');
          const timeoutMs = parseBoundedNumber(args.timeoutMs, 'timeoutMs', 100, 60_000, true);

          const geometryRectMode = ((): 'clipped' | 'unclipped' | undefined => {
            if (args.geometryRectMode === undefined) return undefined;
            if (args.geometryRectMode !== 'clipped' && args.geometryRectMode !== 'unclipped') {
              throw new McpInvalidParamsError(
                'geometryRectMode must be "clipped" or "unclipped"',
              );
            }
            return args.geometryRectMode;
          })();

          const hasLiveTarget = pid !== undefined || bundleId !== undefined || windowId !== undefined;
          const hasLiveOnly =
            hasLiveTarget ||
            windowTitle !== undefined ||
            includeScreenshot !== undefined ||
            maxDepth !== undefined ||
            maxNodes !== undefined;

          if (captureJsonPath !== undefined && hasLiveOnly) {
            throw new McpInvalidParamsError(
              'Cannot combine offline captureJsonPath with live target options (pid, bundleId, windowId, windowTitle, includeScreenshot, maxDepth, maxNodes)',
            );
          }
          if (screenshotPath !== undefined && captureJsonPath === undefined) {
            throw new McpInvalidParamsError('screenshotPath requires captureJsonPath in offline mode');
          }
          if (captureJsonPath === undefined && !hasLiveTarget) {
            throw new McpInvalidParamsError(
              'Provide either captureJsonPath (offline) or an explicit live target (pid, bundleId, or windowId)',
            );
          }

          const common = parseScanRequest(
            {
              outDir: args.outDir,
              captureCrops: args.captureCrops,
              checkPillOptical: args.checkPillOptical,
              gridStepPx: args.gridStep,
              lang: args.lang,
            },
            {},
          );

          return {
            captureJsonPath,
            screenshotPath,
            pid,
            bundleId,
            windowId,
            windowTitle,
            includeScreenshot,
            geometryRectMode,
            maxDepth,
            maxNodes,
            redactInputValues,
            timeoutMs,
            common,
          };
        });

        const macosAnalyzerOptions = { ...buildAnalyzerOptionsFromInput(parsed.common, {
          includeMobile: false,
        }), ...standards };

        try {
          const outcome = await scanMacOSWindow({
            captureJsonPath: parsed.captureJsonPath,
            screenshotPath: parsed.screenshotPath,
            pid: parsed.pid,
            bundleId: parsed.bundleId,
            windowId: parsed.windowId,
            windowTitle: parsed.windowTitle,
            includeScreenshot: parsed.includeScreenshot,
            geometryRectMode: parsed.geometryRectMode,
            maxDepth: parsed.maxDepth,
            maxNodes: parsed.maxNodes,
            redactInputValues: parsed.redactInputValues,
            timeoutMs: parsed.timeoutMs,
            outDir: parsed.common.outDir,
            captureScreenshots: parsed.common.outDir ? parsed.common.screenshots : 'never',
            captureCrops: Boolean(parsed.common.outDir) && parsed.common.captureCrops,
            analyzerOptions: macosAnalyzerOptions,
            lang: parsed.common.lang,
            checkPillOptical: parsed.common.checkPillOptical,
            cropOptions: { maxCropsPerPage: parsed.common.maxCropsPerPage },
          });

          const reportWriteErrors = outcome.reportWriteErrors ?? [];
          const hasReportWriteErrors = reportWriteErrors.length > 0;
          const compact = buildCompactMcpScanPayload(outcome.results, {
            fallbackPlatform: 'macos',
            ...pagination,
            reportJsonPath: outcome.reportJsonPath,
            reportHtmlPath: outcome.reportHtmlPath,
            lang: parsed.common.lang,
            includeDeviceMeta: true,
            includeScreenshotPath: true,
            extraFields: {
              ok: !hasReportWriteErrors,
              platform: 'macos',
              unit: 'pt',
              degraded: outcome.degraded,
              macos: summarizeMacOSEvidence(outcome),
              ...(hasReportWriteErrors
                ? {
                    reportWriteErrors,
                    error: {
                      code: 'report_write_failed',
                      message: reportWriteErrors.join('; '),
                    },
                  }
                : {}),
            },
          });

          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(compact) }],
              isError: hasReportWriteErrors || compact.allFailed === true,
            },
          };
        } catch (err) {
          if (err instanceof MacOSCaptureAdapterError) {
            return {
              jsonrpc: '2.0',
              id,
              result: {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify(
                      summarizeMacOSCaptureError(err, parsed.common.lang),
                    ),
                  },
                ],
                isError: true,
              },
            };
          }
          throw err;
        }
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
      error: {
        code: err instanceof McpInvalidParamsError ? -32602 : -32000,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

/** Pull one line at a time. No pending promise chain or queue of parsed requests. */
export const MAX_MCP_QUEUE_BYTES = MAX_MCP_REQUEST_BYTES;

export async function startStdioMcpServer(
  input: Readable = process.stdin,
  output: Writable = process.stdout,
): Promise<void> {
  const line = Buffer.alloc(MAX_MCP_QUEUE_BYTES);
  let length = 0;
  let oversized = false;
  // Exactly one write can be pending. A successful write() return only reports
  // buffer capacity, so even the last line must also await its completion callback.
  let failure: Error | undefined;
  let rejectWrite: ((err: Error) => void) | undefined;
  const fail = (err: Error) => {
    failure ??= err;
    rejectWrite?.(failure);
    input.destroy();
  };
  const closed = () => fail(new Error('MCP output closed before completion'));
  const write = async (line: string) => {
    if (failure) throw failure;
    if (output.destroyed || output.writableEnded) throw new Error('MCP output is closed');
    let drained = false;
    let completed = false;
    let onDrain: () => void;
    try {
      await new Promise<void>((resolve, reject) => {
        rejectWrite = reject;
        onDrain = () => {
          drained = true;
          if (completed) resolve();
        };
        output.once('drain', onDrain);
        const accepted = output.write(line, err => {
          // Writable emits 'error' after this callback. Reject from that event so
          // the listener stays installed through asynchronous stream destruction.
          if (err) return;
          completed = true;
          if (drained) resolve();
        });
        if (accepted) onDrain();
      });
    } finally {
      rejectWrite = undefined;
      output.off('drain', onDrain!);
    }
  };
  const processLine = async (): Promise<void> => {
    if (failure) throw failure;
    let response: Record<string, unknown> | null;
    if (oversized) {
      response = { jsonrpc: '2.0', id: null, error: {
        code: -32600, message: `Request exceeds the ${MAX_MCP_REQUEST_BYTES}-byte limit`,
      } };
    } else {
      const text = line.toString('utf8', 0, length).trim();
      if (!text) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
        response = await handleMcpJsonRpc(parsed);
      } catch {
        const error = parsed === undefined
          ? { code: -32700, message: 'Parse error' }
          : { code: -32603, message: 'Internal error' };
        response = { jsonrpc: '2.0', id: null, error };
      }
    }
    if (response) await write(`${JSON.stringify(response)}\n`);
  };

  output.on('error', fail);
  output.on('close', closed);
  try {
    if (output.destroyed || output.writableEnded) closed();
    // Keep stdin in paused (pull) mode. The stream's high water mark bounds read-ahead
    // while a scan is running or stdout is waiting for drain.
    input.pause();
    for await (const raw of input) {
      const chunk: Buffer = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      let start = 0;
      while (start < chunk.length) {
        const newline = chunk.indexOf(10, start);
        const end = newline < 0 ? chunk.length : newline;
        if (length + end - start > MAX_MCP_QUEUE_BYTES) oversized = true;
        if (!oversized) length += chunk.copy(line, length, start, end);
        if (newline < 0) break;
        await processLine();
        length = 0;
        oversized = false;
        start = end + 1;
      }
    }
    if (oversized || length) await processLine();
    if (failure) throw failure;
  } catch (err) {
    throw failure ?? err;
  } finally {
    output.off('error', fail);
    output.off('close', closed);
  }
}
