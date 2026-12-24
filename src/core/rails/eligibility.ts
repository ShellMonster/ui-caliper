import { horizontalRectOverlap, verticalRectOverlap } from '../geometry.js';
import type { VisualAtom } from '../types/atom.js';
import type { PixelRail } from '../types/l0/rail.js';
import { MAX_RAIL_MEMBERS_CHECKED } from './canonical.js';

export function areAncestorRelated(
  a: VisualAtom,
  b: VisualAtom,
  ancestorSets: Map<string, Set<string>>,
): boolean {
  if (a.id === b.id) return true;
  if (ancestorSets.size === 0) return false;
  return (
    (ancestorSets.get(a.id)?.has(b.id) ?? false) ||
    (ancestorSets.get(b.id)?.has(a.id) ?? false)
  );
}

export function isPeerCompatible(
  a: VisualAtom,
  b: VisualAtom,
  requireSameSubKind: boolean,
  isXAxis = false,
): boolean {
  if (a.kind !== b.kind) return false;
  // W4-2: Isolate non-dialog fixed overlay banners / onboarding backdrops from base page rails.
  if ((a.fixedOverlayGroupId ?? '') !== (b.fixedOverlayGroupId ?? '')) return false;
  if (isXAxis) {
    // W3.1: Isolate real table body cells from non-cell toolbar/pagination controls on X-rails
    if (Boolean(a.inTableBodyCell) !== Boolean(b.inTableBodyCell)) return false;
    if (a.kind === 'control') {
      // Never pair borderless horizontal navigation links on vertical X-rails
      if (a.subKind === 'nav-link' || b.subKind === 'nav-link') {
        return false;
      }
      // Never pair variable-width/indented pills (e.g. tags inside multi-select) with fields
      if (
        (a.subKind === 'pill' && b.subKind === 'field') ||
        (a.subKind === 'field' && b.subKind === 'pill')
      ) {
        return false;
      }
      // Never pair square icon buttons with wide text controls
      const widthRatio =
        Math.max(a.rect.width, b.rect.width) /
        Math.max(1, Math.min(a.rect.width, b.rect.width));
      if (
        widthRatio >= 2.2 &&
        (a.controlTag === 'icon-button') !== (b.controlTag === 'icon-button')
      ) {
        return false;
      }
      // Never pair fixed-width left-aligned selector/picker buttons with compact centered action buttons
      const isWidePickerBtn = (x: VisualAtom) =>
        x.subKind === 'button' && x.isLeftAlignedContent === true && x.rect.width >= 120;
      const isCompactActionBtn = (x: VisualAtom) =>
        x.subKind === 'button' && x.isLeftAlignedContent !== true && x.rect.width <= 96;
      if (
        (isWidePickerBtn(a) && isCompactActionBtn(b)) ||
        (isCompactActionBtn(a) && isWidePickerBtn(b))
      ) {
        return false;
      }
    }
  }
  if (requireSameSubKind && a.kind === 'control') {
    return a.subKind === b.subKind;
  }
  return true;
}

export function verticalGap(a: VisualAtom, b: VisualAtom): number {
  if (a.rect.bottom <= b.rect.top) return b.rect.top - a.rect.bottom;
  if (b.rect.bottom <= a.rect.top) return a.rect.top - b.rect.bottom;
  return 0;
}

export function horizontalOverlap(a: VisualAtom, b: VisualAtom): number {
  return horizontalRectOverlap(a.rect, b.rect);
}

export function verticalOverlap(a: VisualAtom, b: VisualAtom): number {
  return verticalRectOverlap(a.rect, b.rect);
}

export interface MemberScanStats {
  examined: number;
  truncatedQueries: number;
}

export function recordFullScan(rail: PixelRail, stats: MemberScanStats): number {
  const limit = Math.min(rail.members.length, MAX_RAIL_MEMBERS_CHECKED);
  stats.examined += limit;
  if (rail.members.length > limit) stats.truncatedQueries++;
  return limit;
}

export function hasAnyCompatiblePeer(
  atom: VisualAtom,
  rail: PixelRail,
  atomById: Map<string, VisualAtom>,
  ancestorSets: Map<string, Set<string>>,
  stats: MemberScanStats,
  requireSameSubKind: boolean,
  isXAxis = false,
  requireRightAlignedPeer = false,
): boolean {
  const limit = Math.min(rail.members.length, MAX_RAIL_MEMBERS_CHECKED);
  for (let i = 0; i < limit; i++) {
    const m = rail.members[i];
    if (m.atomId === atom.id) continue;
    const other = atomById.get(m.atomId);
    if (!other || areAncestorRelated(atom, other, ancestorSets)) continue;
    if (requireRightAlignedPeer && other.isRightAlignedText !== true) continue;
    if (isPeerCompatible(atom, other, requireSameSubKind, isXAxis)) {
      stats.examined += i + 1;
      return true;
    }
  }
  recordFullScan(rail, stats);
  return false;
}

/**
 * Counts how many non-ancestor-related, semantically compatible atoms live on `rail`.
 */
export function countCompatibleMembers(
  atom: VisualAtom,
  rail: PixelRail,
  atomById: Map<string, VisualAtom>,
  ancestorSets: Map<string, Set<string>>,
  stats: MemberScanStats,
  requireSameSubKind: boolean,
  isXAxis = false,
): { count: number; distinctRegions: number } {
  const seenAtoms = new Set<string>();
  const seenRegions = new Set<string>();
  const limit = recordFullScan(rail, stats);
  for (let i = 0; i < limit; i++) {
    const m = rail.members[i];
    if (m.atomId === atom.id || seenAtoms.has(m.atomId)) continue;
    const other = atomById.get(m.atomId);
    if (!other || areAncestorRelated(atom, other, ancestorSets)) continue;
    if (!isPeerCompatible(atom, other, requireSameSubKind, isXAxis)) continue;
    seenAtoms.add(other.id);
    seenRegions.add(other.regionId);
  }
  return { count: seenAtoms.size, distinctRegions: seenRegions.size };
}

export function nearestCardId(
  a: VisualAtom,
  atomById: Map<string, VisualAtom>,
): string | undefined {
  let bestId: string | undefined;
  let bestArea = Number.POSITIVE_INFINITY;
  for (const aid of a.ancestorAtomIds) {
    const anc = atomById.get(aid);
    if (anc && anc.kind === 'card') {
      const area = anc.rect.width * anc.rect.height;
      if (area < bestArea) {
        bestArea = area;
        bestId = aid;
      }
    }
  }
  return bestId;
}

export function isIndependentMultiColumnPair(
  a: VisualAtom,
  b: VisualAtom,
  gapX: number,
  atomById: Map<string, VisualAtom>,
): boolean {
  if (
    a.columnGroupId !== undefined &&
    b.columnGroupId !== undefined &&
    a.columnGroupId !== b.columnGroupId
  ) {
    return true;
  }
  if (a.formId !== undefined && b.formId !== undefined && a.formId !== b.formId && gapX >= 24) {
    return true;
  }
  const cardA = nearestCardId(a, atomById);
  const cardB = nearestCardId(b, atomById);
  if (cardA !== cardB) return true;
  return false;
}

export function isDistinctHeaderNavTier(a: VisualAtom, b: VisualAtom): boolean {
  const bothNavOrHeader =
    (a.subKind === 'nav-link' && b.subKind === 'nav-link') ||
    ((a.inPageHeader === true || a.inNavContainer === true) &&
      (b.inPageHeader === true || b.inNavContainer === true) &&
      a.subKind === b.subKind);
  if (!bothNavOrHeader) return false;
  const diffGroup =
    (a.controlGroupId !== undefined &&
      b.controlGroupId !== undefined &&
      a.controlGroupId !== b.controlGroupId) ||
    (a.navGroupId !== undefined && b.navGroupId !== undefined && a.navGroupId !== b.navGroupId);
  if (!diffGroup) return false;
  if (
    a.fontSizePx !== undefined &&
    b.fontSizePx !== undefined &&
    a.fontSizePx > 0 &&
    b.fontSizePx > 0
  ) {
    const ratio = Math.max(a.fontSizePx, b.fontSizePx) / Math.min(a.fontSizePx, b.fontSizePx);
    if (ratio >= 1.08 || Math.abs(a.fontSizePx - b.fontSizePx) >= 1) {
      return true;
    }
  }
  return false;
}
