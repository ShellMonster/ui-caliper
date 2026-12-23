import { createRequire } from 'node:module';

const { load } = createRequire(import.meta.url)('../../../../scripts/link-browser.cjs');

export const clearRailCanvasOverlayInBrowser: (args?: Record<string, never>) => void = load(
  'clearRailCanvasOverlayInBrowser',
);
