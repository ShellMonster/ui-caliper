import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { adaptMacOSCaptureResponse } from '../../../src/adapters/macos/mapper/snapshot.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { ProbeVerdict } from '../../../src/core/types/l0/extensions.js';
import type { TypographySemanticRole } from '../../../src/core/types/typography.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import {
  box,
  expectTypographyMeasured,
  makeAtomFromSample,
  makeMacTypoNode,
  makeTypographySample,
  unwrapMacTypoSnapshot,
  wrapMacTypoCapture,
} from './_helpers.js';

describe('L0 Typography Matrix — peer-font-size-drift & heading-size-inversion', () => {
  it('covers all 7 structured peer roles, θ ± ε knife-edge, and unstructured-role exclusions on Web', () => {
    const structuredRoles: readonly TypographySemanticRole[] = [
      'button-solid',
      'button-ghost',
      'segmented-tab',
      'form-label',
      'nav-item',
      'field-value',
      'list-primary',
    ];

    for (const role of structuredRoles) {
      const s1 = makeTypographySample(`${role}-1`, role, 14, box(20, 20, 120, 32), { groupContainerId: `grp-${role}` });
      const s2 = makeTypographySample(`${role}-2`, role, 14, box(20, 60, 120, 32), { groupContainerId: `grp-${role}` });
      const s3 = makeTypographySample(`${role}-3`, role, 14, box(20, 100, 120, 32), { groupContainerId: `grp-${role}` });
      const sOutlier = makeTypographySample(`${role}-4`, role, 12, box(20, 140, 120, 32), { groupContainerId: `grp-${role}` });
      const samples = [s1, s2, s3, sOutlier];
      const verdicts: ProbeVerdict[] = [];
      const res = analyzeAtomsAndOptical({
        atoms: samples.map((s) => makeAtomFromSample(s)),
        typographySamples: samples,
        viewport: { width: 640, height: 320 },
        platform: 'web',
        unit: 'px',
        probeVerdictsOut: verdicts,
        lang: 'en',
      });
      expectTypographyMeasured(res, 4);
      expect(res.coverage?.typography?.rolesCovered).toContain(role);
      const drift = res.findings.filter((f) => f.rule === 'peer-font-size-drift');
      expect(drift).toHaveLength(1);
      expect(drift[0].subject.id).toBe(`${role}-4`);
      expect(drift[0].deltaPx).toBe(-2);
      expect(drift[0].severity).toBe('error');
      expect(drift[0].typographyMetrics?.unit).toBe('px');
      expect(verdicts.some((v) => v.rule === 'peer-font-size-drift' && v.state === 'failed' && v.subject.id === `${role}-4`)).toBe(true);
    }

    // Knife-edge θ ± ε: 0.5px (< 0.75) passes; 1.0px (>= 0.75, >= 1.05x) warns; unstructured body-prose & caption-meta excluded
    const edgeSamples = [
      makeTypographySample('k-ok-1', 'nav-item', 14, box(20, 20, 80, 28), { groupContainerId: 'k-pass' }),
      makeTypographySample('k-ok-2', 'nav-item', 14, box(110, 20, 80, 28), { groupContainerId: 'k-pass' }),
      makeTypographySample('k-ok-3', 'nav-item', 14, box(200, 20, 80, 28), { groupContainerId: 'k-pass' }),
      makeTypographySample('k-ok-4', 'nav-item', 14.5, box(290, 20, 80, 28), { groupContainerId: 'k-pass' }),
      makeTypographySample('k-warn-1', 'nav-item', 14, box(20, 60, 80, 28), { groupContainerId: 'k-warn' }),
      makeTypographySample('k-warn-2', 'nav-item', 14, box(110, 60, 80, 28), { groupContainerId: 'k-warn' }),
      makeTypographySample('k-warn-3', 'nav-item', 14, box(200, 60, 80, 28), { groupContainerId: 'k-warn' }),
      makeTypographySample('k-warn-4', 'nav-item', 15, box(290, 60, 80, 28), { groupContainerId: 'k-warn' }),
      // Unstructured roles in same container -> Hard-Negative 0 FP
      makeTypographySample('prose-1', 'body-prose', 16, box(20, 120, 260, 40), { groupContainerId: 'unstructured' }),
      makeTypographySample('prose-2', 'body-prose', 16, box(20, 170, 260, 40), { groupContainerId: 'unstructured' }),
      makeTypographySample('prose-3', 'body-prose', 14, box(20, 220, 260, 40), { groupContainerId: 'unstructured' }),
      makeTypographySample('meta-1', 'caption-meta', 12, box(300, 120, 120, 20), { groupContainerId: 'unstructured' }),
      makeTypographySample('meta-2', 'caption-meta', 12, box(300, 150, 120, 20), { groupContainerId: 'unstructured' }),
      makeTypographySample('meta-3', 'caption-meta', 11, box(300, 180, 120, 20), { groupContainerId: 'unstructured' }),
    ];
    const edgeRes = analyzeAtomsAndOptical({
      atoms: edgeSamples.map((s) => makeAtomFromSample(s)),
      typographySamples: edgeSamples,
      viewport: { width: 640, height: 320 },
      platform: 'web',
      unit: 'px',
      lang: 'en',
    });
    expectTypographyMeasured(edgeRes, edgeSamples.length);
    const edgeDrift = edgeRes.findings.filter((f) => f.rule === 'peer-font-size-drift');
    expect(edgeDrift).toHaveLength(1);
    expect(edgeDrift[0].subject.id).toBe('k-warn-4');
    expect(edgeDrift[0].severity).toBe('warn');
    expect(edgeDrift[0].deltaPx).toBe(1);
  });

  it('enforces selected-state enlargement exemption (never smaller) and same-slot list-primary isolation', () => {
    const samples = [
      // Tab group A: unique selected enlarged (16 vs 14, ratio 1.143 >= 1.12) -> Hard-Negative PASS
      makeTypographySample('tab-a1', 'segmented-tab', 14, box(20, 20, 90, 32), { groupContainerId: 'tabs-ok' }),
      makeTypographySample('tab-a2', 'segmented-tab', 14, box(120, 20, 90, 32), { groupContainerId: 'tabs-ok' }),
      makeTypographySample('tab-a3', 'segmented-tab', 14, box(220, 20, 90, 32), { groupContainerId: 'tabs-ok' }),
      makeTypographySample('tab-a4', 'segmented-tab', 16, box(320, 20, 90, 32), { groupContainerId: 'tabs-ok', isSelected: true }),
      // Tab group B: unique selected SMALLER (11.5 vs 13.5) -> NEVER exempt -> MUST FAIL!
      makeTypographySample('tab-b1', 'segmented-tab', 13.5, box(20, 72, 90, 32), { groupContainerId: 'tabs-shrink' }),
      makeTypographySample('tab-b2', 'segmented-tab', 13.5, box(120, 72, 90, 32), { groupContainerId: 'tabs-shrink' }),
      makeTypographySample('tab-b3', 'segmented-tab', 13.5, box(220, 72, 90, 32), { groupContainerId: 'tabs-shrink' }),
      makeTypographySample('tab-b4', 'segmented-tab', 11.5, box(320, 72, 90, 32), { groupContainerId: 'tabs-shrink', isSelected: true }),
      // List rows: slot 0 is 15px (with one 13px outlier -> MUST FAIL), slot 1 is uniform 12px (MUST NOT mix with slot 0!)
      makeTypographySample('row-0-s0', 'list-primary', 15, box(20, 130, 160, 24), { groupContainerId: 'list-1', slotIndex: 0 }),
      makeTypographySample('row-1-s0', 'list-primary', 15, box(20, 164, 160, 24), { groupContainerId: 'list-1', slotIndex: 0 }),
      makeTypographySample('row-2-s0', 'list-primary', 15, box(20, 198, 160, 24), { groupContainerId: 'list-1', slotIndex: 0 }),
      makeTypographySample('row-3-s0', 'list-primary', 13, box(20, 232, 160, 24), { groupContainerId: 'list-1', slotIndex: 0 }),
      makeTypographySample('row-0-s1', 'list-primary', 12, box(200, 130, 120, 20), { groupContainerId: 'list-1', slotIndex: 1 }),
      makeTypographySample('row-1-s1', 'list-primary', 12, box(200, 164, 120, 20), { groupContainerId: 'list-1', slotIndex: 1 }),
      makeTypographySample('row-2-s1', 'list-primary', 12, box(200, 198, 120, 20), { groupContainerId: 'list-1', slotIndex: 1 }),
      makeTypographySample('row-3-s1', 'list-primary', 12, box(200, 232, 120, 20), { groupContainerId: 'list-1', slotIndex: 1 }),
    ];

    const res = analyzeAtomsAndOptical({
      atoms: samples.map((s) => makeAtomFromSample(s)),
      typographySamples: samples,
      viewport: { width: 640, height: 320 },
      platform: 'web',
      unit: 'px',
      lang: 'en',
    });
    expectTypographyMeasured(res, samples.length);
    const drift = res.findings.filter((f) => f.rule === 'peer-font-size-drift');
    expect(drift.map((f) => [f.subject.id, f.deltaPx]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([
      ['row-3-s0', -2],
      ['tab-b4', -2],
    ]);
  });

  it('verifies peer-font-size-drift across Android (dp/text-size-px), iOS (pt), and macOS (pt) without unit mixing', async () => {
    // 1. Android: density=3 -> text-size-px="42" converts to 14dp cleanly; outlier text-size-px="36" -> 12dp (-2dp)
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.LinearLayout" package="com.matrix.typo" bounds="[0,0][1170,2532]">
    <node index="0" class="android.widget.Button" resource-id="com.matrix.typo:id/b1" text="Alpha" clickable="true" enabled="true" opaque="true" font-size="14" bounds="[60,120][360,240]"/>
    <node index="1" class="android.widget.Button" resource-id="com.matrix.typo:id/b2" text="Beta" clickable="true" enabled="true" opaque="true" text-size-px="42" bounds="[60,270][360,390]"/>
    <node index="2" class="android.widget.Button" resource-id="com.matrix.typo:id/b3" text="Gamma" clickable="true" enabled="true" opaque="true" font-size="14" bounds="[60,420][360,540]"/>
    <node index="3" class="android.widget.Button" resource-id="com.matrix.typo:id/b4" text="Delta" clickable="true" enabled="true" opaque="true" text-size-px="36" bounds="[60,570][360,690]"/>
  </node>
</hierarchy>`;
    const andParsed = parseAndroidUiAutomatorXml(xml, { density: 3, screenWidthPx: 1170, screenHeightPx: 2532 });
    const andRes = await analyzeCaptureSnapshot({
      platform: 'android',
      unit: 'dp',
      scaleFactor: 3,
      target: 'android://matrix/peer-drift',
      title: 'Android Peer Drift',
      viewport: { id: 'and', label: 'Android', width: 390, height: 844 },
      atoms: andParsed.atoms,
      typographySamples: andParsed.typographySamples,
    });
    expectTypographyMeasured(andRes.analysis, 4);
    const andDrift = andRes.analysis.findings.filter((f) => f.rule === 'peer-font-size-drift');
    expect(andDrift).toHaveLength(1);
    expect(andDrift[0].subject.selector).toContain('b4');
    expect(andDrift[0].deltaPx).toBe(-2);
    expect(andDrift[0].typographyMetrics?.unit).toBe('dp');

    // 2. iOS (pt)
    const iosParsed = parseIosAccessibilityTree(
      {
        type: 'XCUIElementTypeApplication',
        name: 'TypoApp',
        visible: true,
        enabled: true,
        frame: { x: 0, y: 0, width: 390, height: 844 },
        children: [
          { type: 'XCUIElementTypeButton', name: 'ios_b1', label: 'Save', visible: true, enabled: true, isOpaque: true, frame: { x: 20, y: 60, width: 120, height: 40 }, typography: { fontSize: 15 } },
          { type: 'XCUIElementTypeButton', name: 'ios_b2', label: 'Edit', visible: true, enabled: true, isOpaque: true, frame: { x: 20, y: 112, width: 120, height: 40 }, typography: { fontSize: 15 } },
          { type: 'XCUIElementTypeButton', name: 'ios_b3', label: 'Copy', visible: true, enabled: true, isOpaque: true, frame: { x: 20, y: 164, width: 120, height: 40 }, typography: { fontSize: 15 } },
          { type: 'XCUIElementTypeButton', name: 'ios_b4', label: 'Send', visible: true, enabled: true, isOpaque: true, frame: { x: 20, y: 216, width: 120, height: 40 }, typography: { fontSize: 13 } },
        ],
      },
      { screenWidthPt: 390, screenHeightPt: 844, scaleFactor: 3 },
    );
    const iosRes = await analyzeCaptureSnapshot({
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 3,
      target: 'ios://matrix/peer-drift',
      title: 'iOS Peer Drift',
      viewport: { id: 'ios', label: 'iOS', width: 390, height: 844 },
      atoms: iosParsed.atoms,
      typographySamples: iosParsed.typographySamples,
    });
    expectTypographyMeasured(iosRes.analysis, 4);
    const iosDrift = iosRes.analysis.findings.filter((f) => f.rule === 'peer-font-size-drift');
    expect(iosDrift).toHaveLength(1);
    expect(iosDrift[0].subject.selector).toContain('ios_b4');
    expect(iosDrift[0].deltaPx).toBe(-2);
    expect(iosDrift[0].typographyMetrics?.unit).toBe('pt');

    // 3. macOS (pt)
    const macAdapted = adaptMacOSCaptureResponse(
      wrapMacTypoCapture(800, 600, [
        makeMacTypoNode('m-b1', 'AXButton', 'button', box(24, 40, 110, 30), { title: 'Open', typography: { fontSize: 13 } }),
        makeMacTypoNode('m-b2', 'AXButton', 'button', box(24, 80, 110, 30), { title: 'Save', typography: { fontSize: 13 } }),
        makeMacTypoNode('m-b3', 'AXButton', 'button', box(24, 120, 110, 30), { title: 'Close', typography: { fontSize: 13 } }),
        makeMacTypoNode('m-b4', 'AXButton', 'button', box(24, 160, 110, 30), { title: 'Print', typography: { fontSize: 11 } }),
      ]),
    );
    const macRes = await analyzeCaptureSnapshot(unwrapMacTypoSnapshot(macAdapted));
    expectTypographyMeasured(macRes.analysis, 4);
    const macDrift = macRes.analysis.findings.filter((f) => f.rule === 'peer-font-size-drift');
    expect(macDrift).toHaveLength(1);
    expect(macDrift[0].subject.id).toBe('macos-m-b4');
    expect(macDrift[0].deltaPx).toBe(-2);
    expect(macDrift[0].typographyMetrics?.unit).toBe('pt');
  });

  it('checks heading-size-inversion: eyebrow lineCount===1 exemption vs missing lineCount TP, cross-card isolation, and normal hierarchy', () => {
    const samples = [
      // 1. TP-Canonical: h2 (14px) above h3 (20px) in card-bad -> delta -6 (error)
      makeTypographySample('bad-h2', 'section-heading', 14, box(24, 24, 220, 22), {
        groupContainerId: 'card-bad',
        headingLevel: 2,
        label: 'Summary Section',
        lineCount: 1,
      }),
      makeTypographySample('bad-h3', 'card-title', 20, box(24, 54, 220, 28), {
        groupContainerId: 'card-bad',
        headingLevel: 3,
        label: 'Detail Breakdown',
        lineCount: 1,
      }),

      // 2. Hard-Negative Eyebrow: uppercase short kicker WITH measured lineCount===1 above 28px h2 (gap 8px <= 16px) -> PASS
      makeTypographySample('kicker-ok-h1', 'page-title', 12, box(300, 24, 120, 16), {
        groupContainerId: 'card-eyebrow-ok',
        headingLevel: 1,
        label: 'OVERVIEW',
        lineCount: 1,
      }),
      makeTypographySample('kicker-ok-h2', 'section-heading', 28, box(300, 48, 240, 34), {
        groupContainerId: 'card-eyebrow-ok',
        headingLevel: 2,
        label: 'Quarterly Report',
        lineCount: 1,
      }),

      // 3. Anti-regression: SAME uppercase kicker WITHOUT measured lineCount (lineCount: undefined) -> MUST FAIL!
      makeTypographySample('kicker-unmeasured-h1', 'page-title', 12, box(300, 120, 120, 16), {
        groupContainerId: 'card-eyebrow-no-lc',
        headingLevel: 1,
        label: 'OVERVIEW',
      }),
      makeTypographySample('kicker-unmeasured-h2', 'section-heading', 28, box(300, 144, 240, 34), {
        groupContainerId: 'card-eyebrow-no-lc',
        headingLevel: 2,
        label: 'Quarterly Report',
      }),

      // 4. Cross-card isolation: smaller h2 in card-x, larger h3 in card-y -> 0 FP
      makeTypographySample('iso-h2', 'section-heading', 14, box(24, 140, 200, 20), {
        groupContainerId: 'card-x',
        headingLevel: 2,
        label: 'Card X Title',
        lineCount: 1,
      }),
      makeTypographySample('iso-h3', 'card-title', 22, box(24, 170, 200, 28), {
        groupContainerId: 'card-y',
        headingLevel: 3,
        label: 'Card Y Title',
        lineCount: 1,
      }),

      // 5. Normal descending hierarchy + θ - ε / θ + ε isolating MIN_INVERSION_DELTA=2.0 (both satisfy ratio >= 1.12!):
      //    - edge: h2 12px above h3 13.6px (diff=1.6 < 2.0, ratio=1.133 >= 1.12) -> PASS
      //    - knife: h2 16px above h3 18.2px (diff=2.2 >= 2.0, ratio=1.1375 >= 1.12) -> FAIL (warn)
      makeTypographySample('norm-h1', 'page-title', 28, box(24, 240, 220, 34), { groupContainerId: 'card-norm', headingLevel: 1, label: 'Main Heading', lineCount: 1 }),
      makeTypographySample('norm-h2', 'section-heading', 20, box(24, 284, 220, 26), { groupContainerId: 'card-norm', headingLevel: 2, label: 'Sub Heading', lineCount: 1 }),
      makeTypographySample('edge-h2', 'section-heading', 12, box(300, 210, 220, 18), { groupContainerId: 'card-edge', headingLevel: 2, label: 'Edge Parent', lineCount: 1 }),
      makeTypographySample('edge-h3', 'card-title', 13.6, box(300, 236, 220, 20), { groupContainerId: 'card-edge', headingLevel: 3, label: 'Edge Child', lineCount: 1 }),
      makeTypographySample('knife-h2', 'section-heading', 16, box(300, 274, 220, 22), { groupContainerId: 'card-knife', headingLevel: 2, label: 'Knife Parent', lineCount: 1 }),
      makeTypographySample('knife-h3', 'card-title', 18.2, box(300, 304, 220, 24), { groupContainerId: 'card-knife', headingLevel: 3, label: 'Knife Child', lineCount: 1 }),
    ];

    const verdicts: ProbeVerdict[] = [];
    const res = analyzeAtomsAndOptical({
      atoms: samples.map((s) => makeAtomFromSample(s)),
      typographySamples: samples,
      viewport: { width: 640, height: 360 },
      platform: 'web',
      unit: 'px',
      probeVerdictsOut: verdicts,
      lang: 'en',
    });
    expectTypographyMeasured(res, samples.length);
    const inv = res.findings.filter((f) => f.rule === 'heading-size-inversion');
    expect(inv.map((f) => [f.subject.id, f.anchor.id, f.deltaPx]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([
      ['bad-h2', 'bad-h3', -6],
      ['kicker-unmeasured-h1', 'kicker-unmeasured-h2', -16],
      ['knife-h2', 'knife-h3', -2.2],
    ]);
    expect(inv.find((f) => f.subject.id === 'knife-h2')?.severity).toBe('warn');
    expect(verdicts.some((v) => v.rule === 'heading-size-inversion' && v.state === 'passed' && v.subject.id === 'kicker-ok-h1')).toBe(true);
    expect(verdicts.some((v) => v.rule === 'heading-size-inversion' && v.state === 'passed' && v.subject.id === 'norm-h1')).toBe(true);
  });

  it('fills native 3-platform coverage (Android dp, iOS pt, macOS pt) for heading-size-inversion', async () => {
    const platforms = [
      { platform: 'android' as const, unit: 'dp' as const, scale: 3, vw: 390, vh: 844, source: 'native-bridge' as const },
      { platform: 'ios' as const, unit: 'pt' as const, scale: 3, vw: 390, vh: 844, source: 'native-bridge' as const },
      { platform: 'macos' as const, unit: 'pt' as const, scale: 2, vw: 800, vh: 600, source: 'ax-attributed' as const },
    ];

    for (const p of platforms) {
      const hiBad = makeTypographySample(`${p.platform}-h2-bad`, 'section-heading', 15, box(24, 40, 240, 22), {
        unit: p.unit,
        source: p.source,
        groupContainerId: `${p.platform}-card-bad`,
        headingLevel: 2,
        label: 'Section Heading',
        lineCount: 1,
      });
      const loBad = makeTypographySample(`${p.platform}-h3-bad`, 'card-title', 21, box(24, 72, 240, 28), {
        unit: p.unit,
        source: p.source,
        groupContainerId: `${p.platform}-card-bad`,
        headingLevel: 3,
        label: 'Nested Card Title',
        lineCount: 1,
      });
      const hiOk = makeTypographySample(`${p.platform}-h1-ok`, 'page-title', 26, box(24, 160, 240, 32), {
        unit: p.unit,
        source: p.source,
        groupContainerId: `${p.platform}-card-ok`,
        headingLevel: 1,
        label: 'Main Title',
        lineCount: 1,
      });
      const loOk = makeTypographySample(`${p.platform}-h2-ok`, 'section-heading', 18, box(24, 200, 240, 24), {
        unit: p.unit,
        source: p.source,
        groupContainerId: `${p.platform}-card-ok`,
        headingLevel: 2,
        label: 'Subtitle',
        lineCount: 1,
      });
      const samples = [hiBad, loBad, hiOk, loOk];
      const snapRes = await analyzeCaptureSnapshot({
        platform: p.platform,
        unit: p.unit,
        scaleFactor: p.scale,
        target: `${p.platform}://matrix/heading-inversion`,
        title: `${p.platform} Heading Inversion`,
        viewport: { id: p.platform, label: p.platform, width: p.vw, height: p.vh },
        atoms: samples.map((s) => makeAtomFromSample(s)),
        typographySamples: samples,
      });
      expectTypographyMeasured(snapRes.analysis, 4);
      const inv = snapRes.analysis.findings.filter((f) => f.rule === 'heading-size-inversion');
      expect(inv).toHaveLength(1);
      expect(inv[0].subject.id).toBe(`${p.platform}-h2-bad`);
      expect(inv[0].anchor.id).toBe(`${p.platform}-h3-bad`);
      expect(inv[0].deltaPx).toBe(-6);
      expect(inv[0].typographyMetrics?.unit).toBe(p.unit);
    }
  });
});
