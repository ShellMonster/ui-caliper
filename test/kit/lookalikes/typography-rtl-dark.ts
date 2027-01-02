import { collectExpectedAtomIds, type SceneSpec } from '../scene-dsl/types.js';
import { resolveBaseOpts, type LookalikeOptions, type LookalikePair } from './types.js';

/**
 * HN-09: Multi-script typography (Latin descender 'Deploying', short numeric pill 'v2.4',
 * CJK, RTL, currency/Semver).
 */
export function buildHN09MultiScriptTypography(options: LookalikeOptions = {}): LookalikePair {
  const { btnH, pillH, safeTop, safeArea, ox, oy, faultDelta, scaleFactor, vw, vh } =
    resolveBaseOpts(options);
  const baseX = 24 + ox;
  const baseY = Math.max(28, safeTop + 12) + oy;
  const h2Y = baseY + 60;
  const pillsY = h2Y + 38;
  const btnsY = pillsY + pillH + 16;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-09-multiscript-fault' : 'hn-09-multiscript-clean',
    title: 'HN-09 Multi-Script Typography & RTL',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir: options.dir ?? 'ltr',
    ...(safeArea ? { safeArea } : {}),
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
        rect: { x: baseX, y: h2Y, width: 280, height: 28 },
        typography: { fontSize: fault ? 24 : 18, fontWeight: 600, lineHeight: 26 },
        expectAtom: true,
      },
      {
        id: 'pill-descender',
        kind: 'pill',
        text: 'Deploying',
        rect: { x: baseX, y: pillsY, width: 96, height: pillH },
        surface: { backgroundColor: '#dbeafe', borderRadius: 14, opaque: true },
        typography: { fontSize: 13, fontWeight: 500, lineHeight: 18 },
        expectAtom: true,
      },
      {
        id: 'pill-semver',
        kind: 'pill',
        text: 'v2.4',
        rect: { x: baseX + 108, y: pillsY, width: 56, height: pillH },
        surface: { backgroundColor: '#dcfce7', borderRadius: 14, opaque: true },
        typography: { fontSize: 13, fontWeight: 600, lineHeight: 18 },
        expectAtom: true,
      },
      {
        id: 'pill-cjk',
        kind: 'pill',
        text: '系统状态',
        rect: { x: baseX + 176, y: pillsY, width: 80, height: pillH },
        surface: { backgroundColor: '#f1f5f9', borderRadius: 14, opaque: true },
        typography: { fontSize: 13, fontWeight: 500, lineHeight: 18 },
        expectAtom: true,
      },
      {
        id: 'btn-rtl',
        kind: 'button',
        text: 'الإعدادات',
        dir: 'rtl',
        rect: { x: baseX, y: btnsY, width: 112, height: btnH },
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
          y: btnsY + (fault ? faultDelta : 0),
          width: 156,
          height: btnH,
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
      targetId: 'btn-currency',
      expectedRuleFamily: 'typography-hierarchy-and-baseline',
      expectedFaultRules: ['y-rail-row-misalign'],
      expectedFaultAxes: ['y'],
      expectedFaultSubjectIds: ['btn-currency'],
      expectedFaultAnchorIds: ['btn-rtl'],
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
  const { isMobile, btnH, safeTop, safeArea, ox, oy, faultDelta, scaleFactor, vw, vh, dir } =
    resolveBaseOpts(options);
  const cardW = 176;
  const baseX = (isMobile ? Math.floor((vw - (cardW * 2 + 16)) / 2) : 20) + ox;
  const baseY = Math.max(24, safeTop + 12) + oy;
  const cardY = baseY + btnH + 16;
  const cardH = Math.max(124, btnH + 76);

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-14-dark-canvas-fault' : 'hn-14-dark-canvas-clean',
    title: 'HN-14 Dark Canvas Legitimate Bright Widgets',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    theme: 'dark',
    backgroundColor: '#0f172a',
    ...(safeArea ? { safeArea } : {}),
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
        rect: { x: baseX, y: baseY, width: btnH, height: btnH },
        surface: { backgroundColor: '#f8fafc', borderRadius: Math.floor(btnH / 2), opaque: true },
        expectAtom: true,
      },
      {
        id: 'dark-sparkline-card',
        kind: 'card',
        rect: { x: baseX, y: cardY, width: cardW, height: cardH },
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
            rect: { x: baseX + 16, y: cardY + 16, width: cardW - 32, height: btnH },
            surface: { backgroundColor: '#0369a1', borderRadius: 6, opaque: true },
            typography: { fontSize: 13, fontWeight: 600, color: '#ffffff' },
            expectAtom: true,
          },
          {
            id: 'sparkline-graphic',
            kind: 'graphic',
            rect: { x: baseX + 16, y: cardY + 16 + btnH + 12, width: cardW - 32, height: 36 },
            surface: { backgroundColor: '#38bdf8', borderRadius: 6, opaque: true },
          },
        ],
      },
      {
        id: 'dark-glare-panel',
        kind: 'card',
        rect: {
          x: baseX + (fault ? 100 : cardW + 16),
          y: cardY + (fault ? faultDelta : 0),
          width: fault ? 240 : cardW,
          height: fault ? cardH + 64 : cardH,
        },
        surface: {
          backgroundColor: fault ? '#ffffff' : '#f8fafc',
          borderRadius: fault ? 0 : 12,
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
              x: baseX + (fault ? 116 : cardW + 32),
              y: cardY + 16 + (fault ? faultDelta : 0),
              width: cardW - 32,
              height: btnH,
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
              x: baseX + (fault ? 116 : cardW + 32),
              y: cardY + 16 + btnH + 12 + (fault ? faultDelta : 0),
              width: cardW - 32,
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
      expectedFaultRules: ['element-overlap'],
      expectedFaultAxes: ['spacing'],
      expectedFaultSubjectIds: ['dark-glare-panel'],
      expectedFaultAnchorIds: ['dark-sparkline-card'],
      signedDeltaPx: faultDelta,
      description: 'Expands harsh unrounded white glare block into direct overlap with sparkline card on dark canvas.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-15: Native expanded hit target (44pt/48dp hitRect wrapping 28pt visualRect) +
 * 2.625x density / macOS negative secondary display coordinates.
 */
export function buildHN15NativeHitSlopAndNegDisplay(options: LookalikeOptions = {}): LookalikePair {
  const { platform, isMobile, safeTop, ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts({
    scaleFactor: options.scaleFactor ?? 2.625,
    ...options,
  });
  const baseX = 24 + ox;
  const baseY = Math.max(64, safeTop + 12) + oy;
  const cleanHitH = platform === 'android' ? 48 : 44;
  // 36pt stays above >=24 parser extraction floor, fails iOS 44pt / Android 48dp touch-target floor, and triggers row-height-inconsistent (8pt delta) on Web/macOS
  const faultHitSize = 36;
  const faultYOffset = Math.floor((cleanHitH - faultHitSize) / 2);
  const visualPadY = Math.floor((cleanHitH - 28) / 2);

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
        rect: {
          x: baseX,
          y: baseY + (fault ? faultYOffset : 0),
          width: 96,
          height: fault ? faultHitSize : cleanHitH,
        },
        hitRect: {
          x: baseX,
          y: baseY + (fault ? faultYOffset : 0),
          width: 96,
          height: fault ? faultHitSize : cleanHitH,
        },
        visualRect: {
          x: baseX + 4,
          y: baseY + (fault ? faultYOffset + 1 : visualPadY),
          width: 88,
          height: 28,
        },
        surface: { backgroundColor: '#2563eb', borderRadius: 14, opaque: true },
        typography: { fontSize: 13, fontWeight: 600, color: '#ffffff' },
        expectAtom: true,
      },
      {
        id: 'hitslop-pill-2',
        kind: 'button',
        text: 'Message',
        rect: { x: baseX + 112, y: baseY + (fault ? faultDelta : 0), width: 100, height: cleanHitH },
        hitRect: { x: baseX + 112, y: baseY + (fault ? faultDelta : 0), width: 100, height: cleanHitH },
        visualRect: { x: baseX + 116, y: baseY + visualPadY + (fault ? faultDelta : 0), width: 92, height: 28 },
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
      expectedFaultRules: isMobile ? ['touch-target-too-small'] : ['row-height-inconsistent'],
      expectedFaultAxes: ['size'],
      expectedFaultSubjectIds: isMobile ? ['hitslop-pill-1'] : ['hitslop-pill-2'],
      expectedFaultAnchorIds: ['hitslop-pill-1'],
      signedDeltaPx: faultHitSize - cleanHitH,
      description: 'Shrinks hitRect to 36pt (fails mobile touch-target floor; triggers row-height-inconsistent on desktop) and drifts sibling Y-rail.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-16: Editorial asymmetric landing page + T2 passedProofs authorized brand color.
 */
export function buildHN16EditorialAndBrandProof(options: LookalikeOptions = {}): LookalikePair {
  const { btnH, pillH, safeTop, safeArea, ox, oy, faultDelta, scaleFactor, vw, vh, dir } =
    resolveBaseOpts(options);
  const baseX = 32 + ox;
  const baseY = Math.max(48, safeTop + 12) + oy;
  // Gap above headline (36px) strictly > gap below headline to CTA (12px) so heading-proximity-violation never fires on clean
  const headY = baseY + pillH + 36;
  const ctaY = headY + 44 + 12;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-16-editorial-fault' : 'hn-16-editorial-clean',
    title: 'HN-16 Editorial Asymmetric Landing & T2 Brand Proof',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    ...(safeArea ? { safeArea } : {}),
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
        text: 'ISSUE 04 · DESIGN',
        rect: { x: baseX, y: baseY, width: 168, height: pillH },
        surface: { backgroundColor: '#ffe4e6', borderRadius: 12, opaque: true },
        typography: { fontSize: 11, fontWeight: 700, color: '#9f1239' },
        expectAtom: true,
      },
      {
        id: 'editorial-headline',
        kind: 'heading',
        text: 'Precision Meets Craft',
        aria: { level: 1 },
        rect: { x: baseX + 36, y: headY, width: 280, height: 44 },
        typography: { fontSize: 32, fontWeight: 700, lineHeight: 40 },
        expectAtom: true,
      },
      {
        id: 'editorial-cta',
        kind: 'button',
        text: 'Read Essay',
        rect: {
          x: baseX + 36 + (fault ? faultDelta : 0),
          y: fault ? headY + 12 : ctaY,
          width: 156,
          height: Math.max(44, btnH),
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
      expectedFaultRules: ['element-overlap'],
      expectedFaultAxes: ['spacing'],
      expectedFaultSubjectIds: ['editorial-cta'],
      expectedFaultAnchorIds: ['editorial-headline'],
      signedDeltaPx: faultDelta,
      description: 'Pulls editorial CTA upward into direct collision with headline and strips T2 passedProofs.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}
