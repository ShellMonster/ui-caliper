import type { LayerKind } from '../../../../core/types/base.js';
import { toBoxRect } from '../../page-shared/realm.js';
import { normalizeDynamicId } from '../../page-shared/selectors.js';
import { resolveVisualTriggerRect } from '../../page-shared/trigger-shell.js';
import type { DiscoveredLayerTrigger, LayerProbeCommand } from '../types.js';

type DiscoverTriggersCmd = Extract<LayerProbeCommand, { readonly op: 'discover-safe-triggers' }>;

export function discoverSafeTriggers(
  cmd: DiscoverTriggersCmd,
  vw: number,
  vh: number,
): DiscoveredLayerTrigger[] {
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
      triggerRect: toBoxRect(resolveVisualTriggerRect(el, vw)),
    });
  }

  return out;
}
