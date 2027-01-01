import type { StateComparisonResult } from '../../core/dynamic/compare.js';
import { normalizeReportLang, pickLang } from '../../core/i18n.js';
import type { ReportLang } from '../../core/types/base.js';
import { escapeHtml } from '../html/escape.js';

export interface ProjectedStateComparison {
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly totalObservations: number;
  readonly headingInversionCount: number;
  readonly gridHoleCount: number;
  readonly sweepFractureCount: number;
  readonly sweepCrushCount: number;
  readonly lockShiftDetected: boolean;
  readonly focusClippedCount: number;
  readonly themeSwitchRegressionCount: number;
  readonly transientChromeOcclusionCount: number;
  readonly comparison: StateComparisonResult;
}

export function projectStateComparison(
  comparison: StateComparisonResult,
): ProjectedStateComparison {
  return {
    affectsScore: false,
    affectsGate: false,
    totalObservations: comparison.totalObservations,
    headingInversionCount: comparison.headingInversions.length,
    gridHoleCount: comparison.gridHoles.length,
    sweepFractureCount: comparison.responsiveSweep?.fractures.length ?? 0,
    sweepCrushCount: comparison.responsiveSweep?.crushes.length ?? 0,
    lockShiftDetected: comparison.lockShift?.detected === true,
    focusClippedCount:
      comparison.focusProbes?.filter((f) => f.state === 'clipped').length ?? 0,
    themeSwitchRegressionCount: comparison.themeSwitch?.regressions.length ?? 0,
    transientChromeOcclusionCount: comparison.transientChromeOcclusions?.length ?? 0,
    comparison,
  };
}

export function renderStateComparisonHtml(
  comparison: StateComparisonResult,
  lang?: ReportLang,
): string {
  const resolvedLang = normalizeReportLang(lang);
  const heading = pickLang(
    resolvedLang,
    '动态与跨状态结构观察（不计入 T0 分数与门禁）',
    'Dynamic & Structural State Comparisons (Non-Scoring)',
  );

  const items: string[] = [];

  for (const h of comparison.headingInversions) {
    items.push(
      `<li class="cmp-item cmp-heading"><code>heading-hierarchy-inversion</code> · ${escapeHtml(h.message)}</li>`,
    );
  }
  for (const g of comparison.gridHoles) {
    items.push(
      `<li class="cmp-item cmp-grid"><code>grid-unexpected-hole</code> · ${escapeHtml(g.message)}</li>`,
    );
  }
  if (comparison.responsiveSweep) {
    for (const f of comparison.responsiveSweep.fractures) {
      items.push(
        `<li class="cmp-item cmp-sweep"><code>small-range-fracture</code> · ${escapeHtml(f.message)}</li>`,
      );
    }
    for (const c of comparison.responsiveSweep.crushes) {
      items.push(
        `<li class="cmp-item cmp-sweep"><code>non-monotonic-crush</code> · ${escapeHtml(c.message)}</li>`,
      );
    }
  }
  if (comparison.lockShift?.detected) {
    items.push(
      `<li class="cmp-item cmp-lock"><code>overlay-scroll-lock-shift</code> · ${escapeHtml(comparison.lockShift.message)}</li>`,
    );
  }
  if (comparison.focusProbes) {
    for (const fp of comparison.focusProbes) {
      if (fp.state === 'clipped' && fp.clipFinding) {
        items.push(
          `<li class="cmp-item cmp-focus"><code>focus-ring-clipped</code> · ${escapeHtml(fp.clipFinding.message)}</li>`,
        );
      }
    }
  }
  if (comparison.themeSwitch) {
    for (const reg of comparison.themeSwitch.regressions) {
      items.push(
        `<li class="cmp-item cmp-theme"><code>${escapeHtml(reg.classification)}</code> · ${escapeHtml(reg.message)}</li>`,
      );
    }
    for (const fs of comparison.themeSwitch.frozenSurfaces) {
      items.push(
        `<li class="cmp-item cmp-theme"><code>frozen-light-surface</code> · ${escapeHtml(fs.message)}</li>`,
      );
    }
  }
  if (comparison.transientChromeOcclusions) {
    for (const occ of comparison.transientChromeOcclusions) {
      items.push(
        `<li class="cmp-item cmp-transient"><code>transient-chrome-occlusion</code> · ${escapeHtml(occ.message ?? `${occ.bannerSelector} overlaps ${occ.chromeSelector}`)}</li>`,
      );
    }
  }

  if (items.length === 0) {
    const emptyText = pickLang(resolvedLang, '无异常跨状态观察项。', 'No structural state anomalies observed.');
    return `<section class="dynamic-comparisons"><h3>${escapeHtml(heading)}</h3><p class="cmp-empty">${escapeHtml(emptyText)}</p></section>`;
  }

  return `<section class="dynamic-comparisons"><h3>${escapeHtml(heading)}</h3><ul class="cmp-list">${items.join('')}</ul></section>`;
}
