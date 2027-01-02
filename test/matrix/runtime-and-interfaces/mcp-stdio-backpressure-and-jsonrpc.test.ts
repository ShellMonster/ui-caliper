import { EventEmitter } from 'node:events';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { UI_CALIPER_VERSION } from '../../../src/core/version.js';
import { handleDiff } from '../../../src/interfaces/mcp/diff/handle.js';
import {
  assertOutputDoesNotOverwriteBaseline,
  readBeforeReportFile,
} from '../../../src/interfaces/mcp/diff/read.js';
import { parseMcpDiffParams } from '../../../src/interfaces/mcp/diff/schema.js';
import { handleMcpJsonRpc } from '../../../src/interfaces/mcp/handlers.js';
import {
  McpInvalidParamsError,
  optionalMcpBoolean,
  optionalMcpNativeAdvisories,
  optionalMcpString,
} from '../../../src/interfaces/mcp/protocol.js';
import { assertAllowedMcpKeys } from '../../../src/interfaces/mcp/schemas.js';
import { startStdioMcpServer } from '../../../src/interfaces/mcp/stdio.js';
import { box, makeAtom } from '../../properties/harness.js';

function withSandbox<T>(prefix: string, fn: (sandbox: string) => T | Promise<T>): Promise<T> {
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  return Promise.resolve()
    .then(() => fn(sandbox))
    .finally(() => {
      rmSync(sandbox, { recursive: true, force: true });
    });
}

function makeReportViews(opts: { readonly withFinding?: boolean; readonly labelShift?: number } = {}) {
  const shift = opts.labelShift ?? 0;
  const g = { directParentId: 'g', controlGroupId: 'g' };
  const atoms = [
    makeAtom('a1', 40, 40, 120, 36, { ...g, selector: '#a1' }),
    makeAtom('a2', 40, 92, 120, 36, { ...g, selector: '#a2' }),
    makeAtom('a3', opts.withFinding ? 46 + shift : 40, 144, 120, 36, { ...g, selector: '#a3' }),
    makeAtom('a4', 40, 196, 120, 36, { ...g, selector: '#a4' }),
    makeAtom('a5', 40, 248, 120, 36, { ...g, selector: '#a5' }),
    makeAtom('a6', 40, 300, 120, 36, { ...g, selector: '#a6' }),
  ];
  const analysis = analyzeAtomsAndOptical({
    atoms,
    viewport: { width: 1280, height: 800 },
    platform: 'web',
    unit: 'px',
  });
  return [
    {
      url: 'https://example.test/',
      title: 'Test Page',
      platform: 'web' as const,
      unit: 'px' as const,
      scaleFactor: 1,
      viewport: { id: '1280x800', label: '1280x800', width: 1280, height: 800 },
      analysis,
      provenance: {
        reportSchemaVersion: 2 as const,
        configurationKey: 'cfg-mcp',
        detectorVersion: UI_CALIPER_VERSION,
        planKey: 'plan-mcp',
        urlFingerprint: 'sha256:mcp',
        sessionFingerprint: 'sha256:none',
        planned: 1,
        ordinal: 0,
        complete: true,
        key: {
          ordinal: 0,
          requested: 'https://example.test/',
          effective: 'https://example.test/',
          platform: 'web' as const,
          profile: '1280x800',
          width: 1280,
          height: 800,
          scheme: 'light' as const,
          motion: 'no-preference' as const,
          step: 0,
          fold: 0,
          scrollX: 0,
          scrollY: 0,
          layerPath: ['base'],
        },
      },
      scannedAt: '2027-01-01T00:00:00.000Z',
    },
  ];
}

describe('MCP stdio framing, 1 MiB byte-limit recovery, backpressure drain, and JSON-RPC codes', () => {
  it('handles fragmented chunks, multi-line batches, trailing EOF line, blank lines, notifications, and 1 MiB boundary recovery', async () => {
    const input = new PassThrough();
    const lines: string[] = [];
    let buffer = '';
    const output = new Writable({
      write(chunk, _enc, cb) {
        buffer += chunk.toString('utf8');
        let idx = buffer.indexOf('\n');
        while (idx >= 0) {
          lines.push(buffer.slice(0, idx));
          buffer = buffer.slice(idx + 1);
          idx = buffer.indexOf('\n');
        }
        cb();
      },
    });

    const serverPromise = startStdioMcpServer(input, output);

    // 1. Half-packet fragmented JSON + blank lines + notification (no id -> 0 output).
    const initStr = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    input.write(initStr.slice(0, 18));
    input.write(`${initStr.slice(18)}\n\n   \n`);
    input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

    // 2. Single chunk containing two responses + bad JSON (-32700) + invalid request (-32600).
    const batch = [
      JSON.stringify({ jsonrpc: '2.0', id: 'p1', method: 'ping' }),
      '{bad-json',
      JSON.stringify({ jsonrpc: '1.0', id: 2, method: 'ping' }),
      JSON.stringify({ jsonrpc: '2.0', id: true, method: 'ping' }),
      JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'unknown/method' }),
      JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'no_such_tool', arguments: {} } }),
    ].join('\n');
    input.write(`${batch}\n`);

    // 3. Exact 1 MiB (1,048,576 bytes) valid request succeeds (independent literal, no tautological constant import).
    const prefix = '{"jsonrpc":"2.0","id":"exact-max","method":"ping","params":{"pad":"';
    const suffix = '"}}';
    const exactPadLen = 1_048_576 - Buffer.byteLength(prefix) - Buffer.byteLength(suffix);
    const exactPayload = `${prefix}${'a'.repeat(exactPadLen)}${suffix}`;
    expect(Buffer.byteLength(exactPayload)).toBe(1_048_576);
    input.write(`${exactPayload}\n`);

    // 4. 1,048,577 bytes rejected with -32600, followed by healthy trailing ping without newline.
    const overPayload = `${prefix}${'b'.repeat(exactPadLen + 1)}${suffix}`;
    expect(Buffer.byteLength(overPayload)).toBe(1_048_577);
    input.write(`${overPayload}\n`);
    input.end(JSON.stringify({ jsonrpc: '2.0', id: 'after-over', method: 'ping' }));

    await serverPromise;

    const parsed = lines.map((l) => JSON.parse(l));
    expect(parsed.length).toBe(10);
    expect(parsed[0].id).toBe(1);
    expect(parsed[0].result.protocolVersion).toBe('2024-11-05');
    expect(parsed[0].result.serverInfo.version).toBe(UI_CALIPER_VERSION);
    expect(parsed[1]).toEqual({ jsonrpc: '2.0', id: 'p1', result: {} });
    expect(parsed[2]).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    expect(parsed[3].error.code).toBe(-32600);
    expect(parsed[4].error.code).toBe(-32600);
    expect(parsed[5].error.code).toBe(-32601);
    expect(parsed[6].error.code).toBe(-32601);
    expect(parsed[7]).toEqual({ jsonrpc: '2.0', id: 'exact-max', result: {} });
    expect(parsed[8]).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Request exceeds the 1048576-byte limit' },
    });
    expect(parsed[9]).toEqual({ jsonrpc: '2.0', id: 'after-over', result: {} });
  });

  it('decouples drain vs write-callback barriers under backpressure and destroys input on output error/close', async () => {
    const flushTurn = () => new Promise<void>((r) => setImmediate(r));

    class ControlledOutput extends EventEmitter {
      destroyed = false;
      writableEnded = false;
      readonly events: string[] = [];
      pendingCb: (() => void) | undefined;
      constructor(private readonly mode: 'cb-before-drain' | 'accepted-pending-cb') {
        super();
      }
      write(chunk: string, cb?: (err?: Error | null) => void): boolean {
        const msg = JSON.parse(chunk);
        this.events.push(`write:${msg.id}`);
        if (msg.id === 'first') {
          if (this.mode === 'cb-before-drain') {
            this.events.push('cb:first');
            cb?.(null);
            return false; // Callback finished, but high-water mark full -> MUST wait for 'drain'.
          }
          this.pendingCb = () => {
            this.events.push('cb:first');
            cb?.(null);
          };
          return true; // Accepted immediately ('drain' satisfied), but write callback still pending.
        }
        cb?.(null);
        return true;
      }
    }

    // Scenario A (kills M07a): cb(null) completes first, write() returns false -> second MUST wait until emit('drain').
    const inputA = new PassThrough();
    const outA = new ControlledOutput('cb-before-drain');
    const serverA = startStdioMcpServer(inputA, outA as unknown as Writable);
    inputA.write(`${JSON.stringify({ jsonrpc: '2.0', id: 'first', method: 'ping' })}\n`);
    inputA.write(`${JSON.stringify({ jsonrpc: '2.0', id: 'second', method: 'ping' })}\n`);
    inputA.end();
    await flushTurn();
    await flushTurn();
    expect(outA.events).toEqual(['write:first', 'cb:first']);
    outA.emit('drain');
    await serverA;
    expect(outA.events).toEqual(['write:first', 'cb:first', 'write:second']);

    // Scenario B (kills M07b): write() returns true (drain satisfied), cb held pending -> second MUST wait until cb().
    const inputB = new PassThrough();
    const outB = new ControlledOutput('accepted-pending-cb');
    let serverBSettled = false;
    const serverB = startStdioMcpServer(inputB, outB as unknown as Writable).then(() => {
      serverBSettled = true;
    });
    inputB.write(`${JSON.stringify({ jsonrpc: '2.0', id: 'first', method: 'ping' })}\n`);
    inputB.write(`${JSON.stringify({ jsonrpc: '2.0', id: 'second', method: 'ping' })}\n`);
    inputB.end();
    await flushTurn();
    await flushTurn();
    expect(outB.pendingCb).toBeDefined();
    expect(serverBSettled).toBe(false);
    expect(outB.events).toEqual(['write:first']);
    outB.pendingCb!();
    await serverB;
    expect(serverBSettled).toBe(true);
    expect(outB.events).toEqual(['write:first', 'cb:first', 'write:second']);

    // Output stream error mid-flight must reject server promise and destroy input cleanly.
    const input2 = new PassThrough();
    const failingOutput = new Writable({
      write(_chunk, _enc, cb) {
        cb(new Error('broken pipe'));
      },
    });
    const p2 = startStdioMcpServer(input2, failingOutput);
    input2.write(`${JSON.stringify({ jsonrpc: '2.0', id: 'boom', method: 'ping' })}\n`);
    await expect(p2).rejects.toThrow(/broken pipe/);
    expect(input2.destroyed).toBe(true);
  });

  it('rejects getters, inherited properties, unknown keys, and maps protocol errors to -32602', async () => {
    const getterObj: Record<string, unknown> = {};
    Object.defineProperty(getterObj, 'outDir', { enumerable: true, get: () => '/tmp/evil' });
    expect(() => optionalMcpString(getterObj, 'outDir')).toThrow(McpInvalidParamsError);
    expect(() => optionalMcpString(getterObj, 'outDir')).toThrow(/Accessor property "outDir" is not allowed/);

    const getterBool: Record<string, unknown> = {};
    Object.defineProperty(getterBool, 'captureCrops', { enumerable: true, get: () => true });
    expect(() => optionalMcpBoolean(getterBool, 'captureCrops')).toThrow(/Accessor property "captureCrops" is not allowed/);

    const inheritedAdv = Object.create({ advisories: 'all' }) as Record<string, unknown>;
    expect(() => optionalMcpNativeAdvisories(inheritedAdv, 'mobile')).toThrow(McpInvalidParamsError);
    expect(() => optionalMcpNativeAdvisories(inheritedAdv, 'mobile')).toThrow(
      /Inherited parameter "advisories" is not allowed/,
    );

    const getterAdv: Record<string, unknown> = {};
    Object.defineProperty(getterAdv, 'advisories', { enumerable: true, get: () => 'craft' });
    expect(() => optionalMcpNativeAdvisories(getterAdv, 'macos')).toThrow(
      /Accessor property "advisories" is not allowed/,
    );

    expect(() => optionalMcpNativeAdvisories({ advisories: 'ai-slop' }, 'macos')).toThrow(
      /advisories for macos scans must be "off" or "craft"/,
    );
    expect(optionalMcpNativeAdvisories({ advisories: 'craft' }, 'macos')).toBe('craft');

    expect(() => assertAllowedMcpKeys('layout_probe_scan', { urls: ['http://127.0.0.1'], cdpUrl: 'http://127.0.0.1:9222' })).toThrow(
      /Unsupported or disallowed parameter "cdpUrl"/,
    );

    const listResp = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'list', method: 'tools/list' });
    expect(listResp).not.toBeNull();
    const tools = (listResp!.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.map((t) => t.name)).toContain('layout_probe_diff');

    const nonObj = await handleMcpJsonRpc('not-an-object');
    expect(nonObj).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });

    const badParams = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 'bad-p',
      method: 'tools/call',
      params: { name: 'layout_probe_scan', arguments: { urls: ['http://127.0.0.1'], maxFindings: 0 } },
    });
    expect((badParams!.error as { code: number }).code).toBe(-32602);
  });
});

describe('MCP diff: readBeforeReportFile deep validation, regression vs cross-state schema, and pagination', () => {
  it('validates all ScanView boundaries, finding axes, ProbeVerdict, AtomDecision, coverage, and provenance in readBeforeReportFile', async () => {
    await withSandbox('caliper-diff-read-', async (sandbox) => {
      const writeCase = (name: string, payload: unknown): string => {
        const p = join(sandbox, `${name}.json`);
        writeFileSync(p, JSON.stringify(payload));
        return p;
      };

      // 1. Valid baseline with finding + optical axis finding + valid probeVerdicts + zero-boundary metrics succeeds.
      const baseViews = makeReportViews({ withFinding: true });
      const finding0 = baseViews[0].analysis.findings[0];
      expect(finding0).toBeDefined();
      const opticalFinding = {
        ...finding0,
        id: 'F-OPT-1',
        rule: 'content-clipped-or-overflow',
        axis: 'optical',
      };
      const richViews = structuredClone(baseViews) as unknown as Record<string, unknown>[];
      const richAnalysis = richViews[0].analysis as Record<string, unknown>;
      (richAnalysis.findings as unknown[]).push(opticalFinding);
      (richAnalysis.metrics as Record<string, unknown>).findingCount = (richAnalysis.findings as unknown[]).length;
      richViews[0].probeVerdicts = [
        {
          subject: { id: 'a1', scope: 'main', selector: '[data-testid="a1"]', rect: box(40, 40, 120, 36) },
          rule: 'low-contrast-text',
          state: 'passed',
        },
      ];
      const baseFindingCount = baseViews[0].analysis.findings.length;
      const validPath = writeCase('valid-rich', richViews);
      const pinned = readBeforeReportFile(validPath, { allowedRootDir: sandbox });
      expect(pinned.views.length).toBe(1);
      expect(pinned.views[0].analysis.findings.length).toBe(baseFindingCount + 1);

      // assertOutputDoesNotOverwriteBaseline(undefined, ...) is a no-op (kills `!outDir` -> `false`).
      expect(() =>
        assertOutputDoesNotOverwriteBaseline(undefined, pinned, { allowedRootDir: sandbox }),
      ).not.toThrow();

      // Exact boundary metrics: totalAtoms=0, findingCount=0, gridScore=0 & 100, atomsExtracted=0, analysisTimeMs=0, planned=1, ordinal=0.
      const zeroBoundary = structuredClone(makeReportViews({ withFinding: false })) as unknown as Record<string, unknown>[];
      const zbAnalysis = zeroBoundary[0].analysis as Record<string, unknown>;
      zbAnalysis.findings = [];
      zbAnalysis.decisions = [];
      zbAnalysis.metrics = { ...(zbAnalysis.metrics as Record<string, unknown>), totalAtoms: 0, findingCount: 0, gridScore: 0 };
      zbAnalysis.perf = { ...(zbAnalysis.perf as Record<string, unknown>), atomsExtracted: 0, analysisTimeMs: 0 };
      expect(
        readBeforeReportFile(writeCase('zero-bounds', zeroBoundary), { allowedRootDir: sandbox }).views[0].analysis.metrics.gridScore,
      ).toBe(0);
      (zbAnalysis.metrics as Record<string, unknown>).gridScore = 100;
      expect(
        readBeforeReportFile(writeCase('hundred-bounds', zeroBoundary), { allowedRootDir: sandbox }).views[0].analysis.metrics.gridScore,
      ).toBe(100);

      // Exhaustive invalid mutations rejected with McpInvalidParamsError:
      const mut = (fn: (v: Record<string, unknown>, a: Record<string, unknown>) => void) => {
        const clone = structuredClone(baseViews) as unknown as Record<string, unknown>[];
        fn(clone[0], clone[0].analysis as Record<string, unknown>);
        return clone;
      };
      const invalidCases: Array<[string, unknown, RegExp]> = [
        ['empty-array', [], /cannot be empty/],
        ['non-array', { hello: 1 }, /must contain a JSON array/],
        ['bad-axis', mut((_v, a) => { (a.findings as Record<string, unknown>[])[0].axis = 'bogus'; }), /not valid for rule/],
        ['bad-prov-schema-float', mut((v) => { (v.provenance as Record<string, unknown>).reportSchemaVersion = 2.5; }), /reportSchemaVersion must be an integer/],
        ['bad-prov-planned-zero', mut((v) => { (v.provenance as Record<string, unknown>).planned = 0; }), /planned must be a positive integer/],
        ['bad-prov-ordinal-neg', mut((v) => { (v.provenance as Record<string, unknown>).ordinal = -1; }), /ordinal must be a non-negative integer/],
        ['bad-prov-key-ordinal-neg', mut((v) => { ((v.provenance as Record<string, unknown>).key as Record<string, unknown>).ordinal = -1; }), /key\.ordinal must be a non-negative integer/],
        ['bad-viewport-w-zero', mut((v) => { (v.viewport as Record<string, unknown>).width = 0; }), /viewport must have positive finite width and height/],
        ['bad-viewport-h-zero', mut((v) => { (v.viewport as Record<string, unknown>).height = 0; }), /viewport must have positive finite width and height/],
        ['bad-analysis-viewport-w-zero', mut((_v, a) => { (a.viewport as Record<string, unknown>).width = 0; }), /positive viewport/],
        ['bad-analysis-viewport-h-zero', mut((_v, a) => { (a.viewport as Record<string, unknown>).height = 0; }), /positive viewport/],
        ['bad-grid-score-over-100', mut((_v, a) => { (a.metrics as Record<string, unknown>).gridScore = 101; }), /gridScore in \[0, 100\]/],
        ['bad-grid-score-neg', mut((_v, a) => { (a.metrics as Record<string, unknown>).gridScore = -1; }), /gridScore in \[0, 100\]/],
        ['bad-total-atoms-neg', mut((_v, a) => { (a.metrics as Record<string, unknown>).totalAtoms = -1; }), /valid integer totalAtoms/],
        ['bad-finding-count-mismatch', mut((_v, a) => { (a.metrics as Record<string, unknown>).findingCount = 99; }), /findingCount matching findings\.length/],
        ['bad-perf-atoms-neg', mut((_v, a) => { (a.perf as Record<string, unknown>).atomsExtracted = -1; }), /atomsExtracted/],
        ['bad-perf-time-neg', mut((_v, a) => { (a.perf as Record<string, unknown>).analysisTimeMs = -0.5; }), /analysisTimeMs/],
        [
          'bad-probe-verdict-state',
          mut((v) => {
            v.probeVerdicts = [
              { subject: { id: 'a1', scope: 'main', selector: '#a1', rect: box(40, 40, 120, 36) }, rule: 'low-contrast-text', state: 'bogus-state' },
            ];
          }),
          /state must be passed, failed, or unverified/,
        ],
        ['bad-decision-missing-label', mut((_v, a) => { (a.decisions as Record<string, unknown>[])[0].label = 123; }), /label must be a string/],
        ['bad-probed-ids', mut((_v, a) => { ((a.coverage as Record<string, unknown>).optical as Record<string, unknown>).probedOpticalAtomIds = [42]; }), /probedOpticalAtomIds must be a string array/],
        ['bad-contrast-passed-ids', mut((_v, a) => { ((a.coverage as Record<string, unknown>).optical as Record<string, unknown>).contrastPassedAtomIds = 'not-arr'; }), /contrastPassedAtomIds must be a string array/],
      ];

      for (const [name, payload, pattern] of invalidCases) {
        const p = writeCase(name, payload);
        expect(() => readBeforeReportFile(p, { allowedRootDir: sandbox })).toThrow(McpInvalidParamsError);
        expect(() => readBeforeReportFile(p, { allowedRootDir: sandbox })).toThrow(pattern);
      }
    });
  });

  it('rejects cross-state-only keys in regression mode, runs offline dual-report cross-state diff, and paginates regression changes', async () => {
    await withSandbox('caliper-diff-modes-', async (sandbox) => {
      const crossOnlyKeys = [
        ['afterReportJsonPath', '/tmp/a.json'],
        ['scenario', 'disclosure'],
        ['anchors', ['sel:[data-testid="a1"]']],
        ['landmarkKeys', ['sel:[data-testid="a2"]']],
        ['keyboardBefore', false],
        ['keyboardAfter', true],
      ] as const;

      for (const [k, v] of crossOnlyKeys) {
        expect(() =>
          parseMcpDiffParams({
            mode: 'regression',
            beforeReportJsonPath: '/tmp/b.json',
            scan: { urls: ['https://example.test/'] },
            [k]: v,
          }),
        ).toThrow(new RegExp(`Parameter "${k}" is only allowed when mode is "cross-state"`));
      }

      const beforePath = join(sandbox, 'before.json');
      const afterPath = join(sandbox, 'after.json');
      const beforeViews = makeReportViews({ withFinding: true });
      const afterViews = makeReportViews({ withFinding: false });
      writeFileSync(beforePath, JSON.stringify(beforeViews));
      writeFileSync(afterPath, JSON.stringify(afterViews));

      // Offline dual-report cross-state mode runs with zero browser launches.
      const crossResp = await handleDiff(
        'cs-1',
        {
          mode: 'cross-state',
          beforeReportJsonPath: beforePath,
          afterReportJsonPath: afterPath,
          scenario: 'disclosure',
          direction: 'ltr',
          anchors: [{ stableKey: 'sel:[data-testid="a3"]', roleKind: 'disclosure-toggle', anchorEdge: 'start' }],
          landmarkKeys: ['sel:[data-testid="a1"]', 'sel:[data-testid="a2"]'],
        },
        { readOptions: { allowedRootDir: sandbox } },
      );
      const crossPayload = JSON.parse(
        ((crossResp.result as { content: Array<{ text: string }> }).content[0]).text,
      );
      expect(crossPayload.mode).toBe('cross-state');
      expect(crossPayload.reportPaths.beforeReportJsonPath).toBe(beforePath);
      expect(crossPayload.reportPaths.afterReportJsonPath).toBe(afterPath);

      // Regression mode with mock runner + pagination (maxChanges: 1, changeOffset: 0).
      const regResp = await handleDiff(
        'reg-1',
        {
          mode: 'regression',
          beforeReportJsonPath: beforePath,
          scan: { urls: ['https://example.test/'] },
          maxChanges: 1,
          changeOffset: 0,
        },
        {
          readOptions: { allowedRootDir: sandbox },
          runWebScan: async () => ({ results: afterViews }),
        },
      );
      const regPayload = JSON.parse(
        ((regResp.result as { content: Array<{ text: string }> }).content[0]).text,
      );
      expect(regPayload.comparable).toBe(true);
      expect(regPayload.changes.length).toBeLessThanOrEqual(1);
      expect(regPayload.summary.resolved).toBeGreaterThanOrEqual(1);
    });
  });
});
