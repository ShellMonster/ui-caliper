import { analyzeDomLayoutRules } from './dom-rules.js';
import { normalizeReportLang } from './i18n.js';
import {
  analyzeLayerAnchorRules,
  validatePopoverLayerRuleOptions,
} from './layer-rules.js';
import {
  analyzePillOpticalAlignment,
  hasVisualOverlapInk,
  validateIconTextHint,
  type PillOpticalOptions,
} from './pill-optical.js';
import type { PixelImage } from './png-codec.js';
import {
  analyzeRailGrid,
  mergeAdditionalFindings,
  retainCanonicalAtoms,
  validateViewportDimensions,
} from './rails.js';
import { analyzeSpacingAndGeometry, type SpacingRuleOptions } from './spacing-rules.js';
import type {
  AnalyzerOptions,
  CoordUnit,
  LayerMeta,
  PageDomMeta,
  PerfStats,
  PlatformKind,
  RailGridAnalysis,
  ReportLang,
  VisualAtom,
} from './types.js';

export interface CoreAtomAnalysisInput {
  readonly atoms: readonly VisualAtom[];
  readonly viewport: { readonly width: number; readonly height: number };
  readonly platform?: PlatformKind;
  readonly unit?: CoordUnit;
  readonly scaleFactor?: number;
  readonly layer?: LayerMeta;
  readonly pageMeta?: PageDomMeta;
  readonly lang?: ReportLang;
  readonly stats?: Partial<PerfStats>;
  readonly decodedScreenshot?: PixelImage;
  readonly analyzerOptions?: AnalyzerOptions;
  readonly spacingOptions?: SpacingRuleOptions;
  readonly checkPillOptical?: boolean;
  readonly pillOpticalOptions?: PillOpticalOptions;
}

/**
 * Shared platform-agnostic core analysis helper used by BOTH the Web browser adapter
 * and the native iOS/Android snapshot pipeline so rail + spacing + optical rules stay 100% consistent.
 */
export function analyzeAtomsAndOptical(input: CoreAtomAnalysisInput): RailGridAnalysis {
  validateViewportDimensions(input.viewport);
  const platform: PlatformKind = input.platform ?? 'web';
  const unit = input.unit ?? (platform === 'ios' ? 'pt' : platform === 'android' ? 'dp' : 'px');
  const lang: ReportLang = normalizeReportLang(input.lang ?? input.analyzerOptions?.lang);
  const scaleFactor = input.scaleFactor ?? 1;
  if (typeof scaleFactor !== 'number' || !Number.isFinite(scaleFactor) || scaleFactor <= 0 || scaleFactor > 10) {
    throw new RangeError(`scaleFactor must be a finite number in (0, 10], got ${String(scaleFactor)}`);
  }

  const rawAnalysis = analyzeRailGrid(input.atoms, input.viewport, {
    ...input.analyzerOptions,
    lang,
  });
  const retainedAtoms = retainCanonicalAtoms(
    input.atoms,
    input.analyzerOptions?.maxAtoms ?? 1200,
  );
  let totalAnalysisMs = rawAnalysis.perf.analysisTimeMs;
  const resolvedWatermarksIsolated =
    input.pageMeta?.watermarksIsolated ?? input.stats?.watermarksIsolated;
  let analysis: RailGridAnalysis = {
    ...rawAnalysis,
    perf: {
      ...rawAnalysis.perf,
      ...input.stats,
      atomsExtracted: rawAnalysis.perf.atomsExtracted,
      xRailCount: rawAnalysis.perf.xRailCount,
      yRailCount: rawAnalysis.perf.yRailCount,
      analysisTimeMs: totalAnalysisMs,
      ...(resolvedWatermarksIsolated !== undefined
        ? { watermarksIsolated: resolvedWatermarksIsolated }
        : {}),
    },
  };

  if (input.analyzerOptions?.enableSpacingRules ?? true) {
    const spacingRes = analyzeSpacingAndGeometry(retainedAtoms, input.viewport, {
      platform,
      unit,
      lang,
      layerKind: input.layer?.kind,
      hasDockedSidebar: input.pageMeta?.hasDockedSidebar,
      maxAtoms: input.analyzerOptions?.maxAtoms,
      gridStepPx: input.analyzerOptions?.gridStepPx,
      minTouchTargetPx: input.analyzerOptions?.minTouchTargetPx,
      safeAreaInsets: input.analyzerOptions?.safeAreaInsets,
      ...input.spacingOptions,
    });
    totalAnalysisMs = Math.round((totalAnalysisMs + spacingRes.analysisTimeMs) * 100) / 100;
    if (spacingRes.truncation) {
      const rail = analysis.perf.truncation?.candidates;
      const spacing = spacingRes.truncation.candidates;
      analysis = {
        ...analysis,
        perf: {
          ...analysis.perf,
          truncation: {
            ...analysis.perf.truncation,
            ...spacingRes.truncation,
            ...(rail && spacing
              ? {
                  candidates: {
                    ...rail,
                    spacing,
                    limit: Math.max(rail.limit, spacing.limit),
                    truncatedQueries: rail.truncatedQueries + spacing.truncatedQueries,
                    examined: rail.examined + spacing.examined,
                  },
                }
              : {}),
          },
        },
      };
    }
    if (spacingRes.findings.length > 0) {
      // Pixel-perfect narrow-phase confirmation for heading/text overlaps when a screenshot is available:
      // suppresses empty transparent bounding-box overlaps where zero visible ink collides in the intersection ROI.
      const filteredSpacing = input.decodedScreenshot
        ? spacingRes.findings.filter((f) => {
            if (
              f.rule === 'element-overlap' &&
              f.spacingMetrics?.highlightRect &&
              (f.subject.kind === 'heading' || f.anchor.kind === 'heading')
            ) {
              return hasVisualOverlapInk(
                input.decodedScreenshot!,
                scaleFactor,
                f.spacingMetrics.highlightRect,
              );
            }
            return true;
          })
        : spacingRes.findings;
      if (filteredSpacing.length > 0) {
        analysis = mergeAdditionalFindings(analysis, filteredSpacing);
      }
    }

    const domRes = analyzeDomLayoutRules(retainedAtoms, input.viewport, input.pageMeta, {
      unit,
      lang,
    });
    totalAnalysisMs = Math.round((totalAnalysisMs + domRes.analysisTimeMs) * 100) / 100;
    if (domRes.findings.length > 0) {
      analysis = mergeAdditionalFindings(analysis, domRes.findings);
    }

    analysis = {
      ...analysis,
      perf: {
        ...analysis.perf,
        analysisTimeMs: totalAnalysisMs,
        gridCandidates: spacingRes.gridCandidates,
        gridItemsChecked: spacingRes.gridItemsChecked,
      },
    };
  }

  if ((input.checkPillOptical ?? true) && input.decodedScreenshot) {
    const optical = analyzePillOpticalAlignment(
      retainedAtoms,
      input.decodedScreenshot,
      scaleFactor,
      unit,
      { lang, ...input.pillOpticalOptions },
    );
    if (optical.findings.length > 0) {
      analysis = mergeAdditionalFindings(analysis, optical.findings);
    }
  } else {
    // Reject malformed snapshot evidence even when pixel analysis is disabled.
    for (const atom of retainedAtoms) validateIconTextHint(atom.iconTextHint);
  }

  validatePopoverLayerRuleOptions(input.analyzerOptions?.popoverRules);
  if (input.layer) {
    const layerRes = analyzeLayerAnchorRules(
      input.layer,
      input.viewport,
      unit,
      input.analyzerOptions?.popoverRules,
      lang,
    );
    totalAnalysisMs = Math.round((totalAnalysisMs + layerRes.analysisTimeMs) * 100) / 100;
    if (layerRes.findings.length > 0) {
      analysis = mergeAdditionalFindings(analysis, layerRes.findings);
    }
    analysis = {
      ...analysis,
      perf: {
        ...analysis.perf,
        analysisTimeMs: totalAnalysisMs,
      },
    };
  }

  return analysis;
}
