import { collectExpectedAtomIds, type SceneElement, type SceneSpec } from '../scene-dsl/types.js';
import { resolveBaseOpts, type LookalikeOptions, type LookalikePair } from './types.js';

/**
 * HN-01: 7x6 compact calendar / swatch checkerboard with sparse first/last rows,
 * weekday headers, and centered month navigation bar.
 */
export function buildHN01CalendarGrid(options: LookalikeOptions = {}): LookalikePair {
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts(options);
  const startX = 40 + ox;
  const startY = 40 + oy;
  const cellW = 36;
  const cellH = 32;
  const gap = 4;
  const gridW = 7 * cellW + 6 * gap;

  const makeScene = (fault: boolean): SceneSpec => {
    const elements: SceneElement[] = [
      {
        id: 'cal-header-bar',
        kind: 'toolbar',
        rect: { x: startX, y: startY, width: gridW, height: 36 },
        children: [
          {
            id: 'cal-prev',
            kind: 'button',
            text: '<',
            rect: { x: startX, y: startY + 2, width: 32, height: 32 },
            surface: { backgroundColor: '#f1f5f9', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
          {
            id: 'cal-month-title',
            kind: 'heading',
            text: 'January 2027',
            aria: { level: 2 },
            rect: { x: startX + 76, y: startY + 6, width: 124, height: 24 },
            typography: { fontSize: 15, fontWeight: 600, lineHeight: 24 },
            expectAtom: true,
          },
          {
            id: 'cal-next',
            kind: 'button',
            text: '>',
            rect: { x: startX + gridW - 32, y: startY + 2, width: 32, height: 32 },
            surface: { backgroundColor: '#f1f5f9', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
        ],
      },
    ];

    const weekdays = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
    const headerY = startY + 44;
    weekdays.forEach((wd, ci) => {
      elements.push({
        id: `cal-wd-${ci}`,
        kind: 'text',
        text: wd,
        rect: { x: startX + ci * (cellW + gap), y: headerY, width: cellW, height: 20 },
        typography: { fontSize: 12, fontWeight: 500, lineHeight: 20 },
      });
    });

    // Sparse first row (starts Friday index 5) and sparse last row (ends day 31)
    let day = 1;
    const bodyY = headerY + 24;
    for (let row = 0; row < 6 && day <= 31; row++) {
      for (let col = 0; col < 7 && day <= 31; col++) {
        if (row === 0 && col < 5) continue;
        const d = day++;
        const dx = fault && d === 10 ? faultDelta : 0;
        const dy = fault && d === 10 ? faultDelta : 0;
        elements.push({
          id: `cal-day-${d}`,
          kind: 'button',
          text: String(d),
          rect: {
            x: startX + col * (cellW + gap) + dx,
            y: bodyY + row * (cellH + gap) + dy,
            width: cellW,
            height: cellH,
          },
          surface: {
            backgroundColor: d === 15 ? '#2563eb' : '#ffffff',
            borderColor: '#e2e8f0',
            borderRadius: 6,
            opaque: true,
          },
          state: { selected: d === 15 },
          typography: { fontSize: 13, fontWeight: d === 15 ? 600 : 400, lineHeight: 20 },
          expectAtom: true,
        });
      }
    }

    return {
      id: fault ? 'hn-01-calendar-fault' : 'hn-01-calendar-clean',
      title: 'HN-01 Calendar Checkerboard',
      viewport: { width: vw, height: vh },
      scaleFactor,
      dir,
      elements,
    };
  };

  const clean = makeScene(false);
  return {
    id: 'HN-01',
    name: '7x6 Calendar / Swatch Checkerboard',
    family: 'grid-and-controls',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'cal-day-10',
      expectedRuleFamily: 'rail-alignment',
      signedDeltaPx: faultDelta,
      description: 'Shifts calendar day 10 cell off both column X-rail and row Y-rail.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-02: Compound wrapped input shell (borderless inner input + outer shell + leading icon + trailing badge).
 */
export function buildHN02CompoundInputShell(options: LookalikeOptions = {}): LookalikePair {
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts(options);
  const baseX = 32 + ox;
  const baseY = 48 + oy;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-02-compound-input-fault' : 'hn-02-compound-input-clean',
    title: 'HN-02 Compound Input Shell',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    elements: [
      {
        id: 'search-form',
        kind: 'form',
        rect: { x: baseX, y: baseY, width: 320, height: 140 },
        children: [
          {
            id: 'compound-search',
            kind: 'compound-field',
            label: 'Search workspace',
            rect: { x: baseX, y: baseY, width: 300, height: 40 },
            surface: {
              backgroundColor: '#ffffff',
              borderColor: '#cbd5e1',
              borderRadius: 8,
              opaque: true,
            },
            compoundField: {
              leadingIcon: '🔍',
              trailingBadge: '⌘K',
              placeholder: 'Search commands...',
            },
            leadingIcon: true,
            trailingIcon: true,
            typography: { fontSize: 14, lineHeight: 20 },
            expectAtom: true,
          },
          {
            id: 'field-secondary',
            kind: 'field',
            label: 'Filter tag',
            text: 'production',
            rect: {
              x: baseX + (fault ? faultDelta : 0),
              y: baseY + 56,
              width: 300,
              height: 40,
            },
            surface: {
              backgroundColor: '#ffffff',
              borderColor: '#cbd5e1',
              borderRadius: 8,
              opaque: true,
            },
            typography: { fontSize: 14, lineHeight: 20 },
            expectAtom: true,
          },
        ],
      },
    ],
  });

  const clean = makeScene(false);
  return {
    id: 'HN-02',
    name: 'Compound Input Wrapper Shell',
    family: 'grid-and-controls',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'field-secondary',
      expectedRuleFamily: 'rail-alignment',
      signedDeltaPx: faultDelta,
      description: 'Shifts secondary input left edge off the compound shell left X-rail.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-03: Segmented control (tablist/radiogroup) vs flush button group.
 */
export function buildHN03SegmentedVsButtons(options: LookalikeOptions = {}): LookalikePair {
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts(options);
  const baseX = 32 + ox;
  const baseY = 48 + oy;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-03-segmented-fault' : 'hn-03-segmented-clean',
    title: 'HN-03 Segmented Control vs Flush Button Group',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    elements: [
      {
        id: 'view-segmented',
        kind: 'segmented',
        aria: { role: 'tablist', label: 'View Mode' },
        rect: { x: baseX, y: baseY, width: 240, height: 36 },
        surface: { backgroundColor: '#f1f5f9', borderColor: '#cbd5e1', borderRadius: 8, opaque: true },
        segmentedItems: [
          { id: 'seg-list', label: 'List', selected: true },
          { id: 'seg-board', label: 'Board', selected: false },
          { id: 'seg-table', label: 'Table', selected: false },
        ],
        expectAtom: true,
      },
      {
        id: 'flush-btn-toolbar',
        kind: 'toolbar',
        rect: { x: baseX, y: baseY + 60, width: 276, height: 40 },
        children: [
          {
            id: 'btn-group-1',
            kind: 'button',
            text: 'Undo',
            rect: { x: baseX, y: baseY + 60, width: 88, height: 36 },
            surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
          {
            id: 'btn-group-2',
            kind: 'button',
            text: 'Redo',
            rect: {
              x: baseX + 94,
              y: baseY + 60 + (fault ? faultDelta : 0),
              width: 88,
              height: fault ? 36 + faultDelta : 36,
            },
            surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
          {
            id: 'btn-group-3',
            kind: 'button',
            text: 'Share',
            rect: { x: baseX + 188, y: baseY + 60, width: 88, height: 36 },
            surface: { backgroundColor: '#ffffff', borderColor: '#cbd5e1', borderRadius: 6, opaque: true },
            expectAtom: true,
          },
        ],
      },
    ],
  });

  const clean = makeScene(false);
  return {
    id: 'HN-03',
    name: 'Segmented Control vs Flush Button Group',
    family: 'grid-and-controls',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'btn-group-2',
      expectedRuleFamily: 'row-height-and-baseline',
      signedDeltaPx: faultDelta,
      description: 'Perturbs middle toolbar button Y-offset and height relative to peer buttons.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}

/**
 * HN-04: Card top-right corner interior-crossing dismiss button (×) and corner badge.
 */
export function buildHN04CardCornerDismiss(options: LookalikeOptions = {}): LookalikePair {
  const { ox, oy, faultDelta, scaleFactor, vw, vh, dir } = resolveBaseOpts(options);
  const cardX = 32 + ox;
  const cardY = 40 + oy;
  const cardW = 320;
  const cardH = 160;

  const makeScene = (fault: boolean): SceneSpec => ({
    id: fault ? 'hn-04-corner-dismiss-fault' : 'hn-04-corner-dismiss-clean',
    title: 'HN-04 Card Corner Dismiss Button',
    viewport: { width: vw, height: vh },
    scaleFactor,
    dir,
    elements: [
      {
        id: 'notice-card',
        kind: 'card',
        rect: { x: cardX, y: cardY, width: cardW, height: cardH },
        surface: {
          backgroundColor: '#ffffff',
          borderColor: '#e2e8f0',
          borderRadius: 12,
          opaque: true,
        },
        expectAtom: true,
        children: [
          {
            id: 'card-title',
            kind: 'heading',
            text: 'Workspace Ready',
            aria: { level: 3 },
            rect: { x: cardX + 20, y: cardY + 20, width: 180, height: 24 },
            typography: { fontSize: 16, fontWeight: 600, lineHeight: 24 },
            expectAtom: true,
          },
          {
            id: 'corner-dismiss-btn',
            kind: 'icon-button',
            aria: { label: 'Dismiss notice' },
            cornerDismiss: true,
            rect: {
              x: fault ? cardX + 188 - faultDelta : cardX + cardW - 36,
              y: cardY + (fault ? 20 : 12),
              width: 24,
              height: 24,
            },
            surface: { backgroundColor: '#f8fafc', borderRadius: 12, opaque: true },
            expectAtom: true,
          },
          {
            id: 'card-action-btn',
            kind: 'button',
            text: 'Open Dashboard',
            rect: { x: cardX + 20, y: cardY + 104, width: 140, height: 36 },
            surface: { backgroundColor: '#0f172a', borderRadius: 8, opaque: true },
            typography: { fontSize: 14, fontWeight: 500, color: '#ffffff' },
            expectAtom: true,
          },
        ],
      },
    ],
  });

  const clean = makeScene(false);
  return {
    id: 'HN-04',
    name: 'Card Corner Dismiss Button & Badge',
    family: 'grid-and-controls',
    clean,
    adjacentFault: makeScene(true),
    faultMeta: {
      targetId: 'corner-dismiss-btn',
      expectedRuleFamily: 'element-overlap',
      signedDeltaPx: -faultDelta,
      description: 'Moves corner dismiss button into direct overlap with the card heading.',
    },
    expectedCleanAtomIds: collectExpectedAtomIds(clean),
  };
}
