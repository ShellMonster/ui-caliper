import { describe, expect, it } from 'vitest';
import {
  evaluateIconAccessibleNames,
  evaluateTargets,
} from '../../../src/core/target-guidelines.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { GuidelineItem } from '../../../src/core/types/l1/guideline.js';
import { makeBox, makeVisualAtom } from './_helpers.js';

type TargetRuleInput = Parameters<typeof evaluateTargets>[0];

const VIEWPORT: BoxRect = makeBox(0, 0, 1280, 800);

// Independent literal rule contracts (24px / 8dp / 20pt) decoupled from production catalog
const WEB_RULE = {
  id: 'web-target-size-minimum',
  level: 'info',
  basis: 'platform-recommendation',
  autoFix: false,
  affectsScore: false,
  affectsGate: false,
  action: 'review',
  platform: 'web',
  profile: 'web-wcag',
  unit: 'px',
  reference: 'target',
  referenceValue: 24,
  source: 'https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum',
  message: { zh: 'web-24px-zh', en: 'web-24px-en' },
  exceptions: { zh: 'web-exc-zh', en: 'web-exc-en' },
} as unknown as TargetRuleInput;

const ANDROID_RULE = {
  id: 'android-touch-target-spacing',
  level: 'info',
  basis: 'platform-recommendation',
  autoFix: false,
  affectsScore: false,
  affectsGate: false,
  action: 'review',
  platform: 'android',
  profile: 'material3',
  unit: 'dp',
  reference: 'hitRect',
  referenceValue: 8,
  source: 'https://support.google.com/accessibility/android/answer/7101858',
  message: { zh: 'android-8dp-zh', en: 'android-8dp-en' },
  exceptions: { zh: 'android-exc-zh', en: 'android-exc-en' },
} as unknown as TargetRuleInput;

const MACOS_RULE = {
  id: 'macos-pointer-target-size',
  level: 'info',
  basis: 'platform-recommendation',
  autoFix: false,
  affectsScore: false,
  affectsGate: false,
  action: 'review',
  platform: 'macos',
  profile: 'macos-hig',
  unit: 'pt',
  reference: 'target',
  referenceValue: 20,
  source: 'https://developer.apple.com/design/human-interface-guidelines/accessibility',
  message: { zh: 'macos-20pt-zh', en: 'macos-20pt-en' },
  exceptions: { zh: 'macos-exc-zh', en: 'macos-exc-en' },
} as unknown as TargetRuleInput;

function makeTargetAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  const rect = makeBox(left, top, width, height);
  return makeVisualAtom(id, { rect, hitRect: rect, visibleRect: rect, ...overrides });
}

function targetMeasured(item: GuidelineItem): {
  readonly width: number;
  readonly height: number;
  readonly bounds: 'measured' | 'layout' | 'estimated';
  readonly gap?: number;
  readonly centerDistance?: number;
  readonly rectangleDistance?: number;
} {
  expect('bounds' in item.measured).toBe(true);
  if (!('bounds' in item.measured)) throw new Error('expected target measured payload');
  return item.measured;
}

function unwrapItems(
  res: { readonly skipReason: string } | { readonly items: GuidelineItem[]; readonly truncated: number },
  label = 'result',
): { readonly items: GuidelineItem[]; readonly truncated: number } {
  expect('items' in res).toBe(true);
  if (!('items' in res)) throw new Error(`expected items for ${label}`);
  return res;
}

describe('evaluateTargets: interactivity, viewport visibility, and webTargetRect clipping', () => {
  it('filters disabled, unpainted, inline links, and non-interactive controls across web and native', () => {
    const webSkipped: VisualAtom[] = [
      makeTargetAtom('dis', 10, 10, 16, 16, { isDisabled: true }),
      makeTargetAtom('unp', 12, 10, 16, 16, { isUnpaintedOverlay: true }),
      makeTargetAtom('inl', 14, 10, 16, 16, { tag: 'a', isInlineLink: true }),
      makeTargetAtom('txt', 16, 10, 16, 16, { kind: 'heading', subKind: 'heading', tag: 'div' }),
    ];
    expect(evaluateTargets(WEB_RULE, webSkipped, VIEWPORT, 'en')).toEqual({ skipReason: 'no-applicable-rules' });

    const nativeSkipped: VisualAtom[] = [
      makeTargetAtom('lbl', 10, 10, 16, 16, { subKind: 'label' }),
      makeTargetAtom('ctext', 12, 10, 16, 16, { controlTag: 'text' }),
      makeTargetAtom('card', 14, 10, 16, 16, { kind: 'card' }),
    ];
    expect(evaluateTargets(MACOS_RULE, nativeSkipped, VIEWPORT, 'en')).toEqual({ skipReason: 'no-applicable-rules' });

    const byRoleAndTag: VisualAtom[] = [
      makeTargetAtom('role-a', 20, 20, 16, 16, { kind: 'heading', tag: 'span', role: 'switch', subKind: undefined }),
      makeTargetAtom('ctag-b', 38, 20, 16, 16, { kind: 'control', tag: 'div', subKind: undefined, controlTag: 'icon-button' }),
    ];
    const res = unwrapItems(evaluateTargets(WEB_RULE, byRoleAndTag, VIEWPORT, 'en'));
    expect(res.items.length).toBe(2);
    expect(res.items[0].id).toBe('web-target-size-minimum');
  });

  it('enforces exact viewport visibility edges and clipped zero-area webTargetRect rejection', () => {
    const offscreen: VisualAtom[] = [
      makeTargetAtom('w0', 10, 10, 0, 16),
      makeTargetAtom('h0', 10, 10, 16, 0),
      makeTargetAtom('at-right', 1280, 10, 16, 16),
      makeTargetAtom('at-left', -16, 10, 16, 16),
      makeTargetAtom('at-bottom', 10, 800, 16, 16),
      makeTargetAtom('at-top', 10, -16, 16, 16),
    ];
    expect(evaluateTargets(WEB_RULE, offscreen, VIEWPORT, 'en')).toEqual({ skipReason: 'no-applicable-rules' });

    const disjointHoriz = makeTargetAtom('dj-x', 10, 10, 16, 16, {
      hitRect: makeBox(100, 10, 16, 16),
      visibleRect: makeBox(10, 10, 90, 16),
    });
    const disjointVert = makeTargetAtom('dj-y', 10, 10, 16, 16, {
      hitRect: makeBox(10, 100, 16, 16),
      visibleRect: makeBox(10, 10, 16, 90),
    });
    expect(evaluateTargets(WEB_RULE, [disjointHoriz, disjointVert], VIEWPORT, 'en')).toEqual({
      skipReason: 'insufficient-evidence',
    });

    const clippedA = makeTargetAtom('clip-a', 10, 10, 20, 20, {
      hitRect: makeBox(10, 10, 20, 20),
      visibleRect: makeBox(14, 12, 14, 14),
    });
    const neighborB = makeTargetAtom('nb-b', 30, 12, 30, 30);
    const clippedRes = unwrapItems(evaluateTargets(WEB_RULE, [clippedA, neighborB], VIEWPORT, 'en'));
    expect(clippedRes.items.length).toBe(1);
    expect(clippedRes.items[0].measured).toEqual({
      width: 14,
      height: 14,
      bounds: 'measured',
      centerDistance: Math.hypot(21 - 45, 19 - 27),
      rectangleDistance: 9,
    });
  });
});

describe('evaluateTargets: web sliver and viewport-vertical-clip knife-edges', () => {
  it('skips clipped sliver subjects on both height and width axes while flagging exact boundary non-slivers', () => {
    const blocker = makeTargetAtom('blk', 198, 100, 40, 40);

    const heightSliver = makeTargetAtom('h-sliv', 180, 100, 16, 16, {
      hitRect: makeBox(180, 100, 16, 16),
      visibleRect: makeBox(180, 100, 16, 5.5),
    });
    expect(unwrapItems(evaluateTargets(WEB_RULE, [heightSliver, blocker], VIEWPORT, 'en')).items.length).toBe(0);

    const hNonSliverCases = [
      { name: 'visH-eq-6', top: 100, hitH: 20, visH: 6 },
      { name: 'hitH-lt-16', top: 100, hitH: 15.5, visH: 5 },
      { name: 'ratio-eq-035', top: 0, hitH: 16, visH: 5.6 },
    ];
    for (const c of hNonSliverCases) {
      const peer = makeTargetAtom(`blk-h-${c.name}`, 198, c.top, 40, 40);
      const a = makeTargetAtom(c.name, 180, c.top, 16, c.hitH, {
        hitRect: makeBox(180, c.top, 16, c.hitH),
        visibleRect: makeBox(180, c.top, 16, c.visH),
      });
      expect(unwrapItems(evaluateTargets(WEB_RULE, [a, peer], VIEWPORT, 'en'), c.name).items.length).toBe(1);
    }

    const widthSliver = makeTargetAtom('w-sliv', 194, 100, 16, 16, {
      hitRect: makeBox(194, 100, 16, 16),
      visibleRect: makeBox(194, 100, 5.5, 16),
    });
    expect(unwrapItems(evaluateTargets(WEB_RULE, [widthSliver, blocker], VIEWPORT, 'en')).items.length).toBe(0);

    const wNonSliverCases = [
      { name: 'visW-eq-6', left: 193, hitW: 20, visW: 6, peerLeft: 198 },
      { name: 'hitW-lt-16', left: 193, hitW: 15.5, visW: 5, peerLeft: 198 },
      { name: 'w-ratio-eq-035', left: 0, hitW: 16, visW: 5.6, peerLeft: 8 },
    ];
    for (const c of wNonSliverCases) {
      const peer = makeTargetAtom(`blk-w-${c.name}`, c.peerLeft, 100, 40, 40);
      const a = makeTargetAtom(c.name, c.left, 100, c.hitW, 16, {
        hitRect: makeBox(c.left, 100, c.hitW, 16),
        visibleRect: makeBox(c.left, 100, c.visW, 16),
      });
      expect(unwrapItems(evaluateTargets(WEB_RULE, [a, peer], VIEWPORT, 'en'), c.name).items.length).toBe(1);
    }
  });

  it('skips viewport top/bottom vertical clips when unclipped hit >= 24x24 and flags non-qualifying clips', () => {
    const bottomPeer = makeTargetAtom('bp', 62, 770, 40, 30);
    const topPeer = makeTargetAtom('tp', 62, 0, 40, 30);

    const skippedClips: VisualAtom[] = [
      makeTargetAtom('vc-bot', 40, 785, 24, 24, { hitRect: makeBox(40, 785, 24, 24), visibleRect: makeBox(40, 785, 24, 15) }),
      makeTargetAtom('vc-bot-05', 40, 785, 24, 24, { hitRect: makeBox(40, 785, 24, 24), visibleRect: makeBox(40, 785, 24, 14.5) }),
      makeTargetAtom('vc-top-05', 40, -9, 24, 24, { hitRect: makeBox(40, -9, 24, 24), visibleRect: makeBox(40, 0.5, 24, 14.5) }),
      makeTargetAtom('vc-left-05', 40, 785, 24, 24, { hitRect: makeBox(40, 785, 24, 24), visibleRect: makeBox(40.5, 785, 23.5, 15) }),
      makeTargetAtom('vc-right-05', 40, 785, 24, 24, { hitRect: makeBox(40, 785, 24, 24), visibleRect: makeBox(40, 785, 23.5, 15) }),
    ];
    for (const candidate of skippedClips) {
      const peer = candidate.id === 'vc-top-05' ? topPeer : bottomPeer;
      expect(unwrapItems(evaluateTargets(WEB_RULE, [candidate, peer], VIEWPORT, 'en'), candidate.id).items.length).toBe(0);
    }

    const failingClips: VisualAtom[] = [
      makeTargetAtom('vc-narrow-w', 40, 785, 23, 24, { hitRect: makeBox(40, 785, 23, 24), visibleRect: makeBox(40, 785, 23, 15) }),
      makeTargetAtom('vc-short-h', 40, 785, 24, 23, { hitRect: makeBox(40, 785, 24, 23), visibleRect: makeBox(40, 785, 24, 15) }),
      makeTargetAtom('vc-bot-eq', 40, 776, 24, 24, { hitRect: makeBox(40, 776, 24, 24), visibleRect: makeBox(40, 785, 24, 15) }),
      makeTargetAtom('vc-top-eq', 40, 0, 24, 24, { hitRect: makeBox(40, 0, 24, 24), visibleRect: makeBox(40, 0, 24, 15) }),
      makeTargetAtom('vc-bot-052', 40, 785, 24, 24, { hitRect: makeBox(40, 785, 24, 24), visibleRect: makeBox(40, 785, 24, 14.48) }),
      makeTargetAtom('vc-top-052', 40, -9, 24, 24, { hitRect: makeBox(40, -9, 24, 24), visibleRect: makeBox(40, 0.52, 24, 14.48) }),
      makeTargetAtom('vc-left-052', 40, 785, 24, 24, { hitRect: makeBox(40, 785, 24, 24), visibleRect: makeBox(40.52, 785, 23.48, 15) }),
      makeTargetAtom('vc-right-052', 40, 785, 24, 24, { hitRect: makeBox(40, 785, 24, 24), visibleRect: makeBox(40, 785, 23.48, 15) }),
    ];
    for (const candidate of failingClips) {
      const peer = candidate.id.startsWith('vc-top') ? topPeer : bottomPeer;
      const r = unwrapItems(evaluateTargets(WEB_RULE, [candidate, peer], VIEWPORT, 'en'), candidate.id);
      expect(r.items.length).toBe(1);
      expect(r.items[0].atomIds[0]).toBe(candidate.id);
    }

    // rect.height === limit (24) is NOT a viewport vertical clip -> peerForCenter uses visible rect (midY=788), not hitRect (midY=791)
    const subjAbove = makeTargetAtom('subj-above', 44, 758, 16, 16);
    const clippedEq24 = makeTargetAtom('vc-h-eq-24', 40, 776, 24, 30, {
      hitRect: makeBox(40, 776, 24, 30),
      visibleRect: makeBox(40, 776, 24, 24),
    });
    const resEq24 = unwrapItems(evaluateTargets(WEB_RULE, [subjAbove, clippedEq24], VIEWPORT, 'en'));
    expect(resEq24.items.length).toBe(1);
    expect(targetMeasured(resEq24.items[0]).centerDistance).toBe(22);
  });

  it('uses unclipped hitRect center for skipped clipped neighbor while keeping visible box for rectangleDistance', () => {
    const a = makeTargetAtom('subj-a', 44, 764, 16, 16);
    const clippedLargePeer = makeTargetAtom('clip-large-b', 40, 785, 24, 24, {
      hitRect: makeBox(40, 785, 24, 24),
      visibleRect: makeBox(40, 785, 24, 15),
    });
    expect(unwrapItems(evaluateTargets(WEB_RULE, [a, clippedLargePeer], VIEWPORT, 'en')).items.length).toBe(0);

    const a2 = makeTargetAtom('subj-a2', 40, 773, 16, 16);
    const clippedSmallPeer = makeTargetAtom('clip-small-b', 40, 795, 16, 16, {
      hitRect: makeBox(40, 795, 16, 16),
      visibleRect: makeBox(40, 795, 16, 5),
    });
    const hitRes = unwrapItems(evaluateTargets(WEB_RULE, [a2, clippedSmallPeer], VIEWPORT, 'en'));
    expect(hitRes.items.length).toBe(1);
    expect(hitRes.items[0].measured).toEqual({
      width: 16,
      height: 16,
      bounds: 'measured',
      centerDistance: 22,
      rectangleDistance: 14,
    });
  });
});

describe('evaluateTargets: WCAG tangency, exclusions, ancestor sets, macOS, Android, and caps', () => {
  it('enforces exact 24px spacing-circle tangency, single witness break, overlay isolation, and near-origin bounds', () => {
    const aHit = makeTargetAtom('a-hit', 100, 100, 16, 16);
    const pHitX = makeTargetAtom('p-hit-x', 119.9, 90, 40, 40);
    const pHitY = makeTargetAtom('p-hit-y', 90, 119.9, 40, 40);
    const resHit = unwrapItems(evaluateTargets(WEB_RULE, [aHit, pHitX, pHitY], VIEWPORT, 'zh'));
    expect(resHit.items.length).toBe(1);
    expect(resHit.items[0].atomIds[0]).toBe('a-hit');

    const pTanX = makeTargetAtom('p-tan-x', 120, 90, 40, 40);
    const pTanY = makeTargetAtom('p-tan-y', 90, 120, 40, 40);
    expect(unwrapItems(evaluateTargets(WEB_RULE, [aHit, pTanX, pTanY], VIEWPORT, 'en')).items.length).toBe(0);

    const s1 = makeTargetAtom('s1', 200, 200, 16, 16);
    const s2Hit = makeTargetAtom('s2-hit', 200, 223.9, 16, 16);
    const sResHit = unwrapItems(evaluateTargets(WEB_RULE, [s1, s2Hit], VIEWPORT, 'en'));
    expect(sResHit.items.length).toBe(2);
    expect(targetMeasured(sResHit.items[0]).centerDistance).toBeCloseTo(23.9, 6);
    expect(targetMeasured(sResHit.items[0]).rectangleDistance).toBeCloseTo(15.9, 6);

    const s2Clean = makeTargetAtom('s2-clean', 200, 224, 16, 16);
    expect(unwrapItems(evaluateTargets(WEB_RULE, [s1, s2Clean], VIEWPORT, 'en')).items.length).toBe(0);

    const deepAncestors = ['g1', 'g2', 'g3', 'g4', 'parent-5'];
    const parentSmall = makeTargetAtom('parent-5', 300, 300, 16, 16);
    const childDeep = makeTargetAtom('child-deep', 302, 302, 16, 16, { ancestorAtomIds: deepAncestors });
    const childShallow = makeTargetAtom('child-shallow', 304, 304, 16, 16, { ancestorAtomIds: ['x1', 'x2', 'x3', 'parent-5'] });
    const diffOverlay = makeTargetAtom('diff-ov', 302, 302, 16, 16, { fixedOverlayGroupId: 'modal-1' });
    const exclRes = unwrapItems(evaluateTargets(WEB_RULE, [parentSmall, childDeep, childShallow, diffOverlay], VIEWPORT, 'en'));
    expect(exclRes.items.map(i => i.atomIds)).toEqual([
      ['child-deep', 'child-shallow'],
      ['child-shallow', 'child-deep'],
    ]);

    // Near-origin web spatial query bounds (midX < 24 and midY < 24) keep negative minX/minY search range
    expect(
      unwrapItems(evaluateTargets(WEB_RULE, [makeTargetAtom('orig-ax', 2, 50, 16, 16), makeTargetAtom('orig-l', 0, 50, 12, 12)], VIEWPORT, 'en')).items.length,
    ).toBe(2);
    expect(
      unwrapItems(evaluateTargets(WEB_RULE, [makeTargetAtom('orig-ay', 50, 2, 16, 16), makeTargetAtom('orig-t', 50, 0, 12, 12)], VIEWPORT, 'en')).items.length,
    ).toBe(2);

    // Exact IEEE-754 epsilon boundaries: rectDist === 12 - eps and centerDist === 24 - eps are NOT flagged (< vs <=)
    const eps500 = 500 * 1e-9;
    expect(
      unwrapItems(evaluateTargets(WEB_RULE, [makeTargetAtom('eq-r-a', 0, 484, 8, 16), makeTargetAtom('eq-r-p', 16 - eps500, 460, 40, 40)], VIEWPORT, 'en')).items.length,
    ).toBe(0);
    expect(
      unwrapItems(evaluateTargets(WEB_RULE, [makeTargetAtom('eq-c-a', 0, 484, 16, 16), makeTargetAtom('eq-c-b', 24 - eps500, 484, 16, 16)], VIEWPORT, 'en')).items.length,
    ).toBe(0);
  });

  it('enforces macOS exclusions, half-hidden clip knife-edge, exact limit-eps boundary, and cap', () => {
    const halfHidden = makeTargetAtom('mac-half', 20, 20, 18, 18, { visibleRect: makeBox(20, 20, 18, 8.9) });
    const exactHalf = makeTargetAtom('mac-exact-half', 60, 20, 18, 18, { visibleRect: makeBox(60, 20, 18, 9.0) });
    const edgeHandle = makeTargetAtom('mac-edge', 100, 20, 16, 16, { isEdgeHandle: true });
    const splitter1 = makeTargetAtom('mac-sp1', 140, 20, 16, 16, { tag: 'Splitter' });
    const splitter2 = makeTargetAtom('mac-sp2', 180, 20, 16, 16, { tag: 'AXSplitter' });
    const exact20 = makeTargetAtom('mac-ok', 220, 20, 20, 20);
    const exactLimitMinusEps = makeTargetAtom('mac-eps', 100, 100, 20 - 200 * 1e-9, 100);
    const res = unwrapItems(
      evaluateTargets(MACOS_RULE, [halfHidden, exactHalf, edgeHandle, splitter1, splitter2, exact20, exactLimitMinusEps], VIEWPORT, 'en'),
    );
    expect(res.items.map(i => i.atomIds)).toEqual([['mac-exact-half']]);
    expect(res.items[0].scope).toBe('control');
    expect(res.truncated).toBe(0);

    const many = Array.from({ length: 22 }, (_, i) => makeTargetAtom(`m-${i}`, 20 + i * 30, 100, 16, 16));
    const capped = unwrapItems(evaluateTargets(MACOS_RULE, many, VIEWPORT, 'en'));
    expect(capped.items.length).toBe(20);
    expect(capped.truncated).toBe(2);
  });

  it('enforces Android measured-only skips, pair dedupe, gap knife-edges, near-origin bounds, and truncation', () => {
    const layoutOnly = makeTargetAtom('and-layout', 20, 20, 48, 48, { hitRect: undefined });
    expect(evaluateTargets(ANDROID_RULE, [layoutOnly], VIEWPORT, 'en')).toEqual({ skipReason: 'missing-measured-hit-rect' });

    const singleMeasured = makeTargetAtom('and-1', 20, 20, 48, 48);
    expect(evaluateTargets(ANDROID_RULE, [singleMeasured, layoutOnly], VIEWPORT, 'en')).toEqual({ skipReason: 'insufficient-hit-rects' });

    // Exactly 2 measured targets must evaluate (kills `< 2` -> `<= 2` and `< 3`)
    expect(
      unwrapItems(evaluateTargets(ANDROID_RULE, [makeTargetAtom('p1', 20, 20, 40, 40), makeTargetAtom('p2', 64, 20, 40, 40)], VIEWPORT, 'en')).items.length,
    ).toBe(1);

    // Near-origin Android query bounds (left < 8 and top < 8) with right/bottom atom having smaller id so it queries left/up
    expect(
      unwrapItems(evaluateTargets(ANDROID_RULE, [makeTargetAtom('nx-z', 0, 100, 2, 40), makeTargetAtom('nx-a', 5, 100, 40, 40)], VIEWPORT, 'en')).items.length,
    ).toBe(1);
    expect(
      unwrapItems(evaluateTargets(ANDROID_RULE, [makeTargetAtom('ny-t', 100, 0, 40, 2), makeTargetAtom('ny-b', 100, 5, 40, 40)], VIEWPORT, 'en')).items.length,
    ).toBe(1);

    // Exact IEEE-754 epsilon boundaries for Android gap === eps and gap === 8 - eps
    const eps500 = 500 * 1e-9;
    expect(
      unwrapItems(evaluateTargets(ANDROID_RULE, [makeTargetAtom('ge-1', 0, 460, 1e-9, 40), makeTargetAtom('ge-2', 1e-9 + eps500, 460, 40, 40)], VIEWPORT, 'en')).items.length,
    ).toBe(0);
    const eps102 = 102 * 1e-9;
    expect(
      unwrapItems(evaluateTargets(ANDROID_RULE, [makeTargetAtom('gl-1', 0, 62, 4, 40), makeTargetAtom('gl-2', 4 + (8 - eps102), 62, 40, 40)], VIEWPORT, 'en')).items.length,
    ).toBe(0);

    const a1 = makeTargetAtom('a1', 20, 20, 40, 40);
    const a2Touching = makeTargetAtom('a2', 60, 20, 40, 40);
    const a3Close = makeTargetAtom('a3', 107.9, 20, 40, 40);
    const a4Exact8 = makeTargetAtom('a4', 155.9, 20, 40, 40);
    const b1 = makeTargetAtom('b1', 20, 200, 40, 40);
    const b2Diag = makeTargetAtom('b2', 63, 244, 40, 40);
    const andRes = unwrapItems(evaluateTargets(ANDROID_RULE, [a4Exact8, a3Close, a2Touching, a1, b2Diag, b1], VIEWPORT, 'en'));
    expect(andRes.items.length).toBe(2);
    expect(andRes.items[0].atomIds).toEqual(['a2', 'a3']);
    expect(targetMeasured(andRes.items[0]).gap).toBeCloseTo(7.9, 6);
    expect(andRes.items[0].scope).toBe('pair');
    expect(andRes.items[1].atomIds).toEqual(['b1', 'b2']);
    expect(targetMeasured(andRes.items[1]).gap).toBe(5);

    const denseWeb = Array.from({ length: 135 }, (_, i) => makeTargetAtom(`dw-${i}`, 50 + (i % 5), 50 + Math.floor(i / 40), 16, 16));
    expect(evaluateTargets(WEB_RULE, denseWeb, VIEWPORT, 'en')).toEqual({ skipReason: 'candidates-truncated' });
    const denseAndroid = Array.from({ length: 135 }, (_, i) => makeTargetAtom(`da-${i}`, 50 + (i % 5), 50 + Math.floor(i / 40), 32, 32));
    expect(evaluateTargets(ANDROID_RULE, denseAndroid, VIEWPORT, 'en')).toEqual({ skipReason: 'candidates-truncated' });
  });
});

describe('evaluateIconAccessibleNames: candidate filtering, validation, skip reasons, and caps', () => {
  it('filters non-controls, non-icon controls, excluded flags, viewport edges, dedupe, and skip reasons', () => {
    const ignored: VisualAtom[] = [
      makeTargetAtom('ic-text', 10, 10, 24, 24, { kind: 'heading', isGraphicControl: true, accessibleNameState: 'empty' }),
      makeTargetAtom('ic-plain-btn', 10, 10, 80, 32, { isGraphicControl: false, controlTag: 'button', accessibleNameState: 'empty' }),
      makeTargetAtom('ic-dis', 10, 10, 24, 24, { isGraphicControl: true, isDisabled: true, accessibleNameState: 'empty' }),
      makeTargetAtom('ic-unp', 10, 10, 24, 24, { isGraphicControl: true, isUnpaintedOverlay: true, accessibleNameState: 'empty' }),
      makeTargetAtom('ic-logo', 10, 10, 24, 24, { isGraphicControl: true, isBrandLogo: true, accessibleNameState: 'empty' }),
      makeTargetAtom('ic-undef', 10, 10, 24, 24, { isGraphicControl: true, accessibleNameState: undefined }),
      makeTargetAtom('ic-w0', 10, 10, 0, 24, { isGraphicControl: true, accessibleNameState: 'empty' }),
      makeTargetAtom('ic-h0', 10, 10, 24, 0, { isGraphicControl: true, accessibleNameState: 'empty' }),
      makeTargetAtom('ic-left', -24, 10, 24, 24, { isGraphicControl: true, accessibleNameState: 'empty' }),
      makeTargetAtom('ic-right', 1280, 10, 24, 24, { isGraphicControl: true, accessibleNameState: 'empty' }),
      makeTargetAtom('ic-top', 10, -24, 24, 24, { isGraphicControl: true, accessibleNameState: 'empty' }),
      makeTargetAtom('ic-bot', 10, 800, 24, 24, { isGraphicControl: true, accessibleNameState: 'empty' }),
    ];
    expect(evaluateIconAccessibleNames(ignored, VIEWPORT, 'px', 'en')).toEqual({ skipReason: 'no-icon-controls' });

    const onlyUnknown = [makeTargetAtom('ic-unk', 20, 20, 24, 24, { controlTag: 'icon-button', accessibleNameState: 'unknown' })];
    expect(evaluateIconAccessibleNames(onlyUnknown, VIEWPORT, 'dp', 'zh')).toEqual({ skipReason: 'accessible-name-unknown' });

    const onlyPresent = [makeTargetAtom('ic-ok', 20, 20, 24, 24, { isGraphicControl: true, accessibleNameState: 'present' })];
    expect(evaluateIconAccessibleNames(onlyPresent, VIEWPORT, 'pt', 'en')).toEqual({ items: [], truncated: 0 });
  });

  it('deduplicates ids, merges extraIconTargets, applies MAX_GUIDELINE_ITEMS cap, and validates malformed extra targets', () => {
    const base = makeTargetAtom('dup-1', 20, 20, 24, 24, {
      isGraphicControl: true,
      accessibleNameState: 'empty',
      regionId: 'toolbar',
    });
    const extraDup = {
      id: 'dup-1',
      selector: '#dup-1-extra',
      kind: 'control',
      isGraphicControl: true,
      rect: { left: 20, top: 20, right: 44, bottom: 44, width: 24, height: 24 },
      accessibleNameState: 'empty',
    } as unknown as VisualAtom;
    const extraValid = {
      id: 'extra-2',
      selector: '#extra-2',
      kind: 'control',
      controlTag: 'icon-button',
      visibleRect: { left: 60, top: 20, right: 84, bottom: 44, width: 24, height: 24 },
      rect: { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
      accessibleNameState: 'empty',
      regionId: '',
    } as unknown as VisualAtom;

    const merged = unwrapItems(evaluateIconAccessibleNames([base], VIEWPORT, 'px', 'en', [extraDup, extraValid], 2.9));
    expect(merged.items.map(i => ({ id: i.atomIds[0], scope: i.scope, unit: i.unit }))).toEqual([
      { id: 'dup-1', scope: 'toolbar', unit: 'px' },
      { id: 'extra-2', scope: 'main', unit: 'px' },
    ]);
    expect(merged.truncated).toBe(2);

    const many = Array.from({ length: 22 }, (_, i) =>
      makeTargetAtom(`icon-${i}`, 20 + i * 30, 60, 24, 24, { isGraphicControl: true, accessibleNameState: 'empty' }),
    );
    const capped = unwrapItems(evaluateIconAccessibleNames(many, VIEWPORT, 'px', 'zh', undefined, -5));
    expect(capped.items.length).toBe(20);
    expect(capped.truncated).toBe(2);

    expect(() => evaluateIconAccessibleNames([], VIEWPORT, 'px', 'en', 'not-an-array' as unknown as VisualAtom[])).toThrow(TypeError);
    expect(() => evaluateIconAccessibleNames([], VIEWPORT, 'px', 'en', [null as unknown as VisualAtom])).toThrow(TypeError);
    expect(() => evaluateIconAccessibleNames([], VIEWPORT, 'px', 'en', [{ id: '', selector: '#x', rect: VIEWPORT } as unknown as VisualAtom])).toThrow(TypeError);
    expect(() => evaluateIconAccessibleNames([], VIEWPORT, 'px', 'en', [{ id: 'x', selector: '', rect: VIEWPORT } as unknown as VisualAtom])).toThrow(TypeError);
    expect(() => evaluateIconAccessibleNames([], VIEWPORT, 'px', 'en', [{ id: 'x', selector: '#x', rect: 'bad' } as unknown as VisualAtom])).toThrow(TypeError);
    expect(() =>
      evaluateIconAccessibleNames([], VIEWPORT, 'px', 'en', [{
        id: 'x',
        selector: '#x',
        rect: { left: 0, top: 0, right: Number.NaN, bottom: 10, width: 10, height: 10 },
      } as unknown as VisualAtom]),
    ).toThrow(RangeError);
  });
});
