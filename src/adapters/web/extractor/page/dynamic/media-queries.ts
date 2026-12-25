import { isSameOriginStylesheet } from '../../../page-shared/state.js';
import type { DynamicMediaQueriesFacts } from '../../wire/dynamic/decode.js';
import {
  MAX_MEDIA_BREAKPOINTS,
  MAX_MEDIA_CRITICAL_WIDTH,
  MAX_MEDIA_RULE_DEPTH,
  MAX_MEDIA_RULES,
  MAX_MEDIA_SHEETS,
  MIN_MEDIA_CRITICAL_WIDTH,
} from '../../wire/limits.js';

const MIN_CRITICAL_WIDTH = MIN_MEDIA_CRITICAL_WIDTH;
const MAX_CRITICAL_WIDTH = MAX_MEDIA_CRITICAL_WIDTH;
/**
 * Per CSS Media Queries Level 4 §1.2, `em` and `rem` in `@media` ALWAYS evaluate against
 * the browser's initial font-size (16px), NEVER author declarations on `html` / `:root`.
 */
const MEDIA_INITIAL_FONT_SIZE_PX = 16;

function toExactPx(value: number, unit: string): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const u = unit.toLowerCase();
  if (u === 'px') return value;
  if (u === 'em' || u === 'rem') return value * MEDIA_INITIAL_FONT_SIZE_PX;
  return null;
}

function extractWidthsFromMediaText(mediaText: string, targetSet: Set<number>): void {
  const pushPair = (a: number, b: number): void => {
    if (a >= MIN_CRITICAL_WIDTH && a <= MAX_CRITICAL_WIDTH) targetSet.add(a);
    if (b >= MIN_CRITICAL_WIDTH && b <= MAX_CRITICAL_WIDTH) targetSet.add(b);
  };

  /**
   * Aligns integer viewport sampling pairs with `window.matchMedia` transitions for fractional values:
   * - `>=` / `min-width`: match at `ceil(px)`, miss at `ceil(px) - 1`
   * - `<=` / `max-width`: match at `floor(px)`, miss at `floor(px) + 1`
   * - `>`: match at `floor(px) + 1`, miss at `floor(px)`
   * - `<`: match at `ceil(px) - 1`, miss at `ceil(px)`
   */
  const pushForOp = (px: number | null, op: '>=' | '<=' | '>' | '<'): void => {
    if (px === null) return;
    if (op === '>=' || op === '<') {
      const c = Math.ceil(px);
      pushPair(c, c - 1);
    } else {
      const f = Math.floor(px);
      pushPair(f, f + 1);
    }
  };

  // Classic syntax: (min-width: 768px) / (max-width: 1024px) / (min-width: 50rem)
  const classicRe = /\(\s*(min-width|max-width)\s*:\s*([0-9]+(?:\.[0-9]+)?)\s*(px|em|rem)\s*\)/gi;
  let match: RegExpExecArray | null;
  while ((match = classicRe.exec(mediaText)) !== null) {
    const kind = match[1].toLowerCase();
    const px = toExactPx(Number(match[2]), match[3]);
    pushForOp(px, kind === 'min-width' ? '>=' : '<=');
  }

  // Range syntax: (width >= 768px), (width <= 1023px), (width > 768px), (width < 768px)
  const rangeRightRe = /\bwidth\s*(>=|<=|>|<)\s*([0-9]+(?:\.[0-9]+)?)\s*(px|em|rem)\b/gi;
  while ((match = rangeRightRe.exec(mediaText)) !== null) {
    const op = match[1] as '>=' | '<=' | '>' | '<';
    const px = toExactPx(Number(match[2]), match[3]);
    pushForOp(px, op);
  }

  // Reversed range syntax: (768px <= width), (1024px >= width)
  const rangeLeftRe = /\b([0-9]+(?:\.[0-9]+)?)\s*(px|em|rem)\s*(<=|>=|<|>)\s*width\b/gi;
  while ((match = rangeLeftRe.exec(mediaText)) !== null) {
    const px = toExactPx(Number(match[1]), match[2]);
    const op = match[3];
    // Reverse operator so `width <op> px` holds: `px <= width` <=> `width >= px`, etc.
    const normalizedOp: '>=' | '<=' | '>' | '<' =
      op === '<=' ? '>=' : op === '>=' ? '<=' : op === '<' ? '>' : '<';
    pushForOp(px, normalizedOp);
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
    Math.min(MAX_MEDIA_SHEETS, Math.floor(options.maxSheets ?? MAX_MEDIA_SHEETS)),
  );
  const maxRules = Math.max(
    1,
    Math.min(MAX_MEDIA_RULES, Math.floor(options.maxRules ?? MAX_MEDIA_RULES)),
  );
  const maxDepth = Math.max(
    1,
    Math.min(MAX_MEDIA_RULE_DEPTH, Math.floor(options.maxDepth ?? MAX_MEDIA_RULE_DEPTH)),
  );
  const maxBreakpoints = Math.max(
    1,
    Math.min(
      MAX_MEDIA_BREAKPOINTS,
      Math.floor(options.maxBreakpoints ?? MAX_MEDIA_BREAKPOINTS),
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
