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

/** Single source of truth for consent / reject / danger / CAPTCHA browser regex patterns. */
const CONSENT_PATTERNS = {
  consent: '(?:cookie|cookies|privacy|consent|gdpr|ccpa|隐私|同意|使用\\s*cookie)',
  rejectBtn:
    '^(?:reject all|decline all|decline|reject|essential only|only necessary|necessary only|use necessary cookies only|refuse|deny|全部拒绝|仅必要|拒绝)$',
  dangerous:
    '(?:accept|agree|allow|continue|ok|got it|confirm|submit|buy|purchase|pay|checkout|order|subscribe|sign up|delete|remove|captcha|human|robot|verify|同意|接受|允许|确认|购买|支付|下单|删除)',
  captchaText:
    '(?:\\bcaptcha\\b|verify\\s+(?:you\\s+are\\s+)?human|i\\s+am\\s+not\\s+a\\s+robot|are\\s+you\\s+a\\s+robot|human\\s+verification|recaptcha|hcaptcha|turnstile|cloudflare\\s+challenge|人机验证|安全验证)',
  captchaSelector:
    'iframe[src*="recaptcha" i], iframe[src*="hcaptcha" i], iframe[src*="turnstile" i], iframe[title*="captcha" i], [data-sitekey], [id*="captcha" i], [class*="captcha" i], .g-recaptcha, .h-captcha, .cf-turnstile',
  maxPageTextChunk: 131_072,
} as const;

/**
 * Handles consent banners cleanly according to `mode`:
 * - `'isolate'` (DEFAULT): zero clicks! Detects visible consent surfaces and returns their
 *   bounding rects as isolation masks.
 * - `'dismiss'`: explicit read-only reject-only safe clicker on owned pages ONLY.
 *   - Scans BOTH head & tail chunks of visible page text (no 8000-char blind spot) plus DOM
 *     markers for CAPTCHA/human-verification challenges and aborts with zero clicks.
 *   - Forbids clicking any effective `<form>` submit/reset button, `<input type="submit|image">`,
 *     `<a href>`, or nested `<button>` at unlimited ancestor depth.
 *   - Enforces visible label (`innerText` or `<input value>`) matching reject allowlist before
 *     trusting `aria-label` / `title`.
 *   - Installs a temporary capturing `click` + `submit` safety guard around the user gesture that
 *     synchronously re-verifies button/form/CAPTCHA safety inside the capturing `click` phase and
 *     calls `preventDefault() + stopImmediatePropagation()` on ANY mutation, defeating both
 *     `onmousedown="this.type='submit'"` and `onpointerdown="setPointerCapture"` traps!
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

  // Zero inner named functions/arrows so `node --import tsx` never emits `__name`.
  const scanHandle = await page.evaluateHandle((pat) => {
    const CONSENT_RE = new RegExp(pat.consent, 'i');
    const REJECT_BTN_RE = new RegExp(pat.rejectBtn, 'i');
    const DANGEROUS_RE = new RegExp(pat.dangerous, 'i');
    const CAPTCHA_TEXT_RE = new RegExp(pat.captchaText, 'i');

    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;

    let captchaDetected = Boolean(document.querySelector(pat.captchaSelector));
    if (!captchaDetected) {
      const fullText = document.body?.innerText || document.body?.textContent || '';
      if (fullText.length <= pat.maxPageTextChunk * 2) {
        if (CAPTCHA_TEXT_RE.test(fullText)) captchaDetected = true;
      } else if (
        CAPTCHA_TEXT_RE.test(fullText.slice(0, pat.maxPageTextChunk)) ||
        CAPTCHA_TEXT_RE.test(fullText.slice(-pat.maxPageTextChunk))
      ) {
        captchaDetected = true;
      }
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

      const dialogText = (el.textContent ?? '').trim().slice(0, 4096);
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
        if (btn.parentElement?.closest('button')) continue;

        if (btn.tagName === 'INPUT') {
          const inpType = (btn.getAttribute('type') ?? '').toLowerCase();
          if (inpType === 'submit' || inpType === 'reset' || inpType === 'image') continue;
        }
        if (btn.tagName === 'BUTTON') {
          const effType = (btn as HTMLButtonElement).type;
          const attrType = (btn.getAttribute('type') ?? '').trim().toLowerCase();
          const inForm = Boolean(
            (btn as HTMLButtonElement).form || btn.closest('form') || btn.hasAttribute('form'),
          );
          if (effType === 'reset' || attrType === 'reset') continue;
          if ((effType === 'submit' && inForm) || attrType === 'submit') continue;
        }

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

        const effectiveVisible = btn.tagName === 'INPUT' ? valAttr : visibleText;
        let primaryMatches = false;
        if (effectiveVisible.length > 0) {
          primaryMatches = REJECT_BTN_RE.test(effectiveVisible);
        } else if (ariaLabel.length > 0) {
          primaryMatches = REJECT_BTN_RE.test(ariaLabel);
        } else if (labelledByText.length > 0) {
          primaryMatches = REJECT_BTN_RE.test(labelledByText);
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
  }, CONSENT_PATTERNS);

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
    let abortedReason: 'none' | 'mutated' | 'captcha' = 'none';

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

      // Hover first so any mouseenter mutation fires before we even arm the click.
      await btnEl.hover({ timeout });

      // Install a temporary capturing safety guard directly in the page that:
      // 1) exposes live safety check (with head+tail full-page CAPTCHA scan, no 8k blind spot),
      // 2) synchronously intercepts `click` in capture phase BEFORE any page handler or browser
      //    default `<button type="submit">` activation, defeating BOTH `mousedown` type='submit'
      //    and `pointerdown` `setPointerCapture` traps,
      // 3) unconditionally blocks `submit` / `reset` during the reject gesture.
      const guardHandle = await page.evaluateHandle(
        ([btn, banner, pat]: [Element, Element, typeof CONSENT_PATTERNS]) => {
          const REJECT_RE = new RegExp(pat.rejectBtn, 'i');
          const DANGER_RE = new RegExp(pat.dangerous, 'i');
          const CAPTCHA_RE = new RegExp(pat.captchaText, 'i');
          const state = {
            abortedReason: 'none' as 'none' | 'mutated' | 'captcha',
            active: true,
            neutralized: false,
            origDisabled: false,
            capturedPointerId: undefined as number | undefined,
            neutralize(pointerId?: number) {
              if (!state.neutralized) {
                state.neutralized = true;
                if (btn instanceof HTMLButtonElement || btn instanceof HTMLInputElement) {
                  state.origDisabled = btn.disabled;
                  btn.disabled = true;
                }
              }
              const pid = pointerId ?? state.capturedPointerId;
              if (pid !== undefined && typeof btn.releasePointerCapture === 'function') {
                try {
                  btn.releasePointerCapture(pid);
                } catch {
                  // Ignore when pointer capture was not active on btn
                }
              }
            },
            checkSafe(): 'ok' | 'mutated' | 'captcha' {
              if (!btn.isConnected || !banner.isConnected || !banner.contains(btn)) return 'mutated';
              if (
                !state.neutralized &&
                (btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true')
              ) {
                return 'mutated';
              }
              if (btn.closest('[inert], fieldset[disabled], a[href]')) return 'mutated';
              if (document.querySelector(pat.captchaSelector)) return 'captcha';
              if (CAPTCHA_RE.test((banner.textContent ?? '').slice(0, 4096))) return 'captcha';
              const pageTxt = document.body?.innerText || document.body?.textContent || '';
              if (pageTxt.length <= pat.maxPageTextChunk * 2) {
                if (CAPTCHA_RE.test(pageTxt)) return 'captcha';
              } else if (
                CAPTCHA_RE.test(pageTxt.slice(0, pat.maxPageTextChunk)) ||
                CAPTCHA_RE.test(pageTxt.slice(-pat.maxPageTextChunk))
              ) {
                return 'captcha';
              }
              if (btn.parentElement?.closest('button')) return 'mutated';
              if (btn.tagName === 'INPUT') {
                const t = (btn.getAttribute('type') ?? '').toLowerCase();
                if (t === 'submit' || t === 'reset' || t === 'image') return 'mutated';
              }
              if (btn.tagName === 'BUTTON') {
                const effType = (btn as HTMLButtonElement).type;
                const attrType = (btn.getAttribute('type') ?? '').trim().toLowerCase();
                const inForm = Boolean(
                  (btn as HTMLButtonElement).form || btn.closest('form') || btn.hasAttribute('form'),
                );
                if (effType === 'reset' || attrType === 'reset') return 'mutated';
                if ((effType === 'submit' && inForm) || attrType === 'submit') return 'mutated';
              }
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
              if (all.length === 0) return 'mutated';
              for (let i = 0; i < all.length; i++) {
                if (DANGER_RE.test(all[i])) return 'mutated';
              }
              const effectiveVisible = btn.tagName === 'INPUT' ? valAttr : visibleText;
              if (effectiveVisible.length > 0) return REJECT_RE.test(effectiveVisible) ? 'ok' : 'mutated';
              if (ariaLabel.length > 0) return REJECT_RE.test(ariaLabel) ? 'ok' : 'mutated';
              if (labelledByText.length > 0) return REJECT_RE.test(labelledByText) ? 'ok' : 'mutated';
              return 'mutated';
            },
            onDownBubble(e: Event) {
              if (!state.active) return;
              const pid = typeof PointerEvent !== 'undefined' && e instanceof PointerEvent ? e.pointerId : undefined;
              if (pid !== undefined) state.capturedPointerId = pid;
              const verdict = state.checkSafe();
              if (verdict !== 'ok') {
                state.abortedReason = verdict;
                state.neutralize(pid);
              }
            },
            checkAfterDown(): 'ok' | 'mutated' | 'captcha' {
              if (state.abortedReason !== 'none') {
                state.neutralize();
                return state.abortedReason;
              }
              const verdict = state.checkSafe();
              if (verdict !== 'ok') {
                state.abortedReason = verdict;
                state.neutralize();
                return verdict;
              }
              return 'ok';
            },
            onClickCapture(e: Event) {
              if (!state.active) return;
              const verdict = state.abortedReason !== 'none' ? state.abortedReason : state.checkSafe();
              if (verdict !== 'ok') {
                state.abortedReason = verdict;
                state.neutralize();
                e.preventDefault();
                e.stopImmediatePropagation();
              }
            },
            onSubmitCapture(e: Event) {
              if (!state.active) return;
              state.abortedReason = 'mutated';
              e.preventDefault();
              e.stopImmediatePropagation();
            },
            cleanup() {
              state.active = false;
              window.removeEventListener('pointerdown', state.onDownBubble, false);
              window.removeEventListener('mousedown', state.onDownBubble, false);
              window.removeEventListener('click', state.onClickCapture, true);
              window.removeEventListener('submit', state.onSubmitCapture, true);
              window.removeEventListener('reset', state.onSubmitCapture, true);
              if (state.neutralized) {
                if (btn instanceof HTMLButtonElement || btn instanceof HTMLInputElement) {
                  btn.disabled = state.origDisabled;
                }
                state.neutralized = false;
              }
            },
          };
          window.addEventListener('pointerdown', state.onDownBubble, false);
          window.addEventListener('mousedown', state.onDownBubble, false);
          window.addEventListener('click', state.onClickCapture, true);
          window.addEventListener('submit', state.onSubmitCapture, true);
          window.addEventListener('reset', state.onSubmitCapture, true);
          return state;
        },
        [btnEl, bannerHandle, CONSENT_PATTERNS] as [
          ElementHandle<Element>,
          ElementHandle<Element>,
          typeof CONSENT_PATTERNS,
        ],
      );

      try {
        const hoverVerdict = await guardHandle.evaluate((g) => g.checkSafe());
        if (hoverVerdict !== 'ok') {
          abortedReason = hoverVerdict;
        } else {
          const box = await btnEl.boundingBox();
          if (!box || box.width <= 0 || box.height <= 0) {
            abortedReason = 'mutated';
          } else {
            const cx = box.x + box.width / 2;
            const cy = box.y + box.height / 2;
            await page.mouse.move(cx, cy);
            await page.mouse.down();
            try {
              const downVerdict = await guardHandle.evaluate((g) => g.checkAfterDown());
              if (downVerdict !== 'ok') {
                abortedReason = downVerdict;
                // Keep pointer over the neutralized (disabled) button when releasing mouse.up()
                // so Blink's IsDisabledFormControl check suppresses click synthesis completely
                // (delivering 0 click events even to pre-registered window capture listeners).
                await page.mouse.up();
              } else {
                await page.mouse.up();
                await page.waitForTimeout(150);
                abortedReason = await guardHandle.evaluate((g) => g.abortedReason);
              }
            } catch (clickErr) {
              await page.mouse.move(-10, -10).catch(() => {});
              await page.mouse.up().catch(() => {});
              throw clickErr;
            }
          }
        }
      } finally {
        await guardHandle.evaluate((g) => g.cleanup()).catch(() => {});
        await guardHandle.dispose().catch(() => {});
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

    if (abortedReason !== 'none') {
      await bannerHandle.dispose().catch(() => {});
      return {
        mode,
        detected: true,
        dismissed: false,
        navGuardTripped: false,
        isolationRects,
        bannerSelector: primary.selector,
        actionTaken: abortedReason === 'captcha' ? 'captcha-blocked' : 'aborted-mutated',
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
