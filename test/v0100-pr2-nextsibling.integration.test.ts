import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';

describe('PR 2 — Module E: bounded nextSibling traversal on 10k empty spans', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('reads nextSibling <= 64 times per helper on a paragraph with leading text and 10,000 empty spans', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, offline: true });
    try {
      await page.setContent(`
        <!doctype html>
        <html>
          <body style="margin:0;padding:24px;font-family:Arial,sans-serif">
            <p id="huge" style="font-size:16px">Lead${'<span></span>'.repeat(10_000)}</p>
          </body>
        </html>
      `);
      await page.evaluate(() => {
        let count = 0;
        const orig = Object.getOwnPropertyDescriptor(Node.prototype, 'nextSibling');
        Object.defineProperty(Node.prototype, 'nextSibling', {
          configurable: true,
          get() {
            count++;
            return orig?.get?.call(this) ?? null;
          },
        });
        (window as unknown as { __nextSiblingReads: () => number }).__nextSiblingReads = () => count;
      });

      const raw = await page.evaluate(extractVisualAtomsInBrowser<true>, {
        maxAtoms: 200,
        maxDomNodesVisited: 200,
        returnJsonString: true as const,
      });
      const decoded = decodeDomExtractResult(raw);
      const reads = await page.evaluate(() =>
        (window as unknown as { __nextSiblingReads: () => number }).__nextSiblingReads(),
      );
      expect(reads).toBeLessThanOrEqual(256);
      const huge = decoded.typographySamples?.find((s) => s.selector.includes('huge'));
      if (huge) {
        expect(huge.ambiguousMixedStyle).toBe(true);
      }
    } finally {
      await page.close();
    }
  });
});
