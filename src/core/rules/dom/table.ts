import { round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { CoordUnit, ReportLang } from '../../types/base.js';
import type { PageDomMeta } from '../../types/signals.js';
import { makeSyntheticAtom, type DomCandidate } from './page.js';

export function collectTableColumnDrifts(
  pageMeta: PageDomMeta | undefined,
  unit: CoordUnit,
  lang: ReportLang,
  push: (finding: DomCandidate) => void,
): void {
  if (!pageMeta?.tableColumnDrifts || pageMeta.tableColumnDrifts.length === 0) return;
  for (const drift of pageMeta.tableColumnDrifts) {
    const absL = Math.abs(drift.leftDeltaPx);
    const absR = Math.abs(drift.rightDeltaPx);
    const maxDelta = Math.max(absL, absR);
    if (!Number.isFinite(maxDelta) || maxDelta < 2) continue;

    const signed = absL >= absR ? round2(drift.leftDeltaPx) : round2(drift.rightDeltaPx);
    const edgeName = absL >= absR ? 'left' : 'right';
    const headerAtom = makeSyntheticAtom(
      `tbl-th-${drift.columnIndex}`,
      'th',
      `th "${drift.headerLabel}"`,
      `${drift.tableSelector} th:nth-child(${drift.columnIndex + 1})`,
      drift.headerRect,
    );
    const cellAtom = makeSyntheticAtom(
      `tbl-td-${drift.columnIndex}`,
      'td',
      `td col#${drift.columnIndex + 1}`,
      `${drift.tableSelector} td:nth-child(${drift.columnIndex + 1})`,
      drift.cellRect,
    );
    push({
      rule: 'table-header-cell-misalign',
      details: [drift.tableLabel, drift.leftDeltaPx, drift.rightDeltaPx],
      axis: 'x',
      severity: maxDelta >= 4 ? 'error' : 'warn',
      subject: cellAtom,
      anchor: headerAtom,
      deltaPx: signed,
      crossRegion: false,
      message: pickLang(
        lang,
        `表格列头与数据格错位：${drift.tableLabel} 第 ${drift.columnIndex + 1} 列 ("${drift.headerLabel}") ${edgeName === 'left' ? '左' : '右'}边缘偏差 ${signed > 0 ? `+${signed}` : signed}${unit}`,
        `Table header/cell misalignment: ${drift.tableLabel} col #${drift.columnIndex + 1} ("${drift.headerLabel}") ${edgeName} edge drifts ${signed > 0 ? `+${signed}` : signed}${unit}`,
      ),
      spacingMetrics: {
        kind: 'gap',
        direction: 'horizontal',
        measuredPx: round2(maxDelta),
        expectedPx: 0,
        highlightRect: drift.cellRect,
        secondaryRect: drift.headerRect,
        unit,
      },
    });
  }
}
