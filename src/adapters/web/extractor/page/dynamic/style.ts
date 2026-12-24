import { getComposedParentElement } from '../../../page-shared/composed.js';
import { getRealmWindow, round2 } from '../../../page-shared/realm.js';
import { createElementReadCache, type ElementReadCache } from '../../../page-shared/rect-style.js';
import { buildSelector } from '../../../page-shared/selectors.js';
import type {
  DynamicStyleFacts,
  DynamicStyleNode,
  DynamicStyleTarget,
} from '../../wire/dynamic/decode.js';

export const PAGE_MAX_STYLE_TARGETS = 128;
export const PAGE_MAX_STYLE_ANCESTORS = 5;
const PAGE_MAX_SELECTOR_LEN = 512;
const MAX_INLINE_ATTR_LEN = 256;
const MAX_AUTHORED_RULE_SHEETS = 16;
const MAX_AUTHORED_RULE_SCAN = 600;
const MAX_FALLBACK_DOM_WALK = 1500;

interface AuthoredHints {
  gridTemplateColumns?: string;
  width?: string;
  height?: string;
  minWidth?: string;
  scrollbarGutter?: string;
}

function trimScalar(val: string | null | undefined, maxLen = 128): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function isSameOriginStylesheet(sheet: CSSStyleSheet, doc: Document): boolean {
  const href = sheet.href;
  if (!href) return true; // Inline <style> element
  try {
    const base = doc.baseURI || doc.location?.href || 'about:blank';
    const parsed = new URL(href, base);
    const docOrigin = doc.location?.origin;
    if (!docOrigin || docOrigin === 'null') {
      // Opaque document origin: reject external http(s) stylesheets even if CORS-readable
      return false;
    }
    return parsed.origin === docOrigin;
  } catch {
    return false;
  }
}

function matchesMediaCondition(win: Window, mediaText: string | undefined): boolean {
  const cond = mediaText?.trim();
  if (!cond || cond === 'all') return true;
  if (typeof win.matchMedia !== 'function') return false;
  try {
    return win.matchMedia(cond).matches === true;
  } catch {
    return false;
  }
}

type AuthoredPropKey =
  | 'gridTemplateColumns'
  | 'width'
  | 'height'
  | 'minWidth'
  | 'scrollbarGutter';

type Specificity = readonly [number, number, number];

const UNLAYERED_PATH: readonly number[] = [Number.POSITIVE_INFINITY];

/**
 * Compares two hierarchical CSS Cascade Level 5 layer paths (`[topRank, subRank, ...]`).
 * Returns `< 0` when `a` is an earlier/lower-precedence normal layer than `b`, `> 0` when later/higher.
 * Per CSS Cascade 5, sublayers (`[0, 0]` = `a.sub`) belong inside outer layer `a` (`[0]`),
 * so `a.sub` loses to later outer layer `b` (`[1]`) AND loses to un-sublayered rules directly in `a` (`[0]`).
 */
function compareLayerPath(a: readonly number[], b: readonly number[]): number {
  const minLen = Math.min(a.length, b.length);
  for (let i = 0; i < minLen; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  // Shorter path (parent layer) beats longer path (nested sublayer) for normal rules.
  return b.length - a.length;
}

interface CascadeWinner {
  readonly value: string;
  readonly important: boolean;
  readonly inline: boolean;
  readonly layerPath: readonly number[];
  readonly spec: Specificity;
  readonly order: number;
}

type ElementCascadeMap = Partial<Record<AuthoredPropKey, CascadeWinner>>;

function splitTopLevelSelectors(selectorText: string): string[] {
  const parts: string[] = [];
  let depthParen = 0;
  let depthBracket = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < selectorText.length; i++) {
    const ch = selectorText[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depthParen++;
    } else if (ch === ')') {
      depthParen = Math.max(0, depthParen - 1);
    } else if (ch === '[') {
      depthBracket++;
    } else if (ch === ']') {
      depthBracket = Math.max(0, depthBracket - 1);
    } else if (ch === ',' && depthParen === 0 && depthBracket === 0) {
      const part = selectorText.slice(start, i).trim();
      if (part) parts.push(part);
      start = i + 1;
    }
  }
  const tail = selectorText.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function compareSpecificity(a: Specificity, b: Specificity): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

/**
 * Computes CSS Selectors Level 4 specificity `[id, classAttrPseudo, typePseudoEl]` for one
 * single complex selector branch (handling `:where()` = 0, `:is()`/`:not()`/`:has()` = max arg).
 */
function computeSingleSelectorSpecificity(selector: string, depth = 0): Specificity {
  if (depth > 4) return [0, 0, 0];
  let a = 0;
  let b = 0;
  let c = 0;

  let i = 0;
  const len = selector.length;
  while (i < len) {
    const ch = selector[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '>' || ch === '+' || ch === '~' || ch === '*') {
      i++;
      continue;
    }
    if (ch === '[') {
      // Attribute selector: counts as class-level (b += 1)
      b++;
      i++;
      let q = '';
      while (i < len) {
        const c2 = selector[i];
        if (q) {
          if (c2 === '\\') i += 2;
          else {
            if (c2 === q) q = '';
            i++;
          }
        } else if (c2 === '"' || c2 === "'") {
          q = c2;
          i++;
        } else if (c2 === ']') {
          i++;
          break;
        } else {
          i++;
        }
      }
      continue;
    }
    if (ch === '#') {
      a++;
      i++;
      while (i < len && /[A-Za-z0-9_-]|\\/.test(selector[i])) {
        i += selector[i] === '\\' ? 2 : 1;
      }
      continue;
    }
    if (ch === '.') {
      b++;
      i++;
      while (i < len && /[A-Za-z0-9_-]|\\/.test(selector[i])) {
        i += selector[i] === '\\' ? 2 : 1;
      }
      continue;
    }
    if (ch === ':') {
      const isPseudoEl = selector[i + 1] === ':';
      i += isPseudoEl ? 2 : 1;
      const nameStart = i;
      while (i < len && /[A-Za-z0-9_-]/.test(selector[i])) i++;
      const name = selector.slice(nameStart, i).toLowerCase();
      let argContent = '';
      if (selector[i] === '(') {
        let pDepth = 1;
        i++;
        const argStart = i;
        while (i < len && pDepth > 0) {
          if (selector[i] === '(') pDepth++;
          else if (selector[i] === ')') pDepth--;
          if (pDepth > 0) i++;
        }
        argContent = selector.slice(argStart, i);
        if (selector[i] === ')') i++;
      }
      if (isPseudoEl || name === 'before' || name === 'after' || name === 'first-line' || name === 'first-letter') {
        c++;
      } else if (name === 'where') {
        // :where(...) always has specificity 0
      } else if ((name === 'is' || name === 'not' || name === 'has') && argContent) {
        let best: Specificity = [0, 0, 0];
        for (const sub of splitTopLevelSelectors(argContent)) {
          const sp = computeSingleSelectorSpecificity(sub, depth + 1);
          if (compareSpecificity(sp, best) > 0) best = sp;
        }
        a += best[0];
        b += best[1];
        c += best[2];
      } else if (name) {
        b++;
      }
      continue;
    }
    if (/[A-Za-z_-]/.test(ch)) {
      c++;
      while (i < len && /[A-Za-z0-9_-]|\\/.test(selector[i])) {
        i += selector[i] === '\\' ? 2 : 1;
      }
      continue;
    }
    i++;
  }
  return [a, b, c];
}

function matchingSpecificityForElement(el: Element, selectorText: string): Specificity | null {
  const branches = splitTopLevelSelectors(selectorText);
  let best: Specificity | null = null;
  for (let i = 0; i < branches.length; i++) {
    const branch = branches[i];
    let matched = false;
    try {
      matched = el.matches(branch);
    } catch {
      matched = false;
    }
    if (!matched) continue;
    const sp = computeSingleSelectorSpecificity(branch);
    if (!best || compareSpecificity(sp, best) > 0) {
      best = sp;
    }
  }
  return best;
}

/**
 * CSS Cascade Level 5 precedence:
 * 1. `!important` beats normal declarations.
 * 2. Inline styles beat stylesheet rules within the same importance band.
 * 3. Between stylesheet rules in different cascade layers:
 *    - Normal: unlayered (`Infinity`) > later `@layer` > earlier `@layer` (beats specificity!).
 *    - `!important`: earlier `@layer` > later `@layer` > unlayered (`Infinity`).
 * 4. Within the same layer: higher specificity `[a, b, c]`, then later source order.
 */
function beatsCurrentWinner(next: CascadeWinner, cur: CascadeWinner | undefined): boolean {
  if (!cur) return true;
  if (next.important !== cur.important) return next.important;
  if (next.inline !== cur.inline) return next.inline;
  if (!next.inline) {
    const layerCmp = compareLayerPath(next.layerPath, cur.layerPath);
    if (layerCmp !== 0) {
      return next.important ? layerCmp < 0 : layerCmp > 0;
    }
    const cmp = compareSpecificity(next.spec, cur.spec);
    if (cmp !== 0) return cmp > 0;
  }
  return next.order >= cur.order;
}

function readInlineCascade(el: Element): ElementCascadeMap {
  const map: ElementCascadeMap = {};
  const styleAttr = el.getAttribute('style');
  if (!styleAttr || styleAttr.length > MAX_INLINE_ATTR_LEN * 8) return map;

  const decls = styleAttr.split(';');
  for (let i = 0; i < decls.length; i++) {
    const colon = decls[i].indexOf(':');
    if (colon <= 0) continue;
    const prop = decls[i].slice(0, colon).trim().toLowerCase();
    const rawVal = decls[i].slice(colon + 1).trim();
    const important = /!\s*important\s*$/i.test(rawVal);
    const val = trimScalar(rawVal.replace(/!\s*important\s*$/i, ''), MAX_INLINE_ATTR_LEN);
    if (!val) continue;

    let key: AuthoredPropKey | null = null;
    if (prop === 'grid-template-columns') key = 'gridTemplateColumns';
    else if (prop === 'width') key = 'width';
    else if (prop === 'height') key = 'height';
    else if (prop === 'min-width') key = 'minWidth';
    else if (prop === 'scrollbar-gutter') key = 'scrollbarGutter';
    if (!key) continue;

    const candidate: CascadeWinner = {
      value: val,
      important,
      inline: true,
      layerPath: UNLAYERED_PATH,
      spec: [0, 0, 0],
      order: i,
    };
    if (beatsCurrentWinner(candidate, map[key])) {
      map[key] = candidate;
    }
  }
  return map;
}

function collectSameOriginAuthoredHints(
  doc: Document,
  win: Window,
  elements: readonly Element[],
): Map<Element, AuthoredHints> {
  const cascadeByEl = new Map<Element, ElementCascadeMap>();
  for (const el of elements) {
    cascadeByEl.set(el, readInlineCascade(el));
  }

  const sheets = doc.styleSheets;
  let scannedRules = 0;
  let ruleOrder = 0;
  const layerPathByName = new Map<string, readonly number[]>();
  const childCountByParent = new Map<string, number>();
  let anonLayerCounter = 0;

  const registerLayer = (fullName: string): readonly number[] => {
    const existing = layerPathByName.get(fullName);
    if (existing) return existing;
    const segments = fullName.split('.').filter(Boolean);
    let prefix = '';
    let path: readonly number[] = [];
    for (let s = 0; s < segments.length; s++) {
      const parentKey = prefix;
      prefix = prefix ? `${prefix}.${segments[s]}` : segments[s];
      let segPath = layerPathByName.get(prefix);
      if (!segPath) {
        const nextIdx = childCountByParent.get(parentKey) ?? 0;
        childCountByParent.set(parentKey, nextIdx + 1);
        segPath = [...path, nextIdx];
        layerPathByName.set(prefix, segPath);
      }
      path = segPath;
    }
    return path.length > 0 ? path : UNLAYERED_PATH;
  };

  if (sheets && typeof sheets.length === 'number') {
    const sheetLimit = Math.min(sheets.length, MAX_AUTHORED_RULE_SHEETS);

    const applyProp = (
      elMap: ElementCascadeMap,
      key: AuthoredPropKey,
      decl: CSSStyleDeclaration,
      cssProp: string,
      layerPath: readonly number[],
      spec: Specificity,
      order: number,
    ): void => {
      const val = trimScalar(decl.getPropertyValue(cssProp), MAX_INLINE_ATTR_LEN);
      if (!val) return;
      const important = decl.getPropertyPriority(cssProp).toLowerCase() === 'important';
      const candidate: CascadeWinner = {
        value: val,
        important,
        inline: false,
        layerPath,
        spec,
        order,
      };
      if (beatsCurrentWinner(candidate, elMap[key])) {
        elMap[key] = candidate;
      }
    };

    const scanRuleList = (
      rules: CSSRuleList,
      depth: number,
      layerPrefix: string,
      currentLayerPath: readonly number[],
    ): void => {
      if (depth > 4 || scannedRules >= MAX_AUTHORED_RULE_SCAN) return;
      for (let i = 0; i < rules.length && scannedRules < MAX_AUTHORED_RULE_SCAN; i++) {
        scannedRules++;
        const rule = rules[i];
        if (!rule) continue;
        const ctorName = rule.constructor?.name ?? '';

        if (rule.type === 1) {
          const styleRule = rule as CSSStyleRule;
          const decl = styleRule.style;
          if (!decl) continue;
          const hasAny =
            Boolean(decl.getPropertyValue('grid-template-columns')) ||
            Boolean(decl.getPropertyValue('width')) ||
            Boolean(decl.getPropertyValue('height')) ||
            Boolean(decl.getPropertyValue('min-width')) ||
            Boolean(decl.getPropertyValue('scrollbar-gutter'));
          if (!hasAny) continue;
          const sel = styleRule.selectorText;
          if (!sel || sel.length > 256) continue;
          ruleOrder++;
          for (const el of elements) {
            const spec = matchingSpecificityForElement(el, sel);
            if (!spec) continue;
            const elMap = cascadeByEl.get(el)!;
            applyProp(elMap, 'gridTemplateColumns', decl, 'grid-template-columns', currentLayerPath, spec, ruleOrder);
            applyProp(elMap, 'width', decl, 'width', currentLayerPath, spec, ruleOrder);
            applyProp(elMap, 'height', decl, 'height', currentLayerPath, spec, ruleOrder);
            applyProp(elMap, 'minWidth', decl, 'min-width', currentLayerPath, spec, ruleOrder);
            applyProp(elMap, 'scrollbarGutter', decl, 'scrollbar-gutter', currentLayerPath, spec, ruleOrder);
          }
        } else if (rule.type === 4) {
          const mediaRule = rule as CSSMediaRule;
          const cond = mediaRule.conditionText ?? mediaRule.media?.mediaText ?? '';
          if (!matchesMediaCondition(win, cond)) continue;
          try {
            if (mediaRule.cssRules && mediaRule.cssRules.length > 0) {
              scanRuleList(mediaRule.cssRules, depth + 1, layerPrefix, currentLayerPath);
            }
          } catch {
            // Inaccessible nested rules
          }
        } else if (rule.type === 12) {
          const supportsRule = rule as CSSSupportsRule;
          const cond = supportsRule.conditionText ?? '';
          if (cond && typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
            try {
              if (!CSS.supports(cond)) continue;
            } catch {
              continue;
            }
          }
          try {
            if (supportsRule.cssRules && supportsRule.cssRules.length > 0) {
              scanRuleList(supportsRule.cssRules, depth + 1, layerPrefix, currentLayerPath);
            }
          } catch {
            // Inaccessible nested rules
          }
        } else if (
          ctorName === 'CSSLayerStatementRule' ||
          ('nameList' in rule && !('cssRules' in rule))
        ) {
          const names = (rule as unknown as { nameList?: readonly string[] }).nameList;
          if (names && typeof names.length === 'number') {
            for (let n = 0; n < names.length; n++) {
              const nm = trimScalar(names[n]);
              if (!nm) continue;
              registerLayer(layerPrefix ? `${layerPrefix}.${nm}` : nm);
            }
          }
        } else if (
          ctorName === 'CSSLayerBlockRule' ||
          ('name' in rule && 'cssRules' in rule && !('containerQuery' in rule) && !('containerName' in rule))
        ) {
          const rawName = trimScalar((rule as unknown as { name?: string }).name);
          const seg = rawName || `__anon_${++anonLayerCounter}`;
          const fullName = layerPrefix ? `${layerPrefix}.${seg}` : seg;
          const path = registerLayer(fullName);
          try {
            const nested = (rule as CSSGroupingRule).cssRules;
            if (nested && nested.length > 0) {
              scanRuleList(nested, depth + 1, fullName, path);
            }
          } catch {
            // Inaccessible layer block
          }
        }
        // Intentionally skip unverified conditional grouping rules such as `@container`
        // (`CSSContainerRule`), `@starting-style`, and `@scope` so unmatched conditional
        // declarations never fabricate false `supported` attribution.
      }
    };

    for (let s = 0; s < sheetLimit && scannedRules < MAX_AUTHORED_RULE_SCAN; s++) {
      const sheet = sheets[s];
      if (!sheet || sheet.disabled) continue;
      if (!isSameOriginStylesheet(sheet, doc)) continue;
      if (!matchesMediaCondition(win, sheet.media?.mediaText)) continue;
      try {
        const rules = sheet.cssRules;
        if (rules) scanRuleList(rules, 0, '', UNLAYERED_PATH);
      } catch {
        // Inaccessible stylesheet — skip safely
      }
    }
  }

  const out = new Map<Element, AuthoredHints>();
  for (const [el, elMap] of cascadeByEl) {
    const hints: AuthoredHints = {
      ...(elMap.gridTemplateColumns ? { gridTemplateColumns: elMap.gridTemplateColumns.value } : {}),
      ...(elMap.width ? { width: elMap.width.value } : {}),
      ...(elMap.height ? { height: elMap.height.value } : {}),
      ...(elMap.minWidth ? { minWidth: elMap.minWidth.value } : {}),
      ...(elMap.scrollbarGutter ? { scrollbarGutter: elMap.scrollbarGutter.value } : {}),
    };
    if (Object.keys(hints).length > 0) {
      out.set(el, hints);
    }
  }
  return out;
}

function readStyleNode(
  el: Element,
  selector: string,
  cache: ElementReadCache,
  authored?: AuthoredHints,
): DynamicStyleNode {
  const cs = cache.getStyle(el);
  const rect = cache.getRect(el);
  const htmlEl = el as HTMLElement;
  const imgEl = el.tagName === 'IMG' ? (el as HTMLImageElement) : null;

  const scrollWidth =
    typeof htmlEl.scrollWidth === 'number' && Number.isFinite(htmlEl.scrollWidth)
      ? round2(htmlEl.scrollWidth)
      : round2(rect.width);
  const clientWidth =
    typeof htmlEl.clientWidth === 'number' && Number.isFinite(htmlEl.clientWidth)
      ? round2(htmlEl.clientWidth)
      : round2(rect.width);
  const scrollHeight =
    typeof htmlEl.scrollHeight === 'number' && Number.isFinite(htmlEl.scrollHeight)
      ? round2(htmlEl.scrollHeight)
      : round2(rect.height);
  const clientHeight =
    typeof htmlEl.clientHeight === 'number' && Number.isFinite(htmlEl.clientHeight)
      ? round2(htmlEl.clientHeight)
      : round2(rect.height);

  return {
    selector,
    tag: el.tagName.toLowerCase(),
    display: trimScalar(cs.display),
    position: trimScalar(cs.position),
    minWidth: trimScalar(cs.minWidth),
    overflow: trimScalar(cs.overflow),
    overflowX: trimScalar(cs.overflowX),
    overflowY: trimScalar(cs.overflowY),
    flexShrink: trimScalar(cs.flexShrink),
    flexWrap: trimScalar(cs.flexWrap),
    flexDirection: trimScalar(cs.flexDirection),
    gridTemplateColumns: trimScalar(cs.gridTemplateColumns),
    lineHeight: trimScalar(cs.lineHeight),
    paddingTop: trimScalar(cs.paddingTop),
    paddingBottom: trimScalar(cs.paddingBottom),
    width: trimScalar(cs.width),
    height: trimScalar(cs.height),
    objectFit: trimScalar(cs.objectFit),
    scrollbarGutter: trimScalar(cs.getPropertyValue?.('scrollbar-gutter') ?? ''),
    fontSize: trimScalar(cs.fontSize),
    scrollWidth,
    clientWidth,
    scrollHeight,
    clientHeight,
    ...(imgEl && Number.isFinite(imgEl.naturalWidth) && Number.isFinite(imgEl.naturalHeight)
      ? {
          naturalWidth: Math.max(0, Math.round(imgEl.naturalWidth)),
          naturalHeight: Math.max(0, Math.round(imgEl.naturalHeight)),
        }
      : {}),
    ...(authored?.gridTemplateColumns
      ? { authoredGridTemplateColumns: authored.gridTemplateColumns }
      : {}),
    ...(authored?.width ? { authoredWidth: authored.width } : {}),
    ...(authored?.height ? { authoredHeight: authored.height } : {}),
    ...(authored?.minWidth ? { authoredMinWidth: authored.minWidth } : {}),
    ...(authored?.scrollbarGutter ? { authoredScrollbarGutter: authored.scrollbarGutter } : {}),
  };
}

function queryElementsForStyleSampling(
  doc: Document,
  targetSelectors: readonly string[] | undefined,
  preIndexedElements: readonly Element[] | undefined,
  maxTargets: number,
): { readonly elements: Element[]; readonly truncated: boolean } {
  const seen = new Set<Element>();
  const elements: Element[] = [];
  let truncated = false;

  const pushEl = (el: Element | null): void => {
    if (!el || seen.has(el)) return;
    if (elements.length >= maxTargets) {
      truncated = true;
      return;
    }
    seen.add(el);
    elements.push(el);
  };

  if (preIndexedElements && preIndexedElements.length > 0) {
    for (let i = 0; i < preIndexedElements.length; i++) {
      pushEl(preIndexedElements[i]);
    }
    return { elements, truncated };
  }

  if (targetSelectors && targetSelectors.length > 0) {
    for (let i = 0; i < targetSelectors.length; i++) {
      const sel = targetSelectors[i];
      if (!sel) continue;
      try {
        pushEl(doc.querySelector(sel));
      } catch {
        // Ignore invalid selector
      }
    }
    return { elements, truncated };
  }

  const root = doc.body ?? doc.documentElement;
  if (!root || typeof doc.createTreeWalker !== 'function') {
    return { elements, truncated };
  }
  const walker = doc.createTreeWalker(root, 1);
  let visited = 0;
  let cur = walker.nextNode() as Element | null;
  while (cur && visited < MAX_FALLBACK_DOM_WALK) {
    visited++;
    const tag = cur.tagName;
    if (
      tag === 'BUTTON' ||
      tag === 'A' ||
      tag === 'INPUT' ||
      tag === 'SELECT' ||
      tag === 'TEXTAREA' ||
      tag === 'IMG' ||
      tag === 'H1' ||
      tag === 'H2' ||
      tag === 'H3' ||
      tag === 'H4' ||
      tag === 'ARTICLE' ||
      tag === 'SECTION' ||
      tag === 'NAV' ||
      tag === 'MAIN' ||
      tag === 'DIALOG' ||
      cur.getAttribute('role') !== null
    ) {
      pushEl(cur);
      if (truncated) break;
    }
    cur = walker.nextNode() as Element | null;
  }

  // Honest truncation reporting: if the walk cap stopped traversal with unvisited nodes remaining,
  // mark truncated=true so downstream callers know elements beyond the cap were not inspected.
  if (cur !== null && visited >= MAX_FALLBACK_DOM_WALK) {
    truncated = true;
  }

  return { elements, truncated };
}

/**
 * Samples bounded computed CSS scalar facts for up to 128 target elements and up to
 * 5 composed ancestors per target, deduplicating shared ancestor records.
 * Strictly read-only: zero DOM writes, zero CSSStyleDeclaration/HTML/input-value leakage.
 * Evaluates active `@media` conditions and enforces strict same-origin stylesheet rules.
 */
export function collectStyleFactsInBrowser(
  doc: Document,
  options: {
    readonly targetSelectors?: readonly string[];
    readonly preIndexedElements?: readonly Element[];
    readonly maxTargets?: number;
    readonly maxAncestors?: number;
    readonly cache?: ElementReadCache;
  } = {},
): DynamicStyleFacts {
  const win = getRealmWindow(doc.documentElement);
  const cache = options.cache ?? createElementReadCache(win);
  const maxTargets = Math.max(
    1,
    Math.min(PAGE_MAX_STYLE_TARGETS, Math.floor(options.maxTargets ?? PAGE_MAX_STYLE_TARGETS)),
  );
  const maxAncestors = Math.max(
    0,
    Math.min(PAGE_MAX_STYLE_ANCESTORS, Math.floor(options.maxAncestors ?? PAGE_MAX_STYLE_ANCESTORS)),
  );

  const { elements, truncated } = queryElementsForStyleSampling(
    doc,
    options.targetSelectors,
    options.preIndexedElements,
    maxTargets,
  );

  const uniqueElements: Element[] = [];
  const elementToSelector = new Map<Element, string>();
  const usedSelectors = new Set<string>();
  const targetChains: Array<{ readonly target: Element; readonly ancestors: Element[] }> = [];
  let selectorTruncated = false;

  const registerElement = (el: Element): string => {
    let sel = elementToSelector.get(el);
    if (!sel) {
      let candidate = buildSelector(el);
      if (candidate.length > PAGE_MAX_SELECTOR_LEN) {
        selectorTruncated = true;
        const suffix = `@${uniqueElements.length}`;
        candidate = `${candidate.slice(0, PAGE_MAX_SELECTOR_LEN - suffix.length)}${suffix}`;
      }
      if (usedSelectors.has(candidate)) {
        const suffix = `@${uniqueElements.length}`;
        candidate =
          candidate.length + suffix.length <= PAGE_MAX_SELECTOR_LEN
            ? `${candidate}${suffix}`
            : `${candidate.slice(0, PAGE_MAX_SELECTOR_LEN - suffix.length)}${suffix}`;
      }
      sel = candidate;
      usedSelectors.add(sel);
      elementToSelector.set(el, sel);
      uniqueElements.push(el);
    }
    return sel;
  };

  for (const el of elements) {
    registerElement(el);
    const ancestors: Element[] = [];
    const seenChain = new Set<Element>([el]);
    let cur = getComposedParentElement(el);
    let depth = 0;
    while (cur && depth < maxAncestors) {
      if (seenChain.has(cur)) break;
      seenChain.add(cur);
      registerElement(cur);
      ancestors.push(cur);
      if (cur === doc.documentElement) break;
      cur = getComposedParentElement(cur);
      depth++;
    }
    targetChains.push({ target: el, ancestors });
  }

  const authoredHints = collectSameOriginAuthoredHints(doc, win, uniqueElements);

  const nodes: DynamicStyleNode[] = [];
  for (const el of uniqueElements) {
    const sel = elementToSelector.get(el)!;
    nodes.push(readStyleNode(el, sel, cache, authoredHints.get(el)));
  }

  const targets: DynamicStyleTarget[] = targetChains.map(({ target, ancestors }) => ({
    selector: elementToSelector.get(target)!,
    ancestorSelectors: ancestors.map((a) => elementToSelector.get(a)!),
  }));

  const docEl = doc.documentElement;
  const bodyEl = doc.body;
  const rootStyle = docEl ? cache.getStyle(docEl) : undefined;
  const bodyStyle = bodyEl ? cache.getStyle(bodyEl) : undefined;
  const innerWidth =
    typeof win.innerWidth === 'number' && Number.isFinite(win.innerWidth)
      ? round2(win.innerWidth)
      : 0;
  const docClientWidth =
    docEl && typeof docEl.clientWidth === 'number' && Number.isFinite(docEl.clientWidth)
      ? round2(docEl.clientWidth)
      : innerWidth;

  return {
    targets,
    nodes,
    truncated: truncated || selectorTruncated,
    viewportScrollbar: {
      innerWidth,
      clientWidth: docClientWidth,
      scrollbarWidthPx: round2(Math.max(0, innerWidth - docClientWidth)),
      rootScrollbarGutter: trimScalar(rootStyle?.getPropertyValue?.('scrollbar-gutter') ?? ''),
      rootOverflowY: trimScalar(rootStyle?.overflowY ?? ''),
      bodyOverflowY: trimScalar(bodyStyle?.overflowY ?? ''),
    },
  };
}
