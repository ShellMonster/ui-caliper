import { analyzeAdvisories } from '../advisories/run.js';
import { intersectBoxRects, round2 } from '../geometry.js';
import { pickLang } from '../i18n.js';
import { runActionTextSlice083 } from '../optical/v2/action-text.js';
import { mergeAdditionalFindings } from '../rails/score.js';
import { runCoverage, type CoverageFindingCandidate } from '../rules/coverage/run.js';
import type { RailGridAnalysis } from '../types/analysis.js';
import type { VisualAtom } from '../types/atom.js';
import type { ReportLang } from '../types/base.js';
import type { BoxRect } from '../types/bounds.js';
import type { ExtendedFindingRule, ExtendedLayoutFinding, ProbeVerdict } from '../types/l0/extensions.js';
import type { LayoutFinding } from '../types/l0/finding.js';
import type { AdvisoryResult } from '../types/l3/advisory.js';
import type { PaintRef } from '../types/paint.js';
import type { PreparedPipelineContext } from './prepare.js';
import type { L0StageResult } from './run-l0.js';

export interface ExtensionsStageResult {
  readonly analysis: RailGridAnalysis;
  readonly advisories?: AdvisoryResult;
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
  rule: ExtendedFindingRule,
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
): ExtendedLayoutFinding {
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

/**
 * Runs opt-in 0.8.3 extensions:
 * 1. When `extendedChecks: true`: runs B1 coverage rules + B2 0.8.3 borderless action-link
 *    contrast slice with strict deduplication against legacy findings, keeping culled subjects
 *    on `PaintRef` (never mutating `atoms`, `decisions`, T1, or grid denominators).
 * 2. When `analyzerOptions.advisories === 'craft'`: runs B3 workspace craft advisories strictly
 *    isolated from L0 findings, `gridScore`, redlines, crops, and exit gates.
 */
export function runExtensionsStage(
  ctx: PreparedPipelineContext,
  l0: L0StageResult,
): ExtensionsStageResult {
  const { input, lang, unit, scaleFactor, opticalOcclusionOverflow } = ctx;
  let analysis = l0.analysis;

  if (input.extendedChecks === true && input.extendedContext) {
    const pixels =
      (input.checkPillOptical ?? true) && !opticalOcclusionOverflow
        ? input.decodedScreenshot
        : undefined;
    const atomById = new Map<string, VisualAtom>();
    for (const atom of l0.retainedAtoms) {
      atomById.set(atom.id, atom);
    }

    const covRes = runCoverage(input.extendedContext, {
      pixels,
      buttonCorners: input.buttonCorners,
    });
    const actRes = runActionTextSlice083(input.extendedContext, pixels, {
      lang,
      unit,
      scaleFactor,
    });

    if (input.probeVerdictsOut) {
      const allVerdicts: ProbeVerdict[] = [...covRes.verdicts, ...actRes.probeVerdicts];
      for (const v of allVerdicts) {
        input.probeVerdictsOut.push(v);
      }
    }

    const rawCoverageFindings = covRes.candidates.map((c, i) =>
      candidateToFinding(c, lang, atomById, i),
    );

    const coverFindings = rawCoverageFindings.filter((f) => f.rule === 'sibling-text-occluded');
    const breakFindings = rawCoverageFindings.filter((f) => f.rule === 'token-mid-break');

    // Deduplicate legacy generic findings superseded by specific 0.8.3 rules:
    // - `sibling-text-occluded` supersedes generic `element-overlap` on the same physical pair
    // - `token-mid-break` supersedes generic `control-unexpected-wrap` on the same segment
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

    // Deduplicate glued double-V `element-crowded` against legacy `element-crowded` on same pair
    const existingCrowded = baseFindings.filter((f) => f.rule === 'element-crowded');
    const dedupedCoverage = rawCoverageFindings.filter((f) => {
      if (f.rule !== 'element-crowded') return true;
      return !existingCrowded.some((e) =>
        sameUnorderedPair(e.subject, e.anchor, f.subject, f.anchor),
      );
    });

    // Deduplicate action-text `low-contrast-text` against legacy optical `low-contrast-text`
    const existingContrast = baseFindings.filter((f) => f.rule === 'low-contrast-text');
    const dedupedAction = actRes.findings.filter(
      (f) => !existingContrast.some((e) => samePhysicalElement(e.subject, f.subject)),
    );

    const extraFindings = [...dedupedCoverage, ...dedupedAction];
    if (extraFindings.length > 0 || removedBase) {
      const baseAnalysis = removedBase ? { ...analysis, findings: baseFindings } : analysis;
      analysis = mergeAdditionalFindings(
        baseAnalysis,
        extraFindings as unknown as readonly LayoutFinding[],
      );
    }
  }

  let advisories: AdvisoryResult | undefined;
  if (input.analyzerOptions?.advisories === 'craft') {
    const rawSurface = input.analyzerOptions.surface;
    const surface = rawSurface === 'auto' ? undefined : rawSurface;
    advisories = analyzeAdvisories({
      mode: 'craft',
      workspace: input.workspaceFacts,
      surface,
      lang,
    });
  }

  return { analysis, advisories };
}
