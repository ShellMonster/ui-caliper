import type {
  ExtractedActionBarFact,
  KpiGridFact,
  PeerFilterGroupFact,
  PrimaryNavEllipsisFact,
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../../../core/advisories/types.js';
import { createElementReadCache, type ElementReadCache } from '../../../page-shared/rect-style.js';
import { buildSelector } from '../../../page-shared/selectors.js';
import {
  collectFormLabelGroups,
  extractActionBarsFromContainer,
  isSrOnlyBox,
  isVisibleBox,
} from './action-bars.js';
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

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Pure browser collector for workspace craft facts, surface profile signals,
 * and action-bar/drawer/modal archetype + slot extraction (ZERO framework class names).
 */
export function collectWorkspaceFacts(
  root: Element | null,
  options: { readonly maxNodes?: number; readonly cache?: ElementReadCache } = {},
): StandardsWorkspaceFacts {
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;
  const cache = options.cache ?? createElementReadCache();
  const vw = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' && Number.isFinite(window.innerHeight) ? window.innerHeight : 800;

  if (!root || typeof (root as Element).querySelectorAll !== 'function') {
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
      truncated: false,
      nodesVisited: 0,
    };
  }

  const allElements = root.querySelectorAll('*');
  const truncated = allElements.length > maxNodes;
  const nodesVisited = Math.min(allElements.length, maxNodes);

  // 1. Docked primary sidebar detection & wide-desktop primary nav ellipsis
  let hasDockedPrimarySidebar = false;
  const desktopPrimaryNavEllipsis: PrimaryNavEllipsisFact[] = [];
  const navContainers = Array.from(
    root.querySelectorAll('nav, aside, [role="navigation"], [role="complementary"]'),
  );

  for (const nav of navContainers.slice(0, 16)) {
    const nr = cache.getRect(nav);
    const ns = cache.getStyle(nav);
    if (!isVisibleBox(nr, ns)) continue;
    const isBreadcrumb =
      (nav.getAttribute('aria-label') ?? '').toLowerCase().includes('breadcrumb');
    if (isBreadcrumb) continue;

    const isDockedSidebar =
      (nr.left <= 24 || vw - nr.right <= 24) &&
      nr.height >= vh * 0.65 &&
      nr.width >= 140 &&
      nr.width <= vw * 0.35;

    const navLinks = Array.from(nav.querySelectorAll('a, button, [role="menuitem"], [role="treeitem"]')).filter(
      (item) => isVisibleBox(cache.getRect(item), cache.getStyle(item)),
    );
    if (isDockedSidebar && navLinks.length >= 3) {
      hasDockedPrimarySidebar = true;
    }

    const isPrimaryTopNav = nr.top <= 120 && nr.width >= vw * 0.35 && navLinks.length >= 2;
    if (vw >= 1024 && (isPrimaryTopNav || (isDockedSidebar && navLinks.length >= 3))) {
      if (isDockedSidebar && nr.width < 84) continue;
      const navId = buildSelector(nav);
      for (const link of navLinks.slice(0, 48)) {
        const textHost =
          Array.from(link.querySelectorAll('span')).find((sp) => {
            const ss = cache.getStyle(sp);
            return ss.textOverflow === 'ellipsis' && ss.whiteSpace === 'nowrap';
          }) ?? link;
        const ts = cache.getStyle(textHost);
        if (ts.whiteSpace !== 'nowrap' || ts.textOverflow !== 'ellipsis') continue;
        const sw = textHost.scrollWidth;
        const cw = textHost.clientWidth;
        if (sw <= cw + 1) continue;

        let rangeOverflowPx = sw - cw;
        if (typeof document !== 'undefined' && typeof document.createRange === 'function') {
          try {
            const range = document.createRange();
            range.selectNodeContents(textHost);
            const rr = range.getBoundingClientRect();
            const hr = cache.getRect(textHost);
            rangeOverflowPx = Math.max(0, rr.width - hr.width);
            if (rangeOverflowPx <= 0.5 && sw > cw + 1) {
              rangeOverflowPx = sw - cw;
            }
          } catch {
            // Keep scrollWidth - clientWidth fallback
          }
        }
        if (rangeOverflowPx > 0.5) {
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

  // 2. Table rows & interactive control ratios for surface profiling
  const tableRows = Array.from(root.querySelectorAll('tbody tr, [role="row"]')).filter((r) =>
    isVisibleBox(cache.getRect(r), cache.getStyle(r)),
  );
  const measuredTableRowCount = tableRows.length;

  const formControls = Array.from(
    root.querySelectorAll('input:not([type="hidden"]), select, textarea, [role="combobox"]'),
  ).filter((el) => isVisibleBox(cache.getRect(el), cache.getStyle(el)));
  const allInteractive = Array.from(
    root.querySelectorAll(
      'a, button, input:not([type="hidden"]), select, textarea, [role="button"], [role="combobox"]',
    ),
  ).filter((el) => isVisibleBox(cache.getRect(el), cache.getStyle(el)));
  const totalInteractiveCount = allInteractive.length;
  const formControlRatio =
    totalInteractiveCount > 0 ? round2(formControls.length / totalInteractiveCount) : 0;

  let heroEvidenceScore = 0;
  const h1 = root.querySelector('h1');
  if (h1) {
    const hr = cache.getRect(h1);
    const hs = cache.getStyle(h1);
    if (isVisibleBox(hr, hs)) {
      const hfs = Number.parseFloat(hs.fontSize) || 0;
      if (hr.top < vh * 0.65 && hfs >= 32) heroEvidenceScore += 2;
      if (hs.textAlign === 'center') heroEvidenceScore += 1;
    }
  }

  // 3. Peer filter label inconsistency (>= 4 unlabeled peer filters + exactly 1 bare visible label)
  const peerFilterGroups: PeerFilterGroupFact[] = [];
  const candidateContainers = new Set<Element>();
  for (const ctrl of formControls) {
    if (ctrl.parentElement) candidateContainers.add(ctrl.parentElement);
    if (ctrl.parentElement?.parentElement) candidateContainers.add(ctrl.parentElement.parentElement);
  }
  for (const container of candidateContainers) {
    const cr = cache.getRect(container);
    if (cr.height > 260 || cr.width < 320) continue;
    const controlsInGroup = Array.from(
      container.querySelectorAll(
        'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select, [role="combobox"]',
      ),
    ).filter((el) => isVisibleBox(cache.getRect(el), cache.getStyle(el)));
    if (controlsInGroup.length < 5 || controlsInGroup.length > 24) continue;

    let unlabeledCount = 0;
    let bareLabelCount = 0;
    const atomIds: string[] = [];
    const bareLabelAtomIds: string[] = [];

    for (const ctrl of controlsInGroup) {
      const id = buildSelector(ctrl);
      atomIds.push(id);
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
          pr.right <= cache.getRect(ctrl).left + 8
        ) {
          hasBareLabel = true;
          bareLabelAtomIds.push(buildSelector(prev));
        }
      }
      if (!hasBareLabel && ctrl.parentElement && ctrl.parentElement !== container) {
        const wrapperPrev = ctrl.parentElement.querySelector(':scope > label');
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

  // 4. KPI orphan last row (static uniform multi-column grid e.g. 4+1)
  const kpiGrids: KpiGridFact[] = [];
  const gridCandidates = Array.from(root.querySelectorAll('div, section, ul')).slice(0, 400);
  for (const el of gridCandidates) {
    const s = cache.getStyle(el);
    if (s.display !== 'grid' && s.display !== 'flex') continue;
    if (s.overflowX === 'auto' || s.overflowX === 'scroll') continue;
    if (el.getAttribute('aria-busy') === 'true') continue;
    const children = Array.from(el.children).filter((ch) =>
      isVisibleBox(cache.getRect(ch), cache.getStyle(ch)),
    );
    if (children.length < 4 || children.length > 24) continue;

    const rowBuckets: { top: number; items: { el: Element; rect: DOMRect }[] }[] = [];
    for (const ch of children) {
      const r = cache.getRect(ch);
      if (r.width < 100 || r.height < 48 || r.height > 260) {
        rowBuckets.length = 0;
        break;
      }
      const match = rowBuckets.find((b) => Math.abs(b.top - r.top) <= 12);
      if (match) match.items.push({ el: ch, rect: r });
      else rowBuckets.push({ top: r.top, items: [{ el: ch, rect: r }] });
    }
    if (rowBuckets.length < 2) continue;
    rowBuckets.sort((a, b) => a.top - b.top);
    const firstCols = rowBuckets[0].items.length;
    const lastCols = rowBuckets[rowBuckets.length - 1].items.length;
    if (firstCols < 3 || lastCols !== 1) continue;
    const middleConsistent = rowBuckets.slice(0, -1).every((b) => b.items.length === firstCols);
    if (!middleConsistent) continue;

    const allWidths = children.map((c) => cache.getRect(c).width);
    const avgW = allWidths.reduce((sum, w) => sum + w, 0) / allWidths.length;
    const uniformWidth = allWidths.every((w) => Math.abs(w - avgW) <= Math.max(8, avgW * 0.08));
    if (!uniformWidth) continue;

    kpiGrids.push({
      containerId: buildSelector(el),
      columns: firstCols,
      totalItems: children.length,
      lastRowItems: lastCols,
      uniformWidth: true,
      isStaticGrid: true,
      atomIds: children.map((c) => buildSelector(c)).slice(0, 12),
    });
    if (kpiGrids.length >= 4) break;
  }

  // 5. Action bars inside drawers, modals, and page forms (zero framework class names)
  const actionBars: ExtractedActionBarFact[] = [];
  const seenContainers = new Set<Element>();
  const dialogCandidates = Array.from(
    root.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]'),
  );
  for (const dlg of dialogCandidates.slice(0, 12)) {
    const r = cache.getRect(dlg);
    const s = cache.getStyle(dlg);
    if (!isVisibleBox(r, s)) continue;
    const isEdgeDockedDrawer =
      (r.left <= 24 || vw - r.right <= 24) &&
      r.height >= vh * 0.7 &&
      r.width >= 240 &&
      r.width <= vw * 0.9;
    const kind = isEdgeDockedDrawer ? 'drawer' : 'modal';
    const bar = extractActionBarsFromContainer(dlg, kind, cache);
    if (bar) {
      actionBars.push(bar);
      seenContainers.add(dlg);
    }
  }

  const pageForms = Array.from(root.querySelectorAll('form')).filter((f) => {
    for (const dlg of seenContainers) {
      if (dlg.contains(f)) return false;
    }
    return true;
  });
  for (const form of pageForms.slice(0, 8)) {
    const bar = extractActionBarsFromContainer(form, 'page-form', cache);
    if (bar) actionBars.push(bar);
  }

  const formLabelGroups = collectFormLabelGroups(root, cache);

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
    formLabelGroups,
    truncated,
    nodesVisited,
  };
}

/**
 * Self-contained browser entry for collecting bounded L2/L3 standards telemetry & workspace facts.
 * Safe in null-prototype VM and unshimmed Chromium (`page.evaluate(collectStandards, options)`).
 */
export function collectStandards(options: CollectStandardsOptions = {}): StandardsWirePayload {
  const includeStyles = options.includeStyles !== false;
  const includeWorkspace = options.includeWorkspace !== false;
  const maxNodes =
    typeof options.maxNodes === 'number' && Number.isFinite(options.maxNodes) && options.maxNodes > 0
      ? Math.min(10_000, Math.floor(options.maxNodes))
      : DEFAULT_MAX_NODES;

  const doc = typeof document !== 'undefined' ? document : undefined;
  let root: Element | null = null;
  if (doc) {
    if (options.rootSelector && typeof doc.querySelector === 'function') {
      root = doc.querySelector(options.rootSelector);
    } else {
      root = (doc.body as Element | null) ?? (doc.documentElement as Element | null) ?? null;
    }
  }

  const cache = createElementReadCache();
  return {
    version: 1,
    ...(includeStyles ? { styles: collectStyleTelemetry(root, { maxNodes, cache }) } : {}),
    ...(includeWorkspace ? { workspace: collectWorkspaceFacts(root, { maxNodes, cache }) } : {}),
  };
}
