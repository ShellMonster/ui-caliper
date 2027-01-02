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
const MAX_ACTIVE_TRACKS = 32;

const GENERIC_NON_CONTROL_HTML_TAGS = new Set([
  'div',
  'span',
  'li',
  'article',
  'section',
  'p',
  'td',
  'dd',
  'dt',
  'figure',
  'header',
  'footer',
  'aside',
]);

const STRUCTURED_CONTROL_ARIA_ROLES = new Set([
  'button',
  'combobox',
  'listbox',
  'textbox',
  'searchbox',
  'spinbutton',
  'tab',
]);

function controlRoleBucket(atom: VisualAtom): string | null {
  if (atom.isBrandLogo === true) return null;
  const tag = atom.tag.toLowerCase();
  const ariaRole = (atom.role ?? '').toLowerCase();
  const ctrlTag = (atom.controlTag ?? '').toLowerCase();

  // Exclude plain/logo anchor links (`<a>`) that lack an explicit interactive control ARIA role.
  if (tag === 'a') {
    if (!STRUCTURED_CONTROL_ARIA_ROLES.has(ariaRole)) return null;
    if (ariaRole !== 'button' && (atom.text ?? '').trim().length === 0) return null;
  }

  // Exclude generic non-semantic HTML containers (e.g. calendar event `div` blocks) unless they
  // carry explicit button/form/select/tab/segmented control semantics.
  if (GENERIC_NON_CONTROL_HTML_TAGS.has(tag)) {
    const hasExplicitControlSemantics =
      STRUCTURED_CONTROL_ARIA_ROLES.has(ariaRole) ||
      atom.subKind === 'button' ||
      atom.subKind === 'field' ||
      atom.subKind === 'segmented' ||
      ctrlTag === 'button' ||
      ctrlTag === 'select' ||
      ctrlTag === 'combobox' ||
      ctrlTag === 'input' ||
      ctrlTag === 'field';
    if (!hasExplicitControlSemantics) return null;
  }

  if (ariaRole === 'combobox' || ctrlTag === 'select' || ctrlTag === 'combobox') return 'select';
  if (atom.subKind === 'field') return 'field';
  if (atom.subKind === 'segmented' || ariaRole === 'tab') return 'segmented';
  if (atom.subKind === 'button') {
    if (ctrlTag === 'link' || ctrlTag === 'nav-link') return null;
    return 'button';
  }
  return null;
}

function resolveExplicitGroupKey(atom: VisualAtom): string {
  return atom.formId ?? atom.controlGroupId ?? atom.siblingContainerId ?? atom.directParentId ?? '';
}

function pushAtomVerdict(
  out: ProbeVerdict[] | undefined,
  atom: VisualAtom,
  containerKey: string,
  scopeId: string,
  state: ProbeVerdict['state'],
  reason?: string,
): void {
  if (!out) return;
  const entry: ProbeVerdict = {
    subject: {
      id: atom.id,
      scope: scopeId,
      container: containerKey,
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

interface ColumnCandidate {
  readonly atom: VisualAtom;
  readonly visualHeight: number;
  readonly visualRect: VisualAtom['rect'];
}

function isNativeAxEdgeClippedShorter(
  atom: VisualAtom,
  itemIndex: number,
  clusterLength: number,
  viewportHeight: number,
  atomById: ReadonlyMap<string, VisualAtom>,
): boolean {
  if (atom.boundsEvidence?.layout !== 'accessibility-tree' || atom.visualRect !== undefined) {
    return false;
  }
  const r = atom.rect;
  if (r.top <= 1 || (viewportHeight > 0 && r.bottom >= viewportHeight - 1)) {
    return true;
  }
  const checkContainerEdge = (container: VisualAtom | undefined): boolean => {
    if (!container || container.id === atom.id) return false;
    if (container.rect.height <= r.height + 1) return false;
    return r.top <= container.rect.top + 1 || r.bottom >= container.rect.bottom - 1;
  };
  if (atom.directParentId && checkContainerEdge(atomById.get(atom.directParentId))) {
    return true;
  }
  for (let i = atom.ancestorAtomIds.length - 1; i >= 0; i--) {
    if (checkContainerEdge(atomById.get(atom.ancestorAtomIds[i]))) {
      return true;
    }
  }
  if (atom.visibleRect !== undefined && atom.boundsEvidence?.visible === 'accessibility-tree') {
    const vr = atom.visibleRect;
    if (vr.top <= 1 || (viewportHeight > 0 && vr.bottom >= viewportHeight - 1)) {
      return true;
    }
    if (itemIndex === 0 || itemIndex === clusterLength - 1) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates L0 `column-control-height-inconsistent` (`axis: 'size'`):
 * Strictly requires explicit container/form ownership (never falls back to `regionId` across
 * separate layouts) and uses O(N log N) X-track clustering instead of O(N^2) scanning.
 */
export function evaluateColumnControlHeightInconsistent(params: {
  readonly retainedAtoms: readonly VisualAtom[];
  readonly containerWidth: number;
  readonly viewportHeight?: number;
  readonly unit: TypographyUnit;
  readonly lang: ReportLang;
  readonly scopeId: string;
  readonly probeVerdictsOut?: ProbeVerdict[];
}): LayoutFinding[] {
  const {
    retainedAtoms,
    containerWidth,
    viewportHeight = 0,
    unit,
    lang,
    scopeId,
    probeVerdictsOut,
  } = params;
  const findings: LayoutFinding[] = [];
  const atomById = new Map<string, VisualAtom>();
  for (const atom of retainedAtoms) atomById.set(atom.id, atom);
  const buckets = new Map<string, { containerKey: string; members: ColumnCandidate[] }>();

  for (const atom of retainedAtoms) {
    if (!isCompactInlineControlCandidate(atom, containerWidth)) continue;
    const role = controlRoleBucket(atom);
    if (!role) continue;
    const groupKey = resolveExplicitGroupKey(atom);
    // Strict container/form isolation: never fall back to regionId when parent/form is missing.
    if (!groupKey) continue;
    const m = resolveControlHeightMetrics(atom, containerWidth);
    const containerKey = `${atom.regionId ?? 'main'}|${atom.fixedOverlayGroupId ?? ''}|${groupKey}`;
    const key = `${containerKey}|${role}`;
    const entry: ColumnCandidate = { atom, visualHeight: m.visualHeight, visualRect: m.visualRect };
    const existing = buckets.get(key);
    if (existing) existing.members.push(entry);
    else buckets.set(key, { containerKey, members: [entry] });
  }

  let seq = 0;
  const processedIds = new Set<string>();

  for (const key of [...buckets.keys()].sort()) {
    const { containerKey, members } = buckets.get(key)!;
    if (members.length < 3) continue;
    members.sort((a, b) => a.visualRect.top - b.visualRect.top || a.visualRect.left - b.visualRect.left);

    // O(N log N) single-pass active X-track clustering: each item checks at most active tracks' tails.
    const clusters: ColumnCandidate[][] = [];
    const activeTrackIndices: number[] = [];

    for (let i = 0; i < members.length; i++) {
      const cur = members[i];
      let matchedClusterIdx = -1;
      for (let ai = activeTrackIndices.length - 1; ai >= 0; ai--) {
        const ci = activeTrackIndices[ai];
        const prev = clusters[ci][clusters[ci].length - 1];
        const vGap = cur.visualRect.top - prev.visualRect.bottom;
        if (vGap > MAX_VERTICAL_GAP) {
          activeTrackIndices.splice(ai, 1);
          continue;
        }
        if (vGap < -2) continue;
        const leftAligned =
          Math.abs(cur.visualRect.left - prev.visualRect.left) <= COLUMN_ALIGN_TOLERANCE;
        const rightAligned =
          Math.abs(cur.visualRect.right - prev.visualRect.right) <= COLUMN_ALIGN_TOLERANCE;
        if (!leftAligned && !rightAligned) continue;
        const minW = Math.min(prev.visualRect.width, cur.visualRect.width);
        const maxW = Math.max(prev.visualRect.width, cur.visualRect.width);
        if (minW <= 0 || maxW / minW > MAX_WIDTH_RATIO) continue;
        matchedClusterIdx = ci;
        break;
      }
      if (matchedClusterIdx >= 0) {
        clusters[matchedClusterIdx].push(cur);
      } else {
        const newIdx = clusters.length;
        clusters.push([cur]);
        activeTrackIndices.push(newIdx);
        if (activeTrackIndices.length > MAX_ACTIVE_TRACKS) {
          activeTrackIndices.shift();
        }
      }
    }

    for (const cluster of clusters) {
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
            pushAtomVerdict(probeVerdictsOut, item.atom, containerKey, scopeId, 'passed', 'column-height-consensus');
          }
        }
        continue;
      }

      const anchor = consensus[0];
      for (let ci = 0; ci < cluster.length; ci++) {
        const item = cluster[ci];
        const delta = round2(item.visualHeight - medH);
        const absDelta = Math.abs(delta);
        if (absDelta <= SUBPIXEL_HEIGHT_EPS) {
          if (!processedIds.has(item.atom.id)) {
            processedIds.add(item.atom.id);
            pushAtomVerdict(probeVerdictsOut, item.atom, containerKey, scopeId, 'passed', 'column-height-consensus');
          }
          continue;
        }
        if (
          delta < -SUBPIXEL_HEIGHT_EPS &&
          isNativeAxEdgeClippedShorter(item.atom, ci, cluster.length, viewportHeight, atomById)
        ) {
          if (!processedIds.has(item.atom.id)) {
            processedIds.add(item.atom.id);
            pushAtomVerdict(probeVerdictsOut, item.atom, containerKey, scopeId, 'unverified', 'edge-clipped');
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
            pushAtomVerdict(probeVerdictsOut, item.atom, containerKey, scopeId, 'passed', 'column-height-within-tolerance');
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
        pushAtomVerdict(probeVerdictsOut, item.atom, containerKey, scopeId, 'failed', 'column-height-drift');
      }
    }
  }

  return findings;
}
