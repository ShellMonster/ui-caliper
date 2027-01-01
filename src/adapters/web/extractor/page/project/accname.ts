import { isShadowRootInRealm } from '../../../page-shared/composed.js';

export type AccessibleNameState = 'present' | 'empty' | 'unknown';

const MAX_LABELLED_BY_IDS = 8;
const MAX_DESCENDANT_MEDIA_SCAN = 8;

function getQueryRoot(el: HTMLElement): Document | ShadowRoot {
  const root = el.getRootNode();
  if (root === document || isShadowRootInRealm(root)) {
    return root as Document | ShadowRoot;
  }
  return document;
}

function hasNonEmptyText(raw: string | null | undefined): boolean {
  return typeof raw === 'string' && raw.replace(/\s+/g, ' ').trim().length > 0;
}

function isAriaHiddenWithin(node: Element, root: Element): boolean {
  let cur: Element | null = node;
  let hops = 0;
  while (cur && hops < 16) {
    if (cur.getAttribute('aria-hidden') === 'true') return true;
    if (cur === root) break;
    cur = cur.parentElement;
    hops++;
  }
  return false;
}

type StyleGetter = (target: Element, pseudo?: '::before' | '::after') => CSSStyleDeclaration;

function isElementHiddenInSubtree(
  el: Element,
  getStyle?: StyleGetter,
  rootVisibilityHidden = false,
): boolean {
  if (el.getAttribute('aria-hidden') === 'true') return true;
  if (el.hasAttribute('hidden')) return true;
  const st = getStyle
    ? getStyle(el)
    : typeof getComputedStyle === 'function'
      ? getComputedStyle(el)
      : null;
  if (st && st.display === 'none') return true;
  if (!rootVisibilityHidden && st && st.visibility === 'hidden') return true;
  return false;
}

function isHiddenDescendantWithin(
  node: Element,
  root: Element,
  getStyle?: StyleGetter,
  rootVisibilityHidden = false,
): boolean {
  let cur: Element | null = node;
  let hops = 0;
  while (cur && hops < 16) {
    if (cur === root) {
      return cur.getAttribute('aria-hidden') === 'true';
    }
    if (isElementHiddenInSubtree(cur, getStyle, rootVisibilityHidden)) return true;
    cur = cur.parentElement;
    hops++;
  }
  return false;
}

const MAX_REF_TEXT_NODES = 64;
const MAX_REF_TEXT_DEPTH = 12;

function resolveVisibleRefTextState(
  rootEl: Element,
  getStyle?: StyleGetter,
  rootVisibilityHidden = false,
): AccessibleNameState {
  let visited = 0;
  let exhausted = false;
  const walk = (node: Node, depth: number): boolean => {
    if (visited >= MAX_REF_TEXT_NODES || depth > MAX_REF_TEXT_DEPTH) {
      exhausted = true;
      return false;
    }
    visited++;
    if (node.nodeType === 3) {
      return hasNonEmptyText(node.nodeValue);
    }
    if (node.nodeType !== 1) return false;
    const el = node as Element;
    if (depth > 0 && isElementHiddenInSubtree(el, getStyle, rootVisibilityHidden)) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'noscript') return false;
    if (depth > 0 && hasNonEmptyText(el.getAttribute('aria-label'))) return true;
    const children = el.childNodes;
    for (let i = 0; i < children.length; i++) {
      if (walk(children[i], depth + 1)) return true;
    }
    return false;
  };
  if (walk(rootEl, 0)) return 'present';
  return exhausted ? 'unknown' : 'empty';
}

function resolveReferencedNameState(
  refEl: Element,
  getStyle?: StyleGetter,
): AccessibleNameState {
  if (hasNonEmptyText(refEl.getAttribute('aria-label'))) return 'present';
  const rootStyle = getStyle
    ? getStyle(refEl)
    : typeof getComputedStyle === 'function'
      ? getComputedStyle(refEl)
      : null;
  const rootVisibilityHidden = rootStyle?.visibility === 'hidden';
  const textState = resolveVisibleRefTextState(refEl, getStyle, rootVisibilityHidden);
  if (textState === 'present') return 'present';
  const imgs = refEl.querySelectorAll('img[alt]');
  for (let i = 0; i < Math.min(imgs.length, MAX_DESCENDANT_MEDIA_SCAN); i++) {
    if (isHiddenDescendantWithin(imgs[i], refEl, getStyle, rootVisibilityHidden)) continue;
    if (hasNonEmptyText(imgs[i].getAttribute('alt'))) return 'present';
  }
  const svgs = refEl.querySelectorAll('svg');
  for (let i = 0; i < Math.min(svgs.length, MAX_DESCENDANT_MEDIA_SCAN); i++) {
    const svg = svgs[i];
    if (isHiddenDescendantWithin(svg, refEl, getStyle, rootVisibilityHidden)) continue;
    if (hasNonEmptyText(svg.getAttribute('aria-label'))) return 'present';
    const svgTitle = svg.querySelector('title');
    if (
      svgTitle &&
      !isHiddenDescendantWithin(svgTitle, refEl, getStyle, rootVisibilityHidden) &&
      hasNonEmptyText(svgTitle.textContent)
    ) {
      return 'present';
    }
  }
  if (hasNonEmptyText(refEl.getAttribute('title'))) return 'present';
  return textState === 'unknown' ? 'unknown' : 'empty';
}

/**
 * Verifies that an icon-only control actually renders a graphic/icon primitive
 * (`<svg>`, `<img>`, `<canvas>`, `<picture>`, CSS `background-image`, or painted pseudo-element)
 * rather than being an empty textless placeholder `<button></button>`.
 */
export function hasRenderedIconGraphic(
  el: HTMLElement,
  hasGraphicHint: boolean,
  getStyle: (target: Element, pseudo?: '::before' | '::after') => CSSStyleDeclaration,
): boolean {
  if (hasGraphicHint) return true;
  if (el.querySelector('svg, img, canvas, picture')) return true;
  const st = getStyle(el);
  if (st.backgroundImage && st.backgroundImage !== 'none') return true;
  const before = getStyle(el, '::before').content;
  if (before && before !== 'none' && before !== 'normal' && before !== '""' && before !== "''") {
    return true;
  }
  const after = getStyle(el, '::after').content;
  if (after && after !== 'none' && after !== 'normal' && after !== '""' && after !== "''") {
    return true;
  }
  return false;
}

/**
 * Computes W3C AccName tri-state presence (`'present' | 'empty' | 'unknown'`) for a control
 * without ever exporting raw accessible-name text or relying on visual `atom.label`.
 *
 * Follows W3C AccName precedence:
 * 1. `aria-labelledby` (including referenced `display:none` / `hidden` elements)
 * 2. `aria-label`
 * 3. Associated `<label>` (`labels` / wrapping `<label>`)
 * 4. Direct visible text / input button `value`
 * 5. Descendant `<img alt>` / `<svg><title>` / `<svg aria-label>`
 * 6. Fallback `title` attribute
 */
export function resolveAccessibleNameState(
  el: HTMLElement,
  rawText: string,
  isDisabled: boolean,
  getStyle?: StyleGetter,
): AccessibleNameState {
  if (isDisabled) return 'unknown';
  if (el.getAttribute('aria-hidden') === 'true') return 'unknown';
  const role = el.getAttribute('role')?.trim().toLowerCase();
  if (role === 'presentation' || role === 'none') return 'unknown';
  if (el.closest('[inert]')) return 'unknown';

  // 1. aria-labelledby (traverses referenced hidden/display:none nodes per W3C AccName;
  // falls through to aria-label & subsequent steps if the combined referenced name trims empty,
  // and conservatively yields 'unknown' if bounded ref-subtree traversal hit node/depth budget)
  let labelledByUnknown = false;
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy && labelledBy.trim().length > 0) {
    const root = getQueryRoot(el);
    const allIds = labelledBy.trim().split(/\s+/);
    if (allIds.length > MAX_LABELLED_BY_IDS) labelledByUnknown = true;
    const ids = allIds.slice(0, MAX_LABELLED_BY_IDS);
    for (let i = 0; i < ids.length; i++) {
      const refEl = root.getElementById(ids[i]);
      if (!refEl) continue;
      const state = resolveReferencedNameState(refEl, getStyle);
      if (state === 'present') return 'present';
      if (state === 'unknown') labelledByUnknown = true;
    }
  }

  // 2. aria-label
  if (hasNonEmptyText(el.getAttribute('aria-label'))) {
    return 'present';
  }

  // 3. Associated <label>
  const labels = (el as HTMLInputElement).labels;
  if (labels && labels.length > 0) {
    for (let i = 0; i < Math.min(labels.length, MAX_LABELLED_BY_IDS); i++) {
      if (hasNonEmptyText(labels[i]?.textContent)) return 'present';
    }
  }
  const wrappingLabel = el.closest('label');
  if (wrappingLabel && hasNonEmptyText(wrappingLabel.textContent)) {
    return 'present';
  }

  // 4. Direct visible text or button input value
  if (hasNonEmptyText(rawText)) {
    return 'present';
  }
  if (el.tagName === 'INPUT') {
    const inputType = (el.getAttribute('type') ?? '').toLowerCase();
    if (inputType === 'button' || inputType === 'submit' || inputType === 'reset') {
      if (hasNonEmptyText((el as HTMLInputElement).value)) return 'present';
    }
  }

  // 5a. Descendant <img alt> (excluding aria-hidden="true" subtrees per W3C AccName / Chromium AX)
  const imgs = el.querySelectorAll('img[alt]');
  for (let i = 0; i < Math.min(imgs.length, MAX_DESCENDANT_MEDIA_SCAN); i++) {
    if (isAriaHiddenWithin(imgs[i], el)) continue;
    if (hasNonEmptyText(imgs[i].getAttribute('alt'))) return 'present';
  }

  // 5b. Descendant <svg><title> or <svg aria-label> (excluding aria-hidden="true" subtrees)
  const svgs = el.querySelectorAll('svg');
  for (let i = 0; i < Math.min(svgs.length, MAX_DESCENDANT_MEDIA_SCAN); i++) {
    const svg = svgs[i];
    if (isAriaHiddenWithin(svg, el)) continue;
    if (hasNonEmptyText(svg.getAttribute('aria-label'))) return 'present';
    const svgTitle = svg.querySelector('title');
    if (svgTitle && !isAriaHiddenWithin(svgTitle, el) && hasNonEmptyText(svgTitle.textContent)) {
      return 'present';
    }
  }

  // 6. Fallback `title` attribute
  if (hasNonEmptyText(el.getAttribute('title'))) {
    return 'present';
  }

  return labelledByUnknown ? 'unknown' : 'empty';
}
