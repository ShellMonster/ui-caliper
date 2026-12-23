import { round2 } from '../geometry.js';
import { pickLang } from '../i18n.js';
import type { VisualAtom } from '../types/atom.js';
import type { ReportLang } from '../types/base.js';
import type { AtomFact } from '../types/observation.js';

export interface HeadingInversionComparison {
  readonly kind: 'heading-hierarchy-inversion';
  readonly affectsScore: false;
  readonly affectsGate: false;
  readonly sectionKey: string;
  readonly higherLevelAtomId: string;
  readonly higherLevelSelector: string;
  readonly higherLevel: number;
  readonly higherFontSizePx: number;
  readonly lowerLevelAtomId: string;
  readonly lowerLevelSelector: string;
  readonly lowerLevel: number;
  readonly lowerFontSizePx: number;
  readonly deltaPx: number;
  readonly message: string;
}

const MIN_INVERSION_DELTA_PX = 2;
const MIN_INVERSION_RATIO = 1.1;
export const MAX_HEADING_INVERSIONS = 64;

function resolveHeadingLevel(atom: VisualAtom, fact?: AtomFact): number | null {
  if (
    fact &&
    typeof fact.headingLevel === 'number' &&
    Number.isInteger(fact.headingLevel) &&
    fact.headingLevel >= 1 &&
    fact.headingLevel <= 6
  ) {
    return fact.headingLevel;
  }
  const m = /^h([1-6])$/i.exec(atom.tag);
  if (m) return Number(m[1]);
  return null;
}

function sectionGroupKey(atom: VisualAtom, fact?: AtomFact): string {
  const scope = fact?.scope ?? 'doc:0';
  const nearestContainer =
    atom.ancestorAtomIds.length > 0
      ? atom.ancestorAtomIds[atom.ancestorAtomIds.length - 1]
      : atom.directParentId ?? atom.regionId;
  return `${scope}|${atom.regionId}|${nearestContainer}`;
}

interface HeadingEntry {
  readonly atom: VisualAtom;
  readonly level: number;
  readonly fontSizePx: number;
}

function compareHeadingTie(a: HeadingEntry, b: HeadingEntry): number {
  return (
    a.atom.rect.top - b.atom.rect.top ||
    a.atom.rect.left - b.atom.rect.left ||
    (a.atom.id < b.atom.id ? -1 : a.atom.id > b.atom.id ? 1 : 0)
  );
}

/**
 * Pure O(n) bounded structural comparison for `heading-hierarchy-inversion`:
 * Within each semantic section, tracks per-level (h1..h6) min/max rendered font-size
 * representatives in a single pass and evaluates at most C(6,2) = 15 level pairs per section
 * (capped globally at `MAX_HEADING_INVERSIONS = 64`).
 *
 * Eliminates quadratic O(n^2) blowup when a section contains hundreds of headings.
 * Independent structural observation — never mutates T0 `gridScore` or `LayoutFinding`.
 */
export function analyzeHeadingHierarchyInversions(
  atoms: readonly VisualAtom[],
  facts: readonly AtomFact[] = [],
  lang: ReportLang = 'zh',
): readonly HeadingInversionComparison[] {
  const factById = new Map<string, AtomFact>();
  for (const f of facts) factById.set(f.id, f);

  // Per section: track smallest-font and largest-font heading for each level 1..6 (O(n))
  interface LevelExtrema {
    minEntry: HeadingEntry;
    maxEntry: HeadingEntry;
  }
  const bySection = new Map<string, Map<number, LevelExtrema>>();

  for (const atom of atoms) {
    if (atom.subKind !== 'heading' && !/^h[1-6]$/i.test(atom.tag)) continue;
    const fontSizePx = atom.fontSizePx;
    if (typeof fontSizePx !== 'number' || !Number.isFinite(fontSizePx) || fontSizePx <= 0) {
      continue;
    }
    const fact = factById.get(atom.id);
    const level = resolveHeadingLevel(atom, fact);
    if (level === null) continue;

    const entry: HeadingEntry = { atom, level, fontSizePx };
    const key = sectionGroupKey(atom, fact);
    let levels = bySection.get(key);
    if (!levels) {
      levels = new Map<number, LevelExtrema>();
      bySection.set(key, levels);
    }

    const cur = levels.get(level);
    if (!cur) {
      levels.set(level, { minEntry: entry, maxEntry: entry });
    } else {
      if (
        entry.fontSizePx < cur.minEntry.fontSizePx ||
        (entry.fontSizePx === cur.minEntry.fontSizePx &&
          compareHeadingTie(entry, cur.minEntry) < 0)
      ) {
        cur.minEntry = entry;
      }
      if (
        entry.fontSizePx > cur.maxEntry.fontSizePx ||
        (entry.fontSizePx === cur.maxEntry.fontSizePx &&
          compareHeadingTie(entry, cur.maxEntry) < 0)
      ) {
        cur.maxEntry = entry;
      }
    }
  }

  const results: HeadingInversionComparison[] = [];
  const sortedSectionKeys = [...bySection.keys()].sort();

  for (const sectionKey of sortedSectionKeys) {
    if (results.length >= MAX_HEADING_INVERSIONS) break;
    const levels = bySection.get(sectionKey)!;
    if (levels.size < 2) continue;

    const sortedLevels = [...levels.keys()].sort((a, b) => a - b);
    for (let i = 0; i < sortedLevels.length && results.length < MAX_HEADING_INVERSIONS; i++) {
      const hiLevel = sortedLevels[i];
      const hi = levels.get(hiLevel)!.minEntry;
      for (let j = i + 1; j < sortedLevels.length && results.length < MAX_HEADING_INVERSIONS; j++) {
        const loLevel = sortedLevels[j];
        const lo = levels.get(loLevel)!.maxEntry;

        const diff = lo.fontSizePx - hi.fontSizePx;
        if (
          diff >= MIN_INVERSION_DELTA_PX &&
          lo.fontSizePx / hi.fontSizePx >= MIN_INVERSION_RATIO
        ) {
          results.push({
            kind: 'heading-hierarchy-inversion',
            affectsScore: false,
            affectsGate: false,
            sectionKey,
            higherLevelAtomId: hi.atom.id,
            higherLevelSelector: hi.atom.selector,
            higherLevel: hi.level,
            higherFontSizePx: round2(hi.fontSizePx),
            lowerLevelAtomId: lo.atom.id,
            lowerLevelSelector: lo.atom.selector,
            lowerLevel: lo.level,
            lowerFontSizePx: round2(lo.fontSizePx),
            deltaPx: round2(diff),
            message: pickLang(
              lang,
              `同语义区块内标题字号倒挂：h${hi.level}（${hi.atom.selector}，${round2(hi.fontSizePx)}px）小于下级 h${lo.level}（${lo.atom.selector}，${round2(lo.fontSizePx)}px）`,
              `Heading visual hierarchy inversion in section: h${hi.level} (${hi.atom.selector}, ${round2(hi.fontSizePx)}px) is smaller than lower-rank h${lo.level} (${lo.atom.selector}, ${round2(lo.fontSizePx)}px)`,
            ),
          });
        }
      }
    }
  }

  return results;
}
