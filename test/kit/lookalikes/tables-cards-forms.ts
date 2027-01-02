import { collectExpectedAtomIds, type SceneElement, type SceneSpec } from '../scene-dsl/types.js';
import { resolveBaseOpts, type LookalikeOptions, type LookalikePair } from './types.js';

/**
 * HN-06: Bidirectional sticky split table header + centered variable-width pill column.
 */
export function buildHN06StickyTableVariablePills(options: LookalikeOptions = {}): LookalikePair {
  const { pillH, safeTop, safeArea, ox, oy, faultDelta, scaleFactor, vw, vh, dir } =
    resolveBaseOpts(options);
  const baseX = 16 + ox;
  const baseY = Math.max(32, safeTop + 12) + oy;
  const rowH = Math.max(44, pillH + 16);
  const headerH = 36;
  const tableW = Math.min(380, vw - 32);

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-06-sticky-table-fault' : 'hn-06-sticky-table-clean',
    title: 'HN-06 Sticky Table & Centered Variable-Width Pills',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    ...(safeArea ? { safeArea } : {}),
    elements: [
      {
        id: 'releases-table',
        kind: 'table',
        rect: { x: baseX, y: baseY, width: tableW, height: headerH + rowH * 4 + 8 },
        surface: { backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: 8, opaque: true },
        table: {
          stickyHeader: true,
          headerHeight: headerH,
          rowHeight: rowH,
          columns: [
            { id: 'col-id', label: 'Release', width: 100, sticky: 'left', align: 'left' },
            { id: 'col-status', label: 'Status', width: 168, align: 'center' },
            { id: 'col-owner', label: 'Owner', width: 112, align: 'left' },
          ],
          rows: [
            [
              { id: 'r0-id', text: 'Release v0.10.1' },
              {
                id: 'status-pill-0',
                text: 'Live',
                pill: true,
                pillWidth: 52,
                pillHeight: pillH,
                align: 'center',
                expectAtom: true,
              },
              { id: 'r0-owner', text: 'Core Platform' },
            ],
            [
              { id: 'r1-id', text: 'Release v0.10.2' },
              {
                id: 'status-pill-1',
                text: 'In Review',
                pill: true,
                pillWidth: 88,
                pillHeight: pillH,
                align: 'center',
                pillCenterOffsetX: fault ? Math.min(faultDelta, 6) : 0,
                expectAtom: true,
              },
              { id: 'r1-owner', text: 'Quality Infra' },
            ],
            [
              { id: 'r2-id', text: 'Release v0.11.0' },
              {
                id: 'status-pill-2',
                text: 'Scheduled',
                pill: true,
                pillWidth: 88,
                pillHeight: pillH,
                align: 'center',
                expectAtom: true,
              },
              { id: 'r2-owner', text: 'Release Ops' },
            ],
            [
              { id: 'r3-id', text: 'Release v0.11.1' },
              {
                id: 'status-pill-3',
                text: 'In Review',
                pill: true,
                pillWidth: 88,
                pillHeight: pillH,
                align: 'center',
                expectAtom: true,
              },
              { id: 'r3-owner', text: 'Platform Eng' },
            ],
          ],
        },
      },
    ],
  });

  const clean = makeScene(false);
  return {
    id: 'HN-06',
    name: 'Bidirectional Sticky Table & Centered Variable Pills',
    family: 'tables-cards-forms',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'status-pill-1',
      expectedRuleFamily: 'center-rail-drift',
      expectedFaultRules: ['x-rail-left-drift', 'x-rail-right-drift'],
      expectedFaultAxes: ['x'],
      expectedFaultSubjectIds: ['status-pill-1'],
      expectedFaultAnchorIds: ['status-pill-2', 'status-pill-3'],
      signedDeltaPx: faultDelta * 3,
      description: 'Shifts row 1 status pill away from the column midX centerline.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-07: Adaptive-height side-by-side cards & Bento masonry grid.
 */
export function buildHN07BentoMasonryCards(options: LookalikeOptions = {}): LookalikePair {
  const { platform, isMobile, btnH, safeTop, safeArea, ox, oy, faultDelta, scaleFactor, vw, vh, dir } =
    resolveBaseOpts(options);
  const colW = 172;
  const gap = 16;
  const baseX = (isMobile ? Math.floor((vw - (colW * 2 + gap)) / 2) : 20) + ox;
  const baseY = Math.max(32, safeTop + 12) + oy;
  const card2H = btnH + 32;
  const card3H = btnH + 32;
  const card1H = card2H + gap + card3H;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-07-bento-fault' : 'hn-07-bento-clean',
    title: 'HN-07 Adaptive Bento Masonry Cards',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    ...(safeArea ? { safeArea } : {}),
    elements: [
      {
        id: 'bento-card-1',
        kind: 'card',
        rect: { x: baseX, y: baseY, width: colW, height: card1H },
        surface: { backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: 12, opaque: true },
        expectAtom: true,
        children: [
          {
            id: 'bento-1-btn',
            kind: 'button',
            text: 'CPU 18%',
            rect: { x: baseX + 16, y: baseY + 16, width: colW - 32, height: btnH },
            surface: { backgroundColor: '#f1f5f9', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
          {
            id: 'bento-1-footer',
            kind: 'button',
            text: 'Healthy',
            rect: { x: baseX + 16, y: baseY + card1H - btnH - 16, width: colW - 32, height: btnH },
            surface: { backgroundColor: '#f1f5f9', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
        ],
      },
      {
        id: 'bento-card-2',
        kind: 'card',
        rect: { x: baseX + colW + gap, y: baseY, width: colW, height: card2H },
        surface: { backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: 12, opaque: true },
        expectAtom: true,
        children: [
          {
            id: 'bento-2-btn',
            kind: 'button',
            text: 'Latency 12ms',
            rect: { x: baseX + colW + gap + 16, y: baseY + 16, width: colW - 32, height: btnH },
            surface: { backgroundColor: '#f1f5f9', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
        ],
      },
      {
        id: 'bento-card-3',
        kind: 'card',
        rect: {
          x: baseX + colW + gap + (fault ? faultDelta : 0),
          y: baseY + card2H + gap + (fault ? faultDelta : 0),
          width: colW,
          height: card3H,
        },
        surface: { backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: 12, opaque: true },
        expectAtom: true,
        children: [
          {
            id: 'bento-3-btn',
            kind: 'button',
            text: 'Errors 0',
            rect: {
              x: baseX + colW + gap + 16 + (fault ? faultDelta : 0),
              y: baseY + card2H + gap + 16 + (fault ? faultDelta : 0),
              width: colW - 32,
              height: btnH,
            },
            surface: { backgroundColor: '#f1f5f9', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
        ],
      },
    ],
  });

  const clean = makeScene(false);
  return {
    id: 'HN-07',
    name: 'Adaptive-Height Side-by-Side & Bento Masonry Cards',
    family: 'tables-cards-forms',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'bento-card-3',
      expectedRuleFamily: 'rail-and-sibling-gap',
      expectedFaultRules: ['x-rail-left-drift', 'x-rail-right-drift'],
      expectedFaultAxes: ['x'],
      expectedFaultSubjectIds: platform === 'android' ? ['bento-card-2'] : ['bento-card-3'],
      expectedFaultAnchorIds: platform === 'android' ? ['bento-card-3'] : ['bento-card-2'],
      signedDeltaPx: faultDelta,
      description: 'Drifts lower right Bento card off column X-rail and breaks vertical gap rhythm.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-08: Right-aligned toolbar & variable-width modal footer buttons.
 */
export function buildHN08RightToolbarAndModalFooter(options: LookalikeOptions = {}): LookalikePair {
  const { btnH, safeTop, safeArea, ox, oy, faultDelta, scaleFactor, vw, vh, dir } =
    resolveBaseOpts(options);
  const barX = 24 + ox;
  const barY = Math.max(32, safeTop + 12) + oy;
  const barW = Math.min(340, vw - 48);
  const cardY = barY + btnH + 32;
  const cardH = btnH + 76;
  const footerY = cardY + cardH - btnH - 20;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-08-toolbar-footer-fault' : 'hn-08-toolbar-footer-clean',
    title: 'HN-08 Right-Aligned Toolbar & Modal Footer',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    ...(safeArea ? { safeArea } : {}),
    elements: [
      {
        id: 'right-toolbar',
        kind: 'toolbar',
        rect: { x: barX, y: barY, width: barW, height: btnH + 4 },
        children: [
          {
            id: 'tb-filter',
            kind: 'button',
            text: 'Filter',
            rect: { x: barX + barW - 196, y: barY, width: 84, height: btnH },
            surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
          {
            id: 'tb-export',
            kind: 'button',
            text: 'Export CSV',
            rect: { x: barX + barW - 104, y: barY, width: 104, height: btnH },
            surface: { backgroundColor: '#0f172a', borderRadius: 6, opaque: true },
            typography: { fontSize: 13, color: '#ffffff' },
            expectAtom: true,
          },
        ],
      },
      {
        id: 'modal-footer-card',
        kind: 'card',
        rect: { x: barX, y: cardY, width: barW, height: cardH },
        surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 12, opaque: true },
        expectAtom: true,
        children: [
          {
            id: 'footer-cancel',
            kind: 'button',
            text: 'Cancel',
            rect: { x: barX + barW - 228, y: footerY, width: 84, height: btnH },
            surface: { backgroundColor: '#f1f5f9', borderRadius: 8, opaque: true },
            expectAtom: true,
          },
          {
            id: 'footer-save',
            kind: 'button',
            text: 'Save Changes',
            rect: {
              x: barX + barW - 136,
              y: footerY + (fault ? faultDelta : 0),
              width: 120,
              height: btnH,
            },
            surface: { backgroundColor: '#2563eb', borderRadius: 8, opaque: true },
            typography: { fontSize: 14, color: '#ffffff' },
            expectAtom: true,
          },
        ],
      },
    ],
  });

  const clean = makeScene(false);
  return {
    id: 'HN-08',
    name: 'Right-Aligned Toolbar & Variable-Width Modal Footer',
    family: 'tables-cards-forms',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'footer-save',
      expectedRuleFamily: 'baseline-alignment',
      expectedFaultRules: ['y-rail-row-misalign'],
      expectedFaultAxes: ['y'],
      expectedFaultSubjectIds: ['footer-save'],
      expectedFaultAnchorIds: ['footer-cancel'],
      signedDeltaPx: faultDelta,
      description: 'Offsets primary Save Changes button off shared modal footer baseline.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-13: Virtual scrolling recycled list pool.
 */
export function buildHN13VirtualListPool(options: LookalikeOptions = {}): LookalikePair {
  const { btnH, safeTop, safeArea, ox, oy, faultDelta, scaleFactor, vw, vh, dir } =
    resolveBaseOpts(options);
  const listX = 24 + ox;
  const listY = Math.max(32, safeTop + 12) + oy;
  const itemW = Math.min(340, vw - 48);
  const itemH = Math.max(44, btnH);
  const gap = 8;
  const renderedCount = 8;

  const makeScene = (fault: boolean): SceneSpec => {
    const children: SceneElement[] = [];
    for (let i = 0; i < renderedCount; i++) {
      const dy = fault && i === 4 ? faultDelta : 0;
      const dh = fault && i === 4 ? faultDelta : 0;
      children.push({
        id: `vlist-item-${i}`,
        kind: 'button',
        text: `Log Entry #${100 + i}`,
        rect: {
          x: listX + 8,
          y: listY + 8 + i * (itemH + gap) + dy,
          width: itemW - 16,
          height: itemH + dh,
        },
        surface: { backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: 8, opaque: true },
        typography: { fontSize: 14, lineHeight: 20 },
        expectAtom: true,
      });
    }

    return {
      id: fault ? 'hn-13-virtual-list-fault' : 'hn-13-virtual-list-clean',
      title: 'HN-13 Virtual Scrolling Recycled List Pool',
      viewport: { width: vw, height: vh },
      scaleFactor,
      dir,
      ...(safeArea ? { safeArea } : {}),
      elements: [
        {
          id: 'virtual-log-list',
          kind: 'list',
          rect: { x: listX, y: listY, width: itemW, height: renderedCount * (itemH + gap) + 16 },
          overflowClip: true,
          virtualList: {
            orientation: 'vertical',
            totalItems: 200,
            renderedCount,
            startIndex: 100,
            itemHeight: itemH,
            itemGap: gap,
          },
          children,
        },
      ],
    };
  };

  const clean = makeScene(false);
  return {
    id: 'HN-13',
    name: 'Virtual Scrolling Recycled List Pool',
    family: 'tables-cards-forms',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'vlist-item-4',
      expectedRuleFamily: 'sibling-gap-inconsistent',
      expectedFaultRules: ['element-overlap'],
      expectedFaultAxes: ['spacing'],
      expectedFaultSubjectIds: ['vlist-item-5'],
      expectedFaultAnchorIds: ['vlist-item-4'],
      signedDeltaPx: faultDelta,
      description: 'Breaks vertical spacing and row height on recycled virtual list item #4, colliding with item #5.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}
