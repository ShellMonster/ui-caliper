import type { Page } from 'playwright';
import { runLayerBrowserProbe } from '../programs/runLayerBrowserProbe.js';
import type { LayerProbeCommand } from './types.js';

export function evalLayerProbe<T>(page: Page, cmd: LayerProbeCommand): Promise<T> {
  return page.evaluate(runLayerBrowserProbe as (arg: unknown) => T, cmd as unknown);
}
