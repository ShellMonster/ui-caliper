import type { LayerKind } from '../../../core/types/base.js';
import type { BoxRect } from '../../../core/types/bounds.js';

export interface DiscoveredInitialOverlay {
  readonly selector: string;
  readonly surfaceRect: BoxRect;
  readonly zIndex?: number;
  readonly kind: LayerKind;
  readonly label: string;
}

export interface DiscoveredLayerTrigger {
  readonly clickSelector: string;
  readonly displaySelector: string;
  readonly visitKey: string;
  readonly label: string;
  readonly kind: LayerKind;
  readonly triggerRect: BoxRect;
}

export interface LocatedLayerSurface {
  readonly found: boolean;
  readonly surfaceSelector?: string;
  readonly surfaceRect?: BoxRect;
  readonly triggerRect?: BoxRect;
  readonly zIndex?: number;
  readonly detectedKind?: LayerKind;
  readonly alignedWithTriggerItem?: boolean;
}

// Kept in the current document by a Playwright handle. Cloned attributes and
// changes in traversal order cannot transfer a group's identity to another node.
export interface TabProbe {
  nodes?: Map<Element, number>;
  original?: {
    group: Element;
    key: string;
    tab: Element;
    trigger: Element;
    tabKey: string;
    triggerKey: string;
  };
  restoreTarget?: Element;
}

export interface LayerStateSnapshot {
  readonly url: string;
  readonly selection: string;
  readonly ambiguous: boolean;
  readonly controls: string;
  readonly surfaces: string;
  readonly canRestore: boolean;
  readonly triggerFocused: boolean;
}

export type LayerProbeCommand =
  | {
      readonly op: 'discover-initial-overlays';
      readonly maxOverlays: number;
      readonly recheck?: DiscoveredInitialOverlay;
    }
  | {
      readonly op: 'discover-safe-triggers';
      readonly maxTriggers: number;
      readonly scopeSelector?: string | null;
      readonly excludeSelectors: readonly string[];
      readonly alreadyVisitedKeys: readonly string[];
      readonly uidPrefix: string;
    }
  | {
      readonly op: 'mark-preexisting';
      readonly triggerSelector: string;
      readonly depth: number;
    }
  | {
      readonly op: 'locate-surface';
      readonly triggerSelector: string;
      readonly explicitSurfaceSelector?: string;
      readonly expectedKind: LayerKind;
      readonly depth: number;
    }
  | {
      readonly op: 'read-state';
      readonly explicit: readonly string[];
      readonly tabTrigger?: string;
      readonly probe?: TabProbe;
    }
  | {
      readonly op: 'is-surface-visible';
      readonly surfaceSelector: string;
    }
  | {
      readonly op: 'cleanup';
      readonly depth?: number;
      readonly clearAll?: boolean;
    };
