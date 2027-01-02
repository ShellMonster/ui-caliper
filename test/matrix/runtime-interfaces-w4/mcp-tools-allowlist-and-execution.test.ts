import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MCP_DIFF_TOOL_SCHEMA,
  SAFE_WEB_SCAN_ALLOWED_KEYS,
} from '../../../src/interfaces/mcp/diff/schema.js';
import { handleMcpJsonRpc } from '../../../src/interfaces/mcp/handlers.js';
import {
  hasInheritedMcpProperty,
  MCP_PROTOCOL_VERSION,
  McpInvalidParamsError,
  optionalMcpBoolean,
  optionalMcpNativeAdvisories,
  optionalMcpString,
  requireRecord,
  withInvalidParams,
} from '../../../src/interfaces/mcp/protocol.js';
import {
  assertAllowedMcpKeys,
  MCP_ALLOWED_KEYS_BY_TOOL,
  MCP_TOOLS,
} from '../../../src/interfaces/mcp/schemas.js';
import { executeMcpMacOSScanTool } from '../../../src/interfaces/mcp/tools/macos.js';
import { executeMcpMobileScanTool } from '../../../src/interfaces/mcp/tools/mobile.js';
import {
  buildMcpWebScanUrlsRequest,
  executeMcpWebScanTool,
  parseMcpSafeWebScanInput,
} from '../../../src/interfaces/mcp/tools/scan.js';

const REPO_ROOT = resolve(process.cwd());
const ANDROID_TREE = join(REPO_ROOT, 'test/fixtures/native-layout/android-clock.xml');
const IOS_TREE = join(REPO_ROOT, 'test/fixtures/native-layout/ios-list.json');
const MACOS_CAPTURE = join(REPO_ROOT, 'test/fixtures/macos-capture/retina-window-full.json');

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const EXPECTED_SAFE_WEB_SCAN_KEYS: readonly string[] = [
  'advisories', 'allowHttpErrorStatus', 'allowServiceWorkers', 'budgetMs',
  'captureCrops', 'checkPillOptical', 'colorScheme', 'concurrency',
  'coverageMode', 'exploreLayers', 'extendedChecks', 'focusProbe',
  'folds', 'fullPage', 'gridStep', 'guidelines', 'lang', 'layoutSpec',
  'maxLayersPerPage', 'maxObservations', 'mobileEmulation', 'opticalV2',
  'outDir', 'readySelector', 'responsiveSweep', 'rootCause', 'sharedSession',
  'surface', 'themeSwitchProbe', 'timeoutMs', 'urls', 'viewports',
  'waitAfterLoadMs', 'waitForFonts',
];

const EXPECTED_KEYS_BY_TOOL: Readonly<Record<string, readonly string[]>> = {
  layout_probe_scan: [...EXPECTED_SAFE_WEB_SCAN_KEYS, 'findingOffset', 'maxFindings'].sort(),
  layout_probe_mobile_scan: [
    'advisories', 'captureCrops', 'checkPillOptical', 'density',
    'findingOffset', 'gridStep', 'guidelines', 'iosDriver', 'lang',
    'layoutSpec', 'maxFindings', 'minTouchTarget', 'outDir', 'platform',
    'safeAreaBottom', 'safeAreaTop', 'screenshotPath', 'serial',
    'timeoutMs', 'treePath', 'udid', 'wdaUrl',
  ],
  layout_probe_macos_scan: [
    'advisories', 'bundleId', 'captureCrops', 'captureJsonPath',
    'checkPillOptical', 'findingOffset', 'geometryRectMode', 'gridStep',
    'guidelines', 'includeScreenshot', 'lang', 'layoutSpec', 'maxDepth',
    'maxFindings', 'maxNodes', 'outDir', 'pid', 'redactInputValues',
    'screenshotPath', 'timeoutMs', 'windowId', 'windowTitle',
  ],
  layout_probe_doctor: [],
};

const EXPECTED_DIFF_TOOL_KEYS: readonly string[] = [
  'afterReportJsonPath', 'anchors', 'beforeReportJsonPath', 'changeOffset',
  'direction', 'keyboardAfter', 'keyboardBefore', 'landmarkKeys',
  'lang', 'maxChanges', 'mode', 'scan', 'scenario', 'statusFilter',
];

describe('MCP schemas: independent allowlist baselines and dangerous-key exclusion', () => {
  it('matches MCP_TOOLS, MCP_ALLOWED_KEYS_BY_TOOL, SAFE_WEB_SCAN_ALLOWED_KEYS, and MCP_DIFF_TOOL_SCHEMA against independent literal baselines', () => {
    expect(MCP_TOOLS.map((t) => t.name)).toEqual([
      'layout_probe_scan',
      'layout_probe_mobile_scan',
      'layout_probe_macos_scan',
      'layout_probe_doctor',
    ]);
    expect(MCP_ALLOWED_KEYS_BY_TOOL.size).toBe(4);

    for (const tool of MCP_TOOLS) {
      const expectedKeys = EXPECTED_KEYS_BY_TOOL[tool.name];
      expect(Object.keys(tool.inputSchema.properties).sort()).toEqual(expectedKeys);
      expect([...(MCP_ALLOWED_KEYS_BY_TOOL.get(tool.name) ?? [])].sort()).toEqual(expectedKeys);
    }

    // Independent baseline lock on SAFE_WEB_SCAN_ALLOWED_KEYS and layout_probe_diff schema
    expect([...SAFE_WEB_SCAN_ALLOWED_KEYS].sort()).toEqual(EXPECTED_SAFE_WEB_SCAN_KEYS);
    expect(Object.keys(MCP_DIFF_TOOL_SCHEMA.inputSchema.properties).sort()).toEqual(
      EXPECTED_DIFF_TOOL_KEYS,
    );
    expect(Object.keys(MCP_DIFF_TOOL_SCHEMA.inputSchema.properties.scan.properties).sort()).toEqual(
      EXPECTED_SAFE_WEB_SCAN_KEYS,
    );

    // Privileged/unsafe keys must NEVER appear in MCP web scan allowlist or pass assertAllowedMcpKeys
    const forbiddenWebKeys = [
      'cdpUrl',
      'storageState',
      'consentMode',
      'beforeScan',
      'waitForReady',
      'executablePath',
      'script',
      'localStorageInit',
      'sameConfiguration',
    ];
    for (const forbidden of forbiddenWebKeys) {
      expect(SAFE_WEB_SCAN_ALLOWED_KEYS.has(forbidden)).toBe(false);
      expect(() => assertAllowedMcpKeys('layout_probe_scan', { [forbidden]: 'x' })).toThrow(
        McpInvalidParamsError,
      );
    }
  });
});

describe('MCP Web scan parser and builder (parseMcpSafeWebScanInput / buildMcpWebScanUrlsRequest)', () => {
  it('validates urls, viewports, standards, and pagination without mutating T0 rule toggles', async () => {
    // Reject empty/blank urls and disallowed keys via executeMcpWebScanTool
    await expect(
      executeMcpWebScanTool(1, { urls: [] }, {}, {}),
    ).rejects.toThrow(/urls must be a non-empty string array/i);
    await expect(
      executeMcpWebScanTool(2, { urls: ['   '] }, {}, {}),
    ).rejects.toThrow(/urls\[0\] must be a non-empty string/i);
    await expect(
      executeMcpWebScanTool(3, { urls: ['http://127.0.0.1:3000'], cdpUrl: 'http://127.0.0.1:9222' }, {}, {}),
    ).rejects.toThrow(McpInvalidParamsError);
    await expect(
      executeMcpWebScanTool(4, { urls: ['http://127.0.0.1:3000'], storageState: './auth.json' }, {}, {}),
    ).rejects.toThrow(McpInvalidParamsError);
    await expect(
      executeMcpWebScanTool(5, { urls: ['http://127.0.0.1:3000'], consentMode: 'dismiss' }, {}, {}),
    ).rejects.toThrow(McpInvalidParamsError);
    await expect(
      executeMcpWebScanTool(6, { urls: ['http://127.0.0.1:3000'], executablePath: '/usr/bin/chrome' }, {}, {}),
    ).rejects.toThrow(McpInvalidParamsError);

    // Non-array viewports rejected; empty array falls back to defaults with explicitViewports=false
    expect(() => parseMcpSafeWebScanInput({ viewports: '13inch' })).toThrow(McpInvalidParamsError);
    const emptyVp = parseMcpSafeWebScanInput({ viewports: [] }, 'en');
    expect(emptyVp.explicitViewports).toBe(false);
    expect(emptyVp.lang).toBe('en');
    expect(emptyVp.waitAfterLoadMs).toBe(300);
    expect(emptyVp.timeoutMs).toBe(25_000);

    // Standards (guidelines + layoutSpec) pass through without flipping extendedChecks/checkPillOptical
    const parsed = parseMcpSafeWebScanInput({
      viewports: ['1280x800'],
      outDir: './out-mcp',
      captureCrops: true,
      advisories: 'craft',
      surface: 'app-workspace',
      gridStep: 8,
      lang: 'en',
    });
    const layoutSpec = {
      version: 2 as const,
      rules: [
        {
          id: 'main-pad',
          platform: 'web' as const,
          scope: 'main',
          reference: 'viewport' as const,
          pageMargin: { unit: 'px' as const, exact: 24, tolerance: 2 },
        },
      ],
    };
    const req = buildMcpWebScanUrlsRequest(
      ['http://127.0.0.1:4173/dashboard'],
      parsed,
      { guidelines: 'web-wcag', layoutSpec },
    );
    expect(req.urls).toEqual(['http://127.0.0.1:4173/dashboard']);
    expect(req.viewports?.map((v) => `${v.width}x${v.height}`)).toEqual(['1280x800']);
    expect(req.captureScreenshots).toBe('on-finding');
    expect(req.captureCrops).toBe(true);
    expect(req.extendedChecks).toBeUndefined();
    expect(req.checkPillOptical).toBe(true);
    expect(req.analyzerOptions).toEqual({
      gridStepPx: 8,
      lang: 'en',
      advisories: 'craft',
      surface: 'app-workspace',
      guidelines: 'web-wcag',
      layoutSpec,
    });

    // Without outDir, screenshots and crops are disabled
    const noOut = buildMcpWebScanUrlsRequest(
      ['http://127.0.0.1:4173/clean'],
      parseMcpSafeWebScanInput({}),
      {},
    );
    expect(noOut.captureScreenshots).toBe('never');
    expect(noOut.captureCrops).toBe(false);
    expect(noOut.analyzerOptions).toBeUndefined();
  });
});

describe('MCP mobile & macOS tools: offline execution, -32602 validation, and reportWriteErrors isError', () => {
  it('validates mobile tool parameters, maps native advisories restrictions to -32602, and runs offline Android/iOS snapshots', async () => {
    // Reject invalid platform, iosDriver, density, unknown keys, and web-only advisories via JSON-RPC
    const badCalls: readonly { readonly args: Record<string, unknown>; readonly pattern: RegExp }[] = [
      { args: { platform: 'web' }, pattern: /platform must be "ios" or "android"/i },
      { args: { platform: 'ios', iosDriver: 'xcuitest' }, pattern: /iosDriver must be "auto", "wda", or "idb"/i },
      { args: { platform: 'android', advisories: 'ai-slop' }, pattern: /must be "off" or "craft"/i },
      { args: { platform: 'ios', advisories: 'all' }, pattern: /must be "off" or "craft"/i },
      { args: { platform: 'android', density: 0 }, pattern: /density must be in/i },
      { args: { platform: 'ios', unknownField: 1 }, pattern: /Unsupported or disallowed parameter/i },
    ];
    for (const tc of badCalls) {
      const resp = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 'mob-err',
        method: 'tools/call',
        params: { name: 'layout_probe_mobile_scan', arguments: tc.args },
      });
      expect(resp).not.toBeNull();
      const err = (resp as { readonly error: { readonly code: number; readonly message: string } }).error;
      expect(err.code).toBe(-32602);
      expect(err.message).toMatch(tc.pattern);
    }

    // Valid offline Android scan with craft advisories & pagination
    const okRes = await executeMcpMobileScanTool(
      'mob-ok',
      {
        platform: 'android',
        treePath: ANDROID_TREE,
        density: 2,
        advisories: 'craft',
        lang: 'en',
      },
      { guidelines: 'auto' },
      { maxFindings: 2, findingOffset: 0 },
    );
    const resultObj = okRes.result as {
      readonly isError: boolean;
      readonly content: readonly { readonly text: string }[];
    };
    expect(resultObj.isError).toBe(false);
    const parsed = JSON.parse(resultObj.content[0].text) as {
      readonly views: readonly { readonly platform: string; readonly unit: string }[];
      readonly coverageSummary: { readonly completeCoverageClaimed: boolean };
    };
    expect(parsed.views.length).toBeGreaterThanOrEqual(1);
    expect(parsed.views.every((v) => v.platform === 'android' && v.unit === 'dp')).toBe(true);
    expect(parsed.coverageSummary.completeCoverageClaimed).toBe(false);

    // Offline iOS scan with symlinked outDir/report.json triggers reportWriteErrors -> isError: true
    const dir = makeTempDir('caliper-mcp-mob-');
    const decoy = join(dir, 'decoy.json');
    writeFileSync(decoy, '{}', 'utf8');
    symlinkSync(decoy, join(dir, 'report.json'));

    const writeErrRes = await executeMcpMobileScanTool(
      'mob-werr',
      {
        platform: 'ios',
        treePath: IOS_TREE,
        outDir: dir,
        lang: 'en',
      },
      {},
      {},
    );
    const writeErrResult = writeErrRes.result as {
      readonly isError: boolean;
      readonly content: readonly { readonly text: string }[];
    };
    expect(writeErrResult.isError).toBe(true);
    const writeErrBody = JSON.parse(writeErrResult.content[0].text) as {
      readonly reportWriteErrors: readonly string[];
      readonly error: { readonly code: string };
    };
    expect(writeErrBody.reportWriteErrors.length).toBeGreaterThan(0);
    expect(writeErrBody.error.code).toBe('report_write_failed');
  });

  it('validates macOS tool parameters, enforces offline/live exclusivity, and sets isError=true on reportWriteErrors', async () => {
    const badMacCalls: readonly { readonly args: Record<string, unknown>; readonly pattern: RegExp }[] = [
      { args: {}, pattern: /Provide either captureJsonPath/i },
      { args: { screenshotPath: '/tmp/s.png' }, pattern: /screenshotPath requires captureJsonPath/i },
      { args: { captureJsonPath: MACOS_CAPTURE, pid: 123 }, pattern: /Cannot combine offline captureJsonPath/i },
      { args: { captureJsonPath: MACOS_CAPTURE, geometryRectMode: 'raw' }, pattern: /geometryRectMode must be/i },
      { args: { captureJsonPath: MACOS_CAPTURE, advisories: 'ai-slop' }, pattern: /must be "off" or "craft"/i },
      { args: { captureJsonPath: MACOS_CAPTURE, advisories: 'all' }, pattern: /must be "off" or "craft"/i },
      { args: { pid: 0 }, pattern: /pid must be in/i },
      { args: { windowId: 0 }, pattern: /windowId must be in/i },
      { args: { pid: 100, maxDepth: 65 }, pattern: /maxDepth must be in/i },
      { args: { pid: 100, maxNodes: 10_001 }, pattern: /maxNodes must be in/i },
      { args: { pid: 100, timeoutMs: 99 }, pattern: /timeoutMs must be in/i },
    ];
    for (const tc of badMacCalls) {
      const resp = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 'mac-err',
        method: 'tools/call',
        params: { name: 'layout_probe_macos_scan', arguments: tc.args },
      });
      expect(resp).not.toBeNull();
      const err = (resp as { readonly error: { readonly code: number; readonly message: string } }).error;
      expect(err.code).toBe(-32602);
      expect(err.message).toMatch(tc.pattern);
    }

    // Valid offline macOS capture scan
    const okRes = await executeMcpMacOSScanTool(
      'mac-ok',
      {
        captureJsonPath: MACOS_CAPTURE,
        geometryRectMode: 'clipped',
        advisories: 'craft',
        lang: 'en',
      },
      { guidelines: 'macos-hig' },
      { maxFindings: 10, findingOffset: 0 },
    );
    const okResult = okRes.result as {
      readonly isError: boolean;
      readonly content: readonly { readonly text: string }[];
    };
    expect(okResult.isError).toBe(false);
    const body = JSON.parse(okResult.content[0].text) as {
      readonly ok: boolean;
      readonly platform: string;
      readonly unit: string;
    };
    expect(body.ok).toBe(true);
    expect(body.platform).toBe('macos');
    expect(body.unit).toBe('pt');

    // Offline macOS scan with symlinked outDir/report.json triggers reportWriteErrors -> isError === true & ok === false
    const dir = makeTempDir('caliper-mcp-mac-');
    const decoy = join(dir, 'decoy.json');
    writeFileSync(decoy, '{}', 'utf8');
    symlinkSync(decoy, join(dir, 'report.json'));
    const werrRes = await executeMcpMacOSScanTool(
      'mac-werr',
      { captureJsonPath: MACOS_CAPTURE, outDir: dir, lang: 'en' },
      {},
      {},
    );
    const werrResult = werrRes.result as {
      readonly isError: boolean;
      readonly content: readonly { readonly text: string }[];
    };
    expect(werrResult.isError).toBe(true);
    const werrBody = JSON.parse(werrResult.content[0].text) as {
      readonly ok: boolean;
      readonly error: { readonly code: string };
    };
    expect(werrBody.ok).toBe(false);
    expect(werrBody.error.code).toBe('report_write_failed');

    // Offline capture JSON carrying a MacOSCaptureAdapterError (ax-permission-denied) maps to structured isError=true
    const deniedCapture = join(REPO_ROOT, 'test/fixtures/macos-capture/ax-permission-denied-error.json');
    const deniedRes = await executeMcpMacOSScanTool(
      'mac-denied',
      { captureJsonPath: deniedCapture, lang: 'en' },
      {},
      {},
    );
    const deniedResult = deniedRes.result as {
      readonly isError: boolean;
      readonly content: readonly { readonly text: string }[];
    };
    expect(deniedResult.isError).toBe(true);
    expect(JSON.parse(deniedResult.content[0].text)).toMatchObject({ ok: false });
  });
});

describe('MCP protocol.ts and handlers.ts JSON-RPC dispatch and own-property guards', () => {
  it('enforces all JSON-RPC envelope checks, initialize/ping/tools/list, unknown methods, and pagination bounds', async () => {
    // Non-record request -> -32600
    const badReq = await handleMcpJsonRpc('not-an-object');
    expect(badReq).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request' },
    });

    // Notification (id === undefined) -> null
    expect(await handleMcpJsonRpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();

    // Bad jsonrpc version or non-primitive id -> -32600
    const badVer = await handleMcpJsonRpc({ jsonrpc: '1.0', id: 1, method: 'ping' });
    expect((badVer as { readonly error: { readonly code: number } }).error.code).toBe(-32600);
    const badId = await handleMcpJsonRpc({ jsonrpc: '2.0', id: { nested: 1 }, method: 'ping' });
    expect((badId as { readonly error: { readonly code: number } }).error.code).toBe(-32600);

    // initialize, ping, tools/list (assert against independent literal protocol version '2024-11-05')
    expect(MCP_PROTOCOL_VERSION).toBe('2024-11-05');
    const init = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'i1', method: 'initialize' });
    const initRes = (init as { readonly result: { readonly protocolVersion: string; readonly serverInfo: { readonly name: string } } }).result;
    expect(initRes.protocolVersion).toBe('2024-11-05');
    expect(initRes.serverInfo.name).toBe('ui-caliper');

    const ping = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'p1', method: 'ping' });
    expect(ping).toEqual({ jsonrpc: '2.0', id: 'p1', result: {} });

    const list = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'l1', method: 'tools/list' });
    const listedTools = (list as { readonly result: { readonly tools: readonly { readonly name: string }[] } }).result.tools;
    expect(listedTools.map((t) => t.name)).toEqual([
      'layout_probe_scan',
      'layout_probe_mobile_scan',
      'layout_probe_macos_scan',
      'layout_probe_doctor',
      'layout_probe_diff',
    ]);

    // Unknown method & unknown tool -> -32601; missing params.name -> -32602; bad pagination -> -32602
    const unkMethod = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 9, method: 'prompts/list' });
    expect((unkMethod as { readonly error: { readonly code: number } }).error.code).toBe(-32601);

    const unkTool = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'layout_probe_unknown', arguments: {} },
    });
    expect((unkTool as { readonly error: { readonly code: number } }).error.code).toBe(-32601);

    const badName = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: '', arguments: {} },
    });
    expect((badName as { readonly error: { readonly code: number } }).error.code).toBe(-32602);

    const badPag = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'layout_probe_scan', arguments: { urls: ['http://127.0.0.1:3000'], maxFindings: 10_001 } },
    });
    expect((badPag as { readonly error: { readonly code: number } }).error.code).toBe(-32602);

    const badOffset = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: { name: 'layout_probe_scan', arguments: { urls: ['http://127.0.0.1:3000'], findingOffset: -1 } },
    });
    expect((badOffset as { readonly error: { readonly code: number } }).error.code).toBe(-32602);
  });

  it('exercises every own-descriptor, undefined, accessor, and prototype-chain guard in protocol.ts', () => {
    expect(() => requireRecord([], 'params')).toThrow(McpInvalidParamsError);
    expect(requireRecord({ a: 1 }, 'params')).toEqual({ a: 1 });

    // Missing keys and explicit own undefined return undefined cleanly
    expect(optionalMcpString({}, 'serial')).toBeUndefined();
    expect(optionalMcpString({ serial: undefined }, 'serial')).toBeUndefined();
    expect(optionalMcpString({ serial: 'dev-1' }, 'serial')).toBe('dev-1');
    expect(() => optionalMcpString({ serial: '   ' }, 'serial')).toThrow(McpInvalidParamsError);

    expect(optionalMcpBoolean({}, 'flag')).toBeUndefined();
    expect(optionalMcpBoolean({ flag: undefined }, 'flag')).toBeUndefined();
    expect(optionalMcpBoolean({ flag: true }, 'flag')).toBe(true);
    expect(() => optionalMcpBoolean({ flag: 'true' }, 'flag')).toThrow(McpInvalidParamsError);

    // Accessor properties are rejected on string, boolean, and advisories helpers
    const accObj: Record<string, unknown> = {};
    Object.defineProperty(accObj, 'serial', { get: () => 'x', enumerable: true });
    Object.defineProperty(accObj, 'flag', { get: () => true, enumerable: true });
    Object.defineProperty(accObj, 'advisories', { get: () => 'craft', enumerable: true });
    expect(() => optionalMcpString(accObj, 'serial')).toThrow(/Accessor property/i);
    expect(() => optionalMcpBoolean(accObj, 'flag')).toThrow(/Accessor property/i);
    expect(() => optionalMcpNativeAdvisories(accObj, 'mobile')).toThrow(/Accessor property/i);

    // Prototype-inherited advisories property is detected and rejected
    const proto = { advisories: 'craft' };
    const derived = Object.create(proto) as Record<string, unknown>;
    expect(hasInheritedMcpProperty(derived, 'advisories')).toBe(true);
    expect(hasInheritedMcpProperty({}, 'advisories')).toBe(false);
    expect(() => optionalMcpNativeAdvisories(derived, 'mobile')).toThrow(/Inherited parameter "advisories"/i);

    expect(optionalMcpNativeAdvisories({}, 'mobile')).toBeUndefined();
    expect(optionalMcpNativeAdvisories({ advisories: undefined }, 'mobile')).toBeUndefined();
    expect(optionalMcpNativeAdvisories({ advisories: 'off' }, 'mobile')).toBe('off');
    expect(optionalMcpNativeAdvisories({ advisories: 'craft' }, 'mobile')).toBe('craft');
    expect(() => optionalMcpNativeAdvisories({ advisories: 'all' }, 'mobile')).toThrow(McpInvalidParamsError);

    // withInvalidParams preserves McpInvalidParamsError and wraps plain Error/non-Error
    const orig = new McpInvalidParamsError('direct');
    expect(() => withInvalidParams(() => { throw orig; })).toThrow(orig);
    expect(() => withInvalidParams(() => { throw 'raw-string'; })).toThrow(McpInvalidParamsError);
  });
});
