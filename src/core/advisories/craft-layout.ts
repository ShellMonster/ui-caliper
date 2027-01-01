import { median, round2 } from '../geometry.js';
import { compareCanonicalStrings } from '../order.js';
import { buildBoundedSpatialIndex } from '../spatial-index.js';
import type { VisualAtom } from '../types/atom.js';
import type { PlatformKind, ReportLang } from '../types/base.js';
import type { BoxRect } from '../types/bounds.js';
import type { DarkSurfaceGlareResult } from '../types/glare.js';
import type { CraftAdvisoryId } from '../types/l3/advisory.js';
import type { TypographySample } from '../types/typography.js';
import type { CraftAdvisoryItem, CraftEvalResult } from './craft.js';
import type { SpecExemptionProof } from './types.js';

const MIN_ISOMORPHIC_RHYTHM_ITEMS = 5;
const MIN_MOBILE_SETTINGS_ROWS = 3;
const MOBILE_ROW_BLOAT_MIN_PITCH = 60;
const MOBILE_ROW_BLOAT_MIN_FONT_RATIO = 3.8;

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function lowerBoundMidY(sortedBoxes: readonly BoxRect[], minY: number): number {
  let lo = 0;
  let hi = sortedBoxes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedBoxes[mid].midY < minY) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function hasBoxBetweenMonotonic(
  a: BoxRect,
  b: BoxRect,
  sortedBoxes: readonly BoxRect[],
  cursor: { idx: number },
): boolean {
  const minY = a.bottom - 1;
  const maxY = b.top + 1;
  while (cursor.idx < sortedBoxes.length && sortedBoxes[cursor.idx].midY < minY) {
    cursor.idx++;
  }
  const minX = Math.min(a.left, b.left);
  const maxX = Math.max(a.right, b.right);
  for (let i = cursor.idx; i < sortedBoxes.length; i++) {
    const h = sortedBoxes[i];
    if (h.midY > maxY) break;
    const ox = Math.min(maxX, h.right) - Math.max(minX, h.left);
    if (ox >= 16) return true;
  }
  return false;
}

function isHeadingSampleRole(role: string): boolean {
  return (
    role === 'page-title' ||
    role === 'section-heading' ||
    role === 'card-title' ||
    /^h[1-6]$/i.test(role)
  );
}

function isBoxedSingleLineSettingControl(atom: VisualAtom): boolean {
  if (atom.kind !== 'control' || atom.isDisabled) return false;
  if (atom.hasDistinctSurface !== true) return false;
  if (atom.controlTag === 'switch' || atom.controlTag === 'checkbox' || atom.controlTag === 'radio') {
    return false;
  }
  const lines = atom.wrappedLineCount ?? atom.lineCount ?? 1;
  if (lines > 1 || atom.isWrappedActionLink) return false;
  return atom.subKind === 'button' || atom.subKind === 'field' || atom.subKind === 'pill' || atom.subKind === 'segmented';
}

export interface LayoutCraftEvalResult extends CraftEvalResult {
  /** Control atom IDs claimed by `mobile-list-row-boxed-control-bloat` for dedup with `control-font-proportion-imbalance`. */
  readonly boxedRowControlIds: ReadonlySet<string>;
}

/**
 * Evaluates the 3 high-gated PR 4 L3 `craft` advisories (`affectsScore: false, affectsGate: false`):
 * 1. `vertical-rhythm-gap-outlier`: complete untruncated isomorphic stack (>= 5 items, same directParentId,
 *    stable MAD reference gaps, matching slots on both sides), deduped against L0 `sibling-gap-inconsistent`.
 * 2. `mobile-list-row-boxed-control-bloat`: mobile single-line settings list (>= 3 consecutive single-line
 *    label + right-side bordered single-line control rows, no subtitle, median pitch > 60u & pitch/font >= 3.8),
 *    respecting L2 `controlHeight` proofs and deduplicating with `control-font-proportion-imbalance`.
 * 3. `dark-icon-glare-patch`: bounded local-ROI white sticker patch on verified dark canvas for small
 *    decorative icon/avatar slots, respecting L2 `darkSurfaceSlot` proofs.
 */
export function evaluateLayoutCraftAdvisories(params: {
  readonly retainedAtoms?: readonly VisualAtom[];
  readonly typographySamples?: readonly TypographySample[];
  readonly separatorRects?: readonly BoxRect[];
  readonly l0SiblingGapPairKeys?: ReadonlySet<string>;
  readonly atomsTruncated?: boolean;
  readonly darkSurfaceGlare?: DarkSurfaceGlareResult;
  readonly platform?: PlatformKind;
  readonly viewportWidth?: number;
  readonly passedProofs?: readonly SpecExemptionProof[];
  readonly lang?: ReportLang;
}): LayoutCraftEvalResult {
  const {
    retainedAtoms = [],
    typographySamples = [],
    separatorRects = [],
    l0SiblingGapPairKeys,
    atomsTruncated = false,
    darkSurfaceGlare,
    platform,
    viewportWidth = 1280,
    passedProofs = [],
    lang = 'en',
  } = params;

  const items: CraftAdvisoryItem[] = [];
  const skips: { id: CraftAdvisoryId; reason: string }[] = [];
  const boxedRowControlIds = new Set<string>();
  let evaluatedCount = 0;

  const exemptSiblingSpacingIds = new Set<string>();
  const exemptControlHeightIds = new Set<string>();
  const exemptDarkSlotIds = new Set<string>();
  for (const p of passedProofs) {
    if (p.state !== 'passed') continue;
    if (p.fact === 'siblingSpacing') for (const id of p.atomIds) exemptSiblingSpacingIds.add(id);
    if (p.fact === 'controlHeight') for (const id of p.atomIds) exemptControlHeightIds.add(id);
    if (p.fact === 'darkSurfaceSlot') for (const id of p.atomIds) exemptDarkSlotIds.add(id);
  }

  // 1. vertical-rhythm-gap-outlier
  if (atomsTruncated) {
    skips.push({ id: 'vertical-rhythm-gap-outlier', reason: 'candidates-truncated' });
  } else if (retainedAtoms.length < MIN_ISOMORPHIC_RHYTHM_ITEMS) {
    skips.push({ id: 'vertical-rhythm-gap-outlier', reason: 'insufficient-isomorphic-items' });
  } else {
    const headingRects: BoxRect[] = [];
    const byParent = new Map<string, VisualAtom[]>();
    for (const a of retainedAtoms) {
      if (a.rect.width <= 0 || a.rect.height <= 0) continue;
      if (a.kind === 'heading') {
        headingRects.push(a.rect);
        continue;
      }
      if (!a.directParentId || a.isFloatingTool || a.isUnpaintedOverlay) continue;
      const list = byParent.get(a.directParentId);
      if (list) {
        if (list.length < 64) list.push(a);
      } else {
        byParent.set(a.directParentId, [a]);
      }
    }
    for (const s of typographySamples) {
      if (!s.isDisabled && isHeadingSampleRole(s.role) && s.rect.width > 0 && s.rect.height > 0) {
        headingRects.push(s.rect);
      }
    }
    const sortedHeadings = headingRects.sort((a, b) => a.midY - b.midY);
    const sortedSeps = separatorRects
      .filter((sep) => sep.height <= 4 && sep.width >= 24)
      .sort((a, b) => a.midY - b.midY);

    let eligibleGroupFound = false;
    let outlierHit:
      | {
          readonly parentId: string;
          readonly outlierGap: number;
          readonly refMedian: number;
          readonly atomIds: readonly string[];
        }
      | undefined;

    for (const [parentId, group] of byParent) {
      if (group.length < MIN_ISOMORPHIC_RHYTHM_ITEMS) continue;
      const ordered = [...group].sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
      const firstMinY = ordered[0].rect.bottom - 1;
      const sepCursor = { idx: lowerBoundMidY(sortedSeps, firstMinY) };
      const headCursor = { idx: lowerBoundMidY(sortedHeadings, firstMinY) };

      // Partition into maximal consecutive isomorphic runs
      const runs: VisualAtom[][] = [];
      let curRun: VisualAtom[] = [];
      for (const atom of ordered) {
        if (curRun.length === 0) {
          curRun.push(atom);
          continue;
        }
        const prev = curRun[curRun.length - 1];
        const sameShape =
          atom.kind === prev.kind &&
          atom.subKind === prev.subKind &&
          Math.abs(atom.rect.left - prev.rect.left) <= 8 &&
          Math.abs(atom.rect.width - prev.rect.width) <= 12 &&
          Math.abs(atom.rect.height - prev.rect.height) <= 4 &&
          !atom.ancestorAtomIds.includes(prev.id) &&
          !prev.ancestorAtomIds.includes(atom.id) &&
          atom.rect.top >= prev.rect.bottom - 0.5 &&
          !hasBoxBetweenMonotonic(prev.rect, atom.rect, sortedSeps, sepCursor) &&
          !hasBoxBetweenMonotonic(prev.rect, atom.rect, sortedHeadings, headCursor);

        if (sameShape) {
          curRun.push(atom);
        } else {
          if (curRun.length >= MIN_ISOMORPHIC_RHYTHM_ITEMS) runs.push(curRun);
          curRun = [atom];
        }
      }
      if (curRun.length >= MIN_ISOMORPHIC_RHYTHM_ITEMS) runs.push(curRun);

      for (const run of runs) {
        eligibleGroupFound = true;
        const gaps: number[] = [];
        for (let i = 0; i < run.length - 1; i++) {
          gaps.push(round2(run[i + 1].rect.top - run[i].rect.bottom));
        }
        // Find the single maximum gap index and test leave-one-out MAD stability on >= 3 reference gaps
        let maxIdx = 0;
        for (let i = 1; i < gaps.length; i++) {
          if (gaps[i] > gaps[maxIdx]) maxIdx = i;
        }
        const refGaps = gaps.filter((_, i) => i !== maxIdx);
        if (refGaps.length < 3) continue;
        const refMed = median(refGaps);
        if (refMed < 2 || refMed > 24) continue;
        const mad = median(refGaps.map((g) => Math.abs(g - refMed)));
        if (mad > Math.max(2, refMed * 0.2)) continue;

        const outlierGap = gaps[maxIdx];
        const jump = outlierGap - refMed;
        if (jump >= Math.max(12, refMed * 1.5) && outlierGap / refMed >= 2.2 && outlierGap <= 96) {
          const a = run[maxIdx];
          const b = run[maxIdx + 1];
          if (l0SiblingGapPairKeys?.has(pairKey(a.id, b.id))) continue;
          if (exemptSiblingSpacingIds.has(a.id) && exemptSiblingSpacingIds.has(b.id)) continue;
          outlierHit = {
            parentId,
            outlierGap,
            refMedian: round2(refMed),
            atomIds: [a.id, b.id].sort(compareCanonicalStrings),
          };
          break;
        }
      }
      if (outlierHit) break;
    }

    if (!eligibleGroupFound) {
      skips.push({ id: 'vertical-rhythm-gap-outlier', reason: 'insufficient-isomorphic-items' });
    } else {
      evaluatedCount++;
      if (outlierHit) {
        items.push({
          id: 'vertical-rhythm-gap-outlier',
          autoFix: false,
          affectsScore: false,
          affectsGate: false,
          level: 'advisory',
          action: 'design-taste-review',
          message:
            lang === 'zh'
              ? `同构纵向列表（${outlierHit.parentId}）内出现孤立间距突变：该处净距 ${outlierHit.outlierGap}，显著高于其余同构基准中位数 ${outlierHit.refMedian}，建议核查是否遗漏间距规范或隐藏占位。`
              : `Isomorphic vertical stack (${outlierHit.parentId}) contains an isolated gap jump of ${outlierHit.outlierGap} vs stable peer median ${outlierHit.refMedian}.`,
          atomIds: outlierHit.atomIds,
        });
      }
    }
  }

  // 2. mobile-list-row-boxed-control-bloat
  const isMobileContext = platform === 'ios' || platform === 'android' || viewportWidth <= 480;
  if (!isMobileContext) {
    skips.push({ id: 'mobile-list-row-boxed-control-bloat', reason: 'non-mobile-context' });
  } else {
    // Pair single-line labels with horizontally aligned right-side boxed single-line controls
    const sampleByAtomId = new Map<string, TypographySample>();
    for (const s of typographySamples) {
      if (s.atomId && !sampleByAtomId.has(s.atomId)) sampleByAtomId.set(s.atomId, s);
    }
    const labelRows: Array<{
      readonly id: string;
      readonly containerKey: string;
      readonly rect: BoxRect;
      readonly fontSize: number;
      readonly lineCount: number;
    }> = [];
    for (const s of typographySamples) {
      if (s.isDisabled || s.ambiguousMixedStyle || s.role === 'excluded-decorative') continue;
      if (s.role !== 'form-label' && s.role !== 'list-primary' && s.role !== 'caption-meta') continue;
      if (!Number.isFinite(s.fontSize) || s.fontSize <= 0) continue;
      labelRows.push({
        id: s.atomId ?? s.sampleId,
        containerKey: s.groupContainerId ?? s.regionId ?? 'root',
        rect: s.rect,
        fontSize: s.fontSize,
        lineCount: s.lineCount ?? 1,
      });
    }
    if (labelRows.length === 0) {
      for (const a of retainedAtoms) {
        if (a.subKind !== 'label' || a.isDisabled) continue;
        const fs = a.fontSizePx;
        if (fs === undefined || !Number.isFinite(fs) || fs <= 0) continue;
        labelRows.push({
          id: a.id,
          containerKey: a.directParentId ?? a.regionId ?? 'root',
          rect: a.rect,
          fontSize: fs,
          lineCount: a.lineCount ?? 1,
        });
      }
    }

    const boxedControls = retainedAtoms.filter(isBoxedSingleLineSettingControl);
    interface MatchedSettingsRow {
      readonly containerKey: string;
      readonly rowTop: number;
      readonly control: VisualAtom;
      readonly fontSize: number;
      readonly hasSubtitleOrMultiline: boolean;
    }

    // Bucket labels strictly by containerKey and index via 2D STR R-Tree for O((N+M) log M)
    // matching even when 400+ pairs share identical Y coordinates.
    const labelsByContainer = new Map<string, typeof labelRows>();
    for (const lbl of labelRows) {
      const bucket = labelsByContainer.get(lbl.containerKey);
      if (bucket) bucket.push(lbl);
      else labelsByContainer.set(lbl.containerKey, [lbl]);
    }
    const controlsByContainer = new Map<string, VisualAtom[]>();
    for (const ctrl of boxedControls) {
      if (exemptControlHeightIds.has(ctrl.id)) continue;
      const ck =
        ctrl.directParentId ?? sampleByAtomId.get(ctrl.id)?.groupContainerId ?? ctrl.regionId ?? 'root';
      if (!labelsByContainer.has(ck)) continue;
      const bucket = controlsByContainer.get(ck);
      if (bucket) bucket.push(ctrl);
      else controlsByContainer.set(ck, [ctrl]);
    }

    const matchedRows: MatchedSettingsRow[] = [];
    for (const [ctrlContainerKey, ctrls] of controlsByContainer) {
      const containerLabels = labelsByContainer.get(ctrlContainerKey)!;
      const labelIndex = buildBoundedSpatialIndex(
        containerLabels.map((lbl, li) => ({
          minX: lbl.rect.right,
          maxX: lbl.rect.right,
          minY: lbl.rect.midY,
          maxY: lbl.rect.midY,
          orderKey: String(li),
          value: lbl,
        })),
      );
      const orderedCtrls = [...ctrls].sort((a, b) => {
        const ra = a.visualRect ?? a.rect;
        const rb = b.visualRect ?? b.rect;
        return ra.midY - rb.midY || ra.left - rb.left;
      });

      let prevRowMidY = Number.NEGATIVE_INFINITY;
      let prevRowRight = Number.NEGATIVE_INFINITY;
      for (const ctrl of orderedCtrls) {
        const ctrlRect = ctrl.visualRect ?? ctrl.rect;
        const vBand = Math.max(24, ctrlRect.height * 0.75);
        const sameRowAsPrev = Math.abs(ctrlRect.midY - prevRowMidY) <= vBand;
        const leftBound = sameRowAsPrev
          ? Math.max(ctrlRect.left - 480, prevRowRight)
          : ctrlRect.left - 480;
        prevRowMidY = ctrlRect.midY;
        prevRowRight = ctrlRect.right;

        const q = labelIndex.queryBounded(
          leftBound,
          ctrlRect.midY - vBand,
          ctrlRect.left + 8,
          ctrlRect.midY + vBand,
          { maxResults: 8 },
        );
        if (q.items.length === 0) continue;

        let rowLabelCount = 0;
        let anyMultiline = false;
        let primaryLbl: (typeof labelRows)[number] | undefined;
        let primaryDist = Number.POSITIVE_INFINITY;

        for (const lbl of q.items) {
          if (lbl.rect.right > ctrlRect.left + 8) continue;
          rowLabelCount++;
          if (lbl.lineCount > 1) anyMultiline = true;
          const d = Math.abs(lbl.rect.midY - ctrlRect.midY);
          if (d < primaryDist) {
            primaryDist = d;
            primaryLbl = lbl;
          }
        }

        if (rowLabelCount === 0 || !primaryLbl) continue;
        const hasSubtitleOrMultiline = rowLabelCount > 1 || anyMultiline || !q.complete;
        const fs = primaryLbl.fontSize || ctrl.fontSizePx || sampleByAtomId.get(ctrl.id)?.fontSize;
        if (!fs || !Number.isFinite(fs) || fs <= 0) continue;
        matchedRows.push({
          containerKey: ctrlContainerKey,
          rowTop: Math.min(primaryLbl.rect.top, ctrlRect.top),
          control: ctrl,
          fontSize: fs,
          hasSubtitleOrMultiline,
        });
      }
    }

    // Group matched single-line rows by containerKey
    const byContainer = new Map<string, MatchedSettingsRow[]>();
    for (const r of matchedRows) {
      const list = byContainer.get(r.containerKey);
      if (list) list.push(r);
      else byContainer.set(r.containerKey, [r]);
    }

    let evaluatedSettingsList = false;
    let bloatHit:
      | {
          readonly rowCount: number;
          readonly medianPitch: number;
          readonly ratio: number;
          readonly atomIds: readonly string[];
        }
      | undefined;

    for (const group of byContainer.values()) {
      const singleLineRows = group
        .filter((r) => !r.hasSubtitleOrMultiline)
        .sort((a, b) => a.rowTop - b.rowTop);
      if (singleLineRows.length < MIN_MOBILE_SETTINGS_ROWS) continue;
      evaluatedSettingsList = true;
      const pitches: number[] = [];
      for (let i = 0; i < singleLineRows.length - 1; i++) {
        const pitch = singleLineRows[i + 1].rowTop - singleLineRows[i].rowTop;
        if (pitch > 0 && pitch <= 160) pitches.push(pitch);
      }
      if (pitches.length < MIN_MOBILE_SETTINGS_ROWS - 1) continue;
      const medPitch = round2(median(pitches));
      const medFont = round2(median(singleLineRows.map((r) => r.fontSize)));
      const ratio = medFont > 0 ? round2(medPitch / medFont) : 0;
      if (medPitch > MOBILE_ROW_BLOAT_MIN_PITCH && ratio >= MOBILE_ROW_BLOAT_MIN_FONT_RATIO) {
        for (const r of singleLineRows) boxedRowControlIds.add(r.control.id);
        bloatHit = {
          rowCount: singleLineRows.length,
          medianPitch: medPitch,
          ratio,
          atomIds: singleLineRows.map((r) => r.control.id).sort(compareCanonicalStrings).slice(0, 12),
        };
        break;
      }
    }

    if (!evaluatedSettingsList) {
      skips.push({ id: 'mobile-list-row-boxed-control-bloat', reason: 'no-single-line-settings-list' });
    } else {
      evaluatedCount++;
      if (bloatHit) {
        items.push({
          id: 'mobile-list-row-boxed-control-bloat',
          autoFix: false,
          affectsScore: false,
          affectsGate: false,
          level: 'advisory',
          action: 'design-taste-review',
          message:
            lang === 'zh'
              ? `移动端纯单行设置列表（连续 ${bloatHit.rowCount} 行）采用独立边框控件导致行高虚胖：中位行高 ${bloatHit.medianPitch}（为字号的 ${bloatHit.ratio}x，超过 60 / 3.8x），建议精简行内边框或改为轻量披露行。`
              : `Mobile single-line settings list (${bloatHit.rowCount} consecutive rows) has bloated boxed controls: median row pitch ${bloatHit.medianPitch} (${bloatHit.ratio}x font size, exceeding 60 / 3.8x).`,
          atomIds: bloatHit.atomIds,
        });
      }
    }
  }

  // 3. dark-icon-glare-patch
  if (!darkSurfaceGlare) {
    skips.push({ id: 'dark-icon-glare-patch', reason: 'missing-screenshot' });
  } else if (darkSurfaceGlare.state === 'skipped') {
    skips.push({ id: 'dark-icon-glare-patch', reason: darkSurfaceGlare.skipReason ?? 'skipped' });
  } else {
    evaluatedCount++;
    const unexemptPatches = darkSurfaceGlare.patches.filter((p) => !exemptDarkSlotIds.has(p.atomId));
    if (unexemptPatches.length > 0) {
      const atomIds = [...new Set(unexemptPatches.map((p) => p.atomId))]
        .sort(compareCanonicalStrings)
        .slice(0, 12);
      const maxCore = Math.max(...unexemptPatches.map((p) => p.erodedCoreAreaLogicalSq));
      items.push({
        id: 'dark-icon-glare-patch',
        autoFix: false,
        affectsScore: false,
        affectsGate: false,
        level: 'advisory',
        action: 'design-taste-review',
        message:
          lang === 'zh'
            ? `暗色画布上检出 ${unexemptPatches.length} 处小型图标/头像槽疑似白底贴纸亮块（最大腐蚀核心面积 ${round2(maxCore)} 平方逻辑单位），建议改用透明背景或深色适配资源。`
            : `Detected ${unexemptPatches.length} small icon/avatar slot(s) with bright white sticker patch on dark canvas (max eroded core area ${round2(maxCore)} logical sq units); consider transparent or dark-mode assets.`,
        atomIds,
      });
    }
  }

  return { items, skips, evaluatedCount, boxedRowControlIds };
}
