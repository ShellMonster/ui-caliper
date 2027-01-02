import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  analyzeCaptureSnapshot,
  analyzeSpacingAndGeometry,
  resolveHitRect,
  resolveSafeAreaInsets,
  resolveVisualRect,
  type CaptureSnapshot,
} from '../../../src/index.js';
import { makeAtom, makeRect } from './_helpers.js';

describe('capture evidence: bounds separation (layout vs visual vs hit vs visible)', () => {
  it('uses visualRect to prevent false element-crowded on expanded hit-slop and catch tight visual chrome', () => {
    const viewport = { width: 390, height: 844 };

    const spaciousVisualAtoms = [
      makeAtom('a', makeRect(20, 120, 44, 44), {
        visualRect: makeRect(26, 126, 32, 32),
        boundsEvidence: { layout: 'accessibility-tree', visual: 'native-view' },
      }),
      makeAtom('b', makeRect(64, 120, 44, 44), {
        visualRect: makeRect(70, 126, 32, 32),
        boundsEvidence: { layout: 'accessibility-tree', visual: 'native-view' },
      }),
    ];
    const spaciousRes = analyzeSpacingAndGeometry(spaciousVisualAtoms, viewport, {
      platform: 'ios',
      lang: 'en',
    });
    expect(spaciousRes.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);

    const tightVisualAtoms = [
      makeAtom('c', makeRect(20, 120, 60, 44), {
        visualRect: makeRect(18, 120, 64, 44),
        boundsEvidence: { layout: 'dom-layout', visual: 'dom-paint' },
      }),
      makeAtom('d', makeRect(86, 120, 60, 44), {
        visualRect: makeRect(83, 120, 64, 44),
        boundsEvidence: { layout: 'dom-layout', visual: 'dom-paint' },
      }),
    ];
    const tightRes = analyzeSpacingAndGeometry(tightVisualAtoms, viewport, {
      platform: 'web',
      lang: 'en',
    });
    const crowded = tightRes.findings.filter((f) => f.rule === 'element-crowded');
    expect(crowded).toHaveLength(1);
    expect(crowded[0].deltaPx).toBe(1);
    expect(crowded[0].spacingMetrics).toBeDefined();
    expect(crowded[0].spacingMetrics!.evidenceSource).toBe('dom-paint');
  });

  it('uses hitRect for mobile touch-target-too-small while preserving layout rect fallback', () => {
    const viewport = { width: 390, height: 844 };

    const expandedHitAtom = makeAtom('ios-icon', makeRect(40, 160, 28, 28), {
      visualRect: makeRect(42, 162, 24, 24),
      hitRect: makeRect(32, 152, 44, 44),
      boundsEvidence: {
        layout: 'native-view',
        visual: 'pixel-refined',
        hit: 'native-view',
      },
    });
    const iosPass = analyzeSpacingAndGeometry([expandedHitAtom], viewport, {
      platform: 'ios',
      lang: 'en',
    });
    expect(iosPass.findings.filter((f) => f.rule === 'touch-target-too-small')).toHaveLength(0);

    const restrictedHitAtom = makeAtom('and-chip', makeRect(40, 160, 48, 48), {
      hitRect: makeRect(46, 166, 36, 36),
      boundsEvidence: { layout: 'native-view', hit: 'accessibility-tree' },
    });
    const androidFail = analyzeSpacingAndGeometry([restrictedHitAtom], viewport, {
      platform: 'android',
      lang: 'en',
    });
    const touchFindings = androidFail.findings.filter((f) => f.rule === 'touch-target-too-small');
    expect(touchFindings).toHaveLength(1);
    expect(touchFindings[0].spacingMetrics).toBeDefined();
    expect(touchFindings[0].spacingMetrics!.measuredPx).toBe(36);
    expect(touchFindings[0].spacingMetrics!.expectedPx).toBe(48);
    expect(touchFindings[0].spacingMetrics!.evidenceSource).toBe('accessibility-tree');

    expect(resolveHitRect(expandedHitAtom).rect.width).toBe(44);
    expect(resolveVisualRect(expandedHitAtom).rect.width).toBe(24);
  });

  it('clips visualRect by visibleRect when both are present and preserves OBB/layout overlap path', () => {
    const clippedAtom = makeAtom('clipped', makeRect(20, 120, 80, 40), {
      visualRect: makeRect(20, 120, 80, 40),
      visibleRect: makeRect(20, 120, 50, 40),
      boundsEvidence: { visual: 'dom-paint', visible: 'dom-layout' },
    });
    expect(resolveVisualRect(clippedAtom).rect).toEqual(makeRect(20, 120, 50, 40));

    const overlapRes = analyzeSpacingAndGeometry(
      [
        makeAtom('o1', makeRect(40, 120, 80, 36)),
        makeAtom('o2', makeRect(90, 120, 80, 36)),
      ],
      { width: 600, height: 400 },
      { platform: 'web', lang: 'en' },
    );
    expect(overlapRes.findings.some((f) => f.rule === 'element-overlap')).toBe(true);
  });
});

describe('capture evidence: macos platform contract', () => {
  it('defaults to pt unit and never inherits mobile safe-area or touch-target rules', async () => {
    const snapshot: CaptureSnapshot = {
      platform: 'macos',
      unit: 'pt',
      scaleFactor: 2,
      target: 'macos://Finder/MainWindow',
      title: 'Finder',
      viewport: { id: 'macos-window', label: '1280x800', width: 1280, height: 800 },
      atoms: [
        makeAtom('mac-top-btn', makeRect(24, 8, 22, 22), { subKind: 'button' }),
        makeAtom('mac-bottom-btn', makeRect(24, 770, 24, 22), { subKind: 'button' }),
      ],
    };

    const result = await analyzeCaptureSnapshot(snapshot, { lang: 'en' });
    expect(result.platform).toBe('macos');
    expect(result.unit).toBe('pt');
    expect(result.analysis.findings.some((f) => f.rule === 'safe-area-violation')).toBe(false);
    expect(result.analysis.findings.some((f) => f.rule === 'touch-target-too-small')).toBe(false);
    expect(result.analysis.coverage).toBeDefined();
    expect(result.analysis.coverage!.geometry.mobileRulesApplicable).toBe(false);
    expect(result.analysis.coverage!.safeArea).toEqual({
      applicable: false,
      status: 'not-applicable',
    });

    const direct = analyzeAtomsAndOptical({
      atoms: snapshot.atoms,
      viewport: { width: 1280, height: 800 },
      platform: 'macos',
      lang: 'en',
    });
    expect(direct.coverage).toBeDefined();
    expect(direct.coverage!.geometry.mobileRulesApplicable).toBe(false);
    expect(direct.coverage!.safeArea.status).toBe('not-applicable');
  });
});

describe('capture evidence: safe-area priority and inferred vs measured distinction', () => {
  const viewport = { width: 390, height: 844 };
  const topIntruder = makeAtom('top-btn', makeRect(20, 30, 80, 44));
  const bottomIntruder = makeAtom('bot-btn', makeRect(20, 780, 80, 44));

  it('marks heuristic defaults as unconfirmed/inferred when neither config nor snapshot provides safe area', () => {
    const res = analyzeAtomsAndOptical({
      atoms: [topIntruder, bottomIntruder],
      viewport,
      platform: 'ios',
      lang: 'en',
    });
    const safeFindings = res.findings.filter((f) => f.rule === 'safe-area-violation');
    expect(safeFindings).toHaveLength(2);
    for (const f of safeFindings) {
      expect(f.spacingMetrics).toBeDefined();
      expect(f.spacingMetrics!.evidenceSource).toBe('heuristic-default');
      expect(f.spacingMetrics!.isInferred).toBe(true);
      expect(f.message).toContain('unmeasured fallback');
    }
    expect(res.coverage).toBeDefined();
    expect(res.coverage!.safeArea).toEqual({
      applicable: true,
      status: 'inferred-default',
      top: { inset: 47, source: 'heuristic-default', confirmed: false },
      bottom: { inset: 34, source: 'heuristic-default', confirmed: false },
    });
  });

  it('uses snapshot safeArea as measured truth when provided and lets explicit config override per edge', async () => {
    const snapshot: CaptureSnapshot = {
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 3,
      target: 'ios://app/home',
      title: 'Home',
      viewport: { id: 'iphone', label: 'iPhone', width: 390, height: 844 },
      atoms: [topIntruder, bottomIntruder],
      safeArea: {
        source: 'window-insets',
        insets: { top: 59, bottom: 34 },
      },
    };

    const fromSnapshot = await analyzeCaptureSnapshot(snapshot, { lang: 'en' });
    const topFromSnap = fromSnapshot.analysis.findings.find(
      (f) => f.rule === 'safe-area-violation' && f.spacingMetrics?.direction === 'top',
    );
    expect(topFromSnap).toBeDefined();
    expect(topFromSnap!.spacingMetrics).toBeDefined();
    expect(topFromSnap!.spacingMetrics!.expectedPx).toBe(59);
    expect(topFromSnap!.spacingMetrics!.evidenceSource).toBe('window-insets');
    expect(topFromSnap!.spacingMetrics!.isInferred).toBe(false);
    expect(fromSnapshot.analysis.coverage).toBeDefined();
    expect(fromSnapshot.analysis.coverage!.safeArea.status).toBe('measured');
    expect(fromSnapshot.analysis.coverage!.safeArea.top).toBeDefined();
    expect(fromSnapshot.analysis.coverage!.safeArea.top!.confirmed).toBe(true);

    const mixedOverride = await analyzeCaptureSnapshot(snapshot, {
      lang: 'en',
      analyzerOptions: { safeAreaInsets: { top: 20 } },
    });
    expect(
      mixedOverride.analysis.findings.filter(
        (f) => f.rule === 'safe-area-violation' && f.spacingMetrics?.direction === 'top',
      ),
    ).toHaveLength(0);
    expect(mixedOverride.analysis.coverage).toBeDefined();
    expect(mixedOverride.analysis.coverage!.safeArea.status).toBe('mixed');
    expect(mixedOverride.analysis.coverage!.safeArea.top).toEqual({
      inset: 20,
      source: 'explicit-config',
      confirmed: true,
    });
    expect(mixedOverride.analysis.coverage!.safeArea.bottom).toEqual({
      inset: 34,
      source: 'window-insets',
      confirmed: true,
    });

    const spacingOverride = await analyzeCaptureSnapshot(snapshot, {
      lang: 'en',
      analyzerOptions: { safeAreaInsets: { top: 20, bottom: 0 } },
      spacingOptions: { safeAreaInsets: { top: 64 } },
    });
    const topFromSpacing = spacingOverride.analysis.findings.find(
      (f) => f.rule === 'safe-area-violation' && f.spacingMetrics?.direction === 'top',
    );
    expect(topFromSpacing).toBeDefined();
    expect(topFromSpacing!.spacingMetrics).toBeDefined();
    expect(topFromSpacing!.spacingMetrics!.expectedPx).toBe(64);
    expect(topFromSpacing!.spacingMetrics!.evidenceSource).toBe('explicit-config');
    expect(spacingOverride.analysis.coverage).toBeDefined();
    expect(spacingOverride.analysis.coverage!.safeArea.status).toBe('configured');

    const resolved = resolveSafeAreaInsets('android', { width: 412, height: 915 }, undefined, {
      source: 'heuristic-default',
      insets: { top: 28 },
    });
    expect(resolved.top).toEqual({ inset: 28, source: 'heuristic-default', confirmed: false });
    expect(resolved.bottom).toEqual({ inset: 16, source: 'heuristic-default', confirmed: false });
  });
});
