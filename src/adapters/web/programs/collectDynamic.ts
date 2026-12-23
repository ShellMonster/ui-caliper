import { createRequire } from 'node:module';
import type { DynamicCollectOptions, DynamicCollectResult } from '../extractor/wire/dynamic/decode.js';

const { load } = createRequire(import.meta.url)('../../../../scripts/link-browser.cjs');

export const collectDynamic: (options?: DynamicCollectOptions) => DynamicCollectResult =
  load('collectDynamic');
