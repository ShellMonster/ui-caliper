import {
  isCompactInlineControlCandidate,
  resolveControlHeightMetrics,
} from '../../control-visual-metrics.js';
import { median, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { VisualAtom } from '../../types/atom.js';
import type { ReportLang } from '../../types/base.js';
import type { ProbeVerdict } from '../../types/l0/extensions.js';
import type { LayoutFinding } from '../../types/l0/finding.js';
import type { TypographyUnit } from '../../types/typography.js';
import { formatSigned, MAX_TYPOGRAPHY_PROBE_VERDICTS, TYPOGRAPHY_FLOAT_EPS } from './shared.js';

const COLUMN_ALIGN_TOLERANCE = 8;
const MIN_HEIGHT_DRIFT = 4;
const ERROR_HEIGHT_DRIFT = 6;
const MIN_HEIGHT_RATIO = 1.12;
const MAX_WIDTH_RATIO = 3.0;
const MAX_VERTICAL_GAP = 160;
const SUBPIXEL_HEIGHT_EPS = 0.5;

function controlRoleBucket(atom: VisualAtom): string | null {
  if (atom.role === 'combobox' || atom.controlTag === 'select') return 'select';
  if (atom.subKind === 'field') return 'field';
  if (atom.subKind === 'segmented') return 'segmented';
  if (atom.subKind === 'pill') return 'pill';
  if (atom.subKind === 'button') return 'button';
  return null;
}

function pushAtomVerdict(
  out: ProbeVerdict[] | undefined,
  atom: VisualAtom,
  scopeId: string,
  state: ProbeVerdict['state'],
  reason?: string,
): void {
  if (!out) return;
  const entry: ProbeVerdict = {
    subject: {
      id: atom.id,
      scope: scopeId,
      container: `${atom.regionId ?? 'main'}|${atom.fixedOverlayGroupId ?? ''}|${atom.formId ?? atom.directParentId ?? ''}`,
      selector: atom.selector,
      rect: atom.rect,
      atomId: atom.id,
      label: atom.label.slice(0, 128),
    },
    rule: 'column-control-height-inconsistent',
    state,
    ...(reason ? { reason } : {}),
  };
  if (out.length < MAX_TYPOGRAPHY_PROBE_VERDICTS) {
    out.push(entry);
    return;
  }
  if (state === 'failed' || state === 'unverified') {
    for (let i = out.length - 1; i >= 0; i--) {
      if (out[i].state === 'passed') {
        out[i] = entry;
        return;
      }
    }
  }
}

/**
 * Evaluates L0 `column-control-height-inconsistent` (`axis: 'size'`):
 * Within the same container/form/overlay, detects vertically stacked single-line controls
 * of the same role aligned along the same vertical track (left or right edge <= 8u) whose
 * visual heights drift significantly from strong consensus (N === 3 & C === 2, or N >= 4 & C/N >= 0.75).
 */
export function evaluateColumnControlHeightInconsistent(params: {
  readonly retainedAtoms: readonly VisualAtom[];
  readonly containerWidth: number;
  readonly unit: TypographyUnit;
  readonly lang: ReportLang;
  readonly scopeId: string;
  readonly probeVerdictsOut?: ProbeVerdict[];
}): LayoutFinding[] {
  const { retainedAtoms, containerWidth, unit, lang, scopeId, probeVerdictsOut } = params;
  const findings: LayoutFinding[] = [];
  const buckets = new Map<string, Array<{ atom: VisualAtom; visualHeight: number; visualRect: VisualAtom['rect'] }>>();

  for (const atom of retainedAtoms) {
    if (!isCompactInlineControlCandidate(atom, containerWidth)) continue;
    const role = controlRoleBucket(atom);
    if (!role) continue;
    const groupKey = atom.formId ?? atom.controlGroupId ?? atom.siblingContainerId ?? atom.directParentId ?? '';
    if (!groupKey && !atom.regionId) continue;
    const m = resolveControlHeightMetrics(atom, containerWidth);
    const key = `${atom.regionId ?? 'main'}|${atom.fixedOverlayGroupId ?? ''}|${groupKey}|${role}`;
    const entry = { atom, visualHeight: m.visualHeight, visualRect: m.visualRect };
    const list = buckets.get(key);
    if (list) list.push(entry);
    else buckets.set(key, [entry]);
  }

  let seq = 0;
  const processedIds = new Set<string>();

  for (const key of [...buckets.keys()].sort()) {
    const members = buckets
      .get(key)!
      .sort((a, b) => a.visualRect.top - b.visualRect.top || a.visualRect.left - b.visualRect.left);
    if (members.length < 3) continue;

    // Partition into vertically stacked track-aligned clusters (left edge <= 8u OR right edge <= 8u).
    const visited = new Array<boolean>(members.length).fill(false);
    for (let i = 0; i < members.length; i++) {
      if (visited[i]) continue;
      const cluster = [members[i]];
      visited[i] = true;
      for (let j = i + 1; j < members.length; j++) {
        if (visited[j]) continue;
        const prev = cluster[cluster.length - 1];
        const cur = members[j];
        const vGap = cur.visualRect.top - prev.visualRect.bottom;
        if (vGap < -2) continue;
        if (vGap > MAX_VERTICAL_GAP) break;
        const leftAligned = Math.abs(cur.visualRect.left - prev.visualRect.left) <= COLUMN_ALIGN_TOLERANCE;
        const rightAligned = Math.abs(cur.visualRect.right - prev.visualRect.right) <= COLUMN_ALIGN_TOLERANCE;
        if (!leftAligned && !rightAligned) continue;
        const minW = Math.min(prev.visualRect.width, cur.visualRect.width);
        const maxW = Math.max(prev.visualRect.width, cur.visualRect.width);
        if (minW <= 0 || maxW / minW > MAX_WIDTH_RATIO) continue;
        visited[j] = true;
        cluster.push(cur);
      }

      const n = cluster.length;
      if (n < 3) continue;

      const medH = round2(median(cluster.map((c) => c.visualHeight)));
      if (medH <= 0) continue;
      const consensus = cluster.filter((c) => Math.abs(c.visualHeight - medH) <= SUBPIXEL_HEIGHT_EPS);
      const c = consensus.length;
      const outlierCount = n - c;
      const maxOutliers = Math.max(1, Math.floor(0.2 * n));
      const consensusOk = n === 3 ? c >= 2 : c / n >= 0.75 - TYPOGRAPHY_FLOAT_EPS;
      if (!consensusOk || outlierCount > maxOutliers) continue;

      if (outlierCount === 0) {
        for (const item of cluster) {
          if (!processedIds.has(item.atom.id)) {
            processedIds.add(item.atom.id);
            pushAtomVerdict(probeVerdictsOut, item.atom, scopeId, 'passed', 'column-height-consensus');
          }
        }
        continue;
      }

      const anchor = consensus[0];
      for (const item of cluster) {
        const delta = round2(item.visualHeight - medH);
        const absDelta = Math.abs(delta);
        if (absDelta <= SUBPIXEL_HEIGHT_EPS) {
          if (!processedIds.has(item.atom.id)) {
            processedIds.add(item.atom.id);
            pushAtomVerdict(probeVerdictsOut, item.atom, scopeId, 'passed', 'column-height-consensus');
          }
          continue;
        }
        const ratio = Math.max(item.visualHeight, medH) / Math.min(item.visualHeight, medH);
        if (
          absDelta < MIN_HEIGHT_DRIFT - TYPOGRAPHY_FLOAT_EPS ||
          ratio < MIN_HEIGHT_RATIO - TYPOGRAPHY_FLOAT_EPS
        ) {
          if (!processedIds.has(item.atom.id)) {
            processedIds.add(item.atom.id);
            pushAtomVerdict(probeVerdictsOut, item.atom, scopeId, 'passed', 'column-height-within-tolerance');
          }
          continue;
        }

        seq++;
        findings.push({
          id: `CH-${seq}`,
          rule: 'column-control-height-inconsistent',
          axis: 'size',
          severity: absDelta >= ERROR_HEIGHT_DRIFT - TYPOGRAPHY_FLOAT_EPS ? 'error' : 'warn',
          subject: item.atom,
          anchor: anchor.atom,
          deltaPx: delta,
          crossRegion: false,
          witnessId: item.atom.id,
          message: pickLang(
            lang,
            `同列同类控件视觉高度不一致（${c}/${n} 项为 ${medH}${unit}）：${item.atom.label} 实测 ${item.visualHeight}${unit}（${formatSigned(delta)}${unit}）`,
            `Inconsistent column control visual height (${c}/${n} peers at ${medH}${unit}): "${item.atom.label}" is ${item.visualHeight}${unit} (${formatSigned(delta)}${unit})`,
          ),
          evidence: { measurement: 'geometry', limitations: [] },
        });
        processedIds.add(item.atom.id);
        pushAtomVerdict(probeVerdictsOut, item.atom, scopeId, 'failed', 'column-height-drift');
      }
    }
  }

  return findings;
}
