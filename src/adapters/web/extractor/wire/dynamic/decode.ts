import type { BoxRect } from '../../../../../core/types/bounds.js';
import {
  MAX_DYNAMIC_WIRE_BYTES,
  MAX_LANDMARK_ROLE_LEN,
  MAX_LANDMARK_TAG_LEN,
  MAX_LANDMARKS,
  MAX_MEDIA_BREAKPOINTS,
  MAX_MEDIA_CRITICAL_WIDTH,
  MAX_MEDIA_RULES,
  MAX_MEDIA_SHEETS,
  MAX_STYLE_ANCESTORS,
  MAX_STYLE_NODES,
  MAX_STYLE_SELECTOR_LEN,
  MAX_STYLE_TARGETS,
  MIN_MEDIA_CRITICAL_WIDTH,
} from '../limits.js';
import {
  array,
  assertWirePayloadByteBudget,
  boolean,
  boundedCount,
  box,
  count,
  finite,
  oneOf,
  record,
  string,
  type Check,
} from '../record.js';

export {
  MAX_DYNAMIC_WIRE_BYTES,
  MAX_LANDMARKS,
  MAX_MEDIA_BREAKPOINTS,
  MAX_MEDIA_RULES,
  MAX_MEDIA_SHEETS,
  MAX_STYLE_ANCESTORS,
  MAX_STYLE_NODES,
  MAX_STYLE_TARGETS,
};

export interface DynamicStyleNode {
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

export interface DynamicStyleTarget {
  readonly selector: string;
  readonly ancestorSelectors: readonly string[];
}

export interface ViewportScrollbarFacts {
  readonly innerWidth: number;
  readonly clientWidth: number;
  readonly scrollbarWidthPx: number;
  readonly rootScrollbarGutter: string;
  readonly rootOverflowY: string;
  readonly bodyOverflowY: string;
}

export interface DynamicStyleFacts {
  readonly targets: readonly DynamicStyleTarget[];
  readonly nodes: readonly DynamicStyleNode[];
  readonly truncated: boolean;
  readonly viewportScrollbar: ViewportScrollbarFacts;
}

export interface DynamicLandmarkEntry {
  readonly selector: string;
  readonly role: string;
  readonly tag: string;
  readonly position: string;
  readonly rect: BoxRect;
}

export interface DynamicLandmarkSnapshot {
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly clientWidth: number;
  readonly scrollbarWidthPx: number;
  readonly scrollX: number;
  readonly scrollY: number;
  readonly direction: 'ltr' | 'rtl';
  readonly rootScrollbarGutter: string;
  readonly rootOverflowY: string;
  readonly bodyOverflowY: string;
  readonly landmarks: readonly DynamicLandmarkEntry[];
  readonly truncated: boolean;
}

export interface DynamicMediaQueriesFacts {
  readonly criticalWidths: readonly number[];
  readonly sheetsScanned: number;
  readonly skippedCrossOriginSheets: number;
  readonly rulesScanned: number;
  readonly truncated: boolean;
}

export interface DynamicCollectOptions {
  readonly includeStyles?: boolean;
  readonly includeLandmarks?: boolean;
  readonly includeMediaQueries?: boolean;
  readonly targetSelectors?: readonly string[];
  readonly maxStyleTargets?: number;
  readonly maxStyleAncestors?: number;
  readonly maxLandmarks?: number;
  readonly maxMediaSheets?: number;
  readonly maxMediaRules?: number;
  readonly maxMediaBreakpoints?: number;
}

export interface DynamicCollectResult {
  readonly wireVersion: 2;
  readonly styles?: DynamicStyleFacts;
  readonly landmarks?: DynamicLandmarkSnapshot;
  readonly mediaQueries?: DynamicMediaQueriesFacts;
}

const boundedString = (maxLen: number): Check => (value) =>
  typeof value === 'string' && value.length <= maxLen;

const nonEmptyBoundedString = (maxLen: number): Check => (value) =>
  typeof value === 'string' && value.length > 0 && value.length <= maxLen;

const scalarStr = boundedString(MAX_STYLE_SELECTOR_LEN);
const nonNegFinite: Check = (value) => finite(value, '') && (value as number) >= 0;

const styleNodeCheck = record(
  {
    selector: nonEmptyBoundedString(MAX_STYLE_SELECTOR_LEN),
    tag: nonEmptyBoundedString(MAX_LANDMARK_TAG_LEN),
    display: scalarStr,
    position: scalarStr,
    minWidth: scalarStr,
    overflow: scalarStr,
    overflowX: scalarStr,
    overflowY: scalarStr,
    flexShrink: scalarStr,
    flexWrap: scalarStr,
    flexDirection: scalarStr,
    gridTemplateColumns: scalarStr,
    lineHeight: scalarStr,
    paddingTop: scalarStr,
    paddingBottom: scalarStr,
    width: scalarStr,
    height: scalarStr,
    objectFit: scalarStr,
    scrollbarGutter: scalarStr,
    fontSize: scalarStr,
    scrollWidth: nonNegFinite,
    clientWidth: nonNegFinite,
    scrollHeight: nonNegFinite,
    clientHeight: nonNegFinite,
  },
  {
    naturalWidth: count,
    naturalHeight: count,
    authoredGridTemplateColumns: scalarStr,
    authoredWidth: scalarStr,
    authoredHeight: scalarStr,
    authoredMinWidth: scalarStr,
    authoredScrollbarGutter: scalarStr,
  },
);

const styleTargetCheck = record({
  selector: nonEmptyBoundedString(MAX_STYLE_SELECTOR_LEN),
  ancestorSelectors: array(nonEmptyBoundedString(MAX_STYLE_SELECTOR_LEN), MAX_STYLE_ANCESTORS),
});

const viewportScrollbarCheck = record({
  innerWidth: nonNegFinite,
  clientWidth: nonNegFinite,
  scrollbarWidthPx: nonNegFinite,
  rootScrollbarGutter: scalarStr,
  rootOverflowY: scalarStr,
  bodyOverflowY: scalarStr,
});

const styleFactsCheck = record({
  targets: array(styleTargetCheck, MAX_STYLE_TARGETS),
  nodes: array(styleNodeCheck, MAX_STYLE_NODES),
  truncated: boolean,
  viewportScrollbar: viewportScrollbarCheck,
});

const landmarkEntryCheck = record({
  selector: nonEmptyBoundedString(MAX_STYLE_SELECTOR_LEN),
  role: nonEmptyBoundedString(MAX_LANDMARK_ROLE_LEN),
  tag: nonEmptyBoundedString(MAX_LANDMARK_TAG_LEN),
  position: scalarStr,
  rect: box,
});

const landmarksCheck = record({
  innerWidth: nonNegFinite,
  innerHeight: nonNegFinite,
  clientWidth: nonNegFinite,
  scrollbarWidthPx: nonNegFinite,
  scrollX: finite,
  scrollY: finite,
  direction: oneOf('ltr', 'rtl'),
  rootScrollbarGutter: scalarStr,
  rootOverflowY: scalarStr,
  bodyOverflowY: scalarStr,
  landmarks: array(landmarkEntryCheck, MAX_LANDMARKS),
  truncated: boolean,
});

const widthIntCheck: Check = (value) =>
  Number.isSafeInteger(value) &&
  (value as number) >= MIN_MEDIA_CRITICAL_WIDTH &&
  (value as number) <= MAX_MEDIA_CRITICAL_WIDTH;

const mediaQueriesCheck = record({
  criticalWidths: array(widthIntCheck, MAX_MEDIA_BREAKPOINTS),
  sheetsScanned: boundedCount(MAX_MEDIA_SHEETS),
  skippedCrossOriginSheets: boundedCount(MAX_MEDIA_SHEETS),
  rulesScanned: boundedCount(MAX_MEDIA_RULES),
  truncated: boolean,
});

const wireVersionCheck: Check = (value) => value === 2;

const dynamicResultCheck = record(
  {
    wireVersion: wireVersionCheck,
  },
  {
    styles: styleFactsCheck,
    landmarks: landmarksCheck,
    mediaQueries: mediaQueriesCheck,
  },
);

/**
 * Strictly validates and decodes a dynamic collector wire payload (JSON string or plain object).
 * Rejects oversized payloads (> 2 MiB for BOTH string and object forms), unknown keys,
 * non-plain prototypes, sparse arrays, NaN/Infinity, invalid geometry, dangling style
 * selector references, self-ancestors, and ancestor cycles.
 */
export function decodeDynamic(raw: unknown): DynamicCollectResult {
  const parsed = assertWirePayloadByteBudget(raw, MAX_DYNAMIC_WIRE_BYTES, 'Dynamic wire payload');

  if (!dynamicResultCheck(parsed, 'dynamic')) {
    throw new TypeError('Invalid dynamic wire payload');
  }

  const decoded = parsed as DynamicCollectResult;

  // Referential & acyclic integrity check on style target/ancestor graph
  if (decoded.styles) {
    const nodeSelectors = new Set<string>();
    for (let i = 0; i < decoded.styles.nodes.length; i++) {
      const sel = decoded.styles.nodes[i].selector;
      if (nodeSelectors.has(sel)) {
        throw new TypeError(`Duplicate style node selector "${sel}" in dynamic.styles.nodes`);
      }
      nodeSelectors.add(sel);
    }

    const parentEdges = new Map<string, string[]>();
    const seenTargets = new Set<string>();
    for (let i = 0; i < decoded.styles.targets.length; i++) {
      const target = decoded.styles.targets[i];
      if (!nodeSelectors.has(target.selector)) {
        throw new TypeError(`Dangling style target selector "${target.selector}"`);
      }
      if (seenTargets.has(target.selector)) {
        throw new TypeError(`Duplicate style target selector "${target.selector}"`);
      }
      seenTargets.add(target.selector);

      const seenChain = new Set<string>([target.selector]);
      let prev = target.selector;
      for (const anc of target.ancestorSelectors) {
        if (!nodeSelectors.has(anc)) {
          throw new TypeError(`Dangling style ancestor selector "${anc}"`);
        }
        if (anc === target.selector) {
          throw new TypeError(`Style target "${target.selector}" cannot list itself as an ancestor`);
        }
        if (seenChain.has(anc)) {
          throw new TypeError(
            `Duplicate or cyclic ancestor "${anc}" in style chain for "${target.selector}"`,
          );
        }
        seenChain.add(anc);
        const list = parentEdges.get(prev) ?? [];
        list.push(anc);
        parentEdges.set(prev, list);
        prev = anc;
      }
    }

    // Detect cross-target ancestor cycles (e.g. A -> B and B -> A) via 3-color DFS
    const state = new Map<string, 1 | 2>(); // 1 = visiting, 2 = done
    const visit = (node: string): void => {
      const st = state.get(node);
      if (st === 1) {
        throw new TypeError(`Cyclic style ancestor reference involving "${node}"`);
      }
      if (st === 2) return;
      state.set(node, 1);
      for (const next of parentEdges.get(node) ?? []) {
        visit(next);
      }
      state.set(node, 2);
    };
    for (const node of parentEdges.keys()) {
      visit(node);
    }
  }

  // Ensure media query criticalWidths are unique and total sheet counters respect hard cap
  if (decoded.mediaQueries) {
    if (
      decoded.mediaQueries.sheetsScanned + decoded.mediaQueries.skippedCrossOriginSheets >
      MAX_MEDIA_SHEETS
    ) {
      throw new RangeError(
        `dynamic.mediaQueries total sheets (${decoded.mediaQueries.sheetsScanned + decoded.mediaQueries.skippedCrossOriginSheets}) exceeds limit ${MAX_MEDIA_SHEETS}`,
      );
    }
    const seenWidths = new Set<number>();
    for (const w of decoded.mediaQueries.criticalWidths) {
      if (seenWidths.has(w)) {
        throw new TypeError(`Duplicate critical width ${w} in dynamic.mediaQueries.criticalWidths`);
      }
      seenWidths.add(w);
    }
  }

  if (typeof string !== 'function') {
    throw new TypeError('Internal decoder invariant');
  }

  return decoded;
}
