import type { BoxRect, PixelImage, VisualAtom } from '../../../src/index.js';

export function makeRect(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

export function makeAtom(
  id: string,
  rect: BoxRect,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${id}"`,
    text: id,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect,
    ...overrides,
  };
}

export function fillRect(
  img: PixelImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgb: readonly [number, number, number],
): void {
  const rx0 = Math.max(0, Math.floor(x0));
  const ry0 = Math.max(0, Math.floor(y0));
  const rx1 = Math.min(img.width, Math.ceil(x1));
  const ry1 = Math.min(img.height, Math.ceil(y1));
  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0; x < rx1; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
}

export function drawOffCenterPill(
  img: PixelImage,
  rect: BoxRect,
  scaleFactor: number,
  textOffsetTop = 3,
  textHeight = 10,
): void {
  const s = scaleFactor;
  fillRect(
    img,
    rect.left * s,
    rect.top * s,
    rect.right * s,
    rect.bottom * s,
    [226, 232, 240],
  );
  const textLeft = rect.left + 12;
  const textRight = rect.right - 12;
  const textTop = rect.top + textOffsetTop;
  const textBottom = textTop + textHeight;
  fillRect(img, textLeft * s, textTop * s, textRight * s, textBottom * s, [15, 23, 42]);
}
