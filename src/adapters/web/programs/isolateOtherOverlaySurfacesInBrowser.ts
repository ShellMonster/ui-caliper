import { createRequire } from 'node:module';
import type {
  IsolateOtherOverlaySurfacesArgs,
  IsolateOtherOverlaySurfacesResult,
} from '../shields/types.js';

const { load } = createRequire(import.meta.url)('../../../../scripts/link-browser.cjs');

export const isolateOtherOverlaySurfacesInBrowser: (
  args: IsolateOtherOverlaySurfacesArgs,
) => Promise<IsolateOtherOverlaySurfacesResult> = load('isolateOtherOverlaySurfacesInBrowser');
