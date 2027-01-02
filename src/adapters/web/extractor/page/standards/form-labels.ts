import type { ExtractedFormLabelFact } from '../../../../../core/advisories/types.js';
import type { LayoutDirection } from '../../../../../core/types/base.js';
import { round2 } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { isVisibleBox } from '../../../page-shared/state.js';
import {
  BTN_SEL,
  isRadioOrCheckboxControl,
  isSrOnlyBox,
  parseCssPseudoText,
} from './action-bars.js';
import {
  getSafeDocument,
  isInertOrAriaHidden,
  safeElementMatches,
  WIRE_CAP_FORM_PAIRS,
} from './bounds.js';

interface PairedFormEntry {
  readonly lr: DOMRect;
  readonly cr: DOMRect;
  readonly horizontal: boolean;
}

function findEnclosingDialog(
  el: Element,
  visibleDialogs: ReadonlySet<Element>,
): Element | null {
  for (const dlg of visibleDialogs) {
    if (dlg === el || (typeof dlg.contains === 'function' && dlg.contains(el))) {
      return dlg;
    }
  }
  return null;
}

/**
 * Pure geometry + DOM structure classifier distinguishing compact horizontal
 * `inline-filter-bar` toolbars from data `entry-form` blocks (zero class names, zero copy).
 */
export function classifyFormArchetype(params: {
  readonly form: Element;
  readonly formRect: DOMRect;
  readonly members: readonly Element[];
  readonly paired: readonly PairedFormEntry[];
  readonly tables: readonly Element[];
  readonly visibleDialogs: ReadonlySet<Element>;
  readonly cache: ElementReadCache;
}): 'entry-form' | 'inline-filter-bar' {
  const { form, formRect, members, paired, tables, visibleDialogs, cache } = params;
  // Condition (a): compact horizontal multi-pair bar without multiline fields or <fieldset>
  if (formRect.height > 180) return 'entry-form';

  const horizontalPairs = paired.filter((p) => p.horizontal);
  if (horizontalPairs.length < 2) return 'entry-form';

  for (const m of members) {
    const tag = (m.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'FIELDSET' || m.getAttribute('contenteditable') === 'true') {
      const ms = cache.getStyle(m);
      if (ms.display !== 'none' && ms.visibility !== 'hidden') {
        return 'entry-form';
      }
    }
  }

  // Cluster horizontal pairs into visual rows by midY (<= 12px) and require first row >= 2 pairs.
  const sorted = [...horizontalPairs].sort(
    (a, b) => a.cr.top + a.cr.height / 2 - (b.cr.top + b.cr.height / 2),
  );
  const firstRowMidY = sorted[0].cr.top + sorted[0].cr.height / 2;
  let firstRowPairs = 0;
  for (const p of sorted) {
    if (Math.abs(p.cr.top + p.cr.height / 2 - firstRowMidY) <= 12) {
      firstRowPairs++;
    } else {
      break;
    }
  }
  if (firstRowPairs < 2) return 'entry-form';

  // Condition (b): at least one structural search/filter evidence signal
  // b1: explicit search landmark
  const role = (form.getAttribute('role') ?? '').toLowerCase();
  if (
    role === 'search' ||
    (typeof form.closest === 'function' && form.closest('search, [role="search"]') !== null)
  ) {
    return 'inline-filter-bar';
  }

  // b2: visible data table below this form within the same containment scope
  const formDialog = findEnclosingDialog(form, visibleDialogs);
  let firstTableTop = Infinity;
  for (const tbl of tables) {
    if (findEnclosingDialog(tbl, visibleDialogs) !== formDialog) continue;
    const tr = cache.getRect(tbl);
    const ts = cache.getStyle(tbl);
    if (!isVisibleBox(tr, ts) || tr.width < 60 || tr.height < 24) continue;
    if (tr.top < firstTableTop) firstTableTop = tr.top;
  }
  if (firstTableTop < Infinity && formRect.bottom <= firstTableTop + 32) {
    return 'inline-filter-bar';
  }

  // b3: action button sits inline on a horizontal filter row alongside fields (not a bottom footer)
  let minFieldTop = Infinity;
  let maxFieldBottom = -Infinity;
  for (const p of paired) {
    if (p.cr.top < minFieldTop) minFieldTop = p.cr.top;
    if (p.cr.bottom > maxFieldBottom) maxFieldBottom = p.cr.bottom;
  }
  for (const m of members) {
    if (!safeElementMatches(m, BTN_SEL)) continue;
    if (typeof m.closest === 'function' && m.closest('td, th, [role="cell"], [role="gridcell"]')) {
      continue;
    }
    const br = cache.getRect(m);
    const bs = cache.getStyle(m);
    if (!isVisibleBox(br, bs) || br.width < 24 || br.height < 18) continue;
    if (br.top <= maxFieldBottom - 4 && br.bottom >= minFieldTop + 4) {
      return 'inline-filter-bar';
    }
  }

  return 'entry-form';
}

export function collectFormLabelGroups(
  forms: readonly Element[],
  descendantsByForm: ReadonlyMap<Element, readonly Element[]>,
  cache: ElementReadCache,
  getSelector: (el: Element) => string,
  options?: {
    readonly tables?: readonly Element[];
    readonly visibleDialogs?: ReadonlySet<Element>;
    readonly getScopeTokens?: (el: Element) => readonly string[] | undefined;
  },
): { readonly groups: ExtractedFormLabelFact[]; readonly truncated: boolean } {
  const out: ExtractedFormLabelFact[] = [];
  let truncated = false;
  const tables = options?.tables ?? [];
  const visibleDialogs = options?.visibleDialogs ?? new Set<Element>();
  const getScopeTokens = options?.getScopeTokens;

  if (forms.length > 16) truncated = true;
  for (const form of forms.slice(0, 16)) {
    if (isInertOrAriaHidden(form)) continue;
    const doc = getSafeDocument(form);
    const formDir: LayoutDirection = cache.getStyle(form).direction === 'rtl' ? 'rtl' : 'ltr';
    const members = descendantsByForm.get(form) ?? [];
    const labels = members.filter((el) => {
      if ((el.tagName || '').toUpperCase() !== 'LABEL') return false;
      if (
        typeof el.querySelector === 'function' &&
        el.querySelector('input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]')
      ) {
        return false;
      }
      const r = cache.getRect(el);
      const s = cache.getStyle(el);
      return isVisibleBox(r, s) && !isSrOnlyBox(r, s);
    });
    if (labels.length < 2) continue;

    let horizontalCount = 0;
    let verticalCount = 0;
    let colonCount = 0;
    let logicalEndAlignedCount = 0;
    let logicalStartAlignedCount = 0;
    const widths: number[] = [];
    const atomIds: string[] = [];
    const paired: PairedFormEntry[] = [];
    let countedPairs = 0;

    for (const label of labels) {
      if (countedPairs >= WIRE_CAP_FORM_PAIRS) {
        truncated = true;
        break;
      }
      const lr = cache.getRect(label);
      const ls = cache.getStyle(label);
      const labelDir: LayoutDirection =
        ls.direction === 'rtl' ? 'rtl' : ls.direction === 'ltr' ? 'ltr' : formDir;
      const isRtl = labelDir === 'rtl';
      const text = (label.textContent ?? '').trim();
      if (!text) continue;

      const forId = label.getAttribute('for');
      const ctrl =
        (forId && doc && typeof doc.getElementById === 'function' ? doc.getElementById(forId) : null) ??
        (typeof label.querySelector === 'function' ? label.querySelector('input, select, textarea') : null) ??
        label.nextElementSibling?.querySelector?.('input, select, textarea') ??
        label.nextElementSibling;
      if (!ctrl || isRadioOrCheckboxControl(ctrl)) continue;
      let cr = cache.getRect(ctrl);
      if ((cr.width <= 1 || cr.height <= 1) && ctrl.parentElement) {
        const pr = cache.getRect(ctrl.parentElement);
        if (pr.width > 1 && pr.height > 1) cr = pr;
      }
      if (cr.width <= 0 || cr.height <= 0) continue;

      let matched = false;
      let isHorizontal = false;
      if (cr.top >= lr.bottom - 2 && cr.top - lr.bottom <= 24) {
        verticalCount++;
        matched = true;
      } else if (Math.abs(lr.top + lr.height / 2 - (cr.top + cr.height / 2)) <= 16) {
        horizontalCount++;
        matched = true;
        isHorizontal = true;
        const align = ls.textAlign;
        if (align === 'end' || (!isRtl && align === 'right') || (isRtl && align === 'left')) {
          logicalEndAlignedCount++;
        } else if (align === 'start' || (!isRtl && align === 'left') || (isRtl && align === 'right')) {
          logicalStartAlignedCount++;
        }
      }
      if (!matched) continue;

      paired.push({ lr, cr, horizontal: isHorizontal });
      countedPairs++;
      let hasColon = /[:：]\s*$/.test(text);
      if (!hasColon) {
        const afterStyle = cache.getStyle(label, '::after');
        const afterOp = Number.parseFloat(afterStyle.opacity);
        if (
          afterStyle.display !== 'none' &&
          afterStyle.visibility !== 'hidden' &&
          (!Number.isFinite(afterOp) || afterOp >= 0.05) &&
          /[:：]\s*$/.test(parseCssPseudoText(afterStyle.content))
        ) {
          hasColon = true;
        }
      }
      if (hasColon) colonCount++;
      widths.push(lr.width);
      if (atomIds.length < 12) atomIds.push(getSelector(label));
    }

    const total = horizontalCount + verticalCount;
    if (total < 2) continue;

    let layout: ExtractedFormLabelFact['layout'] = 'unknown';
    if (verticalCount / total >= 0.8) {
      layout = 'vertical-top';
    } else if (horizontalCount / total >= 0.8) {
      const widthSpread = widths.length >= 2 ? Math.max(...widths) - Math.min(...widths) : 0;
      if (logicalEndAlignedCount >= Math.ceil(horizontalCount * 0.8)) {
        layout = 'horizontal-end';
      } else if (logicalStartAlignedCount >= Math.ceil(horizontalCount * 0.8)) {
        layout = widthSpread >= 12 || formDir === 'rtl' ? 'horizontal-start' : 'horizontal-neutral';
      } else if (widthSpread < 12) {
        layout = 'horizontal-neutral';
      } else {
        layout = 'horizontal-start';
      }
    } else {
      layout = 'mixed';
    }

    const archetype = classifyFormArchetype({
      form,
      formRect: cache.getRect(form),
      members,
      paired,
      tables,
      visibleDialogs,
      cache,
    });
    const scopeTokens = getScopeTokens?.(form);

    out.push({
      containerId: getSelector(form),
      archetype,
      layout,
      colonRatio: round2(colonCount / countedPairs),
      pairCount: Math.min(total, WIRE_CAP_FORM_PAIRS),
      atomIds,
      ...(scopeTokens && scopeTokens.length > 0 ? { scopeTokens } : {}),
    });
  }
  return { groups: out, truncated };
}
