import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deduplicateCrossFoldFindings } from '../../../src/adapters/web/coverage/folds.js';
import { planCoverage } from '../../../src/adapters/web/coverage/plan.js';
import { compareSpaBaseline } from '../../../src/adapters/web/coverage/recovery.js';
import { loadProtectedStorageState } from '../../../src/adapters/web/coverage/session.js';
import {
  decodeCoverage,
  MAX_COVERAGE_JSON_BYTES,
  type DecodedCoveragePayload,
} from '../../../src/adapters/web/extractor/wire/coverage/decode.js';
import { classifyUnscorableReason } from '../../../src/core/coverage/classify.js';
import {
  buildCoverageRenderEvidence,
  createPixelFallbackState,
} from '../../../src/core/coverage/render-evidence.js';
import { analyzePixelFallback } from '../../../src/core/pixel-fallback.js';
import { createPixelImage } from '../../../src/core/png-codec.js';
import { parseCoverageOptions } from '../../../src/interfaces/requests/coverage/options.js';
import {
  formatUnscorableReason,
  projectCoverageContext,
  renderCoverageContextHtml,
} from '../../../src/report/coverage-features/context.js';
import {
  projectProbeVerdicts,
  projectWitnessEvidence,
  renderPaintWitnessListHtml,
} from '../../../src/report/coverage-features/paint.js';
import {
  makeBoxRect,
  makeFrozenActionFixture,
  makeFrozenBreakFixture,
  makeFrozenCoverFixture,
  makeFrozenObservationScope,
  makeFrozenPinFixture,
  makeFrozenPlotFixture,
} from '../../support/step-b-fixtures.js';

function makeValidWirePayload(): DecodedCoveragePayload {
  return {
    wireVersion: 2,
    frameId: 'frame:0',
    scopes: [makeFrozenObservationScope('doc:0', 1280, 800)],
    witnesses: [
      makeFrozenCoverFixture().witness,
      makeFrozenActionFixture().witness,
      makeFrozenPlotFixture().witness,
      makeFrozenBreakFixture().witness,
      makeFrozenPinFixture().witness,
    ],
    buttonCorners: [
      {
        scope: 'doc:0',
        selector: '#cancel',
        rect: makeBoxRect(100, 300, 64, 32),
        radii: { tl: 6, tr: 6, br: 6, bl: 6 },
        hasDistinctSurface: true,
        hasFourVisibleBorders: true,
        inTabOrRadioGroup: false,
        isPaginationItem: false,
        parentSelector: '.bar',
      },
    ],
    recallFacts: [
      {
        id: 'R-1',
        kind: 'multiline-textarea',
        selector: 'textarea#notes',
        rect: makeBoxRect(40, 200, 320, 96),
        multiline: true,
      },
    ],
    modalScope: {
      scopedToModal: true,
      modalKind: 'side-drawer',
      selector: '.drawer',
      rect: makeBoxRect(720, 0, 560, 800),
      hasBackdrop: true,
    },
    frameSkips: [{ selector: 'iframe.ad', reason: 'cross-origin' }],
    budgets: {
      coverCandidates: 1,
      coverRays: 5,
      tokenRangeProbes: 10,
      truncated: false,
      truncatedChannels: [],
    },
  };
}

describe('Track B1 — Coverage Infrastructure, Wire Decoder, Planner, Options & Report', () => {
  describe('pixel-fallback (0-DOM evidence only)', () => {
    it('classifies blank surface accurately with zero fabricated atoms', () => {
      const blank = createPixelImage(200, 120, [245, 245, 245, 255]);
      const ev = analyzePixelFallback(blank);
      expect(ev.dominantSurface).toBe('blank');
      expect(ev.nonUniformInkRatio).toBe(0);
      expect(ev.estimatedContentBounds).toBeUndefined();
      expect(ev.edgeInkClips).toEqual([]);
    });

    it('estimates content bounds and Sobel edge ink clips on non-uniform raster', () => {
      const img = createPixelImage(200, 120, [255, 255, 255, 255]);
      // Draw a dark block touching the right viewport border to trigger right edge clip
      for (let y = 20; y < 100; y++) {
        for (let x = 80; x < 200; x++) {
          const idx = (y * 200 + x) * 4;
          img.data[idx] = 20;
          img.data[idx + 1] = 30;
          img.data[idx + 2] = 180;
          img.data[idx + 3] = 255;
        }
      }
      const ev = analyzePixelFallback(img, { hasCanvas: true, scaleFactor: 2 });
      expect(ev.dominantSurface).toBe('canvas');
      expect(ev.nonUniformInkRatio).toBeGreaterThan(0.2);
      expect(ev.estimatedContentBounds).toBeDefined();
      expect(ev.estimatedContentBounds!.left).toBeGreaterThanOrEqual(35);
      expect(ev.edgeInkClips.some((e) => e.edge === 'right')).toBe(true);
    });
  });

  describe('unscorableReason taxonomy & render-evidence', () => {
    it('classifies all 10 unscorable reasons and excludes navigation failures', () => {
      expect(
        classifyUnscorableReason({ atomCount: 0, domNodesVisited: 50, navigationFailed: true })
          .unscorable,
      ).toBe(false);
      expect(
        classifyUnscorableReason({ atomCount: 12, domNodesVisited: 80 }).unscorable,
      ).toBe(false);
      expect(
        classifyUnscorableReason({
          atomCount: 1,
          domNodesVisited: 20,
          httpStatus: 403,
          title: 'Just a moment... Cloudflare',
        }).reason,
      ).toBe('blocked-bot-defense');
      expect(
        classifyUnscorableReason({
          atomCount: 2,
          domNodesVisited: 40,
          redirectedFrom: 'https://app.test/dashboard',
          effectiveUrl: 'https://app.test/login',
        }).reason,
      ).toBe('auth-wall');
      expect(
        classifyUnscorableReason({ atomCount: 2, domNodesVisited: 40, hasConsentWall: true })
          .reason,
      ).toBe('consent-wall');
      expect(
        classifyUnscorableReason({
          atomCount: 0,
          domNodesVisited: 15,
          hasCrossOriginMainIframe: true,
        }).reason,
      ).toBe('cross-origin-iframe');
      expect(
        classifyUnscorableReason({ atomCount: 0, domNodesVisited: 20, hasWebgl: true }).reason,
      ).toBe('webgl-scene');
      expect(
        classifyUnscorableReason({ atomCount: 0, domNodesVisited: 20, hasCanvas: true }).reason,
      ).toBe('canvas-only');
      expect(
        classifyUnscorableReason({ atomCount: 0, domNodesVisited: 30, nonUniformInkRatio: 0.001 })
          .reason,
      ).toBe('blank-paint');
      expect(
        classifyUnscorableReason({ atomCount: 0, domNodesVisited: 12, hasScripts: true }).reason,
      ).toBe('unhydrated-spa-shell');
      expect(
        classifyUnscorableReason({ atomCount: 0, domNodesVisited: 2 }).reason,
      ).toBe('empty-document');
      expect(
        classifyUnscorableReason({ atomCount: 0, domNodesVisited: 120 }).reason,
      ).toBe('zero-visible-atoms');
    });

    it('builds render evidence preserving completeCoverageClaimed=false', () => {
      const fb = createPixelFallbackState(undefined, 'no-screenshot');
      expect(fb).toEqual({ state: 'not-run', reason: 'no-screenshot' });
      const ev = buildCoverageRenderEvidence({
        unscorableReason: 'canvas-only',
        pixelFallback: fb,
        verdicts: [{ state: 'passed' }, { state: 'failed' }, { state: 'unverified' }],
      });
      expect(ev.completeCoverageClaimed).toBe(false);
      expect(ev.probeCounts).toEqual({ passed: 1, failed: 1, unverified: 1 });
    });
  });

  describe('wire/coverage/decode strict security checks', () => {
    it('decodes valid JSON string and plain object payloads', () => {
      const valid = makeValidWirePayload();
      const fromObj = decodeCoverage(structuredClone(valid));
      const fromJson = decodeCoverage(JSON.stringify(valid));
      expect(fromObj.witnesses).toHaveLength(5);
      expect(fromJson.modalScope.modalKind).toBe('side-drawer');
    });

    it('rejects getters, Symbol keys, prototype tampering, unknown keys, cycles, and over-budget payloads', () => {
      const base = makeValidWirePayload();

      // Getter trap
      const withGetter = { ...structuredClone(base) };
      Object.defineProperty(withGetter, 'frameId', {
        get: () => 'frame:0',
        enumerable: true,
        configurable: true,
      });
      expect(() => decodeCoverage(withGetter)).toThrow(/Accessor/);

      // Symbol key
      const withSym = { ...structuredClone(base), [Symbol('evil')]: 1 };
      expect(() => decodeCoverage(withSym)).toThrow(/symbol/i);

      // Non-plain prototype
      const tamperedProto = Object.assign(Object.create({ injected: true }), structuredClone(base));
      expect(() => decodeCoverage(tamperedProto)).toThrow();

      // Unknown key
      const withExtraKey = { ...structuredClone(base), extra: 123 };
      expect(() => decodeCoverage(withExtraKey)).toThrow();

      // NaN rect
      const withNaN = structuredClone(base);
      (withNaN.modalScope as { rect?: { width: number } }).rect!.width = Number.NaN;
      expect(() => decodeCoverage(withNaN)).toThrow();

      // Scope cycle
      const withCycle = structuredClone(base);
      (withCycle.scopes as unknown as Array<Record<string, unknown>>) = [
        { ...makeFrozenObservationScope('s1'), parent: 's2' },
        { ...makeFrozenObservationScope('s2'), parent: 's1' },
      ];
      expect(() => decodeCoverage(withCycle)).toThrow(/Cyclic scope/);

      // Over-budget plot array (> 8)
      const overPlot = structuredClone(base);
      const p = makeFrozenPlotFixture().witness;
      (overPlot.witnesses as unknown[]) = Array.from({ length: 9 }, (_, i) => ({
        ...p,
        subject: { ...p.subject, id: `W-plot-${i}` },
      }));
      expect(() => decodeCoverage(overPlot)).toThrow(/plot witness count/);

      // Cross-frame mismatch
      const badFrame = structuredClone(base);
      (badFrame.witnesses[0] as { frameId: string }).frameId = 'frame:99';
      expect(() => decodeCoverage(badFrame)).toThrow(/frameId/);

      // Oversized raw JSON string
      const huge = ' '.repeat(MAX_COVERAGE_JSON_BYTES + 16);
      expect(() => decodeCoverage(huge)).toThrow(/exceeds limit/);
    });
  });

  describe('planCoverage & parseCoverageOptions', () => {
    it('orders observations strictly scheme -> width -> fold -> layer and enforces 32 cap', () => {
      const plan = planCoverage({
        urls: ['https://example.test/'],
        viewports: ['iphone-15', '14inch'],
        coverageMode: 'enhanced',
        colorScheme: 'both',
        folds: 2,
      });
      expect(plan.totalPlanned).toBe(8);
      expect(plan.truncated).toBe(false);
      // Light before dark; wider (1440) before narrower (393); fold 0 before fold 1.
      expect(plan.observations.map((o) => `${o.scheme}:${o.viewport.width}:f${o.fold}`)).toEqual([
        'light:1440:f0',
        'light:1440:f1',
        'light:393:f0',
        'light:393:f1',
        'dark:1440:f0',
        'dark:1440:f1',
        'dark:393:f0',
        'dark:393:f1',
      ]);
      // Enhanced mode auto-emulates mobile preset iphone-15 but NOT 14inch desktop.
      expect(plan.observations[0].mobileEmulation).toBe(false);
      expect(plan.observations[2].mobileEmulation).toBe(true);

      // Cap at 32 observations per target
      const capped = planCoverage({
        urls: ['https://example.test/'],
        viewports: ['13inch', '14inch', '27inch-1080p'],
        colorScheme: 'both',
        folds: 8,
      });
      expect(capped.totalPlanned).toBe(32);
      expect(capped.truncated).toBe(true);
    });

    it('enforces mutual exclusions in both planCoverage and parseCoverageOptions', () => {
      expect(() => parseCoverageOptions({ folds: 3, fullPage: true })).toThrow(/mutually exclusive/);
      expect(() => parseCoverageOptions({ cdpUrl: 'https://evil.example:9222' })).toThrow(/http: or ws:/);
      expect(() => parseCoverageOptions({ cdpUrl: 'http://192.168.1.5:9222' })).toThrow(/local loopback/);
      expect(() =>
        parseCoverageOptions({ cdpUrl: 'http://127.0.0.1:9222', storageState: './state.json' }),
      ).toThrow(/read-only/);
      expect(() =>
        parseCoverageOptions({ cdpUrl: 'http://127.0.0.1:9222', folds: 2 }),
      ).toThrow(/read-only/);
      expect(() =>
        planCoverage({
          urls: ['https://example.test/'],
          cdpUrl: 'http://127.0.0.1:9222',
          consentMode: 'dismiss',
        }),
      ).toThrow(/cdpUrl cannot be combined/);

      const okFull = parseCoverageOptions({ fullPage: true, extendedChecks: true });
      expect(okFull.folds).toBe(5);
      expect(okFull.extendedChecks).toBe(true);
    });
  });

  describe('cross-fold dedup, SPA baseline compare & protected storage state', () => {
    it('deduplicates sticky self-findings while keeping sticky-vs-new-fold-subject collisions', () => {
      const idx = deduplicateCrossFoldFindings([
        {
          foldIndex: 0,
          scope: 'doc:0',
          stableKey: 'hdr',
          rule: 'low-contrast-text',
          axis: 'optical',
          subjectSelector: 'header',
          anchorSelector: 'header',
          isStickyOrFixed: true,
          anchorIsStickyOrFixed: true,
          visibilityRatio: 1,
        },
        {
          foldIndex: 1,
          scope: 'doc:0',
          stableKey: 'hdr',
          rule: 'low-contrast-text',
          axis: 'optical',
          subjectSelector: 'header',
          anchorSelector: 'header',
          isStickyOrFixed: true,
          anchorIsStickyOrFixed: true,
          visibilityRatio: 1,
        },
        {
          foldIndex: 1,
          scope: 'doc:0',
          stableKey: 'card-5',
          rule: 'element-overlap',
          axis: 'spacing',
          subjectSelector: '#card-5',
          anchorSelector: 'header',
          isStickyOrFixed: false,
          anchorIsStickyOrFixed: true,
          visibilityRatio: 0.9,
        },
        {
          foldIndex: 0,
          scope: 'doc:0',
          stableKey: 'card-3',
          rule: 'element-crowded',
          axis: 'spacing',
          subjectSelector: '#card-3',
          anchorSelector: '#card-2',
          isStickyOrFixed: false,
          visibilityRatio: 0.4,
        },
        {
          foldIndex: 1,
          scope: 'doc:0',
          stableKey: 'card-3',
          rule: 'element-crowded',
          axis: 'spacing',
          subjectSelector: '#card-3',
          anchorSelector: '#card-2',
          isStickyOrFixed: false,
          visibilityRatio: 0.95,
        },
      ]);
      expect(idx.rawCount).toBe(5);
      expect(idx.uniqueCount).toBe(3);
      // Normal card-3 picked fold 1 (higher visibility 0.95 vs 0.40)
      const card3 = idx.retained.find((r) => r.subjectSelector === '#card-3');
      expect(card3?.foldIndex).toBe(1);
    });

    it('detects SPA route mismatch vs recoverable scroll drift', () => {
      const base = {
        origin: 'https://app.test',
        pathname: '/members',
        search: '',
        hash: '',
        scrollX: 0,
        scrollY: 0,
        selectedTabs: ['tab-1'],
        expandedControls: [],
        landmarkCount: 3,
      };
      expect(compareSpaBaseline(base, { ...base, scrollY: 40 }).status).toBe('partial');
      expect(compareSpaBaseline(base, { ...base, pathname: '/login' }).sessionInvalidated).toBe(true);
    });

    it('reads bounded protected storageState via fd and rejects malformed JSON', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'caliper-b1-storage-'));
      try {
        const goodPath = join(dir, 'state.json');
        writeFileSync(goodPath, JSON.stringify({ cookies: [], origins: [] }));
        const loaded = await loadProtectedStorageState(goodPath);
        expect(loaded.state.cookies).toEqual([]);
        expect(typeof loaded.protectedInput).toBe('object');

        const badPath = join(dir, 'bad.json');
        writeFileSync(badPath, '{not json');
        await expect(loadProtectedStorageState(badPath)).rejects.toThrow(/valid JSON/);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe('report/coverage-features projection and XSS escaping', () => {
    it('formats bilingual context & PaintRef evidence with zero leaked CJK in en and full HTML escaping', () => {
      const CJK = /[\u4e00-\u9fff]/;
      const enReason = formatUnscorableReason('blocked-bot-defense', 'en');
      const zhReason = formatUnscorableReason('blocked-bot-defense', 'zh');
      expect(CJK.test(enReason)).toBe(false);
      expect(CJK.test(zhReason)).toBe(true);

      const ctx = projectCoverageContext(
        {
          unscorableReason: 'canvas-only',
          pixelFallback: {
            state: 'measured',
            data: { dominantSurface: 'canvas', nonUniformInkRatio: 0.42 },
            truncated: false,
          },
          fold: { foldIndex: 1, totalFolds: 4, scrollY: 720 },
          redirectedFrom: 'https://evil.test/<script>alert(1)</script>',
        },
        'en',
      );
      expect(ctx.completeCoverageClaimed).toBe(false);
      expect(CJK.test(ctx.pixelFallbackLabel ?? '')).toBe(false);
      expect(CJK.test(ctx.foldLabel ?? '')).toBe(false);

      const html = renderCoverageContextHtml(
        { redirectedFrom: '<img src=x onerror=alert(1)>' },
        'en',
      );
      expect(html).not.toContain('<img');
      expect(html).toContain('&lt;img');

      const witnesses = [
        makeFrozenCoverFixture().witness,
        makeFrozenActionFixture().witness,
        makeFrozenPlotFixture().witness,
        makeFrozenBreakFixture().witness,
        makeFrozenPinFixture().witness,
      ];
      for (const w of witnesses) {
        expect(CJK.test(projectWitnessEvidence(w, 'en').summary)).toBe(false);
      }
      const listHtml = renderPaintWitnessListHtml(witnesses, 'en');
      expect(listHtml).toContain('paint-witness-cover');

      const verdicts = projectProbeVerdicts([
        { subject: makeFrozenCoverFixture().witness.subject, rule: 'sibling-text-occluded', state: 'failed', reason: 'occluded-solid' },
      ]);
      expect(verdicts).toHaveLength(1);
    });
  });
});
