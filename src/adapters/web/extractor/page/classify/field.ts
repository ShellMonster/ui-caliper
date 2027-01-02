import {
  hasPerceptibleControlSurface,
  isTransparentBg,
  parseCssRgba,
  resolveEffectiveOpaqueBg,
  rgbColorDist,
} from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import { MIN_VISIBLE_OPACITY, type CandidateElement, type ExtractorContext } from '../context.js';

export function tryClassifyFormLabel(
  el: HTMLElement,
  rect: DOMRect,
  seenAtomElements: Set<HTMLElement>,
  candidateElements: CandidateElement[],
): boolean {
  if (
    el.tagName !== 'LABEL' ||
    seenAtomElements.has(el) ||
    rect.height < 14 ||
    rect.height > 56 ||
    rect.width < 16 ||
    rect.width > 320 ||
    el.querySelector('input, select, textarea, button')
  ) {
    return false;
  }
  const lblText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (lblText.length >= 1 && lblText.length <= 36) {
    seenAtomElements.add(el);
    candidateElements.push({
      el,
      kind: 'control',
      subKind: 'label',
      controlTag: 'label',
      rect: toBoxRect(rect),
    });
    return true;
  }
  return false;
}

const PROXY_SHELL_SKIP_TAGS = new Set([
  'BODY',
  'HTML',
  'FORM',
  'MAIN',
  'NAV',
  'HEADER',
  'FOOTER',
  'ASIDE',
  'TABLE',
  'THEAD',
  'TBODY',
  'TR',
  'TD',
  'TH',
  'UL',
  'OL',
  'LI',
  'ARTICLE',
  'FIELDSET',
]);

/**
 * Recognizes compact `[20, 72]px` visible select shells whose inner focus proxy
 * `<input role="combobox">` is visually hidden via `opacity: 0` or `<= 2px` dimensions
 * (e.g. non-searchable custom Select components). Strictly bounded to depth <= 3 and <= 16 nodes.
 */
export function tryClassifyProxyComboboxShell(
  ctx: ExtractorContext,
  el: HTMLElement,
  rect: DOMRect,
  style: CSSStyleDeclaration,
  seenAtomElements: Set<HTMLElement>,
  candidateElements: CandidateElement[],
): boolean {
  if (seenAtomElements.has(el) || PROXY_SHELL_SKIP_TAGS.has(el.tagName)) return false;
  if (ctx.isContentContainer(el)) return false;
  if (
    rect.height < 20 ||
    rect.height > 72 ||
    rect.width < 24 ||
    rect.width > Math.min(ctx.vw * 0.9, 960)
  ) {
    return false;
  }
  if (!hasPerceptibleControlSurface(el, style, ctx.getStyle, { requireTopAndBottomBorders: true })) {
    return false;
  }

  let proxyInput: HTMLElement | null = null;
  let fieldControlCount = 0;
  let inspected = 0;
  const stack: Array<{ readonly node: Element; readonly depth: number }> = [];
  for (let c = el.lastElementChild; c; c = c.previousElementSibling) {
    stack.push({ node: c, depth: 1 });
  }

  while (stack.length > 0 && inspected < 16) {
    const cur = stack.pop()!;
    inspected++;
    const node = cur.node;
    const tag = node.tagName;
    if (
      tag === 'TABLE' ||
      tag === 'FORM' ||
      tag === 'NAV' ||
      tag === 'LABEL' ||
      tag === 'H1' ||
      tag === 'H2' ||
      tag === 'H3' ||
      tag === 'UL' ||
      tag === 'OL'
    ) {
      return false;
    }
    if ((node as HTMLElement).hidden) continue;
    const ns = ctx.getStyle(node);
    if (ns.display === 'none' || ns.visibility === 'hidden') continue;

    const nodeRole = (node.getAttribute('role') ?? '').trim().toLowerCase();
    if (tag === 'INPUT') {
      const t = (node.getAttribute('type') ?? 'text').toLowerCase();
      if (t !== 'hidden' && t !== 'checkbox' && t !== 'radio' && t !== 'button' && t !== 'submit' && t !== 'reset' && t !== 'image') {
        fieldControlCount++;
        if (fieldControlCount > 1) return false;
        if (nodeRole === 'combobox') {
          const nr = ctx.getRect(node);
          const op = Number.parseFloat(ns.opacity);
          const isHiddenProxy =
            (Number.isFinite(op) && op < MIN_VISIBLE_OPACITY) ||
            nr.width < 2 ||
            nr.height < 2;
          if (!isHiddenProxy) return false;
          proxyInput = node as HTMLElement;
        }
      }
      continue;
    }
    if (tag === 'SELECT' || tag === 'TEXTAREA') return false;
    if (tag === 'BUTTON' || tag === 'A' || nodeRole === 'button' || nodeRole === 'tab') {
      if (ctx.getRect(node).width > 36) return false;
    }
    if (cur.depth < 3) {
      for (let c = node.lastElementChild; c; c = c.previousElementSibling) {
        stack.push({ node: c, depth: cur.depth + 1 });
      }
    }
  }

  if (!proxyInput || fieldControlCount !== 1) return false;
  // Ensure `el` is the tightest visible shell (no inner wrapper between `proxyInput` and `el` has chrome).
  let anc: HTMLElement | null = proxyInput.parentElement;
  while (anc && anc !== el) {
    const as = ctx.getStyle(anc);
    const ar = ctx.getRect(anc);
    if (
      ar.height >= 20 &&
      ar.height <= 72 &&
      ar.width >= 24 &&
      hasPerceptibleControlSurface(anc, as, ctx.getStyle, { requireTopAndBottomBorders: true })
    ) {
      return false;
    }
    anc = anc.parentElement;
  }

  const ctrlRadius = round2(Number.parseFloat(style.borderTopLeftRadius) || 0);
  seenAtomElements.add(el);
  candidateElements.push({
    el,
    primaryControlEl: proxyInput,
    kind: 'control',
    subKind: 'field',
    hasDistinctSurface: true,
    borderRadiusPx: ctrlRadius || undefined,
    controlTag: 'combobox',
    rect: toBoxRect(rect),
  });
  return true;
}

/**
 * Climbs up to 3 ancestor levels from a borderless inner `<input>` to its visual
 * field wrapper (single-input or composite 2..4-input shell).
 */
export function resolveInputVisualShell(
  ctx: ExtractorContext,
  el: HTMLElement,
  rect: DOMRect,
  style: CSSStyleDeclaration,
): { visualEl: HTMLElement; visualRect: DOMRect } {
  const { rootScope, vw, isContentContainer, getRect, getStyle } = ctx;
  const hasBorder =
    (Number.parseFloat(style.borderTopWidth) || 0) > 0 &&
    (Number.parseFloat(style.borderBottomWidth) || 0) > 0 &&
    style.borderTopStyle !== 'none';
  const isCombobox = (el.getAttribute('role') ?? '').trim().toLowerCase() === 'combobox';
  const hasInputBg = !isTransparentBg(style.backgroundColor);
  if (hasBorder || (hasInputBg && !isCombobox)) return { visualEl: el, visualRect: rect };
  const inputBgRgba = parseCssRgba(style.backgroundColor);
  const minShellHeight = isCombobox ? 20 : 24;

  let anc: HTMLElement | null = el.parentElement;
  let climbDepth = 0;
  while (
    anc &&
    anc !== rootScope &&
    anc !== document.body &&
    anc !== document.documentElement &&
    climbDepth < 3
  ) {
    climbDepth++;
    if (
      isContentContainer(anc) ||
      anc.tagName === 'FORM' ||
      anc.tagName === 'SECTION' ||
      anc.tagName === 'MAIN' ||
      anc.tagName === 'ARTICLE' ||
      anc.tagName === 'TD' ||
      anc.tagName === 'TH' ||
      anc.tagName === 'NAV'
    ) {
      break;
    }
    const ps = getStyle(anc);
    const pr = getRect(anc);
    const ancHasBorder =
      ((Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 && ps.borderTopStyle !== 'none') ||
      ((Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 && ps.borderBottomStyle !== 'none');
    const ancHasBg = !isTransparentBg(ps.backgroundColor);
    const ancHasShadow = ps.boxShadow !== 'none' && ps.boxShadow.length > 4;
    let shellBgCompatible = !hasInputBg;
    if (hasInputBg && (ancHasBorder || ancHasShadow || (ancHasBg && hasPerceptibleControlSurface(anc, ps, getStyle)))) {
      const shellBg = resolveEffectiveOpaqueBg(anc, getStyle);
      const a = inputBgRgba ? inputBgRgba[3] : 0;
      const effInputBg: [number, number, number] = inputBgRgba
        ? [
            Math.round(inputBgRgba[0] * a + shellBg[0] * (1 - a)),
            Math.round(inputBgRgba[1] * a + shellBg[1] * (1 - a)),
            Math.round(inputBgRgba[2] * a + shellBg[2] * (1 - a)),
          ]
        : shellBg;
      shellBgCompatible = rgbColorDist(effInputBg, shellBg) < 8;
    }
    if (
      shellBgCompatible &&
      (ancHasBorder || ancHasBg || ancHasShadow) &&
      pr.height >= minShellHeight &&
      pr.height <= 72
    ) {
      // Single bounded TreeWalker pruning `display:none` / `[hidden]` / `aria-hidden` subtrees
      // via FILTER_REJECT so hidden disabled inputs never bloat `visibleInputs` or burn O(N) reads.
      const maxShellWalk = Math.min(64, Math.max(1, ctx.maxDomNodesVisited));
      const visibleInputs: HTMLInputElement[] = [];
      let hasBlockContent = false;
      let hasWideButton = false;
      let seenTargetEl = false;
      let inspected = 0;
      let budgetHit = false;
      const walker = document.createTreeWalker(anc, NodeFilter.SHOW_ELEMENT, {
        acceptNode(n) {
          if (inspected >= maxShellWalk) {
            budgetHit = true;
            return NodeFilter.FILTER_ACCEPT;
          }
          inspected++;
          const node = n as HTMLElement;
          if (node.hidden || node.getAttribute('aria-hidden') === 'true') {
            return NodeFilter.FILTER_REJECT;
          }
          const ns = getStyle(node);
          if (ns.display === 'none' || ns.visibility === 'hidden') {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      let cur = walker.nextNode() as HTMLElement | null;
      while (cur && !budgetHit) {
        const tag = cur.tagName;
        if (tag === 'INPUT') {
          const t = (cur.getAttribute('type') ?? 'text').toLowerCase();
          if (
            t !== 'hidden' &&
            t !== 'checkbox' &&
            t !== 'radio' &&
            t !== 'button' &&
            t !== 'submit' &&
            t !== 'reset' &&
            t !== 'image'
          ) {
            visibleInputs.push(cur as HTMLInputElement);
            if (cur === el) seenTargetEl = true;
          }
        } else if (
          tag === 'TABLE' ||
          tag === 'H1' ||
          tag === 'H2' ||
          tag === 'H3' ||
          tag === 'NAV' ||
          tag === 'UL' ||
          tag === 'OL' ||
          (tag === 'LABEL' && !cur.contains(el))
        ) {
          hasBlockContent = true;
          break;
        } else if (
          cur !== el &&
          (tag === 'BUTTON' ||
            tag === 'A' ||
            cur.getAttribute('role') === 'button' ||
            cur.getAttribute('role') === 'tab')
        ) {
          if (getRect(cur).width > 32) {
            hasWideButton = true;
          }
        }
        cur = walker.nextNode() as HTMLElement | null;
      }
      if (!seenTargetEl && el.tagName === 'INPUT') {
        visibleInputs.push(el as HTMLInputElement);
      }
      const ancHasFourBorders =
        (Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 &&
        ps.borderTopStyle !== 'none' &&
        (Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 &&
        ps.borderBottomStyle !== 'none' &&
        (Number.parseFloat(ps.borderLeftWidth) || 0) >= 0.5 &&
        ps.borderLeftStyle !== 'none' &&
        (Number.parseFloat(ps.borderRightWidth) || 0) >= 0.5 &&
        ps.borderRightStyle !== 'none';
      if (visibleInputs.length === 1 && !hasBlockContent && !hasWideButton) {
        const singleWidthOk =
          pr.width <= Math.max(rect.width * 2.5, rect.width + 160) ||
          ((rect.width < 40 || isCombobox) && ancHasFourBorders && pr.width <= Math.min(vw * 0.9, 960));
        if (singleWidthOk) {
          return { visualEl: anc, visualRect: pr };
        }
      } else if (
        visibleInputs.length >= 2 &&
        visibleInputs.length <= 4 &&
        !hasBlockContent &&
        !hasWideButton &&
        pr.width <= 520
      ) {
        let minInpTop = Number.POSITIVE_INFINITY;
        let maxInpTop = Number.NEGATIVE_INFINITY;
        let sumInputWidths = 0;
        let allInputsBorderless = true;
        for (const inp of visibleInputs) {
          const is = getStyle(inp);
          const ir = getRect(inp);
          const hasFourBorders =
            (Number.parseFloat(is.borderTopWidth) || 0) >= 0.5 &&
            is.borderTopStyle !== 'none' &&
            (Number.parseFloat(is.borderBottomWidth) || 0) >= 0.5 &&
            is.borderBottomStyle !== 'none' &&
            (Number.parseFloat(is.borderLeftWidth) || 0) >= 0.5 &&
            is.borderLeftStyle !== 'none' &&
            (Number.parseFloat(is.borderRightWidth) || 0) >= 0.5 &&
            is.borderRightStyle !== 'none';
          if (hasFourBorders) {
            allInputsBorderless = false;
            break;
          }
          if (ir.top < minInpTop) minInpTop = ir.top;
          if (ir.top > maxInpTop) maxInpTop = ir.top;
          sumInputWidths += ir.width;
        }
        if (
          allInputsBorderless &&
          maxInpTop - minInpTop <= 6 &&
          pr.width <= Math.max(sumInputWidths * 1.8, sumInputWidths + 160)
        ) {
          return { visualEl: anc, visualRect: pr };
        }
      }
    }
    anc = anc.parentElement;
  }
  return { visualEl: el, visualRect: rect };
}
