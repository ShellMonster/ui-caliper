import type { VisualAtom } from '../../../../../core/types/atom.js';
import type { BoxRect } from '../../../../../core/types/bounds.js';
import {
  getComposedClosest,
  getComposedParent,
  isComposedDescendantOrSame,
  isShadowRootInRealm,
} from '../../../page-shared/composed.js';
import { formatTruncatedLabelText } from '../../../page-shared/hash.js';
import { parseCssRgba } from '../../../page-shared/paint.js';
import { round2 } from '../../../page-shared/realm.js';
import { MAX_TYPOGRAPHY_LINE_HEIGHT } from '../../wire/limits.js';
import type { ExtractorContext } from '../context.js';
import { parseStrictAriaHeadingLevel } from '../classify/heading.js';
import type { TextReader } from '../read/text.js';
import type { CandidateElement, SampleResult } from '../sample.js';
import type { VisibilityResult } from '../visibility/cull.js';
import { hasRenderedIconGraphic, resolveAccessibleNameState } from './accname.js';
import {
  measureCardContentBounds,
  resolveCornerDismissButton,
  resolveFlexStretched,
  resolveMainWorkspaceCanvas,
  resolveMediaOrCodeCard,
} from './card.js';
import {
  resolveBrandLogo,
  resolveControlAlignment,
  resolveControlIcons,
  resolveFloatingAndEdgeHandle,
  resolveRatingBadge,
  resolveTranslucentOverMedia,
} from './control.js';
import { buildFlushTabSet, resolveBottomIndicatorPx } from './flush-tabs.js';
import { createFormProjector } from './forms.js';
import { createRelationResolvers } from './relations.js';
import {
  extractTextLineRects,
  measureHeadingVisualBelowGap,
  measurePrecedingFlowTextSpan,
  resolveRightAlignedText,
} from './text-lines.js';

function extractOrientedQuad(
  item: CandidateElement,
  st: CSSStyleDeclaration,
): readonly [number, number, number, number, number, number, number, number] | undefined {
  const tf = st.transform;
  if (!tf || tf === 'none' || !tf.startsWith('matrix(')) return undefined;
  const nums = tf
    .slice(7, -1)
    .split(',')
    .map((v) => Number.parseFloat(v.trim()));
  if (nums.length !== 6 || !nums.every((n) => Number.isFinite(n))) return undefined;
  const [a, b, c, d] = nums;
  if (Math.abs(b) <= 1e-4 && Math.abs(c) <= 1e-4) return undefined;
  const hw = (item.el.offsetWidth || item.rect.width) / 2;
  const hh = (item.el.offsetHeight || item.rect.height) / 2;
  if (hw < 1 || hh < 1) return undefined;
  const cx = item.rect.midX;
  const cy = item.rect.midY;
  return [
    round2(cx + a * -hw + c * -hh),
    round2(cy + b * -hw + d * -hh),
    round2(cx + a * hw + c * -hh),
    round2(cy + b * hw + d * -hh),
    round2(cx + a * hw + c * hh),
    round2(cy + b * hw + d * hh),
    round2(cx + a * -hw + c * hh),
    round2(cy + b * -hw + d * hh),
  ];
}

function readHoistedFieldName(
  el: HTMLElement,
  primaryControlEl: HTMLElement,
): { readonly labelText?: string; readonly rawText?: string; readonly isPlaceholderLabel?: boolean } {
  const aria =
    (primaryControlEl.getAttribute('aria-label') ?? el.getAttribute('aria-label') ?? '').trim();
  if (aria) return { labelText: aria, rawText: aria };

  const labelledBy = primaryControlEl.getAttribute('aria-labelledby');
  if (labelledBy) {
    const root = primaryControlEl.getRootNode();
    if (root instanceof Document || root instanceof ShadowRoot) {
      const refEl = root.getElementById(labelledBy.split(/\s+/)[0] ?? '');
      const refText = (refEl?.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (refText) return { labelText: refText, rawText: refText };
    }
  }

  const ctrlLabels = (primaryControlEl as HTMLInputElement).labels;
  if (ctrlLabels && ctrlLabels.length > 0) {
    const lblText = (ctrlLabels[0]?.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (lblText) return { labelText: lblText };
  }

  const placeholder = (primaryControlEl.getAttribute('placeholder') ?? '').trim();
  if (placeholder) return { labelText: placeholder, rawText: placeholder, isPlaceholderLabel: true };

  const title = (primaryControlEl.getAttribute('title') ?? '').replace(/\s+/g, ' ').trim();
  if (title) return { labelText: title };

  const name = (primaryControlEl.getAttribute('name') ?? '').replace(/\s+/g, ' ').trim();
  if (name) return { labelText: name };
  return {};
}

interface SweepIdentityStore {
  sessionId: string;
  map: WeakMap<Element, string>;
  byDomNodeId: Map<string, WeakRef<Element>>;
  nextId: number;
}

interface SweepRootIdIndex {
  readonly idCounts: Map<string, number>;
  readonly testIdCounts: Map<string, number>;
  readonly complete: boolean;
}

const SWEEP_IDENTITY_SYMBOL = Symbol.for('ui-caliper.sweepIdentity');
const MAX_SWEEP_ROOT_INDEX_NODES = 4096;

function getWeakElementId(el: Element, store: SweepIdentityStore): string {
  let id = store.map.get(el);
  if (!id) {
    store.nextId++;
    id = `EL-${store.nextId}`;
    store.map.set(el, id);
  }
  return id;
}

function createSweepIdentityResolver(
  sessionId: string | undefined,
  maxDomNodesVisited: number,
): (el: Element) => string | undefined {
  if (!sessionId) return () => undefined;
  const host = globalThis as Record<symbol, SweepIdentityStore | undefined>;
  let store = host[SWEEP_IDENTITY_SYMBOL];
  if (!store || store.sessionId !== sessionId) {
    store = {
      sessionId,
      map: new WeakMap<Element, string>(),
      byDomNodeId: new Map<string, WeakRef<Element>>(),
      nextId: 0,
    };
    host[SWEEP_IDENTITY_SYMBOL] = store;
  } else {
    store.byDomNodeId = new Map<string, WeakRef<Element>>();
  }
  const activeStore = store;
  const maxWalkNodes = Math.max(
    1,
    Math.min(MAX_SWEEP_ROOT_INDEX_NODES, Math.floor(maxDomNodesVisited)),
  );
  const rootIndexCache = new WeakMap<Node, SweepRootIdIndex>();

  const getRootIndex = (root: Node, ownerDoc: Document | null): SweepRootIdIndex => {
    const cached = rootIndexCache.get(root);
    if (cached) return cached;
    const idCounts = new Map<string, number>();
    const testIdCounts = new Map<string, number>();
    if (!ownerDoc || typeof ownerDoc.createTreeWalker !== 'function') {
      const empty: SweepRootIdIndex = { idCounts, testIdCounts, complete: false };
      rootIndexCache.set(root, empty);
      return empty;
    }
    let visited = 0;
    let complete = true;
    const walker = ownerDoc.createTreeWalker(root, 1 /* SHOW_ELEMENT */);
    let node = walker.nextNode() as Element | null;
    while (node) {
      if (visited >= maxWalkNodes) {
        complete = false;
        break;
      }
      visited++;
      const nid = node.getAttribute('id');
      if (nid && nid.length > 0) {
        const c = idCounts.get(nid) ?? 0;
        if (c < 2) idCounts.set(nid, c + 1);
      }
      const ntid = node.getAttribute('data-testid');
      if (ntid && ntid.length > 0) {
        const c = testIdCounts.get(ntid) ?? 0;
        if (c < 2) testIdCounts.set(ntid, c + 1);
      }
      node = walker.nextNode() as Element | null;
    }
    const built: SweepRootIdIndex = { idCounts, testIdCounts, complete };
    rootIndexCache.set(root, built);
    return built;
  };

  return (el: Element): string => {
    const rawId = el.getAttribute('id');
    const rawTestId = el.getAttribute('data-testid');
    let domNodeId: string | undefined;
    if ((rawId && rawId.length > 0) || (rawTestId && rawTestId.length > 0)) {
      const root = el.getRootNode();
      const idx = getRootIndex(root, el.ownerDocument);
      if (idx.complete) {
        const scopePrefix =
          isShadowRootInRealm(root) && root.host
            ? `sr:${getWeakElementId(root.host, activeStore)}:`
            : '';
        // 1. Root-wide unique `id` (including hidden `display:none` siblings)
        if (rawId && rawId.length > 0 && idx.idCounts.get(rawId) === 1) {
          domNodeId = `${scopePrefix}id:${rawId}`;
        } else if (rawTestId && rawTestId.length > 0 && idx.testIdCounts.get(rawTestId) === 1) {
          // 2. Root-wide unique `data-testid` (including hidden `display:none` siblings)
          domNodeId = `${scopePrefix}test:${rawTestId}`;
        }
      }
    }
    // 3. Persistent live `WeakMap<Element, string>` fallback (O(1), also used when root exceeds walk cap)
    if (!domNodeId) {
      domNodeId = `el:${getWeakElementId(el, activeStore)}`;
    }
    activeStore.byDomNodeId.set(domNodeId, new WeakRef(el));
    return domNodeId;
  };
}

function resolveUniformOpaqueTextStyle(
  item: CandidateElement,
  st: CSSStyleDeclaration,
  rawText: string,
  getStyle: (el: Element, pseudo?: '::before' | '::after') => CSSStyleDeclaration,
): {
  readonly textColorRgb?: readonly [number, number, number];
  readonly textFontSizePx?: number;
  readonly textFontWeight?: number;
} {
  if (item.kind !== 'control' || rawText.length === 0) return {};
  if (item.buttonContent && item.buttonContent.complete === false) return {};
  const hosts: Element[] = [];
  const textNodes = item.buttonContent?.textNodes;
  if (textNodes && textNodes.length > 0) {
    if (textNodes.length > 32) return {};
    for (let i = 0; i < textNodes.length; i++) {
      const parent = textNodes[i].parentElement;
      if (parent && !hosts.includes(parent)) hosts.push(parent);
    }
  } else if (item.el.tagName !== 'INPUT' && item.el.tagName !== 'SELECT') {
    const doc = item.el.ownerDocument;
    if (doc && typeof doc.createTreeWalker === 'function') {
      const MAX_TEXT_STYLE_WALK_STEPS = 64;
      const tw = doc.createTreeWalker(item.el, NodeFilter.SHOW_TEXT);
      let seen = 0;
      let steps = 0;
      let walkExceeded = false;
      while (steps < MAX_TEXT_STYLE_WALK_STEPS) {
        steps++;
        const node = tw.nextNode();
        if (!node) break;
        if (steps === MAX_TEXT_STYLE_WALK_STEPS) {
          walkExceeded = true;
          break;
        }
        if ((node.nodeValue ?? '').trim().length > 0) {
          seen++;
          if (seen > 32) return {};
          const p = node.parentElement;
          if (p) {
            const ps = p === item.el ? st : getStyle(p);
            if (ps.display !== 'none' && ps.visibility !== 'hidden' && !hosts.includes(p)) {
              hosts.push(p);
            }
          }
        }
      }
      if (walkExceeded) return {};
    }
    if (hosts.length === 0) hosts.push(item.el);
  }
  if (hosts.length === 0) return {};
  if (st.backgroundImage && st.backgroundImage !== 'none') return {};

  let agreedRgb: readonly [number, number, number] | undefined;
  let dominantChars = -1;
  let dominantFontSize: number | undefined;
  let dominantFontWeight: number | undefined;
  let minSeenFontSize = Number.POSITIVE_INFINITY;
  let maxSeenFontSize = 0;
  const hostCharCounts = new Map<Element, number>();
  if (textNodes && textNodes.length > 0) {
    for (let i = 0; i < textNodes.length; i++) {
      const parent = textNodes[i].parentElement;
      if (!parent) continue;
      const len = (textNodes[i].nodeValue ?? '').trim().length;
      hostCharCounts.set(parent, (hostCharCounts.get(parent) ?? 0) + len);
    }
  }
  const checkedVisualAncestors = new Set<Element>();

  for (let i = 0; i < hosts.length; i++) {
    const host = hosts[i];
    const hs = host === item.el ? st : getStyle(host);
    if (hs.backgroundClip.includes('text')) return {};
    if (hs.backgroundImage && hs.backgroundImage !== 'none') return {};
    const fillStr = (hs as CSSStyleDeclaration & { webkitTextFillColor?: string }).webkitTextFillColor;
    const rgba = parseCssRgba(fillStr && fillStr !== hs.color ? fillStr : hs.color);
    if (!rgba || rgba[3] < 0.99) return {};
    const rgb: readonly [number, number, number] = [rgba[0], rgba[1], rgba[2]];
    if (!agreedRgb) {
      agreedRgb = rgb;
    } else if (
      agreedRgb[0] !== rgb[0] ||
      agreedRgb[1] !== rgb[1] ||
      agreedRgb[2] !== rgb[2]
    ) {
      return {};
    }
    const fs = Number.parseFloat(hs.fontSize);
    const fw = Number.parseInt(hs.fontWeight, 10);
    if (Number.isFinite(fs) && fs > 0) {
      if (fs < minSeenFontSize) minSeenFontSize = fs;
      if (fs > maxSeenFontSize) maxSeenFontSize = fs;
      const weightChars = hostCharCounts.get(host) ?? 0;
      if (weightChars > dominantChars || dominantFontSize === undefined) {
        dominantChars = weightChars;
        dominantFontSize = fs;
        dominantFontWeight = Number.isFinite(fw) ? fw : undefined;
      }
    } else if (dominantFontWeight === undefined && Number.isFinite(fw)) {
      dominantFontWeight = fw;
    }

    // Check EVERY text host and EVERY ancestor all the way up through documentElement (<html>)
    // for opacity===1, mixBlendMode==='normal', filter==='none', and no painted backgroundImage
    // before/on the first opaque solid background layer.
    let cur: Element | null = host;
    let hops = 0;
    let hitOpaqueBg = false;
    while (cur) {
      if (hops >= 64) return {};
      const cs = cur === item.el ? st : getStyle(cur);
      if (!hitOpaqueBg) {
        if (cs.backgroundImage && cs.backgroundImage !== 'none') return {};
        const bgRgba = parseCssRgba(cs.backgroundColor);
        if (bgRgba && bgRgba[3] >= 0.99) hitOpaqueBg = true;
      }
      if (!checkedVisualAncestors.has(cur)) {
        const op = Number.parseFloat(cs.opacity);
        if (Number.isFinite(op) && op < 0.99) return {};
        if (cs.mixBlendMode && cs.mixBlendMode !== 'normal') return {};
        if (cs.filter && cs.filter !== 'none') return {};
        checkedVisualAncestors.add(cur);
      } else if (hitOpaqueBg) {
        break;
      }
      cur = getComposedParent(cur);
      hops++;
    }
  }
  if (!agreedRgb) return {};

  return {
    textColorRgb: agreedRgb,
    ...(dominantFontSize !== undefined && (maxSeenFontSize - minSeenFontSize <= 0.5 || dominantChars > 0)
      ? { textFontSizePx: dominantFontSize }
      : Number.isFinite(minSeenFontSize)
        ? { textFontSizePx: minSeenFontSize }
        : {}),
    ...(dominantFontWeight !== undefined ? { textFontWeight: dominantFontWeight } : {}),
  };
}

export function projectAtoms(
  ctx: ExtractorContext,
  sample: SampleResult,
  visibility: VisibilityResult,
  textReader: TextReader,
): VisualAtom[] {
  const { getRect, getStyle, clipVisibleBox, buildSelector, buildLabel, defaultHeaderSelector } = ctx;
  const { navItemSelector } = sample;
  const {
    candidateElements,
    elToAtomId,
    getHitElementsAt,
    opticalOccludedRatioByEl,
    deepActiveEl,
    getFixedOverlayGroupId,
  } = visibility;

  const relations = createRelationResolvers(ctx, sample, visibility);
  const forms = createFormProjector(ctx, visibility, relations);
  const flushTabSet = buildFlushTabSet(ctx, candidateElements);
  const resolveSweepDomNodeId = createSweepIdentityResolver(
    ctx.options.sweepSessionId,
    ctx.maxDomNodesVisited,
  );

  return candidateElements.map((item, idx) => {
    let cachedHasVisibleKbd: boolean | undefined;
    const getHasVisibleKbd = (): boolean => {
      if (cachedHasVisibleKbd !== undefined) return cachedHasVisibleKbd;
      const kbd = item.el.querySelector<HTMLElement>('kbd');
      if (!kbd || kbd.hidden) {
        cachedHasVisibleKbd = false;
        return false;
      }
      const ks = getStyle(kbd);
      if (
        ks.display === 'none' ||
        ks.visibility === 'hidden' ||
        Number.parseFloat(ks.opacity) < 0.05
      ) {
        cachedHasVisibleKbd = false;
        return false;
      }
      const kr = getRect(kbd);
      cachedHasVisibleKbd = kr.width >= 6 && kr.height >= 8;
      return cachedHasVisibleKbd;
    };

    const { ancestorAtomIds, insideScrollWrapper } = relations.resolveAncestors(item);
    const hoistedFieldName = item.primaryControlEl
      ? readHoistedFieldName(item.el, item.primaryControlEl)
      : undefined;
    const rawText = (
      item.inputBtnText ??
      item.buttonContent?.text ??
      hoistedFieldName?.rawText ??
      (item.primaryControlEl ? '' : (item.el.textContent ?? '').replace(/\s+/g, ' ').trim())
    ).slice(0, 48);
    const st = getStyle(item.el);
    const primaryStyle = item.primaryControlEl ? getStyle(item.primaryControlEl) : st;
    const uniformTextStyle = resolveUniformOpaqueTextStyle(item, st, rawText, getStyle);
    const elFontSizeNum = Number.parseFloat(primaryStyle.fontSize);
    const fontSizeNum = item.primaryControlEl
      ? elFontSizeNum
      : uniformTextStyle.textFontSizePx !== undefined
        ? uniformTextStyle.textFontSizePx
        : elFontSizeNum;
    const elFontWeightNum = Number.parseInt(primaryStyle.fontWeight, 10);
    const fontWeightNum = item.primaryControlEl
      ? elFontWeightNum
      : uniformTextStyle.textFontWeight ?? elFontWeightNum;
    const rawLineHeight = primaryStyle.lineHeight;
    const lineHeightNum =
      rawLineHeight && rawLineHeight !== 'normal' ? Number.parseFloat(rawLineHeight) : Number.NaN;
    const checkWrap =
      item.kind === 'control' &&
      !item.isWrappedActionLink &&
      (item.subKind === 'button' || item.subKind === 'pill') &&
      item.el.tagName !== 'INPUT' &&
      item.el.tagName !== 'SELECT';
    const focusClip =
      item.kind === 'control' && (item.subKind === 'button' || item.subKind === 'field')
        ? forms.detectClippedFocus(item.el, item.rect)
        : undefined;

    const nav = getComposedClosest(item.el, 'nav, [role="navigation"], [role="toolbar"]');
    const inNavContainer = Boolean(nav);
    const navItem = nav && item.kind === 'control' ? item.el.closest(navItemSelector) : null;
    const navGroup =
      navItem && nav?.contains(navItem)
        ? (relations.navGroups.get(navItem) ?? navItem.parentElement)
        : nav;
    const asideEl = getComposedClosest(item.el, 'aside, [role="complementary"]');
    const inAsideContainer = Boolean(asideEl);
    const { closestPageHeader, inPageHeader } = relations.resolvePageHeader(item.el);
    const isMainWorkspaceCanvas = resolveMainWorkspaceCanvas(
      ctx,
      item,
      inPageHeader,
      inAsideContainer,
    );

    const alignment = resolveControlAlignment(
      ctx,
      item,
      st,
      rawText,
      inNavContainer,
      inAsideContainer,
      getHasVisibleKbd,
    );
    let isLeftAlignedContent = alignment.isLeftAlignedContent;
    const isVerticalStackControl = alignment.isVerticalStackControl;

    const tableCell = relations.resolveTableCellMembership(item, ancestorAtomIds);
    const isFlexStretched = resolveFlexStretched(ctx, item, st);
    const isPlaceholder = forms.resolvePlaceholderState(
      item,
      st,
      rawText,
      isLeftAlignedContent,
      getHasVisibleKbd,
    );
    const { isRightAlignedText, textRightPx } = resolveRightAlignedText(ctx, item, st);
    const visualBelowGapPx = measureHeadingVisualBelowGap(ctx, item);
    const { contentBounds, hasFlushTopMedia } = measureCardContentBounds(ctx, item, st);
    const isMediaOrCodeCard = resolveMediaOrCodeCard(ctx, item);

    const icons = resolveControlIcons(ctx, item, st, isVerticalStackControl);
    const hasLeadingIcon = icons.hasLeadingIcon;
    let hasTrailingIcon = icons.hasTrailingIcon;
    if (icons.forceLeftAligned) isLeftAlignedContent = true;

    const orientedQuad = extractOrientedQuad(item, st);

    const isUnpaintedOverlay =
      (st.position === 'absolute' || st.position === 'fixed') &&
      item.el.matches('button:empty') &&
      st.resize === 'none' &&
      parseCssRgba(st.backgroundColor)?.[3] === 0 &&
      st.backgroundImage === 'none' &&
      st.boxShadow === 'none' &&
      st.borderWidth === '0px' &&
      st.borderImageSource === 'none' &&
      st.outlineStyle === 'none' &&
      st.filter === 'none' &&
      st.backdropFilter === 'none' &&
      st.content === 'normal' &&
      !st.display.includes('list-item') &&
      getStyle(item.el, '::before').content === 'none' &&
      getStyle(item.el, '::after').content === 'none';

    const isDisabled = forms.resolveDisabledState(item, st);
    const isCornerDismissButton = resolveCornerDismissButton(ctx, item, st, rawText);
    const floatingAndEdge = resolveFloatingAndEdgeHandle(
      ctx,
      item,
      st,
      closestPageHeader,
      inPageHeader,
      inNavContainer,
      asideEl,
      isUnpaintedOverlay,
      isCornerDismissButton,
    );
    const isFloatingTool = isCornerDismissButton ? undefined : floatingAndEdge.isFloatingTool;
    const isEdgeHandle = floatingAndEdge.isEdgeHandle;
    const rawRole = item.el.getAttribute('role')?.trim().toLowerCase() || undefined;
    let headingLevel: number | undefined;
    const tagHeadingMatch = /^H([1-6])$/.exec(item.el.tagName);
    if (tagHeadingMatch) {
      headingLevel = Number(tagHeadingMatch[1]);
    } else if (rawRole === 'heading') {
      headingLevel = parseStrictAriaHeadingLevel(item.el);
    }
    const embeddedInFieldId = forms.resolveEmbeddedInFieldId(item, rawText);
    const textLineRects = extractTextLineRects(ctx, item, st);

    const embeddedInControlId = forms.embeddedInControlIdByEl.get(item.el);
    if (forms.hasEmbeddedCloseBtnSet.has(item.el)) {
      hasTrailingIcon = true;
      isLeftAlignedContent = true;
    }
    const isBrandLogo = resolveBrandLogo(ctx, item, inNavContainer, inPageHeader);
    const accessibleNameState =
      item.kind === 'control' &&
      (item.isGraphicControl || item.controlTag === 'icon-button') &&
      !isBrandLogo &&
      hasRenderedIconGraphic(
        item.el,
        Boolean(item.isGraphicControl || item.backgroundIcon),
        getStyle,
      )
        ? resolveAccessibleNameState(item.el, rawText, Boolean(isDisabled), getStyle)
        : undefined;

    const isActiveElement =
      item.kind === 'control' &&
      deepActiveEl !== null &&
      (item.el === deepActiveEl || isComposedDescendantOrSame(item.el, deepActiveEl))
        ? true
        : undefined;
    const isRtl = st.direction === 'rtl' ? true : undefined;
    const fixedOverlayGroupId = getFixedOverlayGroupId(item.el);
    const associatedControlId = forms.associatedControlIdByEl.get(item.el);
    const compoundExemptIds = forms.compoundExemptIdsByEl.get(item.el);

    const { inDockedSidePanel, isSideFixedEdgeTab } = relations.resolveDockedSideAndEdgeTab(
      item,
      st,
      inPageHeader,
    );
    const isFlushTabSegment = flushTabSet.has(item.el) ? true : undefined;
    const bottomIndicatorPx = resolveBottomIndicatorPx(ctx, item, st);
    const isRatingBadge = resolveRatingBadge(ctx, item);
    const isTranslucentOverMedia = resolveTranslucentOverMedia(ctx, item, st, getHitElementsAt);
    const wrapAxis = relations.resolveWrapAxis(item, st);
    const precedingFlowTextSpanPx = measurePrecedingFlowTextSpan(
      ctx,
      item,
      st,
      elToAtomId,
      tableCell.inTableCell,
      inNavContainer,
      inPageHeader,
    );

    const clipsOverflow =
      item.kind === 'control' &&
      (st.overflowX === 'hidden' ||
        st.overflowX === 'clip' ||
        st.overflowY === 'hidden' ||
        st.overflowY === 'clip')
        ? true
        : undefined;
    const { directParentId, siblingContainerId } = relations.resolveCardParentIds(item);

    let visibleRect: BoxRect | undefined;
    {
      const clipped = clipVisibleBox(item.el, true);
      if (
        typeof clipped !== 'boolean' &&
        (clipped.top > item.rect.top + 1 ||
          clipped.bottom < item.rect.bottom - 1 ||
          clipped.left > item.rect.left + 1 ||
          clipped.right < item.rect.right - 1)
      ) {
        visibleRect = clipped;
      }
    }
    const controlGroupId = item.kind === 'control' ? relations.getControlGroupId(item.el) : undefined;
    const columnGroupId = item.kind === 'control' ? relations.getColumnGroupId(item.el) : undefined;
    const formId =
      item.kind === 'control' || item.kind === 'heading' ? relations.getFormId(item.el) : undefined;
    const opticalOccludedRatio = opticalOccludedRatioByEl.get(item.el);
    const resolvedLabel =
      item.inputBtnText && !item.el.getAttribute('aria-label')
        ? `${item.el.tagName.toLowerCase()} "${formatTruncatedLabelText(item.inputBtnText, 28, true)}"`
        : hoistedFieldName?.labelText
          ? hoistedFieldName.isPlaceholderLabel
            ? `${item.el.tagName.toLowerCase()} [${formatTruncatedLabelText(hoistedFieldName.labelText, 28, true)}]`
            : `${item.el.tagName.toLowerCase()} "${formatTruncatedLabelText(hoistedFieldName.labelText, 28, true)}"`
          : item.primaryControlEl
            ? item.el.tagName.toLowerCase()
            : buildLabel(item.el, item.buttonContent);

    return {
      id: `A-${idx + 1}`,
      kind: item.kind,
      subKind: item.subKind,
      tag: item.el.tagName.toLowerCase(),
      label: resolvedLabel,
      text: rawText || undefined,
      selector: buildSelector(item.el),
      testId: item.el.getAttribute('data-testid') ?? undefined,
      ...(ctx.options.sweepSessionId ? { domNodeId: resolveSweepDomNodeId(item.el) } : {}),
      role: rawRole,
      regionId: relations.getRegionId(item.el),
      ancestorAtomIds,
      inCardHeader: Boolean(getComposedClosest(item.el, defaultHeaderSelector)),
      inNavContainer: inNavContainer || undefined,
      navGroupId: item.kind === 'control' ? relations.getDirectParentId(navGroup) : undefined,
      inAsideContainer: inAsideContainer || undefined,
      inPageHeader: inPageHeader || undefined,
      isFloatingTool,
      ...(isCornerDismissButton ? { isCornerDismissButton: true } : {}),
      ...(headingLevel !== undefined ? { headingLevel } : {}),
      isEdgeHandle,
      clipsOverflow,
      isUnpaintedOverlay: isUnpaintedOverlay || undefined,
      isMainWorkspaceCanvas: isMainWorkspaceCanvas || undefined,
      floatingBadgeRects: item.floatingBadgeRects,
      isPillCandidate: item.isPillCandidate,
      isWrappedActionLink: item.isWrappedActionLink,
      hasDistinctSurface: item.hasDistinctSurface,
      borderRadiusPx: item.borderRadiusPx,
      topBorderRadiusPx: item.topBorderRadiusPx,
      bottomBorderRadiusPx: item.bottomBorderRadiusPx,
      directParentId,
      siblingContainerId,
      controlGroupId,
      wrapAxis,
      precedingFlowTextSpanPx,
      columnGroupId,
      formId,
      embeddedInFieldId,
      embeddedInControlId,
      associatedControlId,
      compoundExemptIds,
      isRtl,
      fixedOverlayGroupId,
      inDockedSidePanel,
      isSideFixedEdgeTab,
      isFlushTabSegment,
      bottomIndicatorPx,
      isRatingBadge,
      isTranslucentOverMedia,
      textLineRects,
      isGraphicControl: item.isGraphicControl,
      ...(accessibleNameState !== undefined ? { accessibleNameState } : {}),
      isBrandLogo,
      isActiveElement,
      opticalOccludedRatio,
      hasFlushTopMedia: hasFlushTopMedia || undefined,
      ...(isMediaOrCodeCard ? { isMediaOrCodeCard: true } : {}),
      isFlushJoined: item.isFlushJoined,
      wrappedLineCount: checkWrap ? textReader.countTextLines(item.el, item.buttonContent) : undefined,
      fontSizePx: Number.isFinite(fontSizeNum) ? round2(fontSizeNum) : undefined,
      fontWeight: Number.isFinite(fontWeightNum) ? fontWeightNum : undefined,
      ...(Number.isFinite(lineHeightNum) &&
      round2(lineHeightNum) > 0 &&
      round2(lineHeightNum) <= MAX_TYPOGRAPHY_LINE_HEIGHT
        ? { lineHeightPx: round2(lineHeightNum) }
        : {}),
      ...(textLineRects && textLineRects.length > 0 ? { lineCount: textLineRects.length } : {}),
      ...(uniformTextStyle.textColorRgb ? { textColorRgb: uniformTextStyle.textColorRgb } : {}),
      clippedFocusEdge: focusClip?.edge,
      clippedFocusContainerRect: focusClip?.containerRect,
      insideScrollWrapper: insideScrollWrapper || undefined,
      controlTag: item.controlTag,
      isPlaceholder,
      isDisabled,
      isLeftAlignedContent,
      isVerticalStackControl,
      inTableCell: tableCell.inTableCell,
      isCircularControl: item.isCircularControl,
      inTableBodyCell: tableCell.inTableBodyCell,
      inStickyTableCell: tableCell.inStickyTableCell,
      tableCellId: tableCell.tableCellId,
      isVerticallyStackedInCell: tableCell.isVerticallyStackedInCell,
      visualBelowGapPx,
      isRightAlignedText,
      isFlexStretched,
      hasLeadingIcon,
      hasTrailingIcon,
      iconTextHint: item.buttonContent?.iconTextHint,
      orientedQuad,
      textRightPx,
      contentBounds,
      rect: item.rect,
      ...(visibleRect ? { visibleRect } : {}),
    };
  });
}
