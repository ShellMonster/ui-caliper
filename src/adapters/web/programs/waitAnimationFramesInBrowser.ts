import { createRequire } from 'node:module';

const { load } = createRequire(import.meta.url)('../../../../scripts/link-browser.cjs');

export const waitAnimationFramesInBrowser: (args: {
  readonly frames: number;
  readonly settleTransitionsMs?: number;
}) => Promise<void> = load('waitAnimationFramesInBrowser');
