import type { JSHandle, Page } from 'playwright';
import { VALID_LAYER_KINDS } from '../../../core/types/base.js';
import type { BoxRect } from '../../../core/types/bounds.js';
import { array, boolean, box, finite, oneOf, record, string } from '../extractor/wire/record.js';
import { runLayerBrowserProbe } from '../programs/runLayerBrowserProbe.js';
import type {
  DiscoveredInitialOverlay,
  DiscoveredLayerTrigger,
  LayerProbeCommand,
  LayerStateSnapshot,
  LocatedLayerSurface,
  TabProbe,
} from './types.js';

export type NodeLayerProbeCommand =
  | Exclude<LayerProbeCommand, { readonly op: 'read-state' }>
  | {
      readonly op: 'read-state';
      readonly explicit: readonly string[];
      readonly tabTrigger?: string;
      readonly probe?: JSHandle<TabProbe>;
    };

export interface LayerProbeResultMap {
  readonly 'discover-initial-overlays': DiscoveredInitialOverlay[];
  readonly 'discover-safe-triggers': DiscoveredLayerTrigger[];
  readonly 'mark-preexisting': { readonly triggerRect?: BoxRect };
  readonly 'locate-surface': LocatedLayerSurface;
  readonly 'read-state': LayerStateSnapshot;
  readonly 'is-surface-visible': boolean;
  readonly cleanup: void;
}

const layerKindCheck = oneOf(...VALID_LAYER_KINDS);

const initialOverlayCheck = record(
  {
    selector: string,
    surfaceRect: box,
    kind: layerKindCheck,
    label: string,
  },
  {
    zIndex: finite,
  },
);

const initialOverlaysCheck = array(initialOverlayCheck, 64);

const safeTriggerCheck = record({
  clickSelector: string,
  displaySelector: string,
  visitKey: string,
  label: string,
  kind: layerKindCheck,
  triggerRect: box,
});

const safeTriggersCheck = array(safeTriggerCheck, 128);

const markPreexistingCheck = record({}, { triggerRect: box });

const locatedSurfaceCheck = record(
  { found: boolean },
  {
    surfaceSelector: string,
    surfaceRect: box,
    triggerRect: box,
    zIndex: finite,
    detectedKind: layerKindCheck,
    alignedWithTriggerItem: boolean,
  },
);

const layerStateCheck = record({
  url: string,
  selection: string,
  ambiguous: boolean,
  controls: string,
  surfaces: string,
  canRestore: boolean,
  triggerFocused: boolean,
});

export function validateLayerProbeResult<Op extends NodeLayerProbeCommand['op']>(
  op: Op,
  raw: unknown,
): LayerProbeResultMap[Op] {
  switch (op) {
    case 'discover-initial-overlays':
      if (!initialOverlaysCheck(raw, 'layerProbe.discoverInitialOverlays')) {
        throw new TypeError('Invalid layerProbe discover-initial-overlays result');
      }
      return raw as LayerProbeResultMap[Op];
    case 'discover-safe-triggers':
      if (!safeTriggersCheck(raw, 'layerProbe.discoverSafeTriggers')) {
        throw new TypeError('Invalid layerProbe discover-safe-triggers result');
      }
      return raw as LayerProbeResultMap[Op];
    case 'mark-preexisting':
      if (!markPreexistingCheck(raw, 'layerProbe.markPreexisting')) {
        throw new TypeError('Invalid layerProbe mark-preexisting result');
      }
      return raw as LayerProbeResultMap[Op];
    case 'locate-surface': {
      if (!locatedSurfaceCheck(raw, 'layerProbe.locateSurface')) {
        throw new TypeError('Invalid layerProbe locate-surface result');
      }
      const located = raw as LocatedLayerSurface;
      if (located.found) {
        if (
          typeof located.surfaceSelector !== 'string' ||
          located.surfaceSelector.trim().length === 0 ||
          located.surfaceRect === undefined
        ) {
          throw new TypeError(
            'Invalid layerProbe locate-surface result: found requires non-empty surfaceSelector and surfaceRect',
          );
        }
      }
      return located as LayerProbeResultMap[Op];
    }
    case 'read-state':
      if (!layerStateCheck(raw, 'layerProbe.readState')) {
        throw new TypeError('Invalid layerProbe read-state result');
      }
      return raw as LayerProbeResultMap[Op];
    case 'is-surface-visible':
      if (typeof raw !== 'boolean') {
        throw new TypeError('Invalid layerProbe is-surface-visible result');
      }
      return raw as LayerProbeResultMap[Op];
    case 'cleanup':
      if (raw !== undefined) {
        throw new TypeError('Invalid layerProbe cleanup result');
      }
      return undefined as LayerProbeResultMap[Op];
  }
}

export async function evalLayerProbe<Cmd extends NodeLayerProbeCommand>(
  page: Page,
  cmd: Cmd,
): Promise<LayerProbeResultMap[Cmd['op']]> {
  // Playwright unwraps nested JSHandles inside plain object arguments automatically.
  const raw: unknown = await page.evaluate(runLayerBrowserProbe as (arg: unknown) => unknown, cmd);
  return validateLayerProbeResult<Cmd['op']>(cmd.op, raw);
}
