import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { makeBoxRect } from '../../../src/core/geometry.js';
import type { PixelImage } from '../../../src/core/png-codec.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';

export const REPO_ROOT = resolve(__dirname, '../../..');

export function createTempDistHandle(): { ensureDistDir: () => string; cleanup: () => void } {
  let root: string | null = null;
  return {
    ensureDistDir(): string {
      if (root) return join(root, 'dist');
      root = mkdtempSync(join(tmpdir(), 'caliper-wave5-build-'));
      const distDir = join(root, 'dist');
      copyFileSync(join(REPO_ROOT, 'package.json'), join(root, 'package.json'));
      symlinkSync(join(REPO_ROOT, 'node_modules'), join(root, 'node_modules'));
      execFileSync(
        process.execPath,
        [join(REPO_ROOT, 'scripts/build-linked.mjs'), '--outDir', distDir],
        { cwd: REPO_ROOT, stdio: 'pipe' },
      );
      return distDir;
    },
    cleanup(): void {
      if (root) {
        rmSync(root, { recursive: true, force: true });
        root = null;
      }
    },
  };
}

export function makeImage(
  width: number,
  height: number,
  bg: [number, number, number] = [255, 255, 255],
): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

export function paintRect(
  img: PixelImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgb: [number, number, number],
): void {
  const lx = Math.max(0, Math.floor(x0));
  const ly = Math.max(0, Math.floor(y0));
  const rx = Math.min(img.width, Math.ceil(x1));
  const by = Math.min(img.height, Math.ceil(y1));
  for (let y = ly; y < by; y++) {
    for (let x = lx; x < rx; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
}

export function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  extra: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${id}"`,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: makeBoxRect(left, top, left + width, top + height),
    ...extra,
  };
}
