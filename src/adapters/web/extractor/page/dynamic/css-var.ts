/**
 * Resolves `var(--prop, fallback)` expressions against an element's computed custom properties
 * (bounded depth, browser-linker safe) so `authoredGridTemplateColumns` reflects the active
 * branch rather than an unused fallback literal.
 */
export function resolveAuthoredCssVars(
  raw: string,
  cs: CSSStyleDeclaration,
  depth = 0,
): string {
  if (depth >= 6 || !raw.toLowerCase().includes('var(')) return raw;
  const lower = raw.toLowerCase();
  let out = '';
  let i = 0;
  while (i < raw.length) {
    if (lower.startsWith('var(', i) && (i === 0 || !/[a-z0-9_-]/i.test(lower[i - 1]))) {
      let paren = 1;
      let j = i + 4;
      let commaIdx = -1;
      while (j < raw.length && paren > 0) {
        const ch = raw[j];
        if (ch === '(') paren++;
        else if (ch === ')') paren--;
        else if (ch === ',' && paren === 1 && commaIdx === -1) commaIdx = j;
        j++;
      }
      if (paren !== 0) {
        out += raw.slice(i);
        break;
      }
      const nameEnd = commaIdx === -1 ? j - 1 : commaIdx;
      const propName = raw.slice(i + 4, nameEnd).trim();
      const fallback = commaIdx === -1 ? '' : raw.slice(commaIdx + 1, j - 1).trim();
      if (propName.startsWith('--')) {
        const resolved = (cs.getPropertyValue?.(propName) ?? '').trim();
        if (resolved.length > 0) {
          out += resolveAuthoredCssVars(resolved, cs, depth + 1);
        } else if (fallback.length > 0) {
          out += resolveAuthoredCssVars(fallback, cs, depth + 1);
        }
      } else {
        out += raw.slice(i, j);
      }
      i = j;
    } else {
      out += raw[i];
      i++;
    }
  }
  return out;
}
