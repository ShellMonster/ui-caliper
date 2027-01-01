import type { BoxRect } from '../../../../core/types/bounds.js';
import {
  establishesFixedContainingBlock,
  parseOverflowClipMargin,
} from '../../page-shared/clip.js';
import { isTransparentBg, parseCssRgba, resolveEffectiveOpaqueBg, rgbColorDist } from '../../page-shared/paint.js';
import { toBoxRect } from '../../page-shared/realm.js';
import { isClipPathCollapsed, isTransformScaleCollapsed } from '../../page-shared/state.js';
import { MAX_SUPPLEMENTAL_NODES, MAX_TRANSIENT_BANNERS } from '../wire/limits.js';
import type { SamplingEvidence } from '../wire/types.js';
import { classifyAndRecordElement } from './classify/control.js';
import {
  MIN_VISIBLE_OPACITY,
  OVERLAY_PRUNE_SELECTOR,
  SKIP_TAGS,
  type CandidateElement,
  type ExtractorContext,
} from './context.js';
import {
  runDeferredVisibilityPass,
  VISIBILITY_DEFERRED_LIMIT,
  type DeferredBranch,
} from './deferred.js';
import type { SvgReader } from './read/svg.js';
import type { TextReader } from './read/text.js';
import { canDescendShadow, shouldPruneUnassignedLightDomChild } from './shadow.js';
import { createSvgIslandVisitor } from './svg-islands.js';
import type { ExtraDomCollector } from './extra-collect.js';
import { createRowBudgetTracker } from './virtual.js';
import {
  createNoticeContentTracker,
  createSeparatorRecorder,
  isTransientFixedToast,
  shouldExcludeOverlayElement,
  type NoticeScope,
} from './walk.js';

export type { CandidateElement };

export interface SampledTransientBanner {
  readonly el: HTMLElement;
  readonly rect: BoxRect;
  readonly style: CSSStyleDeclaration;
}

export interface SampleResult {
  readonly candidateElements: CandidateElement[];
  readonly navLists: Map<Element, HTMLElement[]>;
  readonly navItemSelector: string;
  readonly separatorRects: BoxRect[];
  readonly transientBanners: readonly SampledTransientBanner[];
  readonly noticeContent: WeakMap<HTMLElement, NoticeScope>;
  readonly parentNoticeScope: (el: HTMLElement) => NoticeScope | undefined;
  readonly select: <T extends HTMLElement = HTMLElement>(
    selector: string,
    limit: number,
    within?: Element,
  ) => T[];
  readonly traversable: WeakSet<Element>;
  readonly signalNodes: HTMLElement[];
  readonly canvasNodes: HTMLElement[];
  readonly targetNodes: HTMLElement[] | undefined;
  readonly stats: {
    readonly domNodesVisited: number;
    readonly prunedSubtrees: number;
    readonly tableRowsSampled: number;
    readonly virtualItemsSampled: number;
    readonly samplingTruncated: boolean;
    readonly stopReason: SamplingEvidence['stopReason'];
    readonly budgetReached: boolean;
    readonly candidatesSampled: number;
    readonly supplementalNodesVisited: number;
    readonly supplementalBudgetReached: boolean;
    readonly signalNodesIndexed: number;
  };
}

const TARGET_ROLES_RE =
  /^(button|link|checkbox|radio|switch|tab|option|menuitem(?:checkbox|radio)?|combobox|textbox|searchbox|slider|spinbutton|listbox|treeitem|scrollbar)$/i;

export function sampleDom(
  ctx: ExtractorContext,
  svg: SvgReader,
  textReader: TextReader,
  v2Collector?: ExtraDomCollector,
): SampleResult {
  const { rootScope, hasExplicitRoot, vw, vh, minX, maxX, minY, maxY, viewportOnly, getRect, getStyle } = ctx;
  if (v2Collector && rootScope) {
    v2Collector.recordElement(rootScope);
  }
  const signalNodes: HTMLElement[] = [];
  const canvasNodes: HTMLElement[] = [];
  const targetNodes: HTMLElement[] | undefined = ctx.options.includeWebTargets ? [] : undefined;
  let targetOnlyCount = 0;
  const traversable = new WeakSet<Element>();
  let supplementalNodesVisited = 0;
  let supplementalBudgetReached = false;
  const detectedSegmentedSet = new Set<HTMLElement>();
  const detectedOptionSet = new Set<HTMLElement>();

  let domNodesVisited = 0;
  let prunedSubtrees = 0;
  const rows = createRowBudgetTracker(ctx);
  const candidateElements: CandidateElement[] = [];
  const seenAtomElements = new Set<HTMLElement>();
  const separatorRects: BoxRect[] = [];
  const transientBanners: SampledTransientBanner[] = [];
  const seenTransientBannerSet = new Set<HTMLElement>();
  const maybeRecordTransientBanner = (
    el: HTMLElement,
    rect: DOMRect,
    style: CSSStyleDeclaration,
  ): void => {
    if (transientBanners.length >= MAX_TRANSIENT_BANNERS) return;
    if (seenTransientBannerSet.has(el)) return;
    seenTransientBannerSet.add(el);
    transientBanners.push({ el, rect: toBoxRect(rect), style });
  };
  const maybeRecordSeparator = createSeparatorRecorder(ctx, separatorRects);

  const rootIsOuterPopupShell =
    hasExplicitRoot &&
    rootScope !== document.body &&
    rootScope !== document.documentElement &&
    !rootScope.matches(OVERLAY_PRUNE_SELECTOR) &&
    rootScope.getAttribute('role') !== 'tabpanel';

  if (
    hasExplicitRoot &&
    rootScope !== document.body &&
    rootScope !== document.documentElement &&
    rootScope.tagName !== 'MAIN'
  ) {
    const rootRect = getRect(rootScope);
    const rootStyle = getStyle(rootScope);
    const rootHasBorder =
      ((Number.parseFloat(rootStyle.borderTopWidth) || 0) >= 1 && rootStyle.borderTopStyle !== 'none') ||
      ((Number.parseFloat(rootStyle.borderBottomWidth) || 0) >= 1 && rootStyle.borderBottomStyle !== 'none');
    const rootHasShadow = rootStyle.boxShadow !== 'none' && rootStyle.boxShadow.length > 4;
    let rootHasDistinctSurface = !isTransparentBg(rootStyle.backgroundColor) || rootHasBorder || rootHasShadow;
    if (
      rootHasDistinctSurface &&
      !rootHasBorder &&
      !rootHasShadow &&
      (rootStyle.position === 'static' || rootStyle.position === 'relative') &&
      Boolean(rootScope.closest('aside, nav, [role="navigation"], [role="complementary"]'))
    ) {
      const rootBg = parseCssRgba(rootStyle.backgroundColor);
      if (rootBg && rootBg[3] >= 0.85) {
        const ancBg = resolveEffectiveOpaqueBg(rootScope.parentElement, getStyle);
        if (rgbColorDist([rootBg[0], rootBg[1], rootBg[2]], ancBg) < 6) {
          rootHasDistinctSurface = false;
        }
      }
    }
    const isTransparentTabPanel =
      rootScope.getAttribute('role') === 'tabpanel' && !rootHasDistinctSurface;
    if (
      !isTransparentTabPanel &&
      rootStyle.display !== 'none' &&
      rootStyle.visibility !== 'hidden' &&
      Number.parseFloat(rootStyle.opacity) >= 0.05 &&
      rootRect.width >= 60 &&
      rootRect.height >= 24 &&
      !(rootRect.width >= vw * 0.96 && rootRect.height >= vh * 0.9)
    ) {
      ctx.detectedCardSet.add(rootScope);
      seenAtomElements.add(rootScope);
      candidateElements.push({
        el: rootScope,
        kind: 'card',
        subKind: 'card',
        hasDistinctSurface: rootHasDistinctSurface,
        rect: toBoxRect(rootRect),
      });
    }
  }

  const { noticeContent, parentNoticeScope, trackNoticeContent } = createNoticeContentTracker(
    ctx,
    seenAtomElements,
  );

  const deferred: DeferredBranch[] = [];
  const deferredFixed: DeferredBranch[] = [];
  let checkingVisibility = false;
  let visibilityNodes = 0;
  let visibilityBudgetReached = false;
  const stopReason = (): SamplingEvidence['stopReason'] =>
    candidateElements.length >= ctx.maxAtoms
      ? 'max-atoms'
      : domNodesVisited >= ctx.maxDomNodesVisited
        ? 'max-dom-nodes'
        : visibilityBudgetReached
          ? 'max-visibility-nodes'
          : 'complete';

  let supplementing = false;
  const claimVisit = (): boolean => {
    if (checkingVisibility && visibilityNodes >= VISIBILITY_DEFERRED_LIMIT) {
      visibilityBudgetReached = true;
      return false;
    }
    if (checkingVisibility) visibilityNodes++;
    supplementing = stopReason() !== 'complete';
    if (supplementing) {
      if (supplementalNodesVisited >= MAX_SUPPLEMENTAL_NODES) {
        supplementalBudgetReached = true;
        return false;
      }
      supplementalNodesVisited++;
    } else {
      domNodesVisited++;
    }
    return true;
  };

  const indexedTargetSet = new WeakSet<HTMLElement>();
  const indexTarget = (el: HTMLElement, targetOnly = false): boolean => {
    if (!targetNodes || supplementing) return false;
    if (indexedTargetSet.has(el)) return false;
    if (
      !el.matches('button, a[href], input:not([type="hidden"]), select, textarea, summary') &&
      !TARGET_ROLES_RE.test(el.getAttribute('role')?.trim() ?? '')
    ) {
      return false;
    }
    indexedTargetSet.add(el);
    targetNodes.push(el);
    if (targetOnly) targetOnlyCount++;
    return true;
  };

  const shouldExcludeOverlay = (el: Element): boolean =>
    shouldExcludeOverlayElement(ctx, el, rootIsOuterPopupShell);

  const navLists = new Map<Element, HTMLElement[]>();
  const navItemSelector = 'li, [role="listitem"]';
  const classifyState = {
    ctx,
    svg,
    textReader,
    detectedSegmentedSet,
    detectedOptionSet,
    seenAtomElements,
    candidateElements,
    navLists,
    navItemSelector,
    maybeRecordSeparator,
    getRemainingDomBudget: () => Math.max(0, ctx.maxDomNodesVisited - domNodesVisited),
  };

  const visitedRoots = new WeakSet<Node>();
  const visitSvgHtml = createSvgIslandVisitor({
    ctx,
    isStopped: () => supplementalBudgetReached || visibilityBudgetReached,
    claimVisit,
    isCheckingVisibility: () => checkingVisibility,
    shouldExcludeOverlay,
    deferred,
    walkRoot: (scopeRoot, shadowDepth) => walkRoot(scopeRoot, shadowDepth),
  });

  const createElementWalker = (scopeRoot: Node, shadowDepth: number) =>
    document.createTreeWalker(scopeRoot, NodeFilter.SHOW_ELEMENT, {
      acceptNode(node) {
        if (!claimVisit()) return NodeFilter.FILTER_ACCEPT;
        const el = node as HTMLElement;
        ctx.indexSibling(el);
        if (SKIP_TAGS.has(el.localName.toUpperCase()) && !(el instanceof SVGSVGElement)) {
          const upper = el.localName.toUpperCase();
          if (upper === 'CANVAS') {
            canvasNodes.push(el);
            if (v2Collector) v2Collector.recordSurface(el);
          } else if (upper === 'IFRAME' && v2Collector) {
            v2Collector.recordIframe(el as unknown as HTMLIFrameElement);
          }
          prunedSubtrees++;
          return NodeFilter.FILTER_REJECT;
        }
        if (el.hidden || el.getAttribute('aria-hidden') === 'true') {
          if (!supplementing && !el.hidden && el instanceof HTMLElement) maybeRecordSeparator(el);
          prunedSubtrees++;
          return NodeFilter.FILTER_REJECT;
        }
        if (el.hasAttribute('data-spatial-redline-layer') || el.hasAttribute('data-layout-ignore')) {
          prunedSubtrees++;
          return NodeFilter.FILTER_REJECT;
        }
        if (shouldPruneUnassignedLightDomChild(el, rootScope)) {
          prunedSubtrees++;
          return NodeFilter.FILTER_REJECT;
        }
        if (shouldExcludeOverlay(el)) {
          prunedSubtrees++;
          return NodeFilter.FILTER_REJECT;
        }
        if (el instanceof SVGSVGElement) {
          if (v2Collector) v2Collector.recordSurface(el);
          visitSvgHtml(el, shadowDepth);
          prunedSubtrees++;
          return NodeFilter.FILTER_REJECT;
        }
        const rect = getRect(el);
        const style = getStyle(el);

        if (
          style.display === 'none' ||
          Number.parseFloat(style.opacity) < MIN_VISIBLE_OPACITY ||
          isClipPathCollapsed(style) ||
          isTransformScaleCollapsed(style)
        ) {
          prunedSubtrees++;
          return NodeFilter.FILTER_REJECT;
        }
        const clipMarginPx =
          style.overflowX === 'clip' || style.overflowY === 'clip'
            ? parseOverflowClipMargin(
                (style as CSSStyleDeclaration & { overflowClipMargin?: string }).overflowClipMargin,
              ).lengthPx
            : 0;
        const canContainEscapingFixed = (node: HTMLElement, st: CSSStyleDeclaration): boolean =>
          !establishesFixedContainingBlock(st) &&
          Boolean(node.firstElementChild || node.shadowRoot?.firstElementChild);

        if (
          style.display !== 'contents' &&
          !el.shadowRoot &&
          ((rect.height < 1 &&
            (style.overflowY === 'hidden' ||
              (style.overflowY === 'clip' && clipMarginPx <= 0))) ||
            (rect.width < 1 &&
              (style.overflowX === 'hidden' ||
                (style.overflowX === 'clip' && clipMarginPx <= 0))))
        ) {
          if (!checkingVisibility && canContainEscapingFixed(el, style)) {
            deferredFixed.push({ el, shadowDepth });
          }
          prunedSubtrees++;
          return NodeFilter.FILTER_REJECT;
        }

        if (style.visibility === 'hidden') {
          traversable.add(el);
          if (!checkingVisibility) {
            if (el.firstElementChild || el.shadowRoot?.firstElementChild) {
              deferred.push({ el, shadowDepth });
            }
            return NodeFilter.FILTER_REJECT;
          }
          return el.shadowRoot ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        }
        if (rect.width < 2 && rect.height < 2) {
          const indexed = targetNodes && rect.width > 0 && rect.height > 0 && indexTarget(el, true);
          if (
            style.display === 'contents' ||
            el.shadowRoot ||
            style.overflowX === 'visible' ||
            style.overflowY === 'visible' ||
            ((style.overflowX === 'clip' || style.overflowY === 'clip') && clipMarginPx > 0)
          ) {
            traversable.add(el);
            if (style.display === 'contents' && !supplementing && ctx.pageNotices.size) {
              trackNoticeContent(el);
            }
            return el.shadowRoot ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
          }
          if (!checkingVisibility && canContainEscapingFixed(el, style)) {
            deferredFixed.push({ el, shadowDepth });
          }
          if (!indexed) prunedSubtrees++;
          return NodeFilter.FILTER_REJECT;
        }

        if (isTransientFixedToast(ctx, el, rect, style)) {
          maybeRecordTransientBanner(el, rect, style);
          prunedSubtrees++;
          return NodeFilter.FILTER_REJECT;
        }

        if (
          viewportOnly &&
          (rect.bottom + clipMarginPx < minY ||
            rect.top - clipMarginPx > maxY ||
            rect.right + clipMarginPx < minX ||
            rect.left - clipMarginPx > maxX) &&
          /(hidden|clip|auto|scroll)/.test(`${style.overflowX} ${style.overflowY}`)
        ) {
          if (!checkingVisibility && canContainEscapingFixed(el, style)) {
            deferredFixed.push({ el, shadowDepth });
          }
          prunedSubtrees++;
          return NodeFilter.FILTER_REJECT;
        }

        const rowCheck = rows.checkRowBudget(el, style, supplementing, (targetEl) =>
          Boolean(targetNodes && indexTarget(targetEl, true)),
        );
        if (rowCheck !== 'ok') {
          if (rowCheck === 'reject-pruned') prunedSubtrees++;
          return NodeFilter.FILTER_REJECT;
        }

        traversable.add(el);
        signalNodes.push(el);
        if (v2Collector) v2Collector.recordElement(el);
        if (targetNodes) indexTarget(el);
        return NodeFilter.FILTER_ACCEPT;
      },
    });

  const walkRoot = (scopeRoot: Node, shadowDepth: number): void => {
    if (visitedRoots.has(scopeRoot)) return;
    visitedRoots.add(scopeRoot);
    const w = createElementWalker(scopeRoot, shadowDepth);
    let current = w.nextNode();
    while (current && !supplementalBudgetReached && !visibilityBudgetReached) {
      const el = current as HTMLElement;
      if (!supplementing && signalNodes.at(-1) === el) {
        classifyAndRecordElement(classifyState, el);
        if (ctx.pageNotices.size) trackNoticeContent(el);
      }
      if (canDescendShadow(el, shadowDepth)) {
        walkRoot(el.shadowRoot, shadowDepth + 1);
      }
      if (supplementalBudgetReached || visibilityBudgetReached) break;
      current = w.nextNode();
    }
  };

  if (rootScope.shadowRoot) walkRoot(rootScope.shadowRoot, 1);
  if (!supplementalBudgetReached) walkRoot(rootScope, 0);

  // Rescue viewport-anchored `position: fixed` elements nested inside pruned offscreen or 0-size
  // overflow containers whose containing block is NOT that container. Uses a zero-stack lazy
  // pre-order cursor (`firstElementChild` / `nextElementSibling`) so budget checks happen BEFORE
  // advancing across siblings (never pre-scanning 20k-50k siblings) and `fixed` subtrees handed
  // to `walkRoot` are skipped cleanly with zero duplicate traversal or duplicate target IDs.
  if (deferredFixed.length > 0 && stopReason() === 'complete' && !supplementalBudgetReached) {
    const visitedFixedBranches = new WeakSet<Node>();
    const advanceFixedCursor = (
      node: Element,
      root: ParentNode,
      descend: boolean,
    ): Element | null => {
      if (descend && node.firstElementChild) return node.firstElementChild;
      let cur: Element | null = node;
      while (cur && cur !== root) {
        if (cur.nextElementSibling) return cur.nextElementSibling;
        const parent: HTMLElement | null = cur.parentElement;
        if (!parent || parent === root) return null;
        cur = parent;
      }
      return null;
    };
    const scanForFixed = (branchRoot: ParentNode, shadowDepth: number): void => {
      if (visitedFixedBranches.has(branchRoot)) return;
      visitedFixedBranches.add(branchRoot);
      let cur: Element | null = branchRoot.firstElementChild;
      while (cur && stopReason() === 'complete' && !supplementalBudgetReached) {
        const el = cur as HTMLElement;
        if (!claimVisit() || supplementing) break;
        if (SKIP_TAGS.has(el.localName.toUpperCase()) && !(el instanceof SVGSVGElement)) {
          cur = advanceFixedCursor(el, branchRoot, false);
          continue;
        }
        if (el.hidden || el.getAttribute('aria-hidden') === 'true') {
          cur = advanceFixedCursor(el, branchRoot, false);
          continue;
        }
        if (shouldExcludeOverlay(el)) {
          cur = advanceFixedCursor(el, branchRoot, false);
          continue;
        }
        const st = getStyle(el);
        if (
          st.display === 'none' ||
          Number.parseFloat(st.opacity) < MIN_VISIBLE_OPACITY ||
          isClipPathCollapsed(st) ||
          isTransformScaleCollapsed(st)
        ) {
          cur = advanceFixedCursor(el, branchRoot, false);
          continue;
        }
        if (st.position === 'fixed') {
          const r = getRect(el);
          if (st.visibility !== 'hidden' && (r.width >= 2 || r.height >= 2)) {
            if (isTransientFixedToast(ctx, el, r, st)) {
              maybeRecordTransientBanner(el, r, st);
            } else {
              traversable.add(el);
              signalNodes.push(el);
              if (v2Collector) v2Collector.recordElement(el);
              if (targetNodes) indexTarget(el);
              classifyAndRecordElement(classifyState, el);
              if (ctx.pageNotices.size) trackNoticeContent(el);
            }
          }
          // Hand `el`'s subtree to `walkRoot` and advance past `el` without descending into its children.
          if (el.firstElementChild && stopReason() === 'complete') walkRoot(el, shadowDepth);
          if (canDescendShadow(el, shadowDepth) && stopReason() === 'complete') {
            walkRoot(el.shadowRoot, shadowDepth + 1);
          }
          cur = advanceFixedCursor(el, branchRoot, false);
          continue;
        }
        if (establishesFixedContainingBlock(st)) {
          cur = advanceFixedCursor(el, branchRoot, false);
          continue;
        }
        if (canDescendShadow(el, shadowDepth)) {
          scanForFixed(el.shadowRoot, shadowDepth + 1);
        }
        if (stopReason() !== 'complete' || supplementalBudgetReached) break;
        cur = advanceFixedCursor(el, branchRoot, true);
      }
    };
    for (
      let fi = 0;
      fi < deferredFixed.length && stopReason() === 'complete' && !supplementalBudgetReached;
      fi++
    ) {
      const branch = deferredFixed[fi];
      const branchEl = branch.el as HTMLElement;
      scanForFixed(branchEl, branch.shadowDepth);
      if (canDescendShadow(branchEl, branch.shadowDepth) && stopReason() === 'complete') {
        scanForFixed(branchEl.shadowRoot, branch.shadowDepth + 1);
      }
    }
  }

  checkingVisibility = true;
  runDeferredVisibilityPass(
    deferred,
    () => supplementalBudgetReached || visibilityBudgetReached,
    walkRoot,
  );

  const select = <T extends HTMLElement = HTMLElement>(
    selector: string,
    limit: number,
    within?: Element,
  ): T[] => {
    const matches: T[] = [];
    for (const el of signalNodes) {
      if (within && !within.contains(el)) continue;
      if (el.matches(selector)) matches.push(el as T);
      if (matches.length >= limit) break;
    }
    return matches;
  };

  const finalStop = stopReason();
  if (v2Collector && finalStop !== 'complete') {
    v2Collector.markTruncated();
  }
  return {
    candidateElements,
    navLists,
    navItemSelector,
    separatorRects,
    transientBanners,
    noticeContent,
    parentNoticeScope,
    select,
    traversable,
    signalNodes,
    canvasNodes,
    targetNodes,
    stats: {
      domNodesVisited,
      prunedSubtrees,
      tableRowsSampled: rows.tableRowsSampled,
      virtualItemsSampled: rows.virtualItemsSampled,
      samplingTruncated: rows.samplingTruncated,
      stopReason: finalStop,
      budgetReached: finalStop !== 'complete',
      candidatesSampled: candidateElements.length,
      supplementalNodesVisited,
      supplementalBudgetReached,
      signalNodesIndexed: signalNodes.length + targetOnlyCount,
    },
  };
}
