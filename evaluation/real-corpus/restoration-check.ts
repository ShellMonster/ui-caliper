import { decodePng } from '../../src/index.js';
import type { OfflineSnapshotPayload } from './pre-check.js';

const NUM_TOL = 1e-6;
const MAX_PIXEL_CHANNEL_ERR = 1;

function diffJsonValues(a: unknown, b: unknown, path: string, out: string[]): void {
  if (out.length >= 8) return;
  if (a === b) return;
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= NUM_TOL) return;
    out.push(`${path}: numeric residue ${b} !== ${a}`);
    return;
  }
  if (typeof a !== typeof b || a === null || b === null) {
    out.push(`${path}: value mismatch (${String(b)} !== ${String(a)})`);
    return;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) {
      out.push(`${path}: array type mismatch`);
      return;
    }
    if (a.length !== b.length) {
      out.push(`${path}: array length ${b.length} !== ${a.length}`);
      return;
    }
    for (let i = 0; i < a.length; i++) {
      diffJsonValues(a[i], b[i], `${path}[${i}]`, out);
    }
    return;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA).sort();
  const keysB = Object.keys(objB).sort();
  if (keysA.length !== keysB.length) {
    const extra = keysB.filter((k) => !(k in objA));
    const missing = keysA.filter((k) => !(k in objB));
    out.push(`${path}: key mismatch extra=[${extra.join(',')}] missing=[${missing.join(',')}]`);
    return;
  }
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i]!;
    if (k !== keysB[i]) {
      out.push(`${path}: key ${keysB[i]} !== ${k}`);
      return;
    }
    diffJsonValues(objA[k], objB[k], `${path}.${k}`, out);
  }
}

function normalizeXmlForComparison(xml: string): string {
  return xml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/>\s+</g, '><')
    .trim();
}

/**
 * Verifies exact structural and pixel restoration between original baseline payload `A`
 * and algebraically inverted payload `A' = invert(inject(A))`.
 * Catches any structural residue (coordinates, contentBounds, typography, pageMeta)
 * and any pixel drift > 1 LSB per RGB channel.
 */
export function verifyPayloadRestoration(
  baseA: OfflineSnapshotPayload,
  restoredAPrime: OfflineSnapshotPayload,
): readonly string[] {
  const errors: string[] = [];

  if (baseA.format !== restoredAPrime.format) {
    errors.push(`A' format mismatch: ${restoredAPrime.format} !== ${baseA.format}`);
    return errors;
  }

  if (baseA.format === 'android-xml') {
    const normA = normalizeXmlForComparison(baseA.text);
    const normAp = normalizeXmlForComparison(restoredAPrime.text);
    if (normA !== normAp) {
      errors.push(`A' XML structural residue detected (length ${normAp.length} vs baseline ${normA.length})`);
    }
  } else {
    const parsedA: unknown = JSON.parse(baseA.text);
    const parsedAp: unknown = JSON.parse(restoredAPrime.text);
    diffJsonValues(parsedA, parsedAp, 'snapshot', errors);
  }

  if (Boolean(baseA.screenshotPng) !== Boolean(restoredAPrime.screenshotPng)) {
    errors.push(`A' screenshot presence mismatch`);
    return errors;
  }

  if (baseA.screenshotPng && restoredAPrime.screenshotPng) {
    const imgA = decodePng(baseA.screenshotPng);
    const imgAp = decodePng(restoredAPrime.screenshotPng);
    if (imgA.width !== imgAp.width || imgA.height !== imgAp.height) {
      errors.push(
        `A' screenshot dimension mismatch: ${imgAp.width}x${imgAp.height} !== ${imgA.width}x${imgA.height}`,
      );
      return errors;
    }
    let badPixels = 0;
    let maxChannelErr = 0;
    const totalPixels = imgA.width * imgA.height;
    for (let i = 0; i < totalPixels; i++) {
      const off = i * 4;
      const dr = Math.abs(imgA.data[off]! - imgAp.data[off]!);
      const dg = Math.abs(imgA.data[off + 1]! - imgAp.data[off + 1]!);
      const db = Math.abs(imgA.data[off + 2]! - imgAp.data[off + 2]!);
      const err = Math.max(dr, dg, db);
      if (err > maxChannelErr) maxChannelErr = err;
      if (err > MAX_PIXEL_CHANNEL_ERR) badPixels++;
    }
    if (badPixels > 0) {
      errors.push(
        `A' pixel restoration residue: ${badPixels} pixels exceed ±${MAX_PIXEL_CHANNEL_ERR} LSB (maxChannelErr=${maxChannelErr})`,
      );
    }
  }

  return errors;
}
