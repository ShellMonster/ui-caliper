import { MAX_TEXT_LINE_RECTS_PER_ATOM } from '../../evidence/bounds.js';
import { clamp, round2 } from '../../geometry.js';
import type { PixelImage } from '../../png-codec.js';
import type { CoordUnit, ReportLang } from '../../types/base.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { LayoutFinding, OpticalV2Metrics } from '../../types/l0/finding.js';
import type { ExtractedPageContext } from '../../types/observation.js';
import { reportedContrastRatio } from '../contrast-wcag.js';
import { medianRgb, rgbAt, rgbDist, type PillOpticalMeasurement, type Rgb } from '../primitives.js';
import {
  DEFAULT_MAX_ACTION_WITNESSES,
  evaluateActionTextWitness,
  runActionTextContrast,
  sanitizeBorderlessNavLinkInkRect,
  type ActionWitness,
  type ActionWitnessEvaluation,
} from './action-text.js';
import {
  apcaContrastLc,
  buildApcaReadabilityReferenceItem,
  type ApcaReadabilityReferenceItem,
} from './apca.js';
import { measureHaloAnnulusContrast } from './halo.js';
import { measureIconVisualCentroid, type IconCentroidMeasurement } from './icon-centroid.js';

export { runActionTextContrast };

export interface RunOpticalV2Options {
  readonly lang?: ReportLang;
  readonly unit?: CoordUnit;
  readonly scaleFactor?: number;
  readonly enableApca?: boolean;
  readonly enableHalo?: boolean;
  readonly enableIconCentroid?: boolean;
  readonly enableActionText?: boolean;
  readonly maxActionWitnesses?: number;
}

export interface OpticalV2RunInput {
  readonly context: ExtractedPageContext;
  readonly screenshot?: PixelImage;
  /** Optional v1 optical measurements to enrich with APCA / Halo / Icon centroid metrics. */
  readonly baseMeasurements?: readonly PillOpticalMeasurement[];
  readonly options?: RunOpticalV2Options;
}

export interface OpticalV2MeasurementEnrichment {
  readonly atomId: string;
  readonly metrics: OpticalV2Metrics;
  readonly iconCentroid?: IconCentroidMeasurement;
  readonly navLinkInkSanitized?: boolean;
}

export interface OpticalV2RunResult {
  /** Additional L0 findings emitted by v2 (e.g. borderless action-text `low-contrast-text`). */
  readonly findings: readonly LayoutFinding[];
  /** Independent probe verdicts for action witnesses (never fabricating contrastPassedAtomIds). */
  readonly probeVerdicts: readonly ProbeVerdict[];
  /** Detailed per-action evaluations. */
  readonly actionEvaluations: readonly ActionWitnessEvaluation[];
  /** Enriched v2 metrics for existing v1 measurements (non-mutating). */
  readonly enrichedMeasurements: readonly OpticalV2MeasurementEnrichment[];
  /** Experimental T1 APCA readability reference items (info-only, never affects score or gate). */
  readonly apcaReferences: readonly ApcaReadabilityReferenceItem[];
  /** True whenever witnesses, masks, line-rects, or action-witness cap truncated evaluation. */
  readonly truncated: boolean;
  /** Bounded line-rect truncation summary when any atom or action witness exceeded 64 line rects. */
  readonly lineRectsTruncation?: {
    readonly limit: number;
    readonly truncatedQueries: number;
    readonly examined: number;
  };
}

/**
 * Pure, non-mutating Optical Engine v2 runner:
 * - Evaluates borderless interactive `action` witnesses for WCAG 2.2 contrast + independent verdicts
 *   with frame alignment (`context.frameId`), multi-mask union occlusion (`context.masks`), and
 *   honest truncation propagation (`witnesses.truncated || masks.truncated || cap`).
 * - Sanitizes borderless nav-link ink rectangles against 5px dark-bg collapse before v2 enrichment.
 * - Enriches v1 optical measurements with APCA 0.0.98G-4g Lc, per-bin Halo Annulus P15,
 *   and 2D contrast-weighted icon visual centroid.
 * - Emits experimental T1 `apca-readability` reference items without altering T0 pass/fail or severity.
 */
export function runOpticalV2(input: OpticalV2RunInput): OpticalV2RunResult {
  const opts = input.options ?? {};
  const lang: ReportLang = opts.lang === 'en' ? 'en' : 'zh';
  const unit: CoordUnit = opts.unit ?? input.context.unit;
  const scaleFactor = opts.scaleFactor ?? input.context.scaleFactor;
  const enableApca = opts.enableApca ?? true;
  const enableHalo = opts.enableHalo ?? true;
  const enableIconCentroid = opts.enableIconCentroid ?? true;
  const enableActionText = opts.enableActionText ?? true;
  const maxActions = Math.max(
    1,
    Math.min(256, Math.floor(opts.maxActionWitnesses ?? DEFAULT_MAX_ACTION_WITNESSES)),
  );

  const occlusionMasks =
    input.context.masks.state === 'measured' ? input.context.masks.data : undefined;

  let truncated =
    (input.context.witnesses.state === 'measured' && input.context.witnesses.truncated === true) ||
    (input.context.masks.state === 'measured' && input.context.masks.truncated === true);
  let lineRectsTruncatedQueries = 0;
  let lineRectsExamined = 0;

  const findings: LayoutFinding[] = [];
  const probeVerdicts: ProbeVerdict[] = [];
  const actionEvaluations: ActionWitnessEvaluation[] = [];
  const enrichedMeasurements: OpticalV2MeasurementEnrichment[] = [];
  const apcaReferences: ApcaReadabilityReferenceItem[] = [];
  const apcaEntries: Array<{
    readonly index: number;
    readonly atomId?: string;
    readonly scope?: string;
    readonly selector?: string;
    readonly rect?: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number; readonly width: number; readonly height: number };
    lc: number;
  }> = [];

  const rootDocScopeId =
    input.context.scopes.find((s) => s.kind === 'document' && s.parent === undefined)?.id ??
    input.context.scopes[0]?.id ??
    input.context.frameId;

  const rectOverlapIoU = (
    a: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number; readonly width: number; readonly height: number },
    b: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number; readonly width: number; readonly height: number },
  ): number => {
    const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const inter = ix * iy;
    if (inter <= 0) return 0;
    const union = a.width * a.height + b.width * b.height - inter;
    return union > 0 ? inter / union : 0;
  };

  const pushOrUpdateApcaReference = (
    ref: ApcaReadabilityReferenceItem,
    identity: {
      readonly atomId?: string;
      readonly scope?: string;
      readonly selector?: string;
      readonly rect?: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number; readonly width: number; readonly height: number };
      readonly lc: number;
    },
  ): void => {
    const existing = apcaEntries.find((e) => {
      if (identity.atomId && e.atomId && identity.atomId === e.atomId) return true;
      const sameScope =
        identity.scope !== undefined && e.scope !== undefined
          ? identity.scope === e.scope
          : true;
      if (!sameScope) return false;
      if (identity.selector && e.selector && identity.selector === e.selector) return true;
      if (identity.rect && e.rect && rectOverlapIoU(identity.rect, e.rect) >= 0.8) return true;
      return false;
    });
    if (!existing) {
      const idx = apcaReferences.length;
      apcaReferences.push(ref);
      apcaEntries.push({
        index: idx,
        atomId: identity.atomId,
        scope: identity.scope,
        selector: identity.selector,
        rect: identity.rect,
        lc: identity.lc,
      });
      return;
    }
    // Prefer real measured non-zero Lc over a 0-Lc fallback when both channels inspected the same control.
    if (Math.abs(existing.lc) < 0.01 && Math.abs(identity.lc) >= 0.01) {
      apcaReferences[existing.index] = ref;
      existing.lc = identity.lc;
    }
  };

  // 1. Borderless interactive action-text witnesses
  if (enableActionText && input.context.witnesses.state === 'measured') {
    const actionWitnesses = input.context.witnesses.data.filter(
      (w): w is ActionWitness => w.kind === 'action',
    );
    if (actionWitnesses.length > maxActions) {
      truncated = true;
    }
    const bounded = actionWitnesses.slice(0, maxActions);
    for (const witness of bounded) {
      const evaluated = evaluateActionTextWitness(witness, input.screenshot, scaleFactor, {
        lang,
        unit,
        computeApcaLc: enableApca ? apcaContrastLc : undefined,
        computeHaloContrast: enableHalo
          ? (img, roi, s, distantBg, excludeMasks) => {
              const h = measureHaloAnnulusContrast(img, roi, s, {
                inkDiffThreshold: 12,
                distantBg,
                excludeMasks,
              });
              if (h?.truncated) truncated = true;
              return h && !(h.truncated && !h.protectiveHaloDetected)
                ? h.haloContrastRatio
                : undefined;
            }
          : undefined,
        expectedFrameId: input.context.frameId,
        occlusionMasks,
      });
      actionEvaluations.push(evaluated);
      if (evaluated.lineRectsTruncated) {
        truncated = true;
        lineRectsTruncatedQueries++;
        lineRectsExamined += evaluated.lineRectsExamined ?? MAX_TEXT_LINE_RECTS_PER_ATOM;
      }
      probeVerdicts.push(evaluated.verdict);
      if (evaluated.finding) {
        findings.push(evaluated.finding);
      }
      if (enableApca && evaluated.worstApcaLc !== undefined) {
        const ref = buildApcaReadabilityReferenceItem({
          atomId: witness.subject.atomId,
          label: witness.subject.selector,
          lc: evaluated.worstApcaLc,
          wcagRatio: evaluated.worstWcagRatio,
          fontSizePx: witness.size,
          fontWeight: witness.weight,
          lang,
        });
        if (ref) {
          pushOrUpdateApcaReference(ref, {
            atomId: witness.subject.atomId,
            scope: witness.subject.scope || witness.frameId,
            selector: witness.subject.selector,
            rect: witness.subject.rect,
            lc: evaluated.worstApcaLc,
          });
        }
      }
    }
  }

  // 2. Non-mutating v2 enrichment of v1 optical measurements
  if (input.screenshot && input.baseMeasurements && input.baseMeasurements.length > 0) {
    const img = input.screenshot;
    for (const m of input.baseMeasurements) {
      const guarded = sanitizeBorderlessNavLinkInkRect(m.atom, m.metrics.inkRect);
      if (guarded.lineRectsTruncated) {
        truncated = true;
        lineRectsTruncatedQueries++;
        lineRectsExamined += guarded.lineRectsExamined;
      }
      const effectiveInkRect = guarded.inkRect;
      const baseMetrics = guarded.collapsedFallbackApplied
        ? {
            ...m.metrics,
            inkRect: effectiveInkRect,
            topGap: round2(Math.max(0, effectiveInkRect.top - m.metrics.pillRect.top)),
            bottomGap: round2(Math.max(0, m.metrics.pillRect.bottom - effectiveInkRect.bottom)),
            leftGap: round2(Math.max(0, effectiveInkRect.left - m.metrics.pillRect.left)),
            rightGap: round2(Math.max(0, m.metrics.pillRect.right - effectiveInkRect.right)),
            textLeftInset: round2(Math.max(0, effectiveInkRect.left - m.metrics.pillRect.left)),
          }
        : m.metrics;

      let apcaLc: number | undefined;
      let haloContrastRatio: number | undefined;
      let iconCentroid: IconCentroidMeasurement | undefined;

      const canonicalApcaLc =
        m.measuredFgRgb && m.measuredBgRgb
          ? round2(apcaContrastLc(m.measuredFgRgb, m.measuredBgRgb))
          : undefined;
      const baseWcagRatio = baseMetrics.contrastRatio;
      const hasPassingOrHighWcag = baseWcagRatio !== undefined && baseWcagRatio >= 3.0;

      if (enableHalo) {
        const halo = measureHaloAnnulusContrast(
          img,
          effectiveInkRect,
          scaleFactor,
          m.measuredBgRgb ? { distantBg: m.measuredBgRgb } : undefined,
        );
        if (halo?.truncated) {
          truncated = true;
        }
        if (halo && !(halo.truncated && !halo.protectiveHaloDetected)) {
          haloContrastRatio = reportedContrastRatio(halo.haloContrastRatio);
          if (enableApca && halo.bins.length > 0) {
            const sortedBins = [...halo.bins].sort(
              (a, b) => a.effectiveContrastRatio - b.effectiveContrastRatio,
            );
            const p15Idx = clamp(Math.ceil(0.15 * sortedBins.length) - 1, 0, sortedBins.length - 1);
            const p15Bin = sortedBins[p15Idx];
            const haloP15ApcaLc = round2(apcaContrastLc(p15Bin.fgRgb, p15Bin.annulusBgRgb));

            // Check whether the local background actually varies across bins (gradient / photo)
            // vs stays uniform (solid pill/page fill where a single noisy AA bin can sit ~24 RGB
            // units off the solid fill while the rest is flat). Require multiple bins to diverge
            // from the median annulus background AND confirm the P15 bin itself sits on a distinct
            // background from either the median or P75 bin before selecting the P15 AA-sensitive bin.
            const medianAnnulusBg = medianRgb(sortedBins.map((b) => b.annulusBgRgb));
            let varyingBgBins = 0;
            for (let bi = 0; bi < sortedBins.length; bi++) {
              if (rgbDist(sortedBins[bi].annulusBgRgb, medianAnnulusBg) >= 24) {
                varyingBgBins++;
              }
            }
            const p75Idx = clamp(Math.floor(0.75 * (sortedBins.length - 1)), 0, sortedBins.length - 1);
            const uniformBin = sortedBins[p75Idx];
            const uniformApcaLc = round2(apcaContrastLc(uniformBin.fgRgb, uniformBin.annulusBgRgb));
            const minVaryingBgBins = Math.max(3, Math.ceil(sortedBins.length * 0.2));
            const bgVaries =
              varyingBgBins >= minVaryingBgBins &&
              (rgbDist(p15Bin.annulusBgRgb, medianAnnulusBg) >= 24 ||
                rgbDist(p15Bin.annulusBgRgb, uniformBin.annulusBgRgb) >= 24);

            if (halo.protectiveHaloDetected && Math.abs(haloP15ApcaLc) >= 15) {
              apcaLc = haloP15ApcaLc;
            } else if (canonicalApcaLc !== undefined) {
              const fgConsistent =
                m.measuredFgRgb !== undefined && rgbDist(p15Bin.fgRgb, m.measuredFgRgb) <= 48;
              const ratioConsistent =
                baseWcagRatio === undefined ||
                p15Bin.effectiveContrastRatio >= baseWcagRatio * 0.55;
              if (
                bgVaries &&
                Math.abs(haloP15ApcaLc) >= 15 &&
                fgConsistent &&
                ratioConsistent &&
                p15Bin.annulusCohesion >= 0.6 &&
                Math.abs(haloP15ApcaLc) < Math.abs(canonicalApcaLc)
              ) {
                apcaLc = haloP15ApcaLc;
              } else {
                apcaLc = canonicalApcaLc;
              }
            } else if (!bgVaries) {
              if (!hasPassingOrHighWcag || Math.abs(uniformApcaLc) >= 15) {
                apcaLc = uniformApcaLc;
              }
            } else if (!hasPassingOrHighWcag || Math.abs(haloP15ApcaLc) >= 15) {
              apcaLc = haloP15ApcaLc;
            } else {
              // Fallback for synthetic callers without measuredFgRgb/BgRgb: find the bin whose
              // effective WCAG ratio best agrees with baseWcagRatio and yields non-degenerate APCA.
              let bestBinLc: number | undefined;
              let bestDiff = Number.POSITIVE_INFINITY;
              for (const bin of sortedBins) {
                const candidateLc = round2(apcaContrastLc(bin.fgRgb, bin.annulusBgRgb));
                if (Math.abs(candidateLc) < 15) continue;
                const diff = Math.abs(bin.effectiveContrastRatio - baseWcagRatio);
                if (diff < bestDiff) {
                  bestDiff = diff;
                  bestBinLc = candidateLc;
                }
              }
              apcaLc = bestBinLc;
            }
          }
        } else if (enableApca && canonicalApcaLc !== undefined) {
          apcaLc = canonicalApcaLc;
        }
      } else if (enableApca) {
        if (canonicalApcaLc !== undefined) {
          apcaLc = canonicalApcaLc;
        } else {
          const x0 = clamp(Math.floor(effectiveInkRect.left * scaleFactor), 0, img.width - 1);
          const y0 = clamp(Math.floor(effectiveInkRect.top * scaleFactor), 0, img.height - 1);
          const x1 = clamp(Math.ceil(effectiveInkRect.right * scaleFactor), x0 + 1, img.width);
          const y1 = clamp(Math.ceil(effectiveInkRect.bottom * scaleFactor), y0 + 1, img.height);
          const bgSamples: Rgb[] = [
            rgbAt(img, Math.floor((baseMetrics.pillRect.left + 2) * scaleFactor), Math.floor((baseMetrics.pillRect.top + 2) * scaleFactor)),
            rgbAt(img, Math.floor((baseMetrics.pillRect.right - 2) * scaleFactor), Math.floor((baseMetrics.pillRect.top + 2) * scaleFactor)),
            rgbAt(img, Math.floor((baseMetrics.pillRect.left + 2) * scaleFactor), Math.floor((baseMetrics.pillRect.bottom - 2) * scaleFactor)),
            rgbAt(img, Math.floor((baseMetrics.pillRect.right - 2) * scaleFactor), Math.floor((baseMetrics.pillRect.bottom - 2) * scaleFactor)),
          ];
          const estBg = medianRgb(bgSamples);
          const stepX = Math.max(1, Math.floor((x1 - x0) / 16));
          const stepY = Math.max(1, Math.floor((y1 - y0) / 8));
          let bestFg: Rgb | undefined;
          let bestDist = 0;
          for (let py = y0; py < y1; py += stepY) {
            for (let px = x0; px < x1; px += stepX) {
              const p = rgbAt(img, px, py);
              const d = rgbDist(p, estBg);
              if (d > bestDist) {
                bestDist = d;
                bestFg = p;
              }
            }
          }
          if (bestFg && bestDist >= 12) {
            const estLc = round2(apcaContrastLc(bestFg, estBg));
            if (!hasPassingOrHighWcag || Math.abs(estLc) >= 15) {
              apcaLc = estLc;
            }
          }
        }
      }

      if (apcaLc !== undefined && hasPassingOrHighWcag && Math.abs(apcaLc) < 15) {
        apcaLc = undefined;
      }

      if (enableIconCentroid && (m.atom.isGraphicControl === true || baseMetrics.iconRect)) {
        const targetBox =
          m.atom.isGraphicControl === true ? baseMetrics.pillRect : baseMetrics.iconRect!;
        iconCentroid =
          measureIconVisualCentroid(img, targetBox, scaleFactor, {
            orientedQuad: m.atom.orientedQuad,
          }) ?? undefined;
      }

      const v2Metrics: OpticalV2Metrics = {
        ...baseMetrics,
        ...(apcaLc !== undefined ? { apcaLc } : {}),
        ...(haloContrastRatio !== undefined ? { haloContrastRatio } : {}),
        ...(iconCentroid ? { iconVisualCentroid: iconCentroid.visualCentroid } : {}),
      };

      enrichedMeasurements.push({
        atomId: m.atom.id,
        metrics: v2Metrics,
        iconCentroid,
        ...(guarded.collapsedFallbackApplied ? { navLinkInkSanitized: true } : {}),
      });

      if (enableApca && apcaLc !== undefined && !m.atom.isDisabled && !m.atom.isPlaceholder) {
        const ref = buildApcaReadabilityReferenceItem({
          atomId: m.atom.id,
          label: m.atom.label,
          lc: apcaLc,
          wcagRatio: baseMetrics.contrastRatio,
          fontSizePx: m.atom.fontSizePx,
          fontWeight: m.atom.fontWeight,
          lang,
        });
        if (ref) {
          pushOrUpdateApcaReference(ref, {
            atomId: m.atom.id,
            scope: rootDocScopeId,
            selector: m.atom.selector,
            rect: m.atom.rect,
            lc: apcaLc,
          });
        }
      }
    }
  }

  return {
    findings,
    probeVerdicts,
    actionEvaluations,
    enrichedMeasurements,
    apcaReferences,
    truncated,
    ...(lineRectsTruncatedQueries > 0
      ? {
          lineRectsTruncation: {
            limit: MAX_TEXT_LINE_RECTS_PER_ATOM,
            truncatedQueries: lineRectsTruncatedQueries,
            examined: lineRectsExamined,
          },
        }
      : {}),
  };
}
