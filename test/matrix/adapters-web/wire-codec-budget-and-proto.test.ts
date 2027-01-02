import { describe, expect, it, vi } from 'vitest';
import {
  decodeDomExtractResult,
  MAX_WIRE_EXTRA_BYTES,
  MAX_WIRE_TOTAL_BYTES,
} from '../../../src/adapters/web/extractor/wire/decode.js';
import {
  measureJsonStringUtf8Bytes,
} from '../../../src/adapters/web/extractor/wire/limits.js';
import {
  array,
  assertClosedPlainObject,
  assertObjectByteBudget,
  assertWirePayloadByteBudget,
  boundedCount,
  boundedInt,
  finite,
} from '../../../src/adapters/web/extractor/wire/record.js';

function makeBox(left: number, top: number, width: number, height: number) {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

function makeMinimalValidWirePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    frameId: 'frame-main',
    viewport: { width: 1280, height: 800 },
    atoms: [
      {
        id: 'A-1',
        kind: 'control',
        subKind: 'button',
        tag: 'button',
        label: 'Save',
        selector: '#save-btn',
        ancestorAtomIds: [],
        rect: makeBox(24, 24, 96, 36),
        regionId: 'main',
      },
    ],
    stats: {
      domNodesVisited: 12,
      prunedSubtrees: 0,
      tableRowsSampled: 0,
      virtualItemsSampled: 0,
      extractTimeMs: 1.5,
      budgetReached: false,
      stopReason: 'complete',
      candidatesSampled: 1,
      supplementalNodesVisited: 0,
      signalNodesIndexed: 4,
      textNodesScanned: 2,
      clipScanned: 1,
      supplementalBudgetReached: false,
      probedOpticalAtomIds: [],
    },
    ...overrides,
  };
}

describe('Wire UTF-8 byte budget knife-edges (B-1 / B / B+1) & zero JSON.stringify', () => {
  it('matches Buffer.byteLength(JSON.stringify(s)) across ASCII, 3-byte CJK, 4-byte emoji, lone surrogates, and escapes', () => {
    const samples = [
      '',
      'plain-ascii-123',
      '中文排版检测基准', // 3-byte UTF-8 CJK
      '🚀🧪🎯', // 4-byte UTF-8 surrogate pairs
      '\uD800', // lone high surrogate -> \ud800 (6 bytes)
      '\uDC00', // lone low surrogate -> \udc00 (6 bytes)
      '\uD800a\uDC00', // lone high + ASCII + lone low
      '"\\\b\f\n\r\t', // 2-byte escapes
      '\u0000\u001f', // 6-byte control escapes
      'Mix: "中文"\n🚀\u001f\uD800\\end',
    ] as const;

    for (const s of samples) {
      const expected = Buffer.byteLength(JSON.stringify(s), 'utf8');
      const measured = measureJsonStringUtf8Bytes(s);
      expect(measured).toBe(expected);
      expect(measureJsonStringUtf8Bytes(s, expected)).toBe(expected);
      expect(measureJsonStringUtf8Bytes(s, expected - 1)).toBeGreaterThan(expected - 1);
    }
  });

  it('enforces exact B-1 / B / B+1 boundaries on assertObjectByteBudget & assertWirePayloadByteBudget with zero JSON.stringify calls', () => {
    const payload = {
      ascii: 'ok',
      cjk: '界面对齐',
      emoji: '🔍',
      lone: '\uD800',
      esc: 'a"b\\c\nd\u001f',
    };
    const exactJson = JSON.stringify(payload);
    const exactBytes = Buffer.byteLength(exactJson, 'utf8');

    const stringifySpy = vi.spyOn(JSON, 'stringify');
    try {
      // Object path: B and B+1 pass; B-1 fails with RangeError
      expect(() => assertObjectByteBudget(payload, exactBytes + 1, 'test-obj')).not.toThrow();
      expect(() => assertObjectByteBudget(payload, exactBytes, 'test-obj')).not.toThrow();
      expect(() => assertObjectByteBudget(payload, exactBytes - 1, 'test-obj')).toThrow(RangeError);
      expect(() => assertObjectByteBudget(payload, exactBytes - 1, 'test-obj')).toThrow(
        /exceeds limit/,
      );

      // JSON-string path via assertWirePayloadByteBudget: B passes, B-1 fails before JSON.parse
      const parsed = assertWirePayloadByteBudget(exactJson, exactBytes, 'test-str');
      expect(parsed).toEqual(payload);
      expect(() => assertWirePayloadByteBudget(exactJson, exactBytes - 1, 'test-str')).toThrow(
        RangeError,
      );

      // Assert zero JSON.stringify calls during budget checks
      expect(stringifySpy).toHaveBeenCalledTimes(0);
    } finally {
      stringifySpy.mockRestore();
    }
  });

  it('enforces exact MAX_WIRE_TOTAL_BYTES (16 MiB) B / B+1 knife-edge in decodeDomExtractResult', () => {
    expect(MAX_WIRE_TOTAL_BYTES).toBe(16 * 1024 * 1024);

    // JSON-string path: pad with valid trailing spaces so exact UTF-8 byte length hits B and B+1
    const baseJson = JSON.stringify(makeMinimalValidWirePayload());
    const baseBytes = Buffer.byteLength(baseJson, 'utf8');
    const padExact = ' '.repeat(MAX_WIRE_TOTAL_BYTES - baseBytes);

    const decodedAtExact = decodeDomExtractResult(baseJson + padExact);
    expect(decodedAtExact.frameId).toBe('frame-main');
    expect(decodedAtExact.atoms.length).toBe(1);

    expect(() => decodeDomExtractResult(baseJson + padExact + ' ')).toThrow(RangeError);
    expect(() => decodeDomExtractResult(baseJson + padExact + ' ')).toThrow(/exceeds limit/);
  });

  it('enforces exact MAX_WIRE_EXTRA_BYTES (2 MiB) B-1 / B / B+1 across coverage, dynamic, and standards channels', () => {
    expect(MAX_WIRE_EXTRA_BYTES).toBe(2 * 1024 * 1024);

    const makeExtraShell = (channel: 'coverage' | 'dynamicStyles' | 'styles', fillBytes: number) => {
      const filler = 'x'.repeat(Math.max(0, fillBytes));
      if (channel === 'coverage') {
        return {
          scopes: [
            {
              id: 'doc',
              kind: 'document',
              compareGroup: 'main',
              transform: [1, 0, 0, 1, 0, 0],
              clip: makeBox(0, 0, 1280, 800),
            },
          ],
          witnesses: [],
          budgets: {
            coverCandidates: 0,
            coverRays: 0,
            tokenRangeProbes: 0,
            truncated: false,
            truncatedChannels: [],
          },
          coverage: {
            buttonCorners: [],
            recallFacts: [],
            modalScope: { scopedToModal: false, modalKind: 'none', hasBackdrop: false },
            frameSkips: [{ selector: filler, reason: 'hidden' }],
          },
        };
      }
      if (channel === 'dynamicStyles') {
        return {
          dynamicStyles: {
            targets: [],
            nodes: [],
            truncated: false,
            viewportScrollbar: {
              innerWidth: 1280,
              clientWidth: 1280,
              scrollbarWidthPx: 0,
              rootScrollbarGutter: filler,
              rootOverflowY: 'auto',
              bodyOverflowY: 'visible',
            },
          },
        };
      }
      return {
        styles: {
          paddingBlob: filler,
        },
      };
    };

    for (const channel of ['coverage', 'dynamicStyles', 'styles'] as const) {
      const emptyExtra = makeExtraShell(channel, 0);
      const overheadBytes = Buffer.byteLength(JSON.stringify(emptyExtra), 'utf8');
      const exactFill = MAX_WIRE_EXTRA_BYTES - overheadBytes;

      // Exact B passes the 2 MiB budget gate (fails later only on structural checks if malformed)
      expect(() =>
        assertObjectByteBudget(makeExtraShell(channel, exactFill), MAX_WIRE_EXTRA_BYTES, channel),
      ).not.toThrow();

      // B + 1 MUST fail with RangeError budget error BEFORE structural/unknown-field checks
      const overPayload = makeMinimalValidWirePayload(makeExtraShell(channel, exactFill + 1));
      expect(() =>
        decodeDomExtractResult(overPayload, {
          allowOptionalStandardsFallback: true,
          allowOptionalDynamicFallback: true,
        }),
      ).toThrow(RangeError);
      expect(() =>
        decodeDomExtractResult(overPayload, {
          allowOptionalStandardsFallback: true,
          allowOptionalDynamicFallback: true,
        }),
      ).toThrow(/exceeds limit/);
    }
  });
});

describe('Wire prototype-pollution & own-data-descriptor getter immunity', () => {
  it('blocks __proto__, constructor, and prototype own keys at top level and nested channels', () => {
    const forbiddenKeys = ['__proto__', 'constructor', 'prototype'] as const;

    for (const key of forbiddenKeys) {
      // Top-level injection via Object.defineProperty (creates own key even for '__proto__')
      const topObj = makeMinimalValidWirePayload();
      Object.defineProperty(topObj, key, {
        value: { polluted: true },
        enumerable: true,
        configurable: true,
        writable: true,
      });
      expect(() => decodeDomExtractResult(topObj)).toThrow(TypeError);
      expect(() =>
        assertClosedPlainObject(topObj, 'result', new Set(Object.keys(makeMinimalValidWirePayload()))),
      ).toThrow(/Forbidden prototype key/);

      // Nested injection inside atoms[0]
      const atomObj = makeMinimalValidWirePayload();
      const firstAtom = (atomObj.atoms as Record<string, unknown>[])[0];
      Object.defineProperty(firstAtom, key, {
        value: 'bad',
        enumerable: true,
        configurable: true,
        writable: true,
      });
      expect(() => decodeDomExtractResult(atomObj)).toThrow(TypeError);

      // Nested injection inside standards.styles
      const stylesObj: Record<string, unknown> = {};
      Object.defineProperty(stylesObj, key, {
        value: 1,
        enumerable: true,
        configurable: true,
        writable: true,
      });
      const withStyles = makeMinimalValidWirePayload({ styles: stylesObj });
      expect(() => decodeDomExtractResult(withStyles)).toThrow(TypeError);

      // Nested injection inside coverage
      const covObj: Record<string, unknown> = {
        buttonCorners: [],
        recallFacts: [],
        modalScope: { scopedToModal: false, modalKind: 'none', hasBackdrop: false },
        frameSkips: [],
      };
      Object.defineProperty(covObj, key, {
        value: true,
        enumerable: true,
        configurable: true,
        writable: true,
      });
      const withCov = makeMinimalValidWirePayload({
        scopes: [
          {
            id: 'doc',
            kind: 'document',
            compareGroup: 'main',
            transform: [1, 0, 0, 1, 0, 0],
            clip: makeBox(0, 0, 1280, 800),
          },
        ],
        witnesses: [],
        budgets: {
          coverCandidates: 0,
          coverRays: 0,
          tokenRangeProbes: 0,
          truncated: false,
          truncatedChannels: [],
        },
        coverage: covObj,
      });
      expect(() => decodeDomExtractResult(withCov)).toThrow(TypeError);
    }

    // Confirm Object.prototype was never mutated
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('rejects own accessor getters across top-level, atoms[], typographySamples[], webTargets[], coverage, dynamicStyles, and styles with getterHits === 0', () => {
    let getterHits = 0;
    const attachTrap = (target: object, prop: string) => {
      Object.defineProperty(target, prop, {
        enumerable: true,
        configurable: true,
        get() {
          getterHits += 1;
          return 'TRAP';
        },
      });
    };

    // 1. Top-level getter
    const topTrap = makeMinimalValidWirePayload();
    attachTrap(topTrap, 'frameId');
    expect(() => decodeDomExtractResult(topTrap)).toThrow(/Accessor property/);

    // 2. Getter on atoms[0]
    const atomTrap = makeMinimalValidWirePayload();
    attachTrap((atomTrap.atoms as object[])[0], 'label');
    expect(() => decodeDomExtractResult(atomTrap)).toThrow(/Accessor property/);

    // 3. Getter on array element index in atoms[]
    const arrElemTrap = makeMinimalValidWirePayload();
    const trapAtoms: unknown[] = [];
    Object.defineProperty(trapAtoms, 0, {
      enumerable: true,
      configurable: true,
      get() {
        getterHits += 1;
        return (makeMinimalValidWirePayload().atoms as unknown[])[0];
      },
    });
    arrElemTrap.atoms = trapAtoms;
    expect(() => decodeDomExtractResult(arrElemTrap)).toThrow(/Accessor property/);

    // 4. Getter on typographySamples[0]
    const typoTrap = makeMinimalValidWirePayload({
      typographySamples: [
        {
          sampleId: 'TS-1',
          source: 'css-computed',
          unit: 'px',
          fontSize: 16,
          rect: makeBox(24, 24, 120, 22),
          selector: '#title',
          label: 'Heading',
          role: 'section-heading',
          script: 'latin',
        },
      ],
    });
    attachTrap((typoTrap.typographySamples as object[])[0], 'fontSize');
    expect(() => decodeDomExtractResult(typoTrap)).toThrow(/Accessor property/);

    // 5. Getter on webTargets[0]
    const targetTrap = makeMinimalValidWirePayload({
      webTargets: [
        {
          id: 'T-1',
          kind: 'control',
          subKind: 'button',
          tag: 'button',
          label: 'Go',
          selector: '#go',
          ancestorAtomIds: [],
          rect: makeBox(100, 100, 20, 20),
          regionId: 'main',
        },
      ],
    });
    attachTrap((targetTrap.webTargets as object[])[0], 'rect');
    expect(() => decodeDomExtractResult(targetTrap)).toThrow(/Accessor property/);

    // 6. Getter on extended channel top property (`coverage` / `dynamicStyles` / `styles`)
    for (const extKey of ['coverage', 'dynamicStyles', 'styles'] as const) {
      const extTrap = makeMinimalValidWirePayload();
      attachTrap(extTrap, extKey);
      expect(() => decodeDomExtractResult(extTrap)).toThrow(/Accessor property/);
    }

    // 7. Getter nested inside dynamicStyles
    const dynNested = makeMinimalValidWirePayload({
      dynamicStyles: {
        targets: [],
        nodes: [],
        truncated: false,
        viewportScrollbar: {
          innerWidth: 1280,
          clientWidth: 1280,
          scrollbarWidthPx: 0,
          rootScrollbarGutter: 'auto',
          rootOverflowY: 'auto',
          bodyOverflowY: 'visible',
        },
      },
    });
    attachTrap((dynNested.dynamicStyles as Record<string, object>).viewportScrollbar, 'innerWidth');
    expect(() => decodeDomExtractResult(dynNested)).toThrow(/Accessor property/);

    // Zero getter invocations across every single attack vector
    expect(getterHits).toBe(0);
  });

  it('rejects Symbol keys, sparse arrays, non-plain prototypes, and cyclic objects deterministically', () => {
    const symPayload = makeMinimalValidWirePayload();
    (symPayload as Record<PropertyKey, unknown>)[Symbol('secret')] = 'hidden';
    expect(() => decodeDomExtractResult(symPayload)).toThrow(/symbol keys/i);

    const sparsePayload = makeMinimalValidWirePayload();
    // eslint-disable-next-line no-sparse-arrays
    const sparseArr: unknown[] = [,];
    sparsePayload.atoms = sparseArr;
    expect(() => decodeDomExtractResult(sparsePayload)).toThrow(/Sparse array hole/);

    class CustomEnvelope {
      frameId = 'frame-main';
    }
    expect(() => decodeDomExtractResult(new CustomEnvelope())).toThrow(/plain objects|prototype/i);

    const cyclic: Record<string, unknown> = makeMinimalValidWirePayload();
    cyclic.workspace = cyclic;
    expect(() => decodeDomExtractResult(cyclic)).toThrow(/cyclic object reference/i);

    // Exact inclusive bounds for boundedCount, boundedInt, and array max length
    expect(boundedCount(5)(5, 'cnt')).toBe(true);
    expect(boundedCount(5)(6, 'cnt')).toBe(false);
    expect(boundedInt(1, 6)(1, 'lvl')).toBe(true);
    expect(boundedInt(1, 6)(6, 'lvl')).toBe(true);
    expect(boundedInt(1, 6)(0, 'lvl')).toBe(false);
    expect(boundedInt(1, 6)(7, 'lvl')).toBe(false);
    expect(array(finite, 3)([1, 2, 3], 'arr')).toBe(true);
    expect(() => array(finite, 3)([1, 2, 3, 4], 'arr')).toThrow(RangeError);
  });
});
