import type { ReportLang } from '../../core/types/base.js';
import type { CrossViewConsistencyResult } from '../../core/advisories/types.js';
import { escapeHtml } from '../html/escape.js';

export interface ConsistencyReportProjection {
  readonly version: 1;
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly totals: CrossViewConsistencyResult['totals'];
  readonly thresholdsUsed: CrossViewConsistencyResult['thresholdsUsed'];
  readonly advisoryCount: number;
  readonly conflictCount: number;
}

export function projectConsistencySummary(
  result: CrossViewConsistencyResult,
): ConsistencyReportProjection {
  return {
    version: result.version,
    affectsScore: false,
    affectsGate: false,
    totals: result.totals,
    thresholdsUsed: result.thresholdsUsed,
    advisoryCount: result.advisories.length + (result.typographyAdvisories?.length ?? 0),
    conflictCount: result.conflicts.length,
  };
}

export function renderConsistencyHtmlSection(
  result: CrossViewConsistencyResult,
  lang: ReportLang = 'en',
): string {
  const title =
    lang === 'zh'
      ? 'L3 跨视图/跨抽屉结构一致性对账（不影响评分与门禁）'
      : 'L3 Cross-View / Cross-Drawer Consistency Matrix (Non-Scoring / Non-Gating)';

  const bucketRows = result.buckets
    .map((b) => {
      const dist = Object.entries(b.distribution)
        .map(([k, v]) => `${k}:${v}`)
        .join(', ');
      return `<tr><td><code>${escapeHtml(b.bucketKey)}</code></td><td>${escapeHtml(String(b.templateCount))}</td><td>${escapeHtml(dist || '-')}</td><td>${escapeHtml(b.status)}${b.skipReason ? ` (${escapeHtml(b.skipReason)})` : ''}</td></tr>`;
    })
    .join('');

  const advisoryItems = [
    ...result.advisories.map(
      (a) =>
        `<li><code>${escapeHtml(a.bucketKey)}</code>: ${escapeHtml(a.message)} — outliers: <code>${escapeHtml(a.outlierTemplates.map((t) => `${t.pageKey}#${t.surfaceKey}`).join(', '))}</code></li>`,
    ),
    ...(result.typographyAdvisories ?? []).map(
      (a) =>
        `<li><code>${escapeHtml(a.bucketKey)}</code>: ${escapeHtml(a.message)} — outliers: <code>${escapeHtml(a.outlierTemplates.map((t) => `${t.pageKey}:${t.fontSize}${a.unit}`).join(', '))}</code></li>`,
    ),
  ].join('');

  const typoBucketRows = (result.typographyBuckets ?? [])
    .map((b) => {
      const dist = Object.entries(b.distribution)
        .map(([k, v]) => `${k}${b.unit}:${v}`)
        .join(', ');
      return `<tr><td><code>${escapeHtml(b.bucketKey)}</code></td><td>${escapeHtml(String(b.templateCount))}</td><td>${escapeHtml(dist || '-')}</td><td>${escapeHtml(b.status)}${b.skipReason ? ` (${escapeHtml(b.skipReason)})` : ''}</td></tr>`;
    })
    .join('');

  const allBucketRows = `${bucketRows}${typoBucketRows}`;

  const summaryLine = [
    `observations=${escapeHtml(String(result.totals.rawObservations))}`,
    `instances=${escapeHtml(String(result.totals.dedupedInstances))}`,
    `templates=${escapeHtml(String(result.totals.dedupedTemplates))}`,
    `advisories=${escapeHtml(String(result.totals.advisoriesEmitted))}`,
    `conflicts=${escapeHtml(String(result.totals.conflicts))}`,
    ...(result.totals.truncated
      ? [`truncated=${escapeHtml(String(result.totals.truncatedCount ?? 0))}`]
      : []),
  ].join(', ');

  return [
    `<section class="standards-consistency" data-tier="l3">`,
    `<h3>${escapeHtml(title)}</h3>`,
    `<p class="standards-summary">${summaryLine}</p>`,
    advisoryItems
      ? `<ul class="standards-consistency-advisories">${advisoryItems}</ul>`
      : `<p class="standards-empty">${escapeHtml(lang === 'zh' ? '无跨视图离群建议。' : 'No cross-view outlier advisories.')}</p>`,
    allBucketRows
      ? `<table><thead><tr><th>Bucket</th><th>Templates</th><th>Distribution</th><th>Status</th></tr></thead><tbody>${allBucketRows}</tbody></table>`
      : '',
    `</section>`,
  ].join('');
}
