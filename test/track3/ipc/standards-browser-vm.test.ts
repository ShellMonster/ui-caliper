import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { decodeStandards } from '../../../src/adapters/web/extractor/wire/standards/decode.js';
import { compileTestBrowserEntry } from '../../support/browser-test-compiler.js';

describe('Standards Browser Collector VM Closure & Strict Wire Decoder (Blocker #3)', () => {
  it('executes collectStandards directly inside a null-prototype VM WITHOUT global window and passes decodeStandards', () => {
    const compiled = compileTestBrowserEntry(
      'src/adapters/web/extractor/page/standards/workspace.ts',
      'collectStandards',
    );

    expect(Object.hasOwn(compiled.fn, 'toString')).toBe(false);
    expect(String(compiled.fn)).toBe(Function.prototype.toString.call(compiled.fn));
    expect(compiled.source).not.toMatch(/\b(__name|__vite_ssr|__commonJS|__toESM|require)\b/);

    // Null-prototype VM with NO global `window` — MUST invoke without ReferenceError!
    const nullProtoCtx = Object.create(null);
    const vmFn = runInNewContext(`(${compiled.source})`, nullProtoCtx, {
      timeout: 1500,
      contextCodeGeneration: { strings: false, wasm: false },
    }) as (arg: object) => unknown;
    expect(typeof vmFn).toBe('function');

    const rawNoWindowJson = runInNewContext(`JSON.stringify((${compiled.source})({}))`, Object.create(null), {
      timeout: 1500,
      contextCodeGeneration: { strings: false, wasm: false },
    }) as string;
    const decodedNoWindow = decodeStandards(JSON.parse(rawNoWindowJson));
    expect(decodedNoWindow.version).toBe(1);
    expect(decodedNoWindow.styles?.nodesVisited).toBe(0);
    expect(decodedNoWindow.workspace?.nodesVisited).toBe(0);

    // Null-prototype VM with minimal stubbed document (still NO global `window`!)
    const minimalDocCtx = Object.assign(Object.create(null), {
      document: { documentElement: { tagName: 'HTML', children: [] }, body: { tagName: 'BODY', children: [] } },
    });
    const rawMinDocJson = runInNewContext(`JSON.stringify((${compiled.source})({}))`, minimalDocCtx, {
      timeout: 1500,
      contextCodeGeneration: { strings: false, wasm: false },
    }) as string;
    const decodedMinDoc = decodeStandards(JSON.parse(rawMinDocJson));
    expect(decodedMinDoc.version).toBe(1);
    expect(decodedMinDoc.styles?.nodesVisited).toBe(1);
    expect(decodedMinDoc.workspace?.nodesVisited).toBe(1);
  });

  it('rejects getters without invoking them, Symbol keys, sparse arrays, arbitrary logicalSlot, and prototype keys', () => {
    // 1. Getter MUST NOT be invoked!
    let getterCount = 0;
    const withGetter = {
      get version() {
        getterCount++;
        return 1;
      },
    };
    expect(() => decodeStandards(withGetter)).toThrow(/Accessor property/);
    expect(getterCount).toBe(0);

    // Round 2 Blocker #3a: toString getter on invalid nested value MUST NOT be invoked!
    let toStringCount = 0;
    const evilVersion = {
      get toString() {
        toStringCount++;
        return () => '1';
      },
    };
    expect(() => decodeStandards({ version: evilVersion })).toThrow(/Unsupported standards wire version/);
    expect(toStringCount).toBe(0);

    // Round 2 Blocker #3b: contradictory containerKind + archetype and physicalSlot + logicalSlot MUST be rejected!
    const makeWorkspacePayload = (barOverrides: Record<string, unknown>) => ({
      version: 1,
      workspace: {
        hasDockedPrimarySidebar: false,
        measuredTableRowCount: 0,
        formControlRatio: 0,
        heroEvidenceScore: 0,
        totalInteractiveCount: 0,
        peerFilterGroups: [],
        kpiGrids: [],
        desktopPrimaryNavEllipsis: [],
        actionBars: [
          {
            containerId: '#d',
            containerKind: 'drawer',
            archetype: 'drawer-form',
            direction: 'ltr',
            physicalSlot: 'footer-right',
            logicalSlot: 'footer-end',
            primaryPhysicalSide: 'right',
            primaryLogicalSide: 'end',
            buttonCount: 2,
            atomIds: ['#a', '#b'],
            ...barOverrides,
          },
        ],
        formLabelGroups: [],
        truncated: false,
        nodesVisited: 1,
      },
    });
    expect(() => decodeStandards(makeWorkspacePayload({ containerKind: 'drawer', archetype: 'modal-confirm' }))).toThrow(
      /contradicts containerKind/,
    );
    expect(() =>
      decodeStandards(makeWorkspacePayload({ direction: 'ltr', physicalSlot: 'footer-right', logicalSlot: 'header-start' })),
    ).toThrow(/contradicts physicalSlot/);
    expect(() =>
      decodeStandards(makeWorkspacePayload({ direction: 'ltr', primaryPhysicalSide: 'right', primaryLogicalSide: 'start' })),
    ).toThrow(/contradicts primaryPhysicalSide/);

    // 2. Own Symbol key MUST be rejected
    const withSymbol = { version: 1, [Symbol('x')]: 1 };
    expect(() => decodeStandards(withSymbol)).toThrow(/symbol keys/i);

    // 3. Sparse array hole MUST be rejected
    const sparseKpis = new Array(1);
    expect(() =>
      decodeStandards({
        version: 1,
        workspace: {
          hasDockedPrimarySidebar: false,
          measuredTableRowCount: 0,
          formControlRatio: 0,
          heroEvidenceScore: 0,
          totalInteractiveCount: 0,
          peerFilterGroups: [],
          kpiGrids: sparseKpis,
          desktopPrimaryNavEllipsis: [],
          actionBars: [],
          formLabelGroups: [],
          truncated: false,
          nodesVisited: 0,
        },
      }),
    ).toThrow(/sparse array hole/i);

    // 4. Arbitrary unvalidated logicalSlot MUST be rejected
    expect(() =>
      decodeStandards({
        version: 1,
        workspace: {
          hasDockedPrimarySidebar: false,
          measuredTableRowCount: 0,
          formControlRatio: 0,
          heroEvidenceScore: 0,
          totalInteractiveCount: 0,
          peerFilterGroups: [],
          kpiGrids: [],
          desktopPrimaryNavEllipsis: [],
          actionBars: [
            {
              containerId: '#d',
              containerKind: 'drawer',
              archetype: 'drawer-form',
              direction: 'ltr',
              physicalSlot: 'footer-right',
              logicalSlot: 'evil-unvalidated-slot',
              primaryPhysicalSide: 'right',
              primaryLogicalSide: 'end',
              buttonCount: 2,
              atomIds: ['#a', '#b'],
            },
          ],
          formLabelGroups: [],
          truncated: false,
          nodesVisited: 1,
        },
      }),
    ).toThrow(/logicalSlot/);

    // 5. Prototype pollution & custom class instances rejected
    class CustomPayload {
      version = 1;
    }
    expect(() => decodeStandards(new CustomPayload())).toThrow(/Object or null prototype/);
    expect(() => decodeStandards(JSON.parse('{"version":1,"__proto__":{"x":1}}'))).toThrow(
      /Forbidden prototype key/,
    );
  });
});
