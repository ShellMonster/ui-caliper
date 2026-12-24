import { round2 } from '../../geometry.js';
import type { PixelImage } from '../../png-codec.js';
import type { CoordUnit, ReportLang } from '../../types/base.js';
import type {
  ExtendedLayoutFinding,
  OpticalV2Metrics,
  ProbeVerdict,
} from '../../types/l0/extensions.js';
import type { ExtractedPageContext } from '../../types/observation.js';
import { reportedContrastRatio } from '../contrast-wcag.js';
import { rgbAt, type PillOpticalMeasurement } from '../primitives.js';
import {
  evaluateActionTextWitness,
  runActionTextSlice083,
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

export { runActionTextSlice083 };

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
  readonly findings: readonly ExtendedLayoutFinding[];
  /** Independent probe verdicts for action witnesses (never fabricating contrastPassedAtomIds). */
  readonly probeVerdicts: readonly ProbeVerdict[];
  /** Detailed per-action evaluations. */
  readonly actionEvaluations: readonly ActionWitnessEvaluation[];
  /** Enriched v2 metrics for existing v1 measurements (non-mutating). */
  readonly enrichedMeasurements: readonly OpticalV2MeasurementEnrichment[];
  /** Experimental T1 APCA readability reference items (info-only, never affects score or gate). */
  readonly apcaReferences: readonly ApcaReadabilityReferenceItem[];
  /** True whenever witnesses, masks, or action-witness cap truncated evaluation. */
  readonly truncated: boolean;
}

const DEFAULT_MAX_ACTION_WITNESSES = 48;

/**
 * Pure, non-mutating Optical Engine v2 runner (0.8.4 slice):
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

  const findings: ExtendedLayoutFinding[] = [];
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
          ? (img, roi, s, distantBg, excludeMasks) =>
              measureHaloAnnulusContrast(img, roi, s, {
                inkDiffThreshold: 12,
                distantBg,
                excludeMasks,
              })?.haloContrastRatio
          : undefined,
        expectedFrameId: input.context.frameId,
        occlusionMasks,
      });
      actionEvaluations.push(evaluated);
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

      if (enableHalo) {
        const halo = measureHaloAnnulusContrast(img, effectiveInkRect, scaleFactor);
        if (halo) {
          haloContrastRatio = reportedContrastRatio(halo.haloContrastRatio);
          if (enableApca && halo.bins.length > 0) {
            const worstBin =
              halo.bins.find((b) => b.binIndex === halo.worstBinIndex) ?? halo.bins[0];
            apcaLc = round2(apcaContrastLc(worstBin.fgRgb, worstBin.annulusBgRgb));
          }
        }
      } else if (enableApca) {
        const cx = Math.floor(effectiveInkRect.midX * scaleFactor);
        const cy = Math.floor(effectiveInkRect.midY * scaleFactor);
        const bx = Math.floor((baseMetrics.pillRect.left + 2) * scaleFactor);
        const by = Math.floor((baseMetrics.pillRect.top + 2) * scaleFactor);
        apcaLc = round2(apcaContrastLc(rgbAt(img, cx, cy), rgbAt(img, bx, by)));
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
  };
}
