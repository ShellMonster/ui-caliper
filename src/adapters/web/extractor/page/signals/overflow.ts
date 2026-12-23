import type { ContainerOverflowSignal } from '../../../../../core/types/signals.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import { MAX_CONTAINER_OVERFLOWS, MAX_TEXT_NODES_SCANNED } from '../../wire/limits.js';
import { SKIP_TAGS, type ExtractorContext } from '../context.js';
import { isHiddenOrInCollapsedAncestor } from '../read/text.js';
import type { SampleResult } from '../sample.js';
import type { VisibilityResult } from '../visibility/cull.js';

export type RecordOverflowFn = (sig: ContainerOverflowSignal) => void;

export function createBoundedTextWalker(
  traversable: WeakSet<Element>,
  box: HTMLElement,
  limit: number,
): () => Node | null {
  let visited = 0;
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (++visited > limit) return NodeFilter.FILTER_ACCEPT;
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      return traversable.has(node as Element) ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_REJECT;
    },
  });
  return () => {
    const node = walker.nextNode();
    return visited > limit ? null : node;
  };
}

export function collectProtrusionOverflows(
  ctx: ExtractorContext,
  sample: SampleResult,
  visibility: VisibilityResult,
  containerOverflows: ContainerOverflowSignal[],
  recordOverflow: RecordOverflowFn,
): { textNodesScanned: number } {
  const {
    vw,
    rootScope,
    maxRowsPerTable,
    pageNotices,
    detectedCardSet,
    isContentContainer,
    getRect,
    getStyle,
    isVisibleWithinClippingAncestors,
    buildSelector,
    buildLabel,
  } = ctx;
  const { select, traversable, parentNoticeScope } = sample;
  const { candidateElements } = visibility;

  const hasScrollableAncestorBetween = (
    el: HTMLElement,
    stopAt: HTMLElement,
    axis: 'x' | 'y',
  ): boolean => {
    let cur = el.parentElement;
    while (cur && cur !== stopAt && cur !== document.documentElement) {
      const s = getStyle(cur);
      const ov = axis === 'x' ? s.overflowX : s.overflowY;
      if (ov === 'auto' || ov === 'scroll' || ov === 'hidden' || ov === 'clip') {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  };

  const findEnclosingContainer = (el: HTMLElement): HTMLElement | null => {
    let cur = el.parentElement;
    while (cur && cur !== rootScope && cur !== document.documentElement) {
      if (isContentContainer(cur)) return cur;
      cur = cur.parentElement;
    }
    return isContentContainer(rootScope) ? rootScope : null;
  };

  // Probe A: Table / grid row protrusion past <table> or enclosing non-scrolling container
  const reportedTableRight = new WeakMap<Element, number>();
  const ovTables = select('table, [role="grid"]', 4);
  for (const tbl of ovTables) {
    if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS) break;
    if (!isVisibleWithinClippingAncestors(tbl)) continue;
    const tblRect = getRect(tbl);
    if (tblRect.width < 80 || tblRect.height < 24) continue;
    const tblStyle = getStyle(tbl);
    const tblSel = buildSelector(tbl);
    const tblLabel = buildLabel(tbl);

    const container = findEnclosingContainer(tbl);
    const scrollBlockedX = container
      ? hasScrollableAncestorBetween(tbl, container, 'x') ||
        getStyle(container).overflowX === 'auto' ||
        getStyle(container).overflowX === 'scroll'
      : true;
    const bounds = container && !scrollBlockedX ? getRect(container) : null;
    const containerSelector = container && bounds ? buildSelector(container) : '';
    const containerLabel = container && bounds ? buildLabel(container) : '';

    if (container && bounds) {
      const tblOverflow = round2(tblRect.right - bounds.right);
      if (tblOverflow > 2.5) {
        if (pageNotices.has(container)) reportedTableRight.set(tbl, round2(tblRect.right));
        recordOverflow({
          kind: 'row-protrusion',
          containerSelector,
          containerLabel,
          containerRect: toBoxRect(bounds),
          offenderSelector: tblSel,
          offenderLabel: tblLabel,
          offenderRect: toBoxRect(tblRect),
          direction: 'right',
          overflowPx: tblOverflow,
        });
      }
    }

    const rows = select('tr, [role="row"]', maxRowsPerTable, tbl);
    for (const row of rows) {
      if (containerOverflows.length >= MAX_CONTAINER_OVERFLOWS) break;
      const rr = getRect(row);
      if (rr.width < 10 || rr.height < 10) continue;
      if (tblStyle.overflowX !== 'auto' && tblStyle.overflowX !== 'scroll') {
        const rowOverTbl = round2(rr.right - tblRect.right);
        if (rowOverTbl > 2.5) {
          recordOverflow({
            kind: 'row-protrusion',
            containerSelector: tblSel,
            containerLabel: tblLabel,
            containerRect: toBoxRect(tblRect),
            offenderSelector: buildSelector(row),
            offenderLabel: buildLabel(row),
            offenderRect: toBoxRect(rr),
            direction: 'right',
            overflowPx: rowOverTbl,
          });
        }
      }
      if (container && bounds) {
        const rowOverflow = round2(rr.right - bounds.right);
        if (rowOverflow > 2.5 && tblRect.right <= bounds.right + 2.5) {
          recordOverflow({
            kind: 'row-protrusion',
            containerSelector,
            containerLabel,
            containerRect: toBoxRect(bounds),
            offenderSelector: buildSelector(row),
            offenderLabel: buildLabel(row),
            offenderRect: toBoxRect(rr),
            direction: 'right',
            overflowPx: rowOverflow,
          });
        }
      }
    }
  }

  if (pageNotices.size) {
    for (const { kind, el, rect } of candidateElements) {
      if (kind !== 'control') continue;
      const scope = parentNoticeScope(el);
      if (!scope) continue;
      const { controls } = scope.edges;
      if (scope.exposeX) {
        controls.left = Math.min(controls.left, rect.left);
        const table = el.closest('table, [role="grid"]');
        if (!table || reportedTableRight.get(table) !== rect.right) {
          controls.right = Math.max(controls.right, rect.right);
        }
      }
      if (scope.exposeY) {
        controls.top = Math.min(controls.top, rect.top);
        controls.bottom = Math.max(controls.bottom, rect.bottom);
      }
    }
  }

  // Probe B: Plain text nodes visibly protruding outside a content container, section, or table cell
  const textBoxes: HTMLElement[] = [];
  const textBoxSet = new Set<HTMLElement>();
  const addTextBox = (el: HTMLElement) => {
    if (textBoxes.length >= 90 || textBoxSet.has(el)) return;
    if (!isVisibleWithinClippingAncestors(el)) return;
    textBoxSet.add(el);
    textBoxes.push(el);
  };
  for (const containers of [pageNotices, detectedCardSet]) {
    for (const box of containers) {
      if (textBoxes.length >= 30) break;
      addTextBox(box);
    }
  }
  const semanticBlocks = select(
    '[data-slot="card"], article, section, [role="region"], .ant-card, .MuiCard-root, .el-card',
    30,
  );
  for (const blk of semanticBlocks) {
    if (textBoxes.length >= 50) break;
    const br = getRect(blk);
    if (br.width >= 80 && br.height >= 24 && br.width < vw * 0.96) {
      addTextBox(blk);
    }
  }
  for (const tbl of ovTables) {
    const cells = select('td, th, [role="cell"], [role="columnheader"]', 24, tbl);
    for (const cell of cells) {
      addTextBox(cell);
    }
  }

  let totalTextNodesScanned = 0;
  for (const box of textBoxes) {
    if (
      containerOverflows.length >= MAX_CONTAINER_OVERFLOWS ||
      totalTextNodesScanned >= MAX_TEXT_NODES_SCANNED
    ) {
      break;
    }
    const bs = getStyle(box);
    const checkRight = bs.overflowX === 'visible';
    const checkBottom = bs.overflowY === 'visible';
    if (!checkRight && !checkBottom) continue;

    const br = getRect(box);
    if (br.width < 24 || br.height < 14) continue;
    const boxSel = buildSelector(box);
    const boxLabel = buildLabel(box);
    const boxRect = toBoxRect(br);

    const nextText = createBoundedTextWalker(traversable, box, 256);
    let tNode = nextText();
    let perBoxScanned = 0;
    const range = document.createRange();

    while (tNode && perBoxScanned < 32 && totalTextNodesScanned < MAX_TEXT_NODES_SCANNED) {
      const val = tNode.nodeValue?.trim() ?? '';
      if (val.length >= 2) {
        perBoxScanned++;
        totalTextNodesScanned++;
        const parentEl = tNode.parentElement;
        if (
          parentEl &&
          !SKIP_TAGS.has(parentEl.tagName) &&
          !isHiddenOrInCollapsedAncestor(ctx, parentEl) &&
          isVisibleWithinClippingAncestors(parentEl)
        ) {
          const ps = getStyle(parentEl);
          if (ps.display !== 'none' && ps.visibility !== 'hidden') {
            let isOutOfFlowInsideBox = false;
            let posAnc: HTMLElement | null = parentEl;
            for (
              let pd = 0;
              posAnc && posAnc !== box && pd < 8;
              pd++, posAnc = posAnc.parentElement
            ) {
              const pas = getStyle(posAnc);
              if (pas.position === 'absolute' || pas.position === 'fixed') {
                isOutOfFlowInsideBox = true;
                break;
              }
            }
            if (isOutOfFlowInsideBox) {
              tNode = nextText();
              continue;
            }
            try {
              range.selectNodeContents(tNode);
              const tr = range.getBoundingClientRect();
              if (tr.width >= 4 && tr.height >= 4) {
                const overR = round2(tr.right - br.right);
                const overB = round2(tr.bottom - br.bottom);
                if (
                  checkRight &&
                  overR > 2.5 &&
                  !hasScrollableAncestorBetween(parentEl, box, 'x')
                ) {
                  if (ps.overflowX === 'visible') {
                    recordOverflow({
                      kind: 'text-protrusion',
                      containerSelector: boxSel,
                      containerLabel: boxLabel,
                      containerRect: boxRect,
                      offenderSelector: buildSelector(parentEl),
                      offenderLabel: buildLabel(parentEl),
                      offenderRect: toBoxRect(tr),
                      direction: 'right',
                      overflowPx: overR,
                    });
                  }
                } else if (
                  checkBottom &&
                  overB > 3 &&
                  !hasScrollableAncestorBetween(parentEl, box, 'y')
                ) {
                  if (ps.overflowY === 'visible') {
                    recordOverflow({
                      kind: 'text-protrusion',
                      containerSelector: boxSel,
                      containerLabel: boxLabel,
                      containerRect: boxRect,
                      offenderSelector: buildSelector(parentEl),
                      offenderLabel: buildLabel(parentEl),
                      offenderRect: toBoxRect(tr),
                      direction: 'bottom',
                      overflowPx: overB,
                    });
                  }
                }
              }
            } catch {
              // Ignore range errors on detached/special text nodes
            }
          }
        }
      }
      tNode = nextText();
    }
  }

  return { textNodesScanned: totalTextNodesScanned };
}
