import { deflateSync } from 'node:zlib';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let bit = 0; bit < 8; bit++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, payload: Buffer): Buffer {
  const typeBytes = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(payload.length, 0);
  const crcInput = Buffer.concat([typeBytes, payload]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(computeCrc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBytes, payload, crcBuf]);
}

/**
 * Independent lossless RGBA8888 PNG encoder built directly on `node:zlib`.
 * Zero imports from production `src/` modules.
 */
export function encodeRgbaToPng(width: number, height: number, rgba: Uint8ClampedArray): Buffer {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`Invalid PNG dimensions: ${width}x${height}`);
  }
  if (rgba.length !== width * height * 4) {
    throw new RangeError(`RGBA length ${rgba.length} does not match ${width}x${height}x4`);
  }

  let allOpaque = true;
  let allGray = true;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] !== 255) {
      allOpaque = false;
      break;
    }
    if (allGray && (rgba[i] !== rgba[i + 1] || rgba[i] !== rgba[i + 2])) {
      allGray = false;
    }
  }
  const bpp = allOpaque ? (allGray ? 1 : 3) : 4;
  const colorType = allOpaque ? (allGray ? 0 : 2) : 6;

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = colorType; // 0=Gray, 2=RGB when fully opaque, 6=RGBA otherwise
  ihdr[10] = 0; // compression deflate
  ihdr[11] = 0; // filter adaptive
  ihdr[12] = 0; // interlace none

  const stride = width * bpp;
  const packed = allOpaque ? Buffer.alloc(stride * height) : null;
  if (packed) {
    if (allGray) {
      for (let src = 0, dst = 0; src < rgba.length; src += 4, dst++) {
        packed[dst] = rgba[src];
      }
    } else {
      for (let src = 0, dst = 0; src < rgba.length; src += 4, dst += 3) {
        packed[dst] = rgba[src];
        packed[dst + 1] = rgba[src + 1];
        packed[dst + 2] = rgba[src + 2];
      }
    }
  }
  const srcBytes = packed ?? rgba;
  const raw = Buffer.alloc((stride + 1) * height);
  const subBuf = Buffer.alloc(stride);
  const upBuf = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const rowOut = y * (stride + 1);
    const rowIn = y * stride;
    let scoreSub = 0;
    let scoreUp = y === 0 ? Number.POSITIVE_INFINITY : 0;
    for (let i = 0; i < stride; i++) {
      const cur = srcBytes[rowIn + i];
      const left = i >= bpp ? srcBytes[rowIn + i - bpp] : 0;
      const dSub = (cur - left) & 0xff;
      subBuf[i] = dSub;
      scoreSub += dSub < 128 ? dSub : 256 - dSub;
      if (y > 0) {
        const up = srcBytes[rowIn - stride + i];
        const dUp = (cur - up) & 0xff;
        upBuf[i] = dUp;
        scoreUp += dUp < 128 ? dUp : 256 - dUp;
      }
    }
    if (scoreUp <= scoreSub) {
      raw[rowOut] = 2; // Filter type 2 (Up)
      raw.set(upBuf, rowOut + 1);
    } else {
      raw[rowOut] = 1; // Filter type 1 (Sub)
      raw.set(subBuf, rowOut + 1);
    }
  }

  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    PNG_SIG,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}
