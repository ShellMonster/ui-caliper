import { createRequire } from 'node:module';
import type { DomExtractorFn } from '../extractor/wire/types.js';

const { load } = createRequire(import.meta.url)('../../../../scripts/link-browser.cjs');

export const extractVisualAtomsInBrowser: DomExtractorFn = load('extractVisualAtomsInBrowser');
