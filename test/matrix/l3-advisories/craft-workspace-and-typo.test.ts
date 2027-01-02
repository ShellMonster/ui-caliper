import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { adaptMacOSCaptureResponse } from '../../../src/adapters/macos/mapper/snapshot.js';
import { evaluateCraftAdvisories } from '../../../src/core/advisories/craft.js';
import { evaluateTypographyCraftAdvisories } from '../../../src/core/advisories/craft-typography.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import type { StandardsWorkspaceFacts } from '../../../src/core/advisories/types.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { TypographySample } from '../../../src/core/types/typography.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import { compileSceneAllPlatforms, type SceneSpec } from '../../kit/scene-dsl/index.js';

function box(left: number, top: number, width: number, height: number): BoxRect {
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

function makeTypoSample(
  id: string,
  role: TypographySample['role'],
  fontSize: number,
  rect: BoxRect,
  overrides: Partial<TypographySample> = {},
): TypographySample {
  return {
    sampleId: id,
    atomId: id,
    source: 'css-computed',
    unit: 'px',
    fontSize,
    rect,
    selector: `#${id}`,
    label: id,
    regionId: 'main',
    role,
    script: 'latin',
    hasDistinctSurface: role === 'button-solid' || role === 'field-value' || role === 'segmented-tab',
    ...overrides,
  };
}

function baseWorkspace(overrides: Partial<StandardsWorkspaceFacts> = {}): StandardsWorkspaceFacts {
  return {
    hasDockedPrimarySidebar: true,
    measuredTableRowCount: 12,
    formControlRatio: 0.4,
    heroEvidenceScore: 0,
    totalInteractiveCount: 24,
    peerFilterGroups: [],
    kpiGrids: [],
    desktopPrimaryNavEllipsis: [],
    actionBars: [],
    formLabelGroups: [],
    truncated: false,
    nodesVisited: 48,
    ...overrides,
  };
}

describe('L3 #087-#089 Workspace Craft — filter labels, 4+1 KPI orphan vs Bento & wide nav ellipsis', () => {
  it('enforces #087 peer-filter-label-inconsistency (3 vs 4 unlabeled, 0 vs 1 bare label)', () => {
    const cleanAllUnlabeled = evaluateCraftAdvisories(
      baseWorkspace({
        peerFilterGroups: [
          { containerId: 'fbar', unlabeledCount: 5, bareLabelCount: 0, atomIds: ['a', 'b', 'c', 'd', 'e'], bareLabelAtomIds: [] },
          { containerId: 'fbar2', unlabeledCount: 3, bareLabelCount: 1, atomIds: ['x', 'y', 'z'], bareLabelAtomIds: ['l1'] },
        ],
      }),
    );
    expect(cleanAllUnlabeled.evaluatedCount).toBe(3);
    expect(cleanAllUnlabeled.items).toEqual([]);

    const hit = evaluateCraftAdvisories(
      baseWorkspace({
        peerFilterGroups: [
          { containerId: 'fbar', unlabeledCount: 4, bareLabelCount: 1, atomIds: ['a', 'b', 'c', 'd'], bareLabelAtomIds: ['bare-lbl'] },
        ],
      }),
    );
    expect(hit.items).toHaveLength(1);
    expect(hit.items[0]).toMatchObject({
      id: 'peer-filter-label-inconsistency',
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
    });
    expect(hit.items[0].atomIds).toContain('bare-lbl');
  });

  it('enforces #088 kpi-orphan-last-row strictly on static uniform 4+1 (rejects Bento, 3+1, 5+1, 4+4+1)', () => {
    const cleanVariants = evaluateCraftAdvisories(
      baseWorkspace({
        kpiGrids: [
          // Bento non-uniform spanning last card
          { containerId: 'bento', isStaticGrid: true, uniformWidth: false, columns: 4, totalItems: 5, lastRowItems: 1, atomIds: ['b1', 'b2', 'b3', 'b4', 'b5'] },
          // Dynamic grid (not static)
          { containerId: 'dyn', isStaticGrid: false, uniformWidth: true, columns: 4, totalItems: 5, lastRowItems: 1, atomIds: ['d1', 'd2', 'd3', 'd4', 'd5'] },
          // 3+1 and 4+4+1
          { containerId: 'g3', isStaticGrid: true, uniformWidth: true, columns: 3, totalItems: 4, lastRowItems: 1, atomIds: ['k1', 'k2', 'k3', 'k4'] },
          { containerId: 'g9', isStaticGrid: true, uniformWidth: true, columns: 4, totalItems: 9, lastRowItems: 1, atomIds: ['n1'] },
        ],
      }),
    );
    expect(cleanVariants.items).toEqual([]);

    const orphan = evaluateCraftAdvisories(
      baseWorkspace({
        kpiGrids: [
          { containerId: 'kpi-4p1', isStaticGrid: true, uniformWidth: true, columns: 4, totalItems: 5, lastRowItems: 1, atomIds: ['k1', 'k2', 'k3', 'k4', 'k5'] },
        ],
      }),
    );
    expect(orphan.items).toHaveLength(1);
    expect(orphan.items[0].id).toBe('kpi-orphan-last-row');
  });

  it('enforces #089 desktop-primary-nav-ellipsis knife-edges (viewport 1023 vs 1024, overflow 0.5 vs 0.6)', () => {
    const belowThreshold = evaluateCraftAdvisories(
      baseWorkspace({
        desktopPrimaryNavEllipsis: [
          { navId: 'nav-1', itemAtomId: 'n1', label: 'Narrow VP', viewportWidth: 1023, clientWidth: 100, scrollWidth: 140, rangeOverflowPx: 20, isDockedPrimarySidebar: false },
          { navId: 'nav-2', itemAtomId: 'n2', label: 'Sub-pixel', viewportWidth: 1280, clientWidth: 100, scrollWidth: 105, rangeOverflowPx: 0.5, isDockedPrimarySidebar: false },
          { navId: 'nav-3', itemAtomId: 'n3', label: 'Exact fit', viewportWidth: 1280, clientWidth: 100, scrollWidth: 101, rangeOverflowPx: 4, isDockedPrimarySidebar: false },
        ],
      }),
    );
    expect(belowThreshold.items).toEqual([]);

    const fire = evaluateCraftAdvisories(
      baseWorkspace({
        desktopPrimaryNavEllipsis: [
          { navId: 'nav-side', itemAtomId: 'n-hit', label: 'Enterprise Governance', viewportWidth: 1024, clientWidth: 100, scrollWidth: 102, rangeOverflowPx: 0.6, isDockedPrimarySidebar: true },
        ],
      }),
    );
    expect(fire.items).toHaveLength(1);
    expect(fire.items[0]).toMatchObject({ id: 'desktop-primary-nav-ellipsis', atomIds: ['n-hit'] });
  });
});

describe('L3 #090 type-scale-sprawl, #091 workspace-heading-body-scale-imbalance & #092 control-font-proportion-imbalance', () => {
  it('enforces #090 type-scale-sprawl thresholds (workspace 7 vs 8, marketing 9 vs 10, extreme 11 vs 12) & L2 fontSize proof', () => {
    const makeSteps = (sizes: readonly number[]): TypographySample[] => {
      const out: TypographySample[] = [];
      let idx = 0;
      for (const s of sizes) {
        out.push(makeTypoSample(`ts-${idx++}`, 'body-prose', s, box(20, idx * 30, 200, 24)));
      }
      while (out.length < 12) {
        out.push(makeTypoSample(`ts-${idx++}`, 'body-prose', sizes[0], box(20, idx * 30, 200, 24)));
      }
      return out;
    };

    // Exact sample count knife-edge: 11 samples -> skipped, 12 samples -> evaluated
    const exactly11 = evaluateTypographyCraftAdvisories({
      samples: [12, 13, 14, 15, 16, 18, 20, 22, 24, 26, 28].map((s, i) => makeTypoSample(`f-${i}`, 'body-prose', s, box(0, i * 20, 100, 20))),
      surface: 'app-workspace',
    });
    expect(exactly11.skips).toContainEqual({ id: 'type-scale-sprawl', reason: 'insufficient-typography-samples' });

    // Workspace: 7 steps with clash pairs -> clean; 8 steps with only 1 clash pair -> clean;
    // pair at 11/12 (cur < 12) does NOT count as clash pair; 12/12.75 (diff 0.75) & 14/15.5 (diff 1.5) DO count!
    const ws7 = evaluateTypographyCraftAdvisories({
      samples: makeSteps([12, 13, 14, 15, 18, 22, 28]),
      surface: 'app-workspace',
    });
    expect(ws7.items.some((i) => i.id === 'type-scale-sprawl')).toBe(false);

    // 8 steps with 1 clash pair (11->12 excluded because cur<12; only 12->13 counts) -> 0 FP
    const ws8OneClash = evaluateTypographyCraftAdvisories({
      samples: makeSteps([11, 12, 13, 16, 20, 24, 28, 34]),
      surface: 'app-workspace',
    });
    expect(ws8OneClash.items.some((i) => i.id === 'type-scale-sprawl')).toBe(false);

    // Exact 8 steps with exact 2 clash pairs (12->13 diff=1.0, 16->17.5 diff=1.5) -> fires (kills MIN_CLASH_PAIRS 2->3 & cur>=12)
    const ws8Samples = makeSteps([12, 13, 16, 17.5, 21, 26, 32, 40]);
    const ws8 = evaluateTypographyCraftAdvisories({ samples: ws8Samples, surface: 'app-workspace' });
    expect(ws8.items.some((i) => i.id === 'type-scale-sprawl')).toBe(true);

    // Non-passed proof must NOT exempt; exact delta=0.50 exempts while 0.55 does not
    const unverifiedProofs = ws8Samples.slice(0, 4).map((s, idx) => ({
      viewKey: 'v', scopeId: 'all', ruleId: `fs-u-${idx}`, atomIds: [s.atomId!],
      state: 'unverified' as unknown as 'passed', fact: 'fontSize' as const, value: s.fontSize,
    }));
    expect(
      evaluateTypographyCraftAdvisories({ samples: ws8Samples, surface: 'app-workspace', passedProofs: unverifiedProofs })
        .items.some((i) => i.id === 'type-scale-sprawl'),
    ).toBe(true);

    // Marketing-landing: 9 steps with 2 clash pairs -> clean; 10 steps -> fires
    expect(
      evaluateTypographyCraftAdvisories({
        samples: makeSteps([12, 13, 14, 15, 18, 22, 26, 30, 36]),
        surface: 'marketing-landing',
      }).items.some((i) => i.id === 'type-scale-sprawl'),
    ).toBe(false);
    expect(
      evaluateTypographyCraftAdvisories({
        samples: makeSteps([12, 13, 14, 15, 18, 22, 26, 30, 36, 44]),
        surface: 'marketing-landing',
      }).items.some((i) => i.id === 'type-scale-sprawl'),
    ).toBe(true);

    // Extreme >= 12 distinct steps even with 0 clash pairs (spaced by 4px) -> fires vs 11 clean
    expect(
      evaluateTypographyCraftAdvisories({
        samples: makeSteps([12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52]),
        surface: 'marketing-landing',
      }).items.some((i) => i.id === 'type-scale-sprawl'),
    ).toBe(false);
    expect(
      evaluateTypographyCraftAdvisories({
        samples: makeSteps([12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56]),
        surface: 'marketing-landing',
      }).items.some((i) => i.id === 'type-scale-sprawl'),
    ).toBe(true);

    // L2 fontSize passedProof tolerance 0.5 knife-edge: exact delta 0.50 exempts, delta 0.55 does NOT exempt
    const nearProofs = ws8Samples.slice(0, 4).map((s, idx) => ({
      viewKey: 'v',
      scopeId: 'all',
      ruleId: `fs-${idx}`,
      atomIds: [s.atomId!],
      state: 'passed' as const,
      fact: 'fontSize' as const,
      value: s.fontSize + 0.5,
    }));
    expect(
      evaluateTypographyCraftAdvisories({ samples: ws8Samples, surface: 'app-workspace', passedProofs: nearProofs })
        .items.some((i) => i.id === 'type-scale-sprawl'),
    ).toBe(false);
    const farProofs = ws8Samples.slice(0, 4).map((s, idx) => ({
      viewKey: 'v',
      scopeId: 'all',
      ruleId: `fs-far-${idx}`,
      atomIds: [s.atomId!],
      state: 'passed' as const,
      fact: 'fontSize' as const,
      value: s.fontSize + 0.55,
    }));
    expect(
      evaluateTypographyCraftAdvisories({ samples: ws8Samples, surface: 'app-workspace', passedProofs: farProofs })
        .items.some((i) => i.id === 'type-scale-sprawl'),
    ).toBe(true);
  });

  it('enforces #091 workspace-heading-body-scale-imbalance double knife-edges (<1.12 and >2.8) & marketing skip', () => {
    const run = (hSize: number, bSize: number, surface: 'app-workspace' | 'marketing-landing' = 'app-workspace') =>
      evaluateTypographyCraftAdvisories({
        samples: [
          makeTypoSample('h1', 'page-title', hSize, box(20, 20, 300, 40)),
          makeTypoSample('b1', 'body-prose', bSize, box(20, 80, 400, 24)),
        ],
        surface,
      });

    // Lower knife-edge: 15.54 / 14 = 1.11 (< 1.12 -> fires), 15.68 / 14 = 1.12 (clean)
    expect(run(15.54, 14).items.some((i) => i.id === 'workspace-heading-body-scale-imbalance')).toBe(true);
    expect(run(15.68, 14).items.some((i) => i.id === 'workspace-heading-body-scale-imbalance')).toBe(false);

    // Upper knife-edge: 39.2 / 14 = 2.80 (clean), 39.34 / 14 = 2.81 (> 2.8 -> fires)
    expect(run(39.2, 14).items.some((i) => i.id === 'workspace-heading-body-scale-imbalance')).toBe(false);
    expect(run(39.34, 14).items.some((i) => i.id === 'workspace-heading-body-scale-imbalance')).toBe(true);

    // Marketing landing skips honestly
    const mkt = run(64, 14, 'marketing-landing');
    expect(mkt.items.some((i) => i.id === 'workspace-heading-body-scale-imbalance')).toBe(false);
    expect(mkt.skips).toContainEqual({
      id: 'workspace-heading-body-scale-imbalance',
      reason: 'surface-not-applicable',
    });
  });

  it('enforces #092 control-font-proportion-imbalance bloat, leading icon [0.65, 2.4], full-width CTA exemption & #094 dedup', () => {
    // Web compact ceiling is 40px: 13px * 3.0 = 39 (<= 40 -> clean), 14px * 3.0 = 42 (> 40 -> bloated!)
    const okBtn = makeTypoSample('btn-ok', 'button-solid', 13, box(20, 40, 120, 39), { leadingIconHeight: 16 });
    const bloatBtn = makeTypoSample('btn-bloat', 'button-solid', 14, box(20, 100, 120, 42));
    // Extreme >= 3.6x even below 44px: 10px font in 36px box (3.6x)
    const extremeBtn = makeTypoSample('btn-ext', 'button-solid', 10, box(20, 160, 120, 36));
    // Full-width primary CTA (width >= 0.8 * 390) exempt
    const fullCta = makeTypoSample('btn-full', 'button-solid', 14, box(16, 220, 358, 52));
    // Leading icon knife-edges: 9.1 / 14 = 0.65 (fires), 9.24 / 14 = 0.66 (clean), 33.46 / 14 = 2.39 (clean), 33.6 / 14 = 2.40 (fires)
    const iconLowFail = makeTypoSample('ic-lo', 'button-solid', 14, box(20, 300, 120, 36), { leadingIconHeight: 9.1 });
    const iconLowOk = makeTypoSample('ic-lo-ok', 'button-solid', 14, box(20, 350, 120, 36), { leadingIconHeight: 9.24 });
    const iconHiOk = makeTypoSample('ic-hi-ok', 'button-solid', 14, box(20, 400, 120, 36), { leadingIconHeight: 33.46 });
    const iconHiFail = makeTypoSample('ic-hi', 'button-solid', 14, box(20, 450, 120, 36), { leadingIconHeight: 33.6 });

    const res = evaluateTypographyCraftAdvisories({
      samples: [okBtn, bloatBtn, extremeBtn, fullCta, iconLowFail, iconLowOk, iconHiOk, iconHiFail],
      platform: 'web',
      viewportWidth: 390,
      excludeControlHeightAtomIds: new Set(['btn-ext']),
    });
    const item = res.items.find((i) => i.id === 'control-font-proportion-imbalance');
    expect(item).toBeDefined();
    expect(item!.atomIds).toEqual(['btn-bloat', 'ic-hi', 'ic-lo']);

    // 4 bloated controls -> bloatDetails summary caps at 3 entries (kills <3 cap mutation)
    const fourBloated = [1, 2, 3, 4].map((n) => makeTypoSample(`b-${n}`, 'button-solid', 14, box(20, n * 60, 120, 44)));
    const capMsg = evaluateTypographyCraftAdvisories({ samples: fourBloated, platform: 'web', viewportWidth: 1280 })
      .items.find((i) => i.id === 'control-font-proportion-imbalance')!.message;
    expect(capMsg.match(/44px \(hit 44px\)/g)?.length).toBe(3);
  });

  it('runs #092 craft telemetry across real Android, iOS, and macOS native parsers', async () => {
    const scene: SceneSpec = {
      id: 'l3-native-craft-typo',
      title: 'L3 Native Craft Typo',
      viewport: { width: 400, height: 700 },
      elements: [
        {
          id: 'btn-bloated-native',
          kind: 'button',
          rect: { x: 24, y: 80, width: 160, height: 56 },
          label: 'Tiny Text Tall Box',
          typography: { fontSize: 12 },
          surface: { backgroundColor: '#2563eb', distinct: true },
        },
      ],
    };
    const bundle = compileSceneAllPlatforms(scene, { androidDensity: 2 });

    const andParsed = parseAndroidUiAutomatorXml(bundle.androidXml, {
      screenWidthPx: 800,
      screenHeightPx: 1400,
      density: 2,
    });
    const andRes = analyzeAtomsAndOptical({
      atoms: andParsed.atoms,
      viewport: andParsed.viewport,
      platform: 'android',
      unit: 'dp',
      typographySamples: andParsed.typographySamples,
      analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
    });
    expect(andRes.advisories?.state).toBe('measured');
    expect(andRes.advisories!.items.some((i) => 'id' in i && i.id === 'control-font-proportion-imbalance')).toBe(true);

    const iosParsed = parseIosAccessibilityTree(bundle.iosTree, { screenWidthPt: 400, screenHeightPt: 700 });
    const iosRes = analyzeAtomsAndOptical({
      atoms: iosParsed.atoms,
      viewport: iosParsed.viewport,
      platform: 'ios',
      unit: 'pt',
      typographySamples: iosParsed.typographySamples,
      analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
    });
    expect(iosRes.advisories?.state).toBe('measured');
    expect(iosRes.advisories!.items.some((i) => 'id' in i && i.id === 'control-font-proportion-imbalance')).toBe(true);

    const macAdapted = adaptMacOSCaptureResponse(bundle.macosCapture);
    expect(macAdapted.ok).toBe(true);
    if (!macAdapted.ok) throw new Error(macAdapted.error.message);
    const macRes = await analyzeCaptureSnapshot(macAdapted.snapshot, {
      analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
      checkPillOptical: false,
    });
    expect(macRes.analysis.advisories?.state).toBe('measured');
    expect(macRes.analysis.advisories!.items.some((i) => 'id' in i && i.id === 'control-font-proportion-imbalance')).toBe(true);
  });
});
