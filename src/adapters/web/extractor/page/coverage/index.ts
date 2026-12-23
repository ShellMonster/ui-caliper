import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import type { ObservationScope } from '../../../../../core/types/scope.js';
import { round2 } from '../../../page-shared/realm.js';
import { createElementReadCache } from '../../../page-shared/rect-style.js';
import { collectActionWitnesses } from './action.js';
import { collectChartWitnesses } from './chart.js';
import {
  discoverReadableFrames,
  mapRectWithAffine,
  MAX_FRAME_DEPTH,
  type FrameSkipRecord,
} from './frames.js';
import { collectPaintWitnesses } from './paint.js';
import {
  collectRecallFacts,
  detectModalOverlayRoot,
  type ButtonCornerFact,
  type EnhancedRecallFact,
  type ModalScopeResult,
} from './recall.js';
import {
  buildScopeDomIndex,
  createSharedCoverageBudget,
  intersectBoxRectsInRealm,
} from './safe-proto.js';
import { collectStickyPinWitnesses } from './sticky.js';
import { collectTokenBreakWitnesses } from './token.js';

export interface CollectCoverageOptions {
  readonly rootSelector?: string;
  readonly frameId?: string;
  readonly scopeId?: string;
  readonly includeFrames?: boolean;
  readonly includePaint?: boolean;
  readonly includeAction?: boolean;
  readonly includeChart?: boolean;
  readonly includeToken?: boolean;
  readonly includeSticky?: boolean;
  readonly includeRecall?: boolean;
  readonly returnJsonString?: boolean;
}

export interface CoverageCollectionBudgets {
  readonly coverCandidates: number;
  readonly coverRays: number;
  readonly tokenRangeProbes: number;
  readonly truncated: boolean;
  readonly truncatedChannels: readonly string[];
}

export interface CollectCoveragePayload {
  readonly wireVersion: 2;
  readonly frameId: string;
  readonly scopes: readonly ObservationScope[];
  readonly witnesses: readonly Witness[];
  readonly buttonCorners: readonly ButtonCornerFact[];
  readonly recallFacts: readonly EnhancedRecallFact[];
  readonly modalScope: ModalScopeResult;
  readonly frameSkips: readonly FrameSkipRecord[];
  readonly budgets: CoverageCollectionBudgets;
}

const MAX_FRAME_SKIPS_WIRE = 32;
const MAX_WITNESSES_WIRE = 280;

function countDistinctMappedLines(lines: readonly BoxRect[]): number {
  if (lines.length === 0) return 0;
  const sorted = [...lines].sort((a, b) => a.top - b.top || a.left - b.left);
  let count = 1;
  let curMidY = sorted[0].midY;
  let curH = sorted[0].height;
  for (let i = 1; i < sorted.length; i++) {
    const r = sorted[i];
    const threshold = Math.max(2, Math.min(curH, r.height) * 0.5);
    if (Math.abs(r.midY - curMidY) >= threshold) {
      count++;
      curMidY = r.midY;
      curH = r.height;
    }
  }
  return count;
}

function mapWitnessWithMatrix(
  w: Witness,
  matrix: ObservationScope['transform'],
  clip: BoxRect,
): Witness | null {
  const mappedSubj = mapRectWithAffine(w.subject.rect, matrix);
  // Exclude child-frame witnesses completely outside the clipped iframe viewport.
  if (!intersectBoxRectsInRealm(mappedSubj, clip)) return null;

  const mapRef = (ref: Witness['subject']) => ({
    ...ref,
    rect: mapRectWithAffine(ref.rect, matrix),
  });
  switch (w.kind) {
    case 'cover':
      return {
        ...w,
        subject: mapRef(w.subject),
        front: mapRef(w.front),
        lines: w.lines.map((l) => mapRectWithAffine(l, matrix)),
        overlap: mapRectWithAffine(w.overlap, matrix),
      };
    case 'action':
      return {
        ...w,
        subject: mapRef(w.subject),
        lines: w.lines.map((l) => mapRectWithAffine(l, matrix)),
      };
    case 'plot': {
      const mappedPlot = mapRectWithAffine(w.plot, matrix);
      const visiblePlot = intersectBoxRectsInRealm(mappedPlot, clip);
      if (!visiblePlot || visiblePlot.width < mappedPlot.width - 2 || visiblePlot.height < mappedPlot.height - 2) {
        return null;
      }
      return {
        ...w,
        subject: mapRef(w.subject),
        plot: mappedPlot,
        exclude: w.exclude.map((e) => mapRectWithAffine(e, matrix)),
      };
    }
    case 'break': {
      // Intersect EVERY mapped line rect against the frame's visible clip rect!
      const clippedLines: BoxRect[] = [];
      for (const l of w.lines) {
        const mapped = mapRectWithAffine(l, matrix);
        const vis = intersectBoxRectsInRealm(mapped, clip);
        if (vis && vis.height >= 2 && vis.width >= 0.5) {
          clippedLines.push(vis);
        }
      }
      if (countDistinctMappedLines(clippedLines) < 2) return null;
      return {
        ...w,
        subject: mapRef(w.subject),
        lines: clippedLines.slice(0, 8),
      };
    }
    case 'pin':
      return {
        ...w,
        subject: mapRef(w.subject),
        pin: mapRef(w.pin),
        run: mapRectWithAffine(w.run, matrix),
        cut: mapRectWithAffine(w.cut, matrix),
      };
  }
}

/**
 * Pure browser coverage collector for Track B1.
 * - Single shared bounded read-only DOM walk per scope + shared global budget & monotonic IDs across frames.
 * - Strictly isolates active modal/side-drawer root when present (never leaking base-page controls).
 * - Recurses same-origin readable `<iframe>`s up to `MAX_FRAME_DEPTH = 2`, clipping child coordinates
 *   against all ancestor overflow containers and parent frame clip.
 * - Zero DOM writes, prototype-pollution safe, executable in null-prototype VM and unshimmed Chromium.
 */
export function collectCoverage(
  options: CollectCoverageOptions & { readonly returnJsonString: true },
): string;
export function collectCoverage(
  options?: CollectCoverageOptions & { readonly returnJsonString?: false },
): CollectCoveragePayload;
export function collectCoverage(
  options?: CollectCoverageOptions,
): CollectCoveragePayload | string;
export function collectCoverage(
  options: CollectCoverageOptions = {},
): CollectCoveragePayload | string {
  const doc = document;
  const win = window;
  const vw = Math.max(1, Number(win.innerWidth) || 0);
  const vh = Math.max(1, Number(win.innerHeight) || 0);
  const frameId = typeof options.frameId === 'string' && options.frameId.length > 0 ? options.frameId : 'frame:0';
  const rootScopeId = typeof options.scopeId === 'string' && options.scopeId.length > 0 ? options.scopeId : 'doc:0';

  const rootClip: BoxRect = {
    left: 0,
    top: 0,
    right: round2(vw),
    bottom: round2(vh),
    width: round2(vw),
    height: round2(vh),
    midX: round2(vw / 2),
    midY: round2(vh / 2),
  };
  const rootScope: ObservationScope = {
    id: rootScopeId,
    kind: 'document',
    compareGroup: rootScopeId,
    transform: [1, 0, 0, 1, 0, 0],
    clip: rootClip,
  };

  let explicitRoot: Element | null = null;
  if (typeof options.rootSelector === 'string' && options.rootSelector.length > 0) {
    try {
      explicitRoot = doc.querySelector(options.rootSelector);
    } catch {
      explicitRoot = null;
    }
  }

  const baseRoot = explicitRoot ?? doc.body ?? doc.documentElement ?? null;
  if (
    (typeof options.rootSelector === 'string' && options.rootSelector.length > 0 && !explicitRoot) ||
    !baseRoot ||
    typeof doc.createTreeWalker !== 'function'
  ) {
    const empty: CollectCoveragePayload = {
      wireVersion: 2,
      frameId,
      scopes: [rootScope],
      witnesses: [],
      buttonCorners: [],
      recallFacts: [],
      modalScope: { scopedToModal: false, modalKind: 'none', hasBackdrop: false },
      frameSkips: [],
      budgets: {
        coverCandidates: 0,
        coverRays: 0,
        tokenRangeProbes: 0,
        truncated: false,
        truncatedChannels: [],
      },
    };
    return options.returnJsonString ? JSON.stringify(empty) : empty;
  }

  const cache = createElementReadCache(win);
  const budget = createSharedCoverageBudget();

  // Detect active modal/drawer root BEFORE walking so base-page controls never leak into modal-scoped checks.
  const modalDetection = detectModalOverlayRoot(doc, vw, vh, cache, budget);
  const modalScope = modalDetection.modalScope;
  const effectiveRoot =
    !explicitRoot && modalScope.scopedToModal && modalDetection.modalElement
      ? modalDetection.modalElement
      : baseRoot;

  const scopes: ObservationScope[] = [rootScope];
  const witnesses: Witness[] = [];
  const buttonCorners: ButtonCornerFact[] = [];
  const recallFacts: EnhancedRecallFact[] = [];
  const frameSkips: FrameSkipRecord[] = [];
  const truncatedChannels: string[] = [];

  const runOnScope = (
    scopeRoot: Element,
    scopeDoc: Document,
    scopeWin: Window,
    scopeVw: number,
    scopeVh: number,
    scope: ObservationScope,
    depth: number,
  ): void => {
    const isChildFrame = depth > 0;
    const scopeCache = isChildFrame ? createElementReadCache(scopeWin) : cache;
    const matrix = scope.transform;
    const domIndex = buildScopeDomIndex(scopeRoot, scopeDoc, budget);
    if (domIndex.truncated) truncatedChannels.push('dom-walk');

    const pushWitness = (w: Witness, channel: string): void => {
      if (witnesses.length >= MAX_WITNESSES_WIRE) {
        truncatedChannels.push(channel);
        return;
      }
      witnesses.push(w);
    };

    if (options.includePaint !== false) {
      const paintRes = collectPaintWitnesses({
        root: scopeRoot,
        doc: scopeDoc,
        win: scopeWin,
        vw: scopeVw,
        vh: scopeVh,
        scopeId: scope.id,
        frameId,
        cache: scopeCache,
        domIndex,
        budget,
      });
      if (paintRes.truncated) truncatedChannels.push('paint');
      for (const w of paintRes.witnesses) {
        if (!isChildFrame) {
          pushWitness(w, 'paint');
        } else {
          const mapped = mapWitnessWithMatrix(w, matrix, scope.clip);
          if (mapped) pushWitness(mapped, 'paint');
        }
      }
    }

    if (options.includeAction !== false) {
      const actionRes = collectActionWitnesses({
        doc: scopeDoc,
        vw: scopeVw,
        vh: scopeVh,
        scopeId: scope.id,
        frameId,
        cache: scopeCache,
        domIndex,
        budget,
      });
      if (actionRes.truncated) truncatedChannels.push('action');
      for (const w of actionRes.witnesses) {
        if (!isChildFrame) {
          pushWitness(w, 'action');
        } else {
          const mapped = mapWitnessWithMatrix(w, matrix, scope.clip);
          if (mapped) pushWitness(mapped, 'action');
        }
      }
    }

    if (options.includeChart !== false) {
      const chartRes = collectChartWitnesses({
        root: scopeRoot,
        doc: scopeDoc,
        vw: scopeVw,
        vh: scopeVh,
        scopeId: scope.id,
        frameId,
        cache: scopeCache,
        domIndex,
        budget,
      });
      if (chartRes.truncated) truncatedChannels.push('chart');
      for (const w of chartRes.witnesses) {
        if (!isChildFrame) {
          pushWitness(w, 'chart');
        } else {
          const mapped = mapWitnessWithMatrix(w, matrix, scope.clip);
          if (mapped) pushWitness(mapped, 'chart');
        }
      }
    }

    if (options.includeToken !== false) {
      const tokenRes = collectTokenBreakWitnesses({
        doc: scopeDoc,
        vw: scopeVw,
        vh: scopeVh,
        scopeId: scope.id,
        frameId,
        cache: scopeCache,
        domIndex,
        budget,
      });
      if (tokenRes.truncated) truncatedChannels.push('token');
      for (const w of tokenRes.witnesses) {
        if (!isChildFrame) {
          pushWitness(w, 'token');
        } else {
          const mapped = mapWitnessWithMatrix(w, matrix, scope.clip);
          if (mapped) pushWitness(mapped, 'token');
        }
      }
    }

    if (options.includeSticky !== false) {
      const stickyRes = collectStickyPinWitnesses({
        doc: scopeDoc,
        vw: scopeVw,
        vh: scopeVh,
        scopeId: scope.id,
        frameId,
        cache: scopeCache,
        domIndex,
        budget,
      });
      if (stickyRes.truncated) truncatedChannels.push('sticky');
      for (const w of stickyRes.witnesses) {
        if (!isChildFrame) {
          pushWitness(w, 'sticky');
        } else {
          const mapped = mapWitnessWithMatrix(w, matrix, scope.clip);
          if (mapped) pushWitness(mapped, 'sticky');
        }
      }
    }

    if (options.includeRecall !== false) {
      const recallRes = collectRecallFacts({
        scopeId: scope.id,
        vw: scopeVw,
        vh: scopeVh,
        cache: scopeCache,
        domIndex,
        budget,
      });
      if (recallRes.truncated) truncatedChannels.push('recall');
      for (const bc of recallRes.buttonCorners) {
        if (!isChildFrame) {
          buttonCorners.push(bc);
        } else {
          const mapped = mapRectWithAffine(bc.rect, matrix);
          if (intersectBoxRectsInRealm(mapped, scope.clip)) {
            buttonCorners.push({ ...bc, rect: mapped });
          }
        }
      }
      for (const rf of recallRes.recallFacts) {
        if (!isChildFrame) {
          recallFacts.push(rf);
        } else {
          const mapped = mapRectWithAffine(rf.rect, matrix);
          if (intersectBoxRectsInRealm(mapped, scope.clip)) {
            recallFacts.push({ ...rf, rect: mapped });
          }
        }
      }
    }

    // Always run discoverReadableFrames when iframes exist (even at depth === MAX_FRAME_DEPTH)
    // so depth-3+ iframes are honestly recorded in `frameSkips` (`depth-limit`) + `truncated=true`,
    // and enforce wire `MAX_FRAME_SKIPS_WIRE = 32` cap BEFORE pushing!
    if (options.includeFrames !== false && domIndex.iframes.length > 0) {
      const frameDiscovery = discoverReadableFrames({
        parentScope: scope,
        vw: scopeVw,
        vh: scopeVh,
        cache: scopeCache,
        domIndex,
        budget,
        depth,
        maxDepth: MAX_FRAME_DEPTH,
      });
      if (frameDiscovery.truncated) truncatedChannels.push('frames');
      for (const skip of frameDiscovery.skips) {
        if (frameSkips.length >= MAX_FRAME_SKIPS_WIRE) {
          truncatedChannels.push('frames');
          break;
        }
        frameSkips.push(skip);
      }
      for (const f of frameDiscovery.frames) {
        scopes.push(f.scope);
        const childRoot = f.doc.body ?? f.doc.documentElement;
        if (childRoot) {
          runOnScope(
            childRoot,
            f.doc,
            f.win,
            Math.max(1, f.win.innerWidth || f.iframe.clientWidth || 1),
            Math.max(1, f.win.innerHeight || f.iframe.clientHeight || 1),
            f.scope,
            f.depth,
          );
        }
      }
    }
  };

  runOnScope(effectiveRoot, doc, win, vw, vh, rootScope, 0);
  if (budget.stringTruncated && truncatedChannels.length === 0) {
    truncatedChannels.push('recall');
  }

  const payload: CollectCoveragePayload = {
    wireVersion: 2,
    frameId,
    scopes,
    witnesses,
    buttonCorners,
    recallFacts,
    modalScope,
    frameSkips,
    budgets: {
      coverCandidates: budget.coverCandidates,
      coverRays: budget.coverRays,
      tokenRangeProbes: budget.tokenRangeProbes,
      truncated: truncatedChannels.length > 0,
      truncatedChannels: Array.from(new Set(truncatedChannels)),
    },
  };

  return options.returnJsonString ? JSON.stringify(payload) : payload;
}
