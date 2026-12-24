import type { ReportLang } from '../../core/types/base.js';
import type { AdvisoryResult } from '../../core/types/l3/advisory.js';
import { escapeHtml } from '../html/escape.js';

export interface AdvisoriesReportSummary {
  readonly state: AdvisoryResult['state'];
  readonly mode: AdvisoryResult['mode'];
  readonly surface?: AdvisoryResult['surface'];
  readonly itemCount: number;
  readonly evaluated: number;
  readonly skipped: number;
  readonly truncated: number;
  readonly excludedBySpecCount: number;
  readonly affectsScore: false;
  readonly affectsGate: false;
}

export function summarizeAdvisoriesResult(
  result: AdvisoryResult | undefined,
): AdvisoriesReportSummary | undefined {
  if (!result) return undefined;
  return {
    state: result.state,
    mode: result.mode,
    ...(result.surface ? { surface: result.surface } : {}),
    itemCount: result.items.length,
    evaluated: result.coverage.evaluated,
    skipped: result.coverage.skipped,
    truncated: result.coverage.truncated,
    excludedBySpecCount: result.excludedBySpec.reduce((s, e) => s + e.count, 0),
    affectsScore: false,
    affectsGate: false,
  };
}

export function renderAdvisoriesHtmlSection(
  result: AdvisoryResult | undefined,
  lang: ReportLang = 'en',
): string {
  if (!result) return '';
  const heading =
    lang === 'zh'
      ? `L3 设计建议（${result.mode} · 不影响评分与门禁）`
      : `L3 Design Advisories (${result.mode} · Non-Scoring / Non-Gating)`;

  if (result.state === 'skipped') {
    return [
      `<section class="standards-l3" data-tier="l3">`,
      `<h3>${escapeHtml(heading)}</h3>`,
      `<p class="standards-skipped">${lang === 'zh' ? '已跳过：' : 'Skipped: '}<code>${escapeHtml(result.skipReason)}</code></p>`,
      `</section>`,
    ].join('');
  }

  let bodyHtml = '';
  if (result.mode === 'ai-slop') {
    if (result.items.length === 0) {
      bodyHtml = `<p class="standards-empty">${lang === 'zh' ? '未达到跨维度共现阈值（无 L3 建议）。' : 'Co-occurrence gate not met (0 advisories).'}</p>`;
    } else {
      const item = result.items[0];
      const signalRows = item.signals
        .map(
          (sig) =>
            `<tr><td><code>${escapeHtml(sig.id)}</code></td><td>${escapeHtml(sig.dimension)}</td><td>${escapeHtml(sig.actual)}</td><td>${escapeHtml(sig.threshold)}</td><td>${escapeHtml(sig.sampleSize)}</td></tr>`,
        )
        .join('');
      bodyHtml = `<p>${escapeHtml(item.message)}</p><table><thead><tr><th>Signal</th><th>Dimension</th><th>Actual</th><th>Threshold</th><th>Samples</th></tr></thead><tbody>${signalRows}</tbody></table>`;
    }
  } else if (result.mode === 'craft') {
    if (result.items.length === 0) {
      bodyHtml = `<p class="standards-empty">${lang === 'zh' ? '无工作台 craft 建议。' : 'No workspace craft advisories.'}</p>`;
    } else {
      const list = result.items
        .map(
          (item) =>
            `<li><code>${escapeHtml(item.id)}</code>: ${escapeHtml(item.message)} (<code>${escapeHtml(item.atomIds.join(', '))}</code>)</li>`,
        )
        .join('');
      bodyHtml = `<ul class="standards-craft-list">${list}</ul>`;
    }
  } else {
    if (result.items.length === 0) {
      bodyHtml = `<p class="standards-empty">${lang === 'zh' ? '无 L3 建议。' : 'No L3 advisories.'}</p>`;
    } else {
      const chunks: string[] = [];
      for (const item of result.items) {
        if ('signals' in item) {
          const signalRows = item.signals
            .map(
              (sig) =>
                `<tr><td><code>${escapeHtml(sig.id)}</code></td><td>${escapeHtml(sig.dimension)}</td><td>${escapeHtml(sig.actual)}</td><td>${escapeHtml(sig.threshold)}</td><td>${escapeHtml(sig.sampleSize)}</td></tr>`,
            )
            .join('');
          chunks.push(
            `<p>${escapeHtml(item.message)}</p><table><thead><tr><th>Signal</th><th>Dimension</th><th>Actual</th><th>Threshold</th><th>Samples</th></tr></thead><tbody>${signalRows}</tbody></table>`,
          );
        } else {
          chunks.push(
            `<ul class="standards-craft-list"><li><code>${escapeHtml(item.id)}</code>: ${escapeHtml(item.message)} (<code>${escapeHtml(item.atomIds.join(', '))}</code>)</li></ul>`,
          );
        }
      }
      bodyHtml = chunks.join('');
    }
  }

  const excludedHtml =
    result.excludedBySpec.length > 0
      ? `<p class="standards-excluded">${escapeHtml(
          result.excludedBySpec
            .map((e) => `${e.id}<-${e.ruleId}(${e.count})`)
            .join(', '),
        )}</p>`
      : '';

  return [
    `<section class="standards-l3" data-tier="l3">`,
    `<h3>${escapeHtml(heading)}</h3>`,
    bodyHtml,
    excludedHtml,
    `</section>`,
  ].join('');
}
