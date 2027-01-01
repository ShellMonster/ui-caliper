import type { VisualAtom } from '../../../../../core/types/atom.js';
import { getComposedClosest, getComposedParent } from '../../../page-shared/composed.js';
import { fnv1a64Hex } from '../../../page-shared/hash.js';
import { MIN_VISIBLE_OPACITY, SKIP_TAGS, type ExtractorContext } from '../context.js';
import type { CandidateElement, SampleResult } from '../sample.js';
import type { VisibilityResult } from '../visibility/cull.js';

export interface TableCellInfo {
  readonly inTableCell?: boolean;
  readonly inTableBodyCell?: boolean;
  readonly inStickyTableCell?: boolean;
  readonly tableCellId?: string;
  readonly isVerticallyStackedInCell?: boolean;
}

export interface DockedEdgeInfo {
  readonly inDockedSidePanel?: boolean;
  readonly isSideFixedEdgeTab?: boolean;
}

export interface RelationResolvers {
  readonly getRegionId: (el: HTMLElement) => string;
  readonly getTableCellId: (cell: Element) => string;
  readonly getDirectParentId: (parent: Element | null) => string | undefined;
  readonly getControlGroupId: (el: HTMLElement) => string | undefined;
  readonly getColumnGroupId: (el: HTMLElement) => string | undefined;
  readonly getFormId: (el: HTMLElement) => string | undefined;
  readonly navGroups: WeakMap<Element, Element>;
  readonly fieldCandidatesByForm: Map<Element, CandidateElement[]>;
  readonly fieldCandidatesByParent: Map<Element, CandidateElement[]>;
  readonly resolveAncestors: (item: CandidateElement) => {
    ancestorAtomIds: string[];
    insideScrollWrapper: boolean;
  };
  readonly resolvePageHeader: (el: HTMLElement) => {
    closestPageHeader: HTMLElement | null;
    inPageHeader?: boolean;
  };
  readonly resolveTableCellMembership: (
    item: CandidateElement,
    ancestorAtomIds: readonly string[],
  ) => TableCellInfo;
  readonly resolveWrapAxis: (
    item: CandidateElement,
    st: CSSStyleDeclaration,
  ) => VisualAtom['wrapAxis'];
  readonly resolveCardParentIds: (item: CandidateElement) => {
    directParentId?: string;
    siblingContainerId?: string;
  };
  readonly resolveDockedSideAndEdgeTab: (
    item: CandidateElement,
    st: CSSStyleDeclaration,
    inPageHeader: boolean | undefined,
  ) => DockedEdgeInfo;
}

export function createRelationResolvers(
  ctx: ExtractorContext,
  sample: SampleResult,
  visibility: VisibilityResult,
): RelationResolvers {
  const { rootScope, vw, vh, getRect, getStyle, isContentContainer } = ctx;
  const { navLists, navItemSelector } = sample;
  const { candidateElements, elToAtomId } = visibility;

  const regionIds = new WeakMap<Element, string>();
  let nextRegionNum = 1;
  const getRegionId = (el: HTMLElement): string => {
    const tableRow = getComposedClosest(el, 'tr, [role="row"]');
    let regionEl: Element | null = tableRow;
    if (!regionEl) {
      let cur = getComposedParent(el);
      while (cur && cur !== rootScope) {
        if (
          isContentContainer(cur) ||
          cur.matches(
            '[role="dialog"]:not([data-toast-item]), [role="alertdialog"]:not([data-toast-item]), [data-drawer-stack-layer="true"], section, header, aside, nav',
          )
        ) {
          regionEl = cur;
          break;
        }
        cur = getComposedParent(cur);
      }
    }
    const resolved = regionEl ?? rootScope;
    let id = regionIds.get(resolved);
    if (!id) {
      id = `reg-${nextRegionNum++}`;
      regionIds.set(resolved, id);
    }
    return id;
  };

  const tableCellIds = new WeakMap<Element, string>();
  let nextTableCellNum = 1;
  const getTableCellId = (cell: Element): string => {
    let cid = tableCellIds.get(cell);
    if (!cid) {
      cid = `cell-${nextTableCellNum++}`;
      tableCellIds.set(cell, cid);
    }
    return cid;
  };

  const directParentIds = new WeakMap<Element, string>();
  let nextDirectParentNum = 1;
  const getDirectParentId = (parent: Element | null): string | undefined => {
    if (!parent) return undefined;
    let pid = directParentIds.get(parent);
    if (!pid) {
      pid = `par-${nextDirectParentNum++}`;
      directParentIds.set(parent, pid);
    }
    return pid;
  };

  const controlGroupIds = new WeakMap<Element, string>();
  let nextControlGroupNum = 1;
  const assignControlGroupId = (container: Element | null): string | undefined => {
    if (!container) return undefined;
    let gid = controlGroupIds.get(container);
    if (!gid) {
      gid = `grp-${nextControlGroupNum++}`;
      controlGroupIds.set(container, gid);
    }
    return gid;
  };

  const getControlGroupId = (el: HTMLElement): string | undefined => {
    let cur = getComposedParent(el);
    let depth = 0;
    while (
      cur &&
      cur !== rootScope &&
      cur !== document.body &&
      cur !== document.documentElement &&
      depth < 4
    ) {
      if (getStyle(cur).display === 'contents') {
        cur = getComposedParent(cur);
        depth++;
        continue;
      }
      if (
        cur.children.length >= 2 ||
        cur.tagName === 'UL' ||
        cur.tagName === 'OL' ||
        cur.tagName === 'NAV' ||
        cur.tagName === 'FIELDSET' ||
        cur.tagName === 'FORM' ||
        isContentContainer(cur)
      ) {
        return assignControlGroupId(cur);
      }
      cur = getComposedParent(cur);
      depth++;
    }
    return assignControlGroupId(cur ?? el.parentElement);
  };

  const columnGroupIds = new WeakMap<Element, string>();
  let nextColumnGroupNum = 1;
  const assignColumnGroupId = (col: Element): string => {
    let cid = columnGroupIds.get(col);
    if (!cid) {
      cid = `col-${nextColumnGroupNum++}`;
      columnGroupIds.set(col, cid);
    }
    return cid;
  };

  const columnGroupCache = new WeakMap<Element, Element | null>();
  const getColumnGroupId = (el: HTMLElement): string | undefined => {
    if (getComposedClosest(el, 'header, nav, [role="banner"], [role="navigation"]')) return undefined;
    let cur = getComposedParent(el);
    let depth = 0;
    while (
      cur &&
      cur !== rootScope &&
      cur !== document.body &&
      cur !== document.documentElement &&
      depth < 6
    ) {
      const cached = columnGroupCache.get(cur);
      if (cached !== undefined) {
        return cached ? assignColumnGroupId(cached) : undefined;
      }
      const parent = getComposedParent(cur);
      if (parent && parent !== document.documentElement && parent.children.length >= 2) {
        const ps = getStyle(parent);
        const isMultiColParent =
          ps.display === 'grid' ||
          ps.display === 'inline-grid' ||
          ((ps.display === 'flex' || ps.display === 'inline-flex') &&
            ps.flexDirection !== 'column' &&
            ps.flexDirection !== 'column-reverse');
        if (isMultiColParent) {
          const cr = getRect(cur);
          if (cr.height >= 160 && cr.width >= 160 && cr.width < vw * 0.85) {
            let sideBySideTallCols = 0;
            const kids = parent.children;
            const limit = Math.min(kids.length, 8);
            for (let ki = 0; ki < limit; ki++) {
              const sib = kids[ki] as HTMLElement;
              if (sib === cur || SKIP_TAGS.has(sib.tagName) || sib.hidden) continue;
              const ss = getStyle(sib);
              if (
                ss.display === 'none' ||
                ss.visibility === 'hidden' ||
                Number.parseFloat(ss.opacity) < MIN_VISIBLE_OPACITY
              ) {
                continue;
              }
              const sr = getRect(sib);
              if (sr.height >= 160 && sr.width >= 160) {
                const vOv = Math.min(cr.bottom, sr.bottom) - Math.max(cr.top, sr.top);
                const hOv = Math.min(cr.right, sr.right) - Math.max(cr.left, sr.left);
                if (vOv >= 80 && hOv <= 8) {
                  sideBySideTallCols++;
                  break;
                }
              }
            }
            if (sideBySideTallCols >= 1) {
              columnGroupCache.set(cur, cur);
              return assignColumnGroupId(cur);
            }
          }
        }
      }
      cur = parent;
      depth++;
    }
    return undefined;
  };

  const encodeFormKeyPart = (raw: string): string =>
    raw.length <= 64 ? raw : `${raw.slice(0, 32)}#${fnv1a64Hex(raw)}`;

  const getFormCandidateKey = (form: Element): string | undefined => {
    const idAttr = form.getAttribute('id')?.trim();
    if (idAttr) return `form#${encodeFormKeyPart(idAttr)}`;
    const testId = form.getAttribute('data-testid')?.trim();
    if (testId) return `form[data-testid="${encodeFormKeyPart(testId)}"]`;
    const nameAttr = form.getAttribute('name')?.trim();
    if (nameAttr) return `form[name="${encodeFormKeyPart(nameAttr)}"]`;
    const ariaLabel = form.getAttribute('aria-label')?.trim();
    if (ariaLabel) return `form[aria-label="${encodeFormKeyPart(ariaLabel)}"]`;
    return undefined;
  };

  // Precompute semantic key uniqueness across distinct <form> nodes in candidateElements
  // (single pass, composed/Shadow-DOM aware) so colliding keys fall back to ephemeral `form-N`.
  const formCandidateKeys = new WeakMap<Element, string | null>();
  const formCandidateCounts = new Map<string, number>();
  const seenForms = new Set<Element>();
  for (const item of candidateElements) {
    if (item.kind !== 'control' && item.kind !== 'heading') continue;
    const form = getComposedClosest(item.el, 'form');
    if (!form || seenForms.has(form)) continue;
    seenForms.add(form);
    const key = getFormCandidateKey(form);
    formCandidateKeys.set(form, key ?? null);
    if (key) formCandidateCounts.set(key, (formCandidateCounts.get(key) ?? 0) + 1);
  }

  const formIds = new WeakMap<Element, string>();
  let nextFormNum = 1;
  const getFormId = (el: HTMLElement): string | undefined => {
    const form = getComposedClosest(el, 'form');
    if (!form) return undefined;
    let fid = formIds.get(form);
    if (!fid) {
      let key = formCandidateKeys.get(form);
      if (key === undefined) {
        key = getFormCandidateKey(form) ?? null;
        formCandidateKeys.set(form, key);
      }
      if (key && formCandidateCounts.get(key) === 1) fid = key;
      else fid = `form-${nextFormNum++}`;
      formIds.set(form, fid);
    }
    return fid;
  };

  const navGroups = new WeakMap<Element, Element>();
  if (navLists.size) {
    const represented = new Set(
      candidateElements
        .filter((c) => c.kind === 'control')
        .map((c) => c.el.closest(navItemSelector)),
    );
    for (const [list, items] of navLists) {
      let top = -Infinity;
      let bottom = Infinity;
      for (const el of items) {
        const r = getRect(el);
        top = Math.max(top, r.top);
        bottom = Math.min(bottom, r.bottom);
      }
      if (top >= bottom) continue;
      let group = list;
      for (const el of items.sort((a, b) => getRect(a).left - getRect(b).left)) {
        if (!represented.has(el)) group = el;
        else navGroups.set(el, group);
      }
    }
  }

  const fieldCandidatesByForm = new Map<Element, CandidateElement[]>();
  const fieldCandidatesByParent = new Map<Element, CandidateElement[]>();
  candidateElements.forEach((item) => {
    if (item.kind === 'control' && item.subKind === 'field') {
      const fEl = item.el.closest('form');
      if (fEl) {
        const list = fieldCandidatesByForm.get(fEl) ?? [];
        list.push(item);
        fieldCandidatesByForm.set(fEl, list);
      }
      if (item.el.parentElement) {
        const pList = fieldCandidatesByParent.get(item.el.parentElement) ?? [];
        pList.push(item);
        fieldCandidatesByParent.set(item.el.parentElement, pList);
      }
    }
  });

  const resolveAncestors = (item: CandidateElement) => {
    const ancestorAtomIds: string[] = [];
    let insideScrollWrapper = false;
    let sawScrollBetween = false;
    let sawHorizScroll = false;
    let parent = getComposedParent(item.el);
    while (parent && parent !== document.documentElement) {
      const ps = getStyle(parent);
      const isHorizScrollable = ps.overflowX === 'auto' || ps.overflowX === 'scroll';
      const isScrollableParent =
        isHorizScrollable || ps.overflowY === 'auto' || ps.overflowY === 'scroll';
      if (isHorizScrollable) sawHorizScroll = true;
      if (isScrollableParent) sawScrollBetween = true;
      const ancId = elToAtomId.get(parent);
      if (ancId) {
        ancestorAtomIds.push(ancId);
        if (sawScrollBetween) insideScrollWrapper = true;
      }
      parent = getComposedParent(parent);
    }
    if (item.subKind === 'nav-link' && sawHorizScroll) {
      insideScrollWrapper = true;
    }
    return { ancestorAtomIds, insideScrollWrapper };
  };

  const resolvePageHeader = (el: HTMLElement) => {
    let inPageHeader: boolean | undefined;
    const closestPageHeader = getComposedClosest(el, 'header, [role="banner"]');
    if (
      closestPageHeader &&
      !closestPageHeader.closest(
        'main, article, section, fieldset, [role="dialog"], [role="alertdialog"]',
      )
    ) {
      let headerInsideContainer = false;
      let hp = closestPageHeader.parentElement;
      while (hp && hp !== rootScope && hp !== document.body && hp !== document.documentElement) {
        if (isContentContainer(hp)) {
          headerInsideContainer = true;
          break;
        }
        hp = hp.parentElement;
      }
      if (!headerInsideContainer) {
        const hr = getRect(closestPageHeader);
        if (hr.top <= 24 && hr.height <= 96) {
          inPageHeader = true;
        }
      }
    }
    return { closestPageHeader, inPageHeader };
  };

  const resolveTableCellMembership = (
    item: CandidateElement,
    ancestorAtomIds: readonly string[],
  ): TableCellInfo => {
    let inTableCell: boolean | undefined;
    let inTableBodyCell: boolean | undefined;
    let inStickyTableCell: boolean | undefined;
    let tableCellId: string | undefined;
    let isVerticallyStackedInCell: boolean | undefined;
    const closestCell = item.el.closest(
      'td, th, [role="cell"], [role="gridcell"]',
    ) as HTMLElement | null;
    if (closestCell) {
      inTableCell = true;
      tableCellId = getTableCellId(closestCell);
      const cellTag = closestCell.tagName;
      const cellRole = closestCell.getAttribute('role');
      const isBodyCell = cellTag === 'TD' || cellRole === 'cell' || cellRole === 'gridcell';
      if (isBodyCell) inTableBodyCell = true;
      const cellStyle = getStyle(closestCell);
      if (
        cellStyle.position === 'sticky' &&
        ((cellStyle.left !== 'auto' && Number.isFinite(Number.parseFloat(cellStyle.left))) ||
          (cellStyle.right !== 'auto' && Number.isFinite(Number.parseFloat(cellStyle.right))))
      ) {
        inStickyTableCell = true;
      }
      if (isBodyCell && item.kind === 'control') {
        try {
          const tw = document.createTreeWalker(closestCell, NodeFilter.SHOW_TEXT);
          const rng = document.createRange();
          let tn = tw.nextNode();
          let scanned = 0;
          while (tn && scanned < 16) {
            scanned++;
            if (tn.nodeValue && tn.nodeValue.trim().length > 0 && !item.el.contains(tn)) {
              const pEl = tn.parentElement;
              if (pEl && !SKIP_TAGS.has(pEl.tagName)) {
                const ps = getStyle(pEl);
                if (ps.display !== 'none' && ps.visibility !== 'hidden') {
                  rng.selectNodeContents(tn);
                  const tr = rng.getBoundingClientRect();
                  if (tr.width >= 4 && tr.height >= 4) {
                    const hOv =
                      Math.min(item.rect.right, tr.right) - Math.max(item.rect.left, tr.left);
                    const isAboveOrBelow =
                      tr.top >= item.rect.bottom - 2 || tr.bottom <= item.rect.top + 2;
                    if (hOv > 4 && isAboveOrBelow) {
                      isVerticallyStackedInCell = true;
                      break;
                    }
                  }
                }
              }
            }
            tn = tw.nextNode();
          }
        } catch {
          // Ignore range errors
        }
      }
    } else if ((item.kind === 'heading' || item.kind === 'control') && ancestorAtomIds.length > 0) {
      let curP = item.el.parentElement;
      let steps = 0;
      while (curP && curP !== rootScope && !isContentContainer(curP) && steps < 3) {
        steps++;
        const ps = getStyle(curP);
        const isRowLayout =
          ps.display === 'grid' ||
          ps.display === 'inline-grid' ||
          ((ps.display === 'flex' || ps.display === 'inline-flex') &&
            ps.flexDirection !== 'column' &&
            ps.flexDirection !== 'column-reverse');
        if (isRowLayout && curP.children.length >= 2) {
          const sibRects: DOMRect[] = [];
          const maxSib = Math.min(curP.children.length, 8);
          for (let si = 0; si < maxSib; si++) {
            const sib = curP.children[si] as HTMLElement;
            if (SKIP_TAGS.has(sib.tagName) || sib.hidden) continue;
            const sr = getRect(sib);
            if (sr.width >= 4 && sr.height >= 4) sibRects.push(sr);
          }
          if (sibRects.length >= 2) {
            sibRects.sort((a, b) => a.left - b.left);
            for (let si = 1; si < sibRects.length; si++) {
              const prevR = sibRects[si - 1];
              const nextR = sibRects[si];
              const yOv = Math.min(prevR.bottom, nextR.bottom) - Math.max(prevR.top, nextR.top);
              if (nextR.left >= prevR.right - 2 && yOv > 4) {
                inTableCell = true;
                break;
              }
            }
          }
        }
        if (inTableCell) break;
        curP = curP.parentElement;
      }
    }
    return {
      inTableCell,
      inTableBodyCell,
      inStickyTableCell,
      tableCellId,
      isVerticallyStackedInCell,
    };
  };

  const resolveWrapAxis = (
    item: CandidateElement,
    st: CSSStyleDeclaration,
  ): VisualAtom['wrapAxis'] => {
    let layoutParent = item.kind === 'control' ? getComposedParent(item.el) : null;
    for (let depth = 0; layoutParent && depth < 6; depth++) {
      const lpStyle = getStyle(layoutParent);
      if (lpStyle.display === 'contents') {
        layoutParent = getComposedParent(layoutParent);
        continue;
      }
      if (lpStyle.position === 'absolute' || lpStyle.position === 'fixed') {
        break;
      }
      if (lpStyle.display.endsWith('flex') && lpStyle.flexWrap !== 'nowrap') {
        break;
      }
      if (
        depth < 5 &&
        !isContentContainer(layoutParent) &&
        layoutParent !== rootScope &&
        layoutParent !== document.body &&
        layoutParent.tagName !== 'TABLE' &&
        layoutParent.tagName !== 'SECTION'
      ) {
        const lpr = getRect(layoutParent);
        if (lpr.height <= item.rect.height + 36 && lpr.width < vw * 0.85) {
          layoutParent = getComposedParent(layoutParent);
          continue;
        }
      }
      break;
    }
    const layout = layoutParent && getStyle(layoutParent);
    if (
      layout?.display.endsWith('flex') &&
      layout.flexWrap !== 'nowrap' &&
      st.position !== 'absolute' &&
      st.position !== 'fixed'
    ) {
      const verticalInline = /^(vertical|sideways)-/.test(layout.writingMode);
      return layout.flexDirection.startsWith('row') === verticalInline ? 'horizontal' : 'vertical';
    }
    return undefined;
  };

  const resolveCardParentIds = (item: CandidateElement) => {
    const directParentEl = item.kind === 'card' ? getComposedParent(item.el) : null;
    const directParentId = directParentEl ? getDirectParentId(directParentEl) : undefined;
    let siblingContainerId: string | undefined;
    if (directParentEl) {
      let sibParent: HTMLElement | null = directParentEl;
      for (let depth = 0; sibParent && depth < 3; depth++) {
        if (
          sibParent === rootScope ||
          sibParent === document.body ||
          sibParent.children.length !== 1 ||
          elToAtomId.has(sibParent)
        ) {
          break;
        }
        const nextParent = getComposedParent(sibParent);
        if (!nextParent || nextParent === document.documentElement) break;
        sibParent = nextParent;
      }
      if (sibParent && sibParent !== directParentEl) {
        siblingContainerId = getDirectParentId(sibParent);
      }
    }
    return { directParentId, siblingContainerId };
  };

  const resolveDockedSideAndEdgeTab = (
    item: CandidateElement,
    st: CSSStyleDeclaration,
    inPageHeader: boolean | undefined,
  ): DockedEdgeInfo => {
    let inDockedSidePanel: boolean | undefined;
    let isSideFixedEdgeTab: boolean | undefined;
    const isFlushLeftEdge = item.rect.left >= 0 && item.rect.left <= 2;
    const isFlushRightEdge = vw - item.rect.right >= 0 && vw - item.rect.right <= 2;
    if (!isFlushLeftEdge && !isFlushRightEdge) {
      return { inDockedSidePanel, isSideFixedEdgeTab };
    }
    const innerEdgePad = isFlushLeftEdge
      ? Number.parseFloat(st.paddingLeft) || 0
      : Number.parseFloat(st.paddingRight) || 0;
    let hasSafeInnerEdgePad = innerEdgePad >= 8;
    if (!hasSafeInnerEdgePad && item.kind === 'control' && item.el.tagName !== 'INPUT') {
      try {
        const rng = document.createRange();
        rng.selectNodeContents(item.el);
        const tr = rng.getBoundingClientRect();
        if (tr.width >= 4 && tr.height >= 4) {
          const textDist = isFlushLeftEdge ? tr.left - item.rect.left : item.rect.right - tr.right;
          if (textDist >= 8) hasSafeInnerEdgePad = true;
        }
      } catch {
        // Ignore range errors
      }
    }
    if (hasSafeInnerEdgePad) {
      let curPane = getComposedParent(item.el);
      for (
        let pd = 0;
        curPane && curPane !== document.body && curPane !== document.documentElement && pd < 6;
        pd++
      ) {
        const pr = getRect(curPane);
        const dockedSameSide = isFlushLeftEdge ? pr.left <= 2 : vw - pr.right <= 2;
        if (
          dockedSameSide &&
          pr.height >= vh * 0.55 &&
          pr.width <= Math.min(420, vw * 0.72) &&
          pr.width < vw - 80
        ) {
          const ps = getStyle(curPane);
          const isSemanticAside =
            curPane.tagName === 'ASIDE' || curPane.getAttribute('role') === 'complementary';
          const isFixedOrScrollPane =
            ps.position === 'fixed' ||
            ps.position === 'sticky' ||
            /(auto|scroll|hidden|clip)/.test(ps.overflowY);
          let hasSideBySideTallSibling = false;
          const paneParent = getComposedParent(curPane);
          if (paneParent && paneParent.children.length >= 2) {
            const lim = Math.min(paneParent.children.length, 8);
            for (let si = 0; si < lim; si++) {
              const sib = paneParent.children[si] as HTMLElement;
              if (sib === curPane || SKIP_TAGS.has(sib.tagName) || sib.hidden) continue;
              const sr = getRect(sib);
              const hOv = Math.min(pr.right, sr.right) - Math.max(pr.left, sr.left);
              if (sr.height >= vh * 0.45 && sr.width >= 100 && hOv <= 8) {
                hasSideBySideTallSibling = true;
                break;
              }
            }
          }
          if (isSemanticAside || hasSideBySideTallSibling || isFixedOrScrollPane) {
            inDockedSidePanel = true;
            break;
          }
        }
        curPane = getComposedParent(curPane);
      }
    }
    if (
      item.kind === 'control' &&
      item.subKind !== 'field' &&
      !inPageHeader &&
      item.rect.width <= 180 &&
      item.rect.height <= 120
    ) {
      let curFix: HTMLElement | null = item.el;
      for (
        let fd = 0;
        curFix && curFix !== document.body && curFix !== document.documentElement && fd <= 8;
        fd++
      ) {
        if (curFix.matches('header, [role="banner"]')) break;
        const fs = getStyle(curFix);
        const fz = Number.parseInt(fs.zIndex, 10) || 0;
        const fr = getRect(curFix);
        const isElevatedSideDock =
          fs.position === 'absolute' &&
          fz >= 10 &&
          fr.width <= 180 &&
          (isFlushLeftEdge ? fr.left <= 2 : vw - fr.right <= 2);
        if (fs.position === 'fixed' || fs.position === 'sticky' || isElevatedSideDock) {
          isSideFixedEdgeTab = true;
          break;
        }
        curFix = getComposedParent(curFix);
      }
    }
    return { inDockedSidePanel, isSideFixedEdgeTab };
  };

  return {
    getRegionId,
    getTableCellId,
    getDirectParentId,
    getControlGroupId,
    getColumnGroupId,
    getFormId,
    navGroups,
    fieldCandidatesByForm,
    fieldCandidatesByParent,
    resolveAncestors,
    resolvePageHeader,
    resolveTableCellMembership,
    resolveWrapAxis,
    resolveCardParentIds,
    resolveDockedSideAndEdgeTab,
  };
}
