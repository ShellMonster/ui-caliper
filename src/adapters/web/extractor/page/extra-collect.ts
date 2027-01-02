import type {
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../../core/advisories/types.js';
import type { Witness } from '../../../../core/types/paint.js';
import type { ObservationScope } from '../../../../core/types/scope.js';
import type { ElementReadCache } from '../../page-shared/rect-style.js';
import type { DynamicStyleFacts } from '../wire/dynamic/decode.js';
import {
  MAX_COVERAGE_DOM_NODES,
  MAX_DIRECT_CHILD_SCAN,
  MAX_STYLE_ANCESTORS,
  MAX_STYLE_TARGETS,
  MAX_WIRE_ID_LEN,
  WORKSPACE_MAX_NODES,
} from '../wire/limits.js';
import type {
  DomExtractOptions,
  DomExtractResult,
  WireCoverageExtras,
} from '../wire/types.js';
import type { ExtractorContext } from './context.js';
import type { ResolvedScopeIndex } from './scopes.js';
import type { FrameSkipRecord } from './coverage/frames.js';
import {
  buildRootScope,
  collectCoverageAcrossScopes,
} from './coverage/index.js';
import {
  detectModalOverlayRoot,
  type ButtonCornerFact,
  type EnhancedRecallFact,
  type ModalScopeResult,
} from './coverage/recall.js';
import {
  createSharedCoverageBudget,
  safeLower,
  type ScopeDomIndex,
  type SharedCoverageBudget,
} from './coverage/safe-proto.js';
import { collectStyleFactsInBrowser } from './dynamic/style.js';
import type { BoundedTreeSnapshot } from './standards/bounds.js';
import { collectStyleTelemetry } from './standards/telemetry.js';
import {
  collectWorkspaceFacts,
  type StandardsWorkspaceWireFacts,
} from './standards/workspace.js';
import { createWireExtraBudget } from './wire-budget.js';

export { buildRootScope, createSharedCoverageBudget };

export interface ExtraDomCollector {
  readonly recordElement: (el: Element) => void;
  readonly recordSurface: (el: Element) => void;
  readonly recordIframe: (el: HTMLIFrameElement) => void;
  readonly markTruncated: () => void;
  readonly toScopeDomIndex: () => ScopeDomIndex;
  readonly toWorkspaceSnapshot: () => BoundedTreeSnapshot;
}

export function createExtraDomCollector(
  budget: SharedCoverageBudget,
  includeCoverage: boolean,
  includeWorkspace: boolean,
  maxDomNodesBudget: number = MAX_COVERAGE_DOM_NODES,
): ExtraDomCollector {
  const maxCoverageNodes = Math.max(
    1,
    Math.min(MAX_COVERAGE_DOM_NODES, Math.floor(maxDomNodesBudget)),
  );
  const maxWorkspaceNodes = Math.max(
    1,
    Math.min(WORKSPACE_MAX_NODES, Math.floor(maxDomNodesBudget)),
  );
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
      if (!includeCoverage && !includeWorkspace) return;
      if (seen.has(el)) return;
      seen.add(el);
      if (includeWorkspace && safeLower(el.tagName) === 'svg') {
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
          surfaces.push(el);
        } else {
          coverageTruncated = true;
        }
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

function clampWireId(raw: string, onTruncate?: () => void): string {
  if (raw.length <= MAX_WIRE_ID_LEN) return raw;
  onTruncate?.();
  return raw.slice(0, MAX_WIRE_ID_LEN);
}

export function attachEmptyExtendedChannels(
  options: DomExtractOptions,
  base: DomExtractResult,
): DomExtractResult {
  const scopeId = clampWireId(
    typeof options.scopeId === 'string' && options.scopeId.length > 0 ? options.scopeId : 'doc:0',
  );
  const rootScope = buildRootScope(base.viewport.width, base.viewport.height, scopeId);
  return {
    ...base,
    scopes: [rootScope],
    witnesses: [],
    ...(options.includeCoverage === true
      ? {
          coverage: {
            buttonCorners: [],
            recallFacts: [],
            modalScope: { scopedToModal: false, modalKind: 'none', hasBackdrop: false },
            frameSkips: [],
          },
        }
      : {}),
    ...(options.includeWorkspace === true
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

export function attachExtendedChannelsFromUnifiedWalk(params: {
  readonly ctx: ExtractorContext;
  readonly options: DomExtractOptions;
  readonly result: DomExtractResult;
  readonly collector: ExtraDomCollector;
  readonly budget: SharedCoverageBudget;
  readonly modalScope: ModalScopeResult;
  readonly atomByElement?: WeakMap<
    Element,
    {
      readonly id: string;
      readonly selector: string;
      readonly testId?: string;
      readonly regionId?: string;
    }
  >;
  readonly scopeIndex?: ResolvedScopeIndex;
}): DomExtractResult {
  const { ctx, options, result, collector, budget, modalScope, atomByElement, scopeIndex } = params;
  if (ctx.frameIdTruncated) {
    budget.stringTruncated = true;
  }
  const rawScopeId =
    typeof options.scopeId === 'string' && options.scopeId.length > 0 ? options.scopeId : 'doc:0';
  const rootScopeId = clampWireId(rawScopeId, () => {
    budget.stringTruncated = true;
  });
  const rootScope = buildRootScope(ctx.vw, ctx.vh, rootScopeId);
  const cache: ElementReadCache = { getRect: ctx.getRect, getStyle: ctx.getStyle };
  const maxCoverageNodes = Math.max(
    1,
    Math.min(MAX_COVERAGE_DOM_NODES, Math.floor(ctx.maxDomNodesVisited)),
  );

  let scopes: ObservationScope[] = [rootScope];
  let witnesses: Witness[] = [];
  let buttonCorners: ButtonCornerFact[] = [];
  let recallFacts: EnhancedRecallFact[] = [];
  let frameSkips: FrameSkipRecord[] = [];
  const truncatedChannels: string[] = [];

  if (options.includeCoverage === true) {
    const collected = collectCoverageAcrossScopes({
      rootScopeEl: ctx.rootScope,
      doc: document,
      win: window,
      vw: ctx.vw,
      vh: ctx.vh,
      rootScope,
      frameId: ctx.frameId,
      cache,
      budget,
      maxCoverageNodes,
      prebuiltRootIndex: collector.toScopeDomIndex(),
    });
    scopes = collected.scopes;
    witnesses = collected.witnesses;
    buttonCorners = collected.buttonCorners;
    recallFacts = collected.recallFacts;
    frameSkips = collected.frameSkips;
    truncatedChannels.push(...collected.truncatedChannels);
  }

  const maxWorkspaceNodes = Math.max(
    1,
    Math.min(WORKSPACE_MAX_NODES, Math.floor(ctx.maxDomNodesVisited)),
  );
  const sharedSnapshot =
    options.includeWorkspace === true || options.includeStyles === true
      ? collector.toWorkspaceSnapshot()
      : undefined;

  let workspace: StandardsWorkspaceWireFacts | undefined;
  if (options.includeWorkspace === true && sharedSnapshot) {
    workspace = collectWorkspaceFacts(ctx.rootScope, {
      maxNodes: maxWorkspaceNodes,
      cache,
      snapshot: sharedSnapshot,
      getScopeTokens: scopeIndex?.getScopeTokensForElement,
    });
  }

  let styles: StandardsStyleFacts | undefined;
  if (options.includeStyles === true && sharedSnapshot) {
    styles = collectStyleTelemetry(ctx.rootScope, {
      maxNodes: maxWorkspaceNodes,
      cache,
      snapshot: sharedSnapshot,
      atomByElement,
      getScopeTokens: scopeIndex?.getScopeTokensForElement,
    });
  }

  let dynamicStyles: DynamicStyleFacts | undefined;
  if (options.includeDynamicStyles === true) {
    const selectors: string[] = [];
    const seenSel = new Set<string>();
    const addSel = (sel: string | undefined): void => {
      if (sel && selectors.length < MAX_STYLE_TARGETS && !seenSel.has(sel)) {
        seenSel.add(sel);
        selectors.push(sel);
      }
    };
    // Prioritize DOM-level pageMeta offenders (images, container overflows, horizontal overflow,
    // occluded controls) which are often not included in result.atoms.
    const pm = result.pageMeta;
    if (pm) {
      addSel(pm.horizontalOverflowSelector);
      for (const img of pm.distortedImages ?? []) addSel(img.selector);
      for (const ov of pm.containerOverflows ?? []) {
        addSel(ov.offenderSelector);
        addSel(ov.containerSelector);
      }
      for (const occ of pm.occludedControls ?? []) addSel(occ.occludedSelector);
    }
    for (let i = 0; i < result.atoms.length && selectors.length < MAX_STYLE_TARGETS; i++) {
      addSel(result.atoms[i].selector);
    }
    dynamicStyles = collectStyleFactsInBrowser(document, {
      targetSelectors: selectors.length > 0 ? selectors : undefined,
      maxTargets: MAX_STYLE_TARGETS,
      maxAncestors: MAX_STYLE_ANCESTORS,
      cache,
    });
  }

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

  if (budget.stringTruncated) {
    truncatedChannels.push('facts');
  }

  workspace = wireBudget.fitOptional(workspace, 'facts', truncatedChannels);
  styles = wireBudget.fitOptional(styles, 'facts', truncatedChannels);
  dynamicStyles = wireBudget.fitOptional(dynamicStyles, 'facts', truncatedChannels);

  const coverageExtras: WireCoverageExtras | undefined =
    options.includeCoverage === true
      ? {
          buttonCorners: budgetedButtonCorners,
          recallFacts: budgetedRecallFacts,
          modalScope,
          frameSkips: budgetedFrameSkips,
        }
      : undefined;

  return {
    ...result,
    scopes,
    witnesses: budgetedWitnesses,
    ...(coverageExtras ? { coverage: coverageExtras } : {}),
    ...(workspace ? { workspace: workspace as unknown as StandardsWorkspaceFacts } : {}),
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
