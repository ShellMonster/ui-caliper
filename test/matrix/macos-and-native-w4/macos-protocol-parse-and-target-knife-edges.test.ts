import { describe, expect, it } from 'vitest';
import { buildMacOSSnapshot } from '../../../src/adapters/macos/mapper/snapshot.js';
import { parseMacOSCaptureResponse } from '../../../src/adapters/macos/protocol/parse.js';
import {
  assertConsistentRect,
  readOptionalNonNegativeInteger,
  readOptionalScaleFactor,
  readScaleFactor,
  validateClippedLocalPtAgainstWindow,
} from '../../../src/adapters/macos/protocol/target.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import { box, makeMacOSPayload, type MacNodeInput } from './_helpers.js';

function rawBox(left: number, top: number, width: number, height: number): BoxRect {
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

function makeRawObj(extraWindow?: Record<string, unknown>, extraRoot?: Record<string, unknown>): Record<string, unknown> {
  const base = JSON.parse(
    JSON.stringify(
      makeMacOSPayload({
        width: 800,
        height: 600,
        children: [
          { id: 'btn-ok', role: 'AXButton', roleCategory: 'button', title: 'OK', rect: { x: 40, y: 80, w: 96, h: 32 } },
        ],
      }),
    ),
  ) as Record<string, unknown>;
  if (extraWindow) {
    Object.assign(base.window as Record<string, unknown>, extraWindow);
  }
  if (extraRoot) {
    Object.assign(base, extraRoot);
  }
  return base;
}

describe('macOS protocol/target.ts knife-edge geometry, scale, and clipped-bounds invariants', () => {
  it('enforces readScaleFactor, readOptionalScaleFactor, and readOptionalNonNegativeInteger boundaries', () => {
    expect(readOptionalNonNegativeInteger(undefined, 'p')).toBeNull();
    expect(readOptionalNonNegativeInteger(null, 'p')).toBeNull();
    expect(readOptionalNonNegativeInteger(0, 'p')).toBe(0);
    expect(() => readOptionalNonNegativeInteger(-1, 'p')).toThrow();

    expect(readOptionalScaleFactor(undefined, 's')).toBeNull();
    expect(readOptionalScaleFactor(null, 's')).toBeNull();
    expect(readOptionalScaleFactor(2, 's')).toBe(2);

    // Boundary (0, 10]: 0 rejected, >0 accepted, 10 accepted, 10.01 rejected, 9.5 accepted (kills 10->9 & 10->11)
    expect(() => readScaleFactor(0, 's')).toThrow();
    expect(() => readScaleFactor(-0.5, 's')).toThrow();
    expect(readScaleFactor(0.25, 's')).toBe(0.25);
    expect(readScaleFactor(9.5, 's')).toBe(9.5);
    expect(readScaleFactor(10, 's')).toBe(10);
    expect(() => readScaleFactor(10.01, 's')).toThrow();
    expect(() => readScaleFactor(10.5, 's')).toThrow();
  });

  it('enforces assertConsistentRect across exact RECT_EPSILON (0.06) in both signs and degenerate edges', () => {
    // Zero-sized rect is consistent (width=0, height=0, right=left, bottom=top) — kills width<=0 / right<=left flips
    expect(() => assertConsistentRect({ left: 10, top: 20, right: 10, bottom: 20, width: 0, height: 0, midX: 10, midY: 20 }, 'r')).not.toThrow();
    // Inverted bounds rejected
    expect(() => assertConsistentRect({ left: 10, top: 20, right: 9, bottom: 20, width: 0, height: 0, midX: 10, midY: 20 }, 'r')).toThrow();
    expect(() => assertConsistentRect({ left: 10, top: 20, right: 10, bottom: 19, width: 0, height: 0, midX: 10, midY: 20 }, 'r')).toThrow();

    // Exact RECT_EPSILON = 0.06 at origin (0.06 - 0 === 0.06 exact -> kills > -> >=), plus 0.059 (passes, kills 0.054) and 0.063 (fails, kills 0.066)
    const zeroBase = rawBox(0, 0, 0, 0);
    expect(() => assertConsistentRect({ ...zeroBase, right: 0.06 }, 'r')).not.toThrow();
    expect(() => assertConsistentRect({ ...zeroBase, bottom: 0.06 }, 'r')).not.toThrow();
    expect(() => assertConsistentRect({ ...zeroBase, midX: 0.06 }, 'r')).not.toThrow();
    expect(() => assertConsistentRect({ ...zeroBase, midY: 0.06 }, 'r')).not.toThrow();
    const base = rawBox(10, 20, 100, 40);
    for (const [field, nominal] of [
      ['right', 110],
      ['bottom', 60],
      ['midX', 60],
      ['midY', 40],
    ] as const) {
      expect(() => assertConsistentRect({ ...base, [field]: nominal + 0.059 }, 'r')).not.toThrow();
      expect(() => assertConsistentRect({ ...base, [field]: nominal - 0.059 }, 'r')).not.toThrow();
      expect(() => assertConsistentRect({ ...base, [field]: nominal + 0.063 }, 'r')).toThrow();
      expect(() => assertConsistentRect({ ...base, [field]: nominal - 0.063 }, 'r')).toThrow();
    }
  });

  it('enforces validateClippedLocalPtAgainstWindow across positive-epsilon, window-overflow, and exact-intersection edges', () => {
    const win = box(0, 0, 800, 600);
    const inside = box(20, 40, 120, 50);

    // Positive-epsilon knife-edge (1e-6): distinguish width vs (right-left) and height vs (bottom-top) within RECT_EPSILON
    // Keep all test rects mutually consistent & inside each other so ONLY the target <= 1e-6 guard can reject them!
    const tinyOk = rawBox(10, 10, 0.01, 0.01);
    expect(() => validateClippedLocalPtAgainstWindow(tinyOk, tinyOk, rawBox(0, 0, 100, 100), 'n')).not.toThrow();
    const tinyWin = rawBox(0, 0, 0.01, 0.01);
    expect(() => validateClippedLocalPtAgainstWindow(tinyWin, tinyWin, tinyWin, 'n')).not.toThrow();

    const wOnlyTiny: BoxRect = { left: 0, top: 0, right: 0.02, bottom: 100, width: 1e-6, height: 100, midX: 0.01, midY: 50 };
    const spanWOnlyTiny: BoxRect = { left: 0, top: 0, right: 1e-6, bottom: 100, width: 0.02, height: 100, midX: 0.01, midY: 50 };
    const hOnlyTiny: BoxRect = { left: 0, top: 0, right: 100, bottom: 0.02, width: 100, height: 1e-6, midX: 50, midY: 0.01 };
    const spanHOnlyTiny: BoxRect = { left: 0, top: 0, right: 100, bottom: 1e-6, width: 100, height: 0.02, midX: 50, midY: 0.01 };

    // Each case isolates a single guard (window / frame / clipped) with matching geometry so later guards cannot mask a <= -> < flip
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(0, 0, 0.02, 100), rawBox(0, 0, 0.02, 100), wOnlyTiny, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(0, 0, 0.02, 100), rawBox(0, 0, 0.02, 100), spanWOnlyTiny, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(0, 0, 100, 0.02), rawBox(0, 0, 100, 0.02), hOnlyTiny, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(0, 0, 100, 0.02), rawBox(0, 0, 100, 0.02), spanHOnlyTiny, 'n')).toThrow();

    expect(() => validateClippedLocalPtAgainstWindow(wOnlyTiny, rawBox(0, 0, 0.02, 100), win, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(spanWOnlyTiny, rawBox(0, 0, 0.02, 100), win, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(hOnlyTiny, rawBox(0, 0, 100, 0.02), win, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(spanHOnlyTiny, rawBox(0, 0, 100, 0.02), win, 'n')).toThrow();

    expect(() => validateClippedLocalPtAgainstWindow(rawBox(0, 0, 0.02, 100), wOnlyTiny, win, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(0, 0, 0.02, 100), spanWOnlyTiny, win, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(0, 0, 100, 0.02), hOnlyTiny, win, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(0, 0, 100, 0.02), spanHOnlyTiny, win, 'n')).toThrow();

    // Exact 1e-6 intersection width/height between clipped and window (lines 250/251) and between frame and window (lines 262/263)
    const epsWin = rawBox(0, 0, 10, 10);
    // Clipped sits at [10 - 1e-6, 0, 10.04, 10] (within window + 0.06), frame matches clipped -> ONLY line 250 (clipWinOverlapW <= 1e-6) rejects!
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(10 - 1e-6, 0, 0.04, 10), rawBox(10 - 1e-6, 0, 0.04, 10), epsWin, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(0, 10 - 1e-6, 10, 0.04), rawBox(0, 10 - 1e-6, 10, 0.04), epsWin, 'n')).toThrow();
    // Frame overlaps window by exact 1e-6, clipped sits at [9.96, 0, 10, 10] (within 0.06 of expLeft=10-1e-6, expRight=10) -> ONLY line 262 rejects!
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(10 - 1e-6, 0, 5, 10), rawBox(9.96, 0, 0.04, 10), epsWin, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(0, 10 - 1e-6, 10, 5), rawBox(0, 9.96, 10, 0.04), epsWin, 'n')).toThrow();

    // Window boundary tolerance: clippedLocalPt at exact windowEdge +/- 0.059 passes, +/- 0.08 fails
    const exactLeftEdge = rawBox(-0.06, 20, 40, 30);
    expect(() => validateClippedLocalPtAgainstWindow(exactLeftEdge, exactLeftEdge, win, 'n')).not.toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(-0.08, 20, 40, 30), rawBox(-0.08, 20, 40, 30), win, 'n')).toThrow();

    const exactTopEdge = rawBox(20, -0.06, 40, 30);
    expect(() => validateClippedLocalPtAgainstWindow(exactTopEdge, exactTopEdge, win, 'n')).not.toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(20, -0.08, 40, 30), rawBox(20, -0.08, 40, 30), win, 'n')).toThrow();

    const exactRightEdge = rawBox(760.059, 20, 40, 30);
    expect(() => validateClippedLocalPtAgainstWindow(exactRightEdge, exactRightEdge, win, 'n')).not.toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(760.08, 20, 40, 30), rawBox(760.08, 20, 40, 30), win, 'n')).toThrow();

    const exactBottomEdge = rawBox(20, 570.059, 40, 30);
    expect(() => validateClippedLocalPtAgainstWindow(exactBottomEdge, exactBottomEdge, win, 'n')).not.toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(20, 570.08, 40, 30), rawBox(20, 570.08, 40, 30), win, 'n')).toThrow();

    // Non-overlapping frame (only tangent at right=800 or bottom=600) rejected
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(800, 10, 40, 30), rawBox(790, 10, 10, 30), win, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(rawBox(10, 600, 40, 30), rawBox(10, 590, 40, 10), win, 'n')).toThrow();

    // Exact-intersection mismatch along each of left/top/right/bottom by +/- 0.059 (passes) vs +/- 0.063 (fails)
    const partial = rawBox(-20, -10, 840, 620); // expected clipped = [0, 0, 800, 600]
    const makeShifted = (dl: number, dt: number, dr: number, db: number): BoxRect => {
      const l = 0 + dl;
      const t = 0 + dt;
      const r = 800 + dr;
      const b = 600 + db;
      return rawBox(l, t, r - l, b - t);
    };
    expect(() => validateClippedLocalPtAgainstWindow(partial, makeShifted(0.06, 0, 0, 0), win, 'n')).not.toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(partial, makeShifted(0.063, 0, 0, 0), win, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(partial, makeShifted(0, 0.06, 0, 0), win, 'n')).not.toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(partial, makeShifted(0, 0.063, 0, 0), win, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(partial, makeShifted(0, 0, -0.059, 0), win, 'n')).not.toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(partial, makeShifted(0, 0, -0.063, 0), win, 'n')).toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(partial, makeShifted(0, 0, 0, -0.059), win, 'n')).not.toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(partial, makeShifted(0, 0, 0, -0.063), win, 'n')).toThrow();

    // Exact 0.06 right/bottom boundary on window [-10, -10, 0, 0] where (0.06 - 0) === 0.06 exact in IEEE-754 (kills > -> >= on lines 237/238/274/275)
    const negWin = rawBox(-10, -10, 10, 10);
    const exactRightZero: BoxRect = { left: -10, top: -10, right: 0.06, bottom: 0, width: 10.06, height: 10, midX: -4.97, midY: -5 };
    const exactBotZero: BoxRect = { left: -10, top: -10, right: 0, bottom: 0.06, width: 10, height: 10.06, midX: -5, midY: -4.97 };
    expect(() => validateClippedLocalPtAgainstWindow(exactRightZero, exactRightZero, negWin, 'n')).not.toThrow();
    expect(() => validateClippedLocalPtAgainstWindow(exactBotZero, exactBotZero, negWin, 'n')).not.toThrow();
  });
});

describe('macOS protocol/parse.ts exact UTF-8 object byte-budget, depth, and window-origin boundaries', () => {
  it('measures exact JSON-encoded UTF-8 byte lengths across control chars, ASCII, 2-byte, 3-byte, surrogate pairs, and lone surrogates', () => {
    // Measure exact JSON.stringify byte length for each Unicode category and assert maxBytes = exact passes, maxBytes = exact - 1 fails!
    const samples: Array<[string, string]> = [
      ['ctrl-1f', '\u001f'.repeat(200)], // < 0x20 -> 6 bytes each (\u001f)
      ['ascii-20', ' '.repeat(200)], // 0x20 -> 1 byte each (kills <32 -> <=32 and 32->35)
      ['ascii-7f', '\u007f'.repeat(200)], // 0x7f -> 1 byte each (kills <128 -> <=128 and 128->115)
      ['utf8-80', '\u0080'.repeat(200)], // 0x80 -> 2 bytes each (kills <128 -> <141)
      ['utf8-7ff', '\u07ff'.repeat(200)], // 0x7ff -> 2 bytes each (kills <2048 -> <=2048 and 2048->1843)
      ['utf8-800', '\u0800'.repeat(200)], // 0x800 -> 3 bytes each (kills <2048 -> <2253)
      ['surr-pair-low', '\ud800\udc00'.repeat(120)], // valid surrogate pair at min bounds (0xd800, 0xdc00) -> 4 bytes
      ['surr-pair-high', '\udbff\udfff'.repeat(120)], // valid surrogate pair at max bounds (0xdbff, 0xdfff) -> 4 bytes
      ['lone-high-d800', '\ud800A'.repeat(120)], // high surrogate followed by non-low -> 6 + 1 = 7 bytes
      ['lone-high-e000', '\ud800\ue000'.repeat(120)], // high surrogate followed by 0xe000 (kills 0xdfff -> 63077!) -> 6 + 3 = 9 bytes
      ['lone-high-end', 'A'.repeat(200) + '\ud800'], // trailing lone high surrogate at 0xd800 (kills >= 0xd800 -> > 0xd800 on line 106!)
      ['lone-high-dbff', '\udbff\udbff'.repeat(120)], // high surrogate followed by high -> 6 + 6 bytes
      ['lone-low-dc00', '\udc00'.repeat(120)], // lone low surrogate at min 0xdc00 -> 6 bytes
      ['lone-low-dfff', '\udfff'.repeat(120)], // lone low surrogate at max 0xdfff -> 6 bytes
      ['bmp-d7ff', '\ud7ff'.repeat(120)], // just below surrogate block (0xd7ff) -> 3 bytes
      ['bmp-e000', '\ue000'.repeat(120)], // just above surrogate block (0xe000) -> 3 bytes
    ];

    for (const [label, str] of samples) {
      const obj = makeRawObj();
      (obj.request as Record<string, unknown>).windowTitle = null;
      (obj.window as Record<string, unknown>).title = str;
      // Add an undefined/function/symbol property to verify assertObjectWithinMaxBytes skips non-JSON props (kills line 191 guard)
      (obj as Record<string, unknown>).ignoredUndef = undefined;
      (obj as Record<string, unknown>).ignoredFn = () => 'x'.repeat(5000);
      (obj as Record<string, unknown>).ignoredSym = Symbol('ignored');

      // Compute exact UTF-8 byte length of JSON-serialized object (with lone surrogates JSON-escaped as \uXXXX)
      const jsonStr = JSON.stringify(obj);
      const exactBytes = Buffer.byteLength(jsonStr, 'utf8');

      // Exact byte count must succeed
      const parsed = parseMacOSCaptureResponse(obj, { maxBytes: exactBytes });
      expect(parsed.window?.title, `exact maxBytes failed for ${label}`).toBe(str);
      // exactBytes - 1 must fail with payload_too_large
      expect(
        () => parseMacOSCaptureResponse(obj, { maxBytes: exactBytes - 1 }),
        `exactBytes - 1 did not reject for ${label}`,
      ).toThrow(/exceeds limit/i);
    }

    // String & Buffer exact maxBytes boundary (kills > -> >= on lines 458 and 475)
    const cleanJson = JSON.stringify(makeRawObj());
    const cleanBuf = Buffer.from(cleanJson, 'utf8');
    expect(parseMacOSCaptureResponse(cleanJson, { maxBytes: cleanBuf.byteLength }).status).toBe('ok');
    expect(() => parseMacOSCaptureResponse(cleanJson, { maxBytes: cleanBuf.byteLength - 1 })).toThrow(/exceeds limit/i);
    expect(parseMacOSCaptureResponse(cleanBuf, { maxBytes: cleanBuf.byteLength }).status).toBe('ok');
    expect(() => parseMacOSCaptureResponse(cleanBuf, { maxBytes: cleanBuf.byteLength - 1 })).toThrow(/exceeds limit/i);
  });

  it('enforces MAX_OBJECT_MEASURE_DEPTH (512), positive request bounds, window origin/dimensions, warnings/displays caps, and stats.truncated', () => {
    // Deeply nested object at depth 512 (passes depth check) vs 513 (throws tree_limit_exceeded) — kills 512->461 and 512->563 and > -> >=
    const makeNested = (depth: number): Record<string, unknown> => {
      const root: Record<string, unknown> = {};
      let cur = root;
      for (let i = 0; i < depth; i++) {
        const next: Record<string, unknown> = {};
        cur.n = next;
        cur = next;
      }
      return root;
    };
    const obj511 = makeRawObj();
    (obj511 as Record<string, unknown>).extra = makeNested(511); // visit(obj,0) -> extra(1) -> ... leaf at depth 512 (allowed!)
    expect(parseMacOSCaptureResponse(obj511).status).toBe('ok');

    const obj512 = makeRawObj();
    (obj512 as Record<string, unknown>).extra = makeNested(512); // leaf at depth 513 (> 512 -> throws!)
    expect(() => parseMacOSCaptureResponse(obj512)).toThrow(/nesting depth exceeds limit/i);

    // Request bounds: maxDepth=1, maxNodes=1, timeoutMs=1 accepted (kills <1 -> <=1 and 1->2); 0 rejected
    const minReqObj = makeRawObj();
    Object.assign(minReqObj.request as Record<string, unknown>, { maxDepth: 1, maxNodes: 1, timeoutMs: 1 });
    expect(parseMacOSCaptureResponse(minReqObj).request.maxDepth).toBe(1);
    for (const key of ['maxDepth', 'maxNodes', 'timeoutMs'] as const) {
      const badReq = makeRawObj();
      (badReq.request as Record<string, unknown>)[key] = 0;
      expect(() => parseMacOSCaptureResponse(badReq)).toThrow(/positive integers/i);
    }

    // Window local origin tolerance (RECT_EPSILON = 0.06) and globalOriginPt tolerance (ORIGIN_EPSILON = 0.51) in BOTH signs
    const okOrigin = makeRawObj({
      frameLocalPt: rawBox(0.06, -0.06, 800, 600),
      frameGlobalPt: rawBox(0.51, -0.51, 800, 600),
      coordinateSpace: { globalOriginPt: { x: 0, y: 0 }, localOriginPt: { x: 0, y: 0 }, globalYAxis: 'down', scaleFactor: 2 },
    });
    const rootChildren = ((okOrigin.root as Record<string, unknown>).children as Array<Record<string, unknown>>);
    rootChildren[0].frameLocalPt = rawBox(40, 80, 96, 32);
    rootChildren[0].clippedLocalPt = rawBox(40, 80, 96, 32);
    (okOrigin.root as Record<string, unknown>).frameLocalPt = rawBox(0.06, -0.06, 800, 600);
    (okOrigin.root as Record<string, unknown>).clippedLocalPt = rawBox(0.06, -0.06, 800, 600);
    expect(parseMacOSCaptureResponse(okOrigin).window?.frameLocalPt.left).toBe(0.06);

    // Zero width/height rejected even when status='error' and root=null (forces readWindow line 277 check, kills <=0 -> <0!)
    const zeroWinW = makeRawObj({ frameLocalPt: rawBox(0, 0, 0, 600) }, { status: 'error', root: null, error: { code: 'internal_error', message: 'err', details: null } });
    expect(() => parseMacOSCaptureResponse(zeroWinW)).toThrow(/dimensions must be positive/i);
    const zeroWinH = makeRawObj({ frameLocalPt: rawBox(0, 0, 800, 0) }, { status: 'error', root: null, error: { code: 'internal_error', message: 'err', details: null } });
    expect(() => parseMacOSCaptureResponse(zeroWinH)).toThrow(/dimensions must be positive/i);

    // Exceeding ORIGIN_EPSILON (0.51) in + and - directions on both X and Y (kills 0.51->0.561, 0.51->0.459, and sign flips!)
    for (const [dx, dy, shouldPass] of [
      [0.50, 0, true],
      [-0.50, 0, true],
      [0, 0.50, true],
      [0, -0.50, true],
      [0.53, 0, false],
      [-0.53, 0, false],
      [0, 0.53, false],
      [0, -0.53, false],
    ] as const) {
      const wObj = makeRawObj({
        frameGlobalPt: box(100 + dx, 80 + dy, 800, 600),
        coordinateSpace: { globalOriginPt: { x: 100, y: 80 }, localOriginPt: { x: 0, y: 0 }, globalYAxis: 'down', scaleFactor: 2 },
      });
      if (shouldPass) {
        expect(parseMacOSCaptureResponse(wObj).status).toBe('ok');
      } else {
        expect(() => parseMacOSCaptureResponse(wObj)).toThrow(/globalOriginPt/i);
      }
    }

    // Exact MAX_MACOS_WARNINGS (256) and MAX_MACOS_DISPLAYS (32) pass; +1 throws (kills > -> >= on lines 378 and 521)
    const warn256 = makeRawObj(undefined, {
      warnings: Array.from({ length: 256 }, (_, i) => ({ code: `w${i}`, message: `m${i}` })),
    });
    expect(parseMacOSCaptureResponse(warn256).warnings).toHaveLength(256);
    const warn257 = makeRawObj(undefined, {
      warnings: Array.from({ length: 257 }, (_, i) => ({ code: `w${i}`, message: `m${i}` })),
    });
    expect(() => parseMacOSCaptureResponse(warn257)).toThrow(/warnings count/i);

    const baseDisp = ((makeRawObj().displays as unknown[])[0]) as Record<string, unknown>;
    const disp32 = makeRawObj(undefined, { displays: Array.from({ length: 32 }, () => ({ ...baseDisp })) });
    expect(parseMacOSCaptureResponse(disp32).displays).toHaveLength(32);
    const disp33 = makeRawObj(undefined, { displays: Array.from({ length: 33 }, () => ({ ...baseDisp })) });
    expect(() => parseMacOSCaptureResponse(disp33)).toThrow(/displays count/i);

    // Exact option bounds on maxBytes/maxDepth/maxNodes (kills > -> >= on line 419)
    expect(parseMacOSCaptureResponse(makeRawObj(), { maxBytes: 20 * 1024 * 1024, maxDepth: 128, maxNodes: 50_000 }).status).toBe('ok');
    expect(() => parseMacOSCaptureResponse(makeRawObj(), { maxDepth: 129 })).toThrow(RangeError);
    expect(() => parseMacOSCaptureResponse(makeRawObj(), { maxNodes: 50_001 })).toThrow(RangeError);

    // stats.truncated preservation (kills line 368 force truncated: false)
    const truncObj = makeRawObj();
    Object.assign(truncObj.stats as Record<string, unknown>, { truncated: true, truncationReason: 'max_nodes' });
    expect(parseMacOSCaptureResponse(truncObj).stats?.truncated).toBe(true);
  });
});

describe('macOS mapper/snapshot.ts truncation, typography cap, and optional-field omission invariants', () => {
  it('preserves stats.truncated, adapterAtomsTruncated, typographyTruncated, and omits zero-length optional fields', () => {
    // 1. Clean snapshot with 0 typography samples and 0 virtual items omits typographySamples & virtualItemsSampled
    const minimalParsed = parseMacOSCaptureResponse(
      makeMacOSPayload({
        width: 800,
        height: 600,
        children: [
          { id: 'b1', role: 'AXButton', roleCategory: 'button', title: 'Save', rect: { x: 40, y: 80, w: 96, h: 32 } },
        ],
      }),
    );
    const minSnap = buildMacOSSnapshot(minimalParsed);
    expect(minSnap.typographySamples).toBeUndefined();
    expect(minSnap.typographyTruncated).toBeUndefined();
    expect('virtualItemsSampled' in (minSnap.stats ?? {})).toBe(false);
    expect(minSnap.stats?.samplingTruncated).toBe(false);
    expect(minSnap.macos?.truncation.truncated).toBe(false);
    expect(minSnap.macos?.truncation.adapterAtomsTruncated).toBe(false);

    // 2. Helper stats.truncated=true propagates to both stats.samplingTruncated and macos.truncation.truncated
    const helperTruncRaw = makeRawObj();
    Object.assign(helperTruncRaw.stats as Record<string, unknown>, { truncated: true, truncationReason: 'max_nodes' });
    const helperTruncSnap = buildMacOSSnapshot(parseMacOSCaptureResponse(helperTruncRaw));
    expect(helperTruncSnap.stats?.samplingTruncated).toBe(true);
    expect(helperTruncSnap.macos?.truncation.truncated).toBe(true);

    // 3. Adapter maxAtoms cap sets adapterAtomsTruncated=true and stats.samplingTruncated=true
    const manyButtons: MacNodeInput[] = Array.from({ length: 12 }, (_, i) => ({
      id: `btn-${i}`,
      role: 'AXButton',
      roleCategory: 'button',
      title: `Btn ${i}`,
      rect: { x: 20 + (i % 4) * 140, y: 80 + Math.floor(i / 4) * 50, w: 100, h: 32 },
    }));
    const atomCapSnap = buildMacOSSnapshot(
      parseMacOSCaptureResponse(makeMacOSPayload({ width: 800, height: 600, children: manyButtons })),
      { maxAtoms: 5 },
    );
    expect(atomCapSnap.macos?.truncation.adapterAtomsTruncated).toBe(true);
    expect(atomCapSnap.stats?.samplingTruncated).toBe(true);

    // 4. List rows populate virtualItemsSampled > 0; > 512 typography nodes trigger typographyTruncated=true
    const tableWithManyTypo: MacNodeInput[] = [
      {
        id: 'lst-1',
        role: 'AXList',
        roleCategory: 'list',
        rect: { x: 20, y: 60, w: 740, h: 500 },
        children: Array.from({ length: 3 }, (_, r) => ({
          id: `row-${r}`,
          role: 'AXRow',
          roleCategory: 'container',
          rect: { x: 20, y: 60 + r * 30, w: 740, h: 28 },
          children: [
            {
              id: `cell-${r}`,
              role: 'AXStaticText',
              roleCategory: 'text',
              title: `Row ${r}`,
              rect: { x: 30, y: 64 + r * 30, w: 120, h: 18 },
              typography: { fontSize: 13, fontWeight: 400, lineHeight: 18 },
            },
          ],
        })),
      },
      ...Array.from({ length: 520 }, (_, i) => ({
        id: `t-${i}`,
        role: 'AXStaticText',
        roleCategory: 'text' as const,
        title: `Item ${i}`,
        rect: { x: 20 + (i % 10) * 70, y: 180 + Math.floor(i / 10) * 7, w: 64, h: 6 },
        typography: { fontSize: 13, fontWeight: 400, lineHeight: 16 },
      })),
    ];
    const typoCapSnap = buildMacOSSnapshot(
      parseMacOSCaptureResponse(makeMacOSPayload({ width: 800, height: 600, children: tableWithManyTypo })),
    );
    expect((typoCapSnap.stats?.virtualItemsSampled ?? 0)).toBeGreaterThan(0);
    expect((typoCapSnap.typographySamples?.length ?? 0)).toBeGreaterThan(0);
    expect(typoCapSnap.typographyTruncated).toBe(true);
  });
});
