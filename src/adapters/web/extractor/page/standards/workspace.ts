import type {
  ExtractedActionBarFact,
  KpiGridFact,
  PeerFilterGroupFact,
  PrimaryNavEllipsisFact,
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../../../core/advisories/types.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import {
  collectFormLabelGroups,
  extractActionBarsFromContainer,
  isSrOnlyBox,
  isVisibleBox,
} from './action-bars.js';
import {
  collectBoundedTree,
  createFastSelectorBuilder,
  createSafeElementReadCache,
  createScanBudget,
  getSafeDocument,
  getViewportSize,
  safeElementMatches,
  WIRE_CAP_LIST,
  type BoundedTreeSnapshot,
  type FastSelectorBuilder,
  type ScanBudget,
} from './bounds.js';
import { collectStyleTelemetry } from './telemetry.js';

export interface CollectStandardsOptions {
  readonly includeStyles?: boolean;
  readonly includeWorkspace?: boolean;
  readonly maxNodes?: number;
  readonly rootSelector?: string;
}

export interface StandardsWirePayload {
  readonly version: 1;
  readonly styles?: StandardsStyleFacts;
  readonly workspace?: StandardsWorkspaceFacts;
}

const DEFAULT_MAX_NODES = 3_000;
const NAV_SEL = 'nav, aside, [role="navigation"], [role="complementary"]';
const NAV_ITEM_SEL = 'a, button, [role="menuitem"], [role="treeitem"]';
const FILTER_CTRL_SEL =
  'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]), select, [role="combobox"]';
const FORM_CTRL_SEL = 'input:not([type="hidden"]), select, textarea, [role="combobox"]';
const INTERACTIVE_SEL =
  'a, button, input:not([type="hidden"]), select, textarea, [role="button"], [role="combobox"]';
const DIALOG_SEL = '[role="dialog"], [role="alertdialog"], dialog[open]';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function measureActualTextRangeOverflow(
  textHost: Element,
  hostRect: DOMRect,
  hostStyle: CSSStyleDeclaration,
  doc: Document | undefined,
  nodeBudget: number,
  scanBudget: ScanBudget,
): { readonly overflowPx: number; readonly truncated: boolean } {
  if (!doc || typeof doc.createRange !== 'function') return { overflowPx: 0, truncated: false };
  const padL = Number.parseFloat(hostStyle.paddingLeft) || 0;
  const padR = Number.parseFloat(hostStyle.paddingRight) || 0;
  const bdrL = Number.parseFloat(hostStyle.borderLeftWidth) || 0;
  const bdrR = Number.parseFloat(hostStyle.borderRightWidth) || 0;
  const contentWidth = Math.max(0, hostRect.width - padL - padR - bdrL - bdrR);
  if (contentWidth <= 0) return { overflowPx: 0, truncated: false };

  const maxVisits = Math.max(1, Math.min(64, nodeBudget));
  let textSpanWidth = 0;
  let rangeTruncated = false;
  const stack: Node[] = [textHost];
  let visited = 0;
  while (stack.length > 0 && visited < maxVisits) {
    const node = stack.pop()!;
    visited++;
    if (node.nodeType === 3) {
      const val = node.nodeValue ?? '';
      if (!val.trim()) continue;
      try {
        const range = doc.createRange();
        range.selectNodeContents(node);
        const rr = range.getBoundingClientRect();
        textSpanWidth += rr.width;
      } catch {
        // Ignore invalid range
      }
    } else if (node.childNodes && node.childNodes.length > 0) {
      const headroom = Math.min(maxVisits - visited - stack.length, scanBudget.remaining());
      if (headroom <= 0) {
        scanBudget.markTruncated();
        rangeTruncated = true;
        continue;
      }
      const take = Math.min(node.childNodes.length, headroom);
      if (take < node.childNodes.length) {
        scanBudget.markTruncated();
        rangeTruncated = true;
      }
      for (let i = take - 1; i >= 0; i--) {
        if (!scanBudget.tryConsume()) {
          rangeTruncated = true;
          break;
        }
        stack.push(node.childNodes[i]);
      }
    }
  }
  if (stack.length > 0) rangeTruncated = true;
  return { overflowPx: Math.max(0, textSpanWidth - contentWidth), truncated: rangeTruncated };
}

function hasKpiCardSemantics(el: Element): boolean {
  const txt = (el.textContent ?? '').trim();
  if (!txt) return false;
  const hasDigit = /\d/.test(txt);
  const childBlocks = el.children ? el.children.length : 0;
  return hasDigit || childBlocks >= 2;
}

function isClippedOverflow(style: CSSStyleDeclaration): boolean {
  const ox = (style.overflowX || style.overflow || 'visible').toLowerCase();
  return ox !== 'visible';
}

/**
 * Pure browser collector for workspace craft facts, surface profile signals,
 * and action-bar/drawer/modal archetype + slot extraction.
 * Uses ONLY the single bounded tree snapshot (zero unbounded `querySelectorAll` calls).
 */
export function collectWorkspaceFacts(
  root: Element | null,
  options: {
    readonly maxNodes?: number;
    readonly cache?: ElementReadCache;
    readonly snapshot?: BoundedTreeSnapshot;
    readonly getSelector?: (el: Element) => string;
    readonly scanBudget?: ScanBudget;
  } = {},
): StandardsWorkspaceFacts {
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;
  const cache = options.cache ?? createSafeElementReadCache(root, maxNodes);
  const scanBudget = options.scanBudget ?? createScanBudget(maxNodes * 2);
  const { vw, vh } = getViewportSize(root);
  const doc = getSafeDocument(root);
  const snapshot = options.snapshot ?? collectBoundedTree(root, maxNodes);
  const getSelector = options.getSelector ?? createFastSelectorBuilder(snapshot.elements);

  if (snapshot.elements.length === 0) {
    return {
      hasDockedPrimarySidebar: false,
      measuredTableRowCount: 0,
      formControlRatio: 0,
      heroEvidenceScore: 0,
      totalInteractiveCount: 0,
      peerFilterGroups: [],
      kpiGrids: [],
      desktopPrimaryNavEllipsis: [],
      actionBars: [],
      formLabelGroups: [],
      truncated: snapshot.truncated,
      nodesVisited: snapshot.nodesVisited,
    };
  }

  let truncated = snapshot.truncated;
  const elements = snapshot.elements;

  const navContainers: Element[] = [];
  const tableRows: Element[] = [];
  const formControls: Element[] = [];
  const filterControls: Element[] = [];
  const interactiveElements: Element[] = [];
  const gridCandidates: Element[] = [];
  const dialogContainers: Element[] = [];
  const formContainers: Element[] = [];
  let firstH1: Element | null = null;

  for (const el of elements) {
    const tag = (el.tagName || '').toUpperCase();
    if (!tag) continue;
    if (!firstH1 && tag === 'H1') firstH1 = el;
    if (safeElementMatches(el, NAV_SEL)) navContainers.push(el);
    if (safeElementMatches(el, 'tbody tr, [role="row"]')) tableRows.push(el);
    if (safeElementMatches(el, FORM_CTRL_SEL)) formControls.push(el);
    if (safeElementMatches(el, FILTER_CTRL_SEL)) filterControls.push(el);
    if (safeElementMatches(el, INTERACTIVE_SEL)) interactiveElements.push(el);
    if (tag === 'DIV' || tag === 'SECTION' || tag === 'UL') gridCandidates.push(el);
    if (safeElementMatches(el, DIALOG_SEL)) dialogContainers.push(el);
    if (tag === 'FORM') formContainers.push(el);
  }

  // Build bounded descendant indices from `elements` ONLY (zero extra DOM queries!).
  const navItemsByNav = new Map<Element, Element[]>();
  const navLinkSet = new Set<Element>();
  const spansByNavLink = new Map<Element, Element[]>();
  const descendantsByDialog = new Map<Element, Element[]>();
  const descendantsByForm = new Map<Element, Element[]>();
  const dialogSet = new Set(dialogContainers);
  const formSet = new Set(formContainers);
  const navSet = new Set(navContainers);

  for (const el of elements) {
    let cur: Element | null = el.parentElement;
    let hops = 0;
    let matchedNav = false;
    let matchedNavLink = false;
    let matchedDlg = false;
    let matchedForm = false;
    const isSpan = (el.tagName || '').toUpperCase() === 'SPAN';

    while (cur && hops < 16) {
      if (navSet.has(cur) && safeElementMatches(el, NAV_ITEM_SEL)) {
        const list = navItemsByNav.get(cur) ?? [];
        list.push(el);
        navItemsByNav.set(cur, list);
        navLinkSet.add(el);
        matchedNav = true;
      }
      if (isSpan && !matchedNavLink && navLinkSet.has(cur)) {
        const list = spansByNavLink.get(cur) ?? [];
        if (list.length < 8) list.push(el);
        spansByNavLink.set(cur, list);
        matchedNavLink = true;
      }
      if (!matchedDlg && dialogSet.has(cur)) {
        const list = descendantsByDialog.get(cur) ?? [];
        list.push(el);
        descendantsByDialog.set(cur, list);
        matchedDlg = true;
      }
      if (!matchedForm && formSet.has(cur)) {
        const list = descendantsByForm.get(cur) ?? [];
        list.push(el);
        descendantsByForm.set(cur, list);
        matchedForm = true;
      }
      if (matchedDlg && matchedForm && (!isSpan || matchedNavLink) && hops >= 4 && matchedNav) break;
      cur = cur.parentElement;
      hops++;
    }
  }

  // 1. Docked primary sidebar & wide-desktop primary nav ellipsis
  let hasDockedPrimarySidebar = false;
  const desktopPrimaryNavEllipsis: PrimaryNavEllipsisFact[] = [];
  const seenEllipsisLinks = new Set<Element>();
  let visibleNavCount = 0;

  for (const nav of navContainers) {
    if (typeof nav.hasAttribute === 'function' && nav.hasAttribute('hidden')) continue;
    const nr = cache.getRect(nav);
    const ns = cache.getStyle(nav);
    if (!isVisibleBox(nr, ns)) continue;
    if (visibleNavCount >= 16) {
      truncated = true;
      break;
    }
    visibleNavCount++;
    const isBreadcrumb = (nav.getAttribute('aria-label') ?? '').toLowerCase().includes('breadcrumb');
    if (isBreadcrumb) continue;

    const isDockedSidebar =
      (nr.left <= 24 || vw - nr.right <= 24) &&
      nr.height >= vh * 0.65 &&
      nr.width >= 140 &&
      nr.width <= vw * 0.35;

    const navLinks = (navItemsByNav.get(nav) ?? []).filter((item) =>
      isVisibleBox(cache.getRect(item), cache.getStyle(item)),
    );
    if (isDockedSidebar && navLinks.length >= 3) {
      hasDockedPrimarySidebar = true;
    }

    const isPrimaryTopNav = nr.top <= 120 && nr.width >= vw * 0.35 && navLinks.length >= 2;
    if (vw >= 1024 && (isPrimaryTopNav || (isDockedSidebar && navLinks.length >= 3))) {
      if (isDockedSidebar && nr.width < 84) continue;
      const navId = getSelector(nav);
      for (const link of navLinks) {
        if (seenEllipsisLinks.has(link)) continue;
        // Use ONLY bounded visited spans (NEVER unbounded link.querySelectorAll('span')!)
        const boundedSpans = spansByNavLink.get(link) ?? [];
        const textHost =
          boundedSpans.find((sp) => {
            const ss = cache.getStyle(sp);
            return ss.textOverflow === 'ellipsis' && ss.whiteSpace === 'nowrap' && isClippedOverflow(ss);
          }) ?? link;
        const ts = cache.getStyle(textHost);
        // Require actual clipping (`overflow !== 'visible'`) alongside nowrap + ellipsis!
        if (ts.whiteSpace !== 'nowrap' || ts.textOverflow !== 'ellipsis' || !isClippedOverflow(ts)) {
          continue;
        }
        const sw = textHost.scrollWidth;
        const cw = textHost.clientWidth;
        if (sw <= cw + 1) continue;

        const rangeRes = measureActualTextRangeOverflow(
          textHost,
          cache.getRect(textHost),
          ts,
          doc,
          maxNodes,
          scanBudget,
        );
        if (rangeRes.truncated) truncated = true;
        if (rangeRes.overflowPx > 0.5) {
          if (desktopPrimaryNavEllipsis.length >= WIRE_CAP_LIST) {
            truncated = true;
            break;
          }
          seenEllipsisLinks.add(link);
          desktopPrimaryNavEllipsis.push({
            navId,
            isDockedPrimarySidebar: isDockedSidebar,
            viewportWidth: vw,
            itemAtomId: getSelector(link),
            label: (link.textContent ?? '').trim().slice(0, 64),
            scrollWidth: sw,
            clientWidth: cw,
            rangeOverflowPx: round2(rangeRes.overflowPx),
          });
        }
      }
    }
  }

  // 2. Surface profile counts
  let measuredTableRowCount = 0;
  for (const r of tableRows) {
    if (isVisibleBox(cache.getRect(r), cache.getStyle(r))) measuredTableRowCount++;
  }
  const visibleFormControls = formControls.filter((el) =>
    isVisibleBox(cache.getRect(el), cache.getStyle(el)),
  );
  const visibleFilterControls = filterControls.filter((el) =>
    isVisibleBox(cache.getRect(el), cache.getStyle(el)),
  );
  const visibleInteractive = interactiveElements.filter((el) =>
    isVisibleBox(cache.getRect(el), cache.getStyle(el)),
  );
  const totalInteractiveCount = visibleInteractive.length;
  const formControlRatio =
    totalInteractiveCount > 0 ? round2(visibleFormControls.length / totalInteractiveCount) : 0;

  let heroEvidenceScore = 0;
  if (firstH1) {
    const hr = cache.getRect(firstH1);
    const hs = cache.getStyle(firstH1);
    if (isVisibleBox(hr, hs)) {
      const hfs = Number.parseFloat(hs.fontSize) || 0;
      if (hr.top < vh * 0.65 && hfs >= 32) heroEvidenceScore += 2;
      if (hs.textAlign === 'center') heroEvidenceScore += 1;
    }
  }

  // 3. Peer filter label inconsistency: strictly SAME single horizontal filter row
  //    (excludes 2+2+1 regular forms AND excludes 4 unlabeled row-1 + 1 labeled row-2 forms!)
  const peerFilterGroups: PeerFilterGroupFact[] = [];
  const controlsByParent = new Map<Element, Element[]>();
  for (const ctrl of visibleFilterControls) {
    const p1 = ctrl.parentElement;
    if (p1) {
      const l1 = controlsByParent.get(p1) ?? [];
      l1.push(ctrl);
      controlsByParent.set(p1, l1);
    }
    const p2 = p1?.parentElement;
    if (p2) {
      const l2 = controlsByParent.get(p2) ?? [];
      l2.push(ctrl);
      controlsByParent.set(p2, l2);
    }
  }

  for (const [container, controlsInGroup] of controlsByParent.entries()) {
    if (controlsInGroup.length < 5 || controlsInGroup.length > 24) continue;
    const cr = cache.getRect(container);
    if (cr.height > 120 || cr.width < 320) continue;

    const withRects = controlsInGroup
      .map((el) => ({ el, rect: cache.getRect(el) }))
      .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
    const filterRows: (typeof withRects)[] = [];
    for (const item of withRects) {
      const tail = filterRows.length > 0 ? filterRows[filterRows.length - 1] : undefined;
      if (tail && Math.abs(tail[0].rect.top - item.rect.top) <= 16) {
        tail.push(item);
      } else {
        filterRows.push([item]);
      }
    }
    // Strictly require a single horizontal peer row so multi-row forms (4 unlabeled row 1 + 1 labeled row 2) do not fire!
    if (filterRows.length !== 1 || filterRows[0].length < 5) continue;

    let unlabeledCount = 0;
    let bareLabelCount = 0;
    const atomIds: string[] = [];
    const bareLabelAtomIds: string[] = [];

    for (const { el: ctrl, rect: ctrlRect } of withRects) {
      atomIds.push(getSelector(ctrl));
      const prev = ctrl.previousElementSibling;
      const prevTag = (prev?.tagName || '').toUpperCase();
      let hasBareLabel = false;
      if (prev && (prevTag === 'LABEL' || prevTag === 'SPAN')) {
        const pr = cache.getRect(prev);
        const ps = cache.getStyle(prev);
        const pt = (prev.textContent ?? '').trim();
        if (
          isVisibleBox(pr, ps) &&
          !isSrOnlyBox(pr, ps) &&
          pt.length >= 2 &&
          pt.length <= 24 &&
          !/^[-~至to%¥$€]+$/i.test(pt) &&
          pr.right <= ctrlRect.left + 8
        ) {
          hasBareLabel = true;
          bareLabelAtomIds.push(getSelector(prev));
        }
      }
      if (!hasBareLabel && ctrl.parentElement && ctrl.parentElement !== container) {
        const wrapperPrev =
          typeof ctrl.parentElement.querySelector === 'function'
            ? ctrl.parentElement.querySelector(':scope > label')
            : null;
        if (wrapperPrev) {
          const wr = cache.getRect(wrapperPrev);
          const ws = cache.getStyle(wrapperPrev);
          const wt = (wrapperPrev.textContent ?? '').trim();
          if (isVisibleBox(wr, ws) && !isSrOnlyBox(wr, ws) && wt.length >= 2 && wt.length <= 24) {
            hasBareLabel = true;
            bareLabelAtomIds.push(getSelector(wrapperPrev));
          }
        }
      }
      if (hasBareLabel) bareLabelCount++;
      else unlabeledCount++;
    }

    if (unlabeledCount >= 4 && bareLabelCount === 1) {
      if (peerFilterGroups.length >= WIRE_CAP_LIST) {
        truncated = true;
        break;
      }
      peerFilterGroups.push({
        containerId: getSelector(container),
        unlabeledCount,
        bareLabelCount,
        atomIds: atomIds.slice(0, 12),
        bareLabelAtomIds,
      });
      break;
    }
  }

  // 4. KPI orphan last row: strictly static uniform 4+1 KPI metric grid (row1=4, row2=1, total=5)
  const kpiGrids: KpiGridFact[] = [];
  if (gridCandidates.length > 400) truncated = true;
  for (const el of gridCandidates.slice(0, 400)) {
    const s = cache.getStyle(el);
    if (s.display !== 'grid' && s.display !== 'flex') continue;
    if (s.overflowX === 'auto' || s.overflowX === 'scroll') continue;
    if (el.getAttribute('aria-busy') === 'true') continue;
    // O(1) length guard before reading any child elements (avoids Array.from on 1,000-child grids!)
    const childCollection = el.children;
    const childCount = childCollection ? childCollection.length : 0;
    if (childCount !== 5) continue;

    const children: { el: Element; rect: DOMRect; style: CSSStyleDeclaration }[] = [];
    for (let i = 0; i < childCount; i++) {
      if (!scanBudget.tryConsume()) {
        truncated = true;
        break;
      }
      const ch = childCollection[i];
      const rect = cache.getRect(ch);
      const style = cache.getStyle(ch);
      if (isVisibleBox(rect, style)) {
        children.push({ el: ch, rect, style });
      }
    }
    if (children.length !== 5) continue;

    let validCards = true;
    for (const c of children) {
      if (c.rect.width < 100 || c.rect.height < 48 || c.rect.height > 260 || !hasKpiCardSemantics(c.el)) {
        validCards = false;
        break;
      }
    }
    if (!validCards) continue;

    children.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
    const rowBuckets: (typeof children)[] = [];
    for (const ch of children) {
      const tail = rowBuckets.length > 0 ? rowBuckets[rowBuckets.length - 1] : undefined;
      if (tail && Math.abs(tail[0].rect.top - ch.rect.top) <= 12) {
        tail.push(ch);
      } else {
        rowBuckets.push([ch]);
      }
    }
    // Strict contract geometry: exactly 2 rows of [4, 1]
    if (rowBuckets.length !== 2 || rowBuckets[0].length !== 4 || rowBuckets[1].length !== 1) {
      continue;
    }

    const avgW = children.reduce((sum, c) => sum + c.rect.width, 0) / children.length;
    const uniformWidth = children.every((c) => Math.abs(c.rect.width - avgW) <= Math.max(8, avgW * 0.08));
    if (!uniformWidth) continue;

    if (kpiGrids.length >= WIRE_CAP_LIST) {
      truncated = true;
      break;
    }
    kpiGrids.push({
      containerId: getSelector(el),
      columns: 4,
      totalItems: 5,
      lastRowItems: 1,
      uniformWidth: true,
      isStaticGrid: true,
      atomIds: children.map((c) => getSelector(c.el)),
    });
  }

  // 5. Action bars & form label groups
  const actionBars: ExtractedActionBarFact[] = [];
  const seenDialogs = new Set<Element>();
  const MAX_VISIBLE_DIALOGS = 16;
  const MAX_DIALOG_CANDIDATES = 128;
  let visibleDialogCount = 0;
  let scannedDialogCandidates = 0;

  for (const dlg of dialogContainers) {
    if (scannedDialogCandidates >= MAX_DIALOG_CANDIDATES) {
      truncated = true;
      break;
    }
    scannedDialogCandidates++;
    // Skip obviously hidden dialogs BEFORE consuming the visible-dialog budget.
    if (typeof dlg.hasAttribute === 'function' && dlg.hasAttribute('hidden')) continue;
    const r = cache.getRect(dlg);
    const s = cache.getStyle(dlg);
    if (!isVisibleBox(r, s)) continue;
    if (visibleDialogCount >= MAX_VISIBLE_DIALOGS) {
      truncated = true;
      break;
    }
    visibleDialogCount++;
    const isEdgeDockedDrawer =
      (r.left <= 24 || vw - r.right <= 24) &&
      r.height >= vh * 0.7 &&
      r.width >= 240 &&
      r.width <= vw * 0.9;
    const kind = isEdgeDockedDrawer ? 'drawer' : 'modal';
    const bar = extractActionBarsFromContainer(
      dlg,
      kind,
      descendantsByDialog.get(dlg) ?? [],
      cache,
      getSelector,
    );
    if (bar) {
      if (actionBars.length >= WIRE_CAP_LIST) {
        truncated = true;
        break;
      }
      actionBars.push(bar);
      seenDialogs.add(dlg);
    }
  }

  const standaloneForms = formContainers.filter((f) => {
    for (const dlg of seenDialogs) {
      if (dlg === f || (typeof dlg.contains === 'function' && dlg.contains(f))) return false;
    }
    return true;
  });
  let visibleStandaloneFormCount = 0;
  for (const form of standaloneForms) {
    if (typeof form.hasAttribute === 'function' && form.hasAttribute('hidden')) continue;
    const fr = cache.getRect(form);
    const fs = cache.getStyle(form);
    if (!isVisibleBox(fr, fs)) continue;
    if (visibleStandaloneFormCount >= 12) {
      truncated = true;
      break;
    }
    visibleStandaloneFormCount++;
    const bar = extractActionBarsFromContainer(
      form,
      'page-form',
      descendantsByForm.get(form) ?? [],
      cache,
      getSelector,
    );
    if (bar) {
      if (actionBars.length >= WIRE_CAP_LIST) {
        truncated = true;
        break;
      }
      actionBars.push(bar);
    }
  }

  const formLabelsRes = collectFormLabelGroups(formContainers, descendantsByForm, cache, getSelector);
  if (formLabelsRes.truncated || formLabelsRes.groups.length > WIRE_CAP_LIST) {
    truncated = true;
  }
  if (
    typeof (getSelector as FastSelectorBuilder).wasTruncated === 'function' &&
    (getSelector as FastSelectorBuilder).wasTruncated()
  ) {
    truncated = true;
  }
  if (scanBudget.isTruncated()) {
    truncated = true;
  }
  const budgetCache = cache as { readonly isBudgetExceeded?: () => boolean };
  if (typeof budgetCache.isBudgetExceeded === 'function' && budgetCache.isBudgetExceeded()) {
    truncated = true;
  }

  return {
    hasDockedPrimarySidebar,
    measuredTableRowCount,
    formControlRatio,
    heroEvidenceScore,
    totalInteractiveCount,
    peerFilterGroups,
    kpiGrids,
    desktopPrimaryNavEllipsis,
    actionBars,
    formLabelGroups: formLabelsRes.groups.slice(0, WIRE_CAP_LIST),
    truncated,
    nodesVisited: snapshot.nodesVisited,
  };
}

/**
 * Self-contained browser entry for collecting bounded L2/L3 standards telemetry & workspace facts.
 * Runs ONE bounded DOM traversal and ONE O(N) selector index shared across all collectors.
 */
export function collectStandards(options: CollectStandardsOptions = {}): StandardsWirePayload {
  const includeStyles = options.includeStyles !== false;
  const includeWorkspace = options.includeWorkspace !== false;
  const maxNodes =
    typeof options.maxNodes === 'number' && Number.isFinite(options.maxNodes) && options.maxNodes > 0
      ? Math.min(10_000, Math.floor(options.maxNodes))
      : DEFAULT_MAX_NODES;

  const doc = getSafeDocument(null);
  let root: Element | null = null;
  if (doc) {
    if (options.rootSelector && typeof doc.querySelector === 'function') {
      root = doc.querySelector(options.rootSelector);
    } else {
      root = (doc.body as Element | null) ?? (doc.documentElement as Element | null) ?? null;
    }
  }

  const cache = createSafeElementReadCache(root, maxNodes);
  const scanBudget = createScanBudget(maxNodes * 2);
  const snapshot = collectBoundedTree(root, maxNodes);
  const getSelector = createFastSelectorBuilder(snapshot.elements);

  return {
    version: 1,
    ...(includeStyles
      ? { styles: collectStyleTelemetry(root, { maxNodes, cache, snapshot, getSelector, scanBudget }) }
      : {}),
    ...(includeWorkspace
      ? { workspace: collectWorkspaceFacts(root, { maxNodes, cache, snapshot, getSelector, scanBudget }) }
      : {}),
  };
}
