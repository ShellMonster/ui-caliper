import type { ElementHandle, Page } from 'playwright';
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
  readonly actionTaken:
    | 'none'
    | 'isolated'
    | 'dismissed-reject'
    | 'captcha-blocked'
    | 'aborted-ambiguous'
    | 'aborted-nav-guard';
}

interface ConsentScanHandlePayload {
  readonly captchaDetected: boolean;
  readonly banners: readonly {
    readonly selector: string;
    readonly rect: BoxRect;
    readonly isBlocking: boolean;
    readonly bannerEl: Element;
    readonly rejectButtons: readonly Element[];
  }[];
}

/**
 * Handles consent banners cleanly according to `mode`:
 * - `'isolate'` (DEFAULT): zero clicks! Detects visible consent surfaces and returns their
 *   bounding rects as isolation masks.
 * - `'dismiss'`: explicit read-only reject-only safe clicker on owned pages ONLY.
 *   - Aborts with zero clicks if ANY CAPTCHA / anti-bot / human-verification signal exists.
 *   - Scopes candidate lookup strictly INSIDE the verified consent container and clicks the
 *     exact resolved DOM element handle (never global `.first()` by raw ID).
 *   - Checks ALL accessible name sources (`textContent`, `aria-label`, `aria-labelledby`,
 *     `title`, `value`) against accept/allow/dangerous deny-lists.
 *   - Forbids `<form>` submit buttons (explicit or default `type="submit"`) and `<a href>`.
 *   - Full URL (`origin + pathname + search + hash`) + main-frame navigation guard.
 *
 * All browser code is passed as a self-contained script with zero named inner function bindings
 * so `node --import tsx` never injects `__name` on unshimmed pages.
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

  // Use evaluateHandle with zero inner named function declarations/arrows so tsx never injects __name.
  const scanHandle = await page.evaluateHandle(() => {
    const CONSENT_RE = /(?:cookie|cookies|privacy|consent|gdpr|ccpa|隐私|同意|使用\s*cookie)/i;
    const REJECT_BTN_RE =
      /^(?:reject all|decline all|decline|reject|essential only|only necessary|necessary only|use necessary cookies only|refuse|deny|全部拒绝|仅必要|拒绝)$/i;
    const DANGEROUS_RE =
      /(?:accept|agree|allow|continue|ok|got it|confirm|submit|buy|delete|captcha|human|robot|verify|同意|接受|允许|确认)/i;
    const CAPTCHA_TEXT_RE =
      /(?:verify you are human|i am not a robot|human verification|complete the captcha|recaptcha|hcaptcha|cloudflare turnstile|人机验证|安全验证)/i;

    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;

    let captchaDetected = false;
    const captchaEl = document.querySelector(
      'iframe[src*="recaptcha" i], iframe[src*="hcaptcha" i], iframe[src*="turnstile" i], iframe[title*="captcha" i], [data-sitekey], [id*="captcha" i], [class*="captcha" i], .g-recaptcha, .h-captcha, .cf-turnstile',
    );
    if (captchaEl) {
      captchaDetected = true;
    } else {
      const bodyText = (document.body?.innerText ?? '').slice(0, 4000);
      if (CAPTCHA_TEXT_RE.test(bodyText)) captchaDetected = true;
    }

    const banners: Array<{
      selector: string;
      rect: {
        left: number;
        top: number;
        right: number;
        bottom: number;
        width: number;
        height: number;
        midX: number;
        midY: number;
      };
      isBlocking: boolean;
      bannerEl: Element;
      rejectButtons: Element[];
    }> = [];

    const nodes = document.querySelectorAll(
      '[role="dialog"], [role="alertdialog"], [role="region"], aside, section, div, footer',
    );
    const limit = Math.min(nodes.length, 300);

    for (let i = 0; i < limit; i++) {
      const el = nodes[i];
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') {
        continue;
      }
      const op = Number.parseFloat(cs.opacity);
      if (Number.isFinite(op) && op < 0.05) continue;
      if (cs.position !== 'fixed' && cs.position !== 'sticky' && el.getAttribute('role') !== 'dialog') {
        continue;
      }
      const r = el.getBoundingClientRect();
      if (r.width < 180 || r.height < 40) continue;
      if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue;

      const text = (el.textContent ?? '').trim().slice(0, 600);
      if (!CONSENT_RE.test(text)) continue;

      const rejectButtons: Element[] = [];
      const buttons = el.querySelectorAll('button, [role="button"], input[type="button"]');
      for (let j = 0; j < buttons.length && j < 24; j++) {
        const btn = buttons[j];
        if (!el.contains(btn)) continue;
        if (btn.tagName === 'A' || btn.hasAttribute('href')) continue;
        if (btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true') continue;
        if (btn.closest('[inert], fieldset[disabled]')) continue;

        // Strictly forbid submit buttons (explicit or default <button> inside a <form>).
        if (btn.tagName === 'INPUT') {
          const inpType = (btn.getAttribute('type') ?? '').toLowerCase();
          if (inpType === 'submit' || inpType === 'image') continue;
        }
        if (btn.tagName === 'BUTTON') {
          const btnType = (btn.getAttribute('type') ?? '').trim().toLowerCase();
          const insideForm = Boolean(btn.closest('form') || btn.hasAttribute('form'));
          if (btnType === 'submit' || (insideForm && (btnType === '' || btnType === 'submit'))) {
            continue;
          }
        }

        const bs = window.getComputedStyle(btn);
        if (bs.display === 'none' || bs.visibility === 'hidden' || bs.visibility === 'collapse') {
          continue;
        }
        const bop = Number.parseFloat(bs.opacity);
        if (Number.isFinite(bop) && bop < 0.05) continue;

        // Collect ALL accessible name sources so aria-label="Accept all" cannot bypass deny-list.
        const nameSources: string[] = [];
        const visibleText = (btn.textContent ?? '').trim().replace(/\s+/g, ' ');
        if (visibleText) nameSources.push(visibleText);
        const ariaLabel = (btn.getAttribute('aria-label') ?? '').trim().replace(/\s+/g, ' ');
        if (ariaLabel) nameSources.push(ariaLabel);
        const titleAttr = (btn.getAttribute('title') ?? '').trim().replace(/\s+/g, ' ');
        if (titleAttr) nameSources.push(titleAttr);
        const valAttr = (btn.getAttribute('value') ?? '').trim().replace(/\s+/g, ' ');
        if (valAttr) nameSources.push(valAttr);
        const labelledBy = (btn.getAttribute('aria-labelledby') ?? '').trim();
        if (labelledBy) {
          const refIds = labelledBy.split(/\s+/);
          const refParts: string[] = [];
          for (let k = 0; k < refIds.length && k < 8; k++) {
            const refEl = document.getElementById(refIds[k]);
            if (refEl) {
              const rt = (refEl.textContent ?? '').trim().replace(/\s+/g, ' ');
              if (rt) refParts.push(rt);
            }
          }
          if (refParts.length > 0) nameSources.push(refParts.join(' '));
        }

        if (nameSources.length === 0) continue;
        let hasDangerous = false;
        let hasReject = false;
        for (let k = 0; k < nameSources.length; k++) {
          if (DANGEROUS_RE.test(nameSources[k])) {
            hasDangerous = true;
            break;
          }
          if (REJECT_BTN_RE.test(nameSources[k])) {
            hasReject = true;
          }
        }
        if (hasDangerous || !hasReject) continue;

        rejectButtons.push(btn);
      }

      // Build concise selector inline (no inner named function).
      let selector = '';
      if (el.id) {
        const esc = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(el.id) : el.id;
        selector = `#${esc}`;
      } else {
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
          for (let s = 0; s < p.children.length; s++) {
            if (p.children[s].tagName === cur.tagName) {
              same++;
              if (p.children[s] === cur) idx = same;
            }
          }
          parts.unshift(same > 1 ? `${tag}:nth-of-type(${idx})` : tag);
          cur = p;
        }
        selector = parts.join(' > ') || el.tagName.toLowerCase();
      }

      const l = Math.round(r.left * 100) / 100;
      const t = Math.round(r.top * 100) / 100;
      const ri = Math.round(r.right * 100) / 100;
      const b = Math.round(r.bottom * 100) / 100;
      const w = Math.round(r.width * 100) / 100;
      const h = Math.round(r.height * 100) / 100;

      banners.push({
        selector,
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
        bannerEl: el,
        rejectButtons,
      });
      if (banners.length >= 4) break;
    }

    return { captchaDetected, banners };
  });

  try {
    const summary = await scanHandle.evaluate((data: ConsentScanHandlePayload) => ({
      captchaDetected: data.captchaDetected,
      banners: data.banners.map((b) => ({
        selector: b.selector,
        rect: b.rect,
        isBlocking: b.isBlocking,
        rejectCount: b.rejectButtons.length,
      })),
    }));

    if (summary.captchaDetected) {
      return {
        mode,
        detected: summary.banners.length > 0,
        dismissed: false,
        navGuardTripped: false,
        isolationRects: summary.banners.map((b) => b.rect),
        ...(summary.banners[0] ? { bannerSelector: summary.banners[0].selector } : {}),
        actionTaken: 'captcha-blocked',
      };
    }

    if (summary.banners.length === 0) {
      return {
        mode,
        detected: false,
        dismissed: false,
        navGuardTripped: false,
        isolationRects: [],
        actionTaken: 'none',
      };
    }

    const primary = summary.banners[0];
    const isolationRects = summary.banners.map((b) => b.rect);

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

    // Dismiss mode: require exactly ONE unambiguous reject-only button strictly inside primary banner.
    if (primary.rejectCount !== 1) {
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

    const bannerHandle = await scanHandle.evaluateHandle(
      (data: ConsentScanHandlePayload) => data.banners[0].bannerEl,
    );
    const buttonHandle = await scanHandle.evaluateHandle(
      (data: ConsentScanHandlePayload) => data.banners[0].rejectButtons[0],
    );

    const beforeHref = page.url();
    let mainFrameNavigated = false;
    const mainFrame = page.mainFrame();
    const onNav = (frame: typeof mainFrame) => {
      if (frame === mainFrame) mainFrameNavigated = true;
    };
    page.on('framenavigated', onNav);

    const timeout = Math.min(2000, Math.max(300, options.timeoutMs ?? 1200));
    try {
      const btnEl = buttonHandle.asElement() as ElementHandle<Element> | null;
      if (!btnEl) {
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
      await btnEl.click({ timeout });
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
    } finally {
      page.off('framenavigated', onNav);
      await buttonHandle.dispose().catch(() => {});
    }

    const afterHref = page.url();
    const urlChanged = afterHref !== beforeHref;
    if (mainFrameNavigated || urlChanged) {
      await bannerHandle.dispose().catch(() => {});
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

    const stillVisible = await bannerHandle
      .evaluate((el: Element) => {
        if (!el.isConnected) return false;
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      })
      .catch(() => false);
    await bannerHandle.dispose().catch(() => {});

    return {
      mode,
      detected: true,
      dismissed: !stillVisible,
      navGuardTripped: false,
      isolationRects: stillVisible ? isolationRects : [],
      bannerSelector: primary.selector,
      actionTaken: stillVisible ? 'isolated' : 'dismissed-reject',
    };
  } finally {
    await scanHandle.dispose().catch(() => {});
  }
}
