import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeBoxRect } from '../../src/core/geometry.js';
import { measurePillOpticalDetails } from '../../src/core/optical/measure-pill.js';
import { measureIconVisualCentroid } from '../../src/core/optical/v2/icon-centroid.js';
import { analyzeAtomsAndOptical } from '../../src/core/pipeline.js';
import { decodePng } from '../../src/core/png-codec.js';
import type { VisualAtom } from '../../src/core/types/atom.js';
import type { CoordUnit, PlatformKind } from '../../src/core/types/base.js';
import type { ExtractedPageContext } from '../../src/core/types/observation.js';
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
} from '../kit/contracts/index.js';

const CHIPS_DIR = resolve(__dirname, '../fixtures/optical-chips');
const MAX_SINGLE_PNG_BYTES = 2048;
const MAX_W3_TOTAL_BYTES = 384 * 1024;

interface W3ChipMeta {
  readonly id: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly scaleFactor: number;
  readonly platform?: PlatformKind;
  readonly unit?: CoordUnit;
  readonly aaGamma?: number;
  readonly opticalV2: boolean;
  readonly expectedCentroidOffsetY?: number;
  readonly expectedWcagRatio?: number;
  readonly expectedIconCentroidX?: number;
  readonly expectedIconCentroidY?: number;
  readonly notes: string;
  readonly stats?: Parameters<typeof analyzeAtomsAndOptical>[0]['stats'];
  readonly atoms: readonly VisualAtom[];
}

function loadW3Chip(id: string) {
  const pngBytes = readFileSync(join(CHIPS_DIR, `${id}.png`));
  const meta = JSON.parse(readFileSync(join(CHIPS_DIR, `${id}.json`), 'utf8')) as W3ChipMeta;
  return { meta, pngBytes, decoded: decodePng(pngBytes) };
}

function buildChipContext(meta: W3ChipMeta): ExtractedPageContext {
  const platform = meta.platform ?? 'web';
  const unit = meta.unit ?? 'px';
  return {
    key: {
      ordinal: 1,
      requested: `https://fixture.local/w3-chips/${meta.id}`,
      effective: `https://fixture.local/w3-chips/${meta.id}`,
      platform,
      profile: 'w3-chip',
      width: meta.viewport.width,
      height: meta.viewport.height,
      scheme: 'light',
      motion: 'no-preference',
      step: 0,
      fold: 0,
      scrollX: 0,
      scrollY: 0,
      layerPath: ['base'],
    },
    generation: 1,
    frameId: 'frame:0',
    unit,
    scaleFactor: meta.scaleFactor,
    scopes: [
      {
        id: 'doc:0',
        kind: 'document',
        compareGroup: 'doc:0',
        transform: [1, 0, 0, 1, 0, 0],
        clip: makeBoxRect(0, 0, meta.viewport.width, meta.viewport.height),
      },
    ],
    atoms: meta.atoms,
    targets: { state: 'not-run', reason: 'guidelines-off' },
    masks: { state: 'measured', data: [], truncated: false },
    witnesses: { state: 'measured', data: [], truncated: false },
    styles: { state: 'not-run', reason: 'not-requested' },
    workspace: { state: 'not-run', reason: 'advisories-off' },
    stats: meta.stats ?? {},
  };
}

function analyzeW3Chip(id: string) {
  const { meta, decoded } = loadW3Chip(id);
  const platform = meta.platform ?? 'web';
  const unit = meta.unit ?? 'px';
  const analysis = analyzeAtomsAndOptical({
    atoms: meta.atoms,
    viewport: meta.viewport,
    platform,
    unit,
    scaleFactor: meta.scaleFactor,
    stats: meta.stats ?? { probedOpticalAtomIds: meta.atoms.map((a) => a.id) },
    decodedScreenshot: decoded,
    checkPillOptical: true,
    ...(meta.opticalV2 ? { opticalV2: true, extendedContext: buildChipContext(meta) } : {}),
  });
  return { meta, decoded, analysis };
}

describe('L-C W3-2 (Pure Node): Cross-OS aaGamma, multi-DPR & real-raster frozen w3-* optical micro-chips', () => {
  it('enforces w3-* fixture budgets (< 2 KB per PNG, < 384 KB total) and compact non-indented JSON metadata', () => {
    const entries = readdirSync(CHIPS_DIR)
      .filter((f) => f.startsWith('w3-'))
      .sort();
    const pngs = entries.filter((f) => f.endsWith('.png'));
    const jsons = entries.filter((f) => f.endsWith('.json'));
    expect(pngs.length).toBeGreaterThanOrEqual(13);
    expect(jsons.length).toBe(pngs.length);

    let totalBytes = 0;
    for (const file of entries) {
      const full = join(CHIPS_DIR, file);
      const size = statSync(full).size;
      totalBytes += size;
      if (file.endsWith('.png')) {
        expect(size, `${file} exceeds 2 KB cap`).toBeLessThan(MAX_SINGLE_PNG_BYTES);
        const dec = decodePng(readFileSync(full));
        expect(dec.width).toBeGreaterThanOrEqual(200);
        expect(dec.height).toBeGreaterThanOrEqual(200);
      } else {
        const raw = readFileSync(full, 'utf8');
        expect(raw.includes('\n'), `${file} must be single-line compact JSON`).toBe(false);
        const parsed = JSON.parse(raw) as W3ChipMeta;
        expect(parsed.atoms.length).toBeGreaterThanOrEqual(1);
      }
    }
    expect(totalBytes).toBeLessThan(MAX_W3_TOTAL_BYTES);
  });

  it('maintains CoreText (aaGamma=1.8) vs FreeType (aaGamma=2.2) rule & centroid parity (<= 0.35px) at 1x and 2x DPR', () => {
    // 1x Centered HELO: both CoreText 1.8 and FreeType 2.2 must produce 0 FP and matching contrast/centroid
    const ctClean = analyzeW3Chip('w3-coretext-gamma18-helo');
    const ftClean = analyzeW3Chip('w3-freetype-gamma22-helo');
    expectCleanWithExecutionProof(
      { analysis: ctClean.analysis, atoms: ctClean.meta.atoms },
      { expectedTargets: ['chip-btn'], requireOpticalExecuted: true },
    );
    expectCleanWithExecutionProof(
      { analysis: ftClean.analysis, atoms: ftClean.meta.atoms },
      { expectedTargets: ['chip-btn'], requireOpticalExecuted: true },
    );
    expect(ctClean.analysis.coverage?.optical.contrastPassedAtomIds).toEqual(['chip-btn']);
    expect(ftClean.analysis.coverage?.optical.contrastPassedAtomIds).toEqual(['chip-btn']);

    const ctDetail = measurePillOpticalDetails(
      ctClean.meta.atoms[0],
      ctClean.decoded,
      ctClean.meta.scaleFactor,
      'pt',
      { bgDiffThreshold: 16, inkDiffThreshold: 28 },
    );
    const ftDetail = measurePillOpticalDetails(
      ftClean.meta.atoms[0],
      ftClean.decoded,
      ftClean.meta.scaleFactor,
      'px',
      { bgDiffThreshold: 16, inkDiffThreshold: 28 },
    );
    expect(ctDetail).not.toBeNull();
    expect(ftDetail).not.toBeNull();
    expect(
      Math.abs((ctDetail!.metrics.inkCentroidOffsetY ?? 0) - (ftDetail!.metrics.inkCentroidOffsetY ?? 0)),
    ).toBeLessThanOrEqual(0.35);

    // 2x DPR shifted +3 logical units: both CoreText 1.8 and FreeType 2.2 trigger identical #025 with matching sign
    const ctDrift = analyzeW3Chip('w3-coretext-gamma18-drift');
    const ftDrift = analyzeW3Chip('w3-freetype-gamma22-drift');
    const [ctF] = expectFindingContract(ctDrift.analysis.findings, {
      rule: 'pill-text-vertical-asymmetry',
      subject: 'chip-btn',
      axis: 'optical',
      severity: 'error',
      signedDelta: 6,
      tolerance: 1.5,
    });
    const [ftF] = expectFindingContract(ftDrift.analysis.findings, {
      rule: 'pill-text-vertical-asymmetry',
      subject: 'chip-btn',
      axis: 'optical',
      severity: 'error',
      signedDelta: 6,
      tolerance: 1.5,
    });
    expect(
      Math.abs((ctF.opticalMetrics?.inkCentroidOffsetY ?? 0) - (ftF.opticalMetrics?.inkCentroidOffsetY ?? 0)),
    ).toBeLessThanOrEqual(0.35);
  });

  it('guards 2x specular lip, 3x iOS capsule bleed, multi-script (Ágjp/CJK/Arabic), and watermarked low-contrast chips', () => {
    const cleanChips = [
      'w3-dpr2-specular-lip',
      'w3-dpr3-capsule-bleed',
      'w3-agjp-accent-descender',
      'w3-cjk-dense-halo',
      'w3-arabic-rtl-clean',
      'w3-chromium-cjk-pill',
    ] as const;

    for (const id of cleanChips) {
      const run = analyzeW3Chip(id);
      const targetId = run.meta.atoms[0].id;
      expectCleanWithExecutionProof(
        { analysis: run.analysis, atoms: run.meta.atoms },
        { expectedTargets: [targetId], requireOpticalExecuted: true },
      );
      expect(run.analysis.coverage?.optical.contrastPassedAtomIds).toEqual([targetId]);
    }

    // Watermarked 3.2:1 low-contrast chip MUST still trigger low-contrast-text
    const wmLow = analyzeW3Chip('w3-watermark-low-contrast');
    const [wmF] = expectFindingContract(wmLow.analysis.findings, {
      rule: 'low-contrast-text',
      subject: 'chip-btn',
      axis: 'optical',
      severity: 'warn',
      signedDelta: -1.3,
      tolerance: 0.3,
    });
    expect(wmF.opticalMetrics?.contrastRatio).toBeLessThan(3.5);
    expect(wmLow.analysis.coverage?.optical.contrastPassedAtomIds ?? []).toEqual([]);
  });

  it('verifies v2 2D eccentric play-icon centroid parity between SSAA chip and real Chromium SVG chip', () => {
    const ssaaChip = loadW3Chip('w3-eccentric-play-icon');
    const chrChip = loadW3Chip('w3-chromium-svg-play');

    const ssaaCentroid = measureIconVisualCentroid(
      ssaaChip.decoded,
      ssaaChip.meta.atoms[0].rect,
      ssaaChip.meta.scaleFactor,
      { borderInsetPx: 4 },
    );
    const chrCentroid = measureIconVisualCentroid(
      chrChip.decoded,
      chrChip.meta.atoms[0].rect,
      chrChip.meta.scaleFactor,
      { borderInsetPx: 4 },
    );
    expect(ssaaCentroid).not.toBeNull();
    expect(chrCentroid).not.toBeNull();

    // Both eccentric right-pointing play triangles place visual mass strictly LEFT of geometric center
    expect(ssaaCentroid!.visualCentroid.x).toBeLessThan(ssaaCentroid!.geometricCenter.x - 3);
    expect(chrCentroid!.visualCentroid.x).toBeLessThan(chrCentroid!.geometricCenter.x - 3);
    // SSAA measured centroid closely matches analytical ground truth stored in chip sidecar JSON
    expect(Math.abs(ssaaCentroid!.visualCentroid.x - ssaaChip.meta.expectedIconCentroidX!)).toBeLessThanOrEqual(0.35);
    expect(Math.abs(ssaaCentroid!.visualCentroid.y - ssaaChip.meta.expectedIconCentroidY!)).toBeLessThanOrEqual(0.35);
    // Both visual centroids sit near vertical center (|visualOffset.y| <= 0.35px)
    expect(Math.abs(ssaaCentroid!.visualOffset.y)).toBeLessThanOrEqual(0.35);
    expect(Math.abs(chrCentroid!.visualOffset.y)).toBeLessThanOrEqual(0.35);
  });
});
