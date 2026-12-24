import { describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import {
  MAX_ACTION_LINES,
  MAX_BREAK_LINES,
  MAX_COVER_LINES,
  MAX_MEDIA_CRITICAL_WIDTH,
  MAX_PLOT_EXCLUDE_BOXES,
  MAX_WIRE_TOTAL_BYTES,
  MIN_MEDIA_CRITICAL_WIDTH,
  STANDARDS_MAX_ATOM_IDS,
  STANDARDS_MAX_NESTED_CHAINS,
} from '../../../src/adapters/web/extractor/wire/limits.js';
import { decodeStandards } from '../../../src/adapters/web/extractor/wire/standards/decode.js';
import {
  isDisabledControl,
  isDisabledOrInert,
} from '../../../src/adapters/web/page-shared/state.js';
import { extractView } from '../../../src/adapters/web/scan/measure.js';
import { redactSecretsInText } from '../../../src/core/url-sanitize.js';

function makeMinimalV1Capture(extra?: Record<string, unknown>) {
  return {
    viewportWidth: 1280,
    viewportHeight: 800,
    devicePixelRatio: 1,
    atoms: [
      {
        id: 'A-1',
        kind: 'control',
        subKind: 'button',
        selector: '#btn',
        tag: 'button',
        label: 'OK',
        rect: {
          left: 10,
          top: 10,
          right: 90,
          bottom: 42,
          width: 80,
          height: 32,
          midX: 50,
          midY: 26,
        },
        textAlign: 'center',
        region: 'main',
      },
    ],
    separators: [],
    tableHeaderDrifts: [],
    distortedImages: [],
    containerOverflows: [],
    occludedControls: [],
    floatingBadgeRects: [],
    opticalOcclusions: [],
    perf: {
      domNodesVisited: 10,
      visibilityNodesVisited: 10,
      supplementalNodesVisited: 0,
      textNodesScanned: 1,
      clipCandidatesScanned: 0,
      atomCount: 1,
      separatorCount: 0,
      opticalOcclusionCount: 0,
      truncated: false,
      stopReason: 'complete',
      maxDomNodes: 15000,
      maxAtoms: 1200,
      maxRowsPerTable: 20,
      durationMs: 1,
    },
    ...(extra ?? {}),
  };
}

describe('Round 2 Group 2 Node regressions (#7, #9, #10, #11)', () => {
  it('#7 redacts protocol-relative URLs after = or : and handles 800 trailing ) in linear time', () => {
    const out1 = redactSecretsInText(
      'url=//u:EXAMPLE@site.test/p?email=QUERY#FRAGMENT and URL=//demo.invalid/p?mail=EXAMPLE#EXAMPLE',
    );
    expect(out1).not.toContain('EXAMPLE');
    expect(out1).not.toContain('QUERY');
    expect(out1).not.toContain('FRAGMENT');
    expect(out1).toContain('//site.test/p');
    expect(out1).toContain('//demo.invalid/p');

    const out2 = redactSecretsInText('next://u:PASS@host.test/x?k=1 and href://a:b@ex.test/y?z=2');
    expect(out2).toContain('next://');
    expect(out2).not.toContain('PASS');

    const pathological = `https://example.test/a?secret=1${')'.repeat(800)}`;
    const t0 = performance.now();
    const out3 = redactSecretsInText(pathological);
    const dt = performance.now() - t0;
    expect(out3).not.toContain('secret=1');
    expect(out3.endsWith(')'.repeat(800))).toBe(true);
    expect(dt).toBeLessThan(100);
  });

  it('#9A rejects a parentless kind=frame scope placed at scopes[0] with main-document A-1', () => {
    const payload = {
      frameId: 'main',
      viewport: { width: 1280, height: 800 },
      atoms: [
        {
          id: 'A-1',
          kind: 'control',
          subKind: 'button',
          selector: '#btn',
          tag: 'button',
          label: 'OK',
          regionId: 'main',
          ancestorAtomIds: [],
          rect: {
            left: 10,
            top: 10,
            right: 90,
            bottom: 42,
            width: 80,
            height: 32,
            midX: 50,
            midY: 26,
          },
        },
      ],
      stats: {
        domNodesVisited: 10,
        prunedSubtrees: 0,
        tableRowsSampled: 0,
        virtualItemsSampled: 0,
        extractTimeMs: 1,
        budgetReached: false,
        stopReason: 'complete',
        candidatesSampled: 1,
        probedOpticalAtomIds: [],
        supplementalNodesVisited: 0,
        supplementalBudgetReached: false,
        signalNodesIndexed: 2,
        textNodesScanned: 1,
        clipScanned: 0,
      },
      scopes: [
        {
          id: 'S-frame-0',
          kind: 'frame',
          compareGroup: 'frame-0',
          transform: [1, 0, 0, 1, 0, 0],
          clip: {
            left: 0,
            top: 0,
            right: 800,
            bottom: 600,
            width: 800,
            height: 600,
            midX: 400,
            midY: 300,
          },
        },
      ],
      witnesses: [
        {
          kind: 'action',
          frameId: 'main',
          subject: {
            id: 'W-1',
            scope: 'S-frame-0',
            container: 'body',
            selector: '#btn',
            atomId: 'A-1',
            rect: {
              left: 10,
              top: 10,
              right: 90,
              bottom: 42,
              width: 80,
              height: 32,
              midX: 50,
              midY: 26,
            },
          },
          lines: [
            {
              left: 12,
              top: 14,
              right: 88,
              bottom: 38,
              width: 76,
              height: 24,
              midX: 50,
              midY: 26,
            },
          ],
          size: 14,
          weight: 400,
          wall: false,
          enabled: true,
        },
      ],
      budgets: {
        coverCandidates: 0,
        coverRays: 0,
        tokenRangeProbes: 0,
        truncated: false,
        truncatedChannels: [],
      },
    };
    expect(() => decodeDomExtractResult(payload)).toThrow(/scope|frame|document/i);
  });

  it('#9B rejects >16MiB wire payloads on unified decode AND craft standards fallback in extractView', async () => {
    const oversizedString = `{"frameId":"frame:0","pad":"${'a'.repeat(MAX_WIRE_TOTAL_BYTES + 128)}"}`;
    expect(() => decodeDomExtractResult(oversizedString)).toThrow(/exceeds limit/i);

    const fakePage = {
      evaluate: async () => oversizedString,
    } as unknown as Parameters<typeof extractView>[0];

    await expect(
      extractView(fakePage, undefined, 'off', { advisories: 'craft' }),
    ).rejects.toThrow(/exceeds limit/i);
  });

  it('#10 isDisabledControl and isDisabledOrInert agree on aria-disabled ancestor and cache <fieldset disabled> first legend in O(N)', () => {
    const makeFakeElement = (
      tagName: string,
      attrs: Record<string, string> = {},
      parentElement: Element | null = null,
    ) => {
      const el = {
        tagName,
        parentElement,
        parentNode: parentElement,
        firstElementChild: null as Element | null,
        nextElementSibling: null as Element | null,
        hasAttribute: (k: string) => Object.prototype.hasOwnProperty.call(attrs, k),
        getAttribute: (k: string) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
        contains: () => false,
        getRootNode: () => null,
      };
      return el as unknown as Element;
    };

    const disabledGroup = makeFakeElement('DIV', { 'aria-disabled': 'true' }, null);
    const childBtn = makeFakeElement('BUTTON', {}, disabledGroup);
    expect(isDisabledControl(childBtn)).toBe(true);
    expect(isDisabledOrInert(childBtn)).toBe(true);

    let siblingReads = 0;
    const fieldset = makeFakeElement('FIELDSET', { disabled: '' }, null);
    const children: Array<ReturnType<typeof makeFakeElement>> = [];
    for (let i = 0; i < 1000; i++) {
      children.push(makeFakeElement('A', {}, fieldset));
    }
    const legend = makeFakeElement('LEGEND', {}, fieldset);
    children.push(legend);
    for (let i = 0; i < children.length - 1; i++) {
      const next = children[i + 1];
      Object.defineProperty(children[i], 'nextElementSibling', {
        get() {
          siblingReads++;
          return next;
        },
      });
    }
    (fieldset as unknown as { firstElementChild: Element }).firstElementChild = children[0];

    for (const c of children) {
      isDisabledOrInert(c);
    }
    // Cached per fieldset: at most 1 single pass (~1000 reads), never O(N^2) (~500k reads)!
    expect(siblingReads).toBeLessThanOrEqual(1005);
  });

  it('#11 enforces shared wire/limits.ts caps across standards & coverage decoders', () => {
    expect(MIN_MEDIA_CRITICAL_WIDTH).toBe(200);
    expect(MAX_MEDIA_CRITICAL_WIDTH).toBe(7680);
    expect(MAX_COVER_LINES).toBe(12);
    expect(MAX_ACTION_LINES).toBe(8);
    expect(MAX_BREAK_LINES).toBe(8);
    expect(MAX_PLOT_EXCLUDE_BOXES).toBe(32);

    const tooManyChains = Array.from({ length: STANDARDS_MAX_NESTED_CHAINS + 1 }, () => ({
      depth: 2,
      atomIds: ['a'],
      isWorkspaceCanvasShell: false,
    }));
    const tooManyAtomIds = Array.from({ length: STANDARDS_MAX_ATOM_IDS + 1 }, (_, i) => `a-${i}`);

    const makeStylesBase = (overrides: Record<string, unknown>) => ({
      version: 1,
      styles: {
        gradientCount: 0,
        gradientSurfaceAtomIds: [],
        gradientTextCount: 0,
        gradientTextAtomIds: [],
        stackedGradientButtonCount: 0,
        stackedGradientButtonAtomIds: [],
        blurOrbCount: 0,
        blurOrbAtomIds: [],
        restingGlowCount: 0,
        restingGlowAtomIds: [],
        restingGlowColors: [],
        nestedCardChains: [],
        iconCardGroups: [],
        eyebrowPillCount: 0,
        eyebrowPillAtomIds: [],
        infinitePingDotCount: 0,
        infinitePingDotAtomIds: [],
        heroSlots: {
          detected: false,
          centeredEyebrow: false,
          centeredHeadline: false,
          centeredSubtitle: false,
          centeredCtaGroup: false,
          centeredPreviewMedia: false,
          atomIds: [],
        },
        structuralEmojiCount: 0,
        structuralEmojiAtomIds: [],
        centeredLongProseCount: 0,
        centeredLongProseAtomIds: [],
        radiusSamples: [],
        concentricPairs: [],
        truncated: false,
        nodesVisited: 1,
        ...overrides,
      },
    });

    expect(() => decodeStandards(makeStylesBase({ nestedCardChains: tooManyChains }))).toThrow(/at most 32 items/i);
    expect(() => decodeStandards(makeStylesBase({ gradientSurfaceAtomIds: tooManyAtomIds }))).toThrow(/at most 32 items/i);
  });
});
