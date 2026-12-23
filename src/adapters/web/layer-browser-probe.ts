import type { LayerKind } from '../../core/types/base.js';
import type { BoxRect } from '../../core/types/bounds.js';
import type { ScrimCandidate } from './pixel-shields.js';

export interface DiscoveredInitialOverlay {
  readonly selector: string;
  readonly surfaceRect: BoxRect;
  readonly zIndex?: number;
  readonly kind: LayerKind;
  readonly label: string;
}

export interface DiscoveredLayerTrigger {
  readonly clickSelector: string;
  readonly displaySelector: string;
  readonly visitKey: string;
  readonly label: string;
  readonly kind: LayerKind;
  readonly triggerRect: BoxRect;
}

export interface LocatedLayerSurface {
  readonly found: boolean;
  readonly surfaceSelector?: string;
  readonly surfaceRect?: BoxRect;
  readonly triggerRect?: BoxRect;
  readonly zIndex?: number;
  readonly detectedKind?: LayerKind;
  readonly alignedWithTriggerItem?: boolean;
}

// Kept in the current document by a Playwright handle. Cloned attributes and
// changes in traversal order cannot transfer a group's identity to another node.
export interface TabProbe {
  nodes?: Map<Element, number>;
  original?: {
    group: Element;
    key: string;
    tab: Element;
    trigger: Element;
    tabKey: string;
    triggerKey: string;
  };
  restoreTarget?: Element;
}

export interface LayerStateSnapshot {
  readonly url: string;
  readonly selection: string;
  readonly ambiguous: boolean;
  readonly controls: string;
  readonly surfaces: string;
  readonly canRestore: boolean;
  readonly triggerFocused: boolean;
}

export type LayerProbeCommand =
  | {
      readonly op: 'discover-initial-overlays';
      readonly maxOverlays: number;
      readonly recheck?: DiscoveredInitialOverlay;
    }
  | {
      readonly op: 'discover-safe-triggers';
      readonly maxTriggers: number;
      readonly scopeSelector?: string | null;
      readonly excludeSelectors: readonly string[];
      readonly alreadyVisitedKeys: readonly string[];
      readonly uidPrefix: string;
    }
  | {
      readonly op: 'mark-preexisting';
      readonly triggerSelector: string;
      readonly depth: number;
    }
  | {
      readonly op: 'locate-surface';
      readonly triggerSelector: string;
      readonly explicitSurfaceSelector?: string;
      readonly expectedKind: LayerKind;
      readonly depth: number;
    }
  | {
      readonly op: 'read-state';
      readonly explicit: readonly string[];
      readonly tabTrigger?: string;
      readonly probe?: TabProbe;
    }
  | {
      readonly op: 'is-surface-visible';
      readonly surfaceSelector: string;
    }
  | {
      readonly op: 'cleanup';
      readonly depth?: number;
      readonly clearAll?: boolean;
    };

/**
 * Single-entry strictly self-contained browser probe for multi-layer exploration.
 *
 * All 7 browser probe operations live inside this single serializable function so they share
 * ONE `resolveVisualTriggerRect` (height <= 72), ONE `resolveVisibleSurface` (offsetParent-aware
 * Portal-safe clipping), and ONE `normalizeDynamicId` with zero external module closures.
 */
export function runLayerBrowserProbe(cmd: LayerProbeCommand): unknown {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const toBox = (r: DOMRect): BoxRect => ({
    left: round2(r.left),
    top: round2(r.top),
    right: round2(r.right),
    bottom: round2(r.bottom),
    width: round2(r.width),
    height: round2(r.height),
    midX: round2(r.left + r.width / 2),
    midY: round2(r.top + r.height / 2),
  });

  const isTransparentBg = (bg: string): boolean => {
    if (!bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)') return true;
    const m = bg.match(
      /rgba?\(\s*[\d.]+\s*[,\s]\s*[\d.]+\s*[,\s]\s*[\d.]+(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i,
    );
    if (!m || m[1] === undefined) return false;
    const a = m[1].endsWith('%') ? Number.parseFloat(m[1]) / 100 : Number.parseFloat(m[1]);
    return Number.isFinite(a) && a < 0.02;
  };

  const hasVisualChrome = (node: HTMLElement): boolean => {
    const ns = window.getComputedStyle(node);
    const hasBorder =
      ((Number.parseFloat(ns.borderTopWidth) || 0) >= 0.5 && ns.borderTopStyle !== 'none') ||
      ((Number.parseFloat(ns.borderBottomWidth) || 0) >= 0.5 && ns.borderBottomStyle !== 'none') ||
      ((Number.parseFloat(ns.borderLeftWidth) || 0) >= 0.5 && ns.borderLeftStyle !== 'none') ||
      ((Number.parseFloat(ns.borderRightWidth) || 0) >= 0.5 && ns.borderRightStyle !== 'none');
    const hasShadow = ns.boxShadow !== 'none' && ns.boxShadow.length > 4;
    return !isTransparentBg(ns.backgroundColor) || hasBorder || hasShadow;
  };

  const inTopLayer = (node: HTMLElement): boolean => node.matches(':modal, :popover-open');
  const clippingParent = (node: HTMLElement): HTMLElement | null => {
    if (inTopLayer(node)) return null;
    const pos = window.getComputedStyle(node).position;
    // Chromium resolves the containing block, including transformed fixed ancestors.
    // Intervening DOM parents can affect opacity but cannot clip out-of-flow boxes.
    return pos === 'fixed' || pos === 'absolute'
      ? (node.offsetParent as HTMLElement | null)
      : node.parentElement;
  };

  const intersectsViewport = (left: number, top: number, right: number, bottom: number): boolean =>
    Math.min(right, vw) > Math.max(left, 0) && Math.min(bottom, vh) > Math.max(top, 0);

  // Unified ephemeral framework ID normalizer shared by trigger discovery and layer state tracking.
  const normalizeDynamicId = (value: string | null): string | null => {
    if (!value) return value;
    return value
      .replace(/:r[0-9a-z]+:/gi, ':r<id>:')
      .replace(/(^|[-_:#])([a-z0-9]{7,12})(?=$|[-_:.#[\]])/gi, (full, sep, token) =>
        (/[a-z]/i.test(token) && /\d/.test(token)) ||
        (token.length >= 8 && /^[a-z]+$/.test(token) && /[bcdfghjklmnpqrstvwxz]{4,}/.test(token))
          ? `${sep}<dyn-id>`
          : full,
      );
  };

  // Single-source visual trigger shell climber (aligned with dom-extractor.ts height <= 72).
  const resolveVisualTriggerRect = (trigEl: HTMLElement): DOMRect => {
    const r = trigEl.getBoundingClientRect();
    const st = window.getComputedStyle(trigEl);
    const hasBorder =
      (Number.parseFloat(st.borderTopWidth) || 0) >= 0.5 &&
      (Number.parseFloat(st.borderBottomWidth) || 0) >= 0.5 &&
      st.borderTopStyle !== 'none' &&
      st.borderBottomStyle !== 'none';
    const hasBg = !isTransparentBg(st.backgroundColor);
    const isEmbeddedCompactListboxTrigger =
      trigEl.tagName === 'BUTTON' &&
      r.width <= 32 &&
      (trigEl.getAttribute('aria-haspopup') ?? '').toLowerCase() === 'listbox';
    if (
      hasBorder ||
      hasBg ||
      (trigEl.tagName !== 'INPUT' &&
        trigEl.getAttribute('role') !== 'combobox' &&
        !isEmbeddedCompactListboxTrigger)
    ) {
      return r;
    }
    let anc = trigEl.parentElement;
    let depth = 0;
    while (anc && anc !== document.body && anc !== document.documentElement && depth < 3) {
      depth++;
      const tag = anc.tagName;
      if (
        tag === 'FORM' ||
        tag === 'SECTION' ||
        tag === 'MAIN' ||
        tag === 'ARTICLE' ||
        tag === 'TD' ||
        tag === 'TH' ||
        tag === 'NAV' ||
        tag === 'HEADER' ||
        tag === 'ASIDE' ||
        tag === 'FOOTER' ||
        tag === 'TABLE'
      ) {
        break;
      }
      const ps = window.getComputedStyle(anc);
      const pr = anc.getBoundingClientRect();
      const ancHasBorder =
        ((Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 && ps.borderTopStyle !== 'none') ||
        ((Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 && ps.borderBottomStyle !== 'none');
      const ancHasFourBorders =
        (Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 &&
        ps.borderTopStyle !== 'none' &&
        (Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 &&
        ps.borderBottomStyle !== 'none' &&
        (Number.parseFloat(ps.borderLeftWidth) || 0) >= 0.5 &&
        ps.borderLeftStyle !== 'none' &&
        (Number.parseFloat(ps.borderRightWidth) || 0) >= 0.5 &&
        ps.borderRightStyle !== 'none';
      const ancHasBg = !isTransparentBg(ps.backgroundColor);
      const ancHasShadow = ps.boxShadow !== 'none' && ps.boxShadow.length > 4;
      if (
        (ancHasBorder || ancHasBg || ancHasShadow) &&
        pr.height >= 24 &&
        pr.height <= 72 &&
        pr.width >= r.width &&
        r.left >= pr.left - 2 &&
        r.right <= pr.right + 2 &&
        r.top >= pr.top - 2 &&
        r.bottom <= pr.bottom + 2
      ) {
        const hasBlockContent = Boolean(
          anc.querySelector('table, h1, h2, h3, nav, ul, ol, label, p, fieldset'),
        );
        const nestedActionControls = Array.from(
          anc.querySelectorAll<HTMLElement>('button, a, [role="button"], [role="tab"]'),
        );
        const hasWideButton = nestedActionControls.some((b) => {
          if (b === trigEl || b.hidden || b.getAttribute('aria-hidden') === 'true') return false;
          const bs = window.getComputedStyle(b);
          if (bs.display === 'none' || bs.visibility === 'hidden') return false;
          return b.getBoundingClientRect().width > 32;
        });
        const visibleInputs = Array.from(
          anc.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])'),
        ).filter((inp) => {
          if (inp.hidden || inp.getAttribute('aria-hidden') === 'true') return false;
          const is = window.getComputedStyle(inp);
          return is.display !== 'none' && is.visibility !== 'hidden';
        });
        let hasExternalLabelText = false;
        if (!hasBlockContent && !hasWideButton && visibleInputs.length === 1) {
          const desc = anc.querySelectorAll<HTMLElement>('*');
          const cap = Math.min(desc.length, 32);
          for (let di = 0; di < cap; di++) {
            const node = desc[di];
            if (
              node === trigEl ||
              node.contains(trigEl) ||
              trigEl.contains(node) ||
              node.hidden ||
              node.getAttribute('aria-hidden') === 'true'
            ) {
              continue;
            }
            let directText = '';
            for (const cn of Array.from(node.childNodes)) {
              if (cn.nodeType === Node.TEXT_NODE && cn.textContent) {
                directText += cn.textContent;
              }
            }
            const trimmed = directText.replace(/\s+/g, ' ').trim();
            if (trimmed.length < 2 || !/[A-Za-z0-9\u4e00-\u9fff]/.test(trimmed)) continue;
            const ns = window.getComputedStyle(node);
            if (ns.display === 'none' || ns.visibility === 'hidden') continue;
            const nr = node.getBoundingClientRect();
            if (nr.width < 1 || nr.height < 1) continue;
            const separatedH =
              (nr.right <= r.left - 4 || nr.left >= r.right + 4) && nr.width >= 24;
            const separatedV = nr.bottom <= r.top - 2 || nr.top >= r.bottom + 2;
            if (separatedH || separatedV) {
              hasExternalLabelText = true;
              break;
            }
          }
        }
        if (
          !hasBlockContent &&
          !hasWideButton &&
          !hasExternalLabelText &&
          visibleInputs.length >= 1 &&
          visibleInputs.length <= 4
        ) {
          let minInpTop = Number.POSITIVE_INFINITY;
          let maxInpTop = Number.NEGATIVE_INFINITY;
          let sumInputWidths = 0;
          let allInputsBorderless = true;
          for (const inp of visibleInputs) {
            const is = window.getComputedStyle(inp);
            const ir = inp.getBoundingClientRect();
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
          if (allInputsBorderless) {
            if (visibleInputs.length === 1) {
              const singleWidthOk =
                pr.width <= Math.max(r.width * 2.5, r.width + 160) ||
                (r.width < 40 && ancHasFourBorders && pr.width <= Math.min(vw * 0.9, 960));
              if (singleWidthOk) return pr;
            } else if (
              pr.width <= 520 &&
              maxInpTop - minInpTop <= 6 &&
              pr.width <= Math.max(sumInputWidths * 1.8, sumInputWidths + 160)
            ) {
              return pr;
            }
          }
        }
      }
      anc = anc.parentElement;
    }
    return r;
  };

  // Single-source visible popup surface climber + containing-block (offsetParent) clipper.
  // Prevents position:fixed / Portal popups from being mis-clipped by unrelated overflow:hidden DOM ancestors.
  const resolveVisibleSurface = (
    el: HTMLElement,
    findPopupShell: boolean,
    opts: {
      readonly requireViewportIntersection: boolean;
      readonly triggerEl?: HTMLElement | null;
    },
  ): { surfaceEl: HTMLElement; rect: BoxRect } | null => {
    let surfaceEl = el;
    if (findPopupShell) {
      const STOP_TAGS = new Set([
        'BODY',
        'HTML',
        'MAIN',
        'SECTION',
        'ARTICLE',
        'FORM',
        'ASIDE',
        'NAV',
        'HEADER',
        'FOOTER',
        'TABLE',
        'UL',
        'OL',
      ]);
      let child = el;
      let anc = el.parentElement;
      let depth = 0;
      while (anc && depth < 4) {
        depth++;
        const pos = window.getComputedStyle(child).position;
        if (pos === 'fixed' || pos === 'absolute' || inTopLayer(child)) break;
        if (STOP_TAGS.has(anc.tagName)) break;
        if (anc.matches('[role="dialog"], [role="alertdialog"], dialog[open]')) break;
        if (opts.triggerEl && anc.contains(opts.triggerEl)) break;
        const pr = anc.getBoundingClientRect();
        if (pr.width < 16 || pr.height < 16) break;
        if (pr.width >= vw * 0.92 && pr.height >= vh * 0.92) break;
        if (anc.querySelector('main, nav, header, footer, table, [role="tablist"]')) break;
        const ps = window.getComputedStyle(anc);
        const curR = surfaceEl.getBoundingClientRect();
        const clipsY =
          /(auto|scroll|hidden|clip)/.test(ps.overflowY) && pr.height < curR.height - 2;
        const clipsX =
          /(auto|scroll|hidden|clip)/.test(ps.overflowX) && pr.width < curR.width - 2;
        const tightWidth = pr.width <= Math.max(curR.width + 64, curR.width * 1.35);
        if ((clipsY || clipsX) && tightWidth) {
          surfaceEl = anc;
          if (hasVisualChrome(anc)) break;
        } else if (
          !hasVisualChrome(surfaceEl) &&
          hasVisualChrome(anc) &&
          tightWidth &&
          pr.width >= curR.width - 2 &&
          pr.height <= curR.height + 100
        ) {
          const parentPos = anc.parentElement
            ? window.getComputedStyle(anc.parentElement).position
            : '';
          const isFloating =
            ps.position === 'fixed' ||
            ps.position === 'absolute' ||
            parentPos === 'fixed' ||
            parentPos === 'absolute' ||
            anc.hasAttribute('data-floating-popup') ||
            anc.hasAttribute('data-radix-popper-content-wrapper') ||
            anc.hasAttribute('data-popup-open') ||
            anc.hasAttribute('data-open');
          if (isFloating) {
            surfaceEl = anc;
            break;
          }
        }
        child = anc;
        anc = anc.parentElement;
      }
    }

    const baseR = surfaceEl.getBoundingClientRect();
    let visL = baseR.left;
    let visT = baseR.top;
    let visR = baseR.right;
    let visB = baseR.bottom;
    let clipAnc = clippingParent(surfaceEl);
    while (clipAnc && clipAnc !== document.body && clipAnc !== document.documentElement) {
      const cs = window.getComputedStyle(clipAnc);
      const clipsX = /(auto|scroll|hidden|clip)/.test(cs.overflowX);
      const clipsY = /(auto|scroll|hidden|clip)/.test(cs.overflowY);
      if ((clipsX || clipsY) && cs.display !== 'contents' && cs.display !== 'inline') {
        const cr = clipAnc.getBoundingClientRect();
        if (clipsX) {
          const scale = cr.width / (clipAnc.offsetWidth || 1);
          const left = cr.left + clipAnc.clientLeft * scale;
          visL = Math.max(visL, left);
          visR = Math.min(visR, left + clipAnc.clientWidth * scale);
        }
        if (clipsY) {
          const scale = cr.height / (clipAnc.offsetHeight || 1);
          const top = cr.top + clipAnc.clientTop * scale;
          visT = Math.max(visT, top);
          visB = Math.min(visB, top + clipAnc.clientHeight * scale);
        }
      }
      clipAnc = clippingParent(clipAnc);
    }

    if (opts.requireViewportIntersection) {
      if (!intersectsViewport(visL, visT, visR, visB)) return null;
      const w = visR - visL;
      const h = visB - visT;
      return {
        surfaceEl,
        rect: {
          left: round2(visL),
          top: round2(visT),
          right: round2(visR),
          bottom: round2(visB),
          width: round2(w),
          height: round2(h),
          midX: round2(visL + w / 2),
          midY: round2(visT + h / 2),
        },
      };
    }

    const rect: BoxRect =
      visR - visL >= 4 && visB - visT >= 4
        ? {
            left: round2(visL),
            top: round2(visT),
            right: round2(visR),
            bottom: round2(visB),
            width: round2(visR - visL),
            height: round2(visB - visT),
            midX: round2(visL + (visR - visL) / 2),
            midY: round2(visT + (visB - visT) / 2),
          }
        : toBox(baseR);
    return { surfaceEl, rect };
  };

  switch (cmd.op) {
    case 'discover-initial-overlays': {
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
          resolveVisibleSurface(visible[0], false, { requireViewportIntersection: true });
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
        if (!isTransparentBg(style.backgroundColor)) return true;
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
          { requireViewportIntersection: true },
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
          ? Number.parseInt(
              window.getComputedStyle(resolvedSurf.surfaceEl.parentElement).zIndex,
              10,
            )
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

    case 'discover-safe-triggers': {
      const DANGEROUS_RE =
        /(删除|移除|清空|销毁|归档|重置|确认|应用|保存|发布|发送|提交|支付|付款|结账|结算|下单|退出|登出|注销|\bdelete\b|\bremove\b|\bdestroy\b|\barchive\b|\breset\b|\bapply\b|\bconfirm\b|\bpublish\b|\bsave\b|\bsend\b|\bsubmit\b|\bpay\b|\bpayment\b|\bcheckout\b|\blog[\s_-]*out\b|\bsign[\s_-]*out\b|\bsignout\b)/i;

      const visitedSet = new Set<string>(cmd.alreadyVisitedKeys);
      const excludedEls = new Set<Element>();
      for (const sel of cmd.excludeSelectors) {
        try {
          const found = document.querySelector(sel);
          if (found) excludedEls.add(found);
        } catch {
          // ignore invalid user selector
        }
      }

      let scopeRoot: ParentNode = document;
      let scopeEl: HTMLElement | null = null;
      if (cmd.scopeSelector) {
        try {
          scopeEl = document.querySelector<HTMLElement>(cmd.scopeSelector);
        } catch {
          scopeEl = null;
        }
        if (!scopeEl) return [];
        scopeRoot = scopeEl;
      }

      const isVisible = (el: HTMLElement): boolean => {
        if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
        if (el.closest('[hidden], [aria-hidden="true"], [data-layout-ignore]')) return false;
        const s = window.getComputedStyle(el);
        if (
          s.display === 'none' ||
          s.visibility === 'hidden' ||
          s.pointerEvents === 'none' ||
          Number.parseFloat(s.opacity) < 0.05
        ) {
          return false;
        }
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) return false;
        let left = Math.max(0, r.left);
        let top = Math.max(0, r.top);
        let right = Math.min(vw, r.right);
        let bottom = Math.min(vh, r.bottom);
        if (right - left < 4 || bottom - top < 4) return false;
        let p = el.parentElement;
        while (p && p !== document.documentElement) {
          const ps = window.getComputedStyle(p);
          if (/(hidden|clip|auto|scroll)/.test(`${ps.overflowX} ${ps.overflowY}`)) {
            const pr = p.getBoundingClientRect();
            if (/(hidden|clip|auto|scroll)/.test(ps.overflowX)) {
              left = Math.max(left, pr.left);
              right = Math.min(right, pr.right);
            }
            if (/(hidden|clip|auto|scroll)/.test(ps.overflowY)) {
              top = Math.max(top, pr.top);
              bottom = Math.min(bottom, pr.bottom);
            }
            if (right - left < 4 || bottom - top < 4) return false;
          }
          p = p.parentElement;
        }
        return true;
      };

      const buildDisplaySelector = (el: HTMLElement): string => {
        const testId = el.getAttribute('data-testid');
        if (testId) return `[data-testid="${testId}"]`;
        if (el.id) return `#${el.id}`;
        const aria = el.getAttribute('aria-label');
        if (aria) return `${el.tagName.toLowerCase()}[aria-label="${aria.slice(0, 40)}"]`;
        return el.tagName.toLowerCase();
      };

      const controlsListboxOrMenu = (el: HTMLElement): LayerKind | null => {
        const ctrlAttr = (el.getAttribute('aria-controls') ?? '').trim();
        if (!ctrlAttr) return null;
        for (const cid of ctrlAttr.split(/\s+/)) {
          const target = document.getElementById(cid);
          if (!target) continue;
          const tRole = (target.getAttribute('role') ?? '').toLowerCase();
          if (tRole === 'listbox') return 'dropdown';
          if (tRole === 'menu') return 'menu';
        }
        return null;
      };

      const candidates = Array.from(
        scopeRoot.querySelectorAll<HTMLElement>(
          '[role="combobox"], [aria-haspopup="listbox"], [aria-haspopup="menu"], [role="tab"][aria-selected="false"], [aria-controls]',
        ),
      );

      const out: DiscoveredLayerTrigger[] = [];
      for (const el of candidates) {
        if (out.length >= cmd.maxTriggers) break;
        if (el === scopeEl) continue;
        if (excludedEls.has(el)) continue;
        if (el.getAttribute('data-lrp-visited') === '1') continue;
        const closestInitOverlay = el.closest('[data-lrp-initial-overlay-idx]');
        if (closestInitOverlay && closestInitOverlay !== scopeEl) continue;
        if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') {
          continue;
        }
        if (!isVisible(el)) continue;

        const role = (el.getAttribute('role') ?? '').toLowerCase();
        const haspopup = (el.getAttribute('aria-haspopup') ?? '').toLowerCase();
        if (haspopup === 'true') continue;
        let kind: LayerKind | null = null;
        if (role === 'tab' && el.getAttribute('aria-selected') === 'false') {
          kind = 'tab-panel';
        } else if (haspopup === 'menu') {
          kind = 'menu';
        } else if (role === 'combobox' || haspopup === 'listbox') {
          kind = 'dropdown';
        } else {
          kind = controlsListboxOrMenu(el);
        }
        if (!kind) continue;

        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
        const ariaLabel = (el.getAttribute('aria-label') ?? '').trim();
        const title = (el.getAttribute('title') ?? '').trim();
        const testId = (el.getAttribute('data-testid') ?? '').trim();
        const combined = `${text} ${ariaLabel} ${title} ${testId} ${el.id}`;
        if (DANGEROUS_RE.test(combined)) continue;

        const displaySelector = buildDisplaySelector(el);
        const normalizedVisitSelector = normalizeDynamicId(displaySelector) ?? displaySelector;
        const label = (
          ariaLabel ||
          text ||
          el.getAttribute('placeholder') ||
          el.tagName.toLowerCase()
        ).slice(0, 40);
        const visitKey = `${normalizedVisitSelector}::${label}`;
        if (visitedSet.has(visitKey)) continue;

        const uid = `${cmd.uidPrefix}-${out.length}`;
        el.setAttribute('data-lrp-trigger-uid', uid);

        out.push({
          clickSelector: `[data-lrp-trigger-uid="${uid}"]`,
          displaySelector,
          visitKey,
          label,
          kind,
          triggerRect: toBox(resolveVisualTriggerRect(el)),
        });
      }

      return out;
    }

    case 'mark-preexisting': {
      const preAttr = `data-lrp-preexisting-d${cmd.depth}`;
      const surfAttr = `data-lrp-surface-d${cmd.depth}`;

      document.querySelectorAll(`[${preAttr}]`).forEach((el) => el.removeAttribute(preAttr));
      document.querySelectorAll(`[${surfAttr}]`).forEach((el) => el.removeAttribute(surfAttr));

      const SURFACE_SELECTOR = [
        '[role="listbox"]',
        '[role="menu"]',
        '[role="dialog"]:not([data-toast-item])',
        '[role="alertdialog"]:not([data-toast-item])',
        '[role="tabpanel"]',
        '[data-radix-popper-content-wrapper]',
        '.ant-select-dropdown',
        '.el-select-dropdown',
        '.MuiPopover-paper',
        '[data-drawer-stack-layer="true"]',
      ].join(', ');

      for (const el of Array.from(document.querySelectorAll<HTMLElement>(SURFACE_SELECTOR))) {
        if (el.hidden || el.getAttribute('aria-hidden') === 'true') continue;
        const s = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (
          s.display !== 'none' &&
          s.visibility !== 'hidden' &&
          Number.parseFloat(s.opacity) >= 0.05 &&
          r.width >= 10 &&
          r.height >= 10
        ) {
          el.setAttribute(preAttr, '1');
        }
      }

      let triggerRect: BoxRect | undefined;
      try {
        const trig = document.querySelector<HTMLElement>(cmd.triggerSelector);
        if (trig) {
          trig.setAttribute('data-lrp-visited', '1');
          const r = resolveVisualTriggerRect(trig);
          if (r.width > 0 && r.height > 0) triggerRect = toBox(r);
        }
      } catch {
        // ignore
      }
      return { triggerRect };
    }

    case 'locate-surface': {
      const preAttr = `data-lrp-preexisting-d${cmd.depth}`;
      const surfAttr = `data-lrp-surface-d${cmd.depth}`;

      const isVisibleSurface = (el: HTMLElement | null): el is HTMLElement => {
        if (!el) return false;
        if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
        const s = window.getComputedStyle(el);
        if (
          s.display === 'none' ||
          s.visibility === 'hidden' ||
          Number.parseFloat(s.opacity) < 0.05
        ) {
          return false;
        }
        const r = el.getBoundingClientRect();
        return r.width >= 20 && r.height >= 16;
      };

      const inferKind = (el: HTMLElement, fallback: LayerKind): LayerKind => {
        const role = (el.getAttribute('role') ?? '').toLowerCase();
        if (role === 'listbox') return 'dropdown';
        if (role === 'menu') return 'menu';
        if (role === 'tabpanel') return 'tab-panel';
        if (role === 'dialog' || role === 'alertdialog') return 'dialog';
        if (el.hasAttribute('data-drawer-stack-layer')) return 'drawer';
        const cls = typeof el.className === 'string' ? el.className : '';
        if (/select-dropdown/i.test(cls)) return 'dropdown';
        if (/drawer/i.test(cls)) return 'drawer';
        if (/sheet/i.test(cls)) return 'sheet';
        return fallback;
      };

      let triggerEl: HTMLElement | null = null;
      try {
        triggerEl = document.querySelector<HTMLElement>(cmd.triggerSelector);
      } catch {
        triggerEl = null;
      }

      let matched: HTMLElement | null = null;
      if (cmd.explicitSurfaceSelector) {
        try {
          const candidate = document.querySelector<HTMLElement>(cmd.explicitSurfaceSelector);
          if (isVisibleSurface(candidate) &&
              candidate.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
              !candidate.closest('[hidden], [aria-hidden="true"]')) matched = candidate;
        } catch {
          // An invalid explicit selector must never authorize an inferred substitute.
        }
        if (!matched) return { found: false } satisfies LocatedLayerSurface;
      }

      if (!matched && triggerEl) {
        const ctrlAttr = (triggerEl.getAttribute('aria-controls') ?? '').trim();
        if (ctrlAttr) {
          for (const cid of ctrlAttr.split(/\s+/)) {
            const target = document.getElementById(cid);
            if (isVisibleSurface(target) && !target.hasAttribute(preAttr)) {
              matched = target;
              break;
            }
          }
        }
      }

      if (!matched && cmd.expectedKind === 'tab-panel') {
        if (triggerEl?.id) {
          const labelled = document.querySelector<HTMLElement>(
            `[role="tabpanel"][aria-labelledby~="${triggerEl.id}"]`,
          );
          if (isVisibleSurface(labelled)) matched = labelled;
        }
        if (!matched) {
          const newPanels = Array.from(
            document.querySelectorAll<HTMLElement>('[role="tabpanel"]'),
          ).filter((el) => !el.hasAttribute(preAttr) && isVisibleSurface(el));
          if (newPanels.length > 0) matched = newPanels[newPanels.length - 1];
        }
      }

      if (!matched) {
        const OVERLAY_SELECTOR = [
          '[role="listbox"]',
          '[role="menu"]',
          '[role="dialog"]:not([data-toast-item])',
          '[role="alertdialog"]:not([data-toast-item])',
          '[data-radix-popper-content-wrapper]',
          '.ant-select-dropdown',
          '.el-select-dropdown',
          '.MuiPopover-paper',
          '[data-drawer-stack-layer="true"]',
        ].join(', ');

        const newOverlays = Array.from(document.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR))
          .filter((el) => !el.hasAttribute(preAttr) && isVisibleSurface(el))
          .sort((a, b) => {
            const za = Number.parseInt(window.getComputedStyle(a).zIndex, 10) || 0;
            const zb = Number.parseInt(window.getComputedStyle(b).zIndex, 10) || 0;
            return za - zb;
          });
        if (newOverlays.length > 0) {
          matched = newOverlays[newOverlays.length - 1];
        }
      }

      if (!matched) {
        return { found: false } satisfies LocatedLayerSurface;
      }

      const detectedKind = inferKind(matched, cmd.expectedKind);
      const findPopupShell =
        !cmd.explicitSurfaceSelector &&
        (detectedKind === 'dropdown' || detectedKind === 'menu' || detectedKind === 'popover');
      const resolvedSurf = resolveVisibleSurface(matched, findPopupShell, {
        requireViewportIntersection: false,
        triggerEl,
      })!;
      const surfaceEl = resolvedSurf.surfaceEl;
      const surfaceRect = resolvedSurf.rect;

      surfaceEl.setAttribute(surfAttr, '1');
      const style = window.getComputedStyle(surfaceEl);
      const parsedZ = Number.parseInt(style.zIndex, 10);
      const parentZ = surfaceEl.parentElement
        ? Number.parseInt(window.getComputedStyle(surfaceEl.parentElement).zIndex, 10)
        : Number.NaN;
      const effectiveZ = Number.isFinite(parsedZ)
        ? parsedZ
        : Number.isFinite(parentZ)
          ? parentZ
          : undefined;
      const triggerRect = triggerEl
        ? (() => {
            const r = resolveVisualTriggerRect(triggerEl);
            return r.width > 0 && r.height > 0 ? toBox(r) : undefined;
          })()
        : undefined;

      let alignedWithTriggerItem: boolean | undefined;
      if (detectedKind === 'dropdown' && triggerEl && triggerRect) {
        const isInputTrigger =
          triggerEl.tagName === 'INPUT' ||
          triggerEl.tagName === 'TEXTAREA' ||
          Boolean(triggerEl.querySelector('input:not([type="hidden"]), textarea'));
        const ovW =
          Math.min(surfaceRect.right, triggerRect.right) -
          Math.max(surfaceRect.left, triggerRect.left);
        const ovH =
          Math.min(surfaceRect.bottom, triggerRect.bottom) -
          Math.max(surfaceRect.top, triggerRect.top);
        if (
          !isInputTrigger &&
          ovW >= Math.min(surfaceRect.width, triggerRect.width) * 0.8 &&
          ovH >= triggerRect.height - 6 &&
          surfaceRect.top <= triggerRect.top + 4 &&
          surfaceRect.bottom >= triggerRect.bottom - 4
        ) {
          const normTxt = (s: string) => s.replace(/\s+/g, ' ').trim();
          const triggerText = normTxt(triggerEl.textContent ?? '');
          const options = Array.from(
            surfaceEl.querySelectorAll<HTMLElement>('[role="option"]'),
          ).slice(0, 60);
          for (const opt of options) {
            if (opt.hidden || opt.getAttribute('aria-hidden') === 'true') continue;
            const os = window.getComputedStyle(opt);
            if (os.display === 'none' || os.visibility === 'hidden') continue;
            const or = opt.getBoundingClientRect();
            if (or.width < 12 || or.height < 12) continue;
            const optMidY = or.top + or.height / 2;
            const optOvW =
              Math.min(or.right, triggerRect.right) - Math.max(or.left, triggerRect.left);
            const verticallyAligned =
              Math.abs(optMidY - triggerRect.midY) <= 10 &&
              or.top >= triggerRect.top - 10 &&
              or.bottom <= triggerRect.bottom + 10;
            const horizontallyAligned = optOvW >= Math.min(or.width, triggerRect.width) * 0.6;
            if (!verticallyAligned || !horizontallyAligned) continue;
            const isSelectedOpt =
              opt.getAttribute('aria-selected') === 'true' ||
              opt.hasAttribute('data-selected') ||
              opt.getAttribute('data-state') === 'checked';
            const optText = normTxt(opt.textContent ?? '');
            const textMatches =
              triggerText.length > 0 &&
              optText.length > 0 &&
              (optText === triggerText ||
                optText.startsWith(triggerText) ||
                triggerText.startsWith(optText));
            if (isSelectedOpt || textMatches) {
              alignedWithTriggerItem = true;
              break;
            }
          }
        }
      }

      return {
        found: true,
        surfaceSelector: `[${surfAttr}="1"]`,
        surfaceRect,
        triggerRect,
        zIndex: effectiveZ,
        detectedKind,
        alignedWithTriggerItem,
      } satisfies LocatedLayerSurface;
    }

    case 'read-state': {
      const limit = 512;
      const bounded = (value: string | null) => {
        if (value && value.length > 1024) throw new Error('Layer state identity too long');
        return value;
      };
      const describe = (el: Element) =>
        [
          el.tagName,
          normalizeDynamicId(el.id || null),
          el.getAttribute('role'),
          el.getAttribute('aria-label'),
          normalizeDynamicId(el.getAttribute('aria-labelledby')),
          normalizeDynamicId(el.getAttribute('aria-controls')),
          el.getAttribute('data-testid'),
        ].map(bounded);
      const candidates = document.querySelectorAll(
        '[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], ' +
          'dialog[open], :popover-open, [data-drawer-stack-layer="true"], ' +
          '[data-radix-popper-content-wrapper], .ant-select-dropdown, .el-select-dropdown, .MuiPopover-paper',
      );
      const tabs = document.querySelectorAll('[role="tab"]');
      const controls = document.querySelectorAll(
        '[aria-expanded="true"], [aria-haspopup="menu"], [aria-haspopup="listbox"], [role="combobox"], [aria-controls]',
      );
      if (tabs.length + controls.length + candidates.length > limit) {
        throw new Error('Layer state limit exceeded');
      }
      const surfaces = new Set(candidates);
      for (const selector of cmd.explicit) {
        let matches: NodeListOf<Element>;
        try {
          matches = document.querySelectorAll(selector);
        } catch {
          continue;
        }
        if (matches.length > limit) throw new Error('Layer state limit exceeded');
        matches.forEach((el) => surfaces.add(el));
        if (tabs.length + controls.length + surfaces.size > limit) {
          throw new Error('Layer state limit exceeded');
        }
      }

      const { probe } = cmd;
      let trigger: Element | null = null;
      if (cmd.tabTrigger) {
        try {
          trigger = document.querySelector(cmd.tabTrigger);
        } catch {
          // ignore
        }
      }
      const groups = new Map<Element, Element[]>();
      for (const tab of tabs) {
        const group = tab.closest('[role="tablist"]') ?? tab.parentElement!;
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group)!.push(tab);
      }

      const selection: string[] = [];
      const groupKeys = new Set<string>();
      let ambiguous = false;
      if (probe) {
        probe.restoreTarget = undefined;
        if (!probe.nodes) {
          const nodes = new Set<Element>(tabs);
          for (const group of groups.keys()) {
            nodes.add(group);
            if (group.parentElement) nodes.add(group.parentElement);
          }
          probe.nodes = new Map(Array.from(nodes, (node, i) => [node, i]));
        }
      }
      for (const [group, members] of groups) {
        const owner =
          group.parentElement?.closest('[id], [aria-label], [aria-labelledby], [data-testid]') ??
          null;
        const keys = members.map((tab) =>
          JSON.stringify([
            describe(tab),
            bounded(tab.getAttribute('aria-haspopup')),
            bounded(tab.textContent)?.replace(/\s+/g, ' ').trim(),
          ]),
        );
        const key = JSON.stringify([
          probe?.nodes?.get(group),
          group.parentElement && probe?.nodes?.get(group.parentElement),
          owner && describe(owner),
          describe(group),
          [...keys].sort(),
        ]);
        const active = members.flatMap((tab, i) =>
          tab.getAttribute('aria-selected') === 'true' ? [i] : [],
        );
        const duplicates = new Set(keys).size !== keys.length;
        if (groupKeys.has(key) || duplicates) ambiguous = true;
        groupKeys.add(key);
        selection.push(
          JSON.stringify([
            key,
            active.map((i) => [keys[i], duplicates && probe?.nodes?.get(members[i])]),
          ]),
        );

        if (probe && trigger && members.includes(trigger)) {
          if (active.length > 1) throw new Error('Ambiguous active tab in target group');
          if (active.length && members[active[0]] !== trigger) {
            probe.original = {
              group,
              key,
              tab: members[active[0]],
              trigger,
              tabKey: keys[active[0]],
              triggerKey: keys[members.indexOf(trigger)],
            };
          }
          continue;
        }
        const original = probe?.original;
        if (
          !probe ||
          !original ||
          original.group !== group ||
          original.key !== key ||
          active.length !== 1
        ) {
          continue;
        }
        const resolve = (node: Element, identity: string) => {
          const index = members.indexOf(node);
          if (index >= 0) return keys[index] === identity ? node : undefined;
          const match = keys.indexOf(identity);
          if (node.isConnected || match < 0 || keys.lastIndexOf(identity) !== match) return;
          const replacement = members[match];
          if (!probe.nodes?.has(replacement)) return replacement;
        };
        const target = resolve(original.tab, original.tabKey);
        if (
          target?.getAttribute('aria-selected') === 'false' &&
          members[active[0]] === resolve(original.trigger, original.triggerKey)
        ) {
          probe.restoreTarget = target;
        }
      }
      const visible = Array.from(surfaces).filter((el) => {
        if (el.closest('[hidden], [aria-hidden="true"]')) return false;
        if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      return {
        url: location.href,
        selection: JSON.stringify(selection.sort()),
        ambiguous,
        controls: JSON.stringify(
          Array.from(controls, (el) => [
            describe(el),
            el.getAttribute('aria-expanded') === 'true',
            bounded(el.textContent)?.replace(/\s+/g, ' ').trim(),
          ]),
        ),
        surfaces: JSON.stringify(visible.map(describe)),
        canRestore: Boolean(probe?.restoreTarget),
        triggerFocused: probe?.original?.trigger === document.activeElement,
      } satisfies LayerStateSnapshot;
    }

    case 'is-surface-visible': {
      let el: HTMLElement | null = null;
      try {
        el = document.querySelector<HTMLElement>(cmd.surfaceSelector);
      } catch {
        return false;
      }
      if (!el || !el.isConnected) return false;
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
      if (el.closest('[hidden], [aria-hidden="true"]')) return false;
      const s = window.getComputedStyle(el);
      if (
        s.display === 'none' ||
        s.visibility === 'hidden' ||
        Number.parseFloat(s.opacity) < 0.05
      ) {
        return false;
      }
      const r = el.getBoundingClientRect();
      return r.width >= 10 && r.height >= 10;
    }

    case 'cleanup': {
      if (typeof cmd.depth === 'number') {
        const preAttr = `data-lrp-preexisting-d${cmd.depth}`;
        const surfAttr = `data-lrp-surface-d${cmd.depth}`;
        document.querySelectorAll(`[${preAttr}]`).forEach((el) => el.removeAttribute(preAttr));
        document.querySelectorAll(`[${surfAttr}]`).forEach((el) => el.removeAttribute(surfAttr));
      }
      if (cmd.clearAll) {
        delete (window as Window & { __lrpScrims?: ScrimCandidate[] }).__lrpScrims;
        const attrs = [
          'data-lrp-trigger-uid',
          'data-lrp-visited',
          'data-lrp-initial-overlay-idx',
          'data-lrp-overlay-shell',
          'data-lrp-inline-list',
          'data-lrp-preexisting-d0',
          'data-lrp-preexisting-d1',
          'data-lrp-preexisting-d2',
          'data-lrp-surface-d0',
          'data-lrp-surface-d1',
          'data-lrp-surface-d2',
        ];
        for (const attr of attrs) {
          document.querySelectorAll(`[${attr}]`).forEach((el) => el.removeAttribute(attr));
        }
      }
      return undefined;
    }
  }
}
