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

const MAX_REF_TEXT_NODES = 64;
const MAX_REF_TEXT_DEPTH = 12;

function hasNonEmptyVisibleRefText(rootEl: Element): boolean {
  let visited = 0;
  const walk = (node: Node, depth: number): boolean => {
    if (visited >= MAX_REF_TEXT_NODES || depth > MAX_REF_TEXT_DEPTH) return false;
    visited++;
    if (node.nodeType === 3) {
      return hasNonEmptyText(node.nodeValue);
    }
    if (node.nodeType !== 1) return false;
    const el = node as Element;
    if (depth > 0 && el.getAttribute('aria-hidden') === 'true') return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'noscript') return false;
    if (depth > 0 && hasNonEmptyText(el.getAttribute('aria-label'))) return true;
    const children = el.childNodes;
    for (let i = 0; i < children.length; i++) {
      if (walk(children[i], depth + 1)) return true;
    }
    return false;
  };
  return walk(rootEl, 0);
}

function hasNonEmptyReferencedName(refEl: Element): boolean {
  if (hasNonEmptyText(refEl.getAttribute('aria-label'))) return true;
  if (hasNonEmptyVisibleRefText(refEl)) return true;
  const imgs = refEl.querySelectorAll('img[alt]');
  for (let i = 0; i < Math.min(imgs.length, MAX_DESCENDANT_MEDIA_SCAN); i++) {
    if (isAriaHiddenWithin(imgs[i], refEl)) continue;
    if (hasNonEmptyText(imgs[i].getAttribute('alt'))) return true;
  }
  const svgs = refEl.querySelectorAll('svg');
  for (let i = 0; i < Math.min(svgs.length, MAX_DESCENDANT_MEDIA_SCAN); i++) {
    const svg = svgs[i];
    if (isAriaHiddenWithin(svg, refEl)) continue;
    if (hasNonEmptyText(svg.getAttribute('aria-label'))) return true;
    const svgTitle = svg.querySelector('title');
    if (svgTitle && !isAriaHiddenWithin(svgTitle, refEl) && hasNonEmptyText(svgTitle.textContent)) {
      return true;
    }
  }
  if (hasNonEmptyText(refEl.getAttribute('title'))) return true;
  return false;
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
): AccessibleNameState {
  if (isDisabled) return 'unknown';
  if (el.getAttribute('aria-hidden') === 'true') return 'unknown';
  const role = el.getAttribute('role')?.trim().toLowerCase();
  if (role === 'presentation' || role === 'none') return 'unknown';
  if (el.closest('[inert]')) return 'unknown';

  // 1. aria-labelledby (traverses referenced hidden/display:none nodes per W3C AccName;
  // falls through to aria-label & subsequent steps if the combined referenced name trims empty)
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy && labelledBy.trim().length > 0) {
    const root = getQueryRoot(el);
    const ids = labelledBy.trim().split(/\s+/).slice(0, MAX_LABELLED_BY_IDS);
    for (let i = 0; i < ids.length; i++) {
      const refEl = root.getElementById(ids[i]);
      if (refEl && hasNonEmptyReferencedName(refEl)) {
        return 'present';
      }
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

  return 'empty';
}
