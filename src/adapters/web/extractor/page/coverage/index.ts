import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import type { ObservationScope } from '../../../../../core/types/scope.js';
import { round2 } from '../../../page-shared/realm.js';
import { createElementReadCache } from '../../../page-shared/rect-style.js';
import { collectActionWitnesses } from './action.js';
import { collectChartWitnesses } from './chart.js';
import { discoverReadableFrames, mapRectWithAffine, type FrameSkipRecord } from './frames.js';
import { collectPaintWitnesses } from './paint.js';
import { collectRecallFacts, type ButtonCornerFact, type EnhancedRecallFact, type ModalScopeResult } from './recall.js';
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

function mapWitnessWithMatrix(w: Witness, matrix: ObservationScope['transform']): Witness {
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
    case 'plot':
      return {
        ...w,
        subject: mapRef(w.subject),
        plot: mapRectWithAffine(w.plot, matrix),
        exclude: w.exclude.map((e) => mapRectWithAffine(e, matrix)),
      };
    case 'break':
      return {
        ...w,
        subject: mapRef(w.subject),
        lines: w.lines.map((l) => mapRectWithAffine(l, matrix)),
      };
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
 * Single bounded read-only pass, zero DOM writes, prototype-pollution safe,
 * and self-contained for null-prototype VM and unshimmed Chromium evaluation.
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

  let root: Element | null = null;
  if (typeof options.rootSelector === 'string' && options.rootSelector.length > 0) {
    try {
      root = doc.querySelector(options.rootSelector);
    } catch {
      root = null;
    }
  } else {
    root = doc.body ?? doc.documentElement ?? null;
  }

  if (!root || typeof doc.createTreeWalker !== 'function') {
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
  const scopes: ObservationScope[] = [rootScope];
  const witnesses: Witness[] = [];
  const buttonCorners: ButtonCornerFact[] = [];
  const recallFacts: EnhancedRecallFact[] = [];
  const frameSkips: FrameSkipRecord[] = [];
  const truncatedChannels: string[] = [];

  let coverCandidates = 0;
  let coverRays = 0;
  let tokenRangeProbes = 0;
  let modalScope: ModalScopeResult = { scopedToModal: false, modalKind: 'none', hasBackdrop: false };

  const runOnScope = (
    scopeRoot: Element,
    scopeDoc: Document,
    scopeWin: Window,
    scopeVw: number,
    scopeVh: number,
    scope: ObservationScope,
    isChildFrame: boolean,
  ): void => {
    const scopeCache = isChildFrame ? createElementReadCache(scopeWin) : cache;
    const matrix = scope.transform;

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
      });
      coverCandidates += paintRes.candidatesExamined;
      coverRays += paintRes.raysUsed;
      if (paintRes.truncated) truncatedChannels.push('paint');
      for (const w of paintRes.witnesses) {
        witnesses.push(isChildFrame ? mapWitnessWithMatrix(w, matrix) : w);
      }
    }

    if (options.includeAction !== false) {
      const actionRes = collectActionWitnesses({
        root: scopeRoot,
        doc: scopeDoc,
        vw: scopeVw,
        vh: scopeVh,
        scopeId: scope.id,
        frameId,
        cache: scopeCache,
      });
      if (actionRes.truncated) truncatedChannels.push('action');
      for (const w of actionRes.witnesses) {
        witnesses.push(isChildFrame ? mapWitnessWithMatrix(w, matrix) : w);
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
      });
      if (chartRes.truncated) truncatedChannels.push('chart');
      for (const w of chartRes.witnesses) {
        witnesses.push(isChildFrame ? mapWitnessWithMatrix(w, matrix) : w);
      }
    }

    if (options.includeToken !== false) {
      const tokenRes = collectTokenBreakWitnesses({
        root: scopeRoot,
        doc: scopeDoc,
        vw: scopeVw,
        vh: scopeVh,
        scopeId: scope.id,
        frameId,
        cache: scopeCache,
      });
      tokenRangeProbes += tokenRes.rangeProbes;
      if (tokenRes.truncated) truncatedChannels.push('token');
      for (const w of tokenRes.witnesses) {
        witnesses.push(isChildFrame ? mapWitnessWithMatrix(w, matrix) : w);
      }
    }

    if (options.includeSticky !== false) {
      const stickyRes = collectStickyPinWitnesses({
        root: scopeRoot,
        doc: scopeDoc,
        vw: scopeVw,
        vh: scopeVh,
        scopeId: scope.id,
        frameId,
        cache: scopeCache,
      });
      if (stickyRes.truncated) truncatedChannels.push('sticky');
      for (const w of stickyRes.witnesses) {
        witnesses.push(isChildFrame ? mapWitnessWithMatrix(w, matrix) : w);
      }
    }

    if (options.includeRecall !== false) {
      const recallRes = collectRecallFacts({
        root: scopeRoot,
        doc: scopeDoc,
        vw: scopeVw,
        vh: scopeVh,
        cache: scopeCache,
      });
      if (!isChildFrame) modalScope = recallRes.modalScope;
      if (recallRes.truncated) truncatedChannels.push('recall');
      for (const bc of recallRes.buttonCorners) {
        buttonCorners.push(isChildFrame ? { ...bc, rect: mapRectWithAffine(bc.rect, matrix) } : bc);
      }
      for (const rf of recallRes.recallFacts) {
        recallFacts.push(isChildFrame ? { ...rf, rect: mapRectWithAffine(rf.rect, matrix) } : rf);
      }
    }
  };

  runOnScope(root, doc, win, vw, vh, rootScope, false);

  if (options.includeFrames !== false) {
    const frameDiscovery = discoverReadableFrames({
      root,
      parentScope: rootScope,
      vw,
      vh,
      cache,
      depth: 0,
    });
    if (frameDiscovery.truncated) truncatedChannels.push('frames');
    for (const skip of frameDiscovery.skips) frameSkips.push(skip);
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
          true,
        );
      }
    }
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
      coverCandidates,
      coverRays,
      tokenRangeProbes,
      truncated: truncatedChannels.length > 0,
      truncatedChannels: Array.from(new Set(truncatedChannels)),
    },
  };

  return options.returnJsonString ? JSON.stringify(payload) : payload;
}
