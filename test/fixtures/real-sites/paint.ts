import { createPixelImage, type VisualAtom } from '../../../src/index.js';
import type { Control } from './cases.js';

// Draw at DPR 2 without a font rasterizer. Break wide patches into narrow strokes.
export function paint(viewport: { width: number; height: number }, controls: readonly Control[]) {
  const decodedScreenshot = createPixelImage(viewport.width * 2, viewport.height * 2);
  decodedScreenshot.data.fill(255);
  const fill = (x: number, y: number, w: number, h: number, rgb: number, strokes = false) => {
    const color = [rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255];
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) {
        if (strokes && (col - x) % 8 >= 5 && col < x + w - 3) continue;
        decodedScreenshot.data.set(color, (row * decodedScreenshot.width + col) * 4);
      }
    }
  };
  const atoms = controls.map((control): VisualAtom => {
    const { id, bounds, text, tag, font, radius, background, foreground, marks } = control;
    const [left, top, right, bottom] = bounds;
    const [x, y, endX, endY] = bounds.map(n => Math.round(n * 2));
    fill(x, y, endX - x, endY - y, background);
    for (const [dx, dy, w, h] of marks) {
      fill(x + dx * 2, y + dy * 2, w * 2, h * 2, foreground, w > 20);
    }
    const subKind = tag === 'button' ? 'button' : 'pill';
    return {
      id, kind: 'control', subKind, controlTag: subKind, tag, text, label: text,
      selector: '#' + id, regionId: 'row', ancestorAtomIds: [],
      hasDistinctSurface: true, isPillCandidate: true, hasLeadingIcon: control.leadingIcon,
      borderRadiusPx: radius, fontSizePx: font[0], fontWeight: font[1],
      rect: { left, top, right, bottom, width: right - left, height: bottom - top,
        midX: (left + right) / 2, midY: (top + bottom) / 2 },
    };
  });
  return { atoms, viewport, decodedScreenshot, scaleFactor: 2 };
}
