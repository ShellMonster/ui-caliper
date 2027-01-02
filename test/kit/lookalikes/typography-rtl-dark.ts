import { collectExpectedAtomIds, type SceneSpec } from '../scene-dsl/types.js';
import { resolveBaseOpts, type LookalikeOptions, type LookalikePair } from './types.js';

/**
 * HN-09: Multi-script typography (Latin descender 'Deploying', short numeric pill 'v2.4',
 * CJK, RTL, currency/Semver).
 */
export function buildHN09MultiScriptTypography(options: LookalikeOptions = {}): LookalikePair {
  const { ox, oy, faultDelta, scaleFactor, vw, vh } = resolveBaseOpts(options);
  const baseX = 24 + ox;
  const baseY = 28 + oy;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-09-multiscript-fault' : 'hn-09-multiscript-clean',
    title: 'HN-09 Multi-Script Typography & RTL',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir: options.dir ?? 'ltr',
    elements: [
      {
        id: 'typo-h1',
        kind: 'heading',
        text: 'Release Overview',
        aria: { level: 1 },
        rect: { x: baseX, y: baseY, width: 280, height: 32 },
        typography: { fontSize: fault ? 16 : 24, fontWeight: 700, lineHeight: 32 },
        expectAtom: true,
      },
      {
        id: 'typo-h2',
        kind: 'heading',
        text: 'Deployment Status',
        aria: { level: 2 },
        rect: { x: baseX, y: baseY + 44, width: 280, height: 28 },
        typography: { fontSize: fault ? 24 : 18, fontWeight: 600, lineHeight: 26 },
        expectAtom: true,
      },
      {
        id: 'pill-descender',
        kind: 'pill',
        text: 'Deploying',
        rect: { x: baseX, y: baseY + 84, width: 96, height: 28 },
        surface: { backgroundColor: '#dbeafe', borderRadius: 14, opaque: true },
        typography: { fontSize: 13, fontWeight: 500, lineHeight: 18 },
        expectAtom: true,
      },
      {
        id: 'pill-semver',
        kind: 'pill',
        text: 'v2.4',
        rect: { x: baseX + 108, y: baseY + 84, width: 52, height: 28 },
        surface: { backgroundColor: '#dcfce7', borderRadius: 14, opaque: true },
        typography: { fontSize: 13, fontWeight: 600, lineHeight: 18 },
        expectAtom: true,
      },
      {
        id: 'pill-cjk',
        kind: 'pill',
        text: '系统状态',
        rect: { x: baseX + 172, y: baseY + 84, width: 76, height: 28 },
        surface: { backgroundColor: '#f1f5f9', borderRadius: 14, opaque: true },
        typography: { fontSize: 13, fontWeight: 500, lineHeight: 18 },
        expectAtom: true,
      },
      {
        id: 'btn-rtl',
        kind: 'button',
        text: 'الإعدادات',
        dir: 'rtl',
        rect: { x: baseX, y: baseY + 128, width: 112, height: 36 },
        surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 8, opaque: true },
        typography: { fontSize: 14, lineHeight: 20 },
        expectAtom: true,
      },
      {
        id: 'btn-currency',
        kind: 'button',
        text: '$1,299.00 · 2.14.0',
        rect: {
          x: baseX + 124,
          y: baseY + 128 + (fault ? faultDelta : 0),
          width: 156,
          height: 36,
        },
        surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 8, opaque: true },
        typography: { fontSize: fault ? 20 : 14, lineHeight: 20 },
        expectAtom: true,
      },
    ],
  });

  const clean = makeScene(false);
  return {
    id: 'HN-09',
    name: 'Multi-Script Typography (Descenders, Semver, CJK, RTL)',
    family: 'typography-rtl-dark',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'typo-h2',
      expectedRuleFamily: 'typography-hierarchy-inversion',
      signedDeltaPx: faultDelta,
      description: 'Inverts H1/H2 font size hierarchy and drifts peer currency button font size & Y-rail.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-14: Dark canvas legitimate bright widgets (Sparkline, soft-shadow light card, rounded avatar).
 */
export function buildHN14DarkCanvasWidgets(options: LookalikeOptions = {}): LookalikePair {
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts(options);
  const baseX = 24 + ox;
  const baseY = 24 + oy;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-14-dark-canvas-fault' : 'hn-14-dark-canvas-clean',
    title: 'HN-14 Dark Canvas Legitimate Bright Widgets',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    theme: 'dark',
    backgroundColor: '#0f172a',
    backdrops: [
      {
        id: 'dark-canvas-bg',
        kind: 'dark-canvas',
        rect: { x: 0, y: 0, width: vw, height: vh },
        background: '#0f172a',
        zIndex: 0,
      },
    ],
    elements: [
      {
        id: 'dark-avatar-btn',
        kind: 'icon-button',
        aria: { label: 'User profile' },
        rect: { x: baseX, y: baseY, width: 36, height: 36 },
        surface: { backgroundColor: '#f8fafc', borderRadius: 18, opaque: true },
        expectAtom: true,
      },
      {
        id: 'dark-sparkline-card',
        kind: 'card',
        rect: { x: baseX, y: baseY + 52, width: 220, height: 120 },
        surface: {
          backgroundColor: '#1e293b',
          borderColor: '#334155',
          borderRadius: 12,
          opaque: true,
        },
        expectAtom: true,
        children: [
          {
            id: 'sparkline-metric',
            kind: 'button',
            text: '+14.2%',
            rect: { x: baseX + 16, y: baseY + 68, width: 84, height: 28 },
            surface: { backgroundColor: '#0ea5e9', borderRadius: 6, opaque: true },
            typography: { fontSize: 13, fontWeight: 600, color: '#ffffff' },
            expectAtom: true,
          },
          {
            id: 'sparkline-graphic',
            kind: 'graphic',
            rect: { x: baseX + 16, y: baseY + 108, width: 188, height: 48 },
            surface: { backgroundColor: '#38bdf8', borderRadius: 6, opaque: true },
          },
        ],
      },
      {
        id: 'dark-glare-panel',
        kind: 'card',
        rect: {
          x: baseX + (fault ? 120 : 240),
          y: baseY + 52 + (fault ? faultDelta : 0),
          width: fault ? 240 : 120,
          height: fault ? 220 : 120,
        },
        surface: {
          backgroundColor: fault ? '#ffffff' : '#f8fafc',
          borderRadius: fault ? 0 : 14,
          boxShadow: fault ? undefined : '0 8px 24px rgba(0,0,0,0.35)',
          opaque: true,
        },
        expectAtom: true,
        children: [
          {
            id: 'bright-card-action',
            kind: 'button',
            text: 'Upgrade',
            rect: {
              x: baseX + (fault ? 136 : 256),
              y: baseY + 68 + (fault ? faultDelta : 0),
              width: 88,
              height: 32,
            },
            surface: { backgroundColor: '#0f172a', borderRadius: 8, opaque: true },
            typography: { fontSize: 13, color: '#ffffff' },
            expectAtom: true,
          },
          {
            id: 'bright-card-sub',
            kind: 'text',
            text: 'Pro Plan',
            rect: {
              x: baseX + (fault ? 136 : 256),
              y: baseY + 112 + (fault ? faultDelta : 0),
              width: 88,
              height: 20,
            },
            typography: { fontSize: 12, color: '#334155' },
          },
        ],
      },
    ],
  });

  const clean = makeScene(false);
  return {
    id: 'HN-14',
    name: 'Dark Canvas Legitimate Bright Widgets',
    family: 'typography-rtl-dark',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'dark-glare-panel',
      expectedRuleFamily: 'dark-surface-glare-and-overlap',
      signedDeltaPx: faultDelta,
      description: 'Expands harsh unrounded white glare block into overlap with sparkline card on dark canvas.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-15: Native expanded hit target (44pt hitRect wrapping 28pt visualRect) +
 * 2.625x density / macOS negative secondary display coordinates.
 */
export function buildHN15NativeHitSlopAndNegDisplay(options: LookalikeOptions = {}): LookalikePair {
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts({
    scaleFactor: options.scaleFactor ?? 2.625,
    ...options,
  });
  const baseX = 24 + ox;
  const baseY = 64 + oy;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-15-hitslop-fault' : 'hn-15-hitslop-clean',
    title: 'HN-15 Expanded Hit Target & Secondary Display',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    windowOriginPt: { x: -1440, y: 40 },
    safeArea: { top: 44 },
    elements: [
      {
        id: 'hitslop-pill-1',
        kind: 'button',
        text: 'Follow',
        rect: { x: baseX, y: baseY, width: fault ? 20 : 88, height: fault ? 20 : 44 },
        hitRect: { x: baseX, y: baseY, width: fault ? 20 : 88, height: fault ? 20 : 44 },
        visualRect: { x: baseX + 4, y: baseY + 8, width: fault ? 16 : 80, height: 28 },
        surface: { backgroundColor: '#2563eb', borderRadius: 14, opaque: true },
        typography: { fontSize: 13, fontWeight: 600, color: '#ffffff' },
        expectAtom: true,
      },
      {
        id: 'hitslop-pill-2',
        kind: 'button',
        text: 'Message',
        rect: { x: baseX + 104, y: baseY + (fault ? faultDelta : 0), width: 96, height: 44 },
        hitRect: { x: baseX + 104, y: baseY + (fault ? faultDelta : 0), width: 96, height: 44 },
        visualRect: { x: baseX + 108, y: baseY + 8 + (fault ? faultDelta : 0), width: 88, height: 28 },
        surface: { backgroundColor: '#f1f5f9', borderRadius: 14, opaque: true },
        typography: { fontSize: 13, fontWeight: 600, color: '#0f172a' },
        expectAtom: true,
      },
    ],
  });

  const clean = makeScene(false);
  return {
    id: 'HN-15',
    name: 'Native Expanded Hit-Slop (44pt/28pt) & Secondary Negative Display',
    family: 'typography-rtl-dark',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'hitslop-pill-1',
      expectedRuleFamily: 'touch-target-too-small',
      signedDeltaPx: -24,
      description: 'Collapses hitRect to 20x20pt below touch-target floor and shifts sibling pill Y-rail.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-16: Editorial asymmetric landing page + T2 passedProofs authorized brand color.
 */
export function buildHN16EditorialAndBrandProof(options: LookalikeOptions = {}): LookalikePair {
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts(options);
  const baseX = 40 + ox;
  const baseY = 48 + oy;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-16-editorial-fault' : 'hn-16-editorial-clean',
    title: 'HN-16 Editorial Asymmetric Landing & T2 Brand Proof',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    metadata: {
      surface: 'marketing-landing',
      passedProofs: fault
        ? []
        : [{ rule: 'brand-accent-color', token: '$brand.primary', value: '#e11d48', scope: 'hero' }],
    },
    elements: [
      {
        id: 'editorial-eyebrow',
        kind: 'pill',
        text: 'ISSUE 04 · DESIGN SYSTEMS',
        rect: { x: baseX, y: baseY, width: 196, height: 24 },
        surface: { backgroundColor: '#ffe4e6', borderRadius: 12, opaque: true },
        typography: { fontSize: 11, fontWeight: 700, color: '#9f1239' },
        expectAtom: true,
      },
      {
        id: 'editorial-headline',
        kind: 'heading',
        text: 'Precision Meets Craft',
        aria: { level: 1 },
        rect: { x: baseX + 48, y: baseY + 40, width: 280, height: 48 },
        typography: { fontSize: 34, fontWeight: 700, lineHeight: 42 },
        expectAtom: true,
      },
      {
        id: 'editorial-cta',
        kind: 'button',
        text: 'Read Essay',
        rect: {
          x: baseX + 48 + (fault ? faultDelta : 0),
          y: fault ? baseY + 56 : baseY + 108,
          width: 148,
          height: 44,
        },
        surface: { backgroundColor: '#e11d48', borderRadius: 999, opaque: true },
        typography: { fontSize: 15, fontWeight: 600, color: '#ffffff' },
        expectAtom: true,
      },
    ],
  });

  const clean = makeScene(false);
  return {
    id: 'HN-16',
    name: 'Editorial Asymmetric Landing & T2 passedProofs Brand Color',
    family: 'typography-rtl-dark',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'editorial-cta',
      expectedRuleFamily: 'element-overlap',
      signedDeltaPx: faultDelta,
      description: 'Pulls editorial CTA upward into direct collision with headline and strips T2 passedProofs.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}
