import { createRequire } from 'node:module';
import type { IsolateWatermarkArgs } from '../shields/types.js';

const { load } = createRequire(import.meta.url)('../../../../scripts/link-browser.cjs');

export const restoreWatermarkOverlaysInBrowser: (args: IsolateWatermarkArgs) => void = load(
  'restoreWatermarkOverlaysInBrowser',
);
