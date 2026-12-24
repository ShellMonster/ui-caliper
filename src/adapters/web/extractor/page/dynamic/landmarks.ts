import { getRealmWindow, round2, toBoxRect } from '../../../page-shared/realm.js';
import { createElementReadCache, type ElementReadCache } from '../../../page-shared/rect-style.js';
import { buildSelector } from '../../../page-shared/selectors.js';
import type {
  DynamicLandmarkEntry,
  DynamicLandmarkSnapshot,
} from '../../wire/dynamic/decode.js';
import {
  MAX_LANDMARK_ROLE_LEN,
  MAX_LANDMARK_TAG_LEN,
  MAX_LANDMARKS,
  MAX_STYLE_SELECTOR_LEN,
} from '../../wire/limits.js';

const LANDMARK_SELECTOR = [
  'header',
  'nav',
  'main',
  'aside',
  'footer',
  '[role="banner"]',
  '[role="navigation"]',
  '[role="main"]',
  '[role="complementary"]',
  '[role="contentinfo"]',
].join(',');

function isInsideOpenOverlay(el: Element): boolean {
  let cur: Element | null = el;
  while (cur) {
    const tag = cur.tagName;
    const role = cur.getAttribute('role');
    if (
      (tag === 'DIALOG' && cur.hasAttribute('open')) ||
      role === 'dialog' ||
      role === 'alertdialog'
    ) {
      return true;
    }
    try {
      if (cur.matches(':popover-open')) return true;
    } catch {
      // Older engine without :popover-open
    }
    cur = cur.parentElement;
  }
  return false;
}

function resolveLandmarkRole(el: Element): string {
  const explicit = el.getAttribute('role')?.trim().toLowerCase();
  if (explicit) return explicit;
  switch (el.tagName.toLowerCase()) {
    case 'header':
      return 'banner';
    case 'nav':
      return 'navigation';
    case 'main':
      return 'main';
    case 'aside':
      return 'complementary';
    case 'footer':
      return 'contentinfo';
    default:
      return 'region';
  }
}

/**
 * Captures a read-only base-layer landmark geometry snapshot for `overlay-scroll-lock-shift`
 * and cross-breakpoint tracking. Excludes active overlays/dialogs.
 */
export function collectLandmarksInBrowser(
  doc: Document,
  options: {
    readonly maxLandmarks?: number;
    readonly cache?: ElementReadCache;
  } = {},
): DynamicLandmarkSnapshot {
  const win = getRealmWindow(doc.documentElement);
  const cache = options.cache ?? createElementReadCache(win);
  const maxLandmarks = Math.max(
    1,
    Math.min(MAX_LANDMARKS, Math.floor(options.maxLandmarks ?? MAX_LANDMARKS)),
  );

  const docEl = doc.documentElement;
  const bodyEl = doc.body;
  const rootStyle = docEl ? cache.getStyle(docEl) : undefined;
  const bodyStyle = bodyEl ? cache.getStyle(bodyEl) : undefined;

  const innerWidth =
    typeof win.innerWidth === 'number' && Number.isFinite(win.innerWidth) ? round2(win.innerWidth) : 0;
  const innerHeight =
    typeof win.innerHeight === 'number' && Number.isFinite(win.innerHeight) ? round2(win.innerHeight) : 0;
  const clientWidth =
    docEl && typeof docEl.clientWidth === 'number' && Number.isFinite(docEl.clientWidth)
      ? round2(docEl.clientWidth)
      : innerWidth;
  const scrollX =
    typeof win.scrollX === 'number' && Number.isFinite(win.scrollX) ? round2(win.scrollX) : 0;
  const scrollY =
    typeof win.scrollY === 'number' && Number.isFinite(win.scrollY) ? round2(win.scrollY) : 0;

  const landmarks: DynamicLandmarkEntry[] = [];
  const seen = new Set<Element>();
  let truncated = false;

  const candidates: Element[] = [];
  if (typeof doc.querySelectorAll === 'function') {
    const matched = doc.querySelectorAll(LANDMARK_SELECTOR);
    for (let i = 0; i < matched.length; i++) {
      candidates.push(matched[i]);
    }
    // Fallback to direct visible children of body when semantic landmarks are sparse
    if (candidates.length < 2 && bodyEl && bodyEl.children) {
      for (let i = 0; i < bodyEl.children.length && candidates.length < maxLandmarks; i++) {
        candidates.push(bodyEl.children[i]);
      }
    }
  }

  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    if (!el || seen.has(el)) continue;
    if (isInsideOpenOverlay(el)) continue;

    const style = cache.getStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      continue;
    }

    const rawRect = cache.getRect(el);
    if (rawRect.width < 16 || rawRect.height < 16) continue;

    if (landmarks.length >= maxLandmarks) {
      truncated = true;
      break;
    }

    seen.add(el);
    let selector = buildSelector(el);
    if (selector.length > MAX_STYLE_SELECTOR_LEN) {
      truncated = true;
      const suffix = `#L${landmarks.length}`;
      selector = `${selector.slice(0, MAX_STYLE_SELECTOR_LEN - suffix.length)}${suffix}`;
    }
    let role = resolveLandmarkRole(el);
    if (role.length > MAX_LANDMARK_ROLE_LEN) {
      truncated = true;
      role = role.slice(0, MAX_LANDMARK_ROLE_LEN);
    }
    let tag = el.tagName.toLowerCase();
    if (tag.length > MAX_LANDMARK_TAG_LEN) {
      truncated = true;
      tag = tag.slice(0, MAX_LANDMARK_TAG_LEN);
    }
    landmarks.push({
      selector,
      role,
      tag,
      position: (style.position || 'static').trim(),
      rect: toBoxRect(rawRect),
    });
  }

  const direction = rootStyle?.direction === 'rtl' ? 'rtl' : 'ltr';

  return {
    innerWidth,
    innerHeight,
    clientWidth,
    scrollbarWidthPx: round2(Math.max(0, innerWidth - clientWidth)),
    scrollX,
    scrollY,
    direction,
    rootScrollbarGutter: (rootStyle?.getPropertyValue?.('scrollbar-gutter') ?? '').trim(),
    rootOverflowY: (rootStyle?.overflowY ?? '').trim(),
    bodyOverflowY: (bodyStyle?.overflowY ?? '').trim(),
    landmarks,
    truncated,
  };
}
