import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildViewProvenance } from '../src/adapters/web/scan/measure.js';
import { drawRedlineOnPixelImage } from '../src/core/offscreen-redline.js';
import type { PixelImage } from '../src/core/png-codec.js';
import { buildOverlayDto } from '../src/core/rails/overlay-dto.js';
import {
  compactRedlineBadgeLabel,
  layoutRedlineBadges,
  type PlacedBadgeRect,
} from '../src/core/redline-badge-layout.js';
import type { ProbeVerdict } from '../src/core/types/l0/extensions.js';
import type { LayoutFinding } from '../src/core/types/l0/finding.js';
import type { ScanView, ViewProvenance } from '../src/core/types/scan.js';
import { handleDiff } from '../src/interfaces/mcp/diff/handle.js';
import { readBeforeReportFile } from '../src/interfaces/mcp/diff/read.js';
import { McpInvalidParamsError } from '../src/interfaces/mcp/protocol.js';
import { sameTarget } from '../src/report/diff-core.js';
import { diffExtendedScanViews } from '../src/report/dynamic/diff.js';
import { diffScanFindings } from '../src/report/finding-evidence.js';
import { makeBoxRect, makeFrozenAtom, makeFrozenPaintRef } from './support/step-b-fixtures.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'caliper-v092-pr3-r2-node-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function makeProv(overrides: Partial<ViewProvenance> = {}): ViewProvenance {
  return {
    reportSchemaVersion: 2,
    configurationKey: 'cfg-r2',
    detectorVersion: '0.9.1',
    planKey: 'web:13inch:1280x800',
    planned: 1,
    ordinal: 0,
    complete: true,
    key: {
      ordinal: 0,
      requested: 'https://app.test/',
      effective: 'https://app.test/',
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
    ...overrides,
  };
}

function makeView(opts: {
  findings?: LayoutFinding[];
  decisions?: ScanView['analysis']['decisions'];
  probeVerdicts?: ProbeVerdict[];
  provenance?: ViewProvenance;
} = {}): ScanView {
  const findings = opts.findings ?? [];
  const decisions = opts.decisions ?? [
    {
      atomId: 'A-1',
      selector: '#go',
      kind: 'control' as const,
      label: 'button "Go"',
      regionId: 'main',
      rect: makeBoxRect(220, 40, 80, 36),
      edges: {},
    },
  ];
  return {
    url: 'https://app.test/',
    title: 'Test',
    scannedAt: '2026-12-25T00:00:00.000Z',
    platform: 'web',
    unit: 'px',
    viewport: { id: '13inch', label: '13-inch', width: 1280, height: 800 },
    provenance: opts.provenance ?? makeProv(),
    ...(opts.probeVerdicts ? { probeVerdicts: opts.probeVerdicts } : {}),
    analysis: {
      viewport: { width: 1280, height: 800 },
      xRails: [],
      yRails: [],
      decisions,
      findings,
      metrics: {
        totalAtoms: decisions.length,
        totalXRails: 0,
        totalYRails: 0,
        strongXRails: 0,
        strongYRails: 0,
        alignedEdgeCount: 0,
        offRailEdgeCount: 0,
        newRailEdgeCount: 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        findingCount: findings.length,
        crossRegionFindingCount: 0,
        gridScore: 100,
      },
      perf: { atomsExtracted: decisions.length, analysisTimeMs: 1, xRailCount: 0, yRailCount: 0 },
      coverage: {
        completeCoverageClaimed: false,
        extractionConfidence: 'normal',
        atoms: { collected: decisions.length, retained: decisions.length, truncated: 0 },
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
          eligible: decisions.length,
          skippedOccluded: 0,
          skippedTruncated: 0,
          evaluable: decisions.length,
          evaluated: decisions.length,
          insufficientEvidence: 0,
          occludedAtoms: [],
          probedOpticalAtomIds: [],
          contrastPassedAtomIds: [],
        },
      },
    },
  };
}

function countOverlappingPairs(rects: readonly PlacedBadgeRect[]): number {
  let pairs = 0;
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i];
      const b = rects[j];
      if (a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y) {
        pairs++;
      }
    }
  }
  return pairs;
}

describe('v0.9.2 PR 3 Review Fixes (Node)', () => {
  it('[R1-2] rejects placeholder …#trunc] suffix on non-stable div > input in both SDK and MCP diff', () => {
    const goAtom = makeFrozenAtom('A-go', makeBoxRect(220, 40, 80, 36), {
      selector: '#go',
      label: 'button "Go"',
    });
    const truncPlaceholderLabel = `input [${'A'.repeat(28)}…#trunc]`;
    const inputBefore = makeFrozenAtom('A-in', makeBoxRect(20, 40, 180, 40), {
      selector: 'div > input',
      label: truncPlaceholderLabel,
    });
    const inputAfter = makeFrozenAtom('A-in', makeBoxRect(20, 40, 180, 36), {
      selector: 'div > input',
      label: truncPlaceholderLabel,
    });

    const decBefore = [
      { atomId: 'A-go', selector: '#go', kind: 'control' as const, label: 'button "Go"', regionId: 'main', rect: goAtom.rect, edges: {} },
      { atomId: 'A-in', selector: 'div > input', kind: 'control' as const, label: truncPlaceholderLabel, regionId: 'main', rect: inputBefore.rect, edges: {} },
    ];
    const decAfter = [
      { atomId: 'A-go', selector: '#go', kind: 'control' as const, label: 'button "Go"', regionId: 'main', rect: goAtom.rect, edges: {} },
      { atomId: 'A-in', selector: 'div > input', kind: 'control' as const, label: truncPlaceholderLabel, regionId: 'main', rect: inputAfter.rect, edges: {} },
    ];

    expect(sameTarget(decBefore[1], decAfter[1])).toBe(false);

    const finding: LayoutFinding = {
      id: 'R-1',
      rule: 'row-height-inconsistent',
      axis: 'size',
      severity: 'warn',
      subject: goAtom,
      anchor: inputBefore,
      deltaPx: -4,
      crossRegion: false,
      message: 'Height mismatch',
    };
    const before = makeView({ findings: [finding], decisions: decBefore });
    const after = makeView({ findings: [], decisions: decAfter });

    const sdk = diffScanFindings([before], [after], { sameConfiguration: true });
    expect(sdk).toHaveLength(1);
    expect(sdk[0].status).toBe('unverified');

    const mcp = diffExtendedScanViews([before], [after]);
    expect(mcp.summary.resolved).toBe(0);
    expect(mcp.changes[0].status).toBe('unverified');
  });

  it('[R1-3] rejects malformed decisions[].rect, probeVerdicts[].subject.rect, probeVerdicts[].rule, and finding.subject.visibleRect pre-scan (0 runner calls)', async () => {
    const dir = createTempDir();
    const rect = makeBoxRect(40, 40, 100, 32);
    const atom = makeFrozenAtom('A-1', rect, { selector: '#cta', label: 'button "CTA"' });
    const validFinding: LayoutFinding = {
      id: 'F-1',
      rule: 'low-contrast-text',
      axis: 'optical',
      severity: 'error',
      subject: { ...atom, visibleRect: rect },
      anchor: atom,
      deltaPx: -2,
      crossRegion: false,
      message: 'Low contrast',
    };
    const validVerdict: ProbeVerdict = {
      subject: makeFrozenPaintRef('W-1', rect, { selector: '#cta', scope: 'doc:0' }),
      rule: 'low-contrast-text',
      state: 'failed',
    };

    const mutations: Array<readonly [string, (view: Record<string, unknown>) => void]> = [
      [
        'decision-rect-midY',
        (v) => {
          const dec = ((v.analysis as Record<string, unknown>).decisions as Array<Record<string, unknown>>)[0];
          dec.rect = { ...rect, midY: rect.midY + 1111 };
        },
      ],
      [
        'verdict-subject-rect-midX',
        (v) => {
          const pv = (v.probeVerdicts as Array<Record<string, unknown>>)[0];
          const subj = pv.subject as Record<string, unknown>;
          subj.rect = { ...rect, midX: rect.midX + 1111 };
        },
      ],
      [
        'verdict-l1-rule',
        (v) => {
          const pv = (v.probeVerdicts as Array<Record<string, unknown>>)[0];
          pv.rule = 'web-target-size-minimum';
        },
      ],
      [
        'finding-visibleRect-width',
        (v) => {
          const f = ((v.analysis as Record<string, unknown>).findings as Array<Record<string, unknown>>)[0];
          const subj = f.subject as Record<string, unknown>;
          subj.visibleRect = { ...rect, width: 10000 };
        },
      ],
    ];

    for (const [name, mutate] of mutations) {
      const view = structuredClone(
        makeView({ findings: [validFinding], probeVerdicts: [validVerdict] }),
      ) as unknown as Record<string, unknown>;
      mutate(view);
      const reportPath = join(dir, `${name}.json`);
      writeFileSync(reportPath, JSON.stringify([view]), 'utf8');

      expect(() => readBeforeReportFile(reportPath, { allowedRootDir: dir }), name).toThrow(
        McpInvalidParamsError,
      );

      let runnerCalls = 0;
      await expect(
        handleDiff(
          1,
          { beforeReportJsonPath: reportPath, scan: { urls: ['https://app.test/'] } },
          {
            readOptions: { allowedRootDir: dir },
            runWebScan: async () => {
              runnerCalls++;
              return { results: [] };
            },
          },
        ),
        name,
      ).rejects.toThrow(McpInvalidParamsError);
      expect(runnerCalls, `${name} should reject before invoking runner`).toBe(0);
    }
  });

  it('[R1-4] offscreen multi-tier badge layout achieves 0/0/0/0 overlaps for 4..7 real buildOverlayDto element-crowded badges in 640x40 clip', () => {
    expect(compactRedlineBadgeLabel('F-1 element-crowded (+2px)', 'F-1')).toBe('F-1 (+2px)');
    const subj = makeFrozenAtom('A-1', makeBoxRect(6, 15, 34, 10), { selector: '#a' });
    const anchor = makeFrozenAtom('A-2', makeBoxRect(42, 15, 34, 10), { selector: '#b' });

    for (const count of [4, 5, 6, 7]) {
      const findings: LayoutFinding[] = Array.from({ length: count }, (_, i) => ({
        id: `F-${i + 1}`,
        rule: 'element-crowded',
        axis: 'spacing',
        severity: 'error',
        subject: subj,
        anchor,
        deltaPx: 2,
        crossRegion: false,
        message: 'Crowded',
      }));
      const dto = buildOverlayDto(makeView({ findings }).analysis, findings, 'px');
      expect(dto.findings[0].badgeText).toBe('F-1 element-crowded (+2px)');

      const laidOut = layoutRedlineBadges({
        items: dto.findings.map((f) => ({
          id: f.id,
          fullLabel: f.badgeText,
          anchorX: f.subjectRect.left,
          anchorTop: f.subjectRect.top,
          anchorBottom: f.subjectRect.bottom,
          meta: f.id,
        })),
        clipLeft: 0,
        clipTop: 0,
        clipRight: 640,
        clipBottom: 40,
        fixedObstacles: [],
        tiers: [
          {
            labelMode: 'full',
            marginX: 2,
            marginY: 1,
            gap: 2,
            padX: 5,
            padY: 3,
            fontScale: 1,
            measure: (raw, maxW) => ({ fittedLabel: raw, w: Math.min(maxW, raw.length * 6 + 10), h: 13 }),
          },
          {
            labelMode: 'compact',
            marginX: 2,
            marginY: 1,
            gap: 2,
            padX: 3,
            padY: 2,
            fontScale: 1,
            measure: (raw, maxW) => ({ fittedLabel: raw, w: Math.min(maxW, raw.length * 6 + 6), h: 11 }),
          },
        ],
      });
      expect(laidOut).toHaveLength(count);
      expect(countOverlappingPairs(laidOut.map((b) => b.rect)), `count=${count}`).toBe(0);
      for (const b of laidOut) {
        expect(b.rect.x).toBeGreaterThanOrEqual(0);
        expect(b.rect.x + b.rect.w).toBeLessThanOrEqual(640);
        expect(b.rect.y).toBeGreaterThanOrEqual(0);
        expect(b.rect.y + b.rect.h).toBeLessThanOrEqual(40);
      }

      // Smoke-verify full offscreen pixel paint on 640x40 clip
      const img: PixelImage = { width: 640, height: 480, data: new Uint8ClampedArray(640 * 480 * 4).fill(255) };
      const painted = drawRedlineOnPixelImage(img, dto, {
        scaleFactor: 1,
        showGlobalRails: false,
        showHud: false,
        focusClip: { x: 0, y: 0, width: 640, height: 40 },
      });
      let redPx = 0;
      for (let y = 0; y < 40; y++) {
        for (let x = 0; x < 640; x++) {
          const idx = (y * 640 + x) * 4;
          if (painted.data[idx] > 200 && painted.data[idx + 1] < 70 && painted.data[idx + 2] < 70) redPx++;
        }
      }
      expect(redPx).toBeGreaterThan(count * 200);
    }
  });

  it('[R1-5] extractOptions.overscanPx and other extraction bounds participate in configurationKey and block cross-overscan diffs', () => {
    const key = makeProv().key;
    const baseProv = buildViewProvenance({}, false, 'off', true, false, key, true, 'url-fp', 'sess-fp');
    const explicitDefaultProv = buildViewProvenance(
      {
        extractOptions: {
          viewportOnly: true,
          overscanPx: 120,
          maxAtoms: 1200,
          maxDomNodesVisited: 15000,
          maxRowsPerTable: 20,
          excludeOverlays: false,
          includeOverlayOptions: false,
        },
      },
      false,
      'off',
      true,
      false,
      key,
      true,
      'url-fp',
      'sess-fp',
    );
    expect(explicitDefaultProv.configurationKey).toBe(baseProv.configurationKey);

    const zeroOverscanProv = buildViewProvenance(
      { extractOptions: { overscanPx: 0 } },
      false,
      'off',
      true,
      false,
      key,
      true,
      'url-fp',
      'sess-fp',
    );
    expect(zeroOverscanProv.configurationKey).not.toBe(baseProv.configurationKey);
    expect(
      (zeroOverscanProv.effectiveConfig?.l0Thresholds?.extract as { overscanPx?: number } | undefined)
        ?.overscanPx,
    ).toBe(0);

    const diff = diffExtendedScanViews(
      [makeView({ provenance: baseProv })],
      [makeView({ provenance: zeroOverscanProv })],
    );
    expect(diff.comparable).toBe(false);
    expect(diff.reasons).toContain('configuration-mismatch');
  });
});
