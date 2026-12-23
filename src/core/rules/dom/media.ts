import { round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { CoordUnit, ReportLang } from '../../types/base.js';
import type { PageDomMeta } from '../../types/signals.js';
import { makeSyntheticAtom, type DomCandidate } from './page.js';

export function collectDistortedImages(
  pageMeta: PageDomMeta | undefined,
  unit: CoordUnit,
  lang: ReportLang,
  push: (finding: DomCandidate) => void,
): void {
  if (!pageMeta?.distortedImages || pageMeta.distortedImages.length === 0) return;
  for (const img of pageMeta.distortedImages) {
    if (!img.broken && !(Number.isFinite(img.aspectRatioFactor) && img.aspectRatioFactor >= 1.18)) {
      continue;
    }
    const imgAtom = makeSyntheticAtom('img-distort', 'img', img.label, img.selector, img.rect);
    if (img.broken) {
      push({
        rule: 'image-aspect-distortion',
        details: [img.naturalWidth, img.naturalHeight, img.renderedWidth, img.renderedHeight],
        axis: 'optical',
        severity: 'error',
        subject: imgAtom,
        anchor: imgAtom,
        deltaPx: 0,
        crossRegion: false,
        message: pickLang(
          lang,
          `图片加载失败或裂图：${img.label} 原始尺寸为 0×0（渲染区域 ${round2(img.renderedWidth)}×${round2(img.renderedHeight)}${unit}）`,
          `Broken image detected: ${img.label} has natural size 0×0 (rendered box ${round2(img.renderedWidth)}×${round2(img.renderedHeight)}${unit})`,
        ),
        spacingMetrics: {
          kind: 'media',
          measuredPx: 0,
          expectedPx: 1,
          highlightRect: img.rect,
          unit,
        },
      });
    } else {
      const factor = round2(img.aspectRatioFactor);
      push({
        rule: 'image-aspect-distortion',
        details: [img.naturalWidth, img.naturalHeight, img.renderedWidth, img.renderedHeight],
        axis: 'optical',
        severity: factor >= 1.35 ? 'error' : 'warn',
        subject: imgAtom,
        anchor: imgAtom,
        deltaPx: round2((factor - 1) * 100),
        crossRegion: false,
        message: pickLang(
          lang,
          `图片比例拉伸变形：${img.label} 原图 ${img.naturalWidth}×${img.naturalHeight}，渲染 ${round2(img.renderedWidth)}×${round2(img.renderedHeight)}${unit}（宽高比失真 ${factor}×，建议设置 object-fit: cover/contain）`,
          `Distorted image aspect ratio: ${img.label} natural ${img.naturalWidth}×${img.naturalHeight} rendered at ${round2(img.renderedWidth)}×${round2(img.renderedHeight)}${unit} (${factor}× distortion; consider object-fit: cover/contain)`,
        ),
        spacingMetrics: {
          kind: 'media',
          measuredPx: factor,
          expectedPx: 1,
          highlightRect: img.rect,
          unit,
        },
      });
    }
  }
}
