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
    | 'aborted-mutated'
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
 *   - Detects BOTH DOM markers AND plain-text CAPTCHA/human-verification phrases anywhere on
 *     the page or dialog and aborts with zero clicks (`captcha-blocked`).
 *   - Forbids clicking any button that is (or is nested inside) an effective `<form>` submit
 *     control (using `HTMLButtonElement.type === 'submit'`, catching missing/`type="other"`!)
 *     or `<input type="submit|image">` or `<a href>`.
 *   - Visible text itself MUST match reject allowlist (never matched solely via `title` on a
 *     button whose visible text says `"Purchase"`!), and ALL accessible name sources must be
 *     free of commercial/accept/dangerous words.
 *   - Hover-then-reverify guard: hovers over the exact scoped `ElementHandle`, synchronously
 *     re-verifies visible text & accessible names BEFORE sending `mousedown`/`mouseup`, defeating
 *     hostile `mouseenter` text-swap traps!
 *   - Full URL (`origin + pathname + search + hash`) + main-frame navigation guard.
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

  // Zero inner named function declarations/arrows so `node --import tsx` never emits `__name`.
  const scanHandle = await page.evaluateHandle(() => {
    const CONSENT_RE = /(?:cookie|cookies|privacy|consent|gdpr|ccpa|隐私|同意|使用\s*cookie)/i;
    const REJECT_BTN_RE =
      /^(?:reject all|decline all|decline|reject|essential only|only necessary|necessary only|use necessary cookies only|refuse|deny|全部拒绝|仅必要|拒绝)$/i;
    const DANGEROUS_RE =
      /(?:accept|agree|allow|continue|ok|got it|confirm|submit|buy|purchase|pay|checkout|order|subscribe|sign up|delete|remove|captcha|human|robot|verify|同意|接受|允许|确认|购买|支付|下单|删除)/i;
    const CAPTCHA_TEXT_RE =
      /(?:\bcaptcha\b|verify\s+(?:you\s+are\s+)?human|i\s+am\s+not\s+a\s+robot|are\s+you\s+a\s+robot|human\s+verification|recaptcha|hcaptcha|turnstile|cloudflare\s+challenge|人机验证|安全验证)/i;

    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;

    let captchaDetected = false;
    const captchaEl = document.querySelector(
      'iframe[src*="recaptcha" i], iframe[src*="hcaptcha" i], iframe[src*="turnstile" i], iframe[title*="captcha" i], [data-sitekey], [id*="captcha" i], [class*="captcha" i], .g-recaptcha, .h-captcha, .cf-turnstile',
    );
    if (captchaEl) {
      captchaDetected = true;
    } else {
      const bodyText = (document.body?.innerText || document.body?.textContent || '').slice(0, 8000);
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

      const dialogText = (el.textContent ?? '').trim().slice(0, 1200);
      if (CAPTCHA_TEXT_RE.test(dialogText) || CAPTCHA_TEXT_RE.test(el.getAttribute('aria-label') ?? '')) {
        captchaDetected = true;
      }
      if (!CONSENT_RE.test(dialogText)) continue;

      const rejectButtons: Element[] = [];
      const buttons = el.querySelectorAll('button, [role="button"], input[type="button"]');
      for (let j = 0; j < buttons.length && j < 24; j++) {
        const btn = buttons[j];
        if (!el.contains(btn)) continue;
        if (btn.tagName === 'A' || btn.hasAttribute('href')) continue;
        if (btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true') continue;
        if (btn.closest('[inert], fieldset[disabled], a[href]')) continue;

        // Walk self + ancestors to block ANY effective <form> submit OR reset button
        // (HTMLButtonElement.type normalizes missing, "", "submit", AND unknown "other" to "submit"!).
        let isSubmitOrNestedBtn = false;
        let anc: Element | null = btn;
        let hops = 0;
        while (anc && hops < 12) {
          hops++;
          if (anc !== btn && anc.tagName === 'BUTTON') {
            isSubmitOrNestedBtn = true;
            break;
          }
          if (anc.tagName === 'INPUT') {
            const inpType = (anc.getAttribute('type') ?? '').toLowerCase();
            if (inpType === 'submit' || inpType === 'reset' || inpType === 'image') {
              isSubmitOrNestedBtn = true;
              break;
            }
          }
          if (anc.tagName === 'BUTTON') {
            const effType = (anc as HTMLButtonElement).type;
            const attrType = (anc.getAttribute('type') ?? '').trim().toLowerCase();
            const inForm = Boolean(
              (anc as HTMLButtonElement).form || anc.closest('form') || anc.hasAttribute('form'),
            );
            if (effType === 'reset' || attrType === 'reset') {
              isSubmitOrNestedBtn = true;
              break;
            }
            if ((effType === 'submit' && inForm) || attrType === 'submit') {
              isSubmitOrNestedBtn = true;
              break;
            }
          }
          anc = anc.parentElement;
        }
        if (isSubmitOrNestedBtn) continue;

        const bs = window.getComputedStyle(btn);
        if (bs.display === 'none' || bs.visibility === 'hidden' || bs.visibility === 'collapse') {
          continue;
        }
        const bop = Number.parseFloat(bs.opacity);
        if (Number.isFinite(bop) && bop < 0.05) continue;

        const visibleText = (
          (btn instanceof HTMLElement ? btn.innerText : '') ||
          btn.textContent ||
          ''
        )
          .trim()
          .replace(/\s+/g, ' ');
        const ariaLabel = (btn.getAttribute('aria-label') ?? '').trim().replace(/\s+/g, ' ');
        const titleAttr = (btn.getAttribute('title') ?? '').trim().replace(/\s+/g, ' ');
        const valAttr = (btn.getAttribute('value') ?? '').trim().replace(/\s+/g, ' ');
        let labelledByText = '';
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
          labelledByText = refParts.join(' ');
        }

        // Deny-list checks ALL accessible name sources (visible text, aria-label, labelledby, title, value).
        const allSources = [visibleText, ariaLabel, labelledByText, titleAttr, valAttr].filter(Boolean);
        if (allSources.length === 0) continue;
        let hasDangerous = false;
        for (let k = 0; k < allSources.length; k++) {
          if (DANGEROUS_RE.test(allSources[k])) {
            hasDangerous = true;
            break;
          }
        }
        if (hasDangerous) continue;

        // Primary reject match: when visible text exists, visible text ITSELF must match REJECT_BTN_RE
        // (never allow `title="Reject all"` to authorize clicking `"Purchase"`!).
        // Only icon-only buttons (no visible text) may match via aria-label / aria-labelledby / input value.
        let primaryMatches = false;
        if (visibleText.length > 0) {
          primaryMatches = REJECT_BTN_RE.test(visibleText);
        } else if (ariaLabel.length > 0) {
          primaryMatches = REJECT_BTN_RE.test(ariaLabel);
        } else if (labelledByText.length > 0) {
          primaryMatches = REJECT_BTN_RE.test(labelledByText);
        } else if (btn.tagName === 'INPUT' && valAttr.length > 0) {
          primaryMatches = REJECT_BTN_RE.test(valAttr);
        }
        if (!primaryMatches) continue;

        rejectButtons.push(btn);
      }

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
    let abortedMutated = false;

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

      // Hover first (which triggers any hostile mouseenter text-swap or type='submit' trap WITHOUT clicking),
      // then synchronously re-verify ALL safety invariants (container, CAPTCHA, submit/reset, names) BEFORE clicking!
      await btnEl.hover({ timeout });

      const stillSafe = await page.evaluate(
        ([btn, banner]: [Element, Element]) => {
          if (!btn.isConnected || !banner.isConnected || !banner.contains(btn)) return false;
          if (btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true') return false;
          if (btn.closest('[inert], fieldset[disabled], a[href]')) return false;

          // Re-check CAPTCHA on page/dialog in case hover revealed a challenge.
          const CAPTCHA_RE =
            /(?:\bcaptcha\b|verify\s+(?:you\s+are\s+)?human|i\s+am\s+not\s+a\s+robot|are\s+you\s+a\s+robot|human\s+verification|recaptcha|hcaptcha|turnstile|cloudflare\s+challenge|人机验证|安全验证)/i;
          if (
            document.querySelector(
              'iframe[src*="recaptcha" i], iframe[src*="hcaptcha" i], iframe[src*="turnstile" i], [data-sitekey], .g-recaptcha, .h-captcha, .cf-turnstile',
            ) ||
            CAPTCHA_RE.test((banner.textContent ?? '').slice(0, 1200))
          ) {
            return false;
          }

          // Re-verify submit/reset invariants across self & ancestors (catches `onmouseenter="this.type='submit'"`!).
          let anc: Element | null = btn;
          let hops = 0;
          while (anc && hops < 12) {
            hops++;
            if (anc !== btn && anc.tagName === 'BUTTON') return false;
            if (anc.tagName === 'INPUT') {
              const t = (anc.getAttribute('type') ?? '').toLowerCase();
              if (t === 'submit' || t === 'reset' || t === 'image') return false;
            }
            if (anc.tagName === 'BUTTON') {
              const effType = (anc as HTMLButtonElement).type;
              const attrType = (anc.getAttribute('type') ?? '').trim().toLowerCase();
              const inForm = Boolean(
                (anc as HTMLButtonElement).form || anc.closest('form') || anc.hasAttribute('form'),
              );
              if (effType === 'reset' || attrType === 'reset') return false;
              if ((effType === 'submit' && inForm) || attrType === 'submit') return false;
            }
            anc = anc.parentElement;
          }

          const REJECT_RE =
            /^(?:reject all|decline all|decline|reject|essential only|only necessary|necessary only|use necessary cookies only|refuse|deny|全部拒绝|仅必要|拒绝)$/i;
          const DANGER_RE =
            /(?:accept|agree|allow|continue|ok|got it|confirm|submit|buy|purchase|pay|checkout|order|subscribe|sign up|delete|remove|captcha|human|robot|verify|同意|接受|允许|确认|购买|支付|下单|删除)/i;
          const visibleText = (
            (btn instanceof HTMLElement ? btn.innerText : '') ||
            btn.textContent ||
            ''
          )
            .trim()
            .replace(/\s+/g, ' ');
          const ariaLabel = (btn.getAttribute('aria-label') ?? '').trim().replace(/\s+/g, ' ');
          const titleAttr = (btn.getAttribute('title') ?? '').trim().replace(/\s+/g, ' ');
          const valAttr = (btn.getAttribute('value') ?? '').trim().replace(/\s+/g, ' ');
          let labelledByText = '';
          const labelledBy = (btn.getAttribute('aria-labelledby') ?? '').trim();
          if (labelledBy) {
            const ids = labelledBy.split(/\s+/);
            const parts: string[] = [];
            for (let i = 0; i < ids.length && i < 8; i++) {
              const ref = document.getElementById(ids[i]);
              if (ref) {
                const rt = (ref.textContent ?? '').trim().replace(/\s+/g, ' ');
                if (rt) parts.push(rt);
              }
            }
            labelledByText = parts.join(' ');
          }

          const all = [visibleText, ariaLabel, labelledByText, titleAttr, valAttr].filter(Boolean);
          if (all.length === 0) return false;
          for (let i = 0; i < all.length; i++) {
            if (DANGER_RE.test(all[i])) return false;
          }
          return visibleText.length > 0
            ? REJECT_RE.test(visibleText)
            : ariaLabel.length > 0
              ? REJECT_RE.test(ariaLabel)
              : labelledByText.length > 0
                ? REJECT_RE.test(labelledByText)
                : btn.tagName === 'INPUT' && REJECT_RE.test(valAttr);
        },
        [btnEl, bannerHandle] as [ElementHandle<Element>, ElementHandle<Element>],
      );

      if (!stillSafe) {
        abortedMutated = true;
      } else {
        await page.mouse.down();
        await page.mouse.up();
        await page.waitForTimeout(150);
      }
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

    if (abortedMutated) {
      await bannerHandle.dispose().catch(() => {});
      return {
        mode,
        detected: true,
        dismissed: false,
        navGuardTripped: false,
        isolationRects,
        bannerSelector: primary.selector,
        actionTaken: 'aborted-mutated',
      };
    }

    const afterHref = page.url();
    if (mainFrameNavigated || afterHref !== beforeHref) {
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
