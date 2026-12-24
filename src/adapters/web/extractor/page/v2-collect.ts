import type {
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../../core/advisories/types.js';
import type { VisualAtom } from '../../../../core/types/atom.js';
import type { BoxRect } from '../../../../core/types/bounds.js';
import type { AtomFact } from '../../../../core/types/observation.js';
import type { Witness } from '../../../../core/types/paint.js';
import type { ObservationScope } from '../../../../core/types/scope.js';
import { round2 } from '../../page-shared/realm.js';
import { createElementReadCache, type ElementReadCache } from '../../page-shared/rect-style.js';
import type { DynamicStyleFacts } from '../wire/dynamic/decode.js';
import type {
  CurrentDomExtractResult,
  ExtractVisualAtomsV2Options,
  WireV2CoverageExtras,
  WireV2DomExtractResult,
} from '../wire/types.js';
import type { ExtractorContext } from './context.js';
import { collectActionWitnesses } from './coverage/action.js';
import { collectChartWitnesses } from './coverage/chart.js';
import {
  discoverReadableFrames,
  mapRectWithAffine,
  MAX_FRAME_DEPTH,
  type FrameSkipRecord,
} from './coverage/frames.js';
import { collectPaintWitnesses } from './coverage/paint.js';
import {
  collectRecallFacts,
  detectModalOverlayRoot,
  type ButtonCornerFact,
  type EnhancedRecallFact,
  type ModalScopeResult,
} from './coverage/recall.js';
import {
  buildScopeDomIndex,
  createSharedCoverageBudget,
  intersectBoxRectsInRealm,
  MAX_COVERAGE_DOM_NODES,
  safeLower,
  type ScopeDomIndex,
  type SharedCoverageBudget,
} from './coverage/safe-proto.js';
import { collectStickyPinWitnesses } from './coverage/sticky.js';
import { collectTokenBreakWitnesses } from './coverage/token.js';
import { collectStyleFactsInBrowser } from './dynamic/style.js';
import type { BoundedTreeSnapshot } from './standards/bounds.js';
import { collectStyleTelemetry } from './standards/telemetry.js';
import { collectWorkspaceFacts } from './standards/workspace.js';
import {
  createWireExtraBudget,
  measureJsonUtf8Bytes,
} from './wire-budget.js';

const MAX_WITNESSES_WIRE = 280;
const MAX_FRAME_SKIPS_WIRE = 32;
const WORKSPACE_MAX_NODES = 3_000;
const MAX_ATOM_FACTS_WIRE = 1200;
const MAX_FACT_STR_LEN = 512;
const MAX_DIRECT_CHILD_SCAN = 256;

export interface V2DomCollector {
  readonly recordElement: (el: Element) => void;
  readonly recordSurface: (el: Element) => void;
  readonly recordIframe: (el: HTMLIFrameElement) => void;
  readonly markTruncated: () => void;
  readonly toScopeDomIndex: () => ScopeDomIndex;
  readonly toWorkspaceSnapshot: () => BoundedTreeSnapshot;
}

export function createV2DomCollector(
  budget: SharedCoverageBudget,
  includeCoverage: boolean,
  includeWorkspace: boolean,
  maxDomNodesBudget: number = MAX_COVERAGE_DOM_NODES,
): V2DomCollector {
  const maxCoverageNodes = Math.max(1, Math.min(MAX_COVERAGE_DOM_NODES, Math.floor(maxDomNodesBudget)));
  const maxWorkspaceNodes = Math.max(1, Math.min(WORKSPACE_MAX_NODES, Math.floor(maxDomNodesBudget)));
  const elements: Element[] = [];
  const textNodes: Text[] = [];
  const iframes: HTMLIFrameElement[] = [];
  const surfaces: Element[] = [];
  const tables: Element[] = [];
  const workspaceElements: Element[] = [];
  const seen = new WeakSet<Element>();
  let coverageNodesVisited = 0;
  let coverageTruncated = false;
  let workspaceNodesVisited = 0;
  let workspaceTruncated = false;
  let directChildScans = 0;
  const maxTotalDirectChildScans = Math.max(64, maxCoverageNodes * 2);

  const recordDirectText = (el: Element): void => {
    if (!includeCoverage) return;
    if (directChildScans >= maxTotalDirectChildScans) {
      coverageTruncated = true;
      return;
    }
    let localScanned = 0;
    const localCap = Math.min(MAX_DIRECT_CHILD_SCAN, maxTotalDirectChildScans - directChildScans);
    for (let child = el.firstChild; child; child = child.nextSibling) {
      if (localScanned >= localCap) {
        coverageTruncated = true;
        return;
      }
      localScanned++;
      directChildScans++;
      if (child.nodeType === 3) {
        const val = child.nodeValue;
        if (val && val.length >= 4) {
          if (textNodes.length < maxCoverageNodes) {
            textNodes.push(child as Text);
          } else {
            coverageTruncated = true;
            return;
          }
        }
      }
    }
  };

  return {
    recordElement(el: Element): void {
      if (seen.has(el)) return;
      seen.add(el);

      if (includeWorkspace) {
        if (workspaceNodesVisited < maxWorkspaceNodes) {
          workspaceNodesVisited++;
          workspaceElements.push(el);
        } else {
          workspaceTruncated = true;
        }
      }

      if (includeCoverage) {
        if (budget.domNodesVisited < maxCoverageNodes) {
          budget.domNodesVisited++;
          coverageNodesVisited++;
          elements.push(el);
          const tag = el.tagName;
          if (tag === 'TABLE') {
            tables.push(el);
          } else {
            const role = safeLower(el.getAttribute('role'));
            if (role === 'table' || role === 'grid' || role === 'treegrid') {
              tables.push(el);
            }
          }
          recordDirectText(el);
        } else {
          coverageTruncated = true;
        }
      }
    },
    recordSurface(el: Element): void {
      if (!includeCoverage) return;
      if (seen.has(el)) return;
      seen.add(el);
      if (budget.domNodesVisited < maxCoverageNodes) {
        budget.domNodesVisited++;
        coverageNodesVisited++;
        surfaces.push(el);
      } else {
        coverageTruncated = true;
      }
    },
    recordIframe(el: HTMLIFrameElement): void {
      if (!includeCoverage) return;
      if (seen.has(el)) return;
      seen.add(el);
      if (budget.domNodesVisited < maxCoverageNodes) {
        budget.domNodesVisited++;
        coverageNodesVisited++;
        iframes.push(el);
      } else {
        coverageTruncated = true;
      }
    },
    markTruncated(): void {
      coverageTruncated = true;
      workspaceTruncated = true;
    },
    toScopeDomIndex(): ScopeDomIndex {
      return {
        elements,
        textNodes,
        iframes,
        surfaces,
        tables,
        nodesVisited: coverageNodesVisited,
        truncated: coverageTruncated,
      };
    },
    toWorkspaceSnapshot(): BoundedTreeSnapshot {
      return {
        elements: workspaceElements,
        nodesVisited: workspaceNodesVisited,
        truncated: workspaceTruncated,
      };
    },
  };
}

export function buildRootScope(vw: number, vh: number, scopeId: string): ObservationScope {
  return {
    id: scopeId,
    kind: 'document',
    compareGroup: scopeId,
    transform: [1, 0, 0, 1, 0, 0],
    clip: {
      left: 0,
      top: 0,
      right: round2(vw),
      bottom: round2(vh),
      width: round2(vw),
      height: round2(vh),
      midX: round2(vw / 2),
      midY: round2(vh / 2),
    },
  };
}

export function maybeScopeToSideDrawerModal(
  ctx: ExtractorContext,
  budget: SharedCoverageBudget,
): ModalScopeResult {
  if (ctx.hasExplicitRoot || ctx.excludeOverlays) {
    return { scopedToModal: ctx.scopedToModal, modalKind: 'none', hasBackdrop: false };
  }
  const cache: ElementReadCache = { getRect: ctx.getRect, getStyle: ctx.getStyle };
  const detected = detectModalOverlayRoot(document, ctx.vw, ctx.vh, cache, budget);
  if (
    !ctx.scopedToModal &&
    detected.modalScope.scopedToModal &&
    detected.modalElement instanceof HTMLElement
  ) {
    ctx.rootScope = detected.modalElement;
    ctx.scopedToModal = true;
  }
  return detected.modalScope;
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

function mapWitnessWithMatrix(
  w: Witness,
  matrix: ObservationScope['transform'],
  clip: BoxRect,
): Witness | null {
  const mappedSubj = mapRectWithAffine(w.subject.rect, matrix);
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
      if (
        !visiblePlot ||
        visiblePlot.width < mappedPlot.width - 2 ||
        visiblePlot.height < mappedPlot.height - 2
      ) {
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
      const clippedLines: BoxRect[] = [];
      for (const l of w.lines) {
        const mapped = mapRectWithAffine(l, matrix);
        const vis = intersectBoxRectsInRealm(mapped, clip);
        if (vis && vis.height >= 2 && vis.width >= 0.5) clippedLines.push(vis);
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

export function buildEmptyV2Envelope(
  options: ExtractVisualAtomsV2Options,
  capture: CurrentDomExtractResult,
): WireV2DomExtractResult {
  const frameId =
    typeof options.frameId === 'string' && options.frameId.length > 0 ? options.frameId : 'frame:0';
  const scopeId =
    typeof options.scopeId === 'string' && options.scopeId.length > 0 ? options.scopeId : 'doc:0';
  const rootScope = buildRootScope(capture.viewport.width, capture.viewport.height, scopeId);
  return {
    wireVersion: 2,
    frameId,
    capture,
    scopes: [rootScope],
    facts: [],
    witnesses: [],
    ...(options.includeCoverage
      ? {
          coverage: {
            buttonCorners: [],
            recallFacts: [],
            modalScope: { scopedToModal: false, modalKind: 'none', hasBackdrop: false },
            frameSkips: [],
          },
        }
      : {}),
    ...(options.includeWorkspace
      ? {
          workspace: {
            hasDockedPrimarySidebar: false,
            measuredTableRowCount: 0,
            formControlRatio: 0,
            heroEvidenceScore: 0,
            totalInteractiveCount: 0,
            peerFilterGroups: [],
            kpiGrids: [],
            desktopPrimaryNavEllipsis: [],
            actionBars: [],
            formLabelGroups: [],
            truncated: false,
            nodesVisited: 0,
          },
        }
      : {}),
    budgets: {
      coverCandidates: 0,
      coverRays: 0,
      tokenRangeProbes: 0,
      truncated: false,
      truncatedChannels: [],
    },
  };
}

export function finishV2Envelope(
  options: ExtractVisualAtomsV2Options,
  envelope: WireV2DomExtractResult,
): WireV2DomExtractResult | string {
  if (options.returnJsonString !== true) return envelope;
  return JSON.stringify(envelope, (key, value) => {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new RangeError(`Non-finite DOM v2 measurement: ${key}`);
    }
    return value;
  });
}

function clampFactStr(raw: string, onTruncate?: () => void): string {
  if (raw.length <= MAX_FACT_STR_LEN) return raw;
  onTruncate?.();
  return raw.slice(0, MAX_FACT_STR_LEN);
}

function projectAtomFacts(
  atoms: readonly VisualAtom[],
  scopeId: string,
  budget: SharedCoverageBudget,
  remainingBytes: number,
): { readonly facts: AtomFact[]; readonly bytesUsed: number; readonly truncatedByBytes: boolean } {
  const out: AtomFact[] = [];
  const safeScope = clampFactStr(scopeId, () => {
    budget.stringTruncated = true;
  });
  let bytesUsed = 2; // []
  let truncatedByBytes = false;
  const limit = Math.min(atoms.length, MAX_ATOM_FACTS_WIRE);
  if (atoms.length > MAX_ATOM_FACTS_WIRE) {
    truncatedByBytes = true;
  }
  for (let i = 0; i < limit; i++) {
    const atom = atoms[i];
    const safeId = clampFactStr(atom.id, () => {
      budget.stringTruncated = true;
    });
    // Enforce 512-char wire cap AFTER prepending "test:" — omit overlong identity rather
    // than emitting >512 chars (which fails wire decode) or truncating into a colliding prefix.
    const rawIdentity = atom.testId ? `test:${atom.testId}` : undefined;
    const safeIdentity =
      rawIdentity && rawIdentity.length <= MAX_FACT_STR_LEN ? rawIdentity : undefined;
    if (rawIdentity && !safeIdentity) {
      budget.stringTruncated = true;
    }
    let entry: AtomFact = {
      scope: safeScope,
      id: safeId,
      ...(safeIdentity ? { identity: safeIdentity } : {}),
      role: 'subject',
    };
    let entryBytes = measureJsonUtf8Bytes(entry, remainingBytes - bytesUsed + 1) + (out.length > 0 ? 1 : 0);
    if (bytesUsed + entryBytes > remainingBytes && safeIdentity) {
      // Retry without identity first so we preserve core fact mapping within budget.
      entry = { scope: safeScope, id: safeId, role: 'subject' };
      entryBytes = measureJsonUtf8Bytes(entry, remainingBytes - bytesUsed + 1) + (out.length > 0 ? 1 : 0);
      budget.stringTruncated = true;
      truncatedByBytes = true;
    }
    if (bytesUsed + entryBytes > remainingBytes) {
      truncatedByBytes = true;
      break;
    }
    bytesUsed += entryBytes;
    out.push(entry);
  }
  return { facts: out, bytesUsed, truncatedByBytes };
}

export function buildV2EnvelopeFromUnifiedWalk(params: {
  readonly ctx: ExtractorContext;
  readonly options: ExtractVisualAtomsV2Options;
  readonly capture: CurrentDomExtractResult;
  readonly collector: V2DomCollector;
  readonly budget: SharedCoverageBudget;
  readonly modalScope: ModalScopeResult;
}): WireV2DomExtractResult {
  const { ctx, options, capture, collector, budget, modalScope } = params;
  const rawFrameId =
    typeof options.frameId === 'string' && options.frameId.length > 0 ? options.frameId : 'frame:0';
  const rawScopeId =
    typeof options.scopeId === 'string' && options.scopeId.length > 0 ? options.scopeId : 'doc:0';
  const frameId = clampFactStr(rawFrameId, () => {
    budget.stringTruncated = true;
  });
  const rootScopeId = clampFactStr(rawScopeId, () => {
    budget.stringTruncated = true;
  });
  const rootScope = buildRootScope(ctx.vw, ctx.vh, rootScopeId);
  const cache: ElementReadCache = { getRect: ctx.getRect, getStyle: ctx.getStyle };
  const maxCoverageNodes = Math.max(
    1,
    Math.min(MAX_COVERAGE_DOM_NODES, Math.floor(ctx.maxDomNodesVisited)),
  );

  const scopes: ObservationScope[] = [rootScope];
  const witnesses: Witness[] = [];
  const buttonCorners: ButtonCornerFact[] = [];
  const recallFacts: EnhancedRecallFact[] = [];
  const frameSkips: FrameSkipRecord[] = [];
  const truncatedChannels: string[] = [];

  if (options.includeCoverage === true) {
    const runCoverageOnScope = (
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
        if (witnesses.length >= MAX_WITNESSES_WIRE) {
          truncatedChannels.push(channel);
          return;
        }
        witnesses.push(w);
      };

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

      if (domIndex.iframes.length > 0) {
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
            runCoverageOnScope(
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

    runCoverageOnScope(
      ctx.rootScope,
      document,
      window,
      ctx.vw,
      ctx.vh,
      rootScope,
      0,
      collector.toScopeDomIndex(),
    );
    if (budget.stringTruncated && truncatedChannels.length === 0) {
      truncatedChannels.push('recall');
    }
  }

  const sharedSnapshot =
    options.includeWorkspace === true || options.includeStyles === true
      ? collector.toWorkspaceSnapshot()
      : undefined;

  let workspace: StandardsWorkspaceFacts | undefined;
  if (options.includeWorkspace === true && sharedSnapshot) {
    workspace = collectWorkspaceFacts(ctx.rootScope, {
      maxNodes: WORKSPACE_MAX_NODES,
      cache,
      snapshot: sharedSnapshot,
    });
  }

  let styles: StandardsStyleFacts | undefined;
  if (options.includeStyles === true && sharedSnapshot) {
    styles = collectStyleTelemetry(ctx.rootScope, {
      maxNodes: WORKSPACE_MAX_NODES,
      cache,
      snapshot: sharedSnapshot,
    });
  }

  let dynamicStyles: DynamicStyleFacts | undefined;
  if (options.includeDynamicStyles === true) {
    const selectors: string[] = [];
    const seenSel = new Set<string>();
    for (let i = 0; i < capture.atoms.length && selectors.length < 128; i++) {
      const sel = capture.atoms[i].selector;
      if (sel && !seenSel.has(sel)) {
        seenSel.add(sel);
        selectors.push(sel);
      }
    }
    dynamicStyles = collectStyleFactsInBrowser(document, {
      targetSelectors: selectors.length > 0 ? selectors : undefined,
      maxTargets: 128,
      maxAncestors: 5,
      cache,
    });
  }

  // Enforce incremental JSON-escaped UTF-8 byte budget safely under 2 MiB BEFORE emitting
  // optional v2 columns so escaping expansion (e.g. control-char testIds) never trips wire decode.
  const wireBudget = createWireExtraBudget();
  wireBudget.charge(scopes);

  const budgetedWitnesses = wireBudget.trimArray(witnesses, 'paint', truncatedChannels);
  const budgetedButtonCorners =
    options.includeCoverage === true
      ? wireBudget.trimArray(buttonCorners, 'recall', truncatedChannels)
      : [];
  const budgetedRecallFacts =
    options.includeCoverage === true
      ? wireBudget.trimArray(recallFacts, 'recall', truncatedChannels)
      : [];
  const budgetedFrameSkips =
    options.includeCoverage === true
      ? wireBudget.trimArray(frameSkips, 'frames', truncatedChannels)
      : [];

  const projectedFacts = projectAtomFacts(
    capture.atoms,
    rootScopeId,
    budget,
    wireBudget.remaining(),
  );
  wireBudget.charge(projectedFacts.facts);
  const facts = projectedFacts.facts;
  if (budget.stringTruncated || projectedFacts.truncatedByBytes) {
    truncatedChannels.push('facts');
  }

  workspace = wireBudget.fitOptional(workspace, 'facts', truncatedChannels);
  styles = wireBudget.fitOptional(styles, 'facts', truncatedChannels);
  dynamicStyles = wireBudget.fitOptional(dynamicStyles, 'facts', truncatedChannels);

  const coverageExtras: WireV2CoverageExtras | undefined =
    options.includeCoverage === true
      ? {
          buttonCorners: budgetedButtonCorners,
          recallFacts: budgetedRecallFacts,
          modalScope,
          frameSkips: budgetedFrameSkips,
        }
      : undefined;

  return {
    wireVersion: 2,
    frameId,
    capture,
    scopes,
    facts,
    witnesses: budgetedWitnesses,
    ...(coverageExtras ? { coverage: coverageExtras } : {}),
    ...(workspace ? { workspace } : {}),
    ...(styles ? { styles } : {}),
    ...(dynamicStyles ? { dynamicStyles } : {}),
    budgets: {
      coverCandidates: budget.coverCandidates,
      coverRays: budget.coverRays,
      tokenRangeProbes: budget.tokenRangeProbes,
      truncated: truncatedChannels.length > 0,
      truncatedChannels: Array.from(new Set(truncatedChannels)),
    },
  };
}

export { createSharedCoverageBudget };
