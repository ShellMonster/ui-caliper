import { describe, expect, it } from 'vitest';
import {
  getParserRedactedNodeCount,
  hasUnredactedMacOSNodeContent,
  isAlwaysRedactedMacOSNode,
  isEditableInputMacOSNode,
  redactMacOSAXNodeTree,
  shouldRedactMacOSNode,
} from '../../../src/adapters/macos/protocol/ax.js';
import { parseMacOSCaptureResponse } from '../../../src/adapters/macos/protocol/parse.js';
import {
  assertConsistentRect,
  ORIGIN_EPSILON,
  RECT_EPSILON,
  validateClippedLocalPtAgainstWindow,
  validateMacOSTargetEvidence,
} from '../../../src/adapters/macos/protocol/target.js';
import {
  MACOS_CAPTURE_SCHEMA_VERSION,
  MAX_MACOS_DISPLAYS,
  MAX_MACOS_WARNINGS,
  MacOSCaptureAdapterError,
} from '../../../src/adapters/macos/types.js';
import { box, makeMacOSPayload } from './_helpers.js';

describe('macOS protocol parser (parse.ts) strict bounds, size budgets, and schema enforcement', () => {
  it('enforces maxBytes across string, Buffer, and object inputs including UTF-8 escapes, surrogates, circular refs, and bigint', () => {
    const valid = makeMacOSPayload({ children: [] });
    const validJson = JSON.stringify(valid);
    expect(parseMacOSCaptureResponse(Buffer.from(validJson, 'utf8')).schemaVersion).toBe(
      MACOS_CAPTURE_SCHEMA_VERSION,
    );

    // String & Buffer byte budget
    expect(() => parseMacOSCaptureResponse(validJson, { maxBytes: 1024 })).toThrow(MacOSCaptureAdapterError);
    expect(() => parseMacOSCaptureResponse(Buffer.from(validJson, 'utf8'), { maxBytes: 1024 })).toThrow(
      MacOSCaptureAdapterError,
    );
    expect(() => parseMacOSCaptureResponse(valid, { maxBytes: 1024 })).toThrow(MacOSCaptureAdapterError);

    // Option bound validation
    expect(() => parseMacOSCaptureResponse(valid, { maxBytes: 1023 })).toThrow(RangeError);
    expect(() => parseMacOSCaptureResponse(valid, { maxDepth: 0 })).toThrow(RangeError);
    expect(() => parseMacOSCaptureResponse(valid, { maxNodes: 0 })).toThrow(RangeError);
    expect(() => parseMacOSCaptureResponse(valid, { maxDepth: 1.5 })).toThrow(RangeError);

    // Malformed JSON string & Buffer
    expect(() => parseMacOSCaptureResponse('{bad')).toThrow(MacOSCaptureAdapterError);
    expect(() => parseMacOSCaptureResponse(Buffer.from('{bad'))).toThrow(MacOSCaptureAdapterError);

    // Circular object & BigInt rejection
    const circ: Record<string, unknown> = { a: 1 };
    circ.self = circ;
    expect(() => parseMacOSCaptureResponse(circ)).toThrow(MacOSCaptureAdapterError);
    expect(() => parseMacOSCaptureResponse({ big: 1n })).toThrow(MacOSCaptureAdapterError);

    // Object with escaped strings, CJK 3-byte, Emoji 4-byte surrogate pairs, lone surrogate, and control chars
    const unicodePayload = makeMacOSPayload({
      title: 'Title\n\t"\\ \u0007 é 中 😀 \uD800',
      children: [],
    });
    const parsedUni = parseMacOSCaptureResponse(unicodePayload);
    expect(parsedUni.window?.title).toContain('😀');

    // Deep nesting > 512 in object byte estimator
    let deep: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 520; i++) deep = { next: deep };
    expect(() => parseMacOSCaptureResponse(deep)).toThrow(MacOSCaptureAdapterError);
  });

  it('rejects invalid schemaVersion, platform, unit, globalYAxis, request bounds, displays/warnings caps, and status/error mismatches', () => {
    const base = makeMacOSPayload({ children: [] });

    expect(() => parseMacOSCaptureResponse({ ...base, schemaVersion: '2.0.0' })).toThrow(
      /Unsupported macOS capture schemaVersion/,
    );
    expect(() => parseMacOSCaptureResponse({ ...base, platform: 'ios' })).toThrow(/platform/);
    expect(() => parseMacOSCaptureResponse({ ...base, unit: 'px' })).toThrow(/unit/);
    expect(() => parseMacOSCaptureResponse({ ...base, status: 'pending' })).toThrow(/status/);

    // Request bounds must be >= 1
    expect(() =>
      parseMacOSCaptureResponse({ ...base, request: { ...base.request, maxDepth: 0 } }),
    ).toThrow(/positive integers/);
    expect(() =>
      parseMacOSCaptureResponse({ ...base, request: { ...base.request, maxNodes: 0 } }),
    ).toThrow(/positive integers/);
    expect(() =>
      parseMacOSCaptureResponse({ ...base, request: { ...base.request, timeoutMs: 0 } }),
    ).toThrow(/positive integers/);

    // globalYAxis !== 'down'
    expect(() =>
      parseMacOSCaptureResponse({
        ...base,
        window: {
          ...base.window!,
          coordinateSpace: { ...base.window!.coordinateSpace, globalYAxis: 'up' },
        },
      }),
    ).toThrow(/globalYAxis/);

    // Window local origin must be (0, 0) within RECT_EPSILON
    expect(() =>
      parseMacOSCaptureResponse({
        ...base,
        window: {
          ...base.window!,
          frameLocalPt: box(1, 0, 1200, 800),
        },
      }),
    ).toThrow(/window local origin/);

    // Window globalOriginPt vs frameGlobalPt origin beyond ORIGIN_EPSILON (0.51)
    expect(() =>
      parseMacOSCaptureResponse({
        ...base,
        window: {
          ...base.window!,
          coordinateSpace: {
            ...base.window!.coordinateSpace,
            globalOriginPt: { x: 100 + ORIGIN_EPSILON + 0.1, y: 60 },
          },
        },
      }),
    ).toThrow(/globalOriginPt/);

    // Displays & warnings hard limits
    const tooManyDisplays = Array.from({ length: MAX_MACOS_DISPLAYS + 1 }, () => base.displays[0]);
    expect(() => parseMacOSCaptureResponse({ ...base, displays: tooManyDisplays })).toThrow(
      /displays count/,
    );
    const tooManyWarnings = Array.from({ length: MAX_MACOS_WARNINGS + 1 }, (_, i) => ({
      code: `w${i}`,
      message: 'warn',
    }));
    expect(() => parseMacOSCaptureResponse({ ...base, warnings: tooManyWarnings })).toThrow(
      /warnings count/,
    );

    // Status 'error' requires non-null error with non-empty message; status 'ok' requires window, root, stats
    expect(() =>
      parseMacOSCaptureResponse({ ...base, status: 'error', error: null }),
    ).toThrow(/non-null error/);
    expect(() =>
      parseMacOSCaptureResponse({
        ...base,
        status: 'error',
        error: { code: 'timeout', message: '   ', details: null },
      }),
    ).toThrow(/non-empty/);
    expect(() => parseMacOSCaptureResponse({ ...base, window: null })).toThrow(/requires window/);
    expect(() => parseMacOSCaptureResponse({ ...base, root: null })).toThrow(/requires an AX root/);
    expect(() => parseMacOSCaptureResponse({ ...base, stats: null })).toThrow(/requires capture stats/);

    // Valid error payload with details record
    const errRes = parseMacOSCaptureResponse({
      ...base,
      status: 'error',
      window: null,
      root: null,
      stats: null,
      error: { code: 'window_not_found', message: 'Missing', details: { windowId: '99' } },
    });
    expect(errRes.error?.code).toBe('window_not_found');
    expect(errRes.error?.details).toEqual({ windowId: '99' });
  });
});

describe('macOS target geometry & evidence validation (target.ts)', () => {
  it('enforces assertConsistentRect across finite, inverted, and RECT_EPSILON right/bottom/midX/midY knife-edges', () => {
    const good = box(10, 20, 100, 50);
    assertConsistentRect(good, 'good');

    // Exact boundary within RECT_EPSILON (0.06): 0.05 passes, 0.08 fails
    assertConsistentRect({ ...good, right: good.right + 0.05 }, 'edge-ok');
    expect(() => assertConsistentRect({ ...good, right: good.right + RECT_EPSILON + 0.02 }, 'r')).toThrow(/right/);
    expect(() => assertConsistentRect({ ...good, bottom: good.bottom + RECT_EPSILON + 0.02 }, 'b')).toThrow(/bottom/);
    expect(() => assertConsistentRect({ ...good, midX: good.midX + RECT_EPSILON + 0.02 }, 'mx')).toThrow(/midX/);
    expect(() => assertConsistentRect({ ...good, midY: good.midY + RECT_EPSILON + 0.02 }, 'my')).toThrow(/midY/);
    expect(() => assertConsistentRect({ ...good, width: -1 }, 'neg-w')).toThrow(/non-negative/);
    expect(() => assertConsistentRect({ ...good, right: 5, width: 100 }, 'inv')).toThrow(/inverted/);
    expect(() => assertConsistentRect({ ...good, left: Number.NaN }, 'nan')).toThrow(/finite/);
  });

  it('enforces validateClippedLocalPtAgainstWindow for inside, clipped, disjoint, and mismatched intersections', () => {
    const win = box(0, 0, 800, 600);
    // Fully inside
    validateClippedLocalPtAgainstWindow(box(40, 50, 100, 40), box(40, 50, 100, 40), win, 'inside');
    // Partially extending past right/bottom edge with exact intersection
    validateClippedLocalPtAgainstWindow(box(750, 580, 100, 40), box(750, 580, 50, 20), win, 'clipped');

    // Rejects zero-area window/frame/clipped
    expect(() => validateClippedLocalPtAgainstWindow(box(10, 10, 0, 20), box(10, 10, 10, 20), win, 'z1')).toThrow(/positive/);
    expect(() => validateClippedLocalPtAgainstWindow(box(10, 10, 20, 20), box(10, 10, 0, 20), win, 'z2')).toThrow(/positive/);
    expect(() => validateClippedLocalPtAgainstWindow(box(10, 10, 20, 20), box(10, 10, 20, 20), box(0, 0, 0, 600), 'z3')).toThrow(/positive/);

    // Rejects clippedLocalPt lying outside window bounds
    expect(() => validateClippedLocalPtAgainstWindow(box(750, 10, 100, 40), box(750, 10, 100, 40), win, 'out')).toThrow(/outside window/);

    // Rejects disjoint frameLocalPt
    expect(() => validateClippedLocalPtAgainstWindow(box(850, 10, 100, 40), box(10, 10, 20, 20), win, 'disjoint')).toThrow(/no visible intersection/);

    // Rejects clippedLocalPt not equal to true intersection
    expect(() => validateClippedLocalPtAgainstWindow(box(750, 580, 100, 40), box(750, 580, 40, 20), win, 'wrong')).toThrow(/inconsistent with intersection/);
  });

  it('enforces validateMacOSTargetEvidence on all 4 selectors for both window and echoed request', () => {
    const base = makeMacOSPayload({
      pid: 4201,
      windowId: 9101,
      bundleId: 'com.acme.app',
      title: 'Main Window',
      children: [],
    });
    const win = base.window!;
    const req = base.request;

    // Matching passes cleanly
    validateMacOSTargetEvidence(
      { pid: 4201, windowId: 9101, bundleId: 'com.acme.app', windowTitle: 'Main Window' },
      win,
      req,
    );

    // Window mismatches
    expect(() => validateMacOSTargetEvidence({ pid: 9999 }, win, req)).toThrow(/pid/);
    expect(() => validateMacOSTargetEvidence({ windowId: 1111 }, win, req)).toThrow(/windowId/);
    expect(() => validateMacOSTargetEvidence({ bundleId: 'com.other' }, win, req)).toThrow(/bundleId/);
    expect(() => validateMacOSTargetEvidence({ windowTitle: 'Other' }, win, req)).toThrow(/window title/);

    // Echoed request mismatches
    expect(() => validateMacOSTargetEvidence({ pid: 4201 }, win, { ...req, pid: 1234 })).toThrow(/request\.pid/);
    expect(() => validateMacOSTargetEvidence({ windowId: 9101 }, win, { ...req, windowId: 1234 })).toThrow(/request\.windowId/);
    expect(() => validateMacOSTargetEvidence({ bundleId: 'com.acme.app' }, win, { ...req, bundleId: 'com.other' })).toThrow(/request\.bundleId/);
    expect(() => validateMacOSTargetEvidence({ windowTitle: 'Main Window' }, win, { ...req, windowTitle: 'Other' })).toThrow(/request\.windowTitle/);
  });
});

describe('macOS AX tree parser & redaction invariants (ax.ts)', () => {
  it('redacts AXSecureTextField unconditionally and editable inputs conditionally, stripping children and tracking counts', () => {
    expect(isAlwaysRedactedMacOSNode({ role: 'AXSecureTextField', subrole: null })).toBe(true);
    expect(isAlwaysRedactedMacOSNode({ role: 'AXTextField', subrole: 'AXSecureTextField' })).toBe(true);
    expect(isEditableInputMacOSNode({ role: 'AXSearchField', subrole: null })).toBe(true);
    expect(isEditableInputMacOSNode({ role: 'AXTextField', subrole: 'AXSearchField' })).toBe(true);
    expect(shouldRedactMacOSNode({ role: 'AXSecureTextField', subrole: null, valueRedacted: false }, false)).toBe(true);
    expect(shouldRedactMacOSNode({ role: 'AXTextField', subrole: null, valueRedacted: false }, false)).toBe(false);
    expect(shouldRedactMacOSNode({ role: 'AXTextField', subrole: null, valueRedacted: false }, true)).toBe(true);
    expect(
      hasUnredactedMacOSNodeContent({ title: null, label: null, value: null, valueRedacted: true, children: [] }),
    ).toBe(false);

    const payload = makeMacOSPayload({
      width: 800,
      height: 600,
      children: [
        {
          id: 'pwd-field',
          role: 'AXSecureTextField',
          roleCategory: 'field',
          title: 'Password',
          label: 'Password Input',
          value: 's3cr3t!',
          valueRedacted: false,
          typography: { fontSize: 14 },
          rect: { x: 40, y: 80, w: 220, h: 32 },
          children: [
            {
              id: 'pwd-child-text',
              role: 'AXStaticText',
              roleCategory: 'text',
              title: 'leaked-child',
              rect: { x: 48, y: 86, w: 120, h: 18 },
            },
          ],
        },
        {
          id: 'plain-input',
          role: 'AXTextField',
          roleCategory: 'field',
          title: 'Email',
          value: 'user@example.com',
          valueRedacted: false,
          rect: { x: 40, y: 130, w: 220, h: 32 },
        },
      ],
    });

    // With redactInputValues: true -> both fields redacted, child stripped, count = 2
    const redacted = parseMacOSCaptureResponse(payload, { redactInputValues: true });
    expect(getParserRedactedNodeCount(redacted)).toBe(2);
    const pwdNode = redacted.root!.children[0];
    const emailNode = redacted.root!.children[1];
    expect(pwdNode.valueRedacted).toBe(true);
    expect(pwdNode.title).toBeNull();
    expect(pwdNode.value).toBeNull();
    expect(pwdNode.typography).toBeUndefined();
    expect(pwdNode.children).toEqual([]);
    expect(emailNode.valueRedacted).toBe(true);
    expect(emailNode.value).toBeNull();

    // With redactInputValues: false -> AXSecureTextField STILL redacted, plain AXTextField retained
    const optOut = parseMacOSCaptureResponse(payload, { redactInputValues: false });
    expect(getParserRedactedNodeCount(optOut)).toBe(1);
    expect(optOut.root!.children[0].valueRedacted).toBe(true);
    expect(optOut.root!.children[1].valueRedacted).toBe(false);
    expect(optOut.root!.children[1].value).toBe('user@example.com');

    // Direct redactMacOSAXNodeTree idempotency & mutation-free pass-through
    const treeRedacted = redactMacOSAXNodeTree(optOut.root!, true);
    expect(treeRedacted.adapterRedactedCount).toBe(1);
    expect(treeRedacted.node.children[1].valueRedacted).toBe(true);
    const secondPass = redactMacOSAXNodeTree(treeRedacted.node, true);
    expect(secondPass.adapterRedactedCount).toBe(0);
    expect(secondPass.node).toEqual(treeRedacted.node);
  });

  it('enforces maxDepth, maxNodes, non-empty/unique AX node IDs, and automatic geometric clipping flag', () => {
    // Duplicate AX node ID rejected
    const dupPayload = makeMacOSPayload({
      children: [
        { id: 'dup', role: 'AXButton', roleCategory: 'button', title: 'A', rect: { x: 20, y: 20, w: 80, h: 28 } },
        { id: 'dup', role: 'AXButton', roleCategory: 'button', title: 'B', rect: { x: 120, y: 20, w: 80, h: 28 } },
      ],
    });
    expect(() => parseMacOSCaptureResponse(dupPayload)).toThrow(/duplicate AX node id/);

    // Blank node ID rejected
    const blankId = makeMacOSPayload({
      children: [
        { id: '   ', role: 'AXButton', roleCategory: 'button', title: 'A', rect: { x: 20, y: 20, w: 80, h: 28 } },
      ],
    });
    expect(() => parseMacOSCaptureResponse(blankId)).toThrow(/non-empty/);

    // Depth & node cap enforcement
    const deepPayload = makeMacOSPayload({
      children: [
        {
          id: 'd1',
          role: 'AXGroup',
          roleCategory: 'container',
          rect: { x: 20, y: 20, w: 300, h: 200 },
          children: [
            { id: 'd2', role: 'AXButton', roleCategory: 'button', title: 'Deep', rect: { x: 40, y: 40, w: 80, h: 28 } },
          ],
        },
      ],
    });
    expect(() => parseMacOSCaptureResponse(deepPayload, { maxDepth: 1 })).toThrow(/depth/);
    expect(() => parseMacOSCaptureResponse(deepPayload, { maxNodes: 2 })).toThrow(/node count/);

    // Geometrically clipped node automatically sets isClippedByWindow=true even if raw flag was false
    const rawClipped = makeMacOSPayload({
      width: 400,
      height: 300,
      children: [
        { id: 'edge-btn', role: 'AXButton', roleCategory: 'button', title: 'Cut', rect: { x: 360, y: 40, w: 100, h: 32 } },
      ],
    });
    const mutated = {
      ...rawClipped,
      root: {
        ...rawClipped.root!,
        children: [{ ...rawClipped.root!.children[0], isClippedByWindow: false }],
      },
    };
    const parsedClipped = parseMacOSCaptureResponse(mutated);
    expect(parsedClipped.root!.children[0].isClippedByWindow).toBe(true);
  });
});
