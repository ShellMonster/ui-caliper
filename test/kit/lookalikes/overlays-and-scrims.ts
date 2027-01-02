import { collectExpectedAtomIds, type SceneSpec } from '../scene-dsl/types.js';
import { resolveBaseOpts, type LookalikeOptions, type LookalikePair } from './types.js';

/**
 * HN-05: Hero image bottom darkening gradient scrim + pointer-events: none watermark.
 */
export function buildHN05HeroScrimWatermark(options: LookalikeOptions = {}): LookalikePair {
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts(options);
  const heroX = 24 + ox;
  const heroY = 24 + oy;
  const heroW = Math.min(720, vw - 48);
  const heroH = 260;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-05-scrim-watermark-fault' : 'hn-05-scrim-watermark-clean',
    title: 'HN-05 Hero Scrim & Watermark',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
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
              rect: { x: heroX, y: heroY + heroH - 120, width: heroW, height: 120 },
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
        rect: { x: heroX + 24, y: heroY + heroH - 96, width: 280, height: 32 },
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
          y: heroY + heroH - 52,
          width: 168,
          height: 36,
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
      signedDeltaPx: faultDelta,
      description: 'Removes dark scrim, places white text on pale yellow fill, and offsets CTA X-rail.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-10: Open Shadow DOM + <slot> nested shell.
 */
export function buildHN10ShadowDomSlot(options: LookalikeOptions = {}): LookalikePair {
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts(options);
  const hostX = 32 + ox;
  const hostY = 48 + oy;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-10-shadow-slot-fault' : 'hn-10-shadow-slot-clean',
    title: 'HN-10 Open Shadow DOM + Slot Shell',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    elements: [
      {
        id: 'shadow-toolbar-host',
        kind: 'shadow-host',
        rect: { x: hostX, y: hostY, width: 320, height: 64 },
        surface: { backgroundColor: '#f8fafc', borderColor: '#cbd5e1', borderRadius: 10, opaque: true },
        shadow: {
          mode: 'open',
          slotContent: 'Slotted status label',
          innerCss: 'button{font:inherit;border-radius:6px;}',
          innerElements: [
            {
              id: 'shadow-btn-1',
              kind: 'button',
              text: 'Inspect',
              rect: { x: hostX + 16, y: hostY + 14, width: 92, height: 36 },
              surface: { backgroundColor: '#ffffff', borderColor: '#94a3b8', borderRadius: 6, opaque: true },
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
                height: 36,
              },
              surface: { backgroundColor: '#ffffff', borderColor: '#94a3b8', borderRadius: 6, opaque: true },
              expectAtom: true,
            },
          ],
        },
        children: [
          {
            id: 'shadow-light-action',
            kind: 'button',
            text: 'Reload',
            rect: { x: hostX + 224, y: hostY + 14 + (fault ? faultDelta : 0), width: 80, height: 36 },
            surface: { backgroundColor: '#0f172a', borderRadius: 6, opaque: true },
            typography: { fontSize: 13, color: '#ffffff' },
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
      signedDeltaPx: faultDelta,
      description: 'Shifts inner shadow button & slotted action off horizontal row Y-rail.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-11: Four-platform modal / anchored popover stack with viewport-edge upward flip.
 */
export function buildHN11OverlayFlipStack(options: LookalikeOptions = {}): LookalikePair {
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts(options);
  const triggerX = 48 + ox;
  const triggerY = Math.max(180, vh - 84) + oy;
  const popH = 128;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-11-overlay-flip-fault' : 'hn-11-overlay-flip-clean',
    title: 'HN-11 Anchored Popover Flip Stack',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    elements: [
      {
        id: 'popover-anchor-btn',
        kind: 'button',
        text: 'More Actions',
        aria: { haspopup: 'menu', expanded: true, controls: 'popover-menu-layer' },
        rect: { x: triggerX, y: triggerY, width: 140, height: 36 },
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
        rect: {
          x: triggerX + (fault ? faultDelta : 0),
          y: fault ? triggerY + 42 : triggerY - popH - 6,
          width: 180,
          height: popH,
        },
        surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 10, opaque: true },
        children: [
          {
            id: 'popover-item-1',
            kind: 'button',
            text: 'Duplicate',
            rect: {
              x: triggerX + 8 + (fault ? faultDelta : 0),
              y: (fault ? triggerY + 42 : triggerY - popH - 6) + 8,
              width: 164,
              height: 32,
            },
            surface: { backgroundColor: '#ffffff', opaque: true },
            expectAtom: true,
          },
          {
            id: 'popover-item-2',
            kind: 'button',
            text: 'Archive',
            rect: {
              x: triggerX + 8 + (fault ? faultDelta : 0),
              y: (fault ? triggerY + 42 : triggerY - popH - 6) + 46,
              width: 164,
              height: 32,
            },
            surface: { backgroundColor: '#ffffff', opaque: true },
            expectAtom: true,
          },
          {
            id: 'popover-item-3',
            kind: 'button',
            text: 'Delete',
            rect: {
              x: triggerX + 8 + (fault ? faultDelta : 0),
              y: (fault ? triggerY + 42 : triggerY - popH - 6) + 84,
              width: 164,
              height: 32,
            },
            surface: { backgroundColor: '#ffffff', opaque: true },
            expectAtom: true,
          },
        ],
      },
    ],
  });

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
      signedDeltaPx: faultDelta,
      description: 'Fails to flip upward near viewport bottom, overflowing bottom edge and misaligning anchor X.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-12: Borderless ghost buttons in nav & sidebar/main stratified cards.
 */
export function buildHN12GhostAndStratifiedCards(options: LookalikeOptions = {}): LookalikePair {
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts(options);
  const baseX = 16 + ox;
  const baseY = 16 + oy;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-12-ghost-cards-fault' : 'hn-12-ghost-cards-clean',
    title: 'HN-12 Ghost Buttons & Stratified Sidebar/Main Cards',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    elements: [
      {
        id: 'top-ghost-nav',
        kind: 'nav',
        rect: { x: baseX, y: baseY, width: Math.min(600, vw - 32), height: 40 },
        children: [
          {
            id: 'ghost-nav-1',
            kind: 'ghost-button',
            text: 'Overview',
            rect: { x: baseX + 8, y: baseY + 4, width: 76, height: 32 },
            surface: { distinct: false },
            expectAtom: true,
          },
          {
            id: 'ghost-nav-2',
            kind: 'ghost-button',
            text: 'Metrics',
            rect: { x: baseX + 86, y: baseY + 4, width: 72, height: 32 },
            surface: { distinct: false },
            expectAtom: true,
          },
          {
            id: 'ghost-nav-3',
            kind: 'ghost-button',
            text: 'Settings',
            rect: { x: baseX + 160, y: baseY + 4, width: 76, height: 32 },
            surface: { distinct: false },
            expectAtom: true,
          },
        ],
      },
      {
        id: 'sidebar-card',
        kind: 'card',
        rect: { x: baseX, y: baseY + 60, width: 160, height: 120 },
        surface: { backgroundColor: '#f8fafc', borderColor: '#e2e8f0', borderRadius: 8, opaque: true },
        expectAtom: true,
        children: [
          {
            id: 'sidebar-btn',
            kind: 'button',
            text: 'Quick Filter',
            rect: { x: baseX + 12, y: baseY + 72, width: 136, height: 32 },
            surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
          {
            id: 'sidebar-caption',
            kind: 'text',
            text: 'Compact 12px pad',
            rect: { x: baseX + 12, y: baseY + 114, width: 136, height: 20 },
            typography: { fontSize: 12, lineHeight: 18 },
          },
        ],
      },
      {
        id: 'main-card-1',
        kind: 'card',
        rect: { x: baseX + 184, y: baseY + 60, width: 180, height: 120 },
        surface: { backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: 12, opaque: true },
        expectAtom: true,
        children: [
          {
            id: 'main-card-1-btn',
            kind: 'button',
            text: 'Run Audit',
            rect: { x: baseX + 204, y: baseY + 80, width: 140, height: 36 },
            surface: { backgroundColor: '#0f172a', borderRadius: 8, opaque: true },
            typography: { fontSize: 14, color: '#ffffff' },
            expectAtom: true,
          },
          {
            id: 'main-card-1-note',
            kind: 'text',
            text: 'Standard 20px pad',
            rect: { x: baseX + 204, y: baseY + 128, width: 140, height: 20 },
            typography: { fontSize: 12, lineHeight: 18 },
          },
        ],
      },
      {
        id: 'main-card-2',
        kind: 'card',
        rect: { x: baseX + 184, y: baseY + 196, width: 180, height: 120 },
        surface: { backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: 12, opaque: true },
        expectAtom: true,
        children: [
          {
            id: 'main-card-2-btn',
            kind: 'button',
            text: 'Export PDF',
            rect: {
              x: baseX + 204 + (fault ? faultDelta * 2 : 0),
              y: baseY + 216,
              width: 140 - (fault ? faultDelta * 2 : 0),
              height: 36,
            },
            surface: { backgroundColor: '#0f172a', borderRadius: 8, opaque: true },
            typography: { fontSize: 14, color: '#ffffff' },
            expectAtom: true,
          },
          {
            id: 'main-card-2-note',
            kind: 'text',
            text: 'Peer main card',
            rect: { x: baseX + 204, y: baseY + 264, width: 140, height: 20 },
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
      signedDeltaPx: faultDelta * 2,
      description: 'Perturbs left padding of peer main card button while leaving sidebar stratum untouched.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}
