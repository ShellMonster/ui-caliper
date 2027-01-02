import { analyzeAdvisories } from '../advisories/run.js';
import { attachRootCausesToFindings } from '../attribution/resolve.js';
import {
  compareStates,
  mergeDynamicComparisonResults,
  type StateComparisonResult,
} from '../dynamic/compare.js';
import { intersectBoxRects, round2 } from '../geometry.js';
import { pickLang } from '../i18n.js';
import { analyzeDarkSurfaceGlare } from '../optical/dark-surface-glare.js';
import { runActionTextContrast } from '../optical/v2/action-text.js';
import { runOpticalV2 } from '../optical/v2/run.js';
import { mergeAdditionalFindings } from '../rails/score.js';
import type { FindingRule } from '../rule-catalog.js';
import { runCoverage, type CoverageFindingCandidate } from '../rules/coverage/run.js';
import type { RailGridAnalysis } from '../types/analysis.js';
import type { VisualAtom } from '../types/atom.js';
import type { ReportLang } from '../types/base.js';
import type { BoxRect } from '../types/bounds.js';
import type { ProbeVerdict } from '../types/l0/extensions.js';
import type { LayoutFinding, OpticalV2Metrics } from '../types/l0/finding.js';
import type { FocusReadabilityReferenceItem } from '../types/l1/focus.js';
import type { PassedSpecProof } from '../types/l2/tokens.js';
import type { AdvisoryResult } from '../types/l3/advisory.js';
import type { ExtractedPageContext } from '../types/observation.js';
import type { PaintRef } from '../types/paint.js';
import type { PreparedPipelineContext } from './prepare.js';
import type { L0StageResult } from './run-l0.js';

export interface ExtensionTruncationReport {
  readonly truncated: boolean;
  readonly truncatedChannels: readonly string[];
}

export interface ExtensionsStageResult {
  readonly analysis: RailGridAnalysis;
  readonly advisories?: AdvisoryResult;
  readonly comparisons?: StateComparisonResult;
  readonly l1References?: readonly FocusReadabilityReferenceItem[];
  readonly geometryTruncated?: boolean | ExtensionTruncationReport;
  readonly mergedFindingsDropped?: number;
  readonly revokedContrastPassAtomIds?: ReadonlySet<string>;
  readonly analysisTimeMs: number;
}

const EXTENSION_ACTION_WITNESS_CAP = 160;

function readWitnessTruncatedChannels(ctx?: ExtractedPageContext): readonly string[] {
  if (!ctx || ctx.witnesses.state !== 'measured') return [];
  const raw = (ctx.witnesses as { readonly truncatedChannels?: readonly string[] }).truncatedChannels;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.filter((ch): ch is string => typeof ch === 'string' && ch.length > 0);
  }
  return ctx.witnesses.truncated ? ['witnesses'] : [];
}

function ruleToExtensionChannel(rule: string): string {
  switch (rule) {
    case 'sibling-text-occluded':
      return 'paint';
    case 'empty-chart-canvas':
      return 'chart';
    case 'token-mid-break':
      return 'token';
    case 'sticky-column-mid-clip':
      return 'sticky';
    case 'element-crowded':
      return 'recall';
    case 'low-contrast-text':
      return 'action';
    default:
      return 'witnesses';
  }
}

function boxIoU(a: BoxRect, b: BoxRect): number {
  const inter = intersectBoxRects(a, b);
  if (!inter) return 0;
  const interArea = inter.width * inter.height;
  const unionArea = a.width * a.height + b.width * b.height - interArea;
  return unionArea > 0 ? interArea / unionArea : 0;
}

function boxOverlapOfSmaller(a: BoxRect, b: BoxRect): number {
  const inter = intersectBoxRects(a, b);
  if (!inter) return 0;
  const minArea = Math.min(a.width * a.height, b.width * b.height);
  return minArea > 0 ? (inter.width * inter.height) / minArea : 0;
}

function samePhysicalElement(
  a: Pick<VisualAtom, 'id' | 'selector' | 'rect'>,
  b: Pick<VisualAtom, 'id' | 'selector' | 'rect'>,
): boolean {
  if (a.id === b.id || a.selector === b.selector) return true;
  return boxIoU(a.rect, b.rect) >= 0.6;
}

function sameUnorderedPair(
  aSub: Pick<VisualAtom, 'id' | 'selector' | 'rect'>,
  aAnc: Pick<VisualAtom, 'id' | 'selector' | 'rect'>,
  bSub: Pick<VisualAtom, 'id' | 'selector' | 'rect'>,
  bAnc: Pick<VisualAtom, 'id' | 'selector' | 'rect'>,
): boolean {
  return (
    (samePhysicalElement(aSub, bSub) && samePhysicalElement(aAnc, bAnc)) ||
    (samePhysicalElement(aSub, bAnc) && samePhysicalElement(aAnc, bSub))
  );
}

function extractTestIdFromSelector(selector: string): string | undefined {
  const m = /^\[data-testid="([^"]+)"\]$/.exec(selector);
  return m ? m[1] : undefined;
}

function paintRefToFindingAtom(
  ref: PaintRef,
  rule: FindingRule,
  atomById: ReadonlyMap<string, VisualAtom>,
): VisualAtom {
  if (ref.atomId) {
    const existing = atomById.get(ref.atomId);
    if (existing) return existing;
  }
  const kind: VisualAtom['kind'] =
    rule === 'element-crowded' || rule === 'low-contrast-text'
      ? 'control'
      : rule === 'sticky-column-mid-clip'
        ? 'table'
        : rule === 'empty-chart-canvas'
          ? 'card'
          : 'heading';
  const testId = extractTestIdFromSelector(ref.selector);
  return {
    id: ref.atomId ?? ref.id,
    kind,
    tag: rule === 'empty-chart-canvas' ? 'canvas' : rule === 'element-crowded' ? 'button' : 'span',
    label: ref.label ?? '',
    selector: ref.selector,
    ...(testId ? { testId } : {}),
    regionId: ref.container || 'main',
    ancestorAtomIds: [],
    rect: ref.rect,
  };
}

function localizeCoverageMessage(c: CoverageFindingCandidate, lang: ReportLang): string {
  if (lang === 'en') return c.message;
  switch (c.rule) {
    case 'sibling-text-occluded':
      return `同容器不透明兄弟元素 ${c.anchor.selector} 遮挡了文本 ${c.subject.selector}（最小穿入深度 ${c.deltaValue}${c.unit}）`;
    case 'empty-chart-canvas': {
      const pct = c.chartMetrics ? round2(c.chartMetrics.uniformRatio * 100) : 100;
      const valid = c.chartMetrics?.validPixels ?? 0;
      const ticks = c.chartMetrics?.ticks ?? 0;
      return `图框内未检出数据墨迹：${c.subject.selector}（均匀像素占比 ${pct}%，有效像素 ${valid}，刻度=${ticks}）`;
    }
    case 'token-mid-break': {
      const lines = c.spacingMetrics?.measuredPx ?? c.deltaValue + 1;
      return `结构化标记在 ${c.subject.selector} 内发生词中断行（跨 ${lines} 行）`;
    }
    case 'sticky-column-mid-clip': {
      const side = c.spacingMetrics?.direction === 'left' ? '左' : '右';
      return `初始滚动位置下，${side}侧固定列 ${c.anchor.selector} 切开相邻表头文字 ${c.subject.selector}（切入 ${c.deltaValue}${c.unit}）`;
    }
    case 'element-crowded': {
      const expected = c.spacingMetrics?.expectedPx ?? 4;
      return `相邻圆角按钮 ${c.anchor.selector} 与 ${c.subject.selector} 存在双 V 贴合间距 ${c.deltaValue}${c.unit}（期望 ≥ ${expected}${c.unit}）`;
    }
    default:
      return pickLang(lang, c.message, c.message);
  }
}

function candidateToFinding(
  c: CoverageFindingCandidate,
  lang: ReportLang,
  atomById: ReadonlyMap<string, VisualAtom>,
  idx: number,
): LayoutFinding {
  const subject = paintRefToFindingAtom(c.subject, c.rule, atomById);
  const anchor =
    c.anchor.id === c.subject.id && c.anchor.selector === c.subject.selector
      ? subject
      : paintRefToFindingAtom(c.anchor, c.rule, atomById);
  return {
    id: `EXT-${idx + 1}`,
    rule: c.rule,
    axis: c.axis,
    severity: c.severity,
    subject,
    anchor,
    deltaPx: c.deltaValue,
    crossRegion: false,
    message: localizeCoverageMessage(c, lang),
    evidence: {
      measurement: c.rule === 'empty-chart-canvas' ? 'pixels' : 'geometry',
      limitations: [],
    },
    ...(c.spacingMetrics ? { spacingMetrics: c.spacingMetrics } : {}),
    witnessId: c.witnessId,
  };
}

function buildFallbackContext(ctx: PreparedPipelineContext, l0: L0StageResult): ExtractedPageContext {
  const { input, platform, unit, scaleFactor } = ctx;
  return {
    key: {
      ordinal: 0,
      requested: input.viewKey ?? '',
      effective: input.viewKey ?? '',
      platform,
      profile: 'default',
      width: input.viewport.width,
      height: input.viewport.height,
      scheme: input.colorScheme ?? 'no-preference',
      motion: 'no-preference',
      step: 0,
      fold: 0,
      scrollX: 0,
      scrollY: 0,
      layerPath: input.layer ? [input.layer.id] : [],
    },
    generation: 1,
    frameId: 'frame:0',
    unit,
    scaleFactor,
    scopes: [],
    layer: input.layer,
    atoms: l0.retainedAtoms,
    targets: { state: 'not-run', reason: 'not-requested' },
    masks: {
      state: 'measured',
      data: input.opticalOcclusions ?? [],
      truncated: false,
    },
    witnesses: { state: 'not-run', reason: 'not-requested' },
    styles: { state: 'not-run', reason: 'not-requested' },
    workspace: { state: 'not-run', reason: 'not-requested' },
    pageMeta: input.pageMeta,
    stats: ctx.stats,
  };
}

/**
 * Runs opt-in extended checks, Optical v2 enrichment, root-cause attribution,
 * dynamic state comparisons, and L3 advisories:
 * 1. `extendedChecks: true`: coverage rules + borderless action-link contrast.
 * 2. `opticalV2: true`: APCA Lc experimental ref + Halo P15 + 2D icon centroid (never replaces WCAG).
 * 3. `rootCause: true`: 9 deterministic CSS root-cause hints attached AFTER finding ID assignment.
 * 4. Dynamic & structural comparisons: dedicated `comparisons` channel (never alters L0 findings/gridScore).
 * 5. L3 `advisories`: `'craft'`, `'ai-slop'`, or `'all'` (with scoped L2 `passedProofs`), strictly isolated from L0.
 */
export function runExtensionsStage(
  ctx: PreparedPipelineContext,
  l0: L0StageResult,
  passedProofs?: readonly PassedSpecProof[],
): ExtensionsStageResult {
  const stageStart = performance.now();
  const { input, lang, unit, scaleFactor, opticalOcclusionOverflow } = ctx;
  let analysis = l0.analysis;
  const l1References: FocusReadabilityReferenceItem[] = [];
  const pixels =
    (input.checkPillOptical ?? true) && !opticalOcclusionOverflow
      ? input.decodedScreenshot
      : undefined;

  let opticalV2EnrichmentByAtomId: Map<string, OpticalV2Metrics> | undefined;
  let actionFindingsFromV2: readonly LayoutFinding[] | undefined;
  let actionTruncatedFromV2 = false;
  const extensionTruncatedChannels = new Set<string>();
  let mergedFindingsDropped = 0;
  const revokedContrastPassAtomIds = new Set<string>();

  for (const ch of readWitnessTruncatedChannels(input.extendedContext)) {
    extensionTruncatedChannels.add(ch);
  }
  if (input.extendedContext?.masks.state === 'measured' && input.extendedContext.masks.truncated) {
    extensionTruncatedChannels.add('masks');
  }

  const recordRevokedContrastPasses = (verdicts: readonly ProbeVerdict[]): void => {
    for (const v of verdicts) {
      if (v.rule === 'low-contrast-text' && (v.state === 'failed' || v.state === 'unverified')) {
        if (v.subject.atomId) revokedContrastPassAtomIds.add(v.subject.atomId);
      }
    }
  };

  const recordLineRectsTruncation = (lr: {
    readonly limit: number;
    readonly truncatedQueries: number;
    readonly examined: number;
  }): void => {
    const prevTrunc = analysis.perf.truncation;
    const prevCand = prevTrunc?.candidates;
    analysis = {
      ...analysis,
      perf: {
        ...analysis.perf,
        truncation: {
          ...prevTrunc,
          candidates: prevCand
            ? {
                ...prevCand,
                limit: Math.max(prevCand.limit, lr.limit),
                truncatedQueries: prevCand.truncatedQueries + lr.truncatedQueries,
                examined: prevCand.examined + lr.examined,
              }
            : {
                limit: lr.limit,
                truncatedQueries: lr.truncatedQueries,
                examined: lr.examined,
              },
        },
      },
    };
  };

  if (input.opticalV2 === true) {
    const effectiveContext = input.extendedContext ?? buildFallbackContext(ctx, l0);
    const v2Res = runOpticalV2({
      context: effectiveContext,
      screenshot: pixels,
      baseMeasurements: l0.optical.measurements,
      options: {
        lang,
        unit,
        scaleFactor,
        enableApca: true,
        enableHalo: true,
        enableIconCentroid: true,
        enableActionText: input.extendedChecks === true,
        maxActionWitnesses: EXTENSION_ACTION_WITNESS_CAP,
      },
    });
    if (v2Res.enrichedMeasurements.length > 0) {
      opticalV2EnrichmentByAtomId = new Map<string, OpticalV2Metrics>();
      for (const item of v2Res.enrichedMeasurements) {
        opticalV2EnrichmentByAtomId.set(item.atomId, item.metrics);
      }
    }
    if (v2Res.apcaReferences.length > 0) {
      l1References.push(...v2Res.apcaReferences);
    }
    if (v2Res.truncated) {
      const actionCount =
        effectiveContext.witnesses.state === 'measured'
          ? effectiveContext.witnesses.data.filter((w) => w.kind === 'action').length
          : 0;
      if (actionCount > EXTENSION_ACTION_WITNESS_CAP) {
        extensionTruncatedChannels.add('action');
      }
      if (extensionTruncatedChannels.size === 0) {
        extensionTruncatedChannels.add('optical-v2');
      }
    }
    if (v2Res.lineRectsTruncation) {
      recordLineRectsTruncation(v2Res.lineRectsTruncation);
    }
    if (input.extendedChecks === true) {
      actionFindingsFromV2 = v2Res.findings;
      actionTruncatedFromV2 = v2Res.truncated;
      recordRevokedContrastPasses(v2Res.probeVerdicts);
      if (input.probeVerdictsOut) {
        for (const v of v2Res.probeVerdicts) input.probeVerdictsOut.push(v);
      }
    }
  }

  if (input.extendedChecks === true && input.extendedContext) {
    const atomById = new Map<string, VisualAtom>();
    for (const atom of l0.retainedAtoms) {
      atomById.set(atom.id, atom);
    }

    const covRes = runCoverage(input.extendedContext, {
      pixels,
      buttonCorners: input.buttonCorners,
    });
    const actRes =
      actionFindingsFromV2 !== undefined
        ? {
            findings: actionFindingsFromV2,
            probeVerdicts: [] as readonly ProbeVerdict[],
            truncated: actionTruncatedFromV2,
            lineRectsTruncation: undefined,
          }
        : runActionTextContrast(input.extendedContext, pixels, {
            lang,
            unit,
            scaleFactor,
            maxActionWitnesses: EXTENSION_ACTION_WITNESS_CAP,
          });
    if (actRes.lineRectsTruncation) {
      recordLineRectsTruncation(actRes.lineRectsTruncation);
    }
    recordRevokedContrastPasses(actRes.probeVerdicts);

    if (input.probeVerdictsOut) {
      const allVerdicts: ProbeVerdict[] = [...covRes.verdicts, ...actRes.probeVerdicts];
      for (const skip of covRes.skips) {
        if (skip.reason === 'neighbor-probe-budget-exhausted' || skip.reason.includes('truncated')) {
          allVerdicts.push({
            subject: {
              id: skip.witnessId ?? `skip:${skip.rule}:${skip.reason}`,
              scope: input.extendedContext.scopes[0]?.id ?? 'doc:0',
              container: 'document',
              selector: skip.witnessId ?? skip.rule,
              rect: { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, midX: 0, midY: 0 },
            },
            rule: skip.rule,
            state: 'unverified',
            reason: skip.reason,
          });
        }
      }
      for (const v of allVerdicts) {
        input.probeVerdictsOut.push(v);
      }
    }

    const extraCoverageTruncated = covRes.truncated || actRes.truncated;
    if (covRes.attemptedCandidates > covRes.candidates.length) {
      extensionTruncatedChannels.add('coverage-candidates');
    }
    for (const skip of covRes.skips) {
      if (skip.reason.includes('truncated') || skip.reason.includes('budget-exhausted')) {
        extensionTruncatedChannels.add(ruleToExtensionChannel(skip.rule));
      }
    }
    if (actRes.truncated) {
      const actionCount =
        input.extendedContext.witnesses.state === 'measured'
          ? input.extendedContext.witnesses.data.filter((w) => w.kind === 'action').length
          : 0;
      if (
        actionCount > EXTENSION_ACTION_WITNESS_CAP ||
        actRes.lineRectsTruncation !== undefined ||
        extensionTruncatedChannels.size === 0
      ) {
        extensionTruncatedChannels.add('action');
      }
    }
    if (covRes.truncated && extensionTruncatedChannels.size === 0) {
      extensionTruncatedChannels.add('witnesses');
    }

    const rawCoverageFindings = covRes.candidates.map((c, i) =>
      candidateToFinding(c, lang, atomById, i),
    );

    const coverFindings = rawCoverageFindings.filter((f) => f.rule === 'sibling-text-occluded');
    const breakFindings = rawCoverageFindings.filter((f) => f.rule === 'token-mid-break');

    let removedBase = false;
    const baseFindings = analysis.findings.filter((base) => {
      if (base.rule === 'element-overlap' && coverFindings.length > 0) {
        const covered = coverFindings.some((c) =>
          sameUnorderedPair(base.subject, base.anchor, c.subject, c.anchor),
        );
        if (covered) {
          removedBase = true;
          return false;
        }
      }
      if (base.rule === 'control-unexpected-wrap' && breakFindings.length > 0) {
        const matched = breakFindings.some((b) => {
          if (samePhysicalElement(base.subject, b.subject)) return true;
          const hl = b.spacingMetrics?.highlightRect ?? b.subject.rect;
          return boxOverlapOfSmaller(hl, base.subject.rect) >= 0.5;
        });
        if (matched) {
          removedBase = true;
          return false;
        }
      }
      return true;
    });

    const existingCrowded = baseFindings.filter((f) => f.rule === 'element-crowded');
    const dedupedCoverage = rawCoverageFindings.filter((f) => {
      if (f.rule !== 'element-crowded') return true;
      return !existingCrowded.some((e) =>
        sameUnorderedPair(e.subject, e.anchor, f.subject, f.anchor),
      );
    });

    const existingContrast = baseFindings.filter((f) => f.rule === 'low-contrast-text');
    const dedupedAction = actRes.findings.filter(
      (f) => !existingContrast.some((e) => samePhysicalElement(e.subject, f.subject)),
    );

    const extraFindings = [...dedupedCoverage, ...dedupedAction];
    if (extraFindings.length > 0 || removedBase) {
      const baseAnalysis = removedBase ? { ...analysis, findings: baseFindings } : analysis;
      const attempted = baseAnalysis.findings.length + extraFindings.length;
      analysis = mergeAdditionalFindings(baseAnalysis, extraFindings);
      mergedFindingsDropped += Math.max(0, attempted - analysis.findings.length);
    }

    if (extraCoverageTruncated) {
      const prevTrunc = analysis.perf.truncation;
      const prevF = prevTrunc?.findings;
      const droppedCov = Math.max(0, covRes.attemptedCandidates - covRes.candidates.length);
      if (prevF) {
        analysis = {
          ...analysis,
          perf: {
            ...analysis.perf,
            truncation: {
              ...prevTrunc,
              findings: {
                ...prevF,
                attempted: prevF.attempted + droppedCov,
              },
            },
          },
        };
      } else if (droppedCov > 0) {
        analysis = {
          ...analysis,
          perf: {
            ...analysis.perf,
            truncation: {
              ...prevTrunc,
              findings: {
                limit: covRes.candidateLimit,
                attempted: covRes.attemptedCandidates,
                retained: covRes.candidates.length,
              },
            },
          },
        };
      }
    }
  }

  // Enrich opticalMetrics non-destructively (never mutating WCAG ratio, pass/fail, or severity)
  if (opticalV2EnrichmentByAtomId && opticalV2EnrichmentByAtomId.size > 0 && analysis.findings.length > 0) {
    let anyEnriched = false;
    const enrichedFindings = analysis.findings.map((f) => {
      if (!f.opticalMetrics) return f;
      const v2 = opticalV2EnrichmentByAtomId!.get(f.subject.id);
      if (!v2) return f;
      anyEnriched = true;
      return {
        ...f,
        opticalMetrics: {
          ...f.opticalMetrics,
          ...(v2.apcaLc !== undefined ? { apcaLc: v2.apcaLc } : {}),
          ...(v2.haloContrastRatio !== undefined ? { haloContrastRatio: v2.haloContrastRatio } : {}),
          ...(v2.iconVisualCentroid ? { iconVisualCentroid: v2.iconVisualCentroid } : {}),
        },
      };
    });
    if (anyEnriched) {
      analysis = { ...analysis, findings: enrichedFindings };
    }
  }

  // Decorate findings with deterministic CSS root-cause attribution AFTER finding ID assignment
  if (input.rootCause === true && analysis.findings.length > 0) {
    const decorated = attachRootCausesToFindings(analysis.findings, input.dynamicStyles, {
      lockShift: input.lockShift,
      lang,
    });
    if (decorated !== analysis.findings) {
      analysis = { ...analysis, findings: decorated };
    }
  }

  if (input.focusReferences && input.focusReferences.length > 0) {
    l1References.push(...input.focusReferences);
  }

  let comparisons: StateComparisonResult | undefined;
  const transientChromeOcclusions =
    input.pageMeta?.transientChromeOcclusions && input.pageMeta.transientChromeOcclusions.length > 0
      ? input.pageMeta.transientChromeOcclusions.map((o) => ({
          ...o,
          message:
            o.message ??
            pickLang(
              lang,
              `非模态瞬态浮层 ${o.bannerSelector} 同帧遮挡常驻${o.chromeKind === 'fab' ? '悬浮按钮' : o.chromeKind === 'top-bar' ? '顶栏' : '底栏'} ${o.chromeSelector}（${o.visuallyOccluded ? '视觉被盖' : ''}${o.visuallyOccluded && o.hitIntercepted ? '、' : ''}${o.hitIntercepted ? '采样命中被截' : ''}，重叠深度 ${o.overlapDepthPx}${unit}）。`,
              `Non-modal transient banner ${o.bannerSelector} overlaps persistent ${o.chromeKind} ${o.chromeSelector} in the same frame (${o.visuallyOccluded ? 'visually occluded' : ''}${o.visuallyOccluded && o.hitIntercepted ? ', ' : ''}${o.hitIntercepted ? 'hit-intercepted' : ''}, depth ${o.overlapDepthPx}${unit}).`,
            ),
        }))
      : undefined;
  const runComparisons =
    input.enableComparisons === true ||
    input.focusEvaluations !== undefined ||
    input.responsiveSweep !== undefined ||
    input.lockShift !== undefined ||
    input.themeSwitch !== undefined ||
    transientChromeOcclusions !== undefined;
  if (runComparisons) {
    const baseCmp = compareStates({
      lang,
      atoms: l0.retainedAtoms,
      focusEvaluations: input.focusEvaluations,
      themeSwitch: input.themeSwitch,
      transientChromeOcclusions,
    });
    comparisons = mergeDynamicComparisonResults(baseCmp, {
      focusEvaluations: input.focusEvaluations,
      responsiveSweep: input.responsiveSweep,
      lockShift: input.lockShift,
      themeSwitch: input.themeSwitch,
      transientChromeOcclusions,
    });
  }

  let advisories: AdvisoryResult | undefined;
  const advisoryMode = input.analyzerOptions?.advisories;
  if (advisoryMode === 'craft' || advisoryMode === 'ai-slop' || advisoryMode === 'all') {
    const rawSurface = input.analyzerOptions?.surface;
    const surface = rawSurface === 'auto' ? undefined : rawSurface;
    const l0SiblingGapPairKeys = new Set<string>();
    for (const f of analysis.findings) {
      if (f.rule === 'sibling-gap-inconsistent') {
        const a = f.subject.id;
        const b = f.anchor.id;
        l0SiblingGapPairKeys.add(a < b ? `${a}|${b}` : `${b}|${a}`);
      }
    }
    const atomsTruncated =
      Boolean(ctx.samplingTruncated) ||
      Boolean(ctx.stats.budgetReached) ||
      input.atoms.length > l0.retainedAtoms.length;
    const darkSurfaceGlare =
      (advisoryMode === 'craft' || advisoryMode === 'all') && pixels
        ? analyzeDarkSurfaceGlare({
            screenshot: pixels,
            atoms: l0.retainedAtoms,
            viewport: input.viewport,
            scaleFactor,
            occlusionIndex: ctx.occlusionIndex,
          })
        : undefined;
    advisories = analyzeAdvisories({
      mode: advisoryMode,
      workspace: input.workspaceFacts,
      typographySamples: l0.typographySamples,
      retainedAtoms: l0.retainedAtoms,
      separatorRects: input.pageMeta?.separatorRects,
      l0SiblingGapPairKeys,
      atomsTruncated,
      ...(darkSurfaceGlare ? { darkSurfaceGlare } : {}),
      passedProofs,
      viewKey: input.viewKey ?? input.extendedContext?.key.effective,
      scopeId: input.scopeId ?? input.extendedContext?.scopes[0]?.id,
      ...(advisoryMode === 'ai-slop' || advisoryMode === 'all'
        ? {
            styles: input.styleFacts,
            pixels: input.decodedScreenshot,
          }
        : {}),
      surface,
      platform: ctx.platform,
      viewportWidth: input.viewport.width,
      lang,
    });
  }

  const extensionTruncation: ExtensionTruncationReport | undefined =
    extensionTruncatedChannels.size > 0
      ? {
          truncated: true,
          truncatedChannels: [...extensionTruncatedChannels].sort(),
        }
      : undefined;

  return {
    analysis,
    ...(advisories ? { advisories } : {}),
    ...(comparisons ? { comparisons } : {}),
    ...(l1References.length > 0 ? { l1References } : {}),
    ...(extensionTruncation ? { geometryTruncated: extensionTruncation } : {}),
    ...(mergedFindingsDropped > 0 ? { mergedFindingsDropped } : {}),
    ...(revokedContrastPassAtomIds.size > 0 ? { revokedContrastPassAtomIds } : {}),
    analysisTimeMs: round2(performance.now() - stageStart),
  };
}
