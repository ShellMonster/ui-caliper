import type {
  ExtractedActionBarFact,
  KpiGridFact,
  PeerFilterGroupFact,
  PrimaryNavEllipsisFact,
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../../../core/advisories/types.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { buildSelector } from '../../../page-shared/selectors.js';
import {
  collectFormLabelGroups,
  extractActionBarsFromContainer,
  isSrOnlyBox,
  isVisibleBox,
} from './action-bars.js';
import {
  collectBoundedTree,
  createSafeElementReadCache,
  getSafeDocument,
  getViewportSize,
  safeElementMatches,
  WIRE_CAP_LIST,
  type BoundedTreeSnapshot,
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

/**
 * Measures actual rendered text-node glyph overflow inside `textHost` using `Range`,
 * so decorative `::after` / `::before` pseudo-elements that inflate `scrollWidth` NEVER
 * produce false nav text ellipsis reports.
 */
function measureActualTextRangeOverflow(
  textHost: Element,
  hostRect: DOMRect,
  hostStyle: CSSStyleDeclaration,
  doc: Document | undefined,
): number {
  if (!doc || typeof doc.createRange !== 'function') return 0;
  const padL = Number.parseFloat(hostStyle.paddingLeft) || 0;
  const padR = Number.parseFloat(hostStyle.paddingRight) || 0;
  const bdrL = Number.parseFloat(hostStyle.borderLeftWidth) || 0;
  const bdrR = Number.parseFloat(hostStyle.borderRightWidth) || 0;
  const contentWidth = Math.max(0, hostRect.width - padL - padR - bdrL - bdrR);
  if (contentWidth <= 0) return 0;

  let textSpanWidth = 0;
  const stack: Node[] = [textHost];
  let visited = 0;
  while (stack.length > 0 && visited < 64) {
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
      for (let i = node.childNodes.length - 1; i >= 0; i--) {
        stack.push(node.childNodes[i]);
      }
    }
  }
  return Math.max(0, textSpanWidth - contentWidth);
}

function hasKpiCardSemantics(el: Element): boolean {
  const txt = (el.textContent ?? '').trim();
  if (!txt) return false;
  // Require metric/numeric semantics or KPI label+value structure (not plain empty/label boxes)
  const hasDigit = /\d/.test(txt);
  const childBlocks = el.children ? el.children.length : 0;
  return hasDigit || childBlocks >= 2;
}

/**
 * Pure browser collector for workspace craft facts, surface profile signals,
 * and action-bar/drawer/modal archetype + slot extraction.
 * Strictly obeys `maxNodes` on BOTH DOM visits and `getBoundingClientRect()` reads,
 * enforces all wire caps (`<= 64`) with `truncated = true`, and runs safely in null-prototype VM.
 */
export function collectWorkspaceFacts(
  root: Element | null,
  options: {
    readonly maxNodes?: number;
    readonly cache?: ElementReadCache;
    readonly snapshot?: BoundedTreeSnapshot;
  } = {},
): StandardsWorkspaceFacts {
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;
  const cache = options.cache ?? createSafeElementReadCache(root, maxNodes);
  const { vw, vh } = getViewportSize(root);
  const doc = getSafeDocument(root);
  const snapshot = options.snapshot ?? collectBoundedTree(root, maxNodes);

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

  // Partition single bounded tree snapshot into role buckets in ONE O(N) pass!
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
    const tag = el.tagName;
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

  // Build descendant index per dialog / form / nav from the ALREADY-BOUNDED elements list!
  const navItemsByNav = new Map<Element, Element[]>();
  const descendantsByDialog = new Map<Element, Element[]>();
  const descendantsByForm = new Map<Element, Element[]>();
  const dialogSet = new Set(dialogContainers);
  const formSet = new Set(formContainers);
  const navSet = new Set(navContainers);

  for (const el of elements) {
    let cur: Element | null = el.parentElement;
    let hops = 0;
    let matchedNav = false;
    let matchedDlg = false;
    let matchedForm = false;
    while (cur && hops < 16) {
      if (!matchedNav && navSet.has(cur) && safeElementMatches(el, NAV_ITEM_SEL)) {
        const list = navItemsByNav.get(cur) ?? [];
        list.push(el);
        navItemsByNav.set(cur, list);
        matchedNav = true;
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
      if (matchedNav && matchedDlg && matchedForm) break;
      cur = cur.parentElement;
      hops++;
    }
  }

  // 1. Docked primary sidebar & wide-desktop primary nav ellipsis (capped strictly at 64!)
  let hasDockedPrimarySidebar = false;
  const desktopPrimaryNavEllipsis: PrimaryNavEllipsisFact[] = [];

  for (const nav of navContainers.slice(0, 16)) {
    const nr = cache.getRect(nav);
    const ns = cache.getStyle(nav);
    if (!isVisibleBox(nr, ns)) continue;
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
      const navId = buildSelector(nav);
      for (const link of navLinks) {
        const textHost =
          (typeof link.querySelectorAll === 'function'
            ? Array.from(link.querySelectorAll('span')).find((sp) => {
                const ss = cache.getStyle(sp);
                return ss.textOverflow === 'ellipsis' && ss.whiteSpace === 'nowrap';
              })
            : undefined) ?? link;
        const ts = cache.getStyle(textHost);
        if (ts.whiteSpace !== 'nowrap' || ts.textOverflow !== 'ellipsis') continue;
        const sw = textHost.scrollWidth;
        const cw = textHost.clientWidth;
        if (sw <= cw + 1) continue;

        // Measure actual text-node Range overflow (immune to ::after pseudo-element width!)
        const rangeOverflowPx = measureActualTextRangeOverflow(
          textHost,
          cache.getRect(textHost),
          ts,
          doc,
        );
        if (rangeOverflowPx > 0.5) {
          if (desktopPrimaryNavEllipsis.length >= WIRE_CAP_LIST) {
            truncated = true;
            break;
          }
          desktopPrimaryNavEllipsis.push({
            navId,
            isDockedPrimarySidebar: isDockedSidebar,
            viewportWidth: vw,
            itemAtomId: buildSelector(link),
            label: (link.textContent ?? '').trim().slice(0, 64),
            scrollWidth: sw,
            clientWidth: cw,
            rangeOverflowPx: round2(rangeOverflowPx),
          });
        }
      }
    }
  }

  // 2. Surface profile counts (strictly from bounded snapshot)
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

  // 3. Peer filter label inconsistency (strict horizontal filter-bar row check: >= 4 controls on
  //    one horizontal band, excluding regular multi-row 2+2+1 forms!)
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
    if (cr.height > 180 || cr.width < 320) continue;

    // O(n log n) row sweep: require a dense horizontal filter row (>= 4 controls on the same row)
    // so normal vertical/multi-row forms (e.g. 2+2+1) NEVER falsely trigger filter-bar craft!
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
    const maxRowLen = Math.max(...filterRows.map((r) => r.length));
    if (maxRowLen < 4 || filterRows.length > 2) continue;

    let unlabeledCount = 0;
    let bareLabelCount = 0;
    const atomIds: string[] = [];
    const bareLabelAtomIds: string[] = [];

    for (const { el: ctrl, rect: ctrlRect } of withRects) {
      atomIds.push(buildSelector(ctrl));
      const prev = ctrl.previousElementSibling;
      let hasBareLabel = false;
      if (prev && (prev.tagName === 'LABEL' || prev.tagName === 'SPAN')) {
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
          bareLabelAtomIds.push(buildSelector(prev));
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
            bareLabelAtomIds.push(buildSelector(wrapperPrev));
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
        containerId: buildSelector(container),
        unlabeledCount,
        bareLabelCount,
        atomIds: atomIds.slice(0, 12),
        bareLabelAtomIds,
      });
      break;
    }
  }

  // 4. KPI orphan last row (strictly static uniform >= 4-column KPI metric grids e.g. 4+1,
  //    using O(n log n) sorted row bucketing and requiring KPI card semantics!)
  const kpiGrids: KpiGridFact[] = [];
  for (const el of gridCandidates.slice(0, 400)) {
    const s = cache.getStyle(el);
    if (s.display !== 'grid' && s.display !== 'flex') continue;
    if (s.overflowX === 'auto' || s.overflowX === 'scroll') continue;
    if (el.getAttribute('aria-busy') === 'true') continue;
    const rawChildren = el.children ? Array.from(el.children) : [];
    if (rawChildren.length < 5 || rawChildren.length > 24) continue;

    const children = rawChildren
      .map((ch) => ({ el: ch, rect: cache.getRect(ch), style: cache.getStyle(ch) }))
      .filter((c) => isVisibleBox(c.rect, c.style));
    if (children.length < 5 || children.length > 24) continue;

    // Require valid card dimensions + KPI metric content semantics (never plain empty/text boxes)
    let validCards = true;
    for (const c of children) {
      if (c.rect.width < 100 || c.rect.height < 48 || c.rect.height > 260 || !hasKpiCardSemantics(c.el)) {
        validCards = false;
        break;
      }
    }
    if (!validCards) continue;

    // O(n log n) sorted row sweep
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
    if (rowBuckets.length < 2) continue;
    const firstCols = rowBuckets[0].length;
    const lastCols = rowBuckets[rowBuckets.length - 1].length;
    // Strictly require >= 4 columns (e.g. 4+1), rejecting 3+1 plain boxes!
    if (firstCols < 4 || lastCols !== 1) continue;
    const middleConsistent = rowBuckets.slice(0, -1).every((b) => b.length === firstCols);
    if (!middleConsistent) continue;

    const avgW = children.reduce((sum, c) => sum + c.rect.width, 0) / children.length;
    const uniformWidth = children.every((c) => Math.abs(c.rect.width - avgW) <= Math.max(8, avgW * 0.08));
    if (!uniformWidth) continue;

    if (kpiGrids.length >= WIRE_CAP_LIST) {
      truncated = true;
      break;
    }
    kpiGrids.push({
      containerId: buildSelector(el),
      columns: firstCols,
      totalItems: children.length,
      lastRowItems: lastCols,
      uniformWidth: true,
      isStaticGrid: true,
      atomIds: children.map((c) => buildSelector(c.el)).slice(0, 12),
    });
  }

  // 5. Action bars inside drawers, modals, and page forms (including rootSelector self-match!)
  const actionBars: ExtractedActionBarFact[] = [];
  const seenDialogs = new Set<Element>();

  for (const dlg of dialogContainers.slice(0, 16)) {
    const r = cache.getRect(dlg);
    const s = cache.getStyle(dlg);
    if (!isVisibleBox(r, s)) continue;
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
  for (const form of standaloneForms.slice(0, 12)) {
    const bar = extractActionBarsFromContainer(
      form,
      'page-form',
      descendantsByForm.get(form) ?? [],
      cache,
    );
    if (bar) {
      if (actionBars.length >= WIRE_CAP_LIST) {
        truncated = true;
        break;
      }
      actionBars.push(bar);
    }
  }

  const formLabelGroups = collectFormLabelGroups(formContainers, descendantsByForm, cache);
  if (formLabelGroups.length > WIRE_CAP_LIST) {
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
    formLabelGroups: formLabelGroups.slice(0, WIRE_CAP_LIST),
    truncated,
    nodesVisited: snapshot.nodesVisited,
  };
}

/**
 * Self-contained browser entry for collecting bounded L2/L3 standards telemetry & workspace facts.
 * Runs a SINGLE bounded DOM traversal shared by both style telemetry and workspace facts.
 * Safe in null-prototype VM (without global `window`) and unshimmed Chromium.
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
  const snapshot = collectBoundedTree(root, maxNodes);

  return {
    version: 1,
    ...(includeStyles ? { styles: collectStyleTelemetry(root, { maxNodes, cache, snapshot }) } : {}),
    ...(includeWorkspace ? { workspace: collectWorkspaceFacts(root, { maxNodes, cache, snapshot }) } : {}),
  };
}
