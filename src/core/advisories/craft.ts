import { compareCanonicalStrings } from '../order.js';
import type { ReportLang } from '../types/base.js';
import type { AdvisoryItemBase, CraftAdvisoryId } from '../types/l3/advisory.js';
import type { StandardsWorkspaceFacts } from './types.js';

export type CraftAdvisoryItem = AdvisoryItemBase &
  Readonly<{ id: CraftAdvisoryId; atomIds: readonly string[] }>;

export interface CraftEvalResult {
  readonly items: readonly CraftAdvisoryItem[];
  readonly skips: readonly Readonly<{ id: CraftAdvisoryId; reason: string }>[];
  readonly evaluatedCount: number;
}

const DESKTOP_PRIMARY_NAV_MIN_WIDTH = 1024;
const KPI_ORPHAN_MIN_COLUMNS = 4;

/**
 * Evaluates the 3 actionable workspace craft advisories (at most 1 item per ID):
 * 1. `peer-filter-label-inconsistency`: >= 4 unlabeled peer filters + exactly 1 bare visible label.
 * 2. `kpi-orphan-last-row`: static uniform >= 4-column KPI grid (e.g. 4+1) leaving 1 orphan card.
 * 3. `desktop-primary-nav-ellipsis`: wide-desktop primary navigation (including docked primary
 *    navigation sidebars) truncating actual text glyph Range with CSS ellipsis.
 *
 * Strictly `autoFix: false, affectsScore: false, affectsGate: false`.
 */
export function evaluateCraftAdvisories(
  workspace: StandardsWorkspaceFacts,
  lang: ReportLang = 'en',
): CraftEvalResult {
  const items: CraftAdvisoryItem[] = [];
  const skips: { id: CraftAdvisoryId; reason: string }[] = [];
  let evaluatedCount = 0;

  // 1. peer-filter-label-inconsistency
  evaluatedCount++;
  const filterHit = workspace.peerFilterGroups.find(
    (g) => g.unlabeledCount >= 4 && g.bareLabelCount >= 1 && g.unlabeledCount >= g.bareLabelCount,
  );
  if (filterHit) {
    const atomIds = [...new Set([...filterHit.bareLabelAtomIds, ...filterHit.atomIds])]
      .sort(compareCanonicalStrings)
      .slice(0, 12);
    const lblCount = filterHit.bareLabelCount;
    items.push({
      id: 'peer-filter-label-inconsistency',
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      level: 'advisory',
      action: 'design-taste-review',
      message:
        lang === 'zh'
          ? `筛选栏（${filterHit.containerId}）中存在 ${filterHit.unlabeledCount} 个无外置标签的同类筛选器，同时混用 ${lblCount} 个带裸露外置标签的筛选器，建议统一筛选控件标签形态。`
          : `Filter bar (${filterHit.containerId}) mixes ${filterHit.unlabeledCount} unlabeled peer filters with ${lblCount} bare visible label${lblCount === 1 ? '' : 's'}; consider making filter labeling consistent.`,
      atomIds,
    });
  }

  // 2. kpi-orphan-last-row (strictly static uniform 4+1 KPI grid per contract §5.1, never 3+1, 5+1, or 4+4+1)
  evaluatedCount++;
  const orphanHit = workspace.kpiGrids.find(
    (grid) =>
      grid.isStaticGrid &&
      grid.uniformWidth &&
      grid.columns === KPI_ORPHAN_MIN_COLUMNS &&
      grid.totalItems === 5 &&
      grid.lastRowItems === 1,
  );
  if (orphanHit) {
    const atomIds = [...new Set(orphanHit.atomIds)].sort(compareCanonicalStrings).slice(0, 12);
    items.push({
      id: 'kpi-orphan-last-row',
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      level: 'advisory',
      action: 'design-taste-review',
      message:
        lang === 'zh'
          ? `静态等宽指标网格（${orphanHit.containerId}）为 ${orphanHit.columns} 列共 ${orphanHit.totalItems} 张卡片，末行仅余 1 张孤儿卡，建议调整列数或信息分组。`
          : `Static uniform KPI grid (${orphanHit.containerId}) has ${orphanHit.totalItems} cards in ${orphanHit.columns} columns leaving 1 orphan card on the last row.`,
      atomIds,
    });
  }

  // 3. desktop-primary-nav-ellipsis (wide desktop primary nav including permanent primary sidebar)
  evaluatedCount++;
  const navHits = workspace.desktopPrimaryNavEllipsis.filter(
    (entry) =>
      entry.viewportWidth >= DESKTOP_PRIMARY_NAV_MIN_WIDTH &&
      entry.scrollWidth > entry.clientWidth + 1 &&
      entry.rangeOverflowPx > 0.5,
  );
  if (navHits.length > 0) {
    const first = navHits[0];
    const atomIds = [...new Set(navHits.map((n) => n.itemAtomId))]
      .sort(compareCanonicalStrings)
      .slice(0, 12);
    const kindZh = first.isDockedPrimarySidebar ? '常驻主导航侧栏' : '一级主导航';
    const kindEn = first.isDockedPrimarySidebar
      ? 'docked primary navigation sidebar'
      : 'primary navigation';
    items.push({
      id: 'desktop-primary-nav-ellipsis',
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      level: 'advisory',
      action: 'design-taste-review',
      message:
        lang === 'zh'
          ? `宽桌面（${first.viewportWidth}px）${kindZh}存在 ${navHits.length} 项文字省略号截断（如“${first.label}”），建议放宽导航宽度或精简文案。`
          : `Wide-desktop (${first.viewportWidth}px) ${kindEn} truncates ${navHits.length} item(s) with ellipsis (e.g. "${first.label}"); consider widening the rail or tightening copy.`,
      atomIds,
    });
  }

  return { items, skips, evaluatedCount };
}
