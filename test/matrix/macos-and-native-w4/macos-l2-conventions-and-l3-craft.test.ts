import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { buildMacOSSnapshot } from '../../../src/adapters/macos/mapper/snapshot.js';
import { parseMacOSCaptureResponse } from '../../../src/adapters/macos/protocol/parse.js';
import { analyzeCrossViewConsistency } from '../../../src/core/advisories/consistency.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { decodePng } from '../../../src/core/png-codec.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type { LayoutSpec } from '../../../src/core/types/l2/spec.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import { expectTierIsolation } from '../../kit/contracts/index.js';
import { renderSynthScene, type RgbaColor } from '../../kit/pixel-synth/index.js';
import { makeMacOSPayload, type MacNodeInput } from './_helpers.js';

function parseMac(opts: Parameters<typeof makeMacOSPayload>[0], screenshotPng?: Buffer) {
  const parsed = parseMacOSCaptureResponse(JSON.stringify(makeMacOSPayload(opts)));
  return buildMacOSSnapshot(parsed, screenshotPng ? { screenshotPng } : undefined);
}

describe('macOS native L2 conventions (8 subdomains) + Android/iOS parity and L3 craft/consistency closure', () => {
  it('validates L2 designTokens (pt + dark scheme), siblingSpacing with AXSplitter, maxTextLines, and equalWidthGroups on macOS', async () => {
    const snap = parseMac({
      width: 1000,
      height: 700,
      children: [
        {
          id: 'settings-col',
          role: 'AXGroup',
          roleCategory: 'container',
          rect: { x: 40, y: 40, w: 500, h: 420 },
          children: [
            {
              id: 'fld-a',
              role: 'AXTextField',
              roleCategory: 'field',
              rect: { x: 60, y: 60, w: 260, h: 32 },
            },
            {
              id: 'split-1',
              role: 'AXSplitter',
              roleCategory: 'other',
              rect: { x: 60, y: 95, w: 260, h: 2 },
            },
            {
              id: 'fld-b',
              role: 'AXTextField',
              roleCategory: 'field',
              rect: { x: 60, y: 112, w: 260, h: 32 },
            },
            {
              id: 'fld-c',
              role: 'AXTextField',
              roleCategory: 'field',
              rect: { x: 60, y: 164, w: 290, h: 32 },
            },
            {
              id: 'desc-text',
              role: 'AXStaticText',
              roleCategory: 'text',
              title: 'Multi-line macOS settings helper note that wraps across four lines.',
              rect: { x: 60, y: 220, w: 300, h: 72 },
              typography: { fontSize: 13, fontWeight: 400, lineHeight: 18, lineCount: 4 },
            },
          ],
        },
      ],
    });

    const spec: LayoutSpec = {
      version: 2,
      designTokens: [
        {
          id: 'macos-dark-tokens',
          platform: 'macos',
          scope: '*',
          unit: 'pt',
          scheme: 'dark',
          tolerance: 0.5,
          values: {
            fontSize: [12, 14, 16],
            controlHeight: [28, 32],
          },
          brandColors: ['#0a84ff'],
        },
      ],
      conventions: {
        siblingSpacing: [
          {
            id: 'mac-splitter-clearance',
            platform: 'macos',
            unit: 'pt',
            minSeparatorClearance: 8,
            tolerance: 0.5,
          },
        ],
        maxTextLines: [
          {
            id: 'mac-body-max-lines',
            platform: 'macos',
            maxLines: 2,
          },
        ],
        equalWidthGroups: [
          {
            id: 'mac-field-equal-width',
            platform: 'macos',
            unit: 'pt',
            role: 'field',
            minGroupSize: 3,
            tolerance: 2,
          },
        ],
      },
    };

    const base = analyzeAtomsAndOptical({
      atoms: snap.atoms,
      viewport: snap.viewport,
      platform: 'macos',
      unit: 'pt',
      scaleFactor: 2,
      pageMeta: snap.pageMeta,
      typographySamples: snap.typographySamples,
      colorScheme: 'dark',
      checkPillOptical: false,
    });
    const withSpec = analyzeAtomsAndOptical({
      atoms: snap.atoms,
      viewport: snap.viewport,
      platform: 'macos',
      unit: 'pt',
      scaleFactor: 2,
      pageMeta: snap.pageMeta,
      typographySamples: snap.typographySamples,
      colorScheme: 'dark',
      checkPillOptical: false,
      analyzerOptions: { layoutSpec: spec },
    });

    expectTierIsolation(base, withSpec, { requirePopulatedChannels: ['specViolations'] });
    const violations = withSpec.specViolations ?? [];
    expect(violations.some((v) => 'ruleId' in v && v.ruleId === 'macos-dark-tokens' && 'metric' in v && v.metric === 'fontSize')).toBe(true);
    expect(violations.some((v) => 'ruleId' in v && v.ruleId === 'mac-splitter-clearance' && 'metric' in v && v.metric === 'separatorClearance')).toBe(true);
    expect(violations.some((v) => 'ruleId' in v && v.ruleId === 'mac-body-max-lines' && 'metric' in v && v.metric === 'maxTextLines')).toBe(true);
    expect(violations.some((v) => 'ruleId' in v && v.ruleId === 'mac-field-equal-width' && 'metric' in v && v.metric === 'equalWidth')).toBe(true);
  });

  it('validates L2 drawerActions, modalActions (AXSheet Cancel/OK), formLabels, and darkSurfaceSlots across macOS, Android, and iOS', async () => {
    // 1. macOS dark Retina PNG + AXSheet modal + dark icon slot
    const w = 400;
    const h = 280;
    const s = 2;
    const DARK_BG: RgbaColor = [20, 22, 26, 1];
    const WHITE_PATCH: RgbaColor = [250, 250, 252, 1];
    const png = renderSynthScene({
      width: w * s,
      height: h * s,
      background: DARK_BG,
      ssaaFactor: 1,
      boxes: [
        { id: 'glare', x: 40 * s, y: 40 * s, width: 32 * s, height: 32 * s, radii: 4 * s, fill: WHITE_PATCH },
        { id: 'dark-ok', x: 120 * s, y: 40 * s, width: 32 * s, height: 32 * s, radii: 4 * s, fill: [32, 36, 44, 1] },
      ],
      glyphs: [],
    }).png;

    const macSnap = parseMac(
      {
        width: w,
        height: h,
        scaleFactor: 2,
        screenshotStatus: 'captured',
        children: [
          {
            id: 'slot-glare',
            role: 'AXButton',
            roleCategory: 'button',
            title: null,
            label: null,
            rect: { x: 40, y: 40, w: 32, h: 32 },
          },
          {
            id: 'slot-dark',
            role: 'AXButton',
            roleCategory: 'button',
            title: null,
            label: null,
            rect: { x: 120, y: 40, w: 32, h: 32 },
          },
          {
            id: 'sheet-confirm',
            role: 'AXSheet',
            subrole: 'AXDialog',
            roleCategory: 'overlay',
            title: 'Confirm Delete',
            rect: { x: 60, y: 120, w: 280, h: 120 },
            children: [
              { id: 'btn-ok', role: 'AXButton', roleCategory: 'button', title: 'OK', rect: { x: 80, y: 192, w: 80, h: 28 } },
              { id: 'btn-cancel', role: 'AXButton', roleCategory: 'button', title: 'Cancel', rect: { x: 172, y: 192, w: 80, h: 28 } },
            ],
          },
        ],
      },
      png,
    );

    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        drawerActions: {
          id: 'conv-drawer',
          slot: 'footer-end',
          primarySide: 'end',
          minGapPx: 8,
        },
        modalActions: {
          id: 'conv-modal-sheet',
          slot: 'footer-end',
          primarySide: 'end',
        },
        formLabels: {
          id: 'conv-form-labels',
          layout: 'horizontal-end',
          colon: 'required',
        },
        darkSurfaceSlots: [
          {
            id: 'conv-dark-slot',
            platform: 'macos',
            scope: 'testId:slot-glare',
            maxLuminance: 0.25,
            maxWhitePatchRatio: 0.1,
          },
          {
            id: 'conv-dark-slot-ok',
            platform: 'macos',
            scope: 'testId:slot-dark',
            maxLuminance: 0.25,
            maxWhitePatchRatio: 0.1,
          },
        ],
      },
    };

    const decoded = decodePng(png);
    const macV2 = evaluateTokensV2({
      spec,
      platform: 'macos',
      unit: 'pt',
      viewportWidth: w,
      viewportHeight: h,
      scaleFactor: 2,
      scheme: 'dark',
      direction: 'ltr',
      viewKey: 'macos:sheet',
      scopeId: 'doc:0',
      retainedAtoms: macSnap.atoms,
      decodedScreenshot: decoded,
      actionBars: [
        {
          containerKind: 'drawer',
          containerId: 'inspector-drawer',
          direction: 'ltr',
          physicalSlot: 'footer-left',
          primaryPhysicalSide: 'left',
          gapPx: 4,
          atomIds: ['macos-btn-ok', 'macos-btn-cancel'],
        },
        {
          containerKind: 'modal',
          containerId: 'sheet-confirm',
          direction: 'ltr',
          physicalSlot: 'footer-right',
          primaryPhysicalSide: 'left',
          gapPx: 12,
          atomIds: ['macos-btn-ok', 'macos-btn-cancel'],
        },
      ],
      formLabels: [
        {
          containerId: 'prefs-form',
          layout: 'vertical-top',
          colonRatio: 0,
          pairCount: 3,
          atomIds: ['lbl-1', 'lbl-2', 'lbl-3'],
        },
      ],
    });

    expect(macV2.violations.some((v) => v.ruleId === 'conv-drawer' && v.metric === 'slot')).toBe(true);
    expect(macV2.violations.some((v) => v.ruleId === 'conv-modal-sheet' && v.metric === 'primarySide')).toBe(true);
    expect(macV2.violations.some((v) => v.ruleId === 'conv-form-labels' && v.metric === 'labelLayout')).toBe(true);
    expect(macV2.violations.some((v) => v.ruleId === 'conv-form-labels' && v.metric === 'labelColon')).toBe(true);
    expect(macV2.violations.some((v) => v.ruleId === 'conv-dark-slot' && v.metric === 'darkSurfaceLuminance')).toBe(true);
    expect(macV2.violations.some((v) => v.ruleId === 'conv-dark-slot' && v.metric === 'darkSurfaceWhitePatch')).toBe(true);
    expect(macV2.passedProofs.some((p) => p.ruleId === 'conv-dark-slot-ok' && p.fact === 'darkSurfaceSlot')).toBe(true);

    // 2. Cross-platform L2 parity: real Android UIAutomator XML + iOS WDA JSON feeding evaluateTokensV2
    const andXml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,1920]">
    <node class="android.widget.Button" resource-id="com.demo.app:id/btn_primary" text="Save" clickable="true" font-size="15" bounds="[60,200][360,308]" />
  </node>
</hierarchy>`;
    const andParsed = parseAndroidUiAutomatorXml(andXml, { density: 3, screenWidthPx: 1080, screenHeightPx: 1920 });
    const andRes = evaluateTokensV2({
      spec: {
        version: 2,
        designTokens: [{ id: 'and-tokens', platform: 'android', scope: '*', unit: 'dp', tolerance: 0.5, values: { controlHeight: [48] } }],
        conventions: {
          drawerActions: { id: 'and-drawer', slot: 'footer-end', primarySide: 'end' },
          modalActions: { id: 'and-modal', slot: 'footer-end', primarySide: 'end' },
          formLabels: { id: 'and-form', layout: 'vertical-top', colon: 'forbidden' },
        },
      },
      platform: 'android',
      unit: 'dp',
      viewportWidth: andParsed.viewport.width,
      viewportHeight: andParsed.viewport.height,
      viewKey: 'and:main',
      scopeId: 'doc:0',
      samples: [{ metric: 'controlHeight', value: andParsed.atoms[0].rect.height, atomId: andParsed.atoms[0].id }],
      actionBars: [
        { containerKind: 'drawer', containerId: 'd1', direction: 'ltr', physicalSlot: 'footer-left', primaryPhysicalSide: 'left', atomIds: [andParsed.atoms[0].id] },
        { containerKind: 'modal', containerId: 'm1', direction: 'ltr', physicalSlot: 'footer-left', primaryPhysicalSide: 'left', atomIds: [andParsed.atoms[0].id] },
      ],
      formLabels: [{ containerId: 'f1', layout: 'horizontal-start', colonRatio: 1, pairCount: 2, atomIds: [andParsed.atoms[0].id] }],
    });
    expect(andRes.violations.map((v) => v.ruleId)).toEqual(
      expect.arrayContaining(['and-tokens', 'and-drawer', 'and-modal', 'and-form']),
    );

    const iosParsed = parseIosAccessibilityTree({
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          name: 'ios_save',
          label: 'Save',
          visible: true,
          enabled: true,
          frame: { x: 20, y: 120, width: 120, height: 36 },
        },
      ],
    });
    const iosRes = evaluateTokensV2({
      spec: {
        version: 2,
        designTokens: [{ id: 'ios-tokens', platform: 'ios', scope: '*', unit: 'pt', tolerance: 0.5, values: { controlHeight: [44] } }],
        conventions: {
          drawerActions: { id: 'ios-drawer', slot: 'footer-end', primarySide: 'end' },
          modalActions: { id: 'ios-modal', slot: 'footer-end', primarySide: 'end' },
          formLabels: { id: 'ios-form', layout: 'horizontal-start', colon: 'forbidden' },
        },
      },
      platform: 'ios',
      unit: 'pt',
      viewportWidth: iosParsed.viewport.width,
      viewportHeight: iosParsed.viewport.height,
      viewKey: 'ios:main',
      scopeId: 'doc:0',
      samples: [{ metric: 'controlHeight', value: iosParsed.atoms[0].rect.height, atomId: iosParsed.atoms[0].id }],
      actionBars: [
        { containerKind: 'drawer', containerId: 'id1', direction: 'ltr', physicalSlot: 'footer-left', primaryPhysicalSide: 'left', atomIds: [iosParsed.atoms[0].id] },
        { containerKind: 'modal', containerId: 'im1', direction: 'ltr', physicalSlot: 'footer-left', primaryPhysicalSide: 'left', atomIds: [iosParsed.atoms[0].id] },
      ],
      formLabels: [{ containerId: 'if1', layout: 'vertical-top', colonRatio: 1, pairCount: 2, atomIds: [iosParsed.atoms[0].id] }],
    });
    expect(iosRes.violations.map((v) => v.ruleId)).toEqual(
      expect.arrayContaining(['ios-tokens', 'ios-drawer', 'ios-modal', 'ios-form']),
    );
  });

  it('fires macOS L3 craft advisories (type-scale-sprawl, workspace-heading-body-scale-imbalance, vertical-rhythm-gap-outlier, dark-icon-glare-patch) with L0 isolation', async () => {
    const w = 640;
    const h = 460;
    const s = 2;
    const DARK_BG: RgbaColor = [18, 20, 24, 1];
    // Left sidebar icon with glaring white square sticker vs transparent SF Symbol icon (thin strokes on dark bg)
    const darkPng = renderSynthScene({
      width: w * s,
      height: h * s,
      background: DARK_BG,
      ssaaFactor: 1,
      boxes: [
        { id: 'sticker', x: 24 * s, y: 60 * s, width: 32 * s, height: 32 * s, radii: 4 * s, fill: [252, 252, 254, 1] },
      ],
      glyphs: [
        { id: 'sf-sym', template: 'play-icon', x: 28 * s, y: 120 * s, width: 12 * s, height: 12 * s, color: [200, 210, 224, 1] },
      ],
    }).png;

    const sizes = [11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 56];
    const textNodes: MacNodeInput[] = sizes.map((sz, i) => ({
      id: `txt-${i}`,
      role: i === sizes.length - 1 ? 'AXH1' : 'AXStaticText',
      roleCategory: i === sizes.length - 1 ? 'heading' : 'text',
      title: i === sizes.length - 1 ? 'Workspace Main Title' : `Setting description line number ${i} with full details`,
      rect: { x: 220, y: 20 + i * 32, w: 340, h: Math.max(20, Math.round(sz * 1.2)) },
      typography: {
        fontSize: sz,
        fontWeight: i === sizes.length - 1 ? 700 : 400,
        lineHeight: Math.round(sz * 1.4),
        lineCount: i === sizes.length - 1 ? 1 : 2,
      },
    }));

    // 5 isomorphic buttons in a vertical stack with gaps: 8, 8, 36 (outlier!), 8
    const stackYs = [60, 96, 132, 196, 232];
    const stackNodes: MacNodeInput[] = stackYs.map((y, idx) => ({
      id: `stack-btn-${idx}`,
      role: 'AXButton',
      roleCategory: 'button',
      title: `Item ${idx}`,
      rect: { x: 80, y, w: 110, h: 28 },
    }));

    const snap = parseMac(
      {
        width: w,
        height: h,
        scaleFactor: 2,
        screenshotStatus: 'captured',
        children: [
          {
            id: 'white-sticker-icon',
            role: 'AXButton',
            roleCategory: 'button',
            title: null,
            label: null,
            rect: { x: 24, y: 60, w: 32, h: 32 },
          },
          {
            id: 'sf-symbol-icon',
            role: 'AXButton',
            roleCategory: 'button',
            title: null,
            label: null,
            rect: { x: 24, y: 116, w: 32, h: 32 },
          },
          {
            id: 'rhythm-stack',
            role: 'AXGroup',
            roleCategory: 'container',
            rect: { x: 76, y: 56, w: 120, h: 220 },
            children: stackNodes,
          },
          ...textNodes,
        ],
      },
      darkPng,
    );

    const base = await analyzeCaptureSnapshot(snap, { checkPillOptical: true });
    const withCraft = await analyzeCaptureSnapshot(snap, {
      checkPillOptical: true,
      analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
    });

    expectTierIsolation(base.analysis, withCraft.analysis, { requirePopulatedChannels: ['advisories'] });
    const craftItems = (withCraft.analysis.advisories?.items ?? []).filter(
      (i): i is Extract<typeof i, { id: string }> => 'id' in i,
    );
    const craftIds = craftItems.map((i) => i.id);
    expect(craftIds).toContain('type-scale-sprawl');
    expect(craftIds).toContain('workspace-heading-body-scale-imbalance');
    expect(craftIds).toContain('vertical-rhythm-gap-outlier');
    expect(craftIds).toContain('dark-icon-glare-patch');
    // Verify transparent SF Symbol icon did NOT trigger dark-icon-glare-patch
    const glareItem = craftItems.find((i) => i.id === 'dark-icon-glare-patch');
    expect(glareItem?.atomIds).toEqual(['macos-white-sticker-icon']);

    // Workspace craft advisories + multi-window AXSheet cross-view-action-bar-inconsistency on macOS
    const wsAdv = analyzeAdvisories({
      mode: 'craft',
      surface: 'app-workspace',
      platform: 'macos',
      viewportWidth: 1440,
      workspace: {
        truncated: false,
        nodesVisited: 24,
        hasDockedPrimarySidebar: true,
        measuredTableRowCount: 0,
        formControlRatio: 0.25,
        heroEvidenceScore: 0,
        totalInteractiveCount: 12,
        actionBars: [],
        formLabelGroups: [],
        peerFilterGroups: [
          {
            containerId: 'mac-toolbar-filters',
            unlabeledCount: 4,
            bareLabelCount: 1,
            bareLabelAtomIds: ['macos-filter-lbl-1'],
            atomIds: ['macos-filter-1', 'macos-filter-2', 'macos-filter-3', 'macos-filter-4'],
          },
        ],
        kpiGrids: [
          {
            containerId: 'mac-kpi-grid',
            columns: 4,
            totalItems: 5,
            lastRowItems: 1,
            uniformWidth: true,
            isStaticGrid: true,
            atomIds: ['macos-kpi-1', 'macos-kpi-2', 'macos-kpi-3', 'macos-kpi-4', 'macos-kpi-5'],
          },
        ],
        desktopPrimaryNavEllipsis: [
          {
            navId: 'mac-primary-nav',
            itemAtomId: 'macos-nav-settings',
            label: 'Workspace Settings',
            viewportWidth: 1440,
            clientWidth: 120,
            scrollWidth: 168,
            rangeOverflowPx: 24,
            isDockedPrimarySidebar: true,
          },
        ],
      },
    });
    const wsIds = (wsAdv?.items ?? []).filter((i): i is Extract<typeof i, { id: string }> => 'id' in i).map((i) => i.id);
    expect(wsIds).toContain('peer-filter-label-inconsistency');
    expect(wsIds).toContain('kpi-orphan-last-row');
    expect(wsIds).toContain('desktop-primary-nav-ellipsis');

    // Multi-window macOS AXSheet consensus: 10 sheets place OK on 'end', 1 outlier places OK on 'start'
    const sheetObservations = Array.from({ length: 11 }, (_, idx) => ({
      observationKind: 'action-bar' as const, viewId: `macos:win-${idx}`,
      pageKey: `macos://dev.uicaliper.app/sheet-${idx}`, surfaceKey: `AXSheet#sheet-${idx}`,
      templateKey: `sheet-tpl-${idx}`, appKey: 'dev.uicaliper.app', platform: 'macos' as const,
      viewportWidth: 1280, direction: 'ltr' as const, archetype: 'modal-confirm' as const,
      logicalSlot: 'footer-end' as const, primaryLogicalSide: idx === 10 ? ('start' as const) : ('end' as const),
      complete: true, atomIds: [`macos-sheet-${idx}-ok`],
    }));
    const consistency = analyzeCrossViewConsistency(sheetObservations);
    expect(consistency.affectsScore).toBe(false);
    expect(consistency.affectsGate).toBe(false);
    expect(consistency.advisories.some((a) => a.id === 'cross-view-action-bar-inconsistency')).toBe(true);
    expect(consistency.advisories[0].outlierValue).toBe('start');
    expect(consistency.advisories[0].consensusValue).toBe('end');
  });
});
