import type { DistortedImageSignal } from '../../../../../core/types/signals.js';
import { getComposedParent, isComposedDescendantOrSame } from '../../../page-shared/composed.js';
import { parseCssRgba } from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import { MAX_DISTORTED_IMAGES, MAX_HEALTHY_IMAGES } from '../../wire/limits.js';
import { MIN_VISIBLE_OPACITY, type ExtractorContext } from '../context.js';
import type { SampleResult } from '../sample.js';
import type { VisibilityResult } from '../visibility/cull.js';

export interface HealthyImageSample {
  readonly selector: string;
  readonly label: string;
}

export interface ImageSignalsResult {
  readonly distortedImages: DistortedImageSignal[];
  readonly healthyImages: HealthyImageSample[];
  readonly imagesTruncated: boolean;
}

const IMAGE_SCAN_CAP = MAX_DISTORTED_IMAGES + MAX_HEALTHY_IMAGES + 40;

export function collectImageSignals(
  ctx: ExtractorContext,
  sample: SampleResult,
  visibility: VisibilityResult,
): ImageSignalsResult {
  const { vw, vh, getRect, getStyle, isVisibleWithinClippingAncestors, buildSelector, buildLabel } = ctx;
  const { getHitElementsAt } = visibility;
  const distortedImages: DistortedImageSignal[] = [];
  const healthyImages: HealthyImageSample[] = [];
  let imagesTruncated = false;
  const imgs = sample.select<HTMLImageElement>('img', IMAGE_SCAN_CAP + 1);
  if (imgs.length > IMAGE_SCAN_CAP) {
    imagesTruncated = true;
  }
  const scanLimit = Math.min(imgs.length, IMAGE_SCAN_CAP);

  for (let ii = 0; ii < scanLimit; ii++) {
    const imgEl = imgs[ii];
    if (imgEl.hidden || imgEl.getAttribute('aria-hidden') === 'true') continue;
    let imgHiddenByStyle = false;
    let curImgAnc: HTMLElement | null = imgEl;
    for (let d = 0; curImgAnc && curImgAnc !== document.documentElement && d < 6; d++) {
      if (curImgAnc.hidden) {
        imgHiddenByStyle = true;
        break;
      }
      const cs = getStyle(curImgAnc);
      if (
        cs.display === 'none' ||
        (curImgAnc === imgEl && cs.visibility === 'hidden') ||
        Number.parseFloat(cs.opacity) < MIN_VISIBLE_OPACITY
      ) {
        imgHiddenByStyle = true;
        break;
      }
      curImgAnc = getComposedParent(curImgAnc);
    }
    if (imgHiddenByStyle) continue;
    const ir = getRect(imgEl);
    if (ir.width < 20 || ir.height < 20 || !isVisibleWithinClippingAncestors(imgEl)) continue;
    const isBroken = imgEl.complete && imgEl.naturalWidth === 0;
    if (isBroken) {
      const rawImgSrc = (imgEl.currentSrc || imgEl.getAttribute('src') || '').trim();
      if (!rawImgSrc) continue;
      const visL = Math.max(0, ir.left);
      const visT = Math.max(0, ir.top);
      const visR = Math.min(vw, ir.right);
      const visB = Math.min(vh, ir.bottom);
      const visW = visR - visL;
      const visH = visB - visT;
      if (visW < 8 || visH < 8) continue;
      const imgMidX = ir.left + ir.width / 2;
      const imgMidY = ir.top + ir.height / 2;
      if (
        imgEl.loading === 'lazy' &&
        (visW < 24 || visH < 24 || imgMidX < 0 || imgMidX > vw || imgMidY < 0 || imgMidY > vh)
      ) {
        continue;
      }
      if (typeof document.elementsFromPoint === 'function') {
        const isPointCoveredByOpaque = (px: number, py: number): boolean => {
          const hits = getHitElementsAt(px, py);
          for (let hi = 0; hi < hits.length; hi++) {
            const h = hits[hi];
            if (isComposedDescendantOrSame(imgEl, h) || isComposedDescendantOrSame(h, imgEl)) {
              return false;
            }
            const hs = getStyle(h);
            if (
              hs.display === 'none' ||
              hs.visibility === 'hidden' ||
              Number.parseFloat(hs.opacity) < 0.85
            ) {
              continue;
            }
            if (h.tagName === 'IMG' && (h as HTMLImageElement).naturalWidth > 0) return true;
            if (h.tagName === 'VIDEO' || h.tagName === 'CANVAS') return true;
            const bg = parseCssRgba(hs.backgroundColor);
            if ((bg && bg[3] >= 0.85) || hs.backgroundImage.includes('url(')) return true;
          }
          return false;
        };
        const cx = Math.max(1, Math.min(vw - 1, (visL + visR) / 2));
        const cy = Math.max(1, Math.min(vh - 1, (visT + visB) / 2));
        const dx = Math.min(16, visW * 0.25);
        if (
          isPointCoveredByOpaque(cx, cy) &&
          isPointCoveredByOpaque(Math.max(1, Math.min(vw - 1, visL + dx)), cy) &&
          isPointCoveredByOpaque(Math.max(1, Math.min(vw - 1, visR - dx)), cy)
        ) {
          continue;
        }
      }
      if (distortedImages.length < MAX_DISTORTED_IMAGES) {
        distortedImages.push({
          selector: buildSelector(imgEl),
          label: buildLabel(imgEl),
          rect: toBoxRect(ir),
          naturalWidth: 0,
          naturalHeight: 0,
          renderedWidth: round2(ir.width),
          renderedHeight: round2(ir.height),
          broken: true,
          aspectRatioFactor: 0,
        });
      } else {
        imagesTruncated = true;
      }
      continue;
    }
    if (imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
      const is = getStyle(imgEl);
      const fit = is.objectFit;
      const imgSrc = (imgEl.currentSrc || imgEl.src || '').trim().toLowerCase();
      const imgPath = imgSrc.split(/[?#]/, 1)[0];
      const isSvg = imgSrc.startsWith('data:image/svg+xml') || imgPath.endsWith('.svg');
      const isFitPreserved =
        fit === 'cover' || fit === 'contain' || fit === 'scale-down' || fit === 'none';

      let distorted = false;
      if (!isFitPreserved && !isSvg) {
        const natRatio = imgEl.naturalWidth / imgEl.naturalHeight;
        const renRatio = ir.width / ir.height;
        const factor = round2(Math.max(natRatio / renRatio, renRatio / natRatio));
        if (factor >= 1.18) {
          distorted = true;
          if (distortedImages.length < MAX_DISTORTED_IMAGES) {
            distortedImages.push({
              selector: buildSelector(imgEl),
              label: buildLabel(imgEl),
              rect: toBoxRect(ir),
              naturalWidth: imgEl.naturalWidth,
              naturalHeight: imgEl.naturalHeight,
              renderedWidth: round2(ir.width),
              renderedHeight: round2(ir.height),
              broken: false,
              aspectRatioFactor: factor,
            });
          } else {
            imagesTruncated = true;
          }
        }
      }
      if (!distorted) {
        if (healthyImages.length < MAX_HEALTHY_IMAGES) {
          healthyImages.push({
            selector: buildSelector(imgEl),
            label: buildLabel(imgEl),
          });
        } else {
          imagesTruncated = true;
        }
      }
    }
  }
  return { distortedImages, healthyImages, imagesTruncated };
}
