import type { LayerKind } from '../../../../core/types/base.js';
import { inTopLayer, resolveVisibleSurface } from '../../page-shared/clip.js';
import { isTransparentRgbaBg } from '../../page-shared/paint.js';
import type { ScrimCandidate } from '../../shields/types.js';
import type { DiscoveredInitialOverlay, LayerProbeCommand } from '../types.js';

type InitialOverlayCmd = Extract<LayerProbeCommand, { readonly op: 'discover-initial-overlays' }>;

export function discoverInitialOverlays(
  cmd: InitialOverlayCmd,
  vw: number,
  vh: number,
): DiscoveredInitialOverlay[] {
  const OVERLAY_SEL = [
    'dialog[open]:not([data-toast-item])',
    '[popover]:popover-open:not(:has([role="menu"], [role="listbox"]))',
    '[role="dialog"]:not([data-toast-item])',
    '[role="alertdialog"]:not([data-toast-item])',
    '[data-drawer-stack-layer="true"]',
    '[role="listbox"]',
    '[role="menu"]',
  ].join(', ');

  const visible = Array.from(
    document.querySelectorAll<HTMLElement>(cmd.recheck?.selector ?? OVERLAY_SEL),
  )
    .filter((el) => {
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
      if (el.closest('[hidden], [aria-hidden="true"], [data-layout-ignore]')) return false;
      const s = window.getComputedStyle(el);
      if (s.display === 'none' || s.visibility === 'hidden') return false;
      let opacity = 1;
      for (let node: HTMLElement | null = el; node; node = node.parentElement) {
        opacity *= Number.parseFloat(window.getComputedStyle(node).opacity);
        if (opacity < 0.05) return false;
        if (inTopLayer(node)) break;
      }
      const r = el.getBoundingClientRect();
      return r.width >= 20 && r.height >= 16;
    })
    .sort((a, b) => {
      const za = Number.parseInt(window.getComputedStyle(a).zIndex, 10) || 0;
      const zb = Number.parseInt(window.getComputedStyle(b).zIndex, 10) || 0;
      return za - zb;
    });

  if (cmd.recheck) {
    const current =
      visible[0] &&
      resolveVisibleSurface(visible[0], false, { requireViewportIntersection: true, vw, vh });
    return current ? [{ ...cmd.recheck, surfaceRect: current.rect }] : [];
  }

  const inferKind = (el: HTMLElement): LayerKind => {
    const role = (el.getAttribute('role') ?? '').toLowerCase();
    if (role === 'listbox') return 'dropdown';
    if (role === 'menu') return 'menu';
    if (el.hasAttribute('data-drawer-stack-layer')) return 'drawer';
    const cls = typeof el.className === 'string' ? el.className : '';
    if (/drawer/i.test(cls)) return 'drawer';
    if (/sheet/i.test(cls)) return 'sheet';
    if (role === 'dialog' || role === 'alertdialog' || el.tagName === 'DIALOG') return 'dialog';
    return 'popover';
  };

  const expandedIds = new Set<string>();
  const expandedLabels = new Set<string>();
  for (const trigger of document.querySelectorAll('[aria-expanded="true"]')) {
    for (const id of (trigger.getAttribute('aria-controls') ?? '').split(/\s+/)) {
      if (id) expandedIds.add(id);
    }
    if (
      trigger.id &&
      trigger.matches(
        '[aria-haspopup="menu"], [aria-haspopup="true"], [aria-haspopup="listbox"], [role="combobox"]',
      )
    ) {
      expandedLabels.add(trigger.id);
    }
  }
  const popupContext = [
    '[popover]:popover-open',
    '[data-state="open"]',
    '[data-popup-open="true"]',
    '[data-floating-popup="true"]',
    '[data-radix-popper-content-wrapper]',
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[data-drawer-stack-layer="true"]',
  ].join(', ');
  const isPopupList = (el: HTMLElement): boolean => {
    let positioned = false;
    let positionedSubmenu = false;
    for (
      let node: HTMLElement | null = el;
      node && node !== document.body;
      node = node.parentElement
    ) {
      if (expandedIds.has(node.id) || node.matches(popupContext)) return true;
      const labels = node.getAttribute('aria-labelledby');
      if (labels && labels.split(/\s+/).some((id) => expandedLabels.has(id))) return true;
      if (node.matches('nav, [role="navigation"]')) {
        return positionedSubmenu;
      }
      if (positioned && node.matches('[role="menubar"], [role="menuitem"], [role="menu"]')) {
        positionedSubmenu = true;
      }
      if (node.matches('aside, main, header, footer, [role="complementary"]')) break;
      const pos = window.getComputedStyle(node).position;
      if (pos === 'fixed' || pos === 'absolute') positioned = true;
    }
    if (positioned) return true;
    const parent = el.parentElement;
    return Boolean(
      parent?.matches('aside, [role="complementary"]') &&
        window.getComputedStyle(parent).position === 'static' &&
        el.querySelector(':scope > [role="menuitem"]') &&
        !el.querySelector('a[href], [aria-current], [role="link"]'),
    );
  };
  const paintsBackground = (style: CSSStyleDeclaration): boolean => {
    if (!isTransparentRgbaBg(style.backgroundColor)) return true;
    const image = style.backgroundImage;
    if (/^none(?:,\s*none)*$/.test(image)) return false;
    const gradient = image.match(/^(?:repeating-)?(?:linear|radial|conic)-gradient\((.*)\)$/);
    if (!gradient) return true;
    let stops = 0;
    const geometry = gradient[1].replace(/rgba\(\d+, \d+, \d+, 0\)/g, () => {
      stops++;
      return ' ';
    });
    return (
      stops < 2 ||
      geometry
        .split(/[\s,]+/)
        .some(
          (token) =>
            token &&
            !/^(?:to|from|at|left|right|top|bottom|center|circle|ellipse|(?:closest|farthest)-(?:side|corner))$/.test(
              token,
            ) &&
            !/^[+-]?\d+(?:\.\d+)?(?:%|px|deg|rad|grad|turn)?$/.test(token),
        )
    );
  };

  const scrims: ScrimCandidate[] = [];
  (window as Window & { __lrpScrims?: ScrimCandidate[] }).__lrpScrims = scrims;
  const checkedPseudoHosts = new WeakSet<Element>();
  const collectPseudoBackdrops = (host: Element): void => {
    if (checkedPseudoHosts.has(host) || scrims.length > 32) return;
    checkedPseudoHosts.add(host);
    for (const pseudo of ['::before', '::after']) {
      const s = getComputedStyle(host, pseudo);
      if (
        s.content === 'none' ||
        s.content === 'normal' ||
        s.display === 'none' ||
        s.position !== 'fixed' ||
        s.visibility !== 'visible' ||
        s.opacity === '0' ||
        s.transform !== 'none' ||
        s.translate !== 'none' ||
        s.scale !== 'none' ||
        !paintsBackground(s)
      ) {
        continue;
      }
      const px = (value: string) => (value.endsWith('px') ? Number.parseFloat(value) : NaN);
      const x = px(s.left) + px(s.marginLeft);
      const y = px(s.top) + px(s.marginTop);
      const bounds = new DOMRect(x, y, px(s.width), px(s.height));
      if (
        Math.min(bounds.right, vw) - Math.max(x, 0) >= vw * 0.85 &&
        Math.min(bounds.bottom, vh) - Math.max(y, 0) >= vh * 0.85 &&
        (getComputedStyle(host).display === 'contents' ||
          host.checkVisibility({ opacityProperty: true }))
      ) {
        scrims.push({ mask: host, pseudo, bounds });
      }
    }
  };
  const isBackdrop = (node: Element): boolean => {
    const style = getComputedStyle(node);
    if (
      (style.position !== 'fixed' && style.position !== 'absolute') ||
      style.visibility !== 'visible' ||
      style.opacity === '0' ||
      !paintsBackground(style)
    ) {
      return false;
    }
    const r = node.getBoundingClientRect();
    return (
      Math.min(r.right, vw) - Math.max(r.left, 0) >= vw * 0.85 &&
      Math.min(r.bottom, vh) - Math.max(r.top, 0) >= vh * 0.85
    );
  };
  const checkedHosts = new WeakSet<Element>();
  const hasBackdrop = (surface: HTMLElement): boolean => {
    let parent = surface.parentElement;
    for (let depth = 0; parent && depth < 3; depth++, parent = parent.parentElement) {
      if (parent.childElementCount > 256) return true;
      if (!checkedHosts.has(parent)) {
        checkedHosts.add(parent);
        collectPseudoBackdrops(parent);
        for (const child of parent.children) {
          if (scrims.length > 32) break;
          if (child.matches(OVERLAY_SEL)) continue;
          collectPseudoBackdrops(child);
          if (isBackdrop(child)) scrims.push({ mask: child });
        }
      }
      if (parent === document.body || parent === document.documentElement) break;
      if (isBackdrop(parent)) return true;
    }
    return false;
  };

  document
    .querySelectorAll(
      '[data-lrp-initial-overlay-idx], [data-lrp-overlay-shell], [data-lrp-inline-list]',
    )
    .forEach((node) => {
      node.removeAttribute('data-lrp-initial-overlay-idx');
      node.removeAttribute('data-lrp-overlay-shell');
      node.removeAttribute('data-lrp-inline-list');
    });

  const out: DiscoveredInitialOverlay[] = [];
  const seenSurfaceEls = new Set<Element>();
  let markerIdx = 0;
  for (let i = 0; i < visible.length; i++) {
    const el = visible[i];
    const kind = inferKind(el);
    const inline = (kind === 'menu' || kind === 'dropdown') && !isPopupList(el);
    const resolvedSurf = resolveVisibleSurface(
      el,
      !inline && (kind === 'dropdown' || kind === 'menu' || kind === 'popover'),
      { requireViewportIntersection: true, vw, vh },
    );
    if (!resolvedSurf) continue;
    if (inline) {
      el.setAttribute('data-lrp-inline-list', '1');
      continue;
    }
    if (seenSurfaceEls.has(resolvedSurf.surfaceEl)) continue;
    seenSurfaceEls.add(resolvedSurf.surfaceEl);
    const backdrop =
      hasBackdrop(resolvedSurf.surfaceEl) ||
      el.matches(':modal') ||
      el.getAttribute('aria-modal') === 'true';
    resolvedSurf.surfaceEl.setAttribute('data-lrp-overlay-shell', backdrop ? 'backdrop' : '1');
    if (out.length >= cmd.maxOverlays) continue;
    const idx = markerIdx++;
    resolvedSurf.surfaceEl.setAttribute('data-lrp-initial-overlay-idx', String(idx));
    const ariaLabel = (el.getAttribute('aria-label') ?? '').trim();
    const labelledBy = (el.getAttribute('aria-labelledby') ?? '').trim();
    const labelledText = labelledBy
      ? (document.getElementById(labelledBy.split(/\s+/)[0])?.textContent ?? '')
          .replace(/\s+/g, ' ')
          .trim()
      : '';
    const headingText = (el.querySelector('h1, h2, h3, [role="heading"]')?.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    const label = (ariaLabel || labelledText || headingText || kind).slice(0, 40);
    const parsedZ = Number.parseInt(window.getComputedStyle(resolvedSurf.surfaceEl).zIndex, 10);
    const parentZ = resolvedSurf.surfaceEl.parentElement
      ? Number.parseInt(window.getComputedStyle(resolvedSurf.surfaceEl.parentElement).zIndex, 10)
      : Number.NaN;
    const effectiveZ = Number.isFinite(parsedZ)
      ? parsedZ
      : Number.isFinite(parentZ)
        ? parentZ
        : undefined;
    out.push({
      selector: `[data-lrp-initial-overlay-idx="${idx}"]`,
      surfaceRect: resolvedSurf.rect,
      zIndex: effectiveZ,
      kind,
      label,
    });
  }
  return out;
}
