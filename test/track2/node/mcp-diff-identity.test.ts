import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runActionTextContrast } from '../../../src/core/optical/v2/action-text.js';
import { createPixelImage, type PixelImage } from '../../../src/core/png-codec.js';
import type { ProbeVerdict } from '../../../src/core/types/l0/extensions.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import type { ScanView } from '../../../src/core/types/scan.js';
import { handleDiff } from '../../../src/interfaces/mcp/diff/handle.js';
import { McpInvalidParamsError } from '../../../src/interfaces/mcp/protocol.js';
import {
  diffExtendedScanViews,
  type ViewProvenance,
} from '../../../src/report/dynamic/diff.js';
import {
  deepFreeze,
  makeBoxRect,
  makeFrozenAtom,
  makeFrozenPageContext,
  makeFrozenPaintRef,
} from '../../support/step-b-fixtures.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'caliper-track2-r3-diff-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function paintStrokes(
  img: PixelImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  for (let x = x0 + 2; x < x0 + w - 2; x += 4) {
    for (let y = y0 + 2; y < Math.min(img.height, y0 + h - 2); y++) {
      for (let dx = 0; dx < 2 && x + dx < img.width; dx++) {
        const i = (y * img.width + x + dx) * 4;
        img.data[i] = rgba[0];
        img.data[i + 1] = rgba[1];
        img.data[i + 2] = rgba[2];
        img.data[i + 3] = rgba[3];
      }
    }
  }
}

function makeProvenance(): ViewProvenance {
  return {
    reportSchemaVersion: 2,
    configurationKey: 'cfg-r3',
    detectorVersion: '0.8.4-b2',
    planKey: 'plan-r3',
    planned: 1,
    ordinal: 0,
    complete: true,
    key: {
      ordinal: 0,
      requested: 'https://r3.test/',
      effective: 'https://r3.test/',
      platform: 'web',
      profile: '13inch',
      width: 1280,
      height: 800,
      scheme: 'no-preference',
      motion: 'no-preference',
      step: 0,
      fold: 0,
      scrollX: 0,
      scrollY: 0,
      layerPath: ['base'],
    },
  };
}

function makeBaseView(options: {
  findings?: readonly LayoutFinding[];
  probeVerdicts?: readonly ProbeVerdict[];
  decisions?: ScanView['analysis']['decisions'];
}): ScanView {
  return {
    url: 'https://r3.test/',
    title: 'R3',
    platform: 'web',
    unit: 'px',
    scaleFactor: 1,
    viewport: { id: '13inch', label: '13inch', width: 1280, height: 800 },
    scannedAt: '2026-12-23T00:00:00.000Z',
    provenance: makeProvenance(),
    probeVerdicts: options.probeVerdicts,
    analysis: {
      viewport: { width: 1280, height: 800 },
      xRails: [],
      yRails: [],
      decisions: options.decisions ?? [],
      findings: options.findings ?? [],
      metrics: {
        totalAtoms: (options.decisions ?? []).length,
        totalXRails: 0,
        totalYRails: 0,
        strongXRails: 0,
        strongYRails: 0,
        alignedEdgeCount: 0,
        offRailEdgeCount: 0,
        newRailEdgeCount: 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        findingCount: (options.findings ?? []).length,
        crossRegionFindingCount: 0,
        gridScore: 100,
      },
      perf: { atomsExtracted: 0, xRailCount: 0, yRailCount: 0, analysisTimeMs: 1 },
      coverage: {
        completeCoverageClaimed: false,
        extractionConfidence: 'normal',
        atoms: { collected: 0, retained: 0, truncated: 0 },
        bounds: { withVisualRect: 0, withHitRect: 0, withVisibleRect: 0 },
        geometry: {
          railsExecuted: true,
          spacingExecuted: true,
          domRulesApplicable: true,
          domRulesExecuted: true,
          mobileRulesApplicable: false,
          truncated: false,
        },
        safeArea: { applicable: false, status: 'not-applicable' },
        optical: {
          executed: true,
          eligible: 0,
          evaluable: 0,
          evaluated: 0,
          insufficientEvidence: 0,
          skippedOccluded: 0,
          skippedTruncated: 0,
          occludedAtoms: [],
          probedOpticalAtomIds: [],
          contrastPassedAtomIds: [],
        },
      },
    },
  };
}

describe('Round 3 Blocker 1 — Positional target/anchor identity & strict pre-scan baseline validation', () => {
  it('blocks false resolved on atom-less positional a:nth-of-type(1) Pay (#bbb) -> Cancel (#111) through runActionTextSlice083 + handleDiff', async () => {
    const dir = createTempDir();
    const rect = makeBoxRect(40, 40, 80, 20);
    const witness = deepFreeze({
      kind: 'action' as const,
      subject: makeFrozenPaintRef('W-pos-link', rect, { selector: 'a:nth-of-type(1)' }),
      frameId: 'frame:0',
      lines: [rect],
      size: 16,
      weight: 400,
      wall: false,
      enabled: true,
    });
    const ctx = makeFrozenPageContext({
      width: 300,
      height: 120,
      witnesses: { state: 'measured', data: [witness], truncated: false },
    });

    const imgBefore = createPixelImage(300, 120, [255, 255, 255, 255]);
    paintStrokes(imgBefore, 40, 40, 80, 20, [0xbb, 0xbb, 0xbb, 255]);
    const sliceBefore = runActionTextContrast(ctx, imgBefore, { lang: 'en' });
    expect(sliceBefore.findings).toHaveLength(1);
    expect(sliceBefore.probeVerdicts[0].state).toBe('failed');

    const imgAfter = createPixelImage(300, 120, [255, 255, 255, 255]);
    paintStrokes(imgAfter, 40, 40, 80, 20, [0x11, 0x11, 0x11, 255]);
    const sliceAfter = runActionTextContrast(ctx, imgAfter, { lang: 'en' });
    expect(sliceAfter.findings).toHaveLength(0);
    expect(sliceAfter.probeVerdicts[0].state).toBe('passed');

    const beforeView = makeBaseView({
      findings: sliceBefore.findings,
      probeVerdicts: sliceBefore.probeVerdicts,
    });
    const afterView = makeBaseView({
      findings: sliceAfter.findings,
      probeVerdicts: sliceAfter.probeVerdicts,
    });

    const beforePath = join(dir, 'before.json');
    writeFileSync(beforePath, JSON.stringify([beforeView]));

    const rpc = (await handleDiff(
      10,
      { beforeReportJsonPath: beforePath, scan: { urls: ['https://r3.test/'] } },
      {
        readOptions: { allowedRootDir: dir },
        runWebScan: async () => ({ results: [afterView] }),
      },
    )) as { result: { content: Array<{ text: string }> } };

    const payload = JSON.parse(rpc.result.content[0].text);
    expect(payload.summary.resolved).toBe(0);
    expect(payload.changes[0].status).toBe('unverified');
    expect(payload.changes[0].reason).toBe('target-identity-mismatch');
  });

  it('blocks false resolved on sibling-text-occluded when positional anchor label changes photo -> cancel', () => {
    const subjRect = makeBoxRect(20, 20, 160, 20);
    const anchRect = makeBoxRect(120, 10, 80, 40);
    const subjectAtom = makeFrozenAtom('A-subj', subjRect, {
      selector: '#caption',
      label: 'text "Hello"',
      kind: 'heading',
    });
    const anchorAtomBefore = makeFrozenAtom('A-anch', anchRect, {
      selector: 'img:nth-of-type(1)',
      label: 'card "photo"',
      kind: 'card',
    });
    const subjRef = makeFrozenPaintRef('W-cover-1', subjRect, { selector: '#caption', scope: 'doc:0' });
    const finding: LayoutFinding = {
      id: 'EXT-cover-1',
      rule: 'sibling-text-occluded',
      axis: 'spacing',
      severity: 'error',
      subject: subjectAtom,
      anchor: anchorAtomBefore,
      deltaPx: 20,
      crossRegion: false,
      witnessId: 'W-cover-1',
      message: 'Text occluded by sibling image',
    };

    const makeDec = (atomId: string, selector: string, kind: 'heading' | 'card', label: string, rect: typeof subjRect) => ({
      atomId,
      selector,
      kind,
      label,
      rect,
      edges: {
        left: { edge: 'left' as const, coord: rect.left, status: 'aligned' as const, railId: 'XL-1', deltaPx: 0 },
        right: { edge: 'right' as const, coord: rect.right, status: 'aligned' as const, railId: 'XR-1', deltaPx: 0 },
        top: { edge: 'top' as const, coord: rect.top, status: 'aligned' as const, railId: 'YT-1', deltaPx: 0 },
        bottom: { edge: 'bottom' as const, coord: rect.bottom, status: 'aligned' as const, railId: 'YB-1', deltaPx: 0 },
        midY: { edge: 'midY' as const, coord: rect.midY, status: 'aligned' as const, railId: 'YM-1', deltaPx: 0 },
      },
    });

    const beforeView = makeBaseView({
      findings: [finding],
      probeVerdicts: [{ subject: subjRef, rule: 'sibling-text-occluded', state: 'failed' }],
      decisions: [
        makeDec('A-subj', '#caption', 'heading', 'text "Hello"', subjRect),
        makeDec('A-anch', 'img:nth-of-type(1)', 'card', 'card "photo"', anchRect),
      ],
    });
    const afterView = makeBaseView({
      findings: [],
      probeVerdicts: [{ subject: subjRef, rule: 'sibling-text-occluded', state: 'passed' }],
      decisions: [
        makeDec('A-subj', '#caption', 'heading', 'text "Hello"', subjRect),
        makeDec('A-anch', 'img:nth-of-type(1)', 'card', 'card "cancel"', anchRect),
      ],
    });

    const diff = diffExtendedScanViews([beforeView], [afterView]);
    expect(diff.summary.resolved).toBe(0);
    expect(diff.changes[0].status).toBe('unverified');
    expect(diff.changes[0].reason).toBe('target-identity-mismatch');
  });

  it('rejects missing verdict.subject.scope, probedOpticalAtomIds:{}, decision.label:123, and layerAttempts:{} BEFORE launching scan', async () => {
    const dir = createTempDir();
    const cases: Array<[string, (v: Record<string, unknown>) => void]> = [
      [
        'missing-verdict-scope',
        (v) => {
          v.probeVerdicts = [
            { subject: { id: 'W-1', selector: '#pay' }, rule: 'low-contrast-text', state: 'failed' },
          ];
        },
      ],
      [
        'object-probed-atom-ids',
        (v) => {
          (((v.analysis as Record<string, unknown>).coverage as Record<string, unknown>)
            .optical as Record<string, unknown>).probedOpticalAtomIds = {};
        },
      ],
      [
        'numeric-decision-label',
        (v) => {
          (v.analysis as Record<string, unknown>).decisions = [
            { atomId: 'A-1', selector: '#btn', kind: 'control', label: 123 },
          ];
        },
      ],
      [
        'object-layer-attempts',
        (v) => {
          v.layerAttempts = {};
        },
      ],
    ];

    for (const [name, mutate] of cases) {
      const p = join(dir, `${name}.json`);
      const v = JSON.parse(JSON.stringify(makeBaseView({})));
      mutate(v);
      writeFileSync(p, JSON.stringify([v]));
      let launched = false;
      await expect(
        handleDiff(
          1,
          { beforeReportJsonPath: p, scan: { urls: ['https://r3.test/'] } },
          {
            readOptions: { allowedRootDir: dir },
            runWebScan: async () => {
              launched = true;
              return { results: [] };
            },
          },
        ),
      ).rejects.toThrow(McpInvalidParamsError);
      expect(launched, `${name} must fail before launching browser scan`).toBe(false);
    }
  });
});
