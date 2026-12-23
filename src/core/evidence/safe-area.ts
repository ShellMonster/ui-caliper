import { validateViewportDimensions } from '../geometry.js';
import type { PlatformKind } from '../types/base.js';
import type {
  SafeAreaCoverageStatus,
  SafeAreaEdgeCoverage,
  SafeAreaEvidenceSource,
  SafeAreaInsets,
  SnapshotSafeArea,
} from '../types/bounds.js';
import { isMobilePlatform, validatePlatformKind } from './confidence.js';

const VALID_SNAPSHOT_SAFE_AREA_SOURCES: ReadonlySet<
  Exclude<SafeAreaEvidenceSource, 'explicit-config'>
> = new Set(['window-insets', 'accessibility-tree', 'heuristic-default']);

function validateSafeAreaEdge(name: string, value: number | undefined): void {
  if (value === undefined) return;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 200) {
    throw new RangeError(`${name} must be a finite number in [0, 200], got ${String(value)}`);
  }
}

export function validateSafeAreaInsets(
  name: string,
  insets: SafeAreaInsets | undefined,
): void {
  if (insets === undefined) return;
  if (!insets || typeof insets !== 'object' || Array.isArray(insets)) {
    throw new TypeError(`${name} must be an object`);
  }
  validateSafeAreaEdge(`${name}.top`, insets.top);
  validateSafeAreaEdge(`${name}.bottom`, insets.bottom);
  validateSafeAreaEdge(`${name}.left`, insets.left);
  validateSafeAreaEdge(`${name}.right`, insets.right);
}

export function validateSnapshotSafeArea(safeArea: SnapshotSafeArea | undefined): void {
  if (safeArea === undefined) return;
  if (!safeArea || typeof safeArea !== 'object' || Array.isArray(safeArea)) {
    throw new TypeError('snapshot.safeArea must be an object');
  }
  if (
    typeof safeArea.source !== 'string' ||
    !VALID_SNAPSHOT_SAFE_AREA_SOURCES.has(safeArea.source)
  ) {
    throw new RangeError(
      `snapshot.safeArea.source must be one of 'window-insets' | 'accessibility-tree' | 'heuristic-default', got ${String(safeArea.source)}`,
    );
  }
  if (!safeArea.insets || typeof safeArea.insets !== 'object' || Array.isArray(safeArea.insets)) {
    throw new TypeError('snapshot.safeArea.insets must be an object');
  }
  validateSafeAreaInsets('snapshot.safeArea.insets', safeArea.insets);
  const { edgeSources } = safeArea;
  if (edgeSources !== undefined) {
    if (!edgeSources || typeof edgeSources !== 'object' || Array.isArray(edgeSources)) {
      throw new TypeError('snapshot.safeArea.edgeSources must be an object');
    }
    for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
      const source = edgeSources[edge];
      if (source !== undefined && source !== 'window-insets' && source !== 'accessibility-tree') {
        throw new RangeError(`Invalid snapshot.safeArea.edgeSources.${edge}`);
      }
    }
  }
}

export interface ResolvedSafeArea {
  readonly applicable: boolean;
  readonly status: SafeAreaCoverageStatus;
  readonly top?: SafeAreaEdgeCoverage;
  readonly bottom?: SafeAreaEdgeCoverage;
  readonly left?: SafeAreaEdgeCoverage;
  readonly right?: SafeAreaEdgeCoverage;
}

/**
 * Resolves safe-area insets with explicit precedence:
 *   1. Explicit config override (`explicitInsets`: `spacingOptions.safeAreaInsets` > `analyzerOptions.safeAreaInsets`)
 *   2. Snapshot safe-area evidence (`snapshotSafeArea`)
 *   3. Platform heuristic default (iOS / Android only, marked `confirmed: false`)
 *
 * Non-mobile platforms (`'web'`, `'macos'`) return `applicable: false`.
 */
export function resolveSafeAreaInsets(
  platform: PlatformKind,
  viewport: { readonly width: number; readonly height: number },
  explicitInsets?: SafeAreaInsets,
  snapshotSafeArea?: SnapshotSafeArea,
): ResolvedSafeArea {
  validatePlatformKind(platform);
  validateViewportDimensions(viewport);
  validateSafeAreaInsets('explicitInsets', explicitInsets);
  validateSnapshotSafeArea(snapshotSafeArea);

  if (!isMobilePlatform(platform)) {
    return {
      applicable: false,
      status: 'not-applicable',
    };
  }

  const defaultTop = platform === 'ios' ? (viewport.height >= 780 ? 47 : 20) : 24;
  const defaultBottom = platform === 'ios' ? (viewport.height >= 780 ? 34 : 0) : 16;

  const resolveEdge = (
    edge: 'top' | 'bottom' | 'left' | 'right',
    fallback?: number,
  ): SafeAreaEdgeCoverage | undefined => {
    const explicitVal = explicitInsets?.[edge];
    if (explicitVal !== undefined) {
      return {
        inset: explicitVal,
        source: 'explicit-config',
        confirmed: true,
      };
    }
    const snapVal = snapshotSafeArea?.insets[edge];
    if (snapVal !== undefined && snapshotSafeArea) {
      const source = snapshotSafeArea.edgeSources?.[edge] ?? snapshotSafeArea.source;
      return { inset: snapVal, source, confirmed: source !== 'heuristic-default' };
    }
    if (fallback !== undefined) {
      return {
        inset: fallback,
        source: 'heuristic-default',
        confirmed: false,
      };
    }
    return undefined;
  };

  const top = resolveEdge('top', defaultTop);
  const bottom = resolveEdge('bottom', defaultBottom);
  const left = resolveEdge('left');
  const right = resolveEdge('right');

  const presentEdges = [top, bottom, left, right].filter(
    (e): e is SafeAreaEdgeCoverage => e !== undefined,
  );
  const allConfigured = presentEdges.every((e) => e.source === 'explicit-config');
  const allMeasured = presentEdges.every(
    (e) => e.source === 'window-insets' || e.source === 'accessibility-tree',
  );
  const allInferred = presentEdges.every((e) => e.source === 'heuristic-default');

  const status: SafeAreaCoverageStatus = allConfigured
    ? 'configured'
    : allMeasured
      ? 'measured'
      : allInferred
        ? 'inferred-default'
        : 'mixed';

  return {
    applicable: true,
    status,
    ...(top ? { top } : {}),
    ...(bottom ? { bottom } : {}),
    ...(left ? { left } : {}),
    ...(right ? { right } : {}),
  };
}
