import type { CoordUnit, ExtractionConfidence, PlatformKind, ReportLang } from '../types/base.js';

const VALID_PLATFORMS: ReadonlySet<PlatformKind> = new Set([
  'web',
  'ios',
  'android',
  'macos',
]);

export function defaultUnitForPlatform(platform: PlatformKind): CoordUnit {
  if (platform === 'ios' || platform === 'macos') return 'pt';
  if (platform === 'android') return 'dp';
  return 'px';
}

/**
 * Single source of truth for atom-extraction coverage confidence tiers across core and reporting.
 */
export function deriveExtractionConfidence(
  retainedAtoms: number,
  nodesVisited = 0,
): ExtractionConfidence {
  if (retainedAtoms === 0 && nodesVisited >= 40) return 'unscorable';
  if (retainedAtoms < 6) return 'low-coverage';
  return 'normal';
}

/**
 * Shared bilingual score/confidence formatter for CLI, HTML report badges, and redline HUDs.
 */
export function formatConfidenceScoreLabel(
  score: number,
  confidence: ExtractionConfidence | 'unknown' | undefined,
  totalAtoms: number | undefined,
  lang: ReportLang = 'en',
  style: 'badge' | 'hud' | 'cli' = 'cli',
): string {
  const atoms = totalAtoms ?? 0;
  const en = lang === 'en';
  if (confidence === 'unscorable') {
    return en ? `Unscorable (${atoms} atoms)` : `不可评分 (${atoms} 原子)`;
  }
  if (confidence === 'low-coverage') {
    if (style === 'badge') {
      return en ? `Low coverage (${atoms} atoms) · ${score}` : `低覆盖 (${atoms} 原子) · ${score}`;
    }
    if (style === 'hud') {
      return `Low coverage (${atoms} atoms) | Score ${score}/100`;
    }
    return en
      ? `Low coverage (${atoms} atoms, Score ${score}/100)`
      : `低覆盖 (${atoms} 原子，得分 ${score}/100)`;
  }
  if (style === 'badge') return `Score ${score}`;
  return en || style === 'hud' ? `Score ${score}/100` : `得分 ${score}/100`;
}

export function isMobilePlatform(platform: PlatformKind): boolean {
  return platform === 'ios' || platform === 'android';
}

export function validatePlatformKind(platform: PlatformKind): void {
  if (typeof platform !== 'string' || !VALID_PLATFORMS.has(platform)) {
    throw new RangeError(
      `platform must be one of 'web' | 'ios' | 'android' | 'macos', got ${String(platform)}`,
    );
  }
}
