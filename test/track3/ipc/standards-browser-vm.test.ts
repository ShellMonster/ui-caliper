import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { decodeStandards } from '../../../src/adapters/web/extractor/wire/standards/decode.js';
import { extractVisualAtomsInBrowser } from '../../../src/adapters/web/programs/extractVisualAtomsInBrowser.js';

describe('Standards Browser Collector VM Closure & Strict Wire Decoder (Blocker #3)', () => {
  it('links extractVisualAtomsInBrowser cleanly into a null-prototype VM and decodes unified standards channels', () => {
    const source = Function.prototype.toString.call(extractVisualAtomsInBrowser);
    expect(Object.hasOwn(extractVisualAtomsInBrowser, 'toString')).toBe(false);
    expect(String(extractVisualAtomsInBrowser)).toBe(source);
    expect(source).not.toMatch(/\b(__name|__vite_ssr|__commonJS|__toESM|require)\b/);

    // Null-prototype VM with NO global `window` — compiles cleanly without ReferenceError
    const vmFn = runInNewContext(`(${source})`, Object.create(null), {
      timeout: 1500,
      contextCodeGeneration: { strings: false, wasm: false },
    }) as (arg: object) => unknown;
    expect(typeof vmFn).toBe('function');

    // Null-prototype VM with minimal stubbed globals + absent rootSelector -> valid empty standards channels
    const minimalEnv = Object.assign(Object.create(null), {
      performance: { now: () => 1 },
      window: { innerWidth: 1024, innerHeight: 768, getComputedStyle: () => ({}) },
      document: { documentElement: {}, body: {}, querySelector: () => null },
    });
    const rawJson = runInNewContext(
      `(${source})({ rootSelector: "#missing", includeWorkspace: true, includeStyles: true, returnJsonString: true })`,
      minimalEnv,
      { timeout: 1500, contextCodeGeneration: { strings: false, wasm: false } },
    ) as string;
    const decoded = decodeDomExtractResult(rawJson);
    expect(decoded.frameId).toBe('frame:0');
    expect(decoded.workspace?.nodesVisited).toBe(0);
    expect(decoded.budgets?.truncated).toBe(false);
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
