import type { SurfaceKind } from '../types/l3/advisory.js';
import type { StandardsWorkspaceFacts } from './types.js';

export interface SurfaceClassificationResult {
  readonly surface?: SurfaceKind;
  readonly source: 'explicit' | 'inferred' | 'skipped';
  readonly reason?: string;
}

/**
 * Resolves the surface profile (`marketing-landing` vs `app-workspace`).
 * Explicit `--surface` always wins; automatic inference requires sufficient structural evidence
 * and returns `skipped` rather than guessing on sparse/ambiguous pages.
 */
export function classifySurfaceProfile(
  workspace: StandardsWorkspaceFacts | undefined,
  explicitSurface?: SurfaceKind,
): SurfaceClassificationResult {
  if (explicitSurface === 'marketing-landing' || explicitSurface === 'app-workspace') {
    return { surface: explicitSurface, source: 'explicit' };
  }
  if (!workspace) {
    return { surface: undefined, source: 'skipped', reason: 'missing-workspace-facts' };
  }

  let workspaceScore = 0;
  let marketingScore = 0;

  if (workspace.hasDockedPrimarySidebar) workspaceScore += 3;
  if (workspace.measuredTableRowCount >= 5) workspaceScore += 3;
  else if (workspace.measuredTableRowCount >= 2) workspaceScore += 1;
  if (workspace.formControlRatio >= 0.35 && workspace.totalInteractiveCount >= 6) workspaceScore += 2;
  if (workspace.peerFilterGroups.length > 0) workspaceScore += 2;
  if (workspace.kpiGrids.length > 0) workspaceScore += 1;

  if (workspace.heroEvidenceScore >= 3) marketingScore += 3;
  else if (workspace.heroEvidenceScore >= 2) marketingScore += 2;
  if (
    !workspace.hasDockedPrimarySidebar &&
    workspace.measuredTableRowCount === 0 &&
    workspace.formControlRatio < 0.2 &&
    workspace.heroEvidenceScore >= 1
  ) {
    marketingScore += 2;
  }

  if (workspaceScore >= 3 && workspaceScore >= marketingScore + 2) {
    return { surface: 'app-workspace', source: 'inferred' };
  }
  if (marketingScore >= 3 && marketingScore >= workspaceScore + 2) {
    return { surface: 'marketing-landing', source: 'inferred' };
  }

  return {
    surface: undefined,
    source: 'skipped',
    reason: 'insufficient-surface-evidence',
  };
}
