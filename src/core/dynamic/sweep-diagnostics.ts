import { median, round2 } from '../geometry.js';
import { compareCanonicalStrings } from '../order.js';
import type { ReportLang } from '../types/base.js';
import type { BoxRect } from '../types/bounds.js';
import type { TypographySemanticRole } from '../types/typography.js';

export const MAX_SWEEP_ATOM_SUMMARIES = 128;
export const MAX_SWEEP_COLLISION_PAIRS = 64;

export interface SweepAtomSummary {
  readonly identity: string;
  readonly selector: string;
  readonly kind: string;
  readonly rect: BoxRect;
  readonly fontSizePx?: number;
  readonly role?: TypographySemanticRole;
  readonly isEllipsisTruncated?: boolean;
  readonly ellipsisOverflowPx?: number;
  readonly rightClipOverflowPx?: number;
  readonly wrappedLines?: number;
  readonly isHeroLike?: boolean;
  readonly isRtl?: boolean;
  readonly hasHorizontalScrollAncestor?: boolean;
}

export interface SweepScalarMetrics {
  readonly width: number;
  readonly height: number;
  readonly plannedWidth?: number;
  readonly actualLayoutWidth?: number;
  readonly truncated?: boolean;
  readonly findingCount: number;
  readonly overflowFindingCount: number;
  readonly collisionFindingCount: number;
  readonly horizontalOverflowPx: number;
  readonly gridScore: number;
}

export interface SweepWidthSummary extends SweepScalarMetrics {
  readonly atoms: readonly SweepAtomSummary[];
  readonly ambiguousIds?: readonly string[];
  readonly collisionPairs?: readonly SweepCollisionPair[];
}

const MIN_RIGHT_CLIP_OVERFLOW_PX = 2.5;
const MIN_ELLIPSIS_OVERFLOW_PX = 0.5;
const MIN_DOWNSCALE_DELTA = 0.75;
const MIN_FROZEN_FONT_SIZE = 13;
const TABLET_OVERSCALE_RATIO = 1.18;

/**
 * Only key interactive and heading roles participate in `breakpoint-new-truncation`
 * (excludes `body-prose`, `caption-meta`, and table summary columns).
 */
export const SWEEP_TRUNCATION_ROLES: ReadonlySet<TypographySemanticRole> = new Set([
  'page-title',
  'dialog-title',
  'section-heading',
  'nav-item',
  'segmented-tab',
  'button-solid',
  'button-ghost',
  'form-label',
]);

export interface SweepCollisionPair {
  readonly idA: string;
  readonly idB: string;
  readonly selectorA: string;
  readonly selectorB: string;
}

export type SweepNarrowDegradation =
  | {
      readonly kind: 'breakpoint-new-truncation';
      readonly affectsScore: false;
      readonly affectsGate: false;
      readonly widerWidth: number;
      readonly narrowerWidth: number;
      readonly identity: string;
      readonly selector: string;
      readonly role?: TypographySemanticRole;
      readonly ellipsisOverflowPx: number;
      readonly message: string;
    }
  | {
      readonly kind: 'breakpoint-right-edge-clip';
      readonly affectsScore: false;
      readonly affectsGate: false;
      readonly widerWidth: number;
      readonly narrowerWidth: number;
      readonly identity: string;
      readonly selector: string;
      readonly role?: TypographySemanticRole;
      readonly edge: 'right' | 'left';
      readonly overflowPx: number;
      readonly message: string;
    }
  | {
      readonly kind: 'breakpoint-inline-collision';
      readonly affectsScore: false;
      readonly affectsGate: false;
      readonly widerWidth: number;
      readonly narrowerWidth: number;
      readonly idA: string;
      readonly idB: string;
      readonly selectorA: string;
      readonly selectorB: string;
      readonly message: string;
    };

export interface CrossBreakpointTypographyFinding {
  readonly kind: 'cross-breakpoint-typography-scaling';
  readonly reason: 'missed-downscale' | 'tablet-overscale';
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly identity?: string;
  readonly selector?: string;
  readonly role: TypographySemanticRole;
  readonly widerWidth?: number;
  readonly narrowerWidth?: number;
  readonly phoneWidth?: number;
  readonly tabletWidth?: number;
  readonly desktopWidth?: number;
  readonly widerFontSize?: number;
  readonly narrowerFontSize?: number;
  readonly phoneFontSize?: number;
  readonly tabletFontSize?: number;
  readonly desktopFontSize?: number;
  readonly message: string;
}

export function buildUniqueSweepAtomIndex(summary: SweepWidthSummary): {
  readonly unique: Map<string, SweepAtomSummary>;
  readonly ambiguous: Set<string>;
} {
  const unique = new Map<string, SweepAtomSummary>();
  const ambiguous = new Set<string>(summary.ambiguousIds ?? []);
  for (const a of summary.atoms) {
    if (ambiguous.has(a.identity)) continue;
    if (unique.has(a.identity)) {
      unique.delete(a.identity);
      ambiguous.add(a.identity);
    } else {
      unique.set(a.identity, a);
    }
  }
  return { unique, ambiguous };
}

function pairKey(idA: string, idB: string): string {
  return compareCanonicalStrings(idA, idB) <= 0 ? `${idA}\0${idB}` : `${idB}\0${idA}`;
}

function rectsCollideInSweep(a: BoxRect, b: BoxRect): boolean {
  const ovW = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const ovH = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return ovW > 1 && ovH > 1;
}

/**
 * Pure object-identity-based degradation comparator for an adjacent `(wider, narrower)` pair.
 * Covers the narrowest breakpoint (e.g. `320px`) without subtracting page-wide counts.
 */
export function detectSweepNarrowDegradations(
  wider: SweepWidthSummary,
  narrower: SweepWidthSummary,
  seenKeys: Set<string>,
  lang: ReportLang = 'zh',
): readonly SweepNarrowDegradation[] {
  const [wSum, nSum] = wider.width >= narrower.width ? [wider, narrower] : [narrower, wider];
  if (!(wSum.width > nSum.width)) return [];

  const out: SweepNarrowDegradation[] = [];
  const wIdx = buildUniqueSweepAtomIndex(wSum);
  const nIdx = buildUniqueSweepAtomIndex(nSum);

  // 1. Per-object new ellipsis truncation & hard right/left-edge clip
  for (const nAtom of nIdx.unique.values()) {
    if (wIdx.ambiguous.has(nAtom.identity) || nIdx.ambiguous.has(nAtom.identity)) continue;
    const wAtom = wIdx.unique.get(nAtom.identity);
    if (!wAtom) continue;

    // New real ellipsis truncation (Range glyph overflow confirmed)
    const roleAllowed = nAtom.role === undefined ? true : SWEEP_TRUNCATION_ROLES.has(nAtom.role);
    const nEllipsisOverflow = nAtom.ellipsisOverflowPx ?? 0;
    if (
      roleAllowed &&
      nAtom.isEllipsisTruncated === true &&
      nEllipsisOverflow > MIN_ELLIPSIS_OVERFLOW_PX &&
      wAtom.isEllipsisTruncated !== true
    ) {
      const key = `trunc:${nAtom.identity}@${nSum.width}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        out.push({
          kind: 'breakpoint-new-truncation',
          affectsScore: false,
          affectsGate: false,
          widerWidth: wSum.width,
          narrowerWidth: nSum.width,
          identity: nAtom.identity,
          selector: nAtom.selector,
          ...(nAtom.role ? { role: nAtom.role } : {}),
          ellipsisOverflowPx: round2(nEllipsisOverflow),
          message:
            lang === 'zh'
              ? `窄屏新增省略截断：${nAtom.selector} 在 ${wSum.width}px 未截断，在 ${nSum.width}px 实测省略溢出 ${round2(nEllipsisOverflow)}px`
              : `New truncation at narrow breakpoint: ${nAtom.selector} was untruncated at ${wSum.width}px and overflows with ellipsis by ${round2(nEllipsisOverflow)}px at ${nSum.width}px`,
        });
      }
    }

    // New hard right-edge (or left-edge for RTL) clip (skipping horizontal scroll & ellipsis)
    const nClip = nAtom.rightClipOverflowPx ?? 0;
    const wClip = wAtom.rightClipOverflowPx ?? 0;
    if (
      nClip > MIN_RIGHT_CLIP_OVERFLOW_PX &&
      wClip <= MIN_RIGHT_CLIP_OVERFLOW_PX &&
      nAtom.hasHorizontalScrollAncestor !== true &&
      nAtom.isEllipsisTruncated !== true
    ) {
      const edge: 'right' | 'left' = nAtom.isRtl ? 'left' : 'right';
      const key = `clip:${nAtom.identity}@${nSum.width}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        out.push({
          kind: 'breakpoint-right-edge-clip',
          affectsScore: false,
          affectsGate: false,
          widerWidth: wSum.width,
          narrowerWidth: nSum.width,
          identity: nAtom.identity,
          selector: nAtom.selector,
          ...(nAtom.role ? { role: nAtom.role } : {}),
          edge,
          overflowPx: round2(nClip),
          message:
            lang === 'zh'
              ? `窄屏新增${edge === 'left' ? '左' : '右'}缘硬裁切：${nAtom.selector} 在 ${wSum.width}px 未裁切，在 ${nSum.width}px 硬越界 ${round2(nClip)}px`
              : `New hard ${edge}-edge clip at narrow breakpoint: ${nAtom.selector} was unclipped at ${wSum.width}px and clips by ${round2(nClip)}px at ${nSum.width}px`,
        });
      }
    }
  }

  // 2. Per-pair set difference for inline collisions (directly verifies wide-frame rect disjointness so
  //    a truncated 64-pair wide-frame list can NEVER misclassify a pre-existing collision as new!)
  const widerPairSet = new Set<string>();
  for (const p of wSum.collisionPairs ?? []) {
    widerPairSet.add(pairKey(p.idA, p.idB));
  }
  for (const p of nSum.collisionPairs ?? []) {
    if (
      wIdx.ambiguous.has(p.idA) ||
      wIdx.ambiguous.has(p.idB) ||
      nIdx.ambiguous.has(p.idA) ||
      nIdx.ambiguous.has(p.idB)
    ) {
      continue;
    }
    const wAtomA = wIdx.unique.get(p.idA);
    const wAtomB = wIdx.unique.get(p.idB);
    if (!wAtomA || !wAtomB) continue;
    if (rectsCollideInSweep(wAtomA.rect, wAtomB.rect)) continue;
    const pk = pairKey(p.idA, p.idB);
    if (widerPairSet.has(pk)) continue;
    const seenKey = `coll:${pk}@${nSum.width}`;
    if (seenKeys.has(seenKey)) continue;
    seenKeys.add(seenKey);
    const [idA, idB, selA, selB] =
      compareCanonicalStrings(p.idA, p.idB) <= 0
        ? [p.idA, p.idB, p.selectorA, p.selectorB]
        : [p.idB, p.idA, p.selectorB, p.selectorA];
    out.push({
      kind: 'breakpoint-inline-collision',
      affectsScore: false,
      affectsGate: false,
      widerWidth: wSum.width,
      narrowerWidth: nSum.width,
      idA,
      idB,
      selectorA: selA,
      selectorB: selB,
      message:
        lang === 'zh'
          ? `窄屏新增元素碰撞：${selA} 与 ${selB} 在 ${wSum.width}px 无重叠，在 ${nSum.width}px 发生相交碰撞`
          : `New element collision at narrow breakpoint: ${selA} and ${selB} were disjoint at ${wSum.width}px and collide at ${nSum.width}px`,
    });
  }

  return out;
}

export interface SweepTypographyTrackAtom {
  readonly identity: string;
  readonly selector: string;
  readonly role?: TypographySemanticRole;
  readonly fontSizePx?: number;
  readonly isHeroLike?: boolean;
}

export interface SweepTypographyTrackWidth {
  readonly width: number;
  readonly ambiguousIds?: readonly string[];
  readonly atoms: readonly SweepTypographyTrackAtom[];
}

function collectRoleMedians(widthSnap: SweepTypographyTrackWidth): Map<TypographySemanticRole, number> {
  const byRole = new Map<TypographySemanticRole, number[]>();
  const ambig = new Set<string>(widthSnap.ambiguousIds ?? []);
  const seenIds = new Set<string>();
  const dupIds = new Set<string>();
  for (const a of widthSnap.atoms) {
    if (seenIds.has(a.identity)) dupIds.add(a.identity);
    else seenIds.add(a.identity);
  }
  for (const a of widthSnap.atoms) {
    if (ambig.has(a.identity) || dupIds.has(a.identity)) continue;
    if (!a.role || a.role === 'excluded-decorative') continue;
    if (typeof a.fontSizePx !== 'number' || !Number.isFinite(a.fontSizePx) || a.fontSizePx <= 0) continue;
    const list = byRole.get(a.role);
    if (list) list.push(a.fontSizePx);
    else byRole.set(a.role, [a.fontSizePx]);
  }
  const out = new Map<TypographySemanticRole, number>();
  for (const [role, sizes] of byRole) {
    out.set(role, round2(median(sizes)));
  }
  return out;
}

function buildUniqueTrackAtoms(widthSnap: SweepTypographyTrackWidth): {
  readonly unique: Map<string, SweepTypographyTrackAtom>;
  readonly ambiguous: Set<string>;
} {
  const unique = new Map<string, SweepTypographyTrackAtom>();
  const ambiguous = new Set<string>(widthSnap.ambiguousIds ?? []);
  for (const a of widthSnap.atoms) {
    if (ambiguous.has(a.identity)) continue;
    if (unique.has(a.identity)) {
      unique.delete(a.identity);
      ambiguous.add(a.identity);
    } else {
      unique.set(a.identity, a);
    }
  }
  return { unique, ambiguous };
}

/**
 * Pure cross-breakpoint typography trajectory detector shared by Web sweep and offline native snapshots:
 * 1. `missed-downscale`: adjacent `wider -> narrower` step where `>= 2` other roles shrink by `>= 0.75`,
 *    while a control/heading freezes (`|Δ| < 0.25`) above the expected peer-scaled size by `>= 0.75`.
 * 2. `tablet-overscale`: mid/tablet width (`768..1024`) enlarges a non-Hero element by `>= 1.18x` vs
 *    phone (`<= 480`) AND strictly above desktop baseline (`>= 1280`).
 */
export function detectSweepTypographyScaling(
  tracks: readonly SweepTypographyTrackWidth[],
  lang: ReportLang = 'zh',
): readonly CrossBreakpointTypographyFinding[] {
  const ordered = [...tracks].sort((a, b) => b.width - a.width);
  if (ordered.length < 2) return [];

  const findings: CrossBreakpointTypographyFinding[] = [];
  const seen = new Set<string>();

  // 1. Adjacent missed downscale (e.g. 393 -> 320)
  for (let i = 0; i < ordered.length - 1; i++) {
    const wider = ordered[i];
    const narrower = ordered[i + 1];
    if (!(wider.width > narrower.width)) continue;

    const wRoleMed = collectRoleMedians(wider);
    const nRoleMed = collectRoleMedians(narrower);
    const shrinkingRoles: { role: TypographySemanticRole; ratio: number }[] = [];
    for (const [role, wMed] of wRoleMed) {
      const nMed = nRoleMed.get(role);
      if (nMed !== undefined && wMed - nMed >= MIN_DOWNSCALE_DELTA - 1e-6) {
        shrinkingRoles.push({ role, ratio: nMed / wMed });
      }
    }
    if (shrinkingRoles.length < 2) continue;

    const wIdx = buildUniqueTrackAtoms(wider);
    const nIdx = buildUniqueTrackAtoms(narrower);
    let matchedAtom = false;

    for (const nAtom of nIdx.unique.values()) {
      if (wIdx.ambiguous.has(nAtom.identity) || nIdx.ambiguous.has(nAtom.identity)) continue;
      const wAtom = wIdx.unique.get(nAtom.identity);
      if (!wAtom || !nAtom.role || nAtom.role === 'excluded-decorative') continue;
      const wFs = wAtom.fontSizePx;
      const nFs = nAtom.fontSizePx;
      if (typeof wFs !== 'number' || typeof nFs !== 'number' || wFs < MIN_FROZEN_FONT_SIZE) continue;
      if (Math.abs(nFs - wFs) >= 0.25) continue;

      const otherShrink = shrinkingRoles.filter((s) => s.role !== nAtom.role);
      if (otherShrink.length < 2) continue;
      const peerRatio = median(otherShrink.map((s) => s.ratio));
      const expected = wFs * peerRatio;
      if (nFs - expected < MIN_DOWNSCALE_DELTA - 1e-6) continue;

      const key = `down:${nAtom.identity}:${wider.width}->${narrower.width}`;
      if (seen.has(key)) continue;
      seen.add(key);
      matchedAtom = true;
      findings.push({
        kind: 'cross-breakpoint-typography-scaling',
        reason: 'missed-downscale',
        affectsScore: false,
        affectsGate: false,
        identity: nAtom.identity,
        selector: nAtom.selector,
        role: nAtom.role,
        widerWidth: wider.width,
        narrowerWidth: narrower.width,
        widerFontSize: round2(wFs),
        narrowerFontSize: round2(nFs),
        message:
          lang === 'zh'
            ? `跨断点漏降阶：${nAtom.selector}（${nAtom.role}）在 ${wider.width}→${narrower.width}px 维持 ${round2(nFs)}px 未随其他 ${otherShrink.length} 类角色降阶（预期约 ${round2(expected)}px）`
            : `Missed typography downscale across breakpoint: ${nAtom.selector} (${nAtom.role}) stayed at ${round2(nFs)}px from ${wider.width}px to ${narrower.width}px while ${otherShrink.length} peer roles scaled down (expected ~${round2(expected)}px)`,
      });
    }

    // Role-level fallback when offline snapshots supply role medians without matching per-node IDs
    if (!matchedAtom) {
      for (const [role, wMed] of wRoleMed) {
        const nMed = nRoleMed.get(role);
        if (nMed === undefined || wMed < MIN_FROZEN_FONT_SIZE || Math.abs(nMed - wMed) >= 0.25) continue;
        const otherShrink = shrinkingRoles.filter((s) => s.role !== role);
        if (otherShrink.length < 2) continue;
        const peerRatio = median(otherShrink.map((s) => s.ratio));
        const expected = wMed * peerRatio;
        if (nMed - expected < MIN_DOWNSCALE_DELTA - 1e-6) continue;
        const key = `down-role:${role}:${wider.width}->${narrower.width}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({
          kind: 'cross-breakpoint-typography-scaling',
          reason: 'missed-downscale',
          affectsScore: false,
          affectsGate: false,
          role,
          widerWidth: wider.width,
          narrowerWidth: narrower.width,
          widerFontSize: round2(wMed),
          narrowerFontSize: round2(nMed),
          message:
            lang === 'zh'
              ? `跨断点漏降阶：角色 ${role} 中位字号在 ${wider.width}→${narrower.width}px 冻结在 ${round2(nMed)}px，未随其他 ${otherShrink.length} 类角色降阶（预期约 ${round2(expected)}px）`
              : `Missed typography downscale across breakpoint: role ${role} median stayed at ${round2(nMed)}px from ${wider.width}px to ${narrower.width}px while ${otherShrink.length} peer roles scaled down (expected ~${round2(expected)}px)`,
        });
      }
    }
  }

  // 2. Tablet / mid-screen non-monotonic overscale (phone <= 480, tablet 768..1024, desktop >= 1280)
  const phoneTracks = ordered.filter((t) => t.width <= 480);
  const tabletTracks = ordered.filter((t) => t.width >= 768 && t.width <= 1024);
  const desktopTracks = ordered.filter((t) => t.width >= 1280);
  if (phoneTracks.length > 0 && tabletTracks.length > 0 && desktopTracks.length > 0) {
    // Representative phone = widest <= 480 (e.g. 393/430), desktop = widest >= 1280 (e.g. 1440)
    const phoneTrack = phoneTracks[0];
    const desktopTrack = desktopTracks[0];
    const pIdx = buildUniqueTrackAtoms(phoneTrack);
    const dIdx = buildUniqueTrackAtoms(desktopTrack);

    for (const tabletTrack of tabletTracks) {
      const tIdx = buildUniqueTrackAtoms(tabletTrack);
      for (const tAtom of tIdx.unique.values()) {
        if (tAtom.isHeroLike) continue;
        if (!tAtom.role || tAtom.role === 'excluded-decorative') continue;
        if (
          pIdx.ambiguous.has(tAtom.identity) ||
          tIdx.ambiguous.has(tAtom.identity) ||
          dIdx.ambiguous.has(tAtom.identity)
        ) {
          continue;
        }
        const pAtom = pIdx.unique.get(tAtom.identity);
        const dAtom = dIdx.unique.get(tAtom.identity);
        if (!pAtom || !dAtom) continue;
        if (pAtom.isHeroLike || dAtom.isHeroLike) continue;
        const pFs = pAtom.fontSizePx;
        const tFs = tAtom.fontSizePx;
        const dFs = dAtom.fontSizePx;
        if (
          typeof pFs !== 'number' ||
          typeof tFs !== 'number' ||
          typeof dFs !== 'number' ||
          pFs <= 0
        ) {
          continue;
        }
        if (tFs / pFs >= TABLET_OVERSCALE_RATIO - 1e-6 && tFs > dFs + 1e-6) {
          const key = `tablet:${tAtom.identity}@${tabletTrack.width}`;
          if (seen.has(key)) continue;
          seen.add(key);
          findings.push({
            kind: 'cross-breakpoint-typography-scaling',
            reason: 'tablet-overscale',
            affectsScore: false,
            affectsGate: false,
            identity: tAtom.identity,
            selector: tAtom.selector,
            role: tAtom.role,
            phoneWidth: phoneTrack.width,
            tabletWidth: tabletTrack.width,
            desktopWidth: desktopTrack.width,
            phoneFontSize: round2(pFs),
            tabletFontSize: round2(tFs),
            desktopFontSize: round2(dFs),
            message:
              lang === 'zh'
                ? `中屏/平板非单调误放大：${tAtom.selector}（${tAtom.role}）在 ${tabletTrack.width}px 为 ${round2(tFs)}px，相对手机 ${phoneTrack.width}px（${round2(pFs)}px）放大 ${round2(tFs / pFs)}x 且高于桌面 ${desktopTrack.width}px（${round2(dFs)}px）`
                : `Non-monotonic tablet overscale: ${tAtom.selector} (${tAtom.role}) is ${round2(tFs)}px at ${tabletTrack.width}px, ${round2(tFs / pFs)}x phone ${phoneTrack.width}px (${round2(pFs)}px) and above desktop ${desktopTrack.width}px (${round2(dFs)}px)`,
          });
        }
      }
    }
  }

  return findings;
}
