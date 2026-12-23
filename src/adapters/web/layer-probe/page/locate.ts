import type { LayerKind } from '../../../../core/types/base.js';
import type { BoxRect } from '../../../../core/types/bounds.js';
import { resolveVisibleSurface } from '../../page-shared/clip.js';
import { toBoxRect } from '../../page-shared/realm.js';
import { resolveVisualTriggerRect } from '../../page-shared/trigger-shell.js';
import type { ScrimCandidate } from '../../shields/types.js';
import type { LayerProbeCommand, LocatedLayerSurface } from '../types.js';

type MarkPreexistingCmd = Extract<LayerProbeCommand, { readonly op: 'mark-preexisting' }>;
type LocateSurfaceCmd = Extract<LayerProbeCommand, { readonly op: 'locate-surface' }>;
type IsVisibleCmd = Extract<LayerProbeCommand, { readonly op: 'is-surface-visible' }>;
type CleanupCmd = Extract<LayerProbeCommand, { readonly op: 'cleanup' }>;

export function markPreexistingSurfaces(
  cmd: MarkPreexistingCmd,
  vw: number,
): { triggerRect?: BoxRect } {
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
      const r = resolveVisualTriggerRect(trig, vw);
      if (r.width > 0 && r.height > 0) triggerRect = toBoxRect(r);
    }
  } catch {
    // ignore
  }
  return { triggerRect };
}

export function locateOpenedSurface(
  cmd: LocateSurfaceCmd,
  vw: number,
  vh: number,
): LocatedLayerSurface {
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
      if (
        isVisibleSurface(candidate) &&
        candidate.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
        !candidate.closest('[hidden], [aria-hidden="true"]')
      ) {
        matched = candidate;
      }
    } catch {
      // An invalid explicit selector must never authorize an inferred substitute.
    }
    if (!matched) return { found: false };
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
    return { found: false };
  }

  const detectedKind = inferKind(matched, cmd.expectedKind);
  const findPopupShell =
    !cmd.explicitSurfaceSelector &&
    (detectedKind === 'dropdown' || detectedKind === 'menu' || detectedKind === 'popover');
  const resolvedSurf = resolveVisibleSurface(matched, findPopupShell, {
    requireViewportIntersection: false,
    triggerEl,
    vw,
    vh,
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
        const r = resolveVisualTriggerRect(triggerEl, vw);
        return r.width > 0 && r.height > 0 ? toBoxRect(r) : undefined;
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
  };
}

export function isSurfaceCurrentlyVisible(cmd: IsVisibleCmd): boolean {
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

export function cleanupLayerProbeState(cmd: CleanupCmd): void {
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
}
