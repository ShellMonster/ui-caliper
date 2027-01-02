import type {
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../../core/advisories/types.js';
import type { VisualAtom } from '../../../../core/types/atom.js';
import type { BoxRect } from '../../../../core/types/bounds.js';
import type { Witness } from '../../../../core/types/paint.js';
import type { ObservationScope } from '../../../../core/types/scope.js';
import type { PageDomMeta } from '../../../../core/types/signals.js';
import type { TypographySample } from '../../../../core/types/typography.js';
import type {
  WireButtonCornerFact,
  WireCoverageBudgets,
  WireEnhancedRecallFact,
  WireFrameSkip,
  WireModalScope,
} from './coverage/decode.js';
import type { DynamicStyleFacts } from './dynamic/decode.js';

export interface DomExtractOptions {
  /** Only extract atoms visible within viewport & clipping scroll ancestors +/- overscanPx. Default: true */
  readonly viewportOnly?: boolean;
  /** Overscan margin around viewport (px). Default: 120 */
  readonly overscanPx?: number;
  /** Hard cap on atoms returned. Default: 1200 */
  readonly maxAtoms?: number;
  /** Hard cap on DOM nodes visited. Default: 15000 */
  readonly maxDomNodesVisited?: number;
  /** Maximum visible rows sampled per <tbody> / [role="rowgroup"] / virtual list container. Default: 20 */
  readonly maxRowsPerTable?: number;
  /** Optional custom CSS selectors recognized as cards (appended to built-in cross-framework heuristics). */
  readonly cardSelectors?: readonly string[];
  /** Optional custom CSS selectors recognized as card headers. */
  readonly headerSelectors?: readonly string[];
  /** Restrict DOM extraction strictly to this container subtree (isolates overlays/dropdowns/tab-panels from underlying page). */
  readonly rootSelector?: string;
  /** Exclude visible modal/drawer/listbox/menu overlays and force extraction from `<main>`/`<body>` (used for base layer isolation). Default: false */
  readonly excludeOverlays?: boolean;
  /** Extract dropdown/menu option items (`[role="option"]`, `[role="menuitem*"]`, clickable `li`) as controls with pill optical checks. Default: false */
  readonly includeOverlayOptions?: boolean;
  /** Collect WCAG 2.2 target-size candidates during the same bounded traversal. */
  readonly includeWebTargets?: boolean;
  // Optional single-walk extended channels (zero allocation & zero wire bytes when false/omitted):
  readonly frameId?: string;
  readonly scopeId?: string;
  readonly includeCoverage?: boolean;
  readonly includeWorkspace?: boolean;
  readonly includeStyles?: boolean;
  readonly includeDynamicStyles?: boolean;
  /** Ephemeral per-sweep session key enabling persistent WeakMap<Element, string> `domNodeId` across resizes. */
  readonly sweepSessionId?: string;
  /** Bounded canonical `LayoutSpec` scopes (`selector:...` / `testId:...`, cap 64) pre-resolved in a single read-only pass. */
  readonly declaredScopes?: readonly string[];
}

export interface SamplingEvidence {
  readonly samplingTruncated?: boolean;
  /** Reaching the cap does not prove that another atom exists. */
  readonly budgetReached: boolean;
  readonly stopReason: 'complete' | 'max-atoms' | 'max-dom-nodes' | 'max-visibility-nodes';
  readonly candidatesSampled: number;
  readonly probedOpticalAtomIds: readonly string[];
  readonly supplementalNodesVisited: number;
  readonly supplementalBudgetReached: boolean;
  readonly signalNodesIndexed: number;
  readonly textNodesScanned: number;
  readonly clipScanned: number;
}

export interface DomExtractStats extends SamplingEvidence {
  readonly domNodesVisited: number;
  readonly prunedSubtrees: number;
  readonly tableRowsSampled: number;
  readonly virtualItemsSampled: number;
  readonly extractTimeMs: number;
}

export interface WireCoverageExtras {
  readonly buttonCorners: readonly WireButtonCornerFact[];
  readonly recallFacts: readonly WireEnhancedRecallFact[];
  readonly modalScope: WireModalScope;
  readonly frameSkips: readonly WireFrameSkip[];
}

export interface DomExtractResult {
  readonly frameId: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly atoms: VisualAtom[];
  readonly stats: DomExtractStats;
  readonly pageMeta?: PageDomMeta;
  /** Viewport logical rects of opaque fixed/sticky overlays occluding optical candidates on this layer. */
  readonly opticalOcclusions?: readonly BoxRect[];
  readonly webTargets?: VisualAtom[];
  readonly webTargetsTruncated?: boolean;
  /** Present only when the pre-cull T1 budget stopped the scan. Probes include cached rays. */
  readonly webTargetBudget?: { readonly attempted: number; readonly probes: number };
  /** Sidecar typography samples collected in the same bounded traversal. */
  readonly typographySamples?: TypographySample[];
  readonly typographyTruncated?: boolean;
  // Present when extended single-walk channels are requested:
  readonly scopes?: readonly ObservationScope[];
  readonly witnesses?: readonly Witness[];
  readonly coverage?: WireCoverageExtras;
  readonly workspace?: StandardsWorkspaceFacts;
  readonly styles?: StandardsStyleFacts;
  readonly dynamicStyles?: DynamicStyleFacts;
  readonly budgets?: WireCoverageBudgets;
}

export interface DomExtractorFn {
  <T extends boolean>(
    options: DomExtractOptions & { readonly returnJsonString: T },
  ): T extends true ? string : DomExtractResult;
  (options: DomExtractOptions & { readonly returnJsonString?: false }): DomExtractResult;
  (
    options: DomExtractOptions & { readonly returnJsonString?: boolean },
  ): DomExtractResult | string;
  (options?: DomExtractOptions & { readonly returnJsonString?: false }): DomExtractResult;
}
