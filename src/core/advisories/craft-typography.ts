import {
  evaluateInlineControlBloat,
  EXTREME_BLOAT_FONT_RATIO,
  INLINE_BLOAT_FONT_RATIO,
  isFullWidthPrimaryCtaAtom,
  isMultiLineControlAtom,
} from '../control-visual-metrics.js';
import { resolveVisualRect } from '../evidence/bounds.js';
import { median, round2 } from '../geometry.js';
import { compareCanonicalStrings } from '../order.js';
import type { VisualAtom } from '../types/atom.js';
import type { PlatformKind, ReportLang } from '../types/base.js';
import type { CraftAdvisoryId, SurfaceKind } from '../types/l3/advisory.js';
import type { TypographySample } from '../types/typography.js';
import type { CraftAdvisoryItem, CraftEvalResult } from './craft.js';
import type { SpecExemptionProof } from './types.js';

const MIN_SPRAWL_SAMPLES = 12;
const WORKSPACE_SPRAWL_MIN_STEPS = 8;
const MARKETING_SPRAWL_MIN_STEPS = 10;
const EXTREME_SPRAWL_STEPS = 12;
const MIN_CLASH_PAIRS = 2;

const WORKSPACE_SCALE_MIN_RATIO = 1.12;
const WORKSPACE_SCALE_MAX_RATIO = 2.8;

const ICON_TEXT_RATIO_MIN = 0.65;
const ICON_TEXT_RATIO_MAX = 2.4;

function unitToPlatform(unit: TypographySample['unit']): PlatformKind {
  if (unit === 'dp' || unit === 'sp') return 'android';
  if (unit === 'px') return 'web';
  return 'ios';
}

/**
 * Evaluates the 3 typography craft L3 advisories (`affectsScore: false, affectsGate: false`):
 * 1. `type-scale-sprawl`: too many 0.5u-clustered font sizes with >= 2 narrow clash pairs
 *    (or extreme >= 12 steps), respecting L2 `PassedSpecProof(fact: 'fontSize')` exemptions.
 * 2. `workspace-heading-body-scale-imbalance`: app-workspace headline/body ratio < 1.12 or > 2.8.
 * 3. `control-font-proportion-imbalance`: bloated solid/inline controls (SSOT `evaluateInlineControlBloat`:
 *    H_vis / F >= 3.0 & H_vis > platformCompactMax, or H_vis / F >= 3.6) or disproportionate leading icons,
 *    respecting L2 `PassedSpecProof(fact: 'controlHeight')` exemptions.
 */
export function evaluateTypographyCraftAdvisories(params: {
  readonly samples: readonly TypographySample[] | undefined;
  readonly retainedAtoms?: readonly VisualAtom[];
  readonly surface?: SurfaceKind;
  readonly platform?: PlatformKind;
  readonly viewportWidth?: number;
  readonly passedProofs?: readonly SpecExemptionProof[];
  readonly excludeControlHeightAtomIds?: ReadonlySet<string>;
  readonly lang?: ReportLang;
}): CraftEvalResult {
  const {
    samples,
    retainedAtoms,
    surface,
    platform,
    viewportWidth = 1280,
    passedProofs,
    excludeControlHeightAtomIds,
    lang = 'en',
  } = params;
  const atomById = new Map<string, VisualAtom>();
  if (retainedAtoms) {
    for (const a of retainedAtoms) atomById.set(a.id, a);
  }
  const items: CraftAdvisoryItem[] = [];
  const skips: { id: CraftAdvisoryId; reason: string }[] = [];
  let evaluatedCount = 0;

  if (!samples || samples.length === 0) {
    return {
      items,
      skips: [
        { id: 'type-scale-sprawl', reason: 'missing-typography-telemetry' },
        { id: 'workspace-heading-body-scale-imbalance', reason: 'missing-typography-telemetry' },
        { id: 'control-font-proportion-imbalance', reason: 'missing-typography-telemetry' },
      ],
      evaluatedCount: 0,
    };
  }

  const usable = samples.filter(
    (s) =>
      s.role !== 'excluded-decorative' &&
      !s.ambiguousMixedStyle &&
      !s.isDisabled &&
      Number.isFinite(s.fontSize) &&
      s.fontSize > 0,
  );

  // Build L2 fontSize & controlHeight exemption lookups
  const exemptFontSizeByAtom = new Map<string, number>();
  const exemptControlHeightIds = new Set<string>();
  if (passedProofs) {
    for (const p of passedProofs) {
      if (p.state !== 'passed') continue;
      if (p.fact === 'fontSize' && typeof p.value === 'number' && Number.isFinite(p.value)) {
        for (const id of p.atomIds) {
          exemptFontSizeByAtom.set(id, p.value);
        }
      } else if (p.fact === 'controlHeight') {
        for (const id of p.atomIds) {
          exemptControlHeightIds.add(id);
        }
      }
    }
  }

  // 1. type-scale-sprawl
  const unexempted = usable.filter((s) => {
    const id = s.atomId ?? s.sampleId;
    const proved = exemptFontSizeByAtom.get(id);
    return proved === undefined || Math.abs(s.fontSize - proved) > 0.5;
  });

  if (unexempted.length < MIN_SPRAWL_SAMPLES) {
    skips.push({ id: 'type-scale-sprawl', reason: 'insufficient-typography-samples' });
  } else {
    evaluatedCount++;
    const stepBuckets = new Map<number, TypographySample[]>();
    for (const s of unexempted) {
      const q = Math.round(s.fontSize * 2) / 2;
      const list = stepBuckets.get(q);
      if (list) list.push(s);
      else stepBuckets.set(q, [s]);
    }
    const steps = [...stepBuckets.keys()].sort((a, b) => a - b);
    const k = steps.length;
    let clashPairs = 0;
    const clashSamples: string[] = [];
    for (let i = 0; i < steps.length - 1; i++) {
      const cur = steps[i];
      const nxt = steps[i + 1];
      const diff = nxt - cur;
      if (cur >= 12 && diff >= 0.75 - 1e-6 && diff <= 1.5 + 1e-6) {
        clashPairs++;
        for (const s of stepBuckets.get(cur) ?? []) clashSamples.push(s.atomId ?? s.sampleId);
        for (const s of stepBuckets.get(nxt) ?? []) clashSamples.push(s.atomId ?? s.sampleId);
      }
    }
    const kMax = surface === 'marketing-landing' ? MARKETING_SPRAWL_MIN_STEPS : WORKSPACE_SPRAWL_MIN_STEPS;
    if ((k >= kMax && clashPairs >= MIN_CLASH_PAIRS) || k >= EXTREME_SPRAWL_STEPS) {
      const atomIds = [...new Set(clashSamples.length > 0 ? clashSamples : unexempted.map((s) => s.atomId ?? s.sampleId))]
        .sort(compareCanonicalStrings)
        .slice(0, 12);
      const unit = unexempted[0].unit;
      items.push({
        id: 'type-scale-sprawl',
        autoFix: false,
        affectsScore: false,
        affectsGate: false,
        level: 'advisory',
        action: 'design-taste-review',
        message:
          lang === 'zh'
            ? `单页检出 ${k} 档字阶（0.5${unit} 聚类，含 ${clashPairs} 对微距冲突相邻字号：${steps.slice(0, 10).join('/')}），建议收敛至规范字阶。`
            : `Detected ${k} distinct font-size steps (${unit}, ${clashPairs} near-duplicate clash pair(s): ${steps.slice(0, 10).join('/')}); consider consolidating onto a deliberate type scale.`,
        atomIds,
      });
    }
  }

  // 2. workspace-heading-body-scale-imbalance
  if (surface === 'marketing-landing') {
    skips.push({ id: 'workspace-heading-body-scale-imbalance', reason: 'surface-not-applicable' });
  } else {
    const pageTitles = usable.filter((s) => s.role === 'page-title');
    const headings =
      pageTitles.length > 0 ? pageTitles : usable.filter((s) => s.role === 'section-heading');
    const bodyCandidates = usable.filter((s) => s.role === 'body-prose');
    const bodySamples =
      bodyCandidates.length > 0 ? bodyCandidates : usable.filter((s) => s.role === 'list-primary');

    if (headings.length === 0 || bodySamples.length === 0) {
      skips.push({ id: 'workspace-heading-body-scale-imbalance', reason: 'missing-heading-or-body' });
    } else {
      evaluatedCount++;
      const topHeading = headings.reduce((a, b) => (b.fontSize > a.fontSize ? b : a));
      const medBody = round2(median(bodySamples.map((s) => s.fontSize)));
      if (medBody > 0) {
        const ratio = round2(topHeading.fontSize / medBody);
        if (ratio < WORKSPACE_SCALE_MIN_RATIO - 1e-6 || ratio > WORKSPACE_SCALE_MAX_RATIO + 1e-6) {
          const atomIds = [topHeading.atomId ?? topHeading.sampleId, bodySamples[0].atomId ?? bodySamples[0].sampleId]
            .sort(compareCanonicalStrings);
          items.push({
            id: 'workspace-heading-body-scale-imbalance',
            autoFix: false,
            affectsScore: false,
            affectsGate: false,
            level: 'advisory',
            action: 'design-taste-review',
            message:
              lang === 'zh'
                ? `应用工作区主标题（${topHeading.fontSize}${topHeading.unit}）与正文（中位 ${medBody}${topHeading.unit}）字号比为 ${ratio}x，偏离平衡区间 [${WORKSPACE_SCALE_MIN_RATIO}, ${WORKSPACE_SCALE_MAX_RATIO}]。`
                : `Workspace heading (${topHeading.fontSize}${topHeading.unit}) to body (${medBody}${topHeading.unit}) scale ratio is ${ratio}x, outside balanced range [${WORKSPACE_SCALE_MIN_RATIO}, ${WORKSPACE_SCALE_MAX_RATIO}].`,
            atomIds,
          });
        }
      }
    }
  }

  // 3. control-font-proportion-imbalance
  evaluatedCount++;
  const bloatedControls: string[] = [];
  const bloatDetails: string[] = [];
  const iconImbalanced: string[] = [];
  for (const s of usable) {
    const id = s.atomId ?? s.sampleId;
    const isSolidControl =
      s.role === 'button-solid' ||
      (s.hasDistinctSurface === true &&
        (s.role === 'segmented-tab' || s.role === 'field-value' || s.role === 'button-ghost'));
    const visRect = resolveVisualRect({
      rect: s.rect,
      visualRect: s.visualRect,
      visibleRect: s.visibleRect,
    } as VisualAtom).rect;
    const hitRect = s.rect;
    if (isSolidControl && !exemptControlHeightIds.has(id) && !excludeControlHeightAtomIds?.has(id)) {
      const effectivePlatform = platform ?? unitToPlatform(s.unit);
      const isFullWidth = isFullWidthPrimaryCtaAtom(
        {
          kind: 'control',
          subKind: s.role === 'segmented-tab' ? 'segmented' : s.role === 'field-value' ? 'field' : 'button',
          rect: hitRect,
          visualRect: visRect,
          lineCount: s.lineCount,
        },
        viewportWidth,
      );
      const matchedAtom = s.atomId ? atomById.get(s.atomId) : undefined;
      const isMulti = isMultiLineControlAtom({
        tag: matchedAtom?.tag ?? '',
        controlTag: matchedAtom?.controlTag,
        role: matchedAtom?.role,
        lineCount: s.lineCount ?? matchedAtom?.lineCount,
        wrappedLineCount: matchedAtom?.wrappedLineCount,
      });
      const evalRes = evaluateInlineControlBloat({
        platform: effectivePlatform,
        visualHeight: visRect.height,
        fontSize: s.fontSize,
        isFullWidthPrimaryCta: isFullWidth,
        isMultiLine: isMulti,
        hasDistinctSurface: s.role === 'button-solid' || s.hasDistinctSurface === true,
      });
      if (evalRes.bloated) {
        bloatedControls.push(id);
        if (bloatDetails.length < 3) {
          const heightUnit = effectivePlatform === 'android' ? 'dp' : s.unit;
          bloatDetails.push(
            `${visRect.height}${heightUnit} (hit ${hitRect.height}${heightUnit}) / ${s.fontSize}${s.unit} = ${evalRes.ratio}x`,
          );
        }
      }
    }
    if (typeof s.leadingIconHeight === 'number' && s.leadingIconHeight > 0) {
      const iconRatio = s.leadingIconHeight / s.fontSize;
      if (iconRatio <= ICON_TEXT_RATIO_MIN || iconRatio >= ICON_TEXT_RATIO_MAX) {
        iconImbalanced.push(id);
      }
    }
  }
  if (bloatedControls.length > 0 || iconImbalanced.length > 0) {
    const atomIds = [...new Set([...bloatedControls, ...iconImbalanced])]
      .sort(compareCanonicalStrings)
      .slice(0, 12);
    const partsZh: string[] = [];
    const partsEn: string[] = [];
    if (bloatedControls.length > 0) {
      const sampleStr = bloatDetails.length > 0 ? `（如 ${bloatDetails.join(', ')}）` : '';
      const sampleEn = bloatDetails.length > 0 ? ` (e.g. ${bloatDetails.join(', ')})` : '';
      partsZh.push(`${bloatedControls.length} 个实心/描边控件视觉高度与字号比例虚胖${sampleStr}（行内 ≥ ${INLINE_BLOAT_FONT_RATIO}x 且超平台紧凑上限，或 ≥ ${EXTREME_BLOAT_FONT_RATIO}x）`);
      partsEn.push(`${bloatedControls.length} solid/bordered inline control(s) with bloated visual height/font-size${sampleEn} (>= ${INLINE_BLOAT_FONT_RATIO}x above compact ceiling or >= ${EXTREME_BLOAT_FONT_RATIO}x)`);
    }
    if (iconImbalanced.length > 0) {
      partsZh.push(`${iconImbalanced.length} 个控件前导图标与字号比超出 (${ICON_TEXT_RATIO_MIN}, ${ICON_TEXT_RATIO_MAX})`);
      partsEn.push(`${iconImbalanced.length} control(s) with leading icon/font-size outside (${ICON_TEXT_RATIO_MIN}, ${ICON_TEXT_RATIO_MAX})`);
    }
    items.push({
      id: 'control-font-proportion-imbalance',
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      level: 'advisory',
      action: 'design-taste-review',
      message:
        lang === 'zh'
          ? `控件字号比例失衡：${partsZh.join('；')}，建议核查按钮高度、内边距或图标尺寸。`
          : `Control-to-font proportion imbalance: ${partsEn.join('; ')}.`,
      atomIds,
    });
  }

  return { items, skips, evaluatedCount };
}
