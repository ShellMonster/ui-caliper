import type { DynamicMediaQueriesFacts } from '../../wire/dynamic/decode.js';

export const PAGE_MAX_STYLESHEETS = 32;
export const PAGE_MAX_CSS_RULES = 2000;
export const PAGE_MAX_RULE_DEPTH = 4;
export const PAGE_MAX_MEDIA_BREAKPOINTS = 64;

const MIN_CRITICAL_WIDTH = 200;
const MAX_CRITICAL_WIDTH = 3840;
/**
 * Per CSS Media Queries Level 4 §1.2, `em` and `rem` in `@media` ALWAYS evaluate against
 * the browser's initial font-size (16px), NEVER author declarations on `html` / `:root`.
 */
const MEDIA_INITIAL_FONT_SIZE_PX = 16;

function isSameOriginStylesheet(sheet: CSSStyleSheet, doc: Document): boolean {
  const href = sheet.href;
  if (!href) return true; // Inline <style> element
  try {
    const base = doc.baseURI || doc.location?.href || 'about:blank';
    const parsed = new URL(href, base);
    const docOrigin = doc.location?.origin;
    if (!docOrigin || docOrigin === 'null') {
      return false;
    }
    return parsed.origin === docOrigin;
  } catch {
    return false;
  }
}

function toPx(value: number, unit: string): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const u = unit.toLowerCase();
  if (u === 'px') return Math.round(value);
  if (u === 'em' || u === 'rem') return Math.round(value * MEDIA_INITIAL_FONT_SIZE_PX);
  return null;
}

function extractWidthsFromMediaText(mediaText: string, targetSet: Set<number>): void {
  const pushCritical = (px: number | null, delta: -1 | 1): void => {
    if (px === null) return;
    if (px >= MIN_CRITICAL_WIDTH && px <= MAX_CRITICAL_WIDTH) {
      targetSet.add(px);
    }
    const adjacent = px + delta;
    if (adjacent >= MIN_CRITICAL_WIDTH && adjacent <= MAX_CRITICAL_WIDTH) {
      targetSet.add(adjacent);
    }
  };

  // Classic syntax: (min-width: 768px) / (max-width: 1024px) / (min-width: 50rem)
  const classicRe = /\(\s*(min-width|max-width)\s*:\s*([0-9]+(?:\.[0-9]+)?)\s*(px|em|rem)\s*\)/gi;
  let match: RegExpExecArray | null;
  while ((match = classicRe.exec(mediaText)) !== null) {
    const kind = match[1].toLowerCase();
    const px = toPx(Number(match[2]), match[3]);
    pushCritical(px, kind === 'min-width' ? -1 : 1);
  }

  // Range syntax: (width >= 768px), (width <= 1023px), (width > 768px), (width < 768px)
  const rangeRightRe = /\bwidth\s*(>=|<=|>|<)\s*([0-9]+(?:\.[0-9]+)?)\s*(px|em|rem)\b/gi;
  while ((match = rangeRightRe.exec(mediaText)) !== null) {
    const op = match[1];
    const px = toPx(Number(match[2]), match[3]);
    pushCritical(px, op === '>=' || op === '<' ? -1 : 1);
  }

  // Reversed range syntax: (768px <= width), (1024px >= width)
  const rangeLeftRe = /\b([0-9]+(?:\.[0-9]+)?)\s*(px|em|rem)\s*(<=|>=|<|>)\s*width\b/gi;
  while ((match = rangeLeftRe.exec(mediaText)) !== null) {
    const px = toPx(Number(match[1]), match[2]);
    const op = match[3];
    pushCritical(px, op === '<=' || op === '>' ? -1 : 1);
  }
}

/**
 * Extracts critical responsive breakpoint widths (±1px around `@media (min-width/max-width)`
 * and Media Queries Level 4 width ranges) strictly from same-origin readable `document.styleSheets`.
 * - Enforces same-origin `sheet.href` guard (excludes cross-origin stylesheets even when CORS-readable).
 * - Evaluates `rem`/`em` against the CSS initial font-size (16px) per Media Queries Level 4.
 * - Strictly bounded by stylesheet count, rule count, recursion depth, and output cap.
 */
export function collectMediaQueryBreakpointsInBrowser(
  doc: Document,
  options: {
    readonly maxSheets?: number;
    readonly maxRules?: number;
    readonly maxDepth?: number;
    readonly maxBreakpoints?: number;
  } = {},
): DynamicMediaQueriesFacts {
  const maxSheets = Math.max(
    1,
    Math.min(PAGE_MAX_STYLESHEETS, Math.floor(options.maxSheets ?? PAGE_MAX_STYLESHEETS)),
  );
  const maxRules = Math.max(
    1,
    Math.min(PAGE_MAX_CSS_RULES, Math.floor(options.maxRules ?? PAGE_MAX_CSS_RULES)),
  );
  const maxDepth = Math.max(
    1,
    Math.min(PAGE_MAX_RULE_DEPTH, Math.floor(options.maxDepth ?? PAGE_MAX_RULE_DEPTH)),
  );
  const maxBreakpoints = Math.max(
    1,
    Math.min(
      PAGE_MAX_MEDIA_BREAKPOINTS,
      Math.floor(options.maxBreakpoints ?? PAGE_MAX_MEDIA_BREAKPOINTS),
    ),
  );

  const criticalSet = new Set<number>();
  let sheetsScanned = 0;
  let skippedCrossOriginSheets = 0;
  let rulesScanned = 0;
  let truncated = false;

  const sheets = doc.styleSheets;
  if (!sheets || typeof sheets.length !== 'number') {
    return {
      criticalWidths: [],
      sheetsScanned: 0,
      skippedCrossOriginSheets: 0,
      rulesScanned: 0,
      truncated: false,
    };
  }

  const visitRuleList = (rules: CSSRuleList, depth: number): void => {
    if (depth > maxDepth) {
      truncated = true;
      return;
    }
    for (let i = 0; i < rules.length; i++) {
      if (rulesScanned >= maxRules) {
        truncated = true;
        return;
      }
      rulesScanned++;
      const rule = rules[i];
      if (!rule) continue;
      // CSSRule.MEDIA_RULE === 4
      if (rule.type === 4) {
        const mediaRule = rule as CSSMediaRule;
        const text = mediaRule.conditionText ?? mediaRule.media?.mediaText ?? '';
        if (text) {
          extractWidthsFromMediaText(text, criticalSet);
        }
        try {
          if (mediaRule.cssRules && mediaRule.cssRules.length > 0) {
            visitRuleList(mediaRule.cssRules, depth + 1);
          }
        } catch {
          // Ignore inaccessible nested rules
        }
      } else if ('cssRules' in rule) {
        try {
          const nested = (rule as CSSGroupingRule).cssRules;
          if (nested && nested.length > 0) {
            visitRuleList(nested, depth + 1);
          }
        } catch {
          // Ignore inaccessible grouping rule
        }
      }
    }
  };

  const totalSheets = sheets.length;
  if (totalSheets > maxSheets) {
    truncated = true;
  }
  const sheetCount = Math.min(totalSheets, maxSheets);

  for (let s = 0; s < sheetCount; s++) {
    const sheet = sheets[s];
    if (!sheet || sheet.disabled) continue;

    // Enforce strict same-origin policy BEFORE inspecting sheet.media or sheet.cssRules
    if (!isSameOriginStylesheet(sheet, doc)) {
      skippedCrossOriginSheets++;
      continue;
    }

    if (sheet.media?.mediaText) {
      extractWidthsFromMediaText(sheet.media.mediaText, criticalSet);
    }

    let rules: CSSRuleList | null = null;
    try {
      rules = sheet.cssRules;
    } catch {
      skippedCrossOriginSheets++;
      continue;
    }
    sheetsScanned++;
    if (rules) {
      visitRuleList(rules, 0);
    }
  }

  const sortedDesc = [...criticalSet].sort((a, b) => b - a);
  if (sortedDesc.length > maxBreakpoints) {
    truncated = true;
  }

  return {
    criticalWidths: sortedDesc.slice(0, maxBreakpoints),
    sheetsScanned,
    skippedCrossOriginSheets,
    rulesScanned,
    truncated,
  };
}
