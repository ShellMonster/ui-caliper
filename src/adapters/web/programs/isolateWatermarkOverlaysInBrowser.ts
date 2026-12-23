import { createRequire } from 'node:module';
import type { IsolateWatermarkArgs, IsolateWatermarkResult } from '../shields/types.js';

const { load } = createRequire(import.meta.url)('../../../../scripts/link-browser.cjs');

export const isolateWatermarkOverlaysInBrowser: (
  args: IsolateWatermarkArgs,
) => IsolateWatermarkResult = load('isolateWatermarkOverlaysInBrowser');
