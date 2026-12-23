import type { UnscorableReason } from '../types/observation.js';

export interface UnscorableClassificationInput {
  readonly atomCount: number;
  readonly domNodesVisited: number;
  readonly httpStatus?: number;
  readonly title?: string;
  readonly visibleTextSample?: string;
  readonly redirectedFrom?: string;
  readonly effectiveUrl?: string;
  readonly hasAuthForm?: boolean;
  readonly hasConsentWall?: boolean;
  readonly hasBotChallengeMarkers?: boolean;
  readonly hasCrossOriginMainIframe?: boolean;
  readonly hasCanvas?: boolean;
  readonly hasWebgl?: boolean;
  readonly hasScripts?: boolean;
  readonly nonUniformInkRatio?: number;
  readonly navigationFailed?: boolean;
}

export interface UnscorableClassification {
  readonly unscorable: boolean;
  readonly reason?: UnscorableReason;
  readonly detail?: string;
}

const BOT_DEFENSE_RE =
  /(?:just a moment|checking your browser|verify you are human|attention required|cloudflare|access denied|ddos-guard|captcha|recaptcha|turnstile|bot detection|security check)/i;

const AUTH_URL_RE = /(?:\/login\b|\/signin\b|\/sign-in\b|\/auth\b|\/sso\b|\/oauth\b)/i;
const AUTH_TEXT_RE = /(?:sign in|log in|forgot password|enter your password|登录|请先登录|账号登录)/i;
const CONSENT_TEXT_RE =
  /(?:cookie settings|cookie preferences|manage cookies|accept all cookies|we value your privacy|consent preferences|privacy choices)/i;

/**
 * Deterministic `UnscorableReason` taxonomy classifier.
 * Never masquerades navigation failures as unscorable (navigation errors remain phase/error).
 * Distinguishes bot defense, auth wall, consent wall, cross-origin iframe, WebGL/canvas-only,
 * blank paint, unhydrated SPA shell, empty document, and zero visible atoms.
 */
export function classifyUnscorableReason(
  input: UnscorableClassificationInput,
): UnscorableClassification {
  if (input.navigationFailed) {
    return { unscorable: false };
  }

  const titleAndText = `${input.title ?? ''} ${input.visibleTextSample ?? ''}`.trim();

  // 1. Bot defense / WAF challenge (even if a challenge widget renders a few atoms)
  if (
    input.hasBotChallengeMarkers ||
    ((input.httpStatus === 403 || input.httpStatus === 429 || input.httpStatus === 503) &&
      BOT_DEFENSE_RE.test(titleAndText)) ||
    (input.atomCount <= 3 && BOT_DEFENSE_RE.test(titleAndText))
  ) {
    return {
      unscorable: true,
      reason: 'blocked-bot-defense',
      detail: 'Page gated by bot defense or anti-automation challenge',
    };
  }

  // 2. Auth wall (explicit redirect to login or login gate with minimal non-app atoms)
  const redirectedToAuth =
    Boolean(input.redirectedFrom && input.effectiveUrl && input.redirectedFrom !== input.effectiveUrl) &&
    AUTH_URL_RE.test(input.effectiveUrl ?? '') &&
    !AUTH_URL_RE.test(input.redirectedFrom ?? '');
  if (redirectedToAuth || (input.hasAuthForm && input.atomCount <= 4 && AUTH_TEXT_RE.test(titleAndText))) {
    return {
      unscorable: true,
      reason: 'auth-wall',
      detail: 'Page requires authentication before rendering target content',
    };
  }

  // 3. Blocking consent wall
  if (input.hasConsentWall && input.atomCount <= 4) {
    return {
      unscorable: true,
      reason: 'consent-wall',
      detail: 'Page blocked by full-surface consent gate',
    };
  }
  if (input.atomCount === 0 && CONSENT_TEXT_RE.test(titleAndText)) {
    return {
      unscorable: true,
      reason: 'consent-wall',
      detail: 'Page shows consent text with zero scorable content atoms',
    };
  }

  // If scorable atoms exist beyond gate cases, view is scorable.
  if (input.atomCount > 0) {
    return { unscorable: false };
  }

  // 4. Cross-origin dominant iframe
  if (input.hasCrossOriginMainIframe) {
    return {
      unscorable: true,
      reason: 'cross-origin-iframe',
      detail: 'Primary surface rendered inside an unreadable cross-origin iframe',
    };
  }

  // 5. WebGL / Canvas-only surface
  if (input.hasWebgl) {
    return {
      unscorable: true,
      reason: 'webgl-scene',
      detail: 'Primary surface is a WebGL scene without DOM layout atoms',
    };
  }
  if (input.hasCanvas) {
    return {
      unscorable: true,
      reason: 'canvas-only',
      detail: 'Primary surface is a 2D canvas without DOM layout atoms',
    };
  }

  // 6. Blank paint (confirmed via pixel fallback)
  if (input.nonUniformInkRatio !== undefined && input.nonUniformInkRatio < 0.005) {
    return {
      unscorable: true,
      reason: 'blank-paint',
      detail: 'Captured frame is visually blank (<0.5% non-uniform pixels)',
    };
  }

  // 7. Unhydrated SPA shell (scripted page with tiny DOM skeleton and zero atoms)
  if (input.hasScripts && input.domNodesVisited > 0 && input.domNodesVisited < 40) {
    return {
      unscorable: true,
      reason: 'unhydrated-spa-shell',
      detail: 'Scripted SPA shell did not hydrate visible UI atoms',
    };
  }

  // 8. Empty document
  if (input.domNodesVisited <= 5) {
    return {
      unscorable: true,
      reason: 'empty-document',
      detail: 'Document body contains negligible or no DOM nodes',
    };
  }

  // 9. Zero visible atoms despite populated DOM
  return {
    unscorable: true,
    reason: 'zero-visible-atoms',
    detail: 'DOM nodes exist but zero visible scorable atoms survived visibility checks',
  };
}
