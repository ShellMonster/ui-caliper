import type { LayerProbeCommand } from '../types.js';
import { discoverInitialOverlays } from './initial.js';
import {
  cleanupLayerProbeState,
  isSurfaceCurrentlyVisible,
  locateOpenedSurface,
  markPreexistingSurfaces,
} from './locate.js';
import { readLayerState } from './state.js';
import { discoverSafeTriggers } from './triggers.js';

/**
 * Single-entry browser probe for multi-layer exploration, linked into one closed
 * function by `scripts/link-browser.cjs`.
 */
export function runLayerBrowserProbe(cmd: LayerProbeCommand): unknown {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  switch (cmd.op) {
    case 'discover-initial-overlays':
      return discoverInitialOverlays(cmd, vw, vh);
    case 'discover-safe-triggers':
      return discoverSafeTriggers(cmd, vw, vh);
    case 'mark-preexisting':
      return markPreexistingSurfaces(cmd, vw);
    case 'locate-surface':
      return locateOpenedSurface(cmd, vw, vh);
    case 'read-state':
      return readLayerState(cmd);
    case 'is-surface-visible':
      return isSurfaceCurrentlyVisible(cmd);
    case 'cleanup':
      return cleanupLayerProbeState(cmd);
  }
}
