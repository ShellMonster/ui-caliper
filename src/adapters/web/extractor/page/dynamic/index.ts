import { getRealmWindow } from '../../../page-shared/realm.js';
import { createElementReadCache } from '../../../page-shared/rect-style.js';
import type {
  DynamicCollectOptions,
  DynamicCollectResult,
} from '../../wire/dynamic/decode.js';
import { collectLandmarksInBrowser } from './landmarks.js';
import { collectMediaQueryBreakpointsInBrowser } from './media-queries.js';
import { collectStyleFactsInBrowser } from './style.js';

export { collectStyleFactsInBrowser } from './style.js';
export { collectLandmarksInBrowser } from './landmarks.js';
export { collectMediaQueryBreakpointsInBrowser } from './media-queries.js';

/**
 * Self-contained browser entry collecting bounded dynamic facts in a single
 * read-only pass: CSS ancestor styles, base-layer landmarks, and `@media` breakpoints.
 *
 * Compatible with null-prototype VM compilation and unshimmed Chromium (`page.evaluate`).
 */
export function collectDynamic(options?: DynamicCollectOptions): DynamicCollectResult {
  const opts = options ?? {};
  const includeStyles = opts.includeStyles ?? true;
  const includeLandmarks = opts.includeLandmarks ?? true;
  const includeMediaQueries = opts.includeMediaQueries ?? true;

  const doc = typeof document !== 'undefined' ? document : null;
  if (!doc) {
    return {
      wireVersion: 2,
      ...(includeStyles
        ? {
            styles: {
              targets: [],
              nodes: [],
              truncated: false,
              viewportScrollbar: {
                innerWidth: 0,
                clientWidth: 0,
                scrollbarWidthPx: 0,
                rootScrollbarGutter: '',
                rootOverflowY: '',
                bodyOverflowY: '',
              },
            },
          }
        : {}),
      ...(includeLandmarks
        ? {
            landmarks: {
              innerWidth: 0,
              innerHeight: 0,
              clientWidth: 0,
              scrollbarWidthPx: 0,
              scrollX: 0,
              scrollY: 0,
              direction: 'ltr',
              rootScrollbarGutter: '',
              rootOverflowY: '',
              bodyOverflowY: '',
              landmarks: [],
              truncated: false,
            },
          }
        : {}),
      ...(includeMediaQueries
        ? {
            mediaQueries: {
              criticalWidths: [],
              sheetsScanned: 0,
              skippedCrossOriginSheets: 0,
              rulesScanned: 0,
              truncated: false,
            },
          }
        : {}),
    };
  }

  const win = getRealmWindow(doc.documentElement);
  const cache = createElementReadCache(win);

  return {
    wireVersion: 2,
    ...(includeStyles
      ? {
          styles: collectStyleFactsInBrowser(doc, {
            targetSelectors: opts.targetSelectors,
            maxTargets: opts.maxStyleTargets,
            maxAncestors: opts.maxStyleAncestors,
            cache,
          }),
        }
      : {}),
    ...(includeLandmarks
      ? {
          landmarks: collectLandmarksInBrowser(doc, {
            maxLandmarks: opts.maxLandmarks,
            cache,
          }),
        }
      : {}),
    ...(includeMediaQueries
      ? {
          mediaQueries: collectMediaQueryBreakpointsInBrowser(doc, {
            maxSheets: opts.maxMediaSheets,
            maxRules: opts.maxMediaRules,
            maxBreakpoints: opts.maxMediaBreakpoints,
          }),
        }
      : {}),
  };
}
