import { createRequire } from 'node:module';
import type { LayerProbeCommand } from '../layer-probe/types.js';

const { load } = createRequire(import.meta.url)('../../../../scripts/link-browser.cjs');

export const runLayerBrowserProbe: (cmd: LayerProbeCommand) => unknown = load('runLayerBrowserProbe');
