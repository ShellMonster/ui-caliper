import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import type { BoxRect, LayoutFinding } from '../../../src/index.js';

export const fixturesDir = fileURLToPath(new URL('../../fixtures/native-states/', import.meta.url));
export const readFixture = (name: string) => readFileSync(join(fixturesDir, name), 'utf8');

export interface ExpectedFinding {
  rule: LayoutFinding['rule'];
  axis?: LayoutFinding['axis'];
  subject?: { text?: string; rect?: Partial<BoxRect> };
  anchor?: { text?: string };
  deltaPx: number;
  spacingMetrics?: Record<string, unknown>;
}

export function box(left: number, top: number, width: number, height: number): BoxRect {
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

export function escapeXmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function shiftXmlBoundsList(
  xml: string,
  boundsList: readonly string[],
  dx: number,
  dy: number,
): string {
  let out = xml;
  for (const bounds of boundsList) {
    const match = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(bounds);
    if (!match) {
      throw new Error(`Invalid Android bounds token: ${bounds}`);
    }
    const shifted = `[${Number(match[1]) + dx},${Number(match[2]) + dy}][${Number(match[3]) + dx},${Number(match[4]) + dy}]`;
    expect(out).toContain(`bounds="${bounds}"`);
    out = out.replace(`bounds="${bounds}"`, `bounds="${shifted}"`);
  }
  return out;
}

export function shiftIosSubtree(
  node: {
    rect?: { x: number; y: number; width: number; height: number };
    frame?: { x: number; y: number; width: number; height: number };
    children?: unknown[];
  },
  dx: number,
  dy: number,
): void {
  if (node.rect) {
    node.rect.x += dx;
    node.rect.y += dy;
  }
  if (node.frame) {
    node.frame.x += dx;
    node.frame.y += dy;
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      if (child && typeof child === 'object') {
        shiftIosSubtree(child as Parameters<typeof shiftIosSubtree>[0], dx, dy);
      }
    }
  }
}

function findingSortKey(f: {
  rule: string;
  subject?: { text?: string };
  anchor?: { text?: string };
  deltaPx?: number;
}): string {
  return [
    f.rule,
    f.subject?.text ?? '',
    f.anchor?.text ?? '',
    f.deltaPx ?? '',
  ].join('|');
}

export function expectExactFindings(
  findings: readonly LayoutFinding[],
  expected: readonly ExpectedFinding[],
): void {
  const actualSorted = [...findings].sort((a, b) =>
    findingSortKey(a).localeCompare(findingSortKey(b)),
  );
  const expectedSorted = [...expected].sort((a, b) =>
    findingSortKey(a).localeCompare(findingSortKey(b)),
  );
  expect(actualSorted).toHaveLength(expectedSorted.length);
  expect(actualSorted).toMatchObject(expectedSorted);
}
