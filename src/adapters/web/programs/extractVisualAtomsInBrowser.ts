import { createRequire } from 'node:module';
import type { ExtractorSignature } from '../extractor/wire/types.js';

const { load } = createRequire(import.meta.url)('../../../../scripts/link-browser.cjs');

export const extractVisualAtomsInBrowser: ExtractorSignature = load('extractVisualAtomsInBrowser');
