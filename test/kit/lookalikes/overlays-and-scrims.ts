import { collectExpectedAtomIds, type SceneSpec } from '../scene-dsl/types.js';
import { resolveBaseOpts, type LookalikeOptions, type LookalikePair } from './types.js';

/**
 * HN-05: Hero image bottom darkening gradient scrim + pointer-events: none watermark.
 */
export function buildHN05HeroScrimWatermark(options: LookalikeOptions = {}): LookalikePair {
  const { platform, btnH, safeTop, safeArea, ox, oy, faultDelta, scaleFactor, vw, vh, dir } =
    resolveBaseOpts(options);
  const heroX = 24 + ox;
  const heroY = Math.max(24, safeTop + 12) + oy;
  const heroW = Math.min(720, vw - 48);
  const heroH = Math.max(260, btnH * 2 + 160);
  const cta1Y = heroY + heroH - btnH * 2 - 28;
  const cta2Y = heroY + heroH - btnH - 16;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-05-scrim-watermark-fault' : 'hn-05-scrim-watermark-clean',
    title: 'HN-05 Hero Scrim & Watermark',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    ...(safeArea ? { safeArea } : {}),
    backdrops: [
      {
        id: 'hero-photo',
        kind: 'hero-media',
        rect: { x: heroX, y: heroY, width: heroW, height: heroH },
        background: 'linear-gradient(135deg, #bae6fd 0%, #fef08a 100%)',
        zIndex: 0,
      },
      ...(!fault
        ? [
            {
              id: 'hero-bottom-scrim',
              kind: 'scrim' as const,
              rect: { x: heroX, y: heroY + heroH - 160, width: heroW, height: 160 },
              background: 'linear-gradient(180deg, rgba(15,23,42,0) 0%, rgba(15,23,42,0.86) 100%)',
              pointerEventsNone: true,
              zIndex: 1,
            },
          ]
        : []),
      {
        id: 'page-watermark',
        kind: 'watermark',
        rect: { x: 0, y: 0, width: vw, height: vh },
        text: 'INTERNAL PREVIEW',
        background: 'transparent',
        pointerEventsNone: true,
        zIndex: 50,
      },
    ],
    elements: [
      {
        id: 'hero-title',
        kind: 'heading',
        text: 'Autumn Architecture Review',
        aria: { level: 1 },
        rect: { x: heroX + 24, y: cta1Y - 40, width: 280, height: 32 },
        typography: {
          fontSize: 22,
          fontWeight: 700,
          lineHeight: 30,
          color: '#ffffff',
          textColorRgb: [255, 255, 255],
        },
        zIndex: 2,
        expectAtom: true,
      },
      {
        id: 'hero-cta',
        kind: 'button',
        text: 'Explore Case Study',
        rect: {
          x: heroX + 24 + (fault ? faultDelta : 0),
          y: cta1Y,
          width: 176,
          height: btnH,
        },
        surface: {
          backgroundColor: fault ? '#fef08a' : '#0f172a',
          borderRadius: 8,
          opaque: true,
        },
        typography: {
          fontSize: 14,
          fontWeight: 600,
          color: '#ffffff',
          textColorRgb: [255, 255, 255],
        },
        zIndex: 2,
        expectAtom: true,
      },
      {
        id: 'hero-secondary-cta',
        kind: 'button',
        text: 'Download Brief',
        rect: {
          x: heroX + 24,
          y: cta2Y,
          width: 176,
          height: btnH,
        },
        surface: {
          backgroundColor: '#1e293b',
          borderRadius: 8,
          opaque: true,
        },
        typography: {
          fontSize: 14,
          fontWeight: 600,
          color: '#ffffff',
          textColorRgb: [255, 255, 255],
        },
        zIndex: 2,
        expectAtom: true,
      },
    ],
  });

  const clean = makeScene(false);
  return {
    id: 'HN-05',
    name: 'Hero Gradient Scrim & Non-Interactive Watermark',
    family: 'overlays-and-scrims',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'hero-cta',
      expectedRuleFamily: 'contrast-and-alignment',
      expectedFaultRules:
        platform === 'web'
          ? ['low-contrast-text', 'x-rail-left-drift', 'x-rail-right-drift']
          : ['x-rail-left-drift', 'x-rail-right-drift'],
      expectedFaultAxes: platform === 'web' ? ['optical', 'x'] : ['x'],
      expectedFaultSubjectIds: platform === 'web' ? ['hero-cta', 'hero-secondary-cta'] : ['hero-secondary-cta'],
      expectedFaultAnchorIds: platform === 'web' ? ['hero-cta', 'hero-secondary-cta'] : ['hero-cta'],
      signedDeltaPx: faultDelta,
      description: 'Removes dark scrim, places white text on pale yellow fill, and offsets hero CTA off peer button X-rail.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-10: Open Shadow DOM + <slot> nested shell.
 */
export function buildHN10ShadowDomSlot(options: LookalikeOptions = {}): LookalikePair {
  const { btnH, safeTop, safeArea, ox, oy, faultDelta, scaleFactor, vw, vh, dir } =
    resolveBaseOpts(options);
  const hostX = 24 + ox;
  const hostY = Math.max(48, safeTop + 12) + oy;
  const hostH = btnH + 28;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-10-shadow-slot-fault' : 'hn-10-shadow-slot-clean',
    title: 'HN-10 Open Shadow DOM + Slot Shell',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    ...(safeArea ? { safeArea } : {}),
    elements: [
      {
        id: 'shadow-toolbar-host',
        kind: 'shadow-host',
        rect: { x: hostX, y: hostY, width: 332, height: hostH },
        surface: { backgroundColor: '#f8fafc', borderColor: '#cbd5e1', borderRadius: 10, opaque: true },
        shadow: {
          mode: 'open',
          innerCss: 'button{font:inherit;border-radius:6px;}',
          innerElements: [
            {
              id: 'shadow-btn-1',
              kind: 'button',
              text: 'Inspect',
              rect: { x: hostX + 16, y: hostY + 14, width: 92, height: btnH },
              surface: { backgroundColor: '#ffffff', borderColor: '#94a3b8', borderRadius: 6, opaque: true },
              typography: { fontSize: 14, lineHeight: 20, color: '#0f172a' },
              expectAtom: true,
            },
            {
              id: 'shadow-btn-2',
              kind: 'button',
              text: 'Export',
              rect: {
                x: hostX + 120,
                y: hostY + 14 + (fault ? faultDelta : 0),
                width: 92,
                height: btnH,
              },
              surface: { backgroundColor: '#ffffff', borderColor: '#94a3b8', borderRadius: 6, opaque: true },
              typography: { fontSize: 14, lineHeight: 20, color: '#0f172a' },
              expectAtom: true,
            },
          ],
        },
        children: [
          {
            id: 'shadow-light-action',
            kind: 'button',
            text: 'Reload',
            rect: { x: hostX + 224, y: hostY + 14, width: 92, height: btnH },
            surface: { backgroundColor: '#0f172a', borderRadius: 6, opaque: true },
            typography: { fontSize: 14, lineHeight: 20, color: '#ffffff' },
            expectAtom: true,
          },
        ],
      },
    ],
  });

  const clean = makeScene(false);
  return {
    id: 'HN-10',
    name: 'Open Shadow DOM + Slot Nested Shell',
    family: 'overlays-and-scrims',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'shadow-btn-2',
      expectedRuleFamily: 'rail-alignment',
      expectedFaultRules: ['y-rail-row-misalign'],
      expectedFaultAxes: ['y'],
      expectedFaultSubjectIds: ['shadow-btn-2'],
      expectedFaultAnchorIds: ['shadow-btn-1'],
      signedDeltaPx: faultDelta,
      description: 'Shifts inner shadow button off shared horizontal row Y-rail with peer shadow and slotted buttons.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-11: Four-platform modal / anchored popover stack with viewport-edge upward flip.
 */
export function buildHN11OverlayFlipStack(options: LookalikeOptions = {}): LookalikePair {
  const { platform, btnH, safeArea, ox, oy, faultDelta, scaleFactor, vw, vh, dir } =
    resolveBaseOpts(options);
  const triggerX = 48 + ox;
  const triggerY = Math.max(240, vh - btnH - 48) + oy;
  const itemGap = 8;
  const popPad = 4;
  const popH = 3 * btnH + 2 * itemGap + popPad * 2;

  const makeScene = (fault: boolean): SceneSpec => {
    const popX = triggerX - 8 + (fault ? faultDelta : 0);
    const popY = fault ? triggerY + btnH + 6 : triggerY - popH - 4;
    return {
      id: fault ? 'hn-11-overlay-flip-fault' : 'hn-11-overlay-flip-clean',
      title: 'HN-11 Anchored Popover Flip Stack',
      viewport: { width: vw, height: vh },
      scaleFactor,
      dir,
      ...(safeArea ? { safeArea } : {}),
      elements: [
        {
          id: 'popover-anchor-btn',
          kind: 'button',
          text: 'More Actions',
          aria: { haspopup: 'menu', expanded: true, controls: 'popover-menu-layer' },
          rect: { x: triggerX, y: triggerY, width: 148, height: btnH },
          surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 8, opaque: true },
          expectAtom: true,
        },
      ],
      layers: [
        {
          id: 'popover-menu-layer',
          kind: 'popover',
          title: 'Actions Menu',
          anchorId: 'popover-anchor-btn',
          flipDirection: fault ? 'down' : 'up',
          rect: { x: popX, y: popY, width: 184, height: popH },
          surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 10, opaque: true },
          children: [
            {
              id: 'popover-item-1',
              kind: 'button',
              text: 'Duplicate',
              rect: { x: popX + 8, y: popY + popPad, width: 168, height: btnH },
              surface: { backgroundColor: '#ffffff', opaque: true },
              expectAtom: true,
            },
            {
              id: 'popover-item-2',
              kind: 'button',
              text: 'Archive',
              rect: {
                x: popX + 8 + (fault ? faultDelta : 0),
                y: popY + popPad + btnH + itemGap,
                width: 168,
                height: btnH,
              },
              surface: { backgroundColor: '#ffffff', opaque: true },
              expectAtom: true,
            },
            {
              id: 'popover-item-3',
              kind: 'button',
              text: 'Delete',
              rect: { x: popX + 8, y: popY + popPad + 2 * (btnH + itemGap), width: 168, height: btnH },
              surface: { backgroundColor: '#ffffff', opaque: true },
              expectAtom: true,
            },
          ],
        },
      ],
    };
  };

  const clean = makeScene(false);
  return {
    id: 'HN-11',
    name: 'Anchored Popover Stack with Upward Edge Flip',
    family: 'overlays-and-scrims',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'popover-menu-layer',
      expectedRuleFamily: 'popover-viewport-overflow',
      expectedFaultRules:
        platform === 'macos' ? ['content-clipped-or-overflow'] : ['popover-viewport-overflow'],
      expectedFaultAxes: ['spacing'],
      expectedFaultSubjectIds:
        platform === 'macos' ? ['popover-menu-layer'] : ['[data-layer="layer-1"]'],
      expectedFaultAnchorIds: platform === 'macos' ? ['window-1001'] : ['viewport'],
      signedDeltaPx: faultDelta,
      description: 'Fails to flip upward near viewport bottom, overflowing bottom edge and drifting menu anchor/items.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-12: Borderless ghost buttons in nav & sidebar/main stratified cards.
 */
export function buildHN12GhostAndStratifiedCards(options: LookalikeOptions = {}): LookalikePair {
  const { platform, isMobile, btnH, safeTop, safeArea, ox, oy, faultDelta, scaleFactor, vw, vh, dir } =
    resolveBaseOpts(options);
  const cardW = 180;
  const baseX = (isMobile ? Math.floor((vw - (cardW * 2 + 16)) / 2) : 16) + ox;
  const baseY = Math.max(16, safeTop + 8) + oy;
  const navH = Math.max(40, btnH);
  const cardsY = baseY + navH + 20;
  const cardH = Math.max(120, btnH + 76);

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-12-ghost-cards-fault' : 'hn-12-ghost-cards-clean',
    title: 'HN-12 Ghost Buttons & Stratified Sidebar/Main Cards',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    ...(safeArea ? { safeArea } : {}),
    elements: [
      {
        id: 'top-ghost-nav',
        kind: 'nav',
        rect: { x: baseX, y: baseY, width: Math.min(600, vw - 32), height: navH },
        children: [
          {
            id: 'ghost-nav-1',
            kind: 'ghost-button',
            text: 'Overview',
            rect: { x: baseX + 8, y: baseY, width: 84, height: btnH },
            surface: { distinct: false },
            expectAtom: true,
          },
          {
            id: 'ghost-nav-2',
            kind: 'ghost-button',
            text: 'Metrics',
            rect: { x: baseX + 100, y: baseY, width: 80, height: btnH },
            surface: { distinct: false },
            expectAtom: true,
          },
          {
            id: 'ghost-nav-3',
            kind: 'ghost-button',
            text: 'Settings',
            rect: { x: baseX + 188, y: baseY, width: 84, height: btnH },
            surface: { distinct: false },
            expectAtom: true,
          },
        ],
      },
      {
        id: 'sidebar-landmark',
        kind: 'aside',
        rect: { x: baseX, y: cardsY, width: cardW, height: Math.max(cardH, Math.round(vh * 0.55)) },
        children: [
          {
            id: 'sidebar-card',
            kind: 'card',
            rect: { x: baseX, y: cardsY, width: cardW, height: cardH },
            surface: { backgroundColor: '#f8fafc', borderColor: '#e2e8f0', borderRadius: 12, opaque: true },
            expectAtom: true,
            children: [
              {
                id: 'sidebar-btn',
                kind: 'button',
                text: 'Quick Filter',
                rect: {
                  x: baseX + (isMobile ? 20 : 12),
                  y: cardsY + 20,
                  width: cardW - (isMobile ? 40 : 24),
                  height: btnH,
                },
                surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 6, opaque: true },
                expectAtom: true,
              },
              {
                id: 'sidebar-caption',
                kind: 'text',
                text: 'Sidebar stratum',
                rect: {
                  x: baseX + (isMobile ? 20 : 12),
                  y: cardsY + 20 + btnH + 12,
                  width: cardW - (isMobile ? 40 : 24),
                  height: 20,
                },
                typography: { fontSize: 12, lineHeight: 18 },
              },
            ],
          },
        ],
      },
      {
        id: 'main-card-1',
        kind: 'card',
        rect: { x: baseX + cardW + 16, y: cardsY, width: cardW, height: cardH },
        surface: { backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: 12, opaque: true },
        expectAtom: true,
        children: [
          {
            id: 'main-card-1-btn',
            kind: 'button',
            text: 'Run Audit',
            rect: { x: baseX + cardW + 36, y: cardsY + 20, width: cardW - 40, height: btnH },
            surface: { backgroundColor: '#0f172a', borderRadius: 8, opaque: true },
            typography: { fontSize: 14, color: '#ffffff' },
            expectAtom: true,
          },
          {
            id: 'main-card-1-note',
            kind: 'text',
            text: 'Standard 20px pad',
            rect: { x: baseX + cardW + 36, y: cardsY + 20 + btnH + 12, width: cardW - 40, height: 20 },
            typography: { fontSize: 12, lineHeight: 18 },
          },
        ],
      },
      {
        id: 'main-card-2',
        kind: 'card',
        rect: { x: baseX + cardW + 16, y: cardsY + cardH + 16, width: cardW, height: cardH },
        surface: { backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: 12, opaque: true },
        expectAtom: true,
        children: [
          {
            id: 'main-card-2-btn',
            kind: 'button',
            text: 'Export PDF',
            rect: {
              x: baseX + cardW + 36 + (fault ? faultDelta * 2 : 0),
              y: cardsY + cardH + 36,
              width: cardW - 40 - (fault ? faultDelta * 2 : 0),
              height: btnH,
            },
            surface: { backgroundColor: '#0f172a', borderRadius: 8, opaque: true },
            typography: { fontSize: 14, color: '#ffffff' },
            expectAtom: true,
          },
          {
            id: 'main-card-2-note',
            kind: 'text',
            text: 'Peer main card',
            rect: { x: baseX + cardW + 36, y: cardsY + cardH + 36 + btnH + 12, width: cardW - 40, height: 20 },
            typography: { fontSize: 12, lineHeight: 18 },
          },
        ],
      },
    ],
  });

  const clean = makeScene(false);
  return {
    id: 'HN-12',
    name: 'Ghost Buttons & Stratified Sidebar/Main Cards',
    family: 'overlays-and-scrims',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'main-card-2-btn',
      expectedRuleFamily: 'card-padding-inconsistent',
      expectedFaultRules: ['card-padding-inconsistent'],
      expectedFaultAxes: ['spacing'],
      expectedFaultSubjectIds: ['main-card-2'],
      expectedFaultAnchorIds: platform === 'macos' || platform === 'web' ? ['main-card-1'] : ['sidebar-card'],
      signedDeltaPx: faultDelta * 2,
      description: 'Perturbs left padding of peer main card button while leaving sidebar stratum untouched.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}
