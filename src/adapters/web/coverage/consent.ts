import type { Page } from 'playwright';
import type { BoxRect } from '../../../core/types/bounds.js';

export type ConsentMode = 'isolate' | 'dismiss';

export interface ConsentBannerSurface {
  readonly selector: string;
  readonly rect: BoxRect;
  readonly isBlocking: boolean;
}

export interface ConsentHandlingResult {
  readonly mode: ConsentMode;
  readonly detected: boolean;
  readonly dismissed: boolean;
  readonly navGuardTripped: boolean;
  readonly isolationRects: readonly BoxRect[];
  readonly bannerSelector?: string;
  readonly actionTaken: 'none' | 'isolated' | 'dismissed-reject' | 'aborted-ambiguous' | 'aborted-nav-guard';
}

/**
 * Handles consent banners cleanly according to `mode`:
 * - `'isolate'` (DEFAULT): zero clicks! Detects visible consent surfaces and returns their
 *   bounding rects as isolation masks so base content is evaluated without banner interference.
 * - `'dismiss'`: explicit read-only reject-only safe clicker on owned pages ONLY.
 *   Only clicks a uniquely matched same-origin "reject all / essential only / decline" button
 *   (NEVER accept, NEVER generic close, NEVER links/navigation, NEVER CAPTCHA/bot challenge),
 *   and verifies URL origin+pathname did not navigate away.
 */
export async function handleConsentSurface(
  page: Page,
  options: {
    readonly mode?: ConsentMode;
    readonly ownedPage?: boolean;
    readonly timeoutMs?: number;
  } = {},
): Promise<ConsentHandlingResult> {
  const mode: ConsentMode = options.mode ?? 'isolate';
  const ownedPage = options.ownedPage ?? true;

  // Step 1: Pure read-only detection of consent banner surfaces and candidate reject buttons.
  const scan = await page.evaluate(() => {
    const CONSENT_RE =
      /(?:cookie|cookies|privacy|consent|gdpr|ccpa|隐私|同意|使用\s*cookie)/i;
    const REJECT_BTN_RE =
      /^(?:reject all|decline all|decline|reject|essential only|only necessary|necessary only|use necessary cookies only|refuse|deny|全部拒绝|仅必要|拒绝)$/i;
    const DANGEROUS_RE =
      /(?:accept|agree|allow|continue|ok|got it|confirm|submit|buy|delete|captcha|human|同意|接受|允许)/i;

    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    const banners: Array<{
      selector: string;
      rect: { left: number; top: number; right: number; bottom: number; width: number; height: number; midX: number; midY: number };
      isBlocking: boolean;
      rejectSelectors: string[];
    }> = [];

    const makeSelector = (el: Element): string => {
      if (el.id) return `#${CSS.escape(el.id)}`;
      const testId = el.getAttribute('data-testid');
      if (testId) return `[data-testid="${testId.replace(/"/g, '\\"')}"]`;
      const parts: string[] = [];
      let cur: Element | null = el;
      let hops = 0;
      while (cur && cur !== document.body && hops < 4) {
        hops++;
        const tag = cur.tagName.toLowerCase();
        const p: Element | null = cur.parentElement;
        if (!p) {
          parts.unshift(tag);
          break;
        }
        let idx = 0;
        let same = 0;
        for (let i = 0; i < p.children.length; i++) {
          if (p.children[i].tagName === cur.tagName) {
            same++;
            if (p.children[i] === cur) idx = same;
          }
        }
        parts.unshift(same > 1 ? `${tag}:nth-of-type(${idx})` : tag);
        cur = p;
      }
      return parts.join(' > ') || el.tagName.toLowerCase();
    };

    const nodes = document.querySelectorAll(
      '[role="dialog"], [role="alertdialog"], [role="region"], aside, section, div, footer',
    );
    const limit = Math.min(nodes.length, 300);

    for (let i = 0; i < limit; i++) {
      const el = nodes[i];
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (cs.position !== 'fixed' && cs.position !== 'sticky' && el.getAttribute('role') !== 'dialog') {
        continue;
      }
      const r = el.getBoundingClientRect();
      if (r.width < 180 || r.height < 40) continue;
      if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue;

      const text = (el.textContent ?? '').trim().slice(0, 600);
      if (!CONSENT_RE.test(text)) continue;

      const rejectSelectors: string[] = [];
      const buttons = el.querySelectorAll('button, [role="button"]');
      for (let j = 0; j < buttons.length && j < 16; j++) {
        const btn = buttons[j];
        if (btn.tagName === 'A' || btn.hasAttribute('href')) continue;
        if (btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true') continue;
        const bs = window.getComputedStyle(btn);
        if (bs.display === 'none' || bs.visibility === 'hidden') continue;
        const label = (btn.textContent ?? '').trim().replace(/\s+/g, ' ');
        if (REJECT_BTN_RE.test(label) && !DANGEROUS_RE.test(label)) {
          rejectSelectors.push(makeSelector(btn));
        }
      }

      const l = Math.round(r.left * 100) / 100;
      const t = Math.round(r.top * 100) / 100;
      const ri = Math.round(r.right * 100) / 100;
      const b = Math.round(r.bottom * 100) / 100;
      const w = Math.round(r.width * 100) / 100;
      const h = Math.round(r.height * 100) / 100;

      banners.push({
        selector: makeSelector(el),
        rect: {
          left: l,
          top: t,
          right: ri,
          bottom: b,
          width: w,
          height: h,
          midX: Math.round((l + w / 2) * 100) / 100,
          midY: Math.round((t + h / 2) * 100) / 100,
        },
        isBlocking: w >= vw * 0.5 && h >= vh * 0.4,
        rejectSelectors,
      });
      if (banners.length >= 4) break;
    }

    return { banners };
  });

  if (scan.banners.length === 0) {
    return {
      mode,
      detected: false,
      dismissed: false,
      navGuardTripped: false,
      isolationRects: [],
      actionTaken: 'none',
    };
  }

  const primary = scan.banners[0];
  const isolationRects = scan.banners.map((b) => b.rect);

  if (mode === 'isolate' || !ownedPage) {
    return {
      mode,
      detected: true,
      dismissed: false,
      navGuardTripped: false,
      isolationRects,
      bannerSelector: primary.selector,
      actionTaken: 'isolated',
    };
  }

  // Dismiss mode: require exactly ONE unambiguous reject-only button inside the banner.
  if (primary.rejectSelectors.length !== 1) {
    return {
      mode,
      detected: true,
      dismissed: false,
      navGuardTripped: false,
      isolationRects,
      bannerSelector: primary.selector,
      actionTaken: 'aborted-ambiguous',
    };
  }

  const beforeUrl = new URL(page.url());
  const rejectSel = primary.rejectSelectors[0];
  const timeout = Math.min(2000, Math.max(300, options.timeoutMs ?? 1200));

  try {
    await page.locator(rejectSel).first().click({ timeout });
    await page.waitForTimeout(150);
  } catch {
    return {
      mode,
      detected: true,
      dismissed: false,
      navGuardTripped: false,
      isolationRects,
      bannerSelector: primary.selector,
      actionTaken: 'isolated',
    };
  }

  const afterUrl = new URL(page.url());
  if (afterUrl.origin !== beforeUrl.origin || afterUrl.pathname !== beforeUrl.pathname) {
    return {
      mode,
      detected: true,
      dismissed: false,
      navGuardTripped: true,
      isolationRects,
      bannerSelector: primary.selector,
      actionTaken: 'aborted-nav-guard',
    };
  }

  const stillVisible = await page
    .locator(primary.selector)
    .first()
    .isVisible()
    .catch(() => false);

  return {
    mode,
    detected: true,
    dismissed: !stillVisible,
    navGuardTripped: false,
    isolationRects: stillVisible ? isolationRects : [],
    bannerSelector: primary.selector,
    actionTaken: stillVisible ? 'isolated' : 'dismissed-reject',
  };
}
