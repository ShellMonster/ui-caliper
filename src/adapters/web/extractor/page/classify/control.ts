import type { BoxRect } from '../../../../../core/types/bounds.js';
import { getComposedClosest, getComposedParent } from '../../../page-shared/composed.js';
import { isTransparentBg, parseCssRgba } from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import { MIN_VISIBLE_OPACITY, SKIP_TAGS, type CandidateElement, type ExtractorContext } from '../context.js';
import { readButtonContent } from '../read/button.js';
import { buttonBackgroundIcon, hasVisibleBgImage, matchesSolidBackdrop } from '../read/icon.js';
import type { SvgReader } from '../read/svg.js';
import type { TextReader } from '../read/text.js';
import { tryClassifyWrappedOrPill } from './action.js';
import { tryClassifyCard } from './card.js';
import { resolveInputVisualShell, tryClassifyFormLabel } from './field.js';
import { tryClassifyHeading } from './heading.js';
import { tryClassifyTopNavLink } from './nav.js';
import { tryClassifySegmented } from './segment.js';
import { tryClassifyTable } from './table.js';

export interface ClassifyState {
  readonly ctx: ExtractorContext;
  readonly svg: SvgReader;
  readonly textReader: TextReader;
  readonly detectedSegmentedSet: Set<HTMLElement>;
  readonly detectedOptionSet: Set<HTMLElement>;
  readonly seenAtomElements: Set<HTMLElement>;
  readonly candidateElements: CandidateElement[];
  readonly navLists: Map<Element, HTMLElement[]>;
  readonly navItemSelector: string;
  readonly maybeRecordSeparator: (el: HTMLElement) => boolean;
  readonly getRemainingDomBudget?: () => number;
}

function isInlineOption(el: HTMLElement): boolean {
  const list = getComposedClosest(el, '[data-lrp-inline-list]');
  if (!list) return false;
  return (
    el.matches('a[href], button, [tabindex]') ||
    (el.id !== '' && list.getAttribute('aria-activedescendant') === el.id)
  );
}

function detectFloatingBadges(
  ctx: ExtractorContext,
  visualEl: HTMLElement,
  visualRect: DOMRect,
): { floatingBadgeEls: HTMLElement[]; floatingBadgeRects: BoxRect[] } {
  const floatingBadgeEls: HTMLElement[] = [];
  const floatingBadgeRects: BoxRect[] = [];
  const desc = document.createTreeWalker(visualEl, NodeFilter.SHOW_ELEMENT);
  const maxBadgeW = Math.min(38, Math.max(20, visualRect.width * 0.72));
  const maxBadgeH = Math.min(22, Math.max(18, visualRect.height * 0.72));
  for (let bi = 0; bi < 24; bi++) {
    const ch = desc.nextNode();
    if (!ch) break;
    if (!(ch instanceof HTMLElement) || SKIP_TAGS.has(ch.tagName)) continue;
    if (ch.hidden) continue;
    if (floatingBadgeEls.some((pb) => pb.contains(ch))) continue;
    const cs = ctx.getStyle(ch);
    if (
      cs.display === 'none' ||
      cs.visibility === 'hidden' ||
      Number.parseFloat(cs.opacity) < 0.05
    ) {
      continue;
    }
    if (cs.position !== 'absolute' && cs.position !== 'fixed') continue;
    const br = ctx.getRect(ch);
    if (br.width < 3 || br.height < 3) continue;
    if (br.width > maxBadgeW || br.height > maxBadgeH || br.height >= visualRect.height - 4) {
      continue;
    }
    const badgeText = (ch.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (badgeText.length > 4) continue;
    const badgeMidX = br.left + br.width / 2;
    const badgeMidY = br.top + br.height / 2;
    const nearTopCorner =
      br.top <= visualRect.top + 4 && badgeMidY <= visualRect.top + visualRect.height * 0.36;
    const nearBottomCorner =
      br.bottom >= visualRect.bottom - 4 && badgeMidY >= visualRect.top + visualRect.height * 0.64;
    const nearLeftCorner =
      br.left <= visualRect.left + 4 && badgeMidX <= visualRect.left + visualRect.width * 0.38;
    const nearRightCorner =
      br.right >= visualRect.right - 4 && badgeMidX >= visualRect.left + visualRect.width * 0.62;
    const isCornerAnchored =
      (nearTopCorner || nearBottomCorner) && (nearLeftCorner || nearRightCorner);
    const protrudes =
      br.right > visualRect.right + 0.5 ||
      br.left < visualRect.left - 0.5 ||
      br.top < visualRect.top - 0.5 ||
      br.bottom > visualRect.bottom + 0.5;
    const badgeCls = typeof ch.className === 'string' ? ch.className : '';
    const badgeDataSlot = ch.getAttribute('data-slot') ?? '';
    const badgeSemanticTokens = `${ch.id} ${badgeCls} ${badgeDataSlot} ${ch.getAttribute('aria-label') ?? ''}`;
    const hasExplicitBadgeSemantics =
      ch.hasAttribute('data-badge') ||
      /(^|[\s_-])(badge|dot|count|counter|indicator|unread|notif|notification|ping)([\s_-]|$)/i.test(
        badgeSemanticTokens,
      );
    const badgeHasDistinctBg = !isTransparentBg(cs.backgroundColor);
    const minBadgeDim = Math.min(br.width, br.height);
    const rawBadgeRadius = cs.borderTopLeftRadius || '';
    const badgeRadiusPx = Number.parseFloat(rawBadgeRadius) || 0;
    const badgeIsPillOrDot =
      badgeRadiusPx >= minBadgeDim * 0.4 ||
      (rawBadgeRadius.endsWith('%') && badgeRadiusPx >= 45);
    const badgeIsNumericCount = /^[+]?\d{1,3}\+?$/.test(badgeText);
    const badgeContainsSvg = ch.querySelector('svg') !== null;
    const hasBadgeVisualOrContentCue =
      (badgeIsNumericCount && (badgeHasDistinctBg || badgeIsPillOrDot)) ||
      (badgeHasDistinctBg && badgeIsPillOrDot && !badgeContainsSvg);
    if (
      (hasExplicitBadgeSemantics && (isCornerAnchored || protrudes)) ||
      (isCornerAnchored && hasBadgeVisualOrContentCue)
    ) {
      floatingBadgeEls.push(ch);
      floatingBadgeRects.push(toBoxRect(br));
    }
  }
  return { floatingBadgeEls, floatingBadgeRects };
}

export function classifyAndRecordElement(state: ClassifyState, el: HTMLElement): void {
  const {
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
  } = state;
  if (maybeRecordSeparator(el)) return;
  const rect = ctx.getRect(el);
  const style = ctx.getStyle(el);
  if (!ctx.isVisibleWithinClippingAncestors(el)) return;

  if (el.matches(navItemSelector) && el.parentElement && el.closest('nav, [role="navigation"]')) {
    const siblings = navLists.get(el.parentElement) ?? [];
    siblings.push(el);
    navLists.set(el.parentElement, siblings);
  }

  if (
    tryClassifySegmented(
      ctx,
      el,
      rect,
      detectedSegmentedSet,
      seenAtomElements,
      candidateElements,
      state.getRemainingDomBudget?.(),
    )
  ) {
    return;
  }
  if (tryClassifyCard(ctx, el, rect, style, seenAtomElements, candidateElements)) return;
  if (tryClassifyHeading(el, rect, seenAtomElements, candidateElements)) return;
  if (tryClassifyTable(el, rect, seenAtomElements, candidateElements)) return;

  if (detectedOptionSet.size > 0) {
    let optAncestor = getComposedParent(el);
    while (optAncestor && optAncestor !== ctx.rootScope) {
      if (detectedOptionSet.has(optAncestor)) return;
      optAncestor = getComposedParent(optAncestor);
    }
  }

  const role = el.getAttribute('role');
  const isOptionRole =
    (role === 'option' ||
      role === 'menuitem' ||
      role === 'menuitemradio' ||
      role === 'menuitemcheckbox') &&
    (ctx.includeOverlayOptions || isInlineOption(el));
  const isOverlayMenuLi =
    ctx.includeOverlayOptions &&
    el.tagName === 'LI' &&
    !isOptionRole &&
    rect.height >= 18 &&
    rect.height <= 64 &&
    rect.width >= 24 &&
    !el.querySelector(
      'button, input, select, textarea, a, [role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]',
    ) &&
    (style.cursor === 'pointer' ||
      el.hasAttribute('tabindex') ||
      el.hasAttribute('data-value') ||
      Boolean(el.closest('[role="listbox"], [role="menu"], ul, ol')));

  if (isOptionRole || isOverlayMenuLi) {
    if (rect.height < 18 || rect.height > 64 || rect.width < 24 || seenAtomElements.has(el)) {
      return;
    }
    const optText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    const isOptionPill =
      optText.length > 0 && optText.length <= 36 && rect.height <= 56 && rect.width <= 420;
    detectedOptionSet.add(el);
    seenAtomElements.add(el);
    const optRadius = round2(Number.parseFloat(style.borderTopLeftRadius) || 0);
    candidateElements.push({
      el,
      kind: 'control',
      subKind: 'button',
      isPillCandidate: isOptionPill || undefined,
      borderRadiusPx: optRadius || undefined,
      controlTag: 'option',
      rect: toBoxRect(rect),
    });
    return;
  }

  const inputType =
    el.tagName === 'INPUT' ? (el.getAttribute('type') ?? 'text').toLowerCase() : '';
  const isInputButton =
    el.tagName === 'INPUT' &&
    (inputType === 'submit' ||
      inputType === 'button' ||
      inputType === 'reset' ||
      inputType === 'image');
  const isSwitch = role === 'switch';
  const isButton =
    (el.tagName === 'BUTTON' || role === 'button' || isSwitch || isInputButton) && role !== 'tab';
  const isInput =
    (el.tagName === 'INPUT' &&
      !isInputButton &&
      inputType !== 'hidden' &&
      inputType !== 'checkbox' &&
      inputType !== 'radio') ||
    role === 'textbox' ||
    role === 'searchbox';
  const isSelectOrCombo = el.tagName === 'SELECT' || role === 'combobox';

  if (!isButton && !isInput && !isSelectOrCombo) {
    if (
      tryClassifyWrappedOrPill(
        ctx,
        textReader,
        el,
        rect,
        style,
        detectedSegmentedSet,
        seenAtomElements,
        candidateElements,
      )
    ) {
      return;
    }
    if (
      tryClassifyTopNavLink(
        ctx,
        textReader,
        el,
        rect,
        style,
        detectedSegmentedSet,
        seenAtomElements,
        candidateElements,
      )
    ) {
      return;
    }
    tryClassifyFormLabel(el, rect, seenAtomElements, candidateElements);
    return;
  }

  if (isButton) {
    let p = getComposedParent(el);
    while (p && p !== ctx.rootScope) {
      if (detectedSegmentedSet.has(p)) return;
      p = getComposedParent(p);
    }
    if (rect.width <= 32 && el.parentElement) {
      const shell = el.parentElement.closest('div, [role="group"]');
      if (shell && shell !== ctx.rootScope) {
        const ss = ctx.getStyle(shell);
        const sr = ctx.getRect(shell);
        const shellHasBorder =
          (Number.parseFloat(ss.borderTopWidth) || 0) > 0 &&
          (Number.parseFloat(ss.borderBottomWidth) || 0) > 0 &&
          ss.borderTopStyle !== 'none';
        if (shellHasBorder && sr.height <= 46 && shell.querySelector('input:not([type="hidden"])')) {
          return;
        }
      }
    }
  }

  const { visualEl, visualRect } = isInput
    ? resolveInputVisualShell(ctx, el, rect, style)
    : { visualEl: el, visualRect: rect };

  const minCtrlH = isSwitch ? 14 : 20;
  if (visualRect.height < minCtrlH || visualRect.height > (isButton ? 88 : 72) || visualRect.width < 24) {
    return;
  }
  if (seenAtomElements.has(visualEl)) return;

  const { floatingBadgeEls, floatingBadgeRects } = isButton
    ? detectFloatingBadges(ctx, visualEl, visualRect)
    : { floatingBadgeEls: [] as HTMLElement[], floatingBadgeRects: [] as BoxRect[] };

  const buttonContent =
    isButton && !isInputButton
      ? readButtonContent(ctx, svg, textReader, visualEl, visualRect, floatingBadgeEls)
      : undefined;
  const rawInputBtnVal = isInputButton
    ? ((visualEl as HTMLInputElement).value ?? '').replace(/\s+/g, ' ').trim()
    : '';
  const hasExplicitEmptyInputVal =
    isInputButton && visualEl.hasAttribute('value') && rawInputBtnVal.length === 0;
  const inputBtnText = isInputButton
    ? rawInputBtnVal ||
      (hasExplicitEmptyInputVal || inputType === 'image'
        ? ''
        : inputType === 'reset'
          ? 'Reset'
          : inputType === 'submit'
            ? 'Submit'
            : '')
    : '';
  const btnText = isInputButton ? inputBtnText : (buttonContent?.text ?? '');
  const ctrlStyle = ctx.getStyle(visualEl);
  const hasSideBorder = (side: 'Top' | 'Bottom' | 'Left' | 'Right'): boolean =>
    Number.parseFloat(ctrlStyle[`border${side}Width`]) >= 0.5 &&
    ctrlStyle[`border${side}Style`] !== 'none' &&
    (!isButton ||
      ctrlStyle.borderImageSource !== 'none' ||
      !isTransparentBg(ctrlStyle[`border${side}Color`]));
  const ctrlHasBorder = isButton
    ? (['Top', 'Bottom', 'Left', 'Right'] as const).some(hasSideBorder)
    : hasSideBorder('Top') && hasSideBorder('Bottom');
  const backgroundIcon = isButton ? buttonBackgroundIcon(ctrlStyle, visualRect) : undefined;
  const ctrlHasBg =
    (!isTransparentBg(ctrlStyle.backgroundColor) &&
      !matchesSolidBackdrop(ctx, visualEl, visualRect, ctrlStyle.backgroundColor)) ||
    (hasVisibleBgImage(ctrlStyle.backgroundImage) && !backgroundIcon);
  const ctrlHasShadow = ctrlStyle.boxShadow !== 'none' && ctrlStyle.boxShadow.length > 4;
  const ctrlHasVisibleChrome = ctrlHasBorder || ctrlHasBg || ctrlHasShadow;

  const isNativeOverlayControl =
    el.tagName === 'SELECT' || (el.tagName === 'INPUT' && inputType === 'file');
  if (isNativeOverlayControl) {
    if (Number.parseFloat(ctrlStyle.opacity) < MIN_VISIBLE_OPACITY) return;
    const textAlpha = parseCssRgba(ctrlStyle.color)?.[3] ?? 1;
    if (!ctrlHasVisibleChrome && textAlpha < MIN_VISIBLE_OPACITY) return;
  }

  const isGraphicInputButton =
    isInputButton &&
    btnText.length === 0 &&
    (ctrlStyle.backgroundImage !== 'none' || inputType === 'image');

  const isDecorativeSymbolText =
    btnText.length > 0 &&
    !/[\p{L}\p{N}]/u.test(btnText) &&
    /^[\s\u2500-\u25FF\u2600-\u27BF\u2B00-\u2BFF]+$/u.test(btnText);
  const isButtonPill =
    isButton &&
    !isSwitch &&
    ((btnText.length > 0 && btnText.length <= 32 && !isDecorativeSymbolText) ||
      isGraphicInputButton) &&
    visualRect.height <= 52 &&
    visualRect.width <= 320;
  const ctrlRadius = round2(Number.parseFloat(ctrlStyle.borderTopLeftRadius) || 0);
  const minCtrlDim = Math.min(visualRect.width, visualRect.height);
  const isCircularControl =
    Math.abs(visualRect.width - visualRect.height) <= 3 &&
    minCtrlDim >= 18 &&
    (ctrlRadius >= minCtrlDim * 0.45 ||
      (ctrlStyle.borderTopLeftRadius.endsWith('%') &&
        Number.parseFloat(ctrlStyle.borderTopLeftRadius) >= 45));
  const isIconOnlySvgButton =
    isButton &&
    !isInputButton &&
    (isDecorativeSymbolText ||
      (btnText.length === 0 &&
        (buttonContent?.complete === true ||
          (visualEl.textContent ?? '').replace(/\s+/g, ' ').trim().length === 0)));
  const ctrlTag = isSwitch
    ? 'switch'
    : isButton
      ? isGraphicInputButton
        ? 'button'
        : isIconOnlySvgButton ||
            (buttonContent?.complete && isCircularControl && btnText.length <= 2) ||
            (isInputButton && btnText.length === 0)
          ? 'icon-button'
          : 'button'
      : el.tagName === 'SELECT'
        ? 'select'
        : el.tagName === 'INPUT'
          ? 'input'
          : role === 'combobox'
            ? 'combobox'
            : 'field';

  seenAtomElements.add(visualEl);
  candidateElements.push({
    el: visualEl,
    primaryControlEl: visualEl !== el ? el : undefined,
    kind: 'control',
    subKind: isButton ? 'button' : 'field',
    isPillCandidate: isButtonPill || undefined,
    hasDistinctSurface: ctrlHasVisibleChrome,
    borderRadiusPx: ctrlRadius || undefined,
    isCircularControl: isCircularControl || undefined,
    isGraphicControl: isGraphicInputButton || undefined,
    controlTag: ctrlTag,
    inputBtnText: inputBtnText || undefined,
    buttonContent,
    backgroundIcon,
    floatingBadgeRects: floatingBadgeRects.length > 0 ? floatingBadgeRects : undefined,
    rect: toBoxRect(visualRect),
  });
}
