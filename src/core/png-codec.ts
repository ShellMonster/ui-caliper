import { deflateSync, inflateSync } from 'node:zlib';
import type { CropRect } from './types/bounds.js';

export interface PixelImage {
  readonly width: number;
  readonly height: number;
  /** Tightly packed RGBA8888 pixels (length === width * height * 4). */
  readonly data: Uint8ClampedArray;
}

// Private symbol travels through the native adapters' option spreads only during
// a scan. Public snapshots never retain decoded pixels or trust caller-supplied RGBA.
const frameKey = Symbol('validated PNG frame');

export function createPngFrame() {
  const pixels = new Map<Buffer, PixelImage>();
  return { options: { [frameKey]: pixels }, release: () => pixels.clear() };
}

export function framePixels(options: object): Map<Buffer, PixelImage> | undefined {
  return (options as { [frameKey]?: Map<Buffer, PixelImage> })[frameKey];
}

export const MAX_PNG_DIMENSION = 16_384;
export const MAX_PNG_PIXELS = 40_000_000; // ~160 MB RGBA cap (covers 8K / 3x tall captures while preventing OOM)
export const MAX_PNG_INPUT_BYTES = 64 * 1024 * 1024;
export const MAX_PNG_IDAT_BYTES = 48 * 1024 * 1024;
export const MAX_PNG_INFLATED_BYTES = 256 * 1024 * 1024;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function channelsForColorType(colorType: number): number {
  switch (colorType) {
    case 0:
      return 1; // Grayscale
    case 2:
      return 3; // RGB
    case 3:
      return 1; // Indexed palette
    case 4:
      return 2; // Grayscale + Alpha
    case 6:
      return 4; // RGBA
    default:
      throw new Error(`Unsupported PNG color type: ${colorType}`);
  }
}

function validateBitDepthForColorType(colorType: number, bitDepth: number): void {
  if (colorType === 3) {
    if (bitDepth !== 8) {
      throw new Error(`Unsupported PNG bit depth ${bitDepth} for indexed colorType 3 (supported: 8)`);
    }
    return;
  }
  if (bitDepth !== 8 && bitDepth !== 16) {
    throw new Error(`Unsupported PNG bit depth ${bitDepth} for colorType ${colorType} (supported: 8, 16)`);
  }
}

export function createPixelImage(
  width: number,
  height: number,
  fill: readonly [number, number, number, number] = [0, 0, 0, 0],
): PixelImage {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > MAX_PNG_DIMENSION ||
    height > MAX_PNG_DIMENSION
  ) {
    throw new RangeError(`Invalid PixelImage dimensions: ${width}x${height}`);
  }
  if (width * height > MAX_PNG_PIXELS) {
    throw new RangeError(
      `PixelImage pixel count ${width * height} exceeds limit ${MAX_PNG_PIXELS}`,
    );
  }
  const data = new Uint8ClampedArray(width * height * 4);
  const [r, g, b, a] = fill;
  if (r !== 0 || g !== 0 || b !== 0 || a !== 0) {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { width, height, data };
}

export function clonePixelImage(img: PixelImage): PixelImage {
  return {
    width: img.width,
    height: img.height,
    data: new Uint8ClampedArray(img.data),
  };
}

/**
 * Zero-dependency PNG decoder supporting standard non-interlaced 8-bit/16-bit
 * Grayscale, RGB, Indexed (PLTE+tRNS), GrayAlpha, and RGBA images with full CRC32,
 * chunk ordering, tRNS transparency, and bounded memory / zip-bomb protection.
 */
export function decodePng(buffer: Buffer): PixelImage {
  if (buffer.length > MAX_PNG_INPUT_BYTES) {
    throw new RangeError(
      `PNG input size ${buffer.length} bytes exceeds limit ${MAX_PNG_INPUT_BYTES}`,
    );
  }
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG signature');
  }

  let hasIhdr = false;
  let hasIend = false;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let compression = 0;
  let filterMethod = 0;
  let interlace = 0;
  let palette: Buffer | undefined;
  let trns: Buffer | undefined;
  let totalIdatBytes = 0;
  const idatChunks: Buffer[] = [];

  let offset = 8;
  let chunkIndex = 0;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (length > MAX_PNG_INPUT_BYTES || dataEnd + 4 > buffer.length) {
      throw new Error(`Truncated PNG chunk "${type}"`);
    }

    // Verify chunk CRC32 (covers type + chunkData)
    const expectedCrc = buffer.readUInt32BE(dataEnd);
    const actualCrc = crc32(buffer.subarray(offset + 4, dataEnd));
    if (actualCrc !== expectedCrc) {
      throw new Error(`PNG chunk "${type}" CRC mismatch`);
    }

    const chunkData = buffer.subarray(dataStart, dataEnd);

    if (chunkIndex === 0 && type !== 'IHDR') {
      throw new Error(`PNG first chunk must be IHDR, got "${type}"`);
    }

    if (type === 'IHDR') {
      if (hasIhdr || length !== 13) {
        throw new Error('Invalid or duplicate PNG IHDR chunk');
      }
      hasIhdr = true;
      width = chunkData.readUInt32BE(0);
      height = chunkData.readUInt32BE(4);
      bitDepth = chunkData[8];
      colorType = chunkData[9];
      compression = chunkData[10];
      filterMethod = chunkData[11];
      interlace = chunkData[12];
    } else if (type === 'PLTE') {
      if (idatChunks.length > 0) {
        throw new Error('PNG PLTE chunk must appear before IDAT');
      }
      if (length === 0 || length % 3 !== 0 || length > 768) {
        throw new Error(`Invalid PNG PLTE length: ${length}`);
      }
      palette = chunkData;
    } else if (type === 'tRNS') {
      if (idatChunks.length > 0) {
        throw new Error('PNG tRNS chunk must appear before IDAT');
      }
      trns = chunkData;
    } else if (type === 'IDAT') {
      totalIdatBytes += length;
      if (totalIdatBytes > MAX_PNG_IDAT_BYTES) {
        throw new RangeError(
          `PNG IDAT size ${totalIdatBytes} bytes exceeds limit ${MAX_PNG_IDAT_BYTES}`,
        );
      }
      idatChunks.push(chunkData);
    } else if (type === 'IEND') {
      if (length !== 0) {
        throw new Error(`Invalid PNG IEND length: ${length}`);
      }
      hasIend = true;
      break;
    }

    chunkIndex++;
    offset = dataEnd + 4;
  }

  if (!hasIhdr || !hasIend || idatChunks.length === 0) {
    throw new Error('Incomplete PNG stream: missing IHDR, IDAT, or IEND');
  }
  if (width <= 0 || height <= 0 || width > MAX_PNG_DIMENSION || height > MAX_PNG_DIMENSION) {
    throw new RangeError(`Invalid PNG dimensions: ${width}x${height}`);
  }
  if (width * height > MAX_PNG_PIXELS) {
    throw new RangeError(
      `PNG pixel count ${width * height} exceeds safe limit ${MAX_PNG_PIXELS}`,
    );
  }
  if (compression !== 0 || filterMethod !== 0) {
    throw new Error(`Unsupported PNG compression/filter method: ${compression}/${filterMethod}`);
  }
  if (interlace !== 0) {
    throw new Error('Interlaced (Adam7) PNG images are not supported');
  }
  const channels = channelsForColorType(colorType);
  validateBitDepthForColorType(colorType, bitDepth);

  if (colorType === 3 && !palette) {
    throw new Error('Indexed PNG missing PLTE chunk');
  }
  if (trns) {
    if (colorType === 0 && trns.length !== 2) {
      throw new Error(`Invalid PNG tRNS length ${trns.length} for grayscale colorType 0`);
    }
    if (colorType === 2 && trns.length !== 6) {
      throw new Error(`Invalid PNG tRNS length ${trns.length} for RGB colorType 2`);
    }
    if (colorType === 4 || colorType === 6) {
      throw new Error(`PNG tRNS chunk is invalid for colorType ${colorType} with alpha channel`);
    }
  }

  const bytesPerSample = bitDepth / 8;
  const bpp = channels * bytesPerSample;
  const stride = width * bpp;
  const expectedLen = (stride + 1) * height;
  if (expectedLen > MAX_PNG_INFLATED_BYTES) {
    throw new RangeError(
      `PNG decoded scanline size ${expectedLen} bytes exceeds limit ${MAX_PNG_INFLATED_BYTES}`,
    );
  }

  const inflated = inflateSync(Buffer.concat(idatChunks), {
    maxOutputLength: Math.min(MAX_PNG_INFLATED_BYTES, expectedLen + 65_536),
  });
  if (inflated.length < expectedLen) {
    throw new Error(`PNG IDAT too short: expected ${expectedLen} bytes, got ${inflated.length}`);
  }

  const out = new Uint8ClampedArray(width * height * 4);
  let prevRow = new Uint8Array(stride);
  let currRow = new Uint8Array(stride);
  const trnsGray = colorType === 0 && trns ? trns.readUInt16BE(0) : -1;
  const trnsR = colorType === 2 && trns ? trns.readUInt16BE(0) : -1;
  const trnsG = colorType === 2 && trns ? trns.readUInt16BE(2) : -1;
  const trnsB = colorType === 2 && trns ? trns.readUInt16BE(4) : -1;

  const step = bytesPerSample;
  const readSample16 = (off: number) => (currRow[off] << 8) | currRow[off + 1];

  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1) + 1;
    const filter = inflated[start - 1];
    if (filter === 0) {
      currRow.set(inflated.subarray(start, start + stride));
    } else if (filter === 1) {
      for (let i = 0; i < stride; i++) {
        currRow[i] = inflated[start + i] + (i >= bpp ? currRow[i - bpp] : 0);
      }
    } else if (filter === 2) {
      for (let i = 0; i < stride; i++) currRow[i] = inflated[start + i] + prevRow[i];
    } else if (filter === 3 || filter === 4) {
      for (let i = 0; i < stride; i++) {
        const left = i >= bpp ? currRow[i - bpp] : 0;
        const up = prevRow[i];
        const predictor = filter === 3
          ? (left + up) >>> 1
          : paethPredictor(left, up, i >= bpp ? prevRow[i - bpp] : 0);
        currRow[i] = inflated[start + i] + predictor;
      }
    } else {
      throw new Error(`Unsupported PNG scanline filter type: ${filter}`);
    }

    const outRowOff = y * width * 4;
    if (colorType === 6 && bitDepth === 8) {
      out.set(currRow, outRowOff);
    } else {
      for (let x = 0; x < width; x++) {
        const src = x * bpp;
        const dst = outRowOff + x * 4;
        if (colorType === 6) {
          out[dst] = currRow[src];
          out[dst + 1] = currRow[src + step];
          out[dst + 2] = currRow[src + step * 2];
          out[dst + 3] = currRow[src + step * 3];
        } else if (colorType === 2) {
          out[dst] = currRow[src];
          out[dst + 1] = currRow[src + step];
          out[dst + 2] = currRow[src + step * 2];
          const isTransparent =
            trns !== undefined &&
            (bitDepth === 16
              ? readSample16(src) === trnsR &&
                readSample16(src + 2) === trnsG &&
                readSample16(src + 4) === trnsB
              : currRow[src] === (trnsR & 0xff) &&
                currRow[src + 1] === (trnsG & 0xff) &&
                currRow[src + 2] === (trnsB & 0xff));
          out[dst + 3] = isTransparent ? 0 : 255;
        } else if (colorType === 0) {
          const v = currRow[src];
          out[dst] = v;
          out[dst + 1] = v;
          out[dst + 2] = v;
          const isTransparent =
            trns !== undefined &&
            (bitDepth === 16 ? readSample16(src) === trnsGray : v === (trnsGray & 0xff));
          out[dst + 3] = isTransparent ? 0 : 255;
        } else if (colorType === 4) {
          const v = currRow[src];
          out[dst] = v;
          out[dst + 1] = v;
          out[dst + 2] = v;
          out[dst + 3] = currRow[src + step];
        } else if (colorType === 3) {
          const idx = currRow[src];
          const pOff = idx * 3;
          out[dst] = palette![pOff] ?? 0;
          out[dst + 1] = palette![pOff + 1] ?? 0;
          out[dst + 2] = palette![pOff + 2] ?? 0;
          out[dst + 3] = trns && idx < trns.length ? trns[idx] : 255;
        }
      }
    }
    const spare = prevRow;
    prevRow = currRow;
    currRow = spare;
  }

  return { width, height, data: out };
}

function buildPngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.allocUnsafe(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, 'ascii');
  data.copy(chunk, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  chunk.writeUInt32BE(crc, 8 + data.length);
  return chunk;
}

/**
 * Encodes an RGBA PixelImage to a standard 8-bit RGBA PNG Buffer.
 */
export function encodePng(img: PixelImage): Buffer {
  const { width, height, data } = img;
  const stride = width * 4;
  const raw = Buffer.allocUnsafe((stride + 1) * height);

  // Use PNG Sub filter (type 1) for fast, crisp compression on UI screenshots
  for (let y = 0; y < height; y++) {
    const srcOff = y * stride;
    const dstOff = y * (stride + 1);
    raw[dstOff] = 1;
    for (let i = 0; i < stride; i++) {
      const cur = data[srcOff + i];
      const left = i >= 4 ? data[srcOff + i - 4] : 0;
      raw[dstOff + 1 + i] = (cur - left) & 0xff;
    }
  }

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // non-interlaced

  const compressed = deflateSync(raw, { level: 3 });

  return Buffer.concat([
    PNG_SIGNATURE,
    buildPngChunk('IHDR', ihdr),
    buildPngChunk('IDAT', compressed),
    buildPngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Crops a physical-pixel rectangle from a PixelImage with safe clamping.
 */
export function cropPixelImage(img: PixelImage, clip: CropRect): PixelImage {
  const x0 = Math.max(0, Math.min(img.width - 1, Math.floor(clip.x)));
  const y0 = Math.max(0, Math.min(img.height - 1, Math.floor(clip.y)));
  const w = Math.max(1, Math.min(img.width - x0, Math.round(clip.width)));
  const h = Math.max(1, Math.min(img.height - y0, Math.round(clip.height)));

  const out = new Uint8ClampedArray(w * h * 4);
  const srcStride = img.width * 4;
  const dstStride = w * 4;
  for (let y = 0; y < h; y++) {
    const srcStart = (y0 + y) * srcStride + x0 * 4;
    out.set(img.data.subarray(srcStart, srcStart + dstStride), y * dstStride);
  }
  return { width: w, height: h, data: out };
}
