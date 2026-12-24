import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import type { ObservationScope } from '../../../../../core/types/scope.js';
import { round2 } from '../../../page-shared/realm.js';
import { createElementReadCache, type ElementReadCache } from '../../../page-shared/rect-style.js';
import {
  MAX_COVERAGE_DOM_NODES,
  MAX_FRAME_SKIPS,
  MAX_WITNESSES_TOTAL,
} from '../../wire/limits.js';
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
  type ScopeDomIndex,
  type SharedCoverageBudget,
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

export interface CollectCoverageAcrossScopesParams {
  readonly rootScopeEl: Element;
  readonly doc: Document;
  readonly win: Window;
  readonly vw: number;
  readonly vh: number;
  readonly rootScope: ObservationScope;
  readonly frameId: string;
  readonly cache: ElementReadCache;
  readonly budget: SharedCoverageBudget;
  readonly maxCoverageNodes?: number;
  readonly prebuiltRootIndex?: ScopeDomIndex;
  readonly includeFrames?: boolean;
  readonly includePaint?: boolean;
  readonly includeAction?: boolean;
  readonly includeChart?: boolean;
  readonly includeToken?: boolean;
  readonly includeSticky?: boolean;
  readonly includeRecall?: boolean;
}

export interface CollectCoverageAcrossScopesResult {
  readonly scopes: ObservationScope[];
  readonly witnesses: Witness[];
  readonly buttonCorners: ButtonCornerFact[];
  readonly recallFacts: EnhancedRecallFact[];
  readonly frameSkips: FrameSkipRecord[];
  readonly truncatedChannels: string[];
}

export function buildRootScope(vw: number, vh: number, scopeId: string): ObservationScope {
  const w = round2(vw);
  const h = round2(vh);
  return {
    id: scopeId,
    kind: 'document',
    compareGroup: scopeId,
    transform: [1, 0, 0, 1, 0, 0],
    clip: {
      left: 0,
      top: 0,
      right: w,
      bottom: h,
      width: w,
      height: h,
      midX: round2(vw / 2),
      midY: round2(vh / 2),
    },
  };
}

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

export function mapWitnessWithMatrix(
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
 * Canonical cross-scope & cross-iframe coverage collector shared by standalone `collectCoverage`
 * and unified v2 extraction (`v2-collect.ts`).
 */
export function collectCoverageAcrossScopes(
  params: CollectCoverageAcrossScopesParams,
): CollectCoverageAcrossScopesResult {
  const {
    rootScopeEl,
    doc,
    win,
    vw,
    vh,
    rootScope,
    frameId,
    cache,
    budget,
    prebuiltRootIndex,
  } = params;
  const maxCoverageNodes = Math.max(
    1,
    Math.min(MAX_COVERAGE_DOM_NODES, Math.floor(params.maxCoverageNodes ?? MAX_COVERAGE_DOM_NODES)),
  );
  const includeFrames = params.includeFrames !== false;
  const includePaint = params.includePaint !== false;
  const includeAction = params.includeAction !== false;
  const includeChart = params.includeChart !== false;
  const includeToken = params.includeToken !== false;
  const includeSticky = params.includeSticky !== false;
  const includeRecall = params.includeRecall !== false;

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
    prebuiltIndex?: ScopeDomIndex,
  ): void => {
    const isChildFrame = depth > 0;
    const scopeCache = isChildFrame ? createElementReadCache(scopeWin) : cache;
    const matrix = scope.transform;
    const domIndex =
      prebuiltIndex ?? buildScopeDomIndex(scopeRoot, scopeDoc, budget, maxCoverageNodes);
    if (domIndex.truncated) truncatedChannels.push('dom-walk');

    const pushWitness = (w: Witness, channel: string): void => {
      if (witnesses.length >= MAX_WITNESSES_TOTAL) {
        truncatedChannels.push(channel);
        return;
      }
      witnesses.push(w);
    };

    if (includePaint) {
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
        const mapped = isChildFrame ? mapWitnessWithMatrix(w, matrix, scope.clip) : w;
        if (mapped) pushWitness(mapped, 'paint');
      }
    }

    if (includeAction) {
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
        const mapped = isChildFrame ? mapWitnessWithMatrix(w, matrix, scope.clip) : w;
        if (mapped) pushWitness(mapped, 'action');
      }
    }

    if (includeChart) {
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
        const mapped = isChildFrame ? mapWitnessWithMatrix(w, matrix, scope.clip) : w;
        if (mapped) pushWitness(mapped, 'chart');
      }
    }

    if (includeToken) {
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
        const mapped = isChildFrame ? mapWitnessWithMatrix(w, matrix, scope.clip) : w;
        if (mapped) pushWitness(mapped, 'token');
      }
    }

    if (includeSticky) {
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
        const mapped = isChildFrame ? mapWitnessWithMatrix(w, matrix, scope.clip) : w;
        if (mapped) pushWitness(mapped, 'sticky');
      }
    }

    if (includeRecall) {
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

    if (includeFrames && domIndex.iframes.length > 0) {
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
        if (frameSkips.length >= MAX_FRAME_SKIPS) {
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

  runOnScope(rootScopeEl, doc, win, vw, vh, rootScope, 0, prebuiltRootIndex);
  if (budget.stringTruncated && truncatedChannels.length === 0) {
    truncatedChannels.push('recall');
  }

  return { scopes, witnesses, buttonCorners, recallFacts, frameSkips, truncatedChannels };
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
  const rootScope = buildRootScope(vw, vh, rootScopeId);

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

  const collected = collectCoverageAcrossScopes({
    rootScopeEl: effectiveRoot,
    doc,
    win,
    vw,
    vh,
    rootScope,
    frameId,
    cache,
    budget,
    includeFrames: options.includeFrames,
    includePaint: options.includePaint,
    includeAction: options.includeAction,
    includeChart: options.includeChart,
    includeToken: options.includeToken,
    includeSticky: options.includeSticky,
    includeRecall: options.includeRecall,
  });

  const payload: CollectCoveragePayload = {
    wireVersion: 2,
    frameId,
    scopes: collected.scopes,
    witnesses: collected.witnesses,
    buttonCorners: collected.buttonCorners,
    recallFacts: collected.recallFacts,
    modalScope,
    frameSkips: collected.frameSkips,
    budgets: {
      coverCandidates: budget.coverCandidates,
      coverRays: budget.coverRays,
      tokenRangeProbes: budget.tokenRangeProbes,
      truncated: collected.truncatedChannels.length > 0,
      truncatedChannels: Array.from(new Set(collected.truncatedChannels)),
    },
  };

  return options.returnJsonString ? JSON.stringify(payload) : payload;
}
