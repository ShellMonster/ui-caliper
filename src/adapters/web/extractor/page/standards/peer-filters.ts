import type { PeerFilterGroupFact } from '../../../../../core/advisories/types.js';
import {
  cssContrast,
  hasFourVisibleBorders,
  parseCssRgba,
  resolveEffectiveOpaqueBg,
} from '../../../page-shared/paint.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { isVisibleBox } from '../../../page-shared/state.js';
import { isSrOnlyBox } from './action-bars.js';
import { safeElementMatches, WIRE_CAP_LIST } from './bounds.js';

const MAX_FILTER_CLIMB_DEPTH = 6;
const MAX_SINGLE_ROW_HEIGHT = 120;
const MAX_WRAPPED_TOOLBAR_HEIGHT = 260;
const RANGE_OR_UNIT_RE = /^[-~%¥$€]+$/i;
const DIALOG_ANCESTOR_SEL = '[role="dialog"], [role="alertdialog"], dialog';
const ACTION_BTN_SEL =
  'button:not([role="switch"]):not([role="combobox"]), input[type="submit"], input[type="button"]';
const FORM_PERSIST_BTN_RE =
  /\b(?:save|submit|create|register|sign\s*up|update|publish|checkout|confirm|send|next|continue|finish|pay|order|login|log\s*in)\b|(?:保存|提交|确定|確定|确认|確認|创建|創建|新建|注册|註冊|登录|登錄|发布|發布|下一步|继续|繼續|完成|支付|下单|下單)/i;
const FILTER_QUERY_BTN_RE =
  /\b(?:search|query|filter|find|apply|reset|clear)\b|(?:查询|查詢|搜索|筛选|篩選|检索|檢索|查找|过滤|過濾|重置|清空)/i;
const FILTER_RESET_BTN_RE = /\b(?:reset|clear)\b|(?:重置|清空)/i;

function extractVisibleNonIconText(root: Element): string {
  const parts: string[] = [];
  const stack: Node[] = [];
  const children = root.childNodes;
  for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  let visited = 0;
  while (stack.length > 0 && visited < 64) {
    visited++;
    const node = stack.pop()!;
    if (node.nodeType === 3) {
      const txt = (node.nodeValue ?? '').trim();
      if (txt) parts.push(txt);
      continue;
    }
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT' || tag === 'TITLE') continue;
    if ((el.getAttribute('aria-hidden') ?? '').toLowerCase() === 'true') continue;
    const kids = el.childNodes;
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Resolves a button's semantic label following W3C AccName 1.2 precedence:
 * `aria-labelledby` > `aria-label` > `<input value>` > visible non-SVG/non-aria-hidden text > `title`.
 * Ensures `aria-label="Query"` is NEVER overridden by child `<svg><title>Magnifier</title></svg>`.
 */
function getButtonSemanticLabel(btn: Element): string {
  const labelledBy = (btn.getAttribute('aria-labelledby') ?? '').trim();
  if (labelledBy) {
    const doc = btn.ownerDocument;
    if (doc && typeof doc.getElementById === 'function') {
      const ids = labelledBy.split(/\s+/);
      const parts: string[] = [];
      for (let i = 0; i < ids.length && i < 8; i++) {
        const ref = doc.getElementById(ids[i]);
        if (ref) {
          const rt = (ref.textContent ?? '').replace(/\s+/g, ' ').trim();
          if (rt) parts.push(rt);
        }
      }
      if (parts.length > 0) return parts.join(' ');
    }
  }
  const aria = (btn.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').trim();
  if (aria) return aria;
  const tag = (btn.tagName || '').toUpperCase();
  if (tag === 'INPUT') {
    const val = (btn.getAttribute('value') ?? '').replace(/\s+/g, ' ').trim();
    if (val) return val;
  } else {
    const visible = extractVisibleNonIconText(btn);
    if (visible) return visible;
  }
  const title = (btn.getAttribute('title') ?? '').replace(/\s+/g, ' ').trim();
  if (title) return title;
  return '';
}

function isPersistenceFormContainer(
  container: Element,
  toolbarButtons: readonly Element[],
): { readonly isPersistenceForm: boolean; readonly hasExplicitQueryToolbarCues: boolean } {
  const enclosingForm =
    (container.tagName || '').toUpperCase() === 'FORM'
      ? container
      : typeof container.closest === 'function'
        ? container.closest('form')
        : null;
  const scope = enclosingForm ?? container;

  if (
    typeof scope.querySelector === 'function' &&
    scope.querySelector('textarea, input[type="password"], input[type="file"], fieldset') !== null
  ) {
    return { isPersistenceForm: true, hasExplicitQueryToolbarCues: false };
  }
  const scopeButtons = toolbarButtons.filter(
    (btn) => typeof scope.contains === 'function' && scope.contains(btn),
  );
  if (scopeButtons.length === 0) {
    return { isPersistenceForm: false, hasExplicitQueryToolbarCues: false };
  }

  const isSearchRole =
    (scope.getAttribute('role') ?? '').toLowerCase() === 'search' ||
    (typeof scope.closest === 'function' && scope.closest('[role="search"]') !== null);
  const isGetForm =
    enclosingForm !== null && (enclosingForm.getAttribute('method') ?? '').toLowerCase() === 'get';
  const hasSearchInput =
    typeof scope.querySelector === 'function' && scope.querySelector('input[type="search"]') !== null;
  const hasResetButton = scopeButtons.some((btn) => {
    const t = (btn.getAttribute('type') ?? '').toLowerCase();
    if (t === 'reset') return true;
    return FILTER_RESET_BTN_RE.test(getButtonSemanticLabel(btn));
  });
  const hasQueryButton = scopeButtons.some((btn) =>
    FILTER_QUERY_BTN_RE.test(getButtonSemanticLabel(btn)),
  );
  const hasFollowingTable = (() => {
    let sib = scope.nextElementSibling;
    for (let i = 0; sib && i < 3; i++, sib = sib.nextElementSibling) {
      const tag = (sib.tagName || '').toUpperCase();
      if (tag === 'TABLE') return true;
      if (
        typeof sib.querySelector === 'function' &&
        sib.querySelector('table, [role="grid"], [role="table"]') !== null
      ) {
        return true;
      }
    }
    return false;
  })();

  const hasExplicitQueryToolbarCues =
    isSearchRole || isGetForm || hasSearchInput || hasResetButton || hasQueryButton || hasFollowingTable;

  for (const btn of scopeButtons) {
    const tag = (btn.tagName || '').toUpperCase();
    const label = getButtonSemanticLabel(btn);
    // Explicit save/create/submit-data verbs ALWAYS mark a persistence form regardless of height.
    if (FORM_PERSIST_BTN_RE.test(label) && !FILTER_QUERY_BTN_RE.test(label)) {
      return { isPersistenceForm: true, hasExplicitQueryToolbarCues: false };
    }
    const rawType = (btn.getAttribute('type') ?? '').trim().toLowerCase();
    const isInForm =
      enclosingForm !== null || (typeof btn.closest === 'function' && btn.closest('form') !== null);
    const isImplicitOrExplicitSubmit =
      (tag === 'INPUT' && rawType === 'submit') ||
      (tag === 'BUTTON' && (rawType === 'submit' || (rawType === '' && isInForm)));
    if (isImplicitOrExplicitSubmit && !hasExplicitQueryToolbarCues) {
      return { isPersistenceForm: true, hasExplicitQueryToolbarCues: false };
    }
  }
  return { isPersistenceForm: false, hasExplicitQueryToolbarCues };
}

function isNeutralFieldBg(style: CSSStyleDeclaration, el: Element, cache: ElementReadCache): boolean {
  if (/gradient\(/i.test(style.backgroundImage || '')) return false;
  const bg = parseCssRgba(style.backgroundColor);
  if (!bg || bg[3] < 0.05) return true;
  const eff = resolveEffectiveOpaqueBg(el, cache.getStyle);
  const chroma = Math.max(eff[0], eff[1], eff[2]) - Math.min(eff[0], eff[1], eff[2]);
  return chroma <= 28;
}

function hasMutedTriggerText(el: Element, style: CSSStyleDeclaration, cache: ElementReadCache): boolean {
  const bg = resolveEffectiveOpaqueBg(el, cache.getStyle);
  const check = (cs: CSSStyleDeclaration): boolean => {
    const fg = parseCssRgba(cs.color);
    if (!fg) return false;
    const a = fg[3];
    const eff: [number, number, number] = [
      fg[0] * a + bg[0] * (1 - a),
      fg[1] * a + bg[1] * (1 - a),
      fg[2] * a + bg[2] * (1 - a),
    ];
    const chroma = Math.max(eff[0], eff[1], eff[2]) - Math.min(eff[0], eff[1], eff[2]);
    return chroma <= 24 && cssContrast(eff, bg) < 3.5;
  };
  if (check(style)) return true;
  const children = el.children;
  const limit = children ? Math.min(children.length, 4) : 0;
  for (let i = 0; i < limit; i++) {
    const ch = children[i];
    if ((ch.textContent ?? '').trim().length > 0 && check(cache.getStyle(ch))) return true;
  }
  return false;
}

/**
 * Recognizes bordered, input-height custom picker/combobox `<button>` triggers
 * (used by enterprise UI libraries alongside `<input>` / `<select>` peers),
 * while strictly excluding centered action buttons like Search/Reset/Export.
 */
export function isBorderedPickerButton(
  el: Element,
  cache: ElementReadCache,
): boolean {
  const tag = (el.tagName || '').toUpperCase();
  if (tag !== 'BUTTON' && (el.getAttribute('role') ?? '').toLowerCase() !== 'button') {
    return false;
  }
  const role = (el.getAttribute('role') ?? '').toLowerCase();
  if (role === 'switch' || role === 'tab' || role === 'menuitem') return false;
  const btnType = (el.getAttribute('type') ?? '').trim().toLowerCase();
  if (btnType === 'submit' || btnType === 'reset') return false;
  const semLabel = getButtonSemanticLabel(el);
  if (semLabel && (FORM_PERSIST_BTN_RE.test(semLabel) || FILTER_QUERY_BTN_RE.test(semLabel))) {
    return false;
  }
  if (
    typeof el.closest === 'function' &&
    el.closest('td, th, [role="cell"], [role="gridcell"], [role="tablist"], nav, [role="navigation"]')
  ) {
    return false;
  }
  const rect = cache.getRect(el);
  const style = cache.getStyle(el);
  if (!isVisibleBox(rect, style)) return false;
  if (rect.height < 24 || rect.height > 44 || rect.width < 88 || rect.width > 360) return false;
  if (!hasFourVisibleBorders(style) || !isNeutralFieldBg(style, el, cache)) return false;

  const hp = (el.getAttribute('aria-haspopup') ?? '').toLowerCase();
  if (
    hp === 'dialog' ||
    hp === 'listbox' ||
    hp === 'tree' ||
    hp === 'grid' ||
    hp === 'true' ||
    el.hasAttribute('aria-expanded') ||
    el.hasAttribute('data-placeholder')
  ) {
    return true;
  }
  const isLeftOrSplit =
    style.justifyContent === 'space-between' ||
    style.justifyContent === 'flex-start' ||
    style.justifyContent === 'start' ||
    style.textAlign === 'left' ||
    style.textAlign === 'start';
  if (isLeftOrSplit && rect.width >= 100) return true;
  if (rect.width >= 120 && hasMutedTriggerText(el, style, cache)) return true;
  return false;
}

/**
 * Collapses a tight single-height field affix wrapper (e.g. `<span><input/></span>`)
 * so climbing up to 6 form-item/grid wrapper levels reaches the enclosing filter toolbar
 * AND deduplicates compound dual-input date-range pickers into a single filter slot.
 */
function resolveFilterSlotHost(ctrl: Element, cache: ElementReadCache): Element {
  let host: Element = ctrl;
  let cur = ctrl.parentElement;
  let hops = 0;
  while (cur && hops < 2) {
    const tag = (cur.tagName || '').toUpperCase();
    if (tag === 'FORM' || tag === 'BODY' || tag === 'MAIN' || tag === 'SECTION') break;
    const r = cache.getRect(cur);
    const s = cache.getStyle(cur);
    if (r.height >= 24 && r.height <= 46 && r.width <= 420 && hasFourVisibleBorders(s)) {
      host = cur;
      break;
    }
    cur = cur.parentElement;
    hops++;
  }
  return host;
}

function isValidBareLabelEl(
  el: Element,
  ctrlRect: DOMRect,
  cache: ElementReadCache,
): boolean {
  const r = cache.getRect(el);
  const s = cache.getStyle(el);
  if (!isVisibleBox(r, s) || isSrOnlyBox(r, s)) return false;
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (text.length < 2 || text.length > 24 || RANGE_OR_UNIT_RE.test(text)) return false;
  const sameRowLeft =
    r.right <= ctrlRect.left + 12 &&
    ctrlRect.left - r.right <= 36 &&
    Math.abs(r.top + r.height / 2 - (ctrlRect.top + ctrlRect.height / 2)) <= 18;
  const stackedAbove =
    ctrlRect.top - r.bottom >= -2 &&
    ctrlRect.top - r.bottom <= 16 &&
    Math.abs(r.left - ctrlRect.left) <= 24;
  return sameRowLeft || stackedAbove;
}

function findBareLabelForControl(
  ctrl: Element,
  slotHost: Element,
  ctrlRect: DOMRect,
  container: Element,
  groupHosts: ReadonlySet<Element>,
  labelsByForId: ReadonlyMap<string, Element>,
  cache: ElementReadCache,
): Element | null {
  if (ctrl.id) {
    const byFor = labelsByForId.get(ctrl.id);
    if (
      byFor &&
      (typeof container.contains !== 'function' || container.contains(byFor)) &&
      isValidBareLabelEl(byFor, ctrlRect, cache)
    ) {
      return byFor;
    }
  }

  let cur: Element | null = slotHost;
  let hops = 0;
  while (cur && cur !== container && hops <= MAX_FILTER_CLIMB_DEPTH) {
    // Never treat a shared multi-control row/grid as a single field's wrapper.
    if (cur !== slotHost) {
      let containedHosts = 0;
      for (const h of groupHosts) {
        if (h === cur || (typeof cur.contains === 'function' && cur.contains(h))) {
          containedHosts++;
          if (containedHosts > 1) break;
        }
      }
      if (containedHosts > 1) break;
    }

    const prev = cur.previousElementSibling;
    const prevContainsPeer =
      prev !== null &&
      Array.from(groupHosts).some(
        (h) => h === prev || (typeof prev.contains === 'function' && prev.contains(h)),
      );
    if (prev && !prevContainsPeer) {
      const prevTag = (prev.tagName || '').toUpperCase();
      if ((prevTag === 'LABEL' || prevTag === 'SPAN') && isValidBareLabelEl(prev, ctrlRect, cache)) {
        return prev;
      }
      if (
        (prevTag === 'DIV' || prevTag === 'SPAN') &&
        typeof prev.querySelector === 'function'
      ) {
        const innerLabel = prev.querySelector('label');
        if (innerLabel && isValidBareLabelEl(innerLabel, ctrlRect, cache)) {
          return innerLabel;
        }
      }
    }

    if (cur.parentElement && cur.parentElement !== container) {
      const scopeLabel =
        typeof cur.parentElement.querySelector === 'function'
          ? cur.parentElement.querySelector(':scope > label')
          : null;
      if (scopeLabel && isValidBareLabelEl(scopeLabel, ctrlRect, cache)) {
        return scopeLabel;
      }
    }
    cur = cur.parentElement;
    hops++;
  }
  return null;
}

export function collectPeerFilterGroups(
  elements: readonly Element[],
  visibleFilterControls: readonly Element[],
  cache: ElementReadCache,
  getSelector: (el: Element) => string,
): { readonly groups: PeerFilterGroupFact[]; readonly truncated: boolean } {
  const peerFilterGroups: PeerFilterGroupFact[] = [];
  let truncated = false;

  // Pre-index <label for="..."> and compact toolbar action buttons from bounded snapshot (zero extra DOM queries).
  const labelsByForId = new Map<string, Element>();
  const pickerButtons: Element[] = [];
  const toolbarButtons: Element[] = [];
  const baseControlSet = new Set(visibleFilterControls);

  for (const el of elements) {
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'LABEL') {
      const forId = el.getAttribute('for');
      if (forId && !labelsByForId.has(forId)) labelsByForId.set(forId, el);
      continue;
    }
    if (tag === 'BUTTON' || safeElementMatches(el, ACTION_BTN_SEL)) {
      if (baseControlSet.has(el)) continue;
      if (isBorderedPickerButton(el, cache)) {
        pickerButtons.push(el);
      } else if (safeElementMatches(el, ACTION_BTN_SEL)) {
        const r = cache.getRect(el);
        const s = cache.getStyle(el);
        if (isVisibleBox(r, s) && r.height >= 16 && r.height <= 64 && r.width >= 20) {
          toolbarButtons.push(el);
        }
      }
    }
  }

  // Deduplicate controls sharing a tight bordered wrapper (e.g. compound date range picker)
  const slotByHost = new Map<Element, Element>();
  for (const ctrl of [...visibleFilterControls, ...pickerButtons]) {
    if (typeof ctrl.closest === 'function' && ctrl.closest(DIALOG_ANCESTOR_SEL)) continue;
    const host = resolveFilterSlotHost(ctrl, cache);
    if (!slotByHost.has(host)) slotByHost.set(host, ctrl);
  }
  if (slotByHost.size < 5) return { groups: peerFilterGroups, truncated };

  // Climb up to MAX_FILTER_CLIMB_DEPTH bounded wrapper levels from each filter slot host.
  const slotsByContainer = new Map<Element, Array<{ host: Element; ctrl: Element }>>();
  for (const [host, ctrl] of slotByHost.entries()) {
    let anc: Element | null = host.parentElement;
    let depth = 0;
    while (anc && depth < MAX_FILTER_CLIMB_DEPTH) {
      const tag = (anc.tagName || '').toUpperCase();
      if (tag === 'BODY' || tag === 'HTML') break;
      const list = slotsByContainer.get(anc) ?? [];
      list.push({ host, ctrl });
      slotsByContainer.set(anc, list);
      if (tag === 'FORM' || tag === 'MAIN' || tag === 'SECTION') break;
      anc = anc.parentElement;
      depth++;
    }
  }

  for (const [container, slots] of slotsByContainer.entries()) {
    if (slots.length < 5 || slots.length > 24) continue;
    if (typeof container.closest === 'function' && container.closest(DIALOG_ANCESTOR_SEL)) continue;

    const cr = cache.getRect(container);
    if (cr.width < 320 || cr.height > MAX_WRAPPED_TOOLBAR_HEIGHT) continue;
    const formCheck = isPersistenceFormContainer(container, toolbarButtons);
    if (formCheck.isPersistenceForm) continue;

    const withRects = slots
      .map(({ host, ctrl }) => ({ host, ctrl, rect: cache.getRect(host) }))
      .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);

    const filterRows: (typeof withRects)[] = [];
    for (const item of withRects) {
      const tail = filterRows.length > 0 ? filterRows[filterRows.length - 1] : undefined;
      if (tail && Math.abs(tail[0].rect.top - item.rect.top) <= 16) {
        tail.push(item);
      } else {
        filterRows.push([item]);
      }
    }

    const isSingleRowToolbar =
      filterRows.length === 1 && filterRows[0].length >= 5 && cr.height <= MAX_SINGLE_ROW_HEIGHT;
    const isWrappedToolbarCandidate =
      filterRows.length >= 2 &&
      filterRows.length <= 4 &&
      cr.height <= MAX_WRAPPED_TOOLBAR_HEIGHT &&
      cr.width >= 560 &&
      (filterRows[0].length >= 3 || (formCheck.hasExplicitQueryToolbarCues && filterRows[0].length >= 2));
    if (!isSingleRowToolbar && !isWrappedToolbarCandidate) continue;

    const groupHosts = new Set(slots.map((s) => s.host));
    let unlabeledCount = 0;
    let bareLabelCount = 0;
    const atomIds: string[] = [];
    const bareLabelAtomIds: string[] = [];
    const labeledSlotSet = new Set<Element>();

    for (const { host, ctrl, rect } of withRects) {
      atomIds.push(getSelector(ctrl));
      const labelEl = findBareLabelForControl(
        ctrl,
        host,
        rect,
        container,
        groupHosts,
        labelsByForId,
        cache,
      );
      if (labelEl) {
        bareLabelCount++;
        labeledSlotSet.add(host);
        bareLabelAtomIds.push(getSelector(labelEl));
      } else {
        unlabeledCount++;
      }
    }

    // Require at least 4 unlabeled peer filters + at least 1 bare visible label,
    // with unlabeled peers remaining at least half of all peers (avoids flagging
    // regular forms that label nearly every field).
    if (unlabeledCount < 4 || bareLabelCount < 1) continue;
    if (bareLabelCount > 1 && unlabeledCount < bareLabelCount) continue;

    const hasToolbarActionButtons = toolbarButtons.some(
      (btn) => typeof container.contains === 'function' && container.contains(btn),
    );
    const hasSameRowLabelMix = filterRows.some((row) => {
      let rowLabeled = 0;
      let rowUnlabeled = 0;
      for (const item of row) {
        if (labeledSlotSet.has(item.host)) rowLabeled++;
        else rowUnlabeled++;
      }
      return rowLabeled >= 1 && rowUnlabeled >= 2;
    });
    if (!isSingleRowToolbar) {
      if (!hasToolbarActionButtons && !hasSameRowLabelMix) continue;
    }
    if (bareLabelCount > 1 && !hasToolbarActionButtons && !hasSameRowLabelMix) continue;

    if (peerFilterGroups.length >= WIRE_CAP_LIST) {
      truncated = true;
      break;
    }
    peerFilterGroups.push({
      containerId: getSelector(container),
      unlabeledCount,
      bareLabelCount,
      atomIds: atomIds.slice(0, 12),
      bareLabelAtomIds: bareLabelAtomIds.slice(0, 12),
    });
    break;
  }

  return { groups: peerFilterGroups, truncated };
}
