import { mkdir, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { normalizeReportLang } from '../core/i18n.js';
import { formatGuidelineEvidence } from './guideline-evidence.js';
import { GUIDELINE_CATALOG } from '../core/guideline-catalog.js';
import { RULE_CATALOG } from '../core/rule-catalog.js';
import {
  VALID_LAYER_KINDS,
  type LayerKind,
  type ReportLang,
} from '../core/types.js';
import {
  formatConfidenceScoreLabel,
  formatEvidenceSource,
  safeUnitLabel,
  summarizeReportCoverage,
  summarizeViewCoverage,
  type ViewCoverageSummary,
} from './coverage-summary.js';
import {
  describeFinding, type ScanView,
  formatSpacingMeasuredUnit,
  toReportFinding,
} from './finding-evidence.js';

export interface HtmlReportOptions {
  readonly lang?: ReportLang;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderStandards({ analysis }: ScanView, en: boolean): string {
  const { guidelines, specViolations, specSkips } = analysis;
  if (!guidelines && !specViolations) return '';
  const decisions = new Map(analysis.decisions.map(d => [d.atomId, d]));
  const evidence = (ids: readonly string[]) => {
    const rows = ids.map(id => {
      const atom = decisions.get(id);
      if (!atom) return escapeHtml(id);
      const r = atom.rect;
      return escapeHtml(`${id} · ${atom.selector} [${r.left}, ${r.top}] – [${r.right}, ${r.bottom}]`);
    });
    return `<details class="sub"><summary>${en ? 'Layout boxes' : '布局框定位'} (${ids.length})</summary>${rows.join('<br>')}</details>`;
  };
  const panel = (title: string, contents: string) =>
    `<details style="background:var(--subpanel);padding:10px;overflow-wrap:anywhere"><summary>${title}</summary>${contents}</details>`;
  let html = '';
  if (guidelines) {
    const rows = guidelines.items.map(item => {
      const rule = Object.values(GUIDELINE_CATALOG).find(r => typeof r === 'object' && r.id === item.id);
      const source = typeof rule === 'object' && rule.source.startsWith('https://')
        ? `<a href="${escapeHtml(rule.source)}" rel="noopener noreferrer">${en ? 'Source' : '参考文档'}</a>` : '';
      return `<p>${escapeHtml(formatGuidelineEvidence(item, en))} ${source}</p>${evidence(item.atomIds)}`;
    });
    for (const skip of guidelines.ruleSkips ?? []) {
      rows.push(`<div class="sub">${escapeHtml(skip.ruleId)} · ${en ? 'Skipped' : '已跳过'} · ${escapeHtml(skip.skipReason)}</div>`);
    }
    if (guidelines.coverage.truncated) rows.push(`<div class="sub">${en ? 'Truncated' : '已截断'} · ${escapeHtml(guidelines.coverage.truncated)}</div>`);
    const count = guidelines.state === 'skipped'
      ? `${en ? 'Skipped' : '已跳过'} · ${escapeHtml(guidelines.skipReason)}` : guidelines.items.length;
    html += panel(`${en ? 'Platform Guidelines (unscored)' : '平台参考（不计分）'} · ${escapeHtml(guidelines.profile)} · ${count}`,
      `<div class="sub">${en ? 'Extraction confidence' : '采集置信度'} · ${escapeHtml(analysis.coverage?.extractionConfidence)}</div>${rows.join('')}`);
  }
  if (specViolations) {
    const rows = specViolations.map(v => `<p>${escapeHtml(v.ruleId)} · ${escapeHtml(typeof v.scope === 'string' ? v.scope : JSON.stringify(v.scope))}
      · ${escapeHtml(v.reference)} · ${escapeHtml(v.direction)} · ${en ? 'Start / end' : '起止距'}
      ${escapeHtml(v.measured.start ?? '—')} / ${escapeHtml(v.measured.end ?? '—')}${escapeHtml(v.unit)}
      · ${en ? 'Expected' : '约定'} <code>${escapeHtml(JSON.stringify(v.expected))}</code>
      · Δ ${escapeHtml(v.delta.start)} / ${escapeHtml(v.delta.end)}${escapeHtml(v.unit)}</p>${evidence(v.atomIds)}`);
    for (const skip of specSkips ?? []) {
      rows.push(`<div class="sub">${escapeHtml(skip.ruleId)} · ${en ? 'Skipped' : '已跳过'} · ${escapeHtml(skip.skipReason)}</div>`);
    }
    html += panel(`${en ? 'Project Spec · deviations' : '项目规格 · 偏差'} ${specViolations.length}
      · ${en ? 'skipped' : '跳过'} ${specSkips?.length ?? 0}`, rows.join(''));
  }
  return html;
}

function safeSeverityClass(severity: unknown): 'error' | 'warn' {
  return severity === 'error' ? 'error' : 'warn';
}

function renderCoveragePanel(summary: ViewCoverageSummary, lang: ReportLang): string {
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
                ? en ? 'full' : '全遮挡'
                : en ? 'partial' : '部分遮挡';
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
    </div>
    ${occludedHtml}
    ${notesHtml}
  </div>`;
}

function safeLayerKindLabel(kind: unknown): string {
  const s = String(kind ?? '');
  return VALID_LAYER_KINDS.has(s as LayerKind) ? s : 'layer';
}

function safeLayerClass(kind: unknown): 'layer-base' | 'layer-overlay' {
  return kind === 'base' ? 'layer-base' : 'layer-overlay';
}

export function buildHtmlReport(
  results: readonly ScanView[],
  options: HtmlReportOptions = {},
): string {
  const lang: ReportLang = normalizeReportLang(options.lang);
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
  const totalFindings = results.reduce((sum, r) => sum + r.analysis.metrics.findingCount, 0);
  const totalCrops = results.reduce((sum, r) => sum + (r.crops?.length ?? 0), 0);
  const reportCoverage = summarizeReportCoverage(results, lang);
  const viewCoverages = results.map((r) => summarizeViewCoverage(r, lang));
  const scorableScores: number[] = [];
  for (let i = 0; i < results.length; i++) {
    const res = results[i];
    if (res.error) continue;
    if (viewCoverages[i].extractionConfidence === 'unscorable') continue;
    scorableScores.push(res.analysis.metrics.gridScore);
  }
  const avgScoreDisplay =
    scorableScores.length > 0
      ? `${Math.round((scorableScores.reduce((sum, s) => sum + s, 0) / scorableScores.length) * 100) / 100}/100`
      : 'N/A';

  const sections = results
    .map((res, idx) => {
      const m = res.analysis.metrics;
      const p = res.analysis.perf;
      const viewCoverage = viewCoverages[idx];
      const unit = viewCoverage.unit;
      const platformBadge = viewCoverage.platformLabel;
      const errorBanner = res.error
        ? `<div class="err-box">${en ? 'Scan Error: ' : '扫描异常：'}${escapeHtml(res.error)}</div>`
        : '';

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
                    const relSrc = `screenshots/crops/${escapeHtml(basename(crop.screenshotPath))}`;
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

      const zeroFindingsCaveat = viewCoverage.hasLimitations
        ? en
          ? ' (Executed checks only; unexecuted, occluded, truncated, or unrecorded stages were not verified.)'
          : '（仅代表已执行检测未命中；未执行、被遮挡、被截断或未记录阶段未验证。）'
        : '';

      const findingsHtml =
        res.analysis.findings.length === 0 && !res.error
          ? `<div class="ok-box">${
              en
                ? `No alignment, spacing, optical centering, contrast, collision, overflow, or mobile guideline findings detected (Rail coverage ${Math.round(m.railCoverageRatio * 100)}%, aligned edges ${m.alignedEdgeCount}, standalone edges ${m.newRailEdgeCount})${zeroFindingsCaveat}`
                : `未检出脱轨、间距边距异常、图文光学偏位、碰撞溢出或移动端规范问题（主线覆盖率 ${Math.round(m.railCoverageRatio * 100)}%，对齐边 ${m.alignedEdgeCount}，独立新线 ${m.newRailEdgeCount}）${zeroFindingsCaveat}`
            }</div>`
          : res.analysis.findings.length > 0
            ? `<table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>${en ? 'Rule' : '规则'}</th>
                  <th>${en ? 'Delta' : '偏差'}</th>
                  <th>${en ? 'Cross-Region' : '跨区域'}</th>
                  <th>${en ? 'Element & Diagnosis' : '元素与诊断说明'}</th>
                </tr>
              </thead>
              <tbody>
                ${res.analysis.findings
                  .map((f) => {
                    const fUnit = f.opticalMetrics
                      ? safeUnitLabel(f.opticalMetrics.unit, res.platform)
                      : f.spacingMetrics?.unit
                        ? safeUnitLabel(f.spacingMetrics.unit, res.platform)
                        : unit;
                    const { basis, assessment, delta } = describeFinding(toReportFinding(f, res), lang, fUnit);
                    const om = f.opticalMetrics;
                    const iconPart =
                      om?.iconRect && om.iconTextGap !== undefined && om.iconTextMidYDelta !== undefined
                        ? ` | icon-gap ${om.iconTextGap}${fUnit}, icon-ΔY ${om.iconTextMidYDelta}${fUnit}`
                        : '';
                    const contrastPart =
                      om && typeof om.contrastRatio === 'number'
                        ? ` | contrast ${om.contrastRatio}:1`
                        : '';
                    // Contact already reports the same-row gap in its evidence, not padding.
                    const opticalNote = om && f.rule !== 'icon-text-contact'
                      ? `<div class="sub mono">${escapeHtml(
                          en
                            ? `optical: T:${om.topGap}${fUnit} / B:${om.bottomGap}${fUnit} | L:${om.leftGap}${fUnit} / R:${om.rightGap}${fUnit} | textInset ${om.textLeftInset}${fUnit}${iconPart}${contrastPart} (ink ${om.inkRect.width}×${om.inkRect.height}${fUnit} / box ${om.pillRect.width}×${om.pillRect.height}${fUnit})`
                            : `optical: 上留白 ${om.topGap}${fUnit} / 下留白 ${om.bottomGap}${fUnit} | 左留白 ${om.leftGap}${fUnit} / 右留白 ${om.rightGap}${fUnit} | textInset ${om.textLeftInset}${fUnit}${iconPart}${contrastPart} (墨迹 ${om.inkRect.width}×${om.inkRect.height}${fUnit} / 容器 ${om.pillRect.width}×${om.pillRect.height}${fUnit})`
                        )}</div>`
                      : '';
                    const sm = f.spacingMetrics;
                    const spacingUnit = formatSpacingMeasuredUnit(f.rule, fUnit);
                    const smSource = formatEvidenceSource(sm?.evidenceSource, lang);
                    const smSourcePart = smSource
                      ? en
                        ? ` | source: ${smSource}${sm?.isInferred ? ' (inferred default)' : ''}`
                        : ` | 来源：${smSource}${sm?.isInferred ? '（默认推断）' : ''}`
                      : sm?.isInferred
                        ? en ? ' | inferred default' : ' | 默认推断'
                        : '';
                    // These diagnoses already label clearance, line count, aspect or luminance.
                    const hideSpacingNote = RULE_CATALOG[f.rule]?.hideSpacingNoteInHtml === true;
                    const spacingNote = sm && !hideSpacingNote
                      ? `<div class="sub mono">spacing: ${escapeHtml(sm.kind)}${sm.direction ? `(${escapeHtml(sm.direction)})` : ''}${typeof sm.measuredPx === 'number' ? (en ? ` measured ${sm.measuredPx}${spacingUnit}` : ` 实测 ${sm.measuredPx}${spacingUnit}`) : ''}${typeof sm.expectedPx === 'number' ? (en ? ` / expected ${sm.expectedPx}${spacingUnit}` : ` / 基准 ${sm.expectedPx}${spacingUnit}`) : ''}${escapeHtml(smSourcePart)}</div>`
                      : '';
                    return `<tr>
                      <td class="mono">${escapeHtml(f.id)}</td>
                      <td><span class="tag ${safeSeverityClass(f.severity)}">${escapeHtml(f.rule)}</span></td>
                      <td class="mono">${escapeHtml(delta)}</td>
                      <td>${f.crossRegion ? (en ? 'Yes' : '是') : (en ? 'No' : '否')}</td>
                      <td>
                        <div>${escapeHtml(basis)}</div>
                        <div>${en ? 'Rule inference' : '规则推断'} · ${escapeHtml(f.message)}</div>
                        <div class="review">${escapeHtml(assessment)}</div>
                        ${opticalNote}
                        ${spacingNote}
                        <div class="sub mono">subject: ${escapeHtml(f.subject.selector)} | anchor: ${escapeHtml(f.anchor.selector)}</div>
                      </td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>`
            : '';

      const imgHtml = res.screenshotPath
        ? `<details class="full-shot" ${res.crops && res.crops.length > 0 ? '' : 'open'}>
            <summary>${en ? 'Full-Page Global Rail Overlay (Click to expand)' : '整页蓝/红全局网格透视全览图'}</summary>
            <div class="shot-wrap">
              <img src="screenshots/${escapeHtml(basename(res.screenshotPath))}" alt="grid overlay ${idx + 1}" loading="lazy" />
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
        ${renderCoveragePanel(viewCoverage, lang)}${renderStandards(res, en)}
        ${res.httpStatus !== undefined ? `<div class="sub">HTTP ${escapeHtml(res.httpStatus)}</div>` : ''}
        ${(res.imageErrors ?? []).map(error => `<div class="err-box">${escapeHtml(error)}</div>`).join('')}
        ${(res.layerAttempts ?? []).filter(a => a.error).map(a => `<div class="err-box">${escapeHtml(a.label)} · ${escapeHtml(a.triggerSelector)} · ${escapeHtml(a.error)}</div>`).join('')}
        ${res.opticalSkipReason ? `<div class="sub">${escapeHtml(opticalSkipMessages[res.opticalSkipReason])}</div>` : ''}
        ${cropsHtml}
        ${findingsHtml}
        ${imgHtml}
      </section>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="${en ? 'en' : 'zh-CN'}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${en ? 'UI Caliper · Cross-Platform Pixel-Rail &amp; Optical Layout Report' : 'UI Caliper · 跨端几何导轨与像素光学测量报告'}</title>
  <style>
    :root { color-scheme: light dark; --bg: #f8fafc; --panel: #ffffff; --subpanel: #f1f5f9; --text: #0f172a; --muted: #475569; --border: #e2e8f0; --warn: #92400e; --warn-bg: rgba(217, 119, 6, 0.14); }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #0f172a; --panel: #1e293b; --subpanel: #0f172a; --text: #f1f5f9; --muted: #94a3b8; --border: #334155; --warn: #fbbf24; --warn-bg: rgba(245, 158, 11, 0.18); }
    }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; font: 14px/1.5 -apple-system, "Segoe UI", "Microsoft YaHei UI", sans-serif; background: var(--bg); color: var(--text); }
    .wrap { max-width: 1360px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
    h1 { margin: 0; font-size: 20px; }
    h2 { margin: 0; font-size: 15px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
    .sub { color: var(--muted); margin-top: 2px; word-break: break-all; }
    .review { font-weight: 600; overflow-wrap: anywhere; }
    .card { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 16px; display: flex; flex-direction: column; gap: 14px; }
    .card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .kpi-row { display: flex; flex-wrap: wrap; gap: 14px; color: var(--muted); padding: 8px 10px; border-radius: 6px; border: 1px solid var(--border); }
    .cov-panel { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--subpanel); min-width: 0; }
    .cov-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; font-size: 13px; }
    .cov-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 6px 12px; }
    .cov-item { color: var(--text); min-width: 0; overflow-wrap: anywhere; }
    .cov-item span { color: var(--muted); font-weight: 600; }
    .cov-item.cov-warn { color: var(--warn); }
    .cov-pill { display: inline-block; padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 600; }
    .cov-pill.warn { background: var(--warn-bg); color: var(--warn); }
    .cov-notes { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; font-size: 12px; }
    .cov-note { overflow-wrap: anywhere; }
    .cov-note.warn { color: var(--warn); }
    .cov-note.info { color: var(--muted); }
    .score { padding: 4px 10px; border-radius: 999px; font-weight: 600; font-size: 13px; white-space: nowrap; }
    .score.pass { background: rgba(16, 185, 129, 0.14); color: #059669; }
    .score.warn { background: var(--warn-bg); color: var(--warn); }
    .score.fail { background: rgba(220, 38, 38, 0.14); color: #dc2626; }
    .ok-box { padding: 10px 12px; border-radius: 6px; background: rgba(16, 185, 129, 0.1); color: #059669; font-weight: 500; }
    .err-box { padding: 10px 12px; border-radius: 6px; background: rgba(220, 38, 38, 0.12); color: #dc2626; font-weight: 500; }
    .section-label { font-size: 13px; font-weight: 600; margin-bottom: 8px; }
    .crop-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 12px; }
    .crop-card { margin: 0; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--subpanel); display: flex; flex-direction: column; }
    .crop-zoom { all: unset; cursor: zoom-in; display: block; background: var(--panel); border-bottom: 1px solid var(--border); padding: 8px; }
    .crop-zoom img { width: 100%; max-height: 280px; object-fit: contain; display: block; border-radius: 4px; }
    .crop-card figcaption { padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
    .crop-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .crop-id { font-weight: 600; }
    .crop-summary { font-size: 13px; line-height: 1.45; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
    .tag { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 600; }
    .tag.error { background: rgba(220, 38, 38, 0.14); color: #dc2626; }
    .tag.warn { background: rgba(217, 119, 6, 0.14); color: #d97706; }
    .plat-badge { display: inline-block; padding: 1px 7px; margin-right: 6px; border-radius: 5px; font-size: 11px; font-weight: 700; background: rgba(37, 99, 235, 0.14); color: #2563eb; vertical-align: middle; }
    .layer-badge { display: inline-block; padding: 1px 7px; margin-right: 6px; border-radius: 5px; font-size: 11px; font-weight: 600; vertical-align: middle; }
    .layer-badge.layer-base { background: rgba(100, 116, 139, 0.14); color: #475569; }
    .layer-badge.layer-overlay { background: rgba(139, 92, 246, 0.16); color: #7c3aed; }
    .full-shot summary { cursor: pointer; font-weight: 600; font-size: 13px; color: var(--muted); user-select: none; }
    .shot-wrap { margin-top: 10px; }
    .shot-wrap img { width: 100%; height: auto; border-radius: 6px; border: 1px solid var(--border); display: block; }
    dialog#zoom-dialog { border: 1px solid var(--border); border-radius: 10px; padding: 14px; background: var(--panel); color: var(--text); max-width: 92vw; max-height: 92vh; }
    dialog#zoom-dialog::backdrop { background: rgba(15, 23, 42, 0.65); }
    .zoom-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
    .zoom-close { border: 1px solid var(--border); background: var(--subpanel); color: var(--text); border-radius: 6px; padding: 4px 10px; cursor: pointer; }
    #zoom-img { max-width: 88vw; max-height: 78vh; object-fit: contain; display: block; border-radius: 6px; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <h1>${en ? 'UI Caliper · Cross-Platform Pixel-Rail &amp; Optical Layout Report' : 'UI Caliper · 跨端几何导轨与像素光学布局测量报告'}</h1>
      <div class="sub">${
        en
          ? `Scanned Views: ${results.length} · Avg Grid Score: ${avgScoreDisplay} · Total Findings: ${totalFindings} · Redline Close-Ups: ${totalCrops}`
          : `扫描视图数：${results.length} · 平均网格得分：${avgScoreDisplay} · 告警总数：${totalFindings} · 局部红线特写：${totalCrops} 张`
      }</div>
      <div class="sub">${en
        ? 'Counts and severity reflect rule matches. Only human review can confirm a defect.'
        : '数量和严重度按规则命中统计，只有人工复核才能确认真实缺陷。'}</div>
      <div class="sub">${escapeHtml(reportCoverage.summaryLine)}</div>
      <div class="sub">${escapeHtml(reportCoverage.disclaimer)}</div>
    </header>
    ${sections}
  </div>
  <dialog id="zoom-dialog">
    <div class="zoom-head">
      <strong id="zoom-title"></strong>
      <button type="button" class="zoom-close" id="zoom-close">${en ? 'Close (Esc)' : '关闭 (Esc)'}</button>
    </div>
    <img id="zoom-img" alt="zoomed crop" />
  </dialog>
  <script>
    const dlg = document.getElementById('zoom-dialog');
    const img = document.getElementById('zoom-img');
    const title = document.getElementById('zoom-title');
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('.crop-zoom');
      if (!btn) return;
      img.src = btn.getAttribute('data-zoom-src') || '';
      title.textContent = btn.getAttribute('data-zoom-title') || '';
      dlg.showModal();
    });
    document.getElementById('zoom-close').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  </script>
</body>
</html>`;
}

export interface WriteReportResult {
  readonly reportJsonPath?: string;
  readonly reportHtmlPath?: string;
  readonly errors: readonly string[];
}

/**
 * Writes `report.json` and `report.html` independently so a failure in HTML generation/writing
 * never blocks persisting `report.json`, and returns explicit error details instead of swallowing them.
 */
export async function writeScanReportFiles(
  results: readonly ScanView[],
  outDir: string,
  options: HtmlReportOptions = {},
): Promise<WriteReportResult> {
  const absOut = resolve(outDir);
  const errors: string[] = [];
  let reportJsonPath: string | undefined;
  let reportHtmlPath: string | undefined;

  try {
    await mkdir(absOut, { recursive: true });
  } catch (err) {
    errors.push(`mkdir(${absOut}): ${err instanceof Error ? err.message : String(err)}`);
    return { errors };
  }

  const lang: ReportLang = normalizeReportLang(options.lang);
  const jsonTarget = resolve(absOut, 'report.json');
  try {
    const report = results.map(view => ({
      ...view,
      analysis: {
        ...view.analysis,
        findings: view.analysis.findings.map(f => toReportFinding(f, view)),
      },
      coverageSummary: summarizeViewCoverage(view, lang),
    }));
    await writeFile(jsonTarget, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    reportJsonPath = jsonTarget;
  } catch (err) {
    errors.push(`write report.json: ${err instanceof Error ? err.message : String(err)}`);
  }

  const htmlTarget = resolve(absOut, 'report.html');
  try {
    await writeFile(htmlTarget, buildHtmlReport(results, options), 'utf8');
    reportHtmlPath = htmlTarget;
  } catch (err) {
    errors.push(`write report.html: ${err instanceof Error ? err.message : String(err)}`);
  }

  return { reportJsonPath, reportHtmlPath, errors };
}
