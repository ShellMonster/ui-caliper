import { basename } from 'node:path';
import type { ReportLang } from '../../core/types/base.js';
import type { ScanView } from '../../core/types/scan.js';
import {
  formatConfidenceScoreLabel,
  type ViewCoverageSummary,
} from '../coverage/format.js';
import { renderCoverageContextHtml } from '../coverage-features/context.js';
import { renderStateComparisonHtml } from '../dynamic/compare.js';
import {
  escapeHtml,
  safeLayerClass,
  safeLayerKindLabel,
  safeSeverityClass,
} from './escape.js';
import { renderFindingsSection } from './finding.js';
import { renderStandards } from './standards.js';

export function renderCoveragePanel(summary: ViewCoverageSummary, lang: ReportLang): string {
  const en = lang === 'en';
  if (!summary.available) {
    return `<div class="cov-panel cov-legacy">
      <div class="cov-head">
        <strong>${en ? 'Runtime Coverage' : '运行时覆盖率'}</strong>
        <span class="cov-pill warn">${en ? 'Unknown (Legacy)' : '未知（旧版）'}</span>
      </div>
      <div class="sub">${escapeHtml(summary.notes[0]?.text ?? summary.atoms.label)}</div>
    </div>`;
  }

  const maxOccludedShown = 12;
  const occludedItems = summary.optical.occludedAtoms.slice(0, maxOccludedShown);
  const hiddenOccluded = Math.max(0, summary.optical.occludedAtoms.length - occludedItems.length);
  const occludedHtml =
    occludedItems.length > 0
      ? `<div class="sub mono">${en ? 'Occluded controls: ' : '被遮挡跳过控件：'}${occludedItems
          .map((item) => {
            const reasonText =
              item.reason === 'occluded-full'
                ? en
                  ? 'full'
                  : '全遮挡'
                : en
                  ? 'partial'
                  : '部分遮挡';
            const pct = Math.round(item.occludedRatio * 100);
            const display = item.label ? `${item.label} (${item.atomId})` : item.atomId;
            return `${escapeHtml(display)} [${reasonText} ${pct}%]`;
          })
          .join(', ')}${hiddenOccluded > 0 ? (en ? `, +${hiddenOccluded} more` : `，另 ${hiddenOccluded} 项`) : ''}</div>`
      : '';

  const notesHtml =
    summary.notes.length > 0
      ? `<ul class="cov-notes">${summary.notes
          .map(
            (n) =>
              `<li class="cov-note ${n.kind === 'warn' ? 'warn' : 'info'}">${escapeHtml(n.text)}</li>`,
          )
          .join('')}</ul>`
      : '';

  const atomsWarn =
    (summary.atoms.truncated ?? 0) > 0 ||
    summary.extractionConfidence === 'unscorable' ||
    summary.extractionConfidence === 'low-coverage';
  const geoWarn = summary.geometry.spacingExecuted === false || summary.geometry.truncated === true;
  const safeAreaWarn = summary.safeArea.hasInferredRisk;
  const opticalWarn =
    summary.optical.state !== 'measured' ||
    (summary.optical.skippedOccluded ?? 0) > 0 ||
    (summary.optical.skippedTruncated ?? 0) > 0;

  return `<div class="cov-panel">
    <div class="cov-head">
      <strong>${en ? 'Runtime Coverage &amp; Evidence' : '运行时覆盖率与证据来源'}</strong>
      <span class="sub">${escapeHtml(summary.disclaimer)}</span>
    </div>
    <div class="cov-grid mono">
      <div class="cov-item ${atomsWarn ? 'cov-warn' : ''}"><span>${en ? 'Atoms' : '采集元素'}:</span> ${escapeHtml(summary.atoms.label)}</div>
      <div class="cov-item"><span>${en ? 'Bounds' : '边界证据'}:</span> ${escapeHtml(summary.bounds.label)}</div>
      <div class="cov-item ${geoWarn ? 'cov-warn' : ''}"><span>${en ? 'Geometry' : '几何检测'}:</span> ${escapeHtml(summary.geometry.label)}</div>
      <div class="cov-item ${safeAreaWarn ? 'cov-warn' : ''}"><span>${en ? 'Safe Area' : '安全区'}:</span> ${escapeHtml(summary.safeArea.label)}</div>
      <div class="cov-item ${opticalWarn ? 'cov-warn' : ''}"><span>${en ? 'Optical' : '光学检测'}:</span> ${escapeHtml(summary.optical.label)}</div>
      ${
        summary.typography
          ? `<div class="cov-item ${summary.typography.state !== 'measured' ? 'cov-warn' : ''}"><span>${en ? 'Typography' : '字号采集'}:</span> ${escapeHtml(summary.typography.label)}${
              summary.typography.rolesCovered.length > 0
                ? ` · ${escapeHtml(summary.typography.rolesCovered.slice(0, 8).join(', '))}`
                : ''
            }</div>`
          : ''
      }
    </div>
    ${occludedHtml}
    ${notesHtml}
  </div>`;
}

export function renderViewSection(
  res: ScanView,
  idx: number,
  viewCoverage: ViewCoverageSummary,
  lang: ReportLang,
): string {
  const en = lang === 'en';
  const opticalSkipMessages = {
    'pixel-limit-exceeded': en ? 'Optical checks skipped due to image size.' : '图片尺寸超限，已跳过光学检测。',
    'screenshot-failed': en ? 'Optical checks skipped due to screenshot failure.' : '截图失败，已跳过光学检测。',
    backdrop: en
      ? 'Optical checks skipped because a backdrop may affect the screenshot.'
      : '遮罩可能影响截图，已跳过光学检测。',
    'layer-isolation-failed': en
      ? 'Optical checks skipped because other layers could not be isolated.'
      : '未能隔离其他图层，已跳过光学检测。',
  };

  const m = res.analysis.metrics;
  const p = res.analysis.perf;
  const unit = viewCoverage.unit;
  const platformBadge = viewCoverage.platformLabel;
  const errorBanner = res.error
    ? `<div class="err-box">${en ? 'Scan Error: ' : '扫描异常：'}${escapeHtml(res.error)}</div>`
    : '';

  const encodeRelUrl = (relPath: string): string =>
    escapeHtml(
      relPath
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/'),
    );

  const cropsHtml =
    res.crops && res.crops.length > 0
      ? `<div class="crop-section">
              <div class="section-label">${
                en
                  ? `Redline Issue Close-Ups (Side-by-Side, ${res.crops.length} crops · Blue = reference/pill bounds, Red = off-rail/glyph ink · Click to zoom)`
                  : `问题局部红线特写（并列对比，共 ${res.crops.length} 处，蓝框=参考基准/胶囊外框，红框=偏离元素/文字墨迹，点击可放大）`
              }</div>
              <div class="crop-grid">
                ${res.crops
                  .map((crop) => {
                    const relSrc = encodeRelUrl(`screenshots/crops/${basename(crop.screenshotPath)}`);
                    const ruleTags = crop.rules
                      .map((r) => `<span class="tag ${safeSeverityClass(crop.severity)}">${escapeHtml(r)}</span>`)
                      .join(' ');
                    return `<figure class="crop-card">
                      <button type="button" class="crop-zoom" data-zoom-src="${relSrc}" data-zoom-title="${escapeHtml(`${crop.id} · ${crop.summary}`)}">
                        <img src="${relSrc}" alt="${escapeHtml(crop.id)}" loading="lazy" />
                      </button>
                      <figcaption>
                        <div class="crop-meta">
                          <span class="mono crop-id">${escapeHtml(crop.id)} (${escapeHtml(crop.findingIds.join(', '))})</span>
                          <span>${ruleTags}</span>
                        </div>
                        <div class="crop-summary">${en ? 'Rule inference' : '规则推断'} · ${escapeHtml(crop.summary)}</div>
                        <div class="sub mono">clip: x=${crop.clip.x}, y=${crop.clip.y}, ${crop.clip.width}×${crop.clip.height}${unit}</div>
                      </figcaption>
                    </figure>`;
                  })
                  .join('')}
              </div>
            </div>`
      : '';

  const findingsHtml = renderFindingsSection(res, viewCoverage, lang);

  const imgHtml = res.screenshotPath
    ? `<details class="full-shot" ${res.crops && res.crops.length > 0 ? '' : 'open'}>
            <summary>${en ? 'Full-Page Global Rail Overlay (Click to expand)' : '整页蓝/红全局网格透视全览图'}</summary>
            <div class="shot-wrap">
              <img src="${encodeRelUrl(`screenshots/${basename(res.screenshotPath)}`)}" alt="grid overlay ${idx + 1}" loading="lazy" />
            </div>
          </details>`
    : '';

  const layerLabelText = en && res.layer?.label === '主页面' ? 'Base Page' : res.layer?.label;
  const layerBadge = res.layer
    ? `<span class="layer-badge ${safeLayerClass(res.layer.kind)}">Layer ${Number.isFinite(res.layer.index) ? Math.max(0, Math.floor(res.layer.index)) : 0} · ${escapeHtml(safeLayerKindLabel(res.layer.kind))} · ${escapeHtml(layerLabelText)}</span>`
    : '';

  const scoreClass =
    res.error || m.findingCount > 0
      ? 'fail'
      : viewCoverage.extractionConfidence === 'unscorable' ||
          viewCoverage.extractionConfidence === 'low-coverage'
        ? 'warn'
        : 'pass';
  const scoreBadgeText = formatConfidenceScoreLabel(
    m.gridScore,
    viewCoverage.extractionConfidence,
    m.totalAtoms,
    lang,
    'badge',
  );

  const coverageContextHtml =
    res.unscorableReason ||
    res.pixelFallback ||
    res.totalFolds ||
    res.colorScheme ||
    res.redirectedFrom ||
    res.authRedirectWarning
      ? renderCoverageContextHtml(
          {
            unscorableReason: res.unscorableReason,
            pixelFallback: res.pixelFallback,
            ...(res.totalFolds && res.totalFolds > 1
              ? {
                  fold: {
                    foldIndex: res.foldIndex ?? 0,
                    totalFolds: res.totalFolds,
                    scrollY: res.scrollY ?? 0,
                  },
                }
              : {}),
            colorScheme: res.colorScheme,
            redirectedFrom: res.redirectedFrom,
            authRedirectWarning: res.authRedirectWarning,
          },
          lang,
        )
      : '';

  const comparisonsHtml =
    'comparisons' in res.analysis && res.analysis.comparisons
      ? renderStateComparisonHtml(res.analysis.comparisons, lang)
      : '';

  return `<section class="card">
        <div class="card-head">
          <div>
            <h2><span class="plat-badge">${platformBadge}</span>${layerBadge} ${escapeHtml(res.viewport.label)} (${res.viewport.width}×${res.viewport.height}${unit}) · ${escapeHtml(res.title || res.url)}</h2>
            <div class="sub mono">${escapeHtml(res.url)}</div>
          </div>
          <div class="score ${scoreClass}">${escapeHtml(scoreBadgeText)}</div>
        </div>
        <div class="kpi-row mono">
          <span>Atoms: ${m.totalAtoms}</span>
          <span>X-Rails(strong): ${m.totalXRails}(${m.strongXRails})</span>
          <span>Y-Rails(strong): ${m.totalYRails}(${m.strongYRails})</span>
          <span>Coverage: ${Math.round(m.railCoverageRatio * 100)}%</span>
          <span>Off-Rail: ${Math.round(m.offRailRatio * 100)}%</span>
          <span>Crops: ${res.crops?.length ?? 0}</span>
          <span>Extract: ${p.extractTimeMs ?? 0}ms / Analyze: ${p.analysisTimeMs}ms</span>
        </div>
        ${errorBanner}
        ${coverageContextHtml}
        ${renderCoveragePanel(viewCoverage, lang)}${renderStandards(res, en)}
        ${comparisonsHtml}
        ${res.httpStatus !== undefined ? `<div class="sub">HTTP ${escapeHtml(res.httpStatus)}</div>` : ''}
        ${(res.imageErrors ?? []).map((error) => `<div class="err-box">${escapeHtml(error)}</div>`).join('')}
        ${(res.layerAttempts ?? []).filter((a) => a.error).map((a) => `<div class="err-box">${escapeHtml(a.label)} · ${escapeHtml(a.triggerSelector)} · ${escapeHtml(a.error)}</div>`).join('')}
        ${res.opticalSkipReason ? `<div class="sub">${escapeHtml(opticalSkipMessages[res.opticalSkipReason])}</div>` : ''}
        ${cropsHtml}
        ${findingsHtml}
        ${imgHtml}
      </section>`;
}
