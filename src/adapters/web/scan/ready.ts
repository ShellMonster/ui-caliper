import type { Page } from 'playwright';
import type { WebScanTimings } from '../../../core/types/scan.js';
import type { DomExtractOptions } from '../extractor/wire/types.js';
import { evalLayerProbe } from '../layer-probe/invoke.js';
import type { DiscoveredInitialOverlay } from '../layer-probe/types.js';
import { waitAnimationFramesInBrowser } from '../programs/waitAnimationFramesInBrowser.js';
import {
  timed,
  type ExtendedScanRequest,
  type TargetDeadlineController,
} from './budget.js';
import { documentFailure, type MainDocument } from './document.js';
import { extractView, type ExtractedViewBundle } from './measure.js';

export interface BaselineLoadContext {
  readonly page: Page;
  readonly url: string;
  readonly main: MainDocument;
  readonly options: ExtendedScanRequest;
  readonly waitMs: number;
  readonly timings: WebScanTimings;
  readonly deadline: TargetDeadlineController;
  readonly setCurrentDocument: (doc: MainDocument | undefined) => void;
}

export function verifyMainDocument(main: MainDocument, allowHttpErrorStatus?: boolean): void {
  const failure = documentFailure(main, allowHttpErrorStatus);
  if (failure) throw new Error(failure);
}

export async function loadBaselinePage(ctx: BaselineLoadContext): Promise<void> {
  const { page, url, main, options, waitMs, timings, deadline, setCurrentDocument } = ctx;
  const { remaining, cancelled } = deadline.budget;

  remaining();
  deadline.setPhase('navigation');
  setCurrentDocument(undefined);
  await timed(timings, 'navigationMs', () =>
    page.goto(url, { waitUntil: 'domcontentloaded', timeout: remaining() }),
  );
  // Keep the live event state through readiness, even if the context is
  // closed by the deadline before the next explicit verification.
  setCurrentDocument(main);
  verifyMainDocument(main, options.allowHttpErrorStatus);
  deadline.setPhase('readiness');
  await timed(timings, 'waitMs', async () => {
    if (!options.readySelector && !options.waitForReady) {
      await page
        .waitForLoadState('networkidle', { timeout: Math.min(5000, remaining()) })
        .catch((err) => {
          if (err.name !== 'TimeoutError') throw err;
        });
    }
    remaining();
    if (options.beforeScan) await Promise.race([options.beforeScan(page, url), cancelled]);
    if (options.readySelector) {
      await page
        .locator(options.readySelector)
        .first()
        .waitFor({ state: 'visible', timeout: remaining() });
    }
    if (options.waitForReady) await Promise.race([options.waitForReady(page, url), cancelled]);
    if (waitMs > 0) await page.waitForTimeout(waitMs);
    if (options.waitForFonts) {
      await page.evaluate(
        async ({ ms }) => {
          let timer: number | undefined;
          try {
            await Promise.race([
              document.fonts.ready,
              new Promise<never>((_, reject) => {
                timer = window.setTimeout(() => reject(new Error('Timed out waiting for fonts')), ms);
              }),
            ]);
          } finally {
            window.clearTimeout(timer);
          }
        },
        { ms: Math.min(1500, remaining()) },
      );
    }
    await page.evaluate(waitAnimationFramesInBrowser, { frames: 2 });
  });
  verifyMainDocument(main, options.allowHttpErrorStatus);
}

export async function extractBaseWithHydrationGuard(params: {
  readonly page: Page;
  readonly main: MainDocument;
  readonly options: ExtendedScanRequest;
  readonly baseExtractOptions: DomExtractOptions;
  readonly multiLayerEnabled: boolean;
  readonly maxLayersPerPage: number;
  readonly initialOverlays: DiscoveredInitialOverlay[];
  readonly knownLayerSurfaceSelectors: Set<string>;
  readonly timings: WebScanTimings;
}): Promise<{ extracted: ExtractedViewBundle; initialOverlays: DiscoveredInitialOverlay[] }> {
  const {
    page,
    main,
    options,
    baseExtractOptions,
    multiLayerEnabled,
    maxLayersPerPage,
    knownLayerSurfaceSelectors,
    timings,
  } = params;
  let initialOverlays = params.initialOverlays;

  const extractBase = () =>
    timed(timings, 'extractionMs', () => {
      verifyMainDocument(main, options.allowHttpErrorStatus);
      return extractView(page, baseExtractOptions, options.analyzerOptions?.guidelines, {
        extendedChecks: options.extendedChecks,
        coverageMode: options.coverageMode,
        advisories: options.analyzerOptions?.advisories,
        layoutSpecVersion: options.analyzerOptions?.layoutSpec?.version,
        rootCause: options.rootCause,
        opticalV2: options.opticalV2,
      });
    });
  let extracted = await extractBase();

  // SPA cold-start hydration guard: when the initial pass yields 0 atoms on a scripted
  // page, retry with bounded stepped backoff (<= ~2.2s total).
  if (extracted.capture.atoms.length === 0) {
    const hasScripts = await page.evaluate('document.scripts.length > 0').catch(() => false);
    if (hasScripts) {
      for (const delayMs of [400, 700, 1100]) {
        await timed(timings, 'waitMs', () => page.waitForTimeout(delayMs));
        await page.evaluate(waitAnimationFramesInBrowser, { frames: 1 });
        extracted = await extractBase();
        if (extracted.capture.atoms.length > 0) {
          if (multiLayerEnabled && initialOverlays.length === 0) {
            initialOverlays = await evalLayerProbe(page, {
              op: 'discover-initial-overlays',
              maxOverlays: maxLayersPerPage,
            });
            for (const overlay of initialOverlays) {
              knownLayerSurfaceSelectors.add(overlay.selector);
            }
          }
          break;
        }
      }
    }
  }

  return { extracted, initialOverlays };
}
