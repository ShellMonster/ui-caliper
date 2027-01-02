import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeBoxRect } from '../../src/core/geometry.js';
import { createPixelImage, decodePng } from '../../src/core/png-codec.js';
import type { VisualAtom } from '../../src/core/types/atom.js';
import type { ExtractedPageContext } from '../../src/core/types/observation.js';
import { analyzeAtomsAndOptical } from '../../src/core/pipeline.js';

type PipelineStats = Parameters<typeof analyzeAtomsAndOptical>[0]['stats'];
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
} from '../kit/contracts/index.js';
import {
  apcaContrastLc,
  renderControlPillPng,
  wcagContrastRatio,
} from '../kit/pixel-synth/index.js';

const CHIPS_DIR = resolve(__dirname, '../fixtures/optical-chips');
const MAX_SINGLE_PNG_BYTES = 2048;
const MAX_CHIPS_DIR_BYTES = 512 * 1024;

interface FrozenChipMeta {
  readonly id: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly scaleFactor: number;
  readonly opticalV2: boolean;
  readonly notes: string;
  readonly stats?: PipelineStats;
  readonly atoms: readonly VisualAtom[];
}

function loadChip(id: string): {
  readonly meta: FrozenChipMeta;
  readonly pngBytes: Buffer;
  readonly decoded: ReturnType<typeof decodePng>;
} {
  const pngBytes = readFileSync(join(CHIPS_DIR, `${id}.png`));
  const meta = JSON.parse(readFileSync(join(CHIPS_DIR, `${id}.json`), 'utf8')) as FrozenChipMeta;
  return { meta, pngBytes, decoded: decodePng(pngBytes) };
}

function buildMinimalExtendedContext(meta: FrozenChipMeta): ExtractedPageContext {
  return {
    key: {
      ordinal: 1,
      requested: `https://fixture.local/chips/${meta.id}`,
      effective: `https://fixture.local/chips/${meta.id}`,
      platform: 'web',
      profile: 'chip',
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
    unit: 'px',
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

function runChipAnalysis(id: string, extra?: { readonly opticalV2?: boolean }) {
  const { meta, decoded } = loadChip(id);
  const useV2 = extra?.opticalV2 ?? meta.opticalV2;
  const analysis = analyzeAtomsAndOptical({
    atoms: meta.atoms,
    viewport: meta.viewport,
    platform: 'web',
    unit: 'px',
    scaleFactor: meta.scaleFactor,
    stats: meta.stats ?? {},
    decodedScreenshot: decoded,
    checkPillOptical: true,
    ...(useV2 ? { opticalV2: true, extendedContext: buildMinimalExtendedContext(meta) } : {}),
  });
  return { meta, analysis };
}

describe('L-C Track C2 (Pure Node): Frozen real-raster optical micro-chips & SSAA parity', () => {
  it('enforces size budgets (< 2 KB per PNG, < 512 KB directory total) and compact JSON metadata', () => {
    const entries = readdirSync(CHIPS_DIR).sort();
    const pngFiles = entries.filter((f) => f.endsWith('.png'));
    const jsonFiles = entries.filter((f) => f.endsWith('.json'));
    expect(pngFiles.length).toBeGreaterThanOrEqual(15);
    expect(jsonFiles.length).toBe(pngFiles.length);

    let totalBytes = 0;
    for (const file of entries) {
      const full = join(CHIPS_DIR, file);
      const size = statSync(full).size;
      totalBytes += size;
      if (file.endsWith('.png')) {
        expect(size, `${file} exceeds 2 KB micro-chip cap`).toBeLessThan(MAX_SINGLE_PNG_BYTES);
        const decoded = decodePng(readFileSync(full));
        expect(decoded.width).toBeGreaterThanOrEqual(200);
        expect(decoded.height).toBeGreaterThanOrEqual(200);
      } else if (file.endsWith('.json')) {
        const raw = readFileSync(full, 'utf8');
        expect(raw.includes('\n'), `${file} must be compact non-indented JSON`).toBe(false);
        const parsed = JSON.parse(raw) as FrozenChipMeta;
        expect(parsed.atoms.length).toBeGreaterThanOrEqual(1);
      } else {
        throw new Error(`Unexpected non-fixture file in optical-chips directory: ${file}`);
      }
    }
    expect(totalBytes).toBeLessThan(MAX_CHIPS_DIR_BYTES);
  });

  it('enforces unrounded WCAG 4.5:1 knife-edge: 4.496 fails without rounding up to 4.50, 4.532 passes with proof', () => {
    const expectedFailRatio = wcagContrastRatio([121, 118, 119], [255, 255, 255]);
    const expectedPassRatio = wcagContrastRatio([121, 117, 121], [255, 255, 255]);
    expect(expectedFailRatio).toBeGreaterThan(4.495);
    expect(expectedFailRatio).toBeLessThan(4.5);
    expect(expectedPassRatio).toBeGreaterThan(4.52);

    const failRun = runChipAnalysis('wcag-fail-449');
    const [failFinding] = expectFindingContract(failRun.analysis.findings, {
      rule: 'low-contrast-text',
      subject: '#chip-btn',
      axis: 'optical',
      severity: 'warn',
      signedDelta: -0.01,
      tolerance: 0.02,
    });
    expect(failFinding.opticalMetrics?.contrastRatio).toBe(4.49);
    expect(failFinding.message).toContain('4.49:1');
    expect(failFinding.message).not.toContain('4.50:1');
    expect(failRun.analysis.coverage?.optical.contrastPassedAtomIds ?? []).toEqual([]);

    const passRun = runChipAnalysis('wcag-pass-452');
    expectCleanWithExecutionProof(
      { analysis: passRun.analysis, atoms: passRun.meta.atoms },
      {
        expectedTargets: ['#chip-btn'],
        requireOpticalExecuted: true,
        minOpticalEvaluated: 1,
      },
    );
    expect(passRun.analysis.coverage?.optical.contrastPassedAtomIds).toEqual([
      passRun.meta.atoms[0].id,
    ]);

    // Parity against independent 8x8 SSAA pixel-synth ground truth
    const synthBoxX = 26;
    const synthBoxY = 81;
    const synthBoxW = 168;
    const synthBoxH = 38;
    const synthFail = renderControlPillPng({
      canvasWidth: 220,
      canvasHeight: 200,
      canvasBg: [226, 232, 240, 1],
      boxX: synthBoxX,
      boxY: synthBoxY,
      boxWidth: synthBoxW,
      boxHeight: synthBoxH,
      radii: 4,
      fill: [255, 255, 255, 1],
      stroke: { color: [203, 213, 225, 1], width: 1 },
      template: 'HE',
      textColor: [121, 118, 119, 1],
    });
    expect(synthFail.groundTruth.wcagContrastRatio).not.toBeNull();
    expect(synthFail.groundTruth.wcagContrastRatio!).toBeLessThan(4.5);
    const synthFailAnalysis = analyzeAtomsAndOptical({
      atoms: [
        {
          ...failRun.meta.atoms[0],
          rect: {
            left: synthBoxX,
            top: synthBoxY,
            right: synthBoxX + synthBoxW,
            bottom: synthBoxY + synthBoxH,
            width: synthBoxW,
            height: synthBoxH,
            midX: synthBoxX + synthBoxW / 2,
            midY: synthBoxY + synthBoxH / 2,
          },
        },
      ],
      viewport: { width: 220, height: 200 },
      platform: 'web',
      unit: 'px',
      scaleFactor: 1,
      stats: failRun.meta.stats,
      decodedScreenshot: decodePng(synthFail.png),
      checkPillOptical: true,
    });
    expectFindingContract(synthFailAnalysis.findings, {
      rule: 'low-contrast-text',
      subject: '#chip-btn',
      axis: 'optical',
      signedDelta: -0.01,
      tolerance: 0.05,
    });
  });

  it('prevents Halo P15 closed-counter Lc=0 false reports on high-contrast O80B while flagging low-contrast glow', () => {
    const expectedLc = apcaContrastLc([15, 23, 42], [255, 255, 255]);
    expect(Math.abs(expectedLc)).toBeGreaterThan(95);

    const cleanRun = runChipAnalysis('halo-enclosed-o80b', { opticalV2: true });
    expectCleanWithExecutionProof(
      { analysis: cleanRun.analysis, atoms: cleanRun.meta.atoms },
      {
        expectedTargets: ['#chip-btn'],
        requireOpticalExecuted: true,
        minOpticalEvaluated: 1,
      },
    );
    expect(cleanRun.analysis.coverage?.optical.contrastPassedAtomIds).toEqual([
      cleanRun.meta.atoms[0].id,
    ]);
    // Verify no spurious Lc=0 experimental APCA reference item was emitted on high-contrast O80B
    const apcaItems = (cleanRun.analysis.guidelines?.items ?? []).filter(
      (item) => item.id === 'apca-readability',
    );
    expect(apcaItems).toHaveLength(0);

    const lowRun = runChipAnalysis('halo-low-contrast', { opticalV2: true });
    const [lowFinding] = expectFindingContract(lowRun.analysis.findings, {
      rule: 'low-contrast-text',
      subject: '#chip-btn',
      axis: 'optical',
      severity: 'error',
      signedDelta: -3.02,
      tolerance: 0.3,
    });
    expect(lowFinding.opticalMetrics?.contrastRatio).toBeLessThan(2.0);
    expect(lowFinding.opticalMetrics?.haloContrastRatio).toBeDefined();
    expect(lowFinding.opticalMetrics!.haloContrastRatio!).toBeGreaterThan(1.0);
    expect(lowFinding.opticalMetrics!.haloContrastRatio!).toBeLessThan(2.5);
    expect(lowRun.analysis.coverage?.optical.contrastPassedAtomIds ?? []).toEqual([]);

    // Protective dark text-shadow halo wrapping white text on #f8fafc (distant WCAG < 1.1)
    // must report elevated Halo contrast >= 5.0 via public opticalMetrics.haloContrastRatio
    expect(wcagContrastRatio([255, 255, 255], [248, 250, 252])).toBeLessThan(1.1);
    const protectiveRun = runChipAnalysis('halo-protective', { opticalV2: true });
    const [protectiveFinding] = expectFindingContract(protectiveRun.analysis.findings, {
      rule: 'pill-text-vertical-asymmetry',
      subject: '#chip-btn',
      axis: 'optical',
      severity: 'error',
      signedDelta: 12,
      tolerance: 3.0,
    });
    expect(protectiveFinding.opticalMetrics?.haloContrastRatio).toBeDefined();
    expect(protectiveFinding.opticalMetrics!.haloContrastRatio!).toBeGreaterThanOrEqual(5.0);

    // Compact 16px open-cavity glyphs ("HHHHHHHH") whose vertical stems sit at x ± 3px (rMin + 1)
    // across >= 45% of bins must be rejected by checkVerticallyEnclosedByHalo so consensusFg stays
    // dark ink and haloContrastRatio stays >= 10.0 (never collapsing to white-on-white ~1.0 or null).
    const openCavityRun = runChipAnalysis('halo-open-cavities', { opticalV2: true });
    const [openCavityFinding] = expectFindingContract(openCavityRun.analysis.findings, {
      rule: 'pill-text-vertical-asymmetry',
      subject: '#chip-btn',
      axis: 'optical',
      severity: 'error',
      signedDelta: 12,
      tolerance: 3.0,
    });
    expect(openCavityFinding.opticalMetrics?.haloContrastRatio).toBeDefined();
    expect(openCavityFinding.opticalMetrics!.haloContrastRatio!).toBeGreaterThanOrEqual(10.0);

    // Single muted 4-way enclosed counter (< 45% bins) inside 14px dark-text LLLLLL...LLLLLL
    // must stay below the 45% useEnclosed gate so haloContrastRatio remains >= 10.0 (not <= 2.6).
    const singleORun = runChipAnalysis('halo-single-o', { opticalV2: true });
    const [singleOFinding] = expectFindingContract(singleORun.analysis.findings, {
      rule: 'pill-text-vertical-asymmetry',
      subject: '#chip-btn',
      axis: 'optical',
      severity: 'error',
      signedDelta: 15,
      tolerance: 3.0,
    });
    expect(singleOFinding.opticalMetrics?.haloContrastRatio).toBeDefined();
    expect(singleOFinding.opticalMetrics!.haloContrastRatio!).toBeGreaterThanOrEqual(10.0);
  });

  it('verifies descender compensation, shifted uppercase asymmetry, short numeric pill, full capsule SDF, ghost button, card surfaces, and clip mutual exclusion', () => {
    // 1. Descender compensation: centered "Deploying" stays 0 FP; shifted "DEPLOY" flags vertical asymmetry
    const deploying = runChipAnalysis('descender-deploying');
    expectCleanWithExecutionProof(
      { analysis: deploying.analysis, atoms: deploying.meta.atoms },
      { expectedTargets: ['#chip-btn'], requireOpticalExecuted: true },
    );

    const deployShifted = runChipAnalysis('no-descender-deploy');
    expectFindingContract(deployShifted.analysis.findings, {
      rule: 'pill-text-vertical-asymmetry',
      subject: '#chip-btn',
      axis: 'optical',
      severity: 'error',
      signedDelta: 12,
      tolerance: 2.5,
    });

    // 2. Short numeric pill "v2.4" with generous top/bottom gaps >= 3 stays clean
    const v24 = runChipAnalysis('short-numeric-v24');
    expectCleanWithExecutionProof(
      { analysis: v24.analysis, atoms: v24.meta.atoms },
      { expectedTargets: ['#chip-pill'], requireOpticalExecuted: true },
    );

    // 3. Full border-radius:9999px capsule SDF rejects exposed white corners
    const capsule = runChipAnalysis('rounded-capsule-9999');
    expectCleanWithExecutionProof(
      { analysis: capsule.analysis, atoms: capsule.meta.atoms },
      { expectedTargets: ['#chip-btn'], requireOpticalExecuted: true },
    );

    // 4. Transparent ghost button skips box-wall vertical centering but still flags low-contrast-text
    const ghost = runChipAnalysis('ghost-button-low-contrast');
    expectFindingContract(ghost.analysis.findings, {
      rule: 'low-contrast-text',
      subject: '#chip-btn',
      axis: 'optical',
      severity: 'error',
      signedDelta: -2.67,
      tolerance: 0.25,
    });

    // 5. Soft box-shadow borderless white card -> 0 FP; truly melted card -> surface-boundary-invisible TP
    const shadowCard = runChipAnalysis('soft-shadow-card');
    expectCleanWithExecutionProof(
      { analysis: shadowCard.analysis, atoms: shadowCard.meta.atoms },
      { expectedTargets: ['#chip-card'], requireOpticalExecuted: true },
    );

    const invisibleCard = runChipAnalysis('invisible-card');
    expectFindingContract(invisibleCard.analysis.findings, {
      rule: 'surface-boundary-invisible',
      subject: '#chip-card',
      axis: 'optical',
      severity: 'warn',
      signedDelta: 0.9,
      tolerance: 1.5,
    });

    // 6. Clipped right wall pill fires content-clipped-or-overflow and mutually excludes horizontal asymmetry
    const clipped = runChipAnalysis('clipped-right-pill');
    expectFindingContract(clipped.analysis.findings, {
      rule: 'content-clipped-or-overflow',
      subject: '#chip-btn',
      axis: 'optical',
      signedDelta: 1,
      tolerance: 0.6,
    });
  });

  it('exercises Halo P15 borderless action witness & occlusion exclusion masks on real raster chips', () => {
    const { meta, decoded } = loadChip('halo-enclosed-o80b');
    const btn = meta.atoms[0];
    // Run opticalV2 with a borderless action witness over the real O80B raster + an adjacent occlusion mask
    const actionCtx: ExtractedPageContext = {
      ...buildMinimalExtendedContext(meta),
      masks: {
        state: 'measured',
        data: [makeBoxRect(0, 0, 12, 12)],
        truncated: false,
      },
      witnesses: {
        state: 'measured',
        data: [
          {
            kind: 'action',
            frameId: 'frame:0',
            subject: {
              id: 'W-o80b-1',
              scope: 'doc:0',
              container: 'body',
              selector: '#chip-btn',
              rect: btn.rect,
              atomId: btn.id,
              label: btn.label,
            },
            lines: [
              makeBoxRect(
                btn.rect.left + 12,
                btn.rect.top + 8,
                btn.rect.right - 12,
                btn.rect.bottom - 8,
              ),
            ],
            size: 18,
            weight: 400,
            wall: false,
            enabled: true,
          },
        ],
        truncated: false,
      },
    };
    const v2Out = analyzeAtomsAndOptical({
      atoms: meta.atoms,
      viewport: meta.viewport,
      platform: 'web',
      unit: 'px',
      scaleFactor: 1,
      stats: meta.stats,
      decodedScreenshot: decoded,
      checkPillOptical: true,
      opticalV2: true,
      extendedContext: actionCtx,
    });
    expect(v2Out.findings.filter((f) => f.rule === 'low-contrast-text')).toHaveLength(0);

    // Checkerboard noise around low-contrast text must still fail cleanly without crashing
    const noisy = createPixelImage(200, 200, [255, 255, 255, 255]);
    for (let y = 0; y < 200; y++) {
      for (let x = 0; x < 200; x++) {
        if ((x + y) % 2 === 0) {
          const i = (y * 200 + x) * 4;
          noisy.data[i] = 240;
          noisy.data[i + 1] = 240;
          noisy.data[i + 2] = 240;
        }
      }
    }
    const noisyRes = analyzeAtomsAndOptical({
      atoms: meta.atoms,
      viewport: meta.viewport,
      platform: 'web',
      unit: 'px',
      scaleFactor: 1,
      decodedScreenshot: noisy,
      checkPillOptical: true,
      opticalV2: true,
      extendedContext: actionCtx,
    });
    expect(noisyRes.coverage?.optical.executed).toBe(true);
  });
});
