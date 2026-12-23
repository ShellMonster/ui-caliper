import { normalizeReportLang } from '../core/i18n.js';
import type { ReportLang } from '../core/types/base.js';
import type { ExtendedScanView, ScanView } from '../core/types/scan.js';
import { summarizeReportCoverage } from './coverage/report.js';
import { summarizeViewCoverage } from './coverage/view.js';
import { escapeHtml } from './html/escape.js';
import { HTML_REPORT_STYLES, HTML_REPORT_ZOOM_SCRIPT } from './html/style.js';
import { renderViewSection } from './html/view.js';

export interface HtmlReportOptions {
  readonly lang?: ReportLang;
}

export function buildHtmlReport(
  results: readonly (ScanView | ExtendedScanView)[],
  options: HtmlReportOptions = {},
): string {
  const lang: ReportLang = normalizeReportLang(options.lang);
  const en = lang === 'en';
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
    .map((res, idx) => renderViewSection(res, idx, viewCoverages[idx], lang))
    .join('\n');

  return `<!doctype html>
<html lang="${en ? 'en' : 'zh-CN'}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${en ? 'UI Caliper · Cross-Platform Pixel-Rail &amp; Optical Layout Report' : 'UI Caliper · 跨端几何导轨与像素光学测量报告'}</title>
  <style>
${HTML_REPORT_STYLES}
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
${HTML_REPORT_ZOOM_SCRIPT}
  </script>
</body>
</html>`;
}
