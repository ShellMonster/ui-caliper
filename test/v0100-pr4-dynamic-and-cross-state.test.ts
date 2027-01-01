import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  compareAnchorStability,
  compareCrossStateViews,
  compareThemeSwitch,
  type AnchorStateSnapshot,
  type ScanView,
  type ThemeStateSnapshot,
  type VisualAtom,
} from '../src/index.js';
import {
  validateDynamicProbeConflicts,
  validateExtendedWebRequestOptions,
} from '../src/core/options-validation.js';
import { parseCliScanArgs } from '../src/interfaces/cli/parse-argv.js';
import { handleDiff } from '../src/interfaces/mcp/diff/handle.js';
import { parseMcpDiffParams } from '../src/interfaces/mcp/diff/schema.js';
import { parseScanRequest } from '../src/interfaces/request-schema.js';

function box(left: number, top: number, width: number, height: number) {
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

function makeAtom(overrides: Partial<VisualAtom> & { id: string; rect: VisualAtom['rect'] }): VisualAtom {
  return {
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: overrides.id,
    selector: `#${overrides.id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    ...overrides,
  };
}

describe('PR 4 Module 1 — Live Light↔Dark Theme-Switch Regression Comparator', () => {
  const btnRect = box(40, 120, 165, 44);

  it('classifies live-switch-only contrast regression (A pass, C pass, B 2.13:1 fail, A\' pass) vs dark-theme-inherent failure', () => {
    const coldLight: ThemeStateSnapshot = {
      scheme: 'light',
      unit: 'px',
      canvasLuminance: 0.98,
      targets: [
        {
          stableKey: 'dom:EL-1',
          atomId: 'A-1',
          selector: '#confirm',
          label: 'Confirm',
          kind: 'control',
          subKind: 'button',
          rect: btnRect,
          fontSizePx: 16,
          fontWeight: 600,
          contrastRatio: 7.46,
          contrastPassed: true,
          bgRgb: [255, 255, 255],
          fgRgb: [85, 85, 85],
        },
      ],
    };
    const coldDarkPass: ThemeStateSnapshot = {
      scheme: 'dark',
      unit: 'px',
      canvasLuminance: 0.016,
      targets: [
        {
          stableKey: 'dom:EL-1',
          atomId: 'A-1',
          selector: '#confirm',
          label: 'Confirm',
          kind: 'control',
          subKind: 'button',
          rect: btnRect,
          fontSizePx: 16,
          fontWeight: 600,
          contrastRatio: 15.9,
          contrastPassed: true,
          bgRgb: [34, 34, 34],
          fgRgb: [255, 255, 255],
        },
      ],
    };
    const liveDarkFail: ThemeStateSnapshot = {
      scheme: 'dark',
      unit: 'px',
      canvasLuminance: 0.016,
      targets: [
        {
          stableKey: 'dom:EL-1',
          atomId: 'A-1',
          selector: '#confirm',
          label: 'Confirm',
          kind: 'control',
          subKind: 'button',
          rect: btnRect,
          fontSizePx: 16,
          fontWeight: 600,
          contrastRatio: 2.13,
          contrastFailed: true,
          bgRgb: [34, 34, 34],
          fgRgb: [85, 85, 85],
        },
      ],
    };
    const restoredLight: ThemeStateSnapshot = { ...coldLight };

    const liveOnly = compareThemeSwitch({
      coldLight,
      liveDark: liveDarkFail,
      restoredLight,
      coldDark: coldDarkPass,
      lang: 'en',
    });
    expect(liveOnly.affectsScore).toBe(false);
    expect(liveOnly.affectsGate).toBe(false);
    expect(liveOnly.state).toBe('measured');
    expect(liveOnly.summary.liveSwitchOnlyCount).toBe(1);
    expect(liveOnly.summary.darkThemeInherentCount).toBe(0);
    expect(liveOnly.regressions[0]?.classification).toBe('live-switch-only-regression');
    expect(liveOnly.regressions[0]?.liveDarkContrastRatio).toBe(2.13);
    expect(/[\u4e00-\u9fff]/.test(liveOnly.message)).toBe(false);
    expect(/[\u4e00-\u9fff]/.test(liveOnly.regressions[0]!.message)).toBe(false);

    // When coldDark ALSO fails, classify as dark-theme-inherent-failure
    const inherent = compareThemeSwitch({
      coldLight,
      liveDark: liveDarkFail,
      restoredLight,
      coldDark: liveDarkFail,
      lang: 'zh',
    });
    expect(inherent.state).toBe('measured');
    expect(inherent.summary.darkThemeInherentCount).toBe(1);
    expect(inherent.summary.liveSwitchOnlyCount).toBe(0);
    expect(inherent.regressions[0]?.classification).toBe('dark-theme-inherent-failure');
  });

  it('respects large-text 3.0 WCAG threshold, detects frozen light surfaces, excludes intentional cold-dark light islands, and skips unsupported dark themes', () => {
    const coldLight: ThemeStateSnapshot = {
      scheme: 'light',
      unit: 'px',
      canvasLuminance: 0.96,
      targets: [
        {
          stableKey: 'dom:large',
          atomId: 'A-1',
          selector: 'h1',
          kind: 'heading',
          rect: box(20, 20, 220, 36),
          fontSizePx: 24,
          fontWeight: 400,
          contrastRatio: 7.5,
          bgRgb: [255, 255, 255],
        },
        {
          stableKey: 'dom:frozen',
          atomId: 'A-2',
          selector: '#toolbar',
          kind: 'control',
          rect: box(0, 700, 320, 48),
          contrastRatio: 7.0,
          bgRgb: [250, 250, 250],
        },
        {
          stableKey: 'dom:island',
          atomId: 'A-3',
          selector: '#payment-island',
          kind: 'card',
          rect: box(20, 300, 260, 120),
          contrastRatio: 7.0,
          bgRgb: [255, 255, 255],
        },
      ],
    };
    const liveDark: ThemeStateSnapshot = {
      scheme: 'dark',
      unit: 'px',
      canvasLuminance: 0.02,
      targets: [
        {
          stableKey: 'dom:large',
          atomId: 'A-1',
          selector: 'h1',
          kind: 'heading',
          rect: box(20, 20, 220, 36),
          fontSizePx: 24,
          fontWeight: 400,
          contrastRatio: 3.25, // >= 3.0 large text threshold -> PASS!
          bgRgb: [20, 20, 20],
        },
        {
          stableKey: 'dom:frozen',
          atomId: 'A-2',
          selector: '#toolbar',
          kind: 'control',
          rect: box(0, 700, 320, 48),
          contrastRatio: 7.0,
          bgRgb: [250, 250, 250],
        },
        {
          stableKey: 'dom:island',
          atomId: 'A-3',
          selector: '#payment-island',
          kind: 'card',
          rect: box(20, 300, 260, 120),
          contrastRatio: 7.0,
          bgRgb: [255, 255, 255],
        },
      ],
    };
    const coldDark: ThemeStateSnapshot = {
      scheme: 'dark',
      unit: 'px',
      canvasLuminance: 0.02,
      targets: [
        { ...liveDark.targets[0] },
        { ...liveDark.targets[1], bgRgb: [24, 24, 24] },
        { ...liveDark.targets[2], bgRgb: [255, 255, 255] }, // intentional light island in cold dark
      ],
    };

    const res = compareThemeSwitch({ coldLight, liveDark, coldDark, restoredLight: coldLight, lang: 'en' });
    expect(res.regressions).toHaveLength(0);
    expect(res.frozenSurfaces.map((f) => f.stableKey)).toEqual(['dom:frozen']);

    // Unsupported dark theme (canvas did not darken)
    const unsupported = compareThemeSwitch({
      coldLight,
      liveDark: { ...coldLight, scheme: 'dark' },
      lang: 'en',
    });
    expect(unsupported.state).toBe('skipped');
    expect(unsupported.skipReason).toBe('dark-scheme-unsupported');

    // Duplicate stableKey marked ambiguous
    const dupRes = compareThemeSwitch({
      coldLight: { ...coldLight, targets: [coldLight.targets[0], coldLight.targets[0]] },
      liveDark,
      lang: 'en',
    });
    expect(dupRes.ambiguousKeys).toContain('dom:large');
  });

  it('strictly enforces cdpUrl mutual exclusion and CLI flags for --theme-switch-probe', async () => {
    expect(() =>
      validateDynamicProbeConflicts({ cdpUrl: 'http://127.0.0.1:9222', themeSwitchProbe: true }),
    ).toThrow(RangeError);
    expect(() =>
      validateExtendedWebRequestOptions({ cdpUrl: 'http://127.0.0.1:9222', themeSwitchProbe: true }),
    ).toThrow(RangeError);
    expect(() =>
      parseScanRequest({ cdpUrl: 'http://127.0.0.1:9222', themeSwitchProbe: true }),
    ).toThrow(RangeError);

    const parsed = await parseCliScanArgs('scan', ['http://127.0.0.1:3000', '--theme-switch-probe'], {});
    expect(parsed.webOptions.themeSwitchProbe).toBe(true);
    const parsedOff = await parseCliScanArgs('scan', ['http://127.0.0.1:3000', '--no-theme-switch-probe'], {});
    expect(parsedOff.webOptions.themeSwitchProbe).toBe(false);
    await expect(
      parseCliScanArgs('scan', ['http://127.0.0.1:3000', '--theme-switch-probe', '--no-theme-switch-probe'], {}),
    ).rejects.toThrow(RangeError);
  });
});

describe('PR 4 Module 2 — Cross-State Anchor Stability & Independent Cross-State Diff Protocol', () => {
  const landmarks = [
    { id: 'lm-header', rect: box(0, 0, 390, 56) },
    { id: 'lm-title', rect: box(16, 72, 220, 28) },
  ];

  it('flags disclosure cross-axis jump (+100, -60) and keyboard chrome primary-button X jump (>4u)', () => {
    const stateA: AnchorStateSnapshot = {
      viewport: { width: 390, height: 844 },
      unit: 'pt',
      direction: 'ltr',
      landmarks,
      anchors: [
        {
          stableKey: 'toggle-details',
          selector: '#toggle-details',
          label: 'Details',
          roleKind: 'disclosure-toggle',
          anchorEdge: 'start',
          rect: box(275, 245, 64, 32),
          containerHeight: 80,
        },
      ],
    };
    const stateB: AnchorStateSnapshot = {
      ...stateA,
      anchors: [
        {
          ...stateA.anchors[0],
          label: 'Hide',
          rect: box(375, 185, 64, 32),
          containerHeight: 160,
        },
      ],
    };

    const res = compareAnchorStability({
      stateA,
      stateB,
      stateAPrime: stateA,
      scenario: 'disclosure',
      lang: 'en',
    });
    expect(res.state).toBe('measured');
    expect(res.affectsScore).toBe(false);
    expect(res.drifts).toHaveLength(1);
    expect(res.drifts[0]?.classification).toBe('disclosure-cross-axis-jump');
    expect(res.drifts[0]?.deltaU).toBe(100);
    expect(res.drifts[0]?.deltaV).toBe(-60);
    expect(res.drifts[0]?.restoredVerified).toBe(true);
    expect(/[\u4e00-\u9fff]/.test(res.drifts[0]!.message)).toBe(false);

    // Keyboard show/hide top/bottom chrome primary button X jump (>4u) on same-width window
    const kbA: AnchorStateSnapshot = {
      viewport: { width: 390, height: 844 },
      unit: 'pt',
      keyboardVisible: false,
      landmarks,
      anchors: [
        {
          stableKey: 'send-btn',
          selector: '#send',
          label: 'Send',
          roleKind: 'chrome-action',
          anchorEdge: 'start',
          rect: box(16, 780, 88, 40),
        },
      ],
    };
    const kbB: AnchorStateSnapshot = {
      ...kbA,
      keyboardVisible: true,
      anchors: [
        {
          ...kbA.anchors[0],
          rect: box(28, 460, 88, 40), // +12pt X jump (>4pt)
        },
      ],
    };
    const kbRes = compareAnchorStability({ stateA: kbA, stateB: kbB, scenario: 'keyboard', lang: 'zh' });
    expect(kbRes.state).toBe('measured');
    expect(kbRes.drifts).toHaveLength(1);
    expect(kbRes.drifts[0]?.classification).toBe('chrome-horizontal-jump');
    expect(kbRes.drifts[0]?.deltaU).toBe(12);
  });

  it('produces 0 FP for legal in-place expand, pure vertical push-down, and same-edge text-width growth (including RTL)', () => {
    const base: AnchorStateSnapshot = {
      viewport: { width: 390, height: 844 },
      unit: 'pt',
      direction: 'ltr',
      landmarks,
      anchors: [
        {
          stableKey: 'inplace',
          selector: '#inplace',
          roleKind: 'disclosure-toggle',
          anchorEdge: 'start',
          rect: box(24, 200, 72, 32),
        },
        {
          stableKey: 'pushdown',
          selector: '#pushdown',
          roleKind: 'disclosure-toggle',
          anchorEdge: 'start',
          rect: box(24, 300, 72, 32),
        },
        {
          stableKey: 'right-grow',
          selector: '#right-grow',
          roleKind: 'disclosure-toggle',
          anchorEdge: 'end',
          rect: box(300, 200, 70, 32), // right = 370
        },
      ],
    };
    const next: AnchorStateSnapshot = {
      ...base,
      anchors: [
        { ...base.anchors[0], rect: box(26, 202, 72, 32) }, // <= 6u in-place
        { ...base.anchors[1], rect: box(28, 440, 72, 32) }, // pure vertical push (+140, +4)
        { ...base.anchors[2], rect: box(260, 200, 110, 32) }, // right still 370 (label grew wider leftward)
      ],
    };
    const res = compareAnchorStability({ stateA: base, stateB: next, lang: 'en' });
    expect(res.state).toBe('measured');
    expect(res.drifts).toHaveLength(0);

    // Insufficient stationary landmarks skips honestly
    const skipRes = compareAnchorStability({
      stateA: { ...base, landmarks: [landmarks[0]] },
      stateB: { ...next, landmarks: [landmarks[0]] },
    });
    expect(skipRes.state).toBe('skipped');
    expect(skipRes.skipReason).toBe('insufficient-landmarks');
  });

  it('supports SDK compareCrossStateViews and MCP layout_probe_diff mode:"cross-state" without altering default regression mode', async () => {
    const mkView = (toggleX: number, toggleY: number): ScanView => {
      const atoms: VisualAtom[] = [
        makeAtom({ id: 'A-hdr', kind: 'heading', tag: 'h1', selector: '#hdr', testId: 'hdr', inPageHeader: true, rect: box(16, 16, 200, 28) }),
        makeAtom({ id: 'A-card', kind: 'card', tag: 'section', selector: '#card', testId: 'card', rect: box(16, 64, 358, 120) }),
        makeAtom({ id: 'A-toggle', kind: 'control', selector: '#toggle', testId: 'toggle', rect: box(toggleX, toggleY, 64, 32) }),
      ];
      const analysis = analyzeAtomsAndOptical({ atoms, viewport: { width: 390, height: 844 }, platform: 'ios', unit: 'pt' });
      return {
        url: 'ios://mail/detail',
        title: 'Detail',
        platform: 'ios',
        unit: 'pt',
        viewport: { id: 'ios-390', label: 'iOS 390x844', width: 390, height: 844 },
        analysis,
        scannedAt: '2027-01-01T00:00:00Z',
      };
    };

    const beforeView = mkView(275, 245);
    const afterView = mkView(375, 185);
    const sdkDiff = compareCrossStateViews(beforeView, afterView, {
      scenario: 'disclosure',
      anchors: [{ stableKey: 'testId:toggle', roleKind: 'disclosure-toggle', anchorEdge: 'start' }],
      landmarkKeys: ['testId:hdr', 'testId:card'],
      lang: 'en',
    });
    expect(sdkDiff.mode).toBe('cross-state');
    expect(sdkDiff.affectsScore).toBe(false);
    expect(sdkDiff.summary.anchorDriftCount).toBe(1);

    // Default MCP regression mode strictly rejects cross-state-only keys
    expect(() =>
      parseMcpDiffParams({
        beforeReportJsonPath: '/tmp/a.json',
        afterReportJsonPath: '/tmp/b.json',
        scan: { urls: ['http://127.0.0.1'] },
      }),
    ).toThrow(/cross-state/);

    // Rejects accessor getter injection on cross-state args
    const poisoned: Record<string, unknown> = {
      mode: 'cross-state',
      beforeReportJsonPath: '/tmp/a.json',
      afterReportJsonPath: '/tmp/b.json',
    };
    Object.defineProperty(poisoned, 'scenario', {
      enumerable: true,
      get: () => 'disclosure',
    });
    expect(() => parseMcpDiffParams(poisoned)).toThrow(/Accessor property/);

    // Real MCP handleDiff in mode: 'cross-state' with two offline native reports
    const dir = mkdtempSync(join(tmpdir(), 'caliper-pr4-mcp-diff-'));
    try {
      const beforePath = join(dir, 'before.json');
      const afterPath = join(dir, 'after.json');
      writeFileSync(beforePath, JSON.stringify([beforeView]));
      writeFileSync(afterPath, JSON.stringify([afterView]));

      const resp = await handleDiff(
        42,
        {
          mode: 'cross-state',
          beforeReportJsonPath: beforePath,
          afterReportJsonPath: afterPath,
          scenario: 'disclosure',
          anchors: [{ stableKey: 'testId:toggle', roleKind: 'disclosure-toggle', anchorEdge: 'start' }],
          landmarkKeys: ['testId:hdr', 'testId:card'],
          lang: 'en',
        },
        { readOptions: { allowedRootDir: dir } },
      );
      const result = resp.result as { content: Array<{ text: string }>; isError: boolean };
      expect(result.isError).toBe(false);
      const payload = JSON.parse(result.content[0].text) as {
        mode: string;
        summary: { anchorDriftCount: number };
      };
      expect(payload.mode).toBe('cross-state');
      expect(payload.summary.anchorDriftCount).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
