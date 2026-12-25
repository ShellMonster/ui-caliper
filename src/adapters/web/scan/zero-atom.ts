import type { Page } from 'playwright';
import { classifyUnscorableReason } from '../../../core/coverage/classify.js';
import type { PixelFallbackProjection } from '../../../core/coverage/render-evidence.js';
import { analyzePixelFallback } from '../../../core/pixel-fallback.js';
import type { ReadState, UnscorableReason } from '../../../core/types/observation.js';

export interface ZeroAtomSurfaceHints {
  readonly hasCanvas: boolean;
  readonly hasWebgl: boolean;
  readonly hasVideo: boolean;
  readonly hasScripts: boolean;
  readonly hasAuthForm: boolean;
  readonly hasBotChallengeMarkers: boolean;
  readonly hasCrossOriginMainIframe: boolean;
  readonly visibleTextSample: string;
}

export async function probeZeroAtomSurfaceHints(page: Page): Promise<ZeroAtomSurfaceHints> {
  return page
    .evaluate(() => {
      const canvases = document.querySelectorAll('canvas');
      const hasCanvas = canvases.length > 0;
      let hasWebgl = false;
      for (let i = 0; i < canvases.length && i < 8; i++) {
        const c = canvases[i] as HTMLCanvasElement;
        if (c.getAttribute('data-engine') || c.className.toLowerCase().includes('webgl')) {
          hasWebgl = true;
        }
        try {
          if (c.getContext('webgl2') || c.getContext('webgl')) hasWebgl = true;
        } catch {
          // ignore
        }
      }
      const hasVideo = document.querySelectorAll('video').length > 0;
      const hasScripts = document.scripts.length > 0;
      const hasAuthForm = Boolean(document.querySelector('input[type="password"]'));
      const hasBotChallengeMarkers = Boolean(
        document.querySelector(
          'iframe[src*="recaptcha" i], iframe[src*="hcaptcha" i], iframe[src*="turnstile" i], .cf-turnstile, .g-recaptcha, .h-captcha, #challenge-form',
        ),
      );
      let hasCrossOriginMainIframe = false;
      const iframes = document.querySelectorAll('iframe');
      const vw = window.innerWidth || 1;
      const vh = window.innerHeight || 1;
      for (let i = 0; i < iframes.length && i < 8; i++) {
        const ifr = iframes[i];
        const r = ifr.getBoundingClientRect();
        if (r.width >= vw * 0.5 && r.height >= vh * 0.4) {
          try {
            if (!ifr.contentDocument) hasCrossOriginMainIframe = true;
          } catch {
            hasCrossOriginMainIframe = true;
          }
        }
      }
      const visibleTextSample = (document.body?.innerText || document.body?.textContent || '')
        .trim()
        .slice(0, 600);
      return {
        hasCanvas,
        hasWebgl,
        hasVideo,
        hasScripts,
        hasAuthForm,
        hasBotChallengeMarkers,
        hasCrossOriginMainIframe,
        visibleTextSample,
      };
    })
    .catch(() => ({
      hasCanvas: false,
      hasWebgl: false,
      hasVideo: false,
      hasScripts: false,
      hasAuthForm: false,
      hasBotChallengeMarkers: false,
      hasCrossOriginMainIframe: false,
      visibleTextSample: '',
    }));
}

export async function evaluateZeroAtomFallback(params: {
  readonly page: Page;
  readonly decodedScreenshot?: Parameters<typeof analyzePixelFallback>[0];
  readonly opticalSkipReason?: string;
  readonly scaleFactor: number;
  readonly atomCount: number;
  readonly domNodesVisited: number;
  readonly httpStatus?: number;
  readonly title: string;
  readonly redirectedFrom?: string;
  readonly safeEffectiveUrl: string;
  readonly hasConsentWall?: boolean;
}): Promise<{
  readonly pixelFallback: ReadState<PixelFallbackProjection>;
  readonly unscorableReason?: UnscorableReason;
}> {
  const hints = await probeZeroAtomSurfaceHints(params.page);
  let nonUniformInkRatio: number | undefined;
  let pixelFallback: ReadState<PixelFallbackProjection>;
  if (params.decodedScreenshot) {
    const fb = analyzePixelFallback(params.decodedScreenshot, {
      hasCanvas: hints.hasCanvas,
      hasWebgl: hints.hasWebgl,
      hasVideo: hints.hasVideo,
      scaleFactor: params.scaleFactor,
    });
    nonUniformInkRatio = fb.nonUniformInkRatio;
    pixelFallback = {
      state: 'measured',
      data: {
        dominantSurface: fb.dominantSurface,
        nonUniformInkRatio: fb.nonUniformInkRatio,
        ...(fb.estimatedContentBounds
          ? { estimatedContentBounds: fb.estimatedContentBounds }
          : {}),
      },
      truncated: false,
    };
  } else {
    pixelFallback = {
      state: 'not-run',
      reason: params.opticalSkipReason ?? 'no-screenshot',
    };
  }

  const cls = classifyUnscorableReason({
    atomCount: params.atomCount,
    domNodesVisited: params.domNodesVisited,
    httpStatus: params.httpStatus,
    title: params.title,
    visibleTextSample: hints.visibleTextSample,
    redirectedFrom: params.redirectedFrom,
    effectiveUrl: params.safeEffectiveUrl,
    hasAuthForm: hints.hasAuthForm,
    hasConsentWall: params.hasConsentWall,
    hasBotChallengeMarkers: hints.hasBotChallengeMarkers,
    hasCrossOriginMainIframe: hints.hasCrossOriginMainIframe,
    hasCanvas: hints.hasCanvas,
    hasWebgl: hints.hasWebgl,
    hasScripts: hints.hasScripts,
    nonUniformInkRatio,
  });

  return {
    pixelFallback,
    ...(cls.unscorable && cls.reason ? { unscorableReason: cls.reason } : {}),
  };
}
