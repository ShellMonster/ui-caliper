import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  stratifyFocusProbeTargets,
  type FocusProbeTarget,
} from '../../../src/adapters/web/dynamic/focus.js';
import { evaluateActionTextWitness } from '../../../src/core/optical/v2/action-text.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { createPixelImage, type PixelImage } from '../../../src/core/png-codec.js';
import { analyzeSpacingAndGeometry } from '../../../src/core/rules/spacing/analyze.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import { parseLayoutSpec } from '../../../src/core/tokens/v2/validate.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { FocusReadabilityReferenceItem } from '../../../src/core/types/l1/focus.js';
import type { GuidelineItem } from '../../../src/core/types/l1/guideline.js';
import type { ScanView } from '../../../src/core/types/scan.js';
import { parseCliScanArgs } from '../../../src/interfaces/cli/parse-argv.js';
import { formatCliViewCoverageLines } from '../../../src/interfaces/coverage-output.js';
import { handleMcpJsonRpc } from '../../../src/interfaces/mcp/handlers.js';
import { formatGuidelineEvidence } from '../../../src/report/guideline-evidence.js';
import {
  deepFreeze,
  makeBoxRect,
  makeFrozenPaintRef,
} from '../../support/step-b-fixtures.js';

function drawStrokes(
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
        const idx = (y * img.width + (x + dx)) * 4;
        img.data[idx] = rgba[0];
        img.data[idx + 1] = rgba[1];
        img.data[idx + 2] = rgba[2];
        img.data[idx + 3] = rgba[3];
      }
    }
  }
}

describe('Dogfood Fixes — Pure Node Unit Regressions', () => {
  it('Fix 1: formats L1 v2 FocusReadabilityReferenceItem and L2 v2 violations in CLI text mode without crashing', () => {
    const apcaItem: FocusReadabilityReferenceItem = {
      id: 'apca-readability',
      level: 'info',
      basis: 'platform-recommendation',
      action: 'review',
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      source: 'https://www.w3.org/WAI/GL/task-forces/silver/wiki/Visual_Contrast_of_Text_Subgroup',
      message: 'APCA Lc 42.5 below reference 60',
      atomIds: ['A-7'],
      limitations: ['experimental-apca'],
      measured: { lc: 42.5, ratio: 3.8 },
    };
    const focusItem: FocusReadabilityReferenceItem = {
      id: 'focus-appearance',
      level: 'info',
      basis: 'platform-recommendation',
      action: 'review',
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      source: 'https://www.w3.org/TR/WCAG22/#focus-appearance',
      message: 'Focus indicator area 96px² < 420px²',
      atomIds: ['#nav-home'],
      limitations: [],
      measured: { areaCssPx2: 96, requiredAreaCssPx2: 420, ratio: 1.45, visibleFraction: 1 },
    };
    const v1TargetItem: GuidelineItem = {
      id: 'wcag-target-size',
      level: 'info',
      basis: 'platform-recommendation',
      action: 'review',
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      scope: 'main',
      unit: 'px',
      source: 'https://www.w3.org/TR/WCAG22/#target-size-minimum',
      message: 'Target smaller than 24x24px',
      exceptions: 'Inline links excluded',
      atomIds: ['A-1'],
      reference: 'target',
      referenceValue: 24,
      measured: { width: 18, height: 18, bounds: 'measured', gap: 2 },
      selectors: ['#tiny-btn'],
    };

    const apcaZh = formatGuidelineEvidence(apcaItem, false);
    const apcaEn = formatGuidelineEvidence(apcaItem, true);
    const focusZh = formatGuidelineEvidence(focusItem, false);
    const focusEn = formatGuidelineEvidence(focusItem, true);
    const v1En = formatGuidelineEvidence(v1TargetItem, true);

    expect(apcaZh).toContain('apca-readability');
    expect(apcaZh).toContain('APCA Lc 42.5');
    expect(apcaZh).toContain('WCAG 3.8:1');
    expect(apcaEn).toContain('apca-readability');
    expect(focusZh).toContain('面积 96/420px²');
    expect(focusEn).toContain('Area 96/420px²');
    expect(focusEn).toContain('Visible 100%');
    expect(v1En).toContain('#tiny-btn');

    const mockView = {
      url: 'https://example.test/',
      title: 'Test',
      platform: 'web',
      unit: 'px',
      scaleFactor: 2,
      viewport: { id: '13inch', label: '13inch', width: 1440, height: 900 },
      scannedAt: '2026-12-24T00:00:00.000Z',
      analysis: {
        viewport: { width: 1440, height: 900 },
        xRails: [],
        yRails: [],
        decisions: [],
        findings: [],
        metrics: {
          totalAtoms: 10,
          totalXRails: 0,
          totalYRails: 0,
          strongXRails: 0,
          strongYRails: 0,
          alignedEdgeCount: 0,
          offRailEdgeCount: 0,
          newRailEdgeCount: 0,
          railCoverageRatio: 0,
          offRailRatio: 0,
          findingCount: 0,
          crossRegionFindingCount: 0,
          gridScore: 100,
        },
        perf: { atomsExtracted: 10, xRailCount: 0, yRailCount: 0, analysisTimeMs: 2 },
        guidelines: {
          version: 2,
          profile: 'web-wcag',
          state: 'measured',
          items: [apcaItem, focusItem, v1TargetItem],
          coverage: { eligible: 3, evaluated: 3, skipped: 0, truncated: 0 },
        },
        specViolations: [
          {
            basis: 'project-convention-spec',
            ruleId: 'conventions.drawerActions',
            kind: 'drawerActions',
            metric: 'slot',
            scope: 'drawer',
            direction: 'ltr',
            atomIds: ['#cancel', '#save'],
            expected: 'any-footer-end',
            measured: 'footer-start',
          },
          {
            basis: 'project-token-spec',
            ruleId: 'web-tokens',
            scope: 'page',
            atomIds: ['A-2'],
            metric: 'spacing',
            unit: 'px',
            measured: 11,
            nearest: 8,
            delta: 3,
            tolerance: 1,
          },
        ],
      },
    } as unknown as ScanView;

    const zhLines = formatCliViewCoverageLines(mockView, 'zh');
    const enLines = formatCliViewCoverageLines(mockView, 'en');
    expect(zhLines.some((l) => l.includes('apca-readability'))).toBe(true);
    expect(zhLines.some((l) => l.includes('focus-appearance'))).toBe(true);
    expect(zhLines.some((l) => l.includes('drawerActions.slot'))).toBe(true);
    expect(zhLines.join('\n')).not.toContain('undefined');
    expect(enLines.join('\n')).not.toContain('undefined');
  });

  it('Fix 3: excludes out-of-flow corner dismiss (isCornerDismissButton) children from card-padding symmetry while keeping real asymmetric flow content', () => {
    const modalCard: VisualAtom = {
      id: 'A-modal',
      kind: 'card',
      subKind: 'card',
      tag: 'div',
      role: 'dialog',
      label: 'div "Settings"',
      selector: '#modal',
      regionId: 'main',
      ancestorAtomIds: [],
      hasDistinctSurface: true,
      rect: makeBoxRect(400, 150, 520, 320),
      contentBounds: { left: 424, top: 170, right: 896, bottom: 450 },
    };
    const cornerClose: VisualAtom = {
      id: 'A-close',
      kind: 'control',
      subKind: 'button',
      controlTag: 'icon-button',
      tag: 'button',
      label: 'button "Close"',
      selector: '#modal-close',
      regionId: 'main',
      ancestorAtomIds: ['A-modal'],
      isCornerDismissButton: true,
      rect: makeBoxRect(876, 162, 32, 32), // top: 12px, right: 12px vs card padding 20px / 24px
    };
    const saveBtn: VisualAtom = {
      id: 'A-save',
      kind: 'control',
      subKind: 'button',
      controlTag: 'button',
      tag: 'button',
      label: 'button "Save"',
      selector: '#modal-save',
      regionId: 'main',
      ancestorAtomIds: ['A-modal'],
      rect: makeBoxRect(816, 418, 80, 32),
    };

    const clean = analyzeSpacingAndGeometry([modalCard, cornerClose, saveBtn], {
      width: 1440,
      height: 900,
    });
    expect(
      clean.findings.filter(
        (f) => f.rule === 'card-padding-asymmetry' || f.rule === 'card-padding-vertical-asymmetry',
      ),
    ).toEqual([]);

    // Real asymmetric normal-flow content still triggers card-padding-asymmetry
    const skewedModal: VisualAtom = {
      ...modalCard,
      contentBounds: { left: 424, top: 170, right: 908, bottom: 450 }, // left=24px vs right=12px
    };
    const skewed = analyzeSpacingAndGeometry([skewedModal, cornerClose, saveBtn], {
      width: 1440,
      height: 900,
    });
    expect(skewed.findings.some((f) => f.rule === 'card-padding-asymmetry')).toBe(true);
  });

  it('Fix 5C: allows LayoutSpecV2 with conventions-only to omit rules/designTokens while rejecting malformed values', () => {
    const conventionsOnly = {
      version: 2,
      conventions: {
        drawerActions: { slot: 'any-footer-end', primarySide: 'end', minGapPx: 8 },
        formLabels: { layout: 'horizontal-end', colon: 'required' },
      },
    };
    expect(() => parseLayoutSpec(conventionsOnly)).not.toThrow();
    const parsed = parseLayoutSpec(conventionsOnly);
    expect(parsed.version).toBe(2);
    if (parsed.version === 2) {
      expect(parsed.rules).toEqual([]);
      expect(parsed.designTokens).toEqual([]);
      expect(parsed.conventions?.drawerActions?.slot).toBe('any-footer-end');
    }

    const evalRes = evaluateTokensV2({
      spec: parsed as Extract<typeof parsed, { version: 2 }>,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1440,
      viewKey: 'v1',
      scopeId: 'doc:0',
      actionBars: [
        {
          containerKind: 'drawer',
          containerId: '#d1',
          direction: 'ltr',
          physicalSlot: 'footer-right',
          primaryPhysicalSide: 'right',
          gapPx: 8,
          atomIds: ['#cancel', '#save'],
        },
      ],
      formLabels: [
        {
          containerId: '#f1',
          layout: 'horizontal-end',
          colonRatio: 1,
          pairCount: 3,
          atomIds: ['#l1', '#l2', '#l3'],
        },
      ],
    });
    expect(evalRes.violations).toEqual([]);

    // Malformed non-array rules / designTokens are still strictly rejected
    expect(() =>
      parseLayoutSpec({ ...conventionsOnly, rules: 'bad' }),
    ).toThrow(TypeError);
    expect(() =>
      parseLayoutSpec({ ...conventionsOnly, designTokens: 123 }),
    ).toThrow(TypeError);
    expect(() => parseLayoutSpec({ version: 2 })).toThrow(TypeError);
    expect(() => parseLayoutSpec({ version: 1, rules: [] })).toThrow(RangeError);
  });

  it('PR 4 Item 1: rejects empty LayoutSpec v2 sections across parseLayoutSpec, analyzeAtomsAndOptical, CLI --layout-spec, and MCP layout_probe_scan', async () => {
    const emptySpecs = [
      { version: 2, rules: [] },
      { version: 2, designTokens: [] },
      { version: 2, conventions: {} },
      { version: 2, rules: [], designTokens: [], conventions: {} },
    ];
    const tmpDir = mkdtempSync(join(tmpdir(), 'caliper-empty-spec-'));
    try {
      for (const [idx, badSpec] of emptySpecs.entries()) {
        expect(() => parseLayoutSpec(badSpec)).toThrow(/non-empty rules, designTokens, or conventions/);
        expect(() =>
          analyzeAtomsAndOptical({
            atoms: [],
            viewport: { width: 1280, height: 800 },
            platform: 'web',
            unit: 'px',
            analyzerOptions: { layoutSpec: badSpec as never },
          }),
        ).toThrow(/non-empty rules, designTokens, or conventions/);

        const specPath = join(tmpDir, `empty-${idx}.json`);
        writeFileSync(specPath, JSON.stringify(badSpec));
        await expect(
          parseCliScanArgs('scan', ['http://127.0.0.1:4173/', '--layout-spec', specPath], {}),
        ).rejects.toThrow(/non-empty rules, designTokens, or conventions/);

        const mcpRes = (await handleMcpJsonRpc({
          jsonrpc: '2.0',
          id: 100 + idx,
          method: 'tools/call',
          params: {
            name: 'layout_probe_scan',
            arguments: { urls: ['http://127.0.0.1:4173/'], layoutSpec: badSpec },
          },
        })) as { error?: { code?: number; message?: string } };
        expect(mcpRes?.error?.code).toBe(-32602);
        expect(mcpRes?.error?.message).toMatch(/non-empty rules, designTokens, or conventions/);
      }

      // Undefined convention sub-fields MUST also be rejected identically in JS object form (matching JSON round-trip)
      const undefinedConventionSpecs = [
        { version: 2, conventions: { formLabels: undefined } },
        { version: 2, conventions: { drawerActions: undefined } },
        { version: 2, conventions: { modalActions: undefined } },
        {
          version: 2,
          rules: [],
          designTokens: [],
          conventions: {
            drawerActions: undefined,
            modalActions: undefined,
            formLabels: undefined,
          },
        },
      ];
      for (const badSpec of undefinedConventionSpecs) {
        expect(() => parseLayoutSpec(badSpec)).toThrow(
          /non-empty rules, designTokens, or conventions/,
        );
        expect(() =>
          analyzeAtomsAndOptical({
            atoms: [],
            viewport: { width: 1280, height: 800 },
            platform: 'web',
            unit: 'px',
            analyzerOptions: { layoutSpec: badSpec as never },
          }),
        ).toThrow(/non-empty rules, designTokens, or conventions/);
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Fix 7: action-text evaluates bordered danger CTA with action-button wording, skips single-glyph dismiss icons, and fails real borderless links', () => {
    const img = createPixelImage(400, 120, [255, 255, 255, 255]);
    const rect = makeBoxRect(40, 30, 140, 24);
    drawStrokes(img, 40, 30, 140, 24, [0xbf, 0xbf, 0xbf, 255]); // ~1.84:1 on white

    const borderedDanger = deepFreeze({
      kind: 'action' as const,
      subject: makeFrozenPaintRef('W-bordered', rect, {
        selector: '#delete-account',
        label: 'Delete account',
      }),
      frameId: 'frame:0',
      lines: [rect],
      size: 14,
      weight: 400,
      wall: true,
      enabled: true,
    });
    const borderedRes = evaluateActionTextWitness(borderedDanger, img, 1, { lang: 'en' });
    expect(borderedRes.verdict.state).toBe('failed');
    expect(borderedRes.finding?.message).toContain('Action button text contrast below threshold');
    expect(borderedRes.finding?.message).not.toContain('borderless');

    const clearIconRect = makeBoxRect(220, 30, 16, 16);
    drawStrokes(img, 220, 30, 16, 16, [0xbf, 0xbf, 0xbf, 255]);
    const clearIcon = deepFreeze({
      kind: 'action' as const,
      subject: makeFrozenPaintRef('W-clear', clearIconRect, {
        selector: '#clear-icon',
        label: '×',
      }),
      frameId: 'frame:0',
      lines: [clearIconRect],
      size: 14,
      weight: 400,
      wall: false,
      enabled: true,
    });
    const clearRes = evaluateActionTextWitness(clearIcon, img, 1, { lang: 'en' });
    expect(clearRes.verdict.state).toBe('unverified');
    expect(clearRes.verdict.reason).toBe('icon-symbol-only');
    expect(clearRes.finding).toBeUndefined();

    const realBorderless = deepFreeze({
      ...borderedDanger,
      subject: makeFrozenPaintRef('W-del', rect, { selector: '#delete-link', label: 'Delete Rule' }),
      wall: false,
    });
    const borderlessRes = evaluateActionTextWitness(realBorderless, img, 1, { lang: 'en' });
    expect(borderlessRes.verdict.state).toBe('failed');
    expect(borderlessRes.finding?.rule).toBe('low-contrast-text');
    expect(borderlessRes.finding?.message).toContain('Low borderless action text contrast');
  });

  it('Fix 8: stratifies focus-probe budget across header-nav (max 4/12) and main/primary (at least 8/12) with clean slot reclamation', () => {
    const mk = (prefix: string, count: number, landmark: FocusProbeTarget['landmark']): FocusProbeTarget[] =>
      Array.from({ length: count }, (_, i) => ({
        selector: `#${prefix}-${i}`,
        targetRect: makeBoxRect(10 + i * 20, 10, 16, 16),
        landmark,
      }));

    // 12 header + 12 main -> 4 header + 8 main (preserving relative order)
    const balanced = stratifyFocusProbeTargets([...mk('h', 12, 'header-nav'), ...mk('m', 12, 'main')], 12);
    expect(balanced).toHaveLength(12);
    expect(balanced.filter((t) => t.landmark === 'header-nav').map((t) => t.selector)).toEqual([
      '#h-0',
      '#h-1',
      '#h-2',
      '#h-3',
    ]);
    expect(balanced.filter((t) => t.landmark === 'main').map((t) => t.selector)).toEqual([
      '#m-0',
      '#m-1',
      '#m-2',
      '#m-3',
      '#m-4',
      '#m-5',
      '#m-6',
      '#m-7',
    ]);

    // 12 header + 3 main -> reclaims 5 unused main slots for header (9 header + 3 main = 12)
    const scarceMain = stratifyFocusProbeTargets([...mk('h', 12, 'header-nav'), ...mk('m', 3, 'main')], 12);
    expect(scarceMain).toHaveLength(12);
    expect(scarceMain.filter((t) => t.landmark === 'header-nav')).toHaveLength(9);
    expect(scarceMain.filter((t) => t.landmark === 'main')).toHaveLength(3);

    // 2 header + 15 main -> reclaims 2 unused header slots for main (2 header + 10 main = 12)
    const scarceHeader = stratifyFocusProbeTargets([...mk('h', 2, 'header-nav'), ...mk('m', 15, 'main')], 12);
    expect(scarceHeader).toHaveLength(12);
    expect(scarceHeader.filter((t) => t.landmark === 'header-nav')).toHaveLength(2);
    expect(scarceHeader.filter((t) => t.landmark === 'main')).toHaveLength(10);

    // 15 header + 0 main -> all 12 header
    const headerOnly = stratifyFocusProbeTargets(mk('h', 15, 'header-nav'), 12);
    expect(headerOnly).toHaveLength(12);
    expect(headerOnly.every((t) => t.landmark === 'header-nav')).toBe(true);
  });
});
