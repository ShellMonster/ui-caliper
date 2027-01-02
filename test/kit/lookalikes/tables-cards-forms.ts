import { collectExpectedAtomIds, type SceneElement, type SceneSpec } from '../scene-dsl/types.js';
import { resolveBaseOpts, type LookalikeOptions, type LookalikePair } from './types.js';

/**
 * HN-06: Bidirectional sticky split table header + centered variable-width pill column.
 */
export function buildHN06StickyTableVariablePills(options: LookalikeOptions = {}): LookalikePair {
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts(options);
  const baseX = 24 + ox;
  const baseY = 32 + oy;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-06-sticky-table-fault' : 'hn-06-sticky-table-clean',
    title: 'HN-06 Sticky Table & Centered Variable-Width Pills',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    elements: [
      {
        id: 'releases-table',
        kind: 'table',
        rect: { x: baseX, y: baseY, width: Math.min(540, vw - 48), height: 200 },
        surface: { backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: 8, opaque: true },
        table: {
          stickyHeader: true,
          headerHeight: 36,
          rowHeight: 44,
          columns: [
            { id: 'col-id', label: 'Release', width: 120, sticky: 'left', align: 'left' },
            { id: 'col-status', label: 'Status', width: 160, align: 'center' },
            { id: 'col-owner', label: 'Owner', width: 140, align: 'left' },
          ],
          rows: [
            [
              { id: 'r0-id', text: 'v0.10.1' },
              { id: 'status-pill-0', text: 'Live', pill: true, pillWidth: 52, align: 'center' },
              { id: 'r0-owner', text: 'Core Team' },
            ],
            [
              { id: 'r1-id', text: 'v0.10.2' },
              {
                id: 'status-pill-1',
                text: 'In Review',
                pill: true,
                pillWidth: 88,
                align: fault ? 'left' : 'center',
              },
              { id: 'r1-owner', text: 'QA Infra' },
            ],
            [
              { id: 'r2-id', text: 'v0.11.0' },
              { id: 'status-pill-2', text: 'Scheduled', pill: true, pillWidth: 96, align: 'center' },
              { id: 'r2-owner', text: 'Platform' },
            ],
          ],
        },
        expectAtom: true,
      },
      // Explicit peer pills reflecting centered midX vs off-center fault for native parsers
      {
        id: 'table-pill-mid-0',
        kind: 'pill',
        text: 'Live',
        rect: { x: baseX + 174, y: baseY + 46, width: 52, height: 24 },
        surface: { backgroundColor: '#e0f2fe', borderRadius: 12, opaque: true },
        expectAtom: true,
      },
      {
        id: 'table-pill-mid-1',
        kind: 'pill',
        text: 'In Review',
        rect: {
          x: baseX + 156 + (fault ? faultDelta * 3 : 0),
          y: baseY + 90,
          width: 88,
          height: 24,
        },
        surface: { backgroundColor: '#e0f2fe', borderRadius: 12, opaque: true },
        expectAtom: true,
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
      targetId: 'table-pill-mid-1',
      expectedRuleFamily: 'center-rail-drift',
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
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts(options);
  const baseX = 24 + ox;
  const baseY = 32 + oy;
  const colW = 160;
  const gap = 16;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-07-bento-fault' : 'hn-07-bento-clean',
    title: 'HN-07 Adaptive Bento Masonry Cards',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    elements: [
      {
        id: 'bento-card-1',
        kind: 'card',
        rect: { x: baseX, y: baseY, width: colW, height: 140 },
        surface: { backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: 12, opaque: true },
        expectAtom: true,
        children: [
          {
            id: 'bento-1-btn',
            kind: 'button',
            text: 'CPU 18%',
            rect: { x: baseX + 16, y: baseY + 16, width: 128, height: 32 },
            surface: { backgroundColor: '#f1f5f9', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
          {
            id: 'bento-1-sub',
            kind: 'text',
            text: 'Healthy',
            rect: { x: baseX + 16, y: baseY + 60, width: 128, height: 20 },
            typography: { fontSize: 12 },
          },
        ],
      },
      {
        id: 'bento-card-2',
        kind: 'card',
        rect: { x: baseX + colW + gap, y: baseY, width: colW, height: 96 },
        surface: { backgroundColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: 12, opaque: true },
        expectAtom: true,
        children: [
          {
            id: 'bento-2-btn',
            kind: 'button',
            text: 'Latency 12ms',
            rect: { x: baseX + colW + gap + 16, y: baseY + 16, width: 128, height: 32 },
            surface: { backgroundColor: '#f1f5f9', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
          {
            id: 'bento-2-sub',
            kind: 'text',
            text: 'P95',
            rect: { x: baseX + colW + gap + 16, y: baseY + 56, width: 128, height: 20 },
            typography: { fontSize: 12 },
          },
        ],
      },
      {
        id: 'bento-card-3',
        kind: 'card',
        rect: {
          x: baseX + colW + gap + (fault ? faultDelta : 0),
          y: baseY + 96 + gap + (fault ? faultDelta : 0),
          width: colW,
          height: 112,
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
              y: baseY + 96 + gap + 16 + (fault ? faultDelta : 0),
              width: 128,
              height: 32,
            },
            surface: { backgroundColor: '#f1f5f9', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
          {
            id: 'bento-3-sub',
            kind: 'text',
            text: 'Last 24h',
            rect: {
              x: baseX + colW + gap + 16 + (fault ? faultDelta : 0),
              y: baseY + 96 + gap + 56 + (fault ? faultDelta : 0),
              width: 128,
              height: 20,
            },
            typography: { fontSize: 12 },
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
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts(options);
  const barX = 24 + ox;
  const barY = 32 + oy;
  const barW = Math.min(340, vw - 48);

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-08-toolbar-footer-fault' : 'hn-08-toolbar-footer-clean',
    title: 'HN-08 Right-Aligned Toolbar & Modal Footer',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    elements: [
      {
        id: 'right-toolbar',
        kind: 'toolbar',
        rect: { x: barX, y: barY, width: barW, height: 40 },
        children: [
          {
            id: 'tb-filter',
            kind: 'button',
            text: 'Filter',
            rect: { x: barX + barW - 184, y: barY + 2, width: 76, height: 36 },
            surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
          {
            id: 'tb-export',
            kind: 'button',
            text: 'Export CSV',
            rect: { x: barX + barW - 100, y: barY + 2, width: 100, height: 36 },
            surface: { backgroundColor: '#0f172a', borderRadius: 6, opaque: true },
            typography: { fontSize: 13, color: '#ffffff' },
            expectAtom: true,
          },
        ],
      },
      {
        id: 'modal-footer-card',
        kind: 'card',
        rect: { x: barX, y: barY + 72, width: barW, height: 120 },
        surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 12, opaque: true },
        expectAtom: true,
        children: [
          {
            id: 'footer-cancel',
            kind: 'button',
            text: 'Cancel',
            rect: { x: barX + barW - 224, y: barY + 140, width: 76, height: 36 },
            surface: { backgroundColor: '#f1f5f9', borderRadius: 8, opaque: true },
            expectAtom: true,
          },
          {
            id: 'footer-save',
            kind: 'button',
            text: 'Save Changes',
            rect: {
              x: barX + barW - 140,
              y: barY + 140 + (fault ? faultDelta : 0),
              width: 124,
              height: 36,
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
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts(options);
  const listX = 24 + ox;
  const listY = 32 + oy;
  const itemW = Math.min(340, vw - 48);
  const itemH = 44;
  const gap = 8;
  const renderedCount = 10;

  const makeScene = (fault: boolean): SceneSpec => {
    const children: SceneElement[] = [];
    for (let i = 0; i < renderedCount; i++) {
      const dy = fault && i === 5 ? faultDelta : 0;
      const dh = fault && i === 5 ? faultDelta : 0;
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
      targetId: 'vlist-item-5',
      expectedRuleFamily: 'sibling-gap-inconsistent',
      signedDeltaPx: faultDelta,
      description: 'Breaks vertical spacing and row height on recycled virtual list item #5.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}
