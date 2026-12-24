import type { BoxRect } from '../../../../../core/types/bounds.js';
import { getComposedParent } from '../../../page-shared/composed.js';
import {
  cssContrast,
  parseCssColorAlpha,
  parseCssRgba,
  resolveEffectiveOpaqueBg,
} from '../../../page-shared/paint.js';
import { toBoxRect } from '../../../page-shared/realm.js';
import { isDisabledControl } from '../../../page-shared/state.js';
import { SKIP_TAGS, type ExtractorContext } from '../context.js';
import type { CandidateElement } from '../sample.js';
import type { VisibilityResult } from '../visibility/cull.js';
import type { RelationResolvers } from './relations.js';

export interface FormProjector {
  readonly detectClippedFocus: (
    el: HTMLElement,
    rect: BoxRect,
  ) => { edge: 'top' | 'bottom' | 'left' | 'right'; containerRect: BoxRect } | undefined;
  readonly embeddedInControlIdByEl: WeakMap<HTMLElement, string>;
  readonly hasEmbeddedCloseBtnSet: WeakSet<HTMLElement>;
  readonly compoundExemptIdsByEl: WeakMap<HTMLElement, string[]>;
  readonly associatedControlIdByEl: WeakMap<HTMLElement, string>;
  readonly resolvePlaceholderState: (
    item: CandidateElement,
    st: CSSStyleDeclaration,
    rawText: string,
    isLeftAlignedContent: boolean | undefined,
    getHasVisibleKbd: () => boolean,
  ) => boolean | undefined;
  readonly resolveDisabledState: (
    item: CandidateElement,
    st: CSSStyleDeclaration,
  ) => boolean | undefined;
  readonly resolveEmbeddedInFieldId: (
    item: CandidateElement,
    rawText: string,
  ) => string | undefined;
}

export function createFormProjector(
  ctx: ExtractorContext,
  visibility: VisibilityResult,
  relations: RelationResolvers,
): FormProjector {
  const { getRect, getStyle } = ctx;
  const { candidateElements, elToAtomId } = visibility;
  const { fieldCandidatesByForm, fieldCandidatesByParent } = relations;

  const bodyColorRgba = parseCssRgba(getStyle(document.body).color);
  const bodyBaseBgRgb = resolveEffectiveOpaqueBg(document.body, getStyle);
  const bodyTextContrast = bodyColorRgba
    ? cssContrast([bodyColorRgba[0], bodyColorRgba[1], bodyColorRgba[2]], bodyBaseBgRgb)
    : 12;

  const hasMutedPlaceholderText = (hostEl: HTMLElement): boolean => {
    if (
      hostEl.hasAttribute('data-placeholder') ||
      Boolean(hostEl.querySelector('[data-placeholder]'))
    ) {
      return true;
    }
    const bgRgb = resolveEffectiveOpaqueBg(hostEl, getStyle);
    const tw = document.createTreeWalker(hostEl, NodeFilter.SHOW_TEXT);
    let tn = tw.nextNode();
    let checked = 0;
    let sawMutedPlaceholder = false;
    let sawSubstantiveNormalText = false;
    while (tn && checked < 8) {
      const val = tn.nodeValue?.trim() ?? '';
      if (val.length > 0 && /[a-zA-Z0-9\u4e00-\u9fff]/.test(val)) {
        const pEl = tn.parentElement;
        if (pEl && !SKIP_TAGS.has(pEl.tagName)) {
          let hiddenOrIcon = false;
          let cur: HTMLElement | null = pEl;
          while (cur && cur !== hostEl) {
            if (
              cur.hidden ||
              cur.getAttribute('aria-hidden') === 'true' ||
              cur.getAttribute('role') === 'img'
            ) {
              hiddenOrIcon = true;
              break;
            }
            cur = cur.parentElement;
          }
          if (!hiddenOrIcon) {
            const ps = getStyle(pEl);
            if (ps.display !== 'none' && ps.visibility !== 'hidden') {
              const pr = getRect(pEl);
              if (pr.width >= 2 && pr.height >= 2) {
                checked++;
                const op = Number.parseFloat(ps.opacity);
                let isMuted = Number.isFinite(op) && op < 0.65;
                if (!isMuted) {
                  const fgRgba = parseCssRgba(ps.color);
                  if (fgRgba) {
                    if (fgRgba[3] <= 0.45) {
                      isMuted = true;
                    } else {
                      const a = fgRgba[3];
                      const effR = fgRgba[0] * a + bgRgb[0] * (1 - a);
                      const effG = fgRgba[1] * a + bgRgb[1] * (1 - a);
                      const effB = fgRgba[2] * a + bgRgb[2] * (1 - a);
                      const chroma = Math.max(effR, effG, effB) - Math.min(effR, effG, effB);
                      const contrast = cssContrast([effR, effG, effB], bgRgb);
                      if (chroma <= 18 && contrast < 2.6 && contrast < bodyTextContrast * 0.65) {
                        isMuted = true;
                      }
                    }
                  }
                }
                if (isMuted) {
                  sawMutedPlaceholder = true;
                } else {
                  sawSubstantiveNormalText = true;
                }
              }
            }
          }
        }
      }
      tn = tw.nextNode();
    }
    return sawMutedPlaceholder && !sawSubstantiveNormalText;
  };

  const detectClippedFocus = (
    el: HTMLElement,
    rect: BoxRect,
  ): { edge: 'top' | 'bottom' | 'left' | 'right'; containerRect: BoxRect } | undefined => {
    if (el.closest('[role="listbox"], [role="menu"]')) return undefined;
    let cur = el.parentElement;
    let depth = 0;
    while (cur && cur !== document.body && cur !== document.documentElement && depth < 4) {
      depth++;
      const ps = getStyle(cur);
      const clipsX = ps.overflowX === 'hidden' || ps.overflowX === 'clip';
      const clipsY = ps.overflowY === 'hidden' || ps.overflowY === 'clip';
      if (clipsX || clipsY) {
        const pr = getRect(cur);
        const padTop = rect.top - pr.top;
        const padBottom = pr.bottom - rect.bottom;
        const padLeft = rect.left - pr.left;
        const padRight = pr.right - rect.right;
        if (clipsY && padTop >= -4 && padTop <= 1.5 && pr.height < rect.height + 16) {
          return { edge: 'top', containerRect: toBoxRect(pr) };
        }
        if (clipsY && padBottom >= -4 && padBottom <= 1.5 && pr.height < rect.height + 16) {
          return { edge: 'bottom', containerRect: toBoxRect(pr) };
        }
        if (clipsX && padLeft >= -4 && padLeft <= 1.5 && pr.width < rect.width + 16) {
          return { edge: 'left', containerRect: toBoxRect(pr) };
        }
        if (clipsX && padRight >= -4 && padRight <= 1.5 && pr.width < rect.width + 16) {
          return { edge: 'right', containerRect: toBoxRect(pr) };
        }
      }
      cur = cur.parentElement;
    }
    return undefined;
  };

  const embeddedInControlIdByEl = new WeakMap<HTMLElement, string>();
  const hasEmbeddedCloseBtnSet = new WeakSet<HTMLElement>();
  const compoundExemptIdsByEl = new WeakMap<HTMLElement, string[]>();
  const associatedControlIdByEl = new WeakMap<HTMLElement, string>();

  const sharesCloseAncestor = (a: HTMLElement, b: HTMLElement, maxDepth = 3): boolean => {
    const aAncs = new Set<HTMLElement>();
    let ca = getComposedParent(a);
    for (let d = 0; ca && d < maxDepth; d++, ca = getComposedParent(ca)) aAncs.add(ca);
    let cb = getComposedParent(b);
    for (let d = 0; cb && d < maxDepth; d++, cb = getComposedParent(cb)) {
      if (aAncs.has(cb)) return true;
    }
    return false;
  };

  const widePillHosts = candidateElements.filter(
    (c) =>
      c.kind === 'control' &&
      (c.subKind === 'button' || c.subKind === 'pill') &&
      c.rect.width >= 96 &&
      c.rect.height <= 64,
  );
  const wideFormPeers = candidateElements.filter(
    (c) =>
      c.kind === 'control' &&
      (c.subKind === 'field' || c.subKind === 'button') &&
      c.rect.width >= 100 &&
      c.rect.height <= 72,
  );

  if (widePillHosts.length > 0) {
    for (const item of candidateElements) {
      if (
        item.kind !== 'control' ||
        item.subKind !== 'button' ||
        item.rect.width > 40 ||
        item.rect.height > 40
      ) {
        continue;
      }
      const closeText = (
        item.inputBtnText ??
        item.buttonContent?.text ??
        (item.el.textContent ?? '').replace(/\s+/g, ' ').trim()
      ).trim();
      const closeMeta = `${item.el.getAttribute('aria-label') ?? ''} ${item.el.getAttribute('title') ?? ''} ${closeText}`;
      const hasCloseSemantics =
        /\b(close|dismiss|hide|clear|remove)\b/i.test(closeMeta) || /^[×✕✖xX]$/.test(closeText);
      const hasStepperSemantics =
        /\b(prev|previous|next|decrement|increment|earlier|later|day)\b/i.test(closeMeta) ||
        /^[<>‹›←→+\-−]$/.test(closeText);
      const isCompactIconBtn = item.controlTag === 'icon-button' || closeText.length <= 2;
      if (!hasCloseSemantics && !hasStepperSemantics && !isCompactIconBtn) continue;

      for (const host of widePillHosts) {
        if (host.el === item.el) continue;
        if (host.rect.width < item.rect.width * 3) continue;
        if (item.rect.height > host.rect.height + 2) continue;
        const insideHost =
          item.rect.left >= host.rect.left - 2 &&
          item.rect.right <= host.rect.right + 2 &&
          item.rect.top >= host.rect.top - 2 &&
          item.rect.bottom <= host.rect.bottom + 2;
        if (!insideHost) continue;
        const trailingReach =
          hasStepperSemantics || (isCompactIconBtn && item.rect.width <= 32) ? 84 : 24;
        const nearTrailingEdge =
          item.rect.right >= host.rect.right - trailingReach && item.rect.left >= host.rect.midX;
        if (!nearTrailingEdge) continue;
        if (!sharesCloseAncestor(item.el, host.el, hasStepperSemantics ? 6 : 3)) continue;
        const hostId = elToAtomId.get(host.el);
        if (hostId) {
          embeddedInControlIdByEl.set(item.el, hostId);
          if (hasCloseSemantics) hasEmbeddedCloseBtnSet.add(host.el);
          break;
        }
      }
    }
  }

  if (wideFormPeers.length >= 2) {
    for (const item of candidateElements) {
      if (
        item.kind !== 'control' ||
        item.subKind !== 'button' ||
        item.rect.width > 44 ||
        item.rect.height > 44
      ) {
        continue;
      }
      const btnText = (
        item.inputBtnText ??
        item.buttonContent?.text ??
        (item.el.textContent ?? '').replace(/\s+/g, ' ').trim()
      ).trim();
      const isCompactSwapShape =
        item.controlTag === 'icon-button' ||
        item.isCircularControl === true ||
        btnText.length <= 2;
      if (!isCompactSwapShape) continue;

      const overlappingPeers: CandidateElement[] = [];
      for (const peer of wideFormPeers) {
        if (peer.el === item.el) continue;
        const ox =
          Math.min(item.rect.right, peer.rect.right) - Math.max(item.rect.left, peer.rect.left);
        const oy =
          Math.min(item.rect.bottom, peer.rect.bottom) - Math.max(item.rect.top, peer.rect.top);
        if (ox < 2 || oy < 2) continue;
        const sameForm =
          item.el.closest('form') !== null && item.el.closest('form') === peer.el.closest('form');
        if (!sameForm && !sharesCloseAncestor(item.el, peer.el, 6)) continue;
        overlappingPeers.push(peer);
      }
      if (overlappingPeers.length >= 2) {
        const exemptSet = new Set<string>();
        for (let a = 0; a < overlappingPeers.length; a++) {
          for (let b = a + 1; b < overlappingPeers.length; b++) {
            const pa = overlappingPeers[a];
            const pb = overlappingPeers[b];
            const [leftP, rightP] = pa.rect.left <= pb.rect.left ? [pa, pb] : [pb, pa];
            const hSeamGap = rightP.rect.left - leftP.rect.right;
            const isHorizSeam =
              Math.abs(leftP.rect.top - rightP.rect.top) <= 8 &&
              hSeamGap >= -4 &&
              hSeamGap <= 28 &&
              Math.abs(item.rect.midX - (leftP.rect.right + rightP.rect.left) / 2) <= 18;
            const [topP, botP] = pa.rect.top <= pb.rect.top ? [pa, pb] : [pb, pa];
            const vSeamGap = botP.rect.top - topP.rect.bottom;
            const isVertSeam =
              Math.abs(topP.rect.left - botP.rect.left) <= 12 &&
              vSeamGap >= -4 &&
              vSeamGap <= 28 &&
              Math.abs(item.rect.midY - (topP.rect.bottom + botP.rect.top) / 2) <= 18;
            if (isHorizSeam || isVertSeam) {
              const idA = elToAtomId.get(pa.el);
              const idB = elToAtomId.get(pb.el);
              if (idA) exemptSet.add(idA);
              if (idB) exemptSet.add(idB);
            }
          }
        }
        if (exemptSet.size >= 2) {
          compoundExemptIdsByEl.set(item.el, Array.from(exemptSet));
        }
      }
    }
  }

  for (const item of candidateElements) {
    if (item.subKind !== 'label' || item.el.tagName !== 'LABEL') continue;
    const lblEl = item.el as HTMLLabelElement;
    let targetEl: Element | null = lblEl.control;
    if (!targetEl) {
      const forId = lblEl.getAttribute('for');
      if (forId) {
        const root = lblEl.getRootNode();
        if (root instanceof Document || root instanceof ShadowRoot) {
          targetEl = root.getElementById(forId);
        }
      }
    }
    if (targetEl instanceof HTMLElement) {
      let cur: HTMLElement | null = targetEl;
      for (let d = 0; cur && d < 4; d++, cur = getComposedParent(cur)) {
        const tid = elToAtomId.get(cur);
        if (tid && cur !== item.el) {
          associatedControlIdByEl.set(item.el, tid);
          break;
        }
      }
    }
    if (!associatedControlIdByEl.has(item.el)) {
      for (const peer of candidateElements) {
        if (peer.el === item.el) continue;
        if (peer.kind !== 'control' || (peer.subKind !== 'field' && peer.subKind !== 'button')) {
          continue;
        }
        const ox =
          Math.min(item.rect.right, peer.rect.right) - Math.max(item.rect.left, peer.rect.left);
        const oy =
          Math.min(item.rect.bottom, peer.rect.bottom) - Math.max(item.rect.top, peer.rect.top);
        if (ox < 2 || oy < 2) continue;
        if (!sharesCloseAncestor(item.el, peer.el, 6)) continue;
        const interArea = ox * oy;
        const unionArea =
          item.rect.width * item.rect.height + peer.rect.width * peer.rect.height - interArea;
        const isHighIoUOverlay = unionArea > 0 && interArea / unionArea >= 0.7;
        const isFloatingTopBorderLabel =
          item.rect.height <= 28 &&
          item.rect.top < peer.rect.top + 4 &&
          item.rect.bottom > peer.rect.top &&
          item.rect.bottom <= peer.rect.top + 20 &&
          item.rect.left >= peer.rect.left - 2 &&
          item.rect.right <= peer.rect.right + 2;
        if (isHighIoUOverlay || isFloatingTopBorderLabel) {
          const pid = elToAtomId.get(peer.el);
          if (pid) {
            associatedControlIdByEl.set(item.el, pid);
            break;
          }
        }
      }
    }
  }

  const resolvePlaceholderState = (
    item: CandidateElement,
    st: CSSStyleDeclaration,
    rawText: string,
    isLeftAlignedContent: boolean | undefined,
    getHasVisibleKbd: () => boolean,
  ): boolean | undefined => {
    if (item.subKind === 'field') {
      const maxWalk = Math.min(64, Math.max(1, ctx.maxDomNodesVisited));
      const visibleInputs: Array<HTMLInputElement | HTMLTextAreaElement> = [];
      let hasDataPlaceholder = item.el.hasAttribute('data-placeholder');
      let selectEl: HTMLSelectElement | null =
        item.el.tagName === 'SELECT' ? (item.el as HTMLSelectElement) : null;
      let hasComboboxRole = item.el.getAttribute('role') === 'combobox';

      if (item.el.tagName === 'INPUT' || item.el.tagName === 'TEXTAREA') {
        if (
          !item.el.hidden &&
          item.el.getAttribute('aria-hidden') !== 'true' &&
          st.display !== 'none' &&
          st.visibility !== 'hidden'
        ) {
          visibleInputs.push(item.el as HTMLInputElement | HTMLTextAreaElement);
        }
      } else {
        let inspected = 0;
        let budgetHit = false;
        const walker = document.createTreeWalker(item.el, NodeFilter.SHOW_ELEMENT, {
          acceptNode(n) {
            if (inspected >= maxWalk) {
              budgetHit = true;
              return NodeFilter.FILTER_ACCEPT;
            }
            inspected++;
            const el = n as HTMLElement;
            if (el.hidden || el.getAttribute('aria-hidden') === 'true') {
              return NodeFilter.FILTER_REJECT;
            }
            const cs = getStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden') {
              return NodeFilter.FILTER_REJECT;
            }
            return NodeFilter.FILTER_ACCEPT;
          },
        });
        let cur = walker.nextNode() as HTMLElement | null;
        while (cur && !budgetHit) {
          const tag = cur.tagName;
          if (
            (tag === 'INPUT' && (cur.getAttribute('type') ?? 'text').toLowerCase() !== 'hidden') ||
            tag === 'TEXTAREA'
          ) {
            visibleInputs.push(cur as HTMLInputElement | HTMLTextAreaElement);
          } else if (tag === 'SELECT' && !selectEl) {
            selectEl = cur as HTMLSelectElement;
          }
          if (!hasDataPlaceholder && cur.hasAttribute('data-placeholder')) {
            hasDataPlaceholder = true;
          }
          if (!hasComboboxRole && cur.getAttribute('role') === 'combobox') {
            hasComboboxRole = true;
          }
          cur = walker.nextNode() as HTMLElement | null;
        }
      }

      if (
        visibleInputs.length > 0 &&
        visibleInputs.every((inp) => (inp.value ?? '').trim() === '') &&
        (visibleInputs.some((inp) => Boolean(inp.getAttribute('placeholder'))) ||
          item.el.tagName === 'INPUT' ||
          item.el.tagName === 'TEXTAREA' ||
          (item.el.textContent ?? '').replace(/\s+/g, ' ').trim().length === 0)
      ) {
        return true;
      }
      if (hasDataPlaceholder) {
        return true;
      }
      const allInputsEmpty =
        visibleInputs.length === 0 || visibleInputs.every((inp) => (inp.value ?? '').trim() === '');
      const selectEmpty = !selectEl || !selectEl.value;
      if (
        (hasComboboxRole || Boolean(selectEl) || visibleInputs.length > 0) &&
        allInputsEmpty &&
        selectEmpty &&
        hasMutedPlaceholderText(item.el)
      ) {
        return true;
      }
      return undefined;
    }

    if (item.subKind === 'button' || item.subKind === 'pill') {
      const hp = (item.el.getAttribute('aria-haspopup') ?? '').toLowerCase();
      const hasPopupSelectSemantics =
        hp === 'dialog' ||
        hp === 'listbox' ||
        hp === 'tree' ||
        hp === 'grid' ||
        item.el.getAttribute('role') === 'combobox';
      const searchHintText = `${rawText} ${item.el.getAttribute('aria-label') ?? ''}`.trim();
      const isSearchBarTrigger =
        item.hasDistinctSurface === true &&
        item.rect.width >= 100 &&
        item.rect.height >= 24 &&
        item.rect.height <= 48 &&
        (getHasVisibleKbd() ||
          /^(search|quick search|open search|find|type\s+\/|搜索|查找)/i.test(searchHintText));
      if (
        hasPopupSelectSemantics &&
        item.hasDistinctSurface === true &&
        isLeftAlignedContent === true &&
        item.rect.width >= 100 &&
        item.rect.height >= 24 &&
        item.rect.height <= 48 &&
        hasMutedPlaceholderText(item.el)
      ) {
        return true;
      }
      if (isSearchBarTrigger) {
        const bgRgb = resolveEffectiveOpaqueBg(item.el, getStyle);
        const bgChroma =
          Math.max(bgRgb[0], bgRgb[1], bgRgb[2]) - Math.min(bgRgb[0], bgRgb[1], bgRgb[2]);
        let isMutedSearchPrompt = hasMutedPlaceholderText(item.el);
        if (!isMutedSearchPrompt && bgChroma <= 28) {
          const checkMutedColor = (colorStr: string): boolean => {
            const alpha = parseCssColorAlpha(colorStr);
            if (alpha <= 0.72) return true;
            const fgRgba = parseCssRgba(colorStr);
            if (!fgRgba) return false;
            const a = fgRgba[3];
            const effR = fgRgba[0] * a + bgRgb[0] * (1 - a);
            const effG = fgRgba[1] * a + bgRgb[1] * (1 - a);
            const effB = fgRgba[2] * a + bgRgb[2] * (1 - a);
            const chroma = Math.max(effR, effG, effB) - Math.min(effR, effG, effB);
            const contrast = cssContrast([effR, effG, effB], bgRgb);
            return (
              chroma <= 28 &&
              contrast >= 2.5 &&
              contrast < 4.5 &&
              contrast < bodyTextContrast * 0.85
            );
          };
          if (checkMutedColor(st.color)) {
            isMutedSearchPrompt = true;
          } else {
            const tw = document.createTreeWalker(item.el, NodeFilter.SHOW_TEXT);
            let tn = tw.nextNode();
            let scanned = 0;
            while (tn && scanned < 8) {
              const val = tn.nodeValue?.trim() ?? '';
              if (val.length > 0 && /[a-zA-Z0-9\u4e00-\u9fff]/.test(val)) {
                const pEl = tn.parentElement;
                if (pEl && !SKIP_TAGS.has(pEl.tagName) && !pEl.closest('kbd')) {
                  scanned++;
                  if (checkMutedColor(getStyle(pEl).color)) {
                    isMutedSearchPrompt = true;
                    break;
                  }
                }
              }
              tn = tw.nextNode();
            }
          }
        }
        if (isMutedSearchPrompt) return true;
      }
    }
    return undefined;
  };

  const isElDisabled = (node: HTMLElement): boolean =>
    Boolean((node as HTMLButtonElement | HTMLInputElement).disabled) || isDisabledControl(node);

  const isPrimaryFieldControl = (node: HTMLElement): boolean => {
    const tag = node.tagName;
    if (tag === 'INPUT') {
      return (node.getAttribute('type') ?? 'text').toLowerCase() !== 'hidden';
    }
    if (tag === 'SELECT' || tag === 'TEXTAREA') return true;
    const role = (node.getAttribute('role') ?? '').toLowerCase();
    return role === 'combobox' || role === 'textbox' || role === 'spinbutton';
  };

  const resolveDisabledState = (
    item: CandidateElement,
    st: CSSStyleDeclaration,
  ): boolean | undefined => {
    if (item.kind !== 'control') return undefined;
    if (isElDisabled(item.el)) return true;
    const isFieldWrapper =
      item.subKind === 'field' &&
      item.el.tagName !== 'INPUT' &&
      item.el.tagName !== 'SELECT' &&
      item.el.tagName !== 'TEXTAREA';
    if (isFieldWrapper) {
      // Bounded TreeWalker that prunes hidden / display:none subtrees via FILTER_REJECT
      // so thousands of hidden disabled inputs are never walked and never disable a wrapper,
      // AND a multi-input wrapper is only disabled when ALL visible primary controls are disabled.
      const MAX_INNER_WALK = Math.min(64, Math.max(1, ctx.maxDomNodesVisited));
      let inspected = 0;
      let truncated = false;
      const walker = document.createTreeWalker(item.el, NodeFilter.SHOW_ELEMENT, {
        acceptNode(n) {
          if (inspected >= MAX_INNER_WALK) {
            truncated = true;
            return NodeFilter.FILTER_ACCEPT;
          }
          inspected++;
          const el = n as HTMLElement;
          if (el.hidden || el.getAttribute('aria-hidden') === 'true') {
            return NodeFilter.FILTER_REJECT;
          }
          const cs = getStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      let visibleControls = 0;
      let allVisibleDisabled = true;
      let cur = walker.nextNode() as HTMLElement | null;
      while (cur && !truncated) {
        if (isPrimaryFieldControl(cur)) {
          visibleControls++;
          if (!isElDisabled(cur)) {
            allVisibleDisabled = false;
            break;
          }
        }
        cur = walker.nextNode() as HTMLElement | null;
      }
      if (!truncated && visibleControls > 0 && allVisibleDisabled) {
        return true;
      }
    } else if (item.primaryControlEl && isElDisabled(item.primaryControlEl)) {
      return true;
    }
    if (st.pointerEvents === 'none') {
      let effOp = 1;
      let curOpEl: HTMLElement | null = item.el;
      for (let oi = 0; oi < 4 && curOpEl && curOpEl !== document.documentElement; oi++) {
        const opVal = Number.parseFloat(getStyle(curOpEl).opacity);
        if (Number.isFinite(opVal)) effOp *= opVal;
        curOpEl = curOpEl.parentElement;
      }
      if (effOp <= 0.6) return true;
    }
    return undefined;
  };

  const resolveEmbeddedInFieldId = (
    item: CandidateElement,
    rawText: string,
  ): string | undefined => {
    if (
      item.kind !== 'control' ||
      item.subKind !== 'button' ||
      item.rect.width > 60 ||
      item.rect.height > 56 ||
      !(
        item.controlTag === 'icon-button' ||
        item.isGraphicControl === true ||
        item.el.tagName === 'INPUT' ||
        rawText.length <= 3 ||
        (item.rect.width <= 44 && item.rect.height <= 44)
      )
    ) {
      return undefined;
    }
    const formEl = item.el.closest('form');
    const peerFields: CandidateElement[] = [];
    if (formEl) {
      const fl = fieldCandidatesByForm.get(formEl);
      if (fl) peerFields.push(...fl);
    }
    if (item.el.parentElement) {
      const pl = fieldCandidatesByParent.get(item.el.parentElement);
      if (pl) {
        for (const pf of pl) {
          if (!peerFields.includes(pf)) peerFields.push(pf);
        }
      }
    }
    if (item.el.parentElement?.parentElement) {
      const gpl = fieldCandidatesByParent.get(item.el.parentElement.parentElement);
      if (gpl) {
        for (const pf of gpl) {
          if (!peerFields.includes(pf)) peerFields.push(pf);
        }
      }
    }
    for (const fieldCand of peerFields) {
      if (fieldCand.el === item.el) continue;
      const fr = fieldCand.rect;
      const ox = Math.min(item.rect.right, fr.right) - Math.max(item.rect.left, fr.left);
      const oy = Math.min(item.rect.bottom, fr.bottom) - Math.max(item.rect.top, fr.top);
      if (ox < 2 || oy < 2) continue;
      if (item.rect.top < fr.top - 6 || item.rect.bottom > fr.bottom + 6) continue;
      const inputEl =
        fieldCand.el.tagName === 'INPUT'
          ? fieldCand.el
          : fieldCand.el.querySelector<HTMLElement>(
              'input:not([type="hidden"]), [role="searchbox"]',
            );
      if (!inputEl) continue;
      const inpRect = getRect(inputEl);
      const inpStyle = getStyle(inputEl);
      const padL = Number.parseFloat(inpStyle.paddingLeft) || 0;
      const padR = Number.parseFloat(inpStyle.paddingRight) || 0;
      const minPadNeed = Math.min(20, item.rect.width * 0.55);
      const inRightPadding = padR >= minPadNeed && item.rect.left >= inpRect.right - padR - 4;
      const inLeftPadding = padL >= minPadNeed && item.rect.right <= inpRect.left + padL + 4;
      const outsideInnerInput =
        inputEl !== fieldCand.el &&
        (item.rect.left >= inpRect.right - 2 || item.rect.right <= inpRect.left + 2);
      const inputVal =
        inputEl instanceof HTMLInputElement || inputEl instanceof HTMLTextAreaElement
          ? (inputEl.value ?? '').trim()
          : '';
      const hugsFieldEdgeZone =
        inputVal.length === 0 &&
        item.rect.width <= 48 &&
        item.rect.width <= fr.width * 0.28 &&
        ((item.rect.right >= fr.right - 16 && item.rect.left >= fr.right - 64) ||
          (item.rect.left <= fr.left + 16 && item.rect.right <= fr.left + 64));
      if (inRightPadding || inLeftPadding || outsideInnerInput || hugsFieldEdgeZone) {
        return elToAtomId.get(fieldCand.el);
      }
    }
    return undefined;
  };

  return {
    detectClippedFocus,
    embeddedInControlIdByEl,
    hasEmbeddedCloseBtnSet,
    compoundExemptIdsByEl,
    associatedControlIdByEl,
    resolvePlaceholderState,
    resolveDisabledState,
    resolveEmbeddedInFieldId,
  };
}
