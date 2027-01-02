import type { Page } from 'playwright';
import {
  MICRO_FONT_CSS,
  MICRO_FONT_FAMILY,
  MICRO_FONT_REFERENCE_SAMPLES,
} from './micro-font-data.js';

export interface DeterministicHtmlOptions {
  /** Extra CSS appended after the micro-font reset. */
  readonly extraCss?: string;
  /** Document title (default: 'Caliper Deterministic Fixture'). */
  readonly title?: string;
  /** Document lang attribute (default: 'en'). */
  readonly lang?: string;
  /** Document dir attribute (default: 'ltr'). */
  readonly dir?: 'ltr' | 'rtl';
  /** Skip the micro-font width sanity probe (default: false). */
  readonly skipFontProbe?: boolean;
}

export interface MicroFontMetricCheck {
  readonly loaded: boolean;
  readonly sampleWidths: Readonly<Record<keyof typeof MICRO_FONT_REFERENCE_SAMPLES, number>>;
  readonly spaceWidth: number;
  readonly nonDegenerate: boolean;
}

/**
 * Wraps an HTML body fragment (or injects `<style>` into an existing full HTML document)
 * with the offline inline `CaliperTestSans` `@font-face` and animation/transition freeze rules.
 */
export function buildDeterministicHtml(
  htmlOrBody: string,
  options: DeterministicHtmlOptions = {},
): string {
  const styleBlock = `<style data-caliper-micro-font="1">${MICRO_FONT_CSS}${options.extraCss ?? ''}</style>`;
  const trimmed = htmlOrBody.trim();
  if (/^<!doctype\s+html|^<html\b/i.test(trimmed)) {
    if (/<head\b[^>]*>/i.test(trimmed)) {
      return trimmed.replace(/<head\b([^>]*)>/i, `<head$1>${styleBlock}`);
    }
    return trimmed.replace(/<html\b([^>]*)>/i, `<html$1><head>${styleBlock}</head>`);
  }
  const title = options.title ?? 'Caliper Deterministic Fixture';
  const lang = options.lang ?? 'en';
  const dir = options.dir ?? 'ltr';
  return `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><title>${title}</title>${styleBlock}</head><body>${htmlOrBody}</body></html>`;
}

/**
 * Measures all reference glyph classes rendered with `CaliperTestSans` and verifies non-degenerate widths.
 */
export async function verifyMicroFontMetrics(page: Page): Promise<MicroFontMetricCheck> {
  return page.evaluate(
    ({ family, samples }) => {
      const loaded = document.fonts.check(`16px '${family}'`);
      const probeHost = document.createElement('div');
      probeHost.setAttribute('data-caliper-font-probe', '1');
      probeHost.style.cssText = [
        'position:fixed',
        'left:-9999px',
        'top:-9999px',
        'visibility:hidden',
        'pointer-events:none',
        `font:16px/20px '${family}'`,
        'white-space:pre',
        'font-kerning:none',
      ].join(';');
      document.body.appendChild(probeHost);

      try {
        const span = document.createElement('span');
        probeHost.appendChild(span);
        span.textContent = '    ';
        const spaceWidth = Math.round((span.getBoundingClientRect().width / 4) * 100) / 100;
        const sampleWidths = {} as Record<keyof typeof samples, number>;
        for (const key of Object.keys(samples) as Array<keyof typeof samples>) {
          span.textContent = samples[key];
          sampleWidths[key] = Math.round(span.getBoundingClientRect().width * 100) / 100;
        }
        const allPositive = Object.values(sampleWidths).every(
          (w) => Number.isFinite(w) && w > spaceWidth * 2,
        );
        return {
          loaded,
          sampleWidths,
          spaceWidth,
          nonDegenerate: loaded && allPositive && sampleWidths.cjk > sampleWidths.upperFlatTop,
        };
      } finally {
        probeHost.remove();
      }
    },
    { family: MICRO_FONT_FAMILY, samples: MICRO_FONT_REFERENCE_SAMPLES },
  );
}

/**
 * Loads deterministic HTML into `page` without arbitrary timer sleeps:
 *   1. Injects offline `CaliperTestSans` `@font-face` + animation/caret freeze
 *   2. Awaits `document.fonts.ready` and explicit font load
 *   3. Awaits all `<img>` decode completions
 *   4. Awaits two consecutive `requestAnimationFrame` ticks with stable root geometry
 *   5. Verifies `CaliperTestSans` reference text widths are non-degenerate
 */
export async function setDeterministicHtml(
  page: Page,
  htmlOrBody: string,
  options: DeterministicHtmlOptions = {},
): Promise<MicroFontMetricCheck | undefined> {
  const doc = buildDeterministicHtml(htmlOrBody, options);
  await page.setContent(doc, { waitUntil: 'domcontentloaded' });

  await page.evaluate(async (family) => {
    await document.fonts.ready;
    try {
      await document.fonts.load(`16px '${family}'`);
    } catch {
      // Fallback: font already loaded by @font-face
    }
    const imgs = Array.from(document.images);
    await Promise.all(
      imgs.map((img) => {
        if (img.complete) {
          if (img.naturalWidth > 0 && typeof img.decode === 'function') {
            return img.decode().catch(() => {});
          }
          return Promise.resolve();
        }
        return new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true });
          img.addEventListener('error', () => resolve(), { once: true });
        });
      }),
    );

    const docEl = document.documentElement;
    const b = document.body;
    let prev = `${docEl.scrollWidth}:${docEl.scrollHeight}:${b ? b.scrollWidth : 0}:${b ? b.scrollHeight : 0}`;
    for (let i = 0; i < 4; i++) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const cur = `${docEl.scrollWidth}:${docEl.scrollHeight}:${b ? b.scrollWidth : 0}:${b ? b.scrollHeight : 0}`;
      if (cur === prev) break;
      prev = cur;
    }
  }, MICRO_FONT_FAMILY);

  if (options.skipFontProbe) return undefined;

  const check = await verifyMicroFontMetrics(page);
  if (!check.nonDegenerate) {
    throw new Error(
      `Deterministic micro-font '${MICRO_FONT_FAMILY}' failed verification: ${JSON.stringify(check)}`,
    );
  }
  return check;
}
