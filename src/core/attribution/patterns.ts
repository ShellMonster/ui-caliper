import type { FindingRule } from '../rule-catalog.js';
import type { ReportLang } from '../types/base.js';
import type {
  CssPropertyName,
  CssRootCauseHint,
  CssRootCausePatternId,
} from '../types/l0/extensions.js';
import type { OpticalTextMetrics } from '../types/l0/finding.js';
import type { LockShiftComparison } from '../dynamic/lock-shift.js';
import { formatRootCauseText, ROOT_CAUSE_CATALOG } from './catalog.js';

/** Pure scalar style snapshot for one element (mirrors wire DynamicStyleNode in core). */
export interface AttributionStyleNode {
  readonly selector: string;
  readonly tag: string;
  readonly display: string;
  readonly position: string;
  readonly minWidth: string;
  readonly overflow: string;
  readonly overflowX: string;
  readonly overflowY: string;
  readonly flexShrink: string;
  readonly flexWrap: string;
  readonly flexDirection: string;
  readonly gridTemplateColumns: string;
  readonly lineHeight: string;
  readonly paddingTop: string;
  readonly paddingBottom: string;
  readonly width: string;
  readonly height: string;
  readonly objectFit: string;
  readonly scrollbarGutter: string;
  readonly fontSize: string;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly naturalWidth?: number;
  readonly naturalHeight?: number;
  readonly authoredGridTemplateColumns?: string;
  readonly authoredWidth?: string;
  readonly authoredHeight?: string;
  readonly authoredMinWidth?: string;
  readonly authoredScrollbarGutter?: string;
}

export interface AttributionViewportScrollbar {
  readonly innerWidth: number;
  readonly clientWidth: number;
  readonly scrollbarWidthPx: number;
  readonly rootScrollbarGutter: string;
  readonly rootOverflowY: string;
  readonly bodyOverflowY: string;
}

export interface AttributionInput {
  readonly rule: FindingRule | 'overlay-scroll-lock-shift';
  readonly subjectSelector: string;
  readonly deltaPx: number;
  readonly subjectRect?: Readonly<{ readonly width: number; readonly height: number }>;
  readonly opticalMetrics?: OpticalTextMetrics;
  /** Subject node first (`index 0`), followed by up to 5 composed ancestors (`index 1..5`). */
  readonly chain: readonly AttributionStyleNode[];
  readonly viewportScrollbar?: AttributionViewportScrollbar;
  readonly lockShift?: LockShiftComparison;
  readonly lang?: ReportLang;
}

export interface AttributionCandidate {
  readonly patternId: CssRootCausePatternId;
  readonly culpritSelector: string;
  readonly confidence: 'supported' | 'hypothesis';
  /** Higher wins within the same confidence tier. */
  readonly strength: number;
  /** 0 = subject itself, 1..5 = ancestor depth. Smaller wins tie-breaks. */
  readonly ancestorDistance: number;
  readonly properties: readonly Readonly<{
    readonly selector: string;
    readonly property: CssPropertyName;
    readonly computedValue: string;
  }>[];
}

function parsePx(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = /^(-?[0-9]+(?:\.[0-9]+)?)px$/i.exec(raw.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function isFlexDisplay(display: string): boolean {
  const d = display.trim().toLowerCase();
  return d === 'flex' || d === 'inline-flex';
}

function isRowFlex(node: AttributionStyleNode): boolean {
  if (!isFlexDisplay(node.display)) return false;
  const dir = node.flexDirection.trim().toLowerCase();
  return dir === '' || dir === 'row' || dir === 'row-reverse';
}

function isGridDisplay(display: string): boolean {
  const d = display.trim().toLowerCase();
  return d === 'grid' || d === 'inline-grid';
}

function clipsAxis(val: string): boolean {
  const v = val.trim().toLowerCase();
  return v === 'hidden' || v === 'clip';
}

function clipsAny(node: AttributionStyleNode): boolean {
  return (
    clipsAxis(node.overflow) ||
    clipsAxis(node.overflowX) ||
    clipsAxis(node.overflowY) ||
    node.overflow.toLowerCase().includes('hidden') ||
    node.overflow.toLowerCase().includes('clip')
  );
}

function isMinWidthAuto(node: AttributionStyleNode): boolean {
  const mw = node.minWidth.trim().toLowerCase();
  return mw === 'auto' || mw === '';
}

function isOutOfFlowPosition(node: AttributionStyleNode): boolean {
  const pos = node.position.trim().toLowerCase();
  return pos === 'absolute' || pos === 'fixed';
}

/**
 * Strips balanced `var(...)` calls so fallback tokens inside unresolved CSS custom properties
 * (e.g. `var(--tracks, 1fr)` where `--tracks` resolves to `minmax(0, 1fr)`) never trigger
 * false `supported` attribution.
 */
function stripCssVarCalls(raw: string): string {
  const lower = raw.toLowerCase();
  let out = '';
  let i = 0;
  while (i < raw.length) {
    if (
      lower.startsWith('var(', i) &&
      (i === 0 || !/[a-z0-9_-]/i.test(lower[i - 1]))
    ) {
      let depth = 1;
      let j = i + 4;
      while (j < raw.length && depth > 0) {
        const ch = raw[j];
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        j++;
      }
      out += ' ';
      i = j;
    } else {
      out += raw[i];
      i++;
    }
  }
  return out;
}

function hasExplicitAuthoredFrWithoutMinmaxZero(authored: string | undefined): boolean {
  if (!authored) return false;
  const withoutVars = stripCssVarCalls(authored);
  if (!/\b\d*(?:\.\d+)?fr\b/i.test(withoutVars)) return false;
  // If every fr track is already wrapped in minmax(0, ...fr), it is safe
  const strippedSafe = withoutVars.replace(/minmax\(\s*0(?:px|%|rem|em)?\s*,[^)]+\)/gi, '');
  return /\b\d*(?:\.\d+)?fr\b/i.test(strippedSafe);
}

function hasExplicitAuthored100Vw(authored: string | undefined): boolean {
  if (!authored) return false;
  return /\b100vw\b/i.test(authored);
}

const OVERFLOW_RULES = new Set<string>([
  'horizontal-page-overflow',
  'responsive-stretch-overflow',
  'content-clipped-or-overflow',
  'viewport-edge-flush',
]);

const CRUSH_RULES = new Set<string>([
  'control-unexpected-wrap',
  'content-clipped-or-overflow',
  'element-crowded',
  'row-height-inconsistent',
  'token-mid-break',
]);

const CLIP_RULES = new Set<string>([
  'popover-viewport-overflow',
  'focus-ring-clipped',
  'content-clipped-or-overflow',
  'sticky-column-mid-clip',
]);

const VERTICAL_DRIFT_RULES = new Set<string>([
  'pill-text-vertical-asymmetry',
  'field-text-optical-drift',
  'pill-group-text-padding-drift',
  'field-group-text-inset-drift',
]);

/** Evaluates all 9 contract CSS root-cause patterns and returns all matching candidates. */
export function matchRootCausePatterns(input: AttributionInput): readonly AttributionCandidate[] {
  const { rule, chain, deltaPx } = input;
  const candidates: AttributionCandidate[] = [];
  const subject = chain[0];

  // Pattern 8: missing-scrollbar-gutter-shift (strictly restricted to overlay-scroll-lock-shift!)
  if (rule === 'overlay-scroll-lock-shift' && input.lockShift?.detected) {
    const gutter = (
      input.viewportScrollbar?.rootScrollbarGutter ??
      input.lockShift.rootScrollbarGutter ??
      ''
    ).toLowerCase();
    if (!gutter.includes('stable') && input.lockShift.scrollbarDeltaPx >= 2) {
      candidates.push({
        patternId: 'missing-scrollbar-gutter-shift',
        culpritSelector: 'html',
        confidence: 'supported',
        strength: 95,
        ancestorDistance: 0,
        properties: [
          {
            selector: 'html',
            property: 'scrollbarGutter',
            computedValue: gutter || 'auto',
          },
          {
            selector: 'body',
            property: 'overflow',
            computedValue: input.viewportScrollbar?.bodyOverflowY || 'hidden',
          },
        ],
      });
    }
  }

  if (!subject) return candidates;

  // Pattern 1: flex-min-width-auto-overflow
  if (OVERFLOW_RULES.has(rule)) {
    for (let i = 0; i + 1 < chain.length; i++) {
      const item = chain[i];
      const parent = chain[i + 1];
      if (!isRowFlex(parent)) continue;
      if (isOutOfFlowPosition(item)) continue;
      if (!isMinWidthAuto(item)) continue;
      const realOverflow = item.scrollWidth > item.clientWidth + 1 || parent.scrollWidth > parent.clientWidth + 1;
      if (!realOverflow && Math.abs(deltaPx) < 2) continue;
      candidates.push({
        patternId: 'flex-min-width-auto-overflow',
        culpritSelector: item.selector,
        confidence: realOverflow ? 'supported' : 'hypothesis',
        strength: realOverflow ? 90 : 55,
        ancestorDistance: i,
        properties: [
          { selector: parent.selector, property: 'display', computedValue: parent.display },
          { selector: item.selector, property: 'minWidth', computedValue: item.minWidth || 'auto' },
        ],
      });
      break;
    }
  }

  // Pattern 2: grid-1fr-min-width-auto-overflow (strictly requires authored `1fr` evidence!)
  if (OVERFLOW_RULES.has(rule)) {
    for (let i = 0; i + 1 < chain.length; i++) {
      const item = chain[i];
      const parent = chain[i + 1];
      if (!isGridDisplay(parent.display)) continue;
      if (isOutOfFlowPosition(item)) continue;
      if (!isMinWidthAuto(item)) continue;
      if (!hasExplicitAuthoredFrWithoutMinmaxZero(parent.authoredGridTemplateColumns)) continue;
      const realOverflow = item.scrollWidth > item.clientWidth + 1 || parent.scrollWidth > parent.clientWidth + 1;
      candidates.push({
        patternId: 'grid-1fr-min-width-auto-overflow',
        culpritSelector: parent.selector,
        confidence: realOverflow ? 'supported' : 'hypothesis',
        strength: realOverflow ? 94 : 65,
        ancestorDistance: i,
        properties: [
          { selector: parent.selector, property: 'display', computedValue: parent.display },
          {
            selector: parent.selector,
            property: 'gridTemplateColumns',
            computedValue: parent.authoredGridTemplateColumns!,
          },
          { selector: item.selector, property: 'minWidth', computedValue: item.minWidth || 'auto' },
        ],
      });
      break;
    }
  }

  // Pattern 3: flex-shrink-crushing
  if (CRUSH_RULES.has(rule)) {
    for (let i = 0; i + 1 < chain.length; i++) {
      const item = chain[i];
      const parent = chain[i + 1];
      if (!isRowFlex(parent)) continue;
      if (isOutOfFlowPosition(item)) continue;
      if (parent.flexWrap.trim().toLowerCase() !== 'nowrap') continue;
      const shrink = Number.parseFloat(item.flexShrink);
      if (!Number.isFinite(shrink) || shrink <= 0) continue;
      const crushed = item.scrollWidth > item.clientWidth + 2;
      if (!crushed && rule !== 'control-unexpected-wrap' && rule !== 'token-mid-break') continue;
      candidates.push({
        patternId: 'flex-shrink-crushing',
        culpritSelector: item.selector,
        confidence: crushed ? 'supported' : 'hypothesis',
        strength: crushed ? 84 : 52,
        ancestorDistance: i,
        properties: [
          { selector: parent.selector, property: 'display', computedValue: parent.display },
          { selector: parent.selector, property: 'flexWrap', computedValue: parent.flexWrap },
          { selector: item.selector, property: 'flexShrink', computedValue: item.flexShrink },
        ],
      });
      break;
    }
  }

  // Pattern 4: vw100-scrollbar-overflow (strictly requires authored `100vw` AND matching scrollbar gutter!)
  if (rule === 'horizontal-page-overflow' || rule === 'viewport-edge-flush') {
    const sb = input.viewportScrollbar?.scrollbarWidthPx ?? 0;
    if (sb >= 4) {
      for (let i = 0; i < chain.length; i++) {
        const node = chain[i];
        if (!hasExplicitAuthored100Vw(node.authoredWidth)) continue;
        const measuredOverflow =
          Math.abs(deltaPx) > 0
            ? Math.abs(deltaPx)
            : Math.max(0, node.scrollWidth - (input.viewportScrollbar?.clientWidth ?? node.clientWidth));
        if (measuredOverflow < sb * 0.5 || measuredOverflow > sb * 1.6 + 4) continue;
        candidates.push({
          patternId: 'vw100-scrollbar-overflow',
          culpritSelector: node.selector,
          confidence: 'supported',
          strength: 96,
          ancestorDistance: i,
          properties: [
            { selector: node.selector, property: 'width', computedValue: node.authoredWidth! },
          ],
        });
        break;
      }
    }
  }

  // Pattern 5: fixed-height-content-clip
  if (
    rule === 'content-clipped-or-overflow' ||
    rule === 'control-unexpected-wrap' ||
    rule === 'field-text-optical-drift'
  ) {
    for (let i = 0; i < Math.min(chain.length, 3); i++) {
      const node = chain[i];
      const heightPx = parsePx(node.height);
      const hasFixedAuthorHeight =
        Boolean(node.authoredHeight) &&
        !/^(auto|fit-content|max-content|min-content|unset|initial)$/i.test(
          node.authoredHeight!.trim(),
        );
      const clipsVert = clipsAxis(node.overflowY) || clipsAxis(node.overflow);
      const vertClipped = node.scrollHeight > node.clientHeight + 1;
      if (clipsVert && vertClipped && heightPx !== null && heightPx > 0) {
        candidates.push({
          patternId: 'fixed-height-content-clip',
          culpritSelector: node.selector,
          confidence: hasFixedAuthorHeight ? 'supported' : 'hypothesis',
          strength: hasFixedAuthorHeight ? 88 : 68,
          ancestorDistance: i,
          properties: [
            {
              selector: node.selector,
              property: 'height',
              computedValue: node.authoredHeight ?? node.height,
            },
            {
              selector: node.selector,
              property: 'overflow',
              computedValue: node.overflowY || node.overflow,
            },
          ],
        });
        break;
      }
    }
  }

  // Pattern 6: non-portal-ancestor-overflow-clip
  if (CLIP_RULES.has(rule)) {
    const isTopLayerFixed = subject.position.trim().toLowerCase() === 'fixed';
    if (!isTopLayerFixed) {
      for (let i = 1; i < chain.length; i++) {
        const anc = chain[i];
        if (anc.tag === 'html' || anc.tag === 'body') continue;
        if (!clipsAny(anc)) continue;
        const strongRule =
          rule === 'focus-ring-clipped' ||
          rule === 'popover-viewport-overflow' ||
          rule === 'sticky-column-mid-clip';
        candidates.push({
          patternId: 'non-portal-ancestor-overflow-clip',
          culpritSelector: anc.selector,
          confidence: strongRule ? 'supported' : 'hypothesis',
          strength: strongRule ? 86 : 60,
          ancestorDistance: i,
          properties: [
            {
              selector: anc.selector,
              property: 'overflow',
              computedValue: anc.overflow || `${anc.overflowX} ${anc.overflowY}`.trim(),
            },
          ],
        });
        break;
      }
    }
  }

  // Pattern 7: line-height-padding-vertical-drift
  if (VERTICAL_DRIFT_RULES.has(rule)) {
    const padTop = parsePx(subject.paddingTop);
    const padBot = parsePx(subject.paddingBottom);
    const lineH = parsePx(subject.lineHeight);
    const heightPx = parsePx(subject.height);
    const asym = input.opticalMetrics?.asymmetry ?? deltaPx;

    const padDiff = padTop !== null && padBot !== null ? padTop - padBot : 0;
    const padMatchesDirection =
      Math.abs(padDiff) >= 1.5 && (asym === 0 || Math.sign(padDiff) === Math.sign(asym));
    const lineHeightMismatch =
      lineH !== null &&
      heightPx !== null &&
      padTop !== null &&
      padBot !== null &&
      Math.abs(lineH + padTop + padBot - heightPx) >= 2;

    if (padMatchesDirection || lineHeightMismatch) {
      const props: Array<{
        readonly selector: string;
        readonly property: CssPropertyName;
        readonly computedValue: string;
      }> = [];
      if (subject.lineHeight) {
        props.push({
          selector: subject.selector,
          property: 'lineHeight',
          computedValue: subject.lineHeight,
        });
      }
      if (subject.paddingTop) {
        props.push({
          selector: subject.selector,
          property: 'paddingTop',
          computedValue: subject.paddingTop,
        });
      }
      if (subject.paddingBottom) {
        props.push({
          selector: subject.selector,
          property: 'paddingBottom',
          computedValue: subject.paddingBottom,
        });
      }
      candidates.push({
        patternId: 'line-height-padding-vertical-drift',
        culpritSelector: subject.selector,
        confidence: padMatchesDirection ? 'supported' : 'hypothesis',
        strength: padMatchesDirection ? 89 : 66,
        ancestorDistance: 0,
        properties: props,
      });
    }
  }

  // Pattern 9: missing-object-fit
  if (rule === 'image-aspect-distortion' && subject.tag === 'img') {
    const natW = subject.naturalWidth ?? 0;
    const natH = subject.naturalHeight ?? 0;
    const renW = input.subjectRect?.width ?? parsePx(subject.width) ?? subject.clientWidth;
    const renH = input.subjectRect?.height ?? parsePx(subject.height) ?? subject.clientHeight;
    const fit = subject.objectFit.trim().toLowerCase();
    const isFill = fit === '' || fit === 'fill';

    if (isFill && natW > 0 && natH > 0 && renW > 0 && renH > 0) {
      const natRatio = natW / natH;
      const renRatio = renW / renH;
      const distortion = Math.abs(renRatio / natRatio - 1);
      if (distortion >= 0.12) {
        candidates.push({
          patternId: 'missing-object-fit',
          culpritSelector: subject.selector,
          confidence: 'supported',
          strength: 95,
          ancestorDistance: 0,
          properties: [
            {
              selector: subject.selector,
              property: 'objectFit',
              computedValue: subject.objectFit || 'fill',
            },
          ],
        });
      }
    }
  }

  return candidates;
}

export function candidateToHint(
  candidate: AttributionCandidate,
  lang: ReportLang,
): CssRootCauseHint {
  const text = formatRootCauseText(candidate.patternId, lang);
  return {
    patternId: candidate.patternId,
    culpritSelector: candidate.culpritSelector,
    confidence: candidate.confidence,
    properties: candidate.properties,
    summary: text.summary,
    suggestedCssFix: text.suggestedCssFix,
    autoFix: false,
  };
}

export function compareCandidates(a: AttributionCandidate, b: AttributionCandidate): number {
  const confA = a.confidence === 'supported' ? 1 : 0;
  const confB = b.confidence === 'supported' ? 1 : 0;
  if (confA !== confB) return confB - confA;
  if (a.strength !== b.strength) return b.strength - a.strength;
  if (a.ancestorDistance !== b.ancestorDistance) return a.ancestorDistance - b.ancestorDistance;
  return ROOT_CAUSE_CATALOG[a.patternId].order - ROOT_CAUSE_CATALOG[b.patternId].order;
}
