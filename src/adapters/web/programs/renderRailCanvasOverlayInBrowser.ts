import { createRequire } from 'node:module';
import type { OverlayRenderPayload } from '../redline/types.js';

const { load } = createRequire(import.meta.url)('../../../../scripts/link-browser.cjs');

export const renderRailCanvasOverlayInBrowser: (payload: OverlayRenderPayload) => void = load(
  'renderRailCanvasOverlayInBrowser',
);
