import type {
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../../core/advisories/types.js';
import type { VisualAtom } from '../../../../core/types/atom.js';
import type { BoxRect } from '../../../../core/types/bounds.js';
import type { AtomFact } from '../../../../core/types/observation.js';
import type { Witness } from '../../../../core/types/paint.js';
import type { ObservationScope } from '../../../../core/types/scope.js';
import type { PageDomMeta } from '../../../../core/types/signals.js';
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

export interface DomExtractResult {
  readonly webTargets?: VisualAtom[];
  readonly webTargetsTruncated?: boolean;
  /** Present only when the pre-cull T1 budget stopped the scan. Probes include cached rays. */
  readonly webTargetBudget?: { readonly attempted: number; readonly probes: number };
  readonly viewport: { readonly width: number; readonly height: number };
  readonly atoms: VisualAtom[];
  readonly pageMeta?: PageDomMeta;
  /** Viewport logical rects of opaque fixed/sticky overlays occluding optical candidates on this layer. */
  readonly opticalOcclusions?: readonly BoxRect[];
  readonly stats: {
    readonly domNodesVisited: number;
    readonly prunedSubtrees: number;
    readonly tableRowsSampled: number;
    readonly virtualItemsSampled: number;
    readonly extractTimeMs: number;
  } & (SamplingEvidence | { readonly [K in keyof SamplingEvidence]?: never });
}

export type CurrentDomExtractResult = DomExtractResult & { readonly stats: SamplingEvidence };

/** Transport is opt-in at the evaluate boundary. Scanner options keep their object result. */
export interface ExtractVisualAtomsOptions extends DomExtractOptions {
  readonly includeWebTargets?: boolean;
  readonly returnJsonString?: boolean;
}

/** Controlled internal v2 extraction options (0.8.3 / 0.8.4 unified single-walk capture). */
export interface ExtractVisualAtomsV2Options extends ExtractVisualAtomsOptions {
  readonly wireVersion: 2;
  readonly frameId?: string;
  readonly scopeId?: string;
  readonly includeCoverage?: boolean;
  readonly includeWorkspace?: boolean;
  readonly includeStyles?: boolean;
  readonly includeDynamicStyles?: boolean;
}

export interface WireV2CoverageExtras {
  readonly buttonCorners: readonly WireButtonCornerFact[];
  readonly recallFacts: readonly WireEnhancedRecallFact[];
  readonly modalScope: WireModalScope;
  readonly frameSkips: readonly WireFrameSkip[];
}

export interface WireV2DomExtractResult {
  readonly wireVersion: 2;
  readonly frameId: string;
  readonly capture: CurrentDomExtractResult;
  readonly scopes: readonly ObservationScope[];
  readonly facts: readonly AtomFact[];
  readonly witnesses: readonly Witness[];
  readonly coverage?: WireV2CoverageExtras;
  readonly workspace?: StandardsWorkspaceFacts;
  readonly styles?: StandardsStyleFacts;
  readonly dynamicStyles?: DynamicStyleFacts;
  readonly budgets: WireCoverageBudgets;
}

export type ExtractedVisualAtomsResult = DomExtractResult;

/**
 * Exact legacy 0.8.1 overloads preserved (`<false>` -> `CurrentDomExtractResult`, `<true>` -> `string`)
 * + narrowed v2 overloads (`<false, 2>` -> `WireV2DomExtractResult`, `<true, 2>` -> `string`, and direct calls).
 */
export interface ExtractorSignature {
  <T extends boolean, W extends 1 | 2 = 1>(
    options: (W extends 2
      ? ExtractVisualAtomsV2Options
      : ExtractVisualAtomsOptions & { readonly wireVersion?: 1 }) & {
      readonly returnJsonString: T;
    },
  ): T extends true ? string : W extends 2 ? WireV2DomExtractResult : CurrentDomExtractResult;
  (
    options: ExtractVisualAtomsV2Options & { readonly returnJsonString: true },
  ): string;
  (
    options: ExtractVisualAtomsV2Options & { readonly returnJsonString?: false },
  ): WireV2DomExtractResult;
  (
    options: DomExtractOptions & { readonly wireVersion?: 1; readonly returnJsonString?: false },
  ): CurrentDomExtractResult;
  (
    options: ExtractVisualAtomsOptions & { readonly wireVersion?: 1 },
  ): CurrentDomExtractResult | string;
  (
    options?: DomExtractOptions & { readonly wireVersion?: 1; readonly returnJsonString?: false },
  ): CurrentDomExtractResult;
}
