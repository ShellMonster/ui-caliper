import { isTransparentBg } from './paint.js';

/** Single-source visual trigger shell climber (height <= 72). */
export function resolveVisualTriggerRect(trigEl: HTMLElement, vw = window.innerWidth): DOMRect {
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
    r.width <= 44 &&
    r.height <= 44 &&
    (trigEl.getAttribute('aria-haspopup') === 'listbox' ||
      trigEl.getAttribute('aria-haspopup') === 'dialog' ||
      trigEl.getAttribute('role') === 'combobox');
  if ((hasBorder || hasBg) && !isEmbeddedCompactListboxTrigger) return r;

  let anc = trigEl.parentElement;
  let depth = 0;
  while (anc && anc !== document.body && depth < 3) {
    depth++;
    const tag = anc.tagName;
    if (
      tag === 'FORM' ||
      tag === 'TABLE' ||
      tag === 'NAV' ||
      tag === 'HEADER' ||
      tag === 'MAIN' ||
      tag === 'SECTION'
    ) {
      break;
    }
    const pr = anc.getBoundingClientRect();
    const ps = window.getComputedStyle(anc);
    const ancHasBorder =
      (Number.parseFloat(ps.borderTopWidth) || 0) >= 0.5 &&
      (Number.parseFloat(ps.borderBottomWidth) || 0) >= 0.5 &&
      ps.borderTopStyle !== 'none' &&
      ps.borderBottomStyle !== 'none';
    const ancHasFourBorders =
      ancHasBorder &&
      (Number.parseFloat(ps.borderLeftWidth) || 0) >= 0.5 &&
      (Number.parseFloat(ps.borderRightWidth) || 0) >= 0.5 &&
      ps.borderLeftStyle !== 'none' &&
      ps.borderRightStyle !== 'none';
    const ancHasBg = !isTransparentBg(ps.backgroundColor);
    const ancHasShadow = ps.boxShadow !== 'none' && ps.boxShadow.length > 4;
    if ((ancHasBorder || ancHasBg || ancHasShadow) && pr.height >= 24 && pr.height <= 72) {
      const hasBlockContent = Boolean(
        anc.querySelector('h1, h2, h3, h4, h5, h6, p, table, nav, form, article, section'),
      );
      const hasWideButton = Array.from(
        anc.querySelectorAll<HTMLElement>('button, a, [role="button"]'),
      ).some((b) => {
        if (b === trigEl || b.contains(trigEl) || trigEl.contains(b)) return false;
        const bs = window.getComputedStyle(b);
        if (bs.display === 'none' || bs.visibility === 'hidden') return false;
        return b.getBoundingClientRect().width >= 56;
      });
      const visibleInputs = Array.from(
        anc.querySelectorAll<HTMLElement>(
          'input:not([type="hidden"]), [role="combobox"], [role="textbox"], [role="searchbox"]',
        ),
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
}
