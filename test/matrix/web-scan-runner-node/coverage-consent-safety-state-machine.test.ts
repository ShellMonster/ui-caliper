import type { JSHandle } from 'playwright';
import { describe, expect, it } from 'vitest';
import { handleConsentSurface } from '../../../src/adapters/web/coverage/consent.js';
import { createFakePage, withSyntheticGlobals } from './_helpers.js';

interface SyntheticBtnSpec {
  readonly tagName?: string;
  readonly text: string;
  readonly typeAttr?: string;
  readonly propType?: string;
  readonly ariaLabel?: string;
  readonly title?: string;
  readonly value?: string;
  readonly href?: string;
  readonly disabled?: boolean;
  readonly inForm?: boolean;
  readonly insideButton?: boolean;
}

interface SyntheticBannerSpec {
  readonly id?: string;
  readonly text: string;
  readonly width?: number;
  readonly height?: number;
  readonly position?: string;
  readonly role?: string;
  readonly buttons?: readonly SyntheticBtnSpec[];
}

function createFakeHandle<T>(value: T, clickFn?: () => Promise<void>): JSHandle<T> {
  const handle = {
    evaluate: async (fn: (v: T, ...args: unknown[]) => unknown, ...args: unknown[]) => fn(value, ...args),
    evaluateHandle: async (fn: (v: T, ...args: unknown[]) => unknown, ...args: unknown[]) =>
      createFakeHandle(fn(value, ...args), clickFn),
    asElement: () => (clickFn ? { click: clickFn } : null),
    dispose: async () => {},
  };
  return handle as unknown as JSHandle<T>;
}

function buildConsentDom(params: {
  readonly bodyText?: string;
  readonly hasCaptchaSelector?: boolean;
  readonly banners?: readonly SyntheticBannerSpec[];
}) {
  const bannerEls = (params.banners ?? []).map((b) => {
    const btns = (b.buttons ?? []).map((btn) => {
      const tag = (btn.tagName ?? 'BUTTON').toUpperCase();
      return {
        tagName: tag,
        type: btn.propType ?? (tag === 'BUTTON' ? 'button' : undefined),
        form: btn.inForm ? {} : null,
        innerText: btn.text,
        textContent: btn.text,
        parentElement: {
          closest: (sel: string) => (sel === 'button' && btn.insideButton ? {} : null),
        },
        hasAttribute: (k: string) =>
          (k === 'href' && Boolean(btn.href)) ||
          (k === 'disabled' && Boolean(btn.disabled)) ||
          (k === 'form' && Boolean(btn.inForm)),
        getAttribute: (k: string) => {
          if (k === 'type') return btn.typeAttr ?? null;
          if (k === 'aria-label') return btn.ariaLabel ?? null;
          if (k === 'title') return btn.title ?? null;
          if (k === 'value') return btn.value ?? null;
          if (k === 'aria-disabled') return btn.disabled ? 'true' : null;
          return null;
        },
        closest: (sel: string) => {
          if (sel === 'form' && btn.inForm) return {};
          if (sel.includes('a[href]') && btn.href) return {};
          return null;
        },
        getBoundingClientRect: () => ({ left: 20, top: 20, right: 120, bottom: 52, width: 100, height: 32 }),
      };
    });
    const w = b.width ?? 480;
    const h = b.height ?? 140;
    const el = {
      id: b.id ?? '',
      tagName: 'DIV',
      textContent: b.text,
      parentElement: null,
      children: [],
      contains: (node: unknown) => btns.includes(node as (typeof btns)[number]),
      getAttribute: (k: string) => (k === 'role' ? (b.role ?? 'dialog') : null),
      querySelectorAll: () => btns,
      getBoundingClientRect: () => ({
        left: 100,
        top: 600,
        right: 100 + w,
        bottom: 600 + h,
        width: w,
        height: h,
      }),
      _style: {
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        position: b.position ?? 'fixed',
      },
    };
    return el;
  });

  return {
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      getComputedStyle: (el: { _style?: Record<string, string> }) =>
        el._style ?? { display: 'block', visibility: 'visible', opacity: '1', position: 'static' },
    },
    document: {
      body: {
        innerText: params.bodyText ?? '',
        textContent: params.bodyText ?? '',
      },
      querySelector: (sel: string) => (sel.includes('recaptcha') && params.hasCaptchaSelector ? {} : null),
      querySelectorAll: () => bannerEls,
      getElementById: () => null,
    },
    HTMLElement: class FakeHTMLElement {},
  };
}

describe('coverage/consent: zero-click isolate, CAPTCHA blocking, reject-only filtering, and non-owned CDP lock', () => {
  it('returns actionTaken="none" when no consent surface exists and "isolated" with zero clicks in default isolate mode', async () => {
    const emptyDom = buildConsentDom({ bodyText: 'Welcome to workspace', banners: [] });
    const fakeEmpty = createFakePage({
      evaluateHandle: async (fn, arg) =>
        createFakeHandle(typeof fn === 'function' ? fn(arg) : undefined),
    });
    const noneRes = await withSyntheticGlobals(emptyDom, () =>
      handleConsentSurface(fakeEmpty.page, { mode: 'isolate', ownedPage: true }),
    );
    expect(noneRes).toEqual({
      mode: 'isolate',
      detected: false,
      dismissed: false,
      navGuardTripped: false,
      isolationRects: [],
      actionTaken: 'none',
    });

    // Detected cookie banner in isolate mode -> isolated with exact bounding rect and 0 clicks
    let clicked = 0;
    const bannerDom = buildConsentDom({
      banners: [
        {
          id: 'cookie-banner',
          text: 'We use cookies to improve privacy and GDPR compliance.',
          buttons: [
            { text: 'Accept All' },
            { text: 'Reject All' },
          ],
        },
      ],
    });
    const fakeIsolate = createFakePage({
      evaluateHandle: async (fn, arg) =>
        createFakeHandle(typeof fn === 'function' ? fn(arg) : undefined, async () => {
          clicked += 1;
        }),
    });
    const isoRes = await withSyntheticGlobals(bannerDom, () =>
      handleConsentSurface(fakeIsolate.page, { mode: 'isolate', ownedPage: true }),
    );
    expect(isoRes.detected).toBe(true);
    expect(isoRes.dismissed).toBe(false);
    expect(isoRes.actionTaken).toBe('isolated');
    expect(isoRes.bannerSelector).toBe('#cookie-banner');
    expect(isoRes.isolationRects).toHaveLength(1);
    expect(clicked).toBe(0);

    // Borrowed non-owned page (CDP) forces isolation even if caller asks for dismiss
    const cdpRes = await withSyntheticGlobals(bannerDom, () =>
      handleConsentSurface(fakeIsolate.page, { mode: 'dismiss', ownedPage: false }),
    );
    expect(cdpRes.actionTaken).toBe('isolated');
    expect(clicked).toBe(0);
  });

  it('blocks with zero clicks on CAPTCHA selector or head/tail challenge text', async () => {
    let clicks = 0;
    const makeFake = () =>
      createFakePage({
        evaluateHandle: async (fn, arg) =>
          createFakeHandle(typeof fn === 'function' ? fn(arg) : undefined, async () => {
            clicks += 1;
          }),
      });

    // 1. CAPTCHA DOM marker
    const domMarker = buildConsentDom({
      hasCaptchaSelector: true,
      banners: [{ id: 'c1', text: 'Cookie preferences', buttons: [{ text: 'Reject All' }] }],
    });
    const markerRes = await withSyntheticGlobals(domMarker, () =>
      handleConsentSurface(makeFake().page, { mode: 'dismiss', ownedPage: true }),
    );
    expect(markerRes.actionTaken).toBe('captcha-blocked');
    expect(clicks).toBe(0);

    // 2. CAPTCHA text hidden at the tail of a 300KB document (no 8000-char blind spot)
    const hugeBody = `${'safe content '.repeat(22_000)} Please verify you are human to continue`;
    const tailDom = buildConsentDom({
      bodyText: hugeBody,
      banners: [{ id: 'c2', text: 'Cookie preferences', buttons: [{ text: 'Reject All' }] }],
    });
    const tailRes = await withSyntheticGlobals(tailDom, () =>
      handleConsentSurface(makeFake().page, { mode: 'dismiss', ownedPage: true }),
    );
    expect(tailRes.actionTaken).toBe('captcha-blocked');
    expect(clicks).toBe(0);
  });

  it('rejects submit/reset/link/nested/dangerous/ambiguous buttons with zero clicks (aborted-ambiguous)', async () => {
    let clicks = 0;
    const runDismiss = async (buttons: readonly SyntheticBtnSpec[]) => {
      const dom = buildConsentDom({
        banners: [{ id: 'gdpr', text: 'Manage your cookie consent', buttons }],
      });
      const fake = createFakePage({
        evaluateHandle: async (fn, arg) =>
          createFakeHandle(typeof fn === 'function' ? fn(arg) : undefined, async () => {
            clicks += 1;
          }),
      });
      return withSyntheticGlobals(dom, () =>
        handleConsentSurface(fake.page, { mode: 'dismiss', ownedPage: true }),
      );
    };

    // Mutating / unsafe controls all filtered out => rejectCount === 0 => aborted-ambiguous, 0 clicks
    const unsafeRes = await runDismiss([
      { text: 'Reject All', typeAttr: 'submit', propType: 'submit', inForm: true },
      { text: 'Reject All', tagName: 'A', href: 'https://evil.test/buy' },
      { text: 'Reject All', insideButton: true },
      { text: 'Reject All', disabled: true },
      { text: 'Reject All', title: 'Accept and subscribe' },
      { text: 'Accept All' },
    ]);
    expect(unsafeRes.actionTaken).toBe('aborted-ambiguous');
    expect(unsafeRes.dismissed).toBe(false);
    expect(clicks).toBe(0);

    // Multiple safe reject buttons (rejectCount === 2) => aborted-ambiguous, 0 clicks
    const multiRes = await runDismiss([
      { text: 'Reject All' },
      { text: 'Essential Only' },
    ]);
    expect(multiRes.actionTaken).toBe('aborted-ambiguous');
    expect(clicks).toBe(0);
  });
});
