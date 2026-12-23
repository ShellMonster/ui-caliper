import { validateSafeAreaInsets } from '../evidence/safe-area.js';
import { round2 } from '../geometry.js';
import { normalizeReportLang } from '../i18n.js';
import type { VisualAtom } from '../types/atom.js';
import type { Axis, ReportLang } from '../types/base.js';
import type { FindingRule, LayoutFinding } from '../types/l0/finding.js';
import type { L0AnalyzerOptions } from '../types/l0/options.js';
import type { PixelRail } from '../types/l0/rail.js';

export const DEFAULT_RAIL_OPTIONS = {
  alignTolerancePx: 1.5,
  nearMissMinPx: 2,
  xCaptureRadiusPx: 10,
  crossRegionXCaptureRadiusPx: 8,
  yCaptureRadiusPx: 14,
  maxVerticalLinkGapPx: 420,
  maxHeightCompareGapPx: 140,
  heightNearMissMinPx: 2.5,
  heightNearMissMaxPx: 10,
  maxAtoms: 1200,
} as const;

export const HARD_MAX_ATOMS = 5000;
export const MAX_ACTIVE_WINDOW_COMPARE = 64;
export const MAX_RAIL_MEMBERS_CHECKED = 48;
export const MAX_FINDINGS = 300;

function validateFiniteRange(
  name: string,
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(
      `AnalyzerOptions.${name} must be a finite number in [${min}, ${max}], got ${String(value)}`,
    );
  }
  return value;
}

export interface NormalizedRailOptions {
  readonly alignTolerancePx: number;
  readonly nearMissMinPx: number;
  readonly xCaptureRadiusPx: number;
  readonly crossRegionXCaptureRadiusPx: number;
  readonly yCaptureRadiusPx: number;
  readonly maxVerticalLinkGapPx: number;
  readonly maxHeightCompareGapPx: number;
  readonly heightNearMissMinPx: number;
  readonly heightNearMissMaxPx: number;
  readonly maxAtoms: number;
  readonly lang: ReportLang;
}

export function normalizeRailOptions(
  userOptions: L0AnalyzerOptions = {},
): NormalizedRailOptions {
  const alignTolerancePx = validateFiniteRange(
    'alignTolerancePx',
    userOptions.alignTolerancePx,
    DEFAULT_RAIL_OPTIONS.alignTolerancePx,
    0,
    10,
  );
  const nearMissMinPx = validateFiniteRange(
    'nearMissMinPx',
    userOptions.nearMissMinPx,
    DEFAULT_RAIL_OPTIONS.nearMissMinPx,
    0.5,
    30,
  );
  const xCaptureRadiusPx = validateFiniteRange(
    'xCaptureRadiusPx',
    userOptions.xCaptureRadiusPx,
    DEFAULT_RAIL_OPTIONS.xCaptureRadiusPx,
    nearMissMinPx,
    60,
  );
  const crossRegionXCaptureRadiusPx = validateFiniteRange(
    'crossRegionXCaptureRadiusPx',
    userOptions.crossRegionXCaptureRadiusPx,
    Math.min(DEFAULT_RAIL_OPTIONS.crossRegionXCaptureRadiusPx, xCaptureRadiusPx),
    nearMissMinPx,
    xCaptureRadiusPx,
  );
  const yCaptureRadiusPx = validateFiniteRange(
    'yCaptureRadiusPx',
    userOptions.yCaptureRadiusPx,
    DEFAULT_RAIL_OPTIONS.yCaptureRadiusPx,
    nearMissMinPx,
    60,
  );
  const maxVerticalLinkGapPx = validateFiniteRange(
    'maxVerticalLinkGapPx',
    userOptions.maxVerticalLinkGapPx,
    DEFAULT_RAIL_OPTIONS.maxVerticalLinkGapPx,
    20,
    4000,
  );
  const maxHeightCompareGapPx = validateFiniteRange(
    'maxHeightCompareGapPx',
    userOptions.maxHeightCompareGapPx,
    DEFAULT_RAIL_OPTIONS.maxHeightCompareGapPx,
    10,
    2000,
  );
  const heightNearMissMinPx = validateFiniteRange(
    'heightNearMissMinPx',
    userOptions.heightNearMissMinPx,
    DEFAULT_RAIL_OPTIONS.heightNearMissMinPx,
    0.5,
    30,
  );
  const heightNearMissMaxPx = validateFiniteRange(
    'heightNearMissMaxPx',
    userOptions.heightNearMissMaxPx,
    DEFAULT_RAIL_OPTIONS.heightNearMissMaxPx,
    heightNearMissMinPx,
    60,
  );
  const maxAtoms = Math.floor(
    validateFiniteRange('maxAtoms', userOptions.maxAtoms, DEFAULT_RAIL_OPTIONS.maxAtoms, 1, HARD_MAX_ATOMS),
  );
  if (userOptions.gridStepPx !== undefined) {
    validateFiniteRange('gridStepPx', userOptions.gridStepPx, 8, 2, 32);
  }
  if (userOptions.minTouchTargetPx !== undefined) {
    validateFiniteRange('minTouchTargetPx', userOptions.minTouchTargetPx, 44, 16, 96);
  }
  validateSafeAreaInsets('AnalyzerOptions.safeAreaInsets', userOptions.safeAreaInsets);

  const lang: ReportLang = normalizeReportLang(userOptions?.lang);

  return {
    alignTolerancePx,
    nearMissMinPx,
    xCaptureRadiusPx,
    crossRegionXCaptureRadiusPx,
    yCaptureRadiusPx,
    maxVerticalLinkGapPx,
    maxHeightCompareGapPx,
    heightNearMissMinPx,
    heightNearMissMaxPx,
    maxAtoms,
    lang,
  };
}

export interface RailFindingLedger {
  readonly findings: LayoutFinding[];
  findingAttempts: number;
  findingsTruncated: boolean;
  addFinding(
    rule: FindingRule,
    axis: Axis | 'size',
    severity: 'error' | 'warn',
    subject: VisualAtom,
    anchor: VisualAtom,
    deltaPx: number,
    message: string,
    rail?: PixelRail,
  ): void;
}

export function createRailFindingLedger(): RailFindingLedger {
  const findings: LayoutFinding[] = [];
  const seenFindingKeys = new Set<string>();
  const ledger: RailFindingLedger = {
    findings,
    findingAttempts: 0,
    findingsTruncated: false,
    addFinding(rule, axis, severity, subject, anchor, deltaPx, message, rail) {
      ledger.findingAttempts++;
      if (findings.length >= MAX_FINDINGS) {
        ledger.findingsTruncated = true;
        return;
      }
      const pairKey =
        subject.id < anchor.id ? `${subject.id}|${anchor.id}` : `${anchor.id}|${subject.id}`;
      const dedupeKey = `${rule}:${pairKey}`;
      if (seenFindingKeys.has(dedupeKey)) return;
      seenFindingKeys.add(dedupeKey);
      findings.push({
        id: `F-${findings.length + 1}`,
        rule,
        axis,
        severity,
        subject,
        anchor,
        railId: rail?.id,
        railCoord: rail?.coord,
        deltaPx: round2(deltaPx),
        crossRegion: subject.regionId !== anchor.regionId,
        message,
      });
    },
  };
  return ledger;
}
