import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { decodeStandards } from '../../../src/adapters/web/extractor/wire/standards/decode.js';
import { compileTestBrowserEntry } from '../../support/browser-test-compiler.js';

describe('Standards Browser Collector VM Closure & Strict Wire Decoder', () => {
  it('compiles collectStandards into a self-contained strict function runnable in null-prototype VM', () => {
    const compiled = compileTestBrowserEntry(
      'src/adapters/web/extractor/page/standards/workspace.ts',
      'collectStandards',
    );

    expect(Object.hasOwn(compiled.fn, 'toString')).toBe(false);
    expect(String(compiled.fn)).toBe(Function.prototype.toString.call(compiled.fn));
    expect(compiled.source).not.toMatch(/\b(__name|__vite_ssr|__commonJS|__toESM|require)\b/);

    // Verify closure in a null-prototype VM (no globals, no code generation)
    const vmFn = runInNewContext(`(${compiled.source})`, Object.create(null), {
      timeout: 1500,
      contextCodeGeneration: { strings: false, wasm: false },
    });
    expect(typeof vmFn).toBe('function');

    // Execute against a minimal stubbed DOM in an isolated VM context
    const minimalEnv = {
      window: { innerWidth: 1280, innerHeight: 800, getComputedStyle: () => ({}) },
      document: { documentElement: {}, body: {} },
    };
    const rawJson = runInNewContext(`JSON.stringify((${compiled.source})({}))`, minimalEnv, {
      timeout: 1500,
      contextCodeGeneration: { strings: false, wasm: false },
    });

    const decoded = decodeStandards(JSON.parse(rawJson));
    expect(decoded.version).toBe(1);
    expect(decoded.styles?.nodesVisited).toBe(0);
    expect(decoded.workspace?.nodesVisited).toBe(0);
  });

  it('rejects malformed, prototype-polluted, custom-class, unknown-field, and out-of-range wire payloads', () => {
    expect(() => decodeStandards(null)).toThrow(TypeError);
    class CustomPayload {
      version = 1;
    }
    expect(() => decodeStandards(new CustomPayload())).toThrow(/Object or null prototype/);
    expect(() => decodeStandards({ version: 2 })).toThrow(RangeError);
    expect(() => decodeStandards({ version: 1, extra: true })).toThrow(/Unknown standards wire field/);

    const polluted = JSON.parse('{"version":1,"__proto__":{"x":1}}');
    expect(() => decodeStandards(polluted)).toThrow(/Forbidden prototype key/);

    expect(() =>
      decodeStandards({
        version: 1,
        workspace: {
          hasDockedPrimarySidebar: false,
          measuredTableRowCount: -1,
          formControlRatio: 0,
          heroEvidenceScore: 0,
          totalInteractiveCount: 0,
          peerFilterGroups: [],
          kpiGrids: [],
          desktopPrimaryNavEllipsis: [],
          actionBars: [],
          formLabelGroups: [],
          truncated: false,
          nodesVisited: 0,
        },
      }),
    ).toThrow(RangeError);
  });
});
