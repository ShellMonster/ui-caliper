import type { ExtractorContext } from './context.js';

export interface RowBudgetTracker {
  tableRowsSampled: number;
  virtualItemsSampled: number;
  samplingTruncated: boolean;
  readonly checkRowBudget: (
    el: HTMLElement,
    style: CSSStyleDeclaration,
    supplementing: boolean,
    indexTargetOnly: (el: HTMLElement) => boolean,
  ) => 'ok' | 'reject-pruned' | 'reject-indexed';
}

export function createRowBudgetTracker(ctx: ExtractorContext): RowBudgetTracker {
  const rowGroupCounts = new WeakMap<Element, number>();
  const virtualGroupCounts = new WeakMap<Element, number>();

  const tracker: RowBudgetTracker = {
    tableRowsSampled: 0,
    virtualItemsSampled: 0,
    samplingTruncated: false,
    checkRowBudget(el, style, supplementing, indexTargetOnly) {
      const role = el.getAttribute('role');
      if (el.tagName === 'TR' || role === 'row') {
        const group = el.parentElement;
        if (group) {
          if (!ctx.isVisibleWithinClippingAncestors(el)) {
            return indexTargetOnly(el) ? 'reject-indexed' : 'reject-pruned';
          }
          const count = rowGroupCounts.get(group) ?? 0;
          if (count >= ctx.maxRowsPerTable) {
            tracker.samplingTruncated = true;
            return 'reject-pruned';
          }
          rowGroupCounts.set(group, count + 1);
          if (!supplementing) tracker.tableRowsSampled++;
        }
      } else if (
        role === 'listitem' ||
        role === 'option' ||
        (style.position === 'absolute' &&
          style.transform !== 'none' &&
          el.parentElement !== null &&
          el.parentElement.children.length > ctx.maxRowsPerTable)
      ) {
        const group = el.parentElement;
        if (group) {
          if (!ctx.isVisibleWithinClippingAncestors(el)) {
            return indexTargetOnly(el) ? 'reject-indexed' : 'reject-pruned';
          }
          const count = virtualGroupCounts.get(group) ?? 0;
          if (count >= ctx.maxRowsPerTable) {
            tracker.samplingTruncated = true;
            return 'reject-pruned';
          }
          virtualGroupCounts.set(group, count + 1);
          if (!supplementing) tracker.virtualItemsSampled++;
        }
      }
      return 'ok';
    },
  };

  return tracker;
}
