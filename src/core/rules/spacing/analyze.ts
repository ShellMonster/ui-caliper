import type { VisualAtom } from '../../types/atom.js';
import { checkBlockGapsAndOverlaps } from './blocks.js';
import { buildCardOwnership } from './card-owner.js';
import { evaluateCardPaddings } from './card-padding.js';
import { checkCrossCardPadding } from './card-peers.js';
import { checkContainerCenterDrift } from './center.js';
import { checkControlCollisions } from './collision.js';
import {
  buildFrameAtomSpatialIndex,
  SpacingEvalSession,
  type FrameAtomIndexEntry,
  type SpacingAnalysisResult,
  type SpacingInternalContext,
  type SpacingRuleOptions,
} from './context.js';
import { checkFormLabelControlMisalign } from './forms.js';
import { checkSiblingGaps } from './gaps.js';
import { checkGridColumnWidthDrift } from './grid-columns.js';
import { checkHeadingProximity } from './heading.js';
import { checkMobileSafeAreaAndTouchTargets } from './mobile.js';
import { checkNavRightEdgeClip } from './nav.js';
import { checkSpacingOffGrid } from './off-grid.js';
import { checkResponsiveStretchOverflow } from './stretch.js';
import { checkViewportMarginsAndFlush } from './viewport.js';

export {
  buildFrameAtomSpatialIndex,
  type FrameAtomIndexEntry,
  type SpacingAnalysisResult,
  type SpacingInternalContext,
  type SpacingRuleOptions,
};

/**
 * Pure O(N log N) Bounded-Work Cross-Platform Geometric Spacing, Margin, Padding,
 * Collision/Overflow, Mobile Spec, and Optional Strict Grid-Step Analyzer.
 */
export function analyzeSpacingAndGeometry(
  rawAtoms: readonly VisualAtom[],
  viewport: { readonly width: number; readonly height: number },
  userOptions: SpacingRuleOptions = {},
  internalContext?: SpacingInternalContext,
): SpacingAnalysisResult {
  const session = new SpacingEvalSession(rawAtoms, viewport, userOptions, internalContext);

  // Exact §4.1 execution order preserving ledger & deduplication invariants:
  // gaps -> card-owner/padding/peers -> viewport -> nav -> collision -> blocks ->
  // heading -> grid-columns -> center -> forms -> stretch -> mobile -> off-grid
  checkSiblingGaps(session);

  const cardOwnership = buildCardOwnership(session);
  const cardPaddings = evaluateCardPaddings(session, cardOwnership);
  checkCrossCardPadding(session, cardOwnership, cardPaddings);

  checkViewportMarginsAndFlush(session);
  checkNavRightEdgeClip(session);

  checkControlCollisions(session);
  checkBlockGapsAndOverlaps(session);
  checkHeadingProximity(session);
  checkGridColumnWidthDrift(session, cardOwnership);
  checkContainerCenterDrift(session, cardOwnership);

  const fieldAtoms = session.canonicalAtoms.filter((a) => a.subKind === 'field');
  const formControlAtoms = session.canonicalAtoms.filter(
    (a) => a.subKind === 'field' || a.controlTag === 'switch' || a.role === 'switch',
  );
  checkFormLabelControlMisalign(session, formControlAtoms);
  checkResponsiveStretchOverflow(session, fieldAtoms);

  checkMobileSafeAreaAndTouchTargets(session);
  checkSpacingOffGrid(session);

  return session.finalize();
}
