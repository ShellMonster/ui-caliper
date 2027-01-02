import type { PixelImage } from '../../../src/core/png-codec.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';

export function fillRect(
  img: PixelImage,
  x: number,
  y: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(img.width, Math.round(x + w));
  const y1 = Math.min(img.height, Math.round(y + h));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const idx = (py * img.width + px) * 4;
      img.data[idx] = rgba[0];
      img.data[idx + 1] = rgba[1];
      img.data[idx + 2] = rgba[2];
      img.data[idx + 3] = rgba[3];
    }
  }
}

export function drawSyntheticPill(
  img: PixelImage,
  scale: number,
  pill: { left: number; top: number; width: number; height: number },
  textBlock: { topGap: number; bottomGap: number; leftPad?: number; rightPad?: number },
  opts: {
    pillBg?: readonly [number, number, number, number];
    inkColor?: readonly [number, number, number, number];
    leadingIcon?: boolean;
  } = {},
): void {
  const pillBg = opts.pillBg ?? [226, 238, 255, 255];
  const inkColor = opts.inkColor ?? [15, 23, 42, 255];
  const x = pill.left * scale;
  const y = pill.top * scale;
  const w = pill.width * scale;
  const h = pill.height * scale;
  fillRect(img, x, y, w, h, pillBg);

  const inkTop = (pill.top + textBlock.topGap) * scale;
  const inkBottom = (pill.top + pill.height - textBlock.bottomGap) * scale;
  const inkH = Math.max(2, inkBottom - inkTop);
  const leftPad = (textBlock.leftPad ?? 14) * scale;
  const rightPad = (textBlock.rightPad ?? 14) * scale;

  let textStartX = x + leftPad;
  if (opts.leadingIcon) {
    const iconSize = Math.round(10 * scale);
    const iconY = Math.round(y + (h - iconSize) / 2);
    fillRect(img, x + 8 * scale, iconY, iconSize, iconSize, inkColor);
    textStartX = x + 28 * scale;
  }

  const availW = Math.max(10 * scale, x + w - rightPad - textStartX);
  const charCount = 4;
  const gapPx = 2 * scale;
  const charW = Math.max(3 * scale, (availW - gapPx * (charCount - 1)) / charCount);
  for (let i = 0; i < charCount; i++) {
    fillRect(img, textStartX + i * (charW + gapPx), inkTop, charW, inkH, inkColor);
  }
}

export function makePillAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  text: string,
  regionId = 'reg-1',
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'pill',
    tag: 'Chip',
    label: `Chip "${text}"`,
    text,
    selector: `Chip#${id}`,
    regionId,
    ancestorAtomIds: [],
    isPillCandidate: true,
    rect: {
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      midX: left + width / 2,
      midY: top + height / 2,
    },
  };
}

function crc32Raw(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function makeRawChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.allocUnsafe(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, 'ascii');
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32Raw(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}
