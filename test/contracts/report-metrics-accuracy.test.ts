import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GUIDELINE_CATALOG } from '../../src/core/guideline-catalog.js';
import { FINDING_RULES, RULE_CATALOG } from '../../src/core/rule-catalog.js';
import {
  checkDocs,
  compute110UnitProgress,
  directoryPriorModule,
  formatMetricsMarkdown,
  generateTestMetricsReport,
  loadCanonical110Units,
  SUBSTANTIVE_MODULES,
  // @ts-expect-error -- untyped ESM metrics script
} from '../../scripts/report-test-metrics.mjs';

const REPO_ROOT = resolve(__dirname, '../..');
const REPORT_SCRIPT_PATH = resolve(REPO_ROOT, 'scripts/report-test-metrics.mjs');

type Platform = 'web' | 'ios' | 'android' | 'macos';

interface UnitRow {
  id: string;
  family: string;
  module: string;
  applicablePlatforms: Platform[];
  chromiumApplicable: boolean;
  nativeParserApplicable: { android: boolean; ios: boolean; macos: boolean };
  testFileCount: number;
  chromiumFileCount: number | null;
  nonApplicableChromiumMentionCount: number;
  nativeParsers: { android: boolean | null; ios: boolean | null; macos: boolean | null };
  sampleTestFiles: string[];
}

interface UnitProgressReport {
  evidenceKind: string;
  methodologyNote: string;
  totalUnits: number;
  withTestsCount: number;
  withChromiumCount: number;
  withNativeCount: number;
  chromium: { applicable: number; staticMentions: number };
  native: {
    anyApplicable: number;
    anyStaticMentions: number;
    android: { applicable: number; staticMentions: number };
    ios: { applicable: number; staticMentions: number };
    macos: { applicable: number; staticMentions: number };
  };
  byFamily: Record<
    string,
    {
      total: number;
      chromiumApplicable: number;
      withChromium: number;
      macosApplicable: number;
      withMacos: number;
    }
  >;
  units: UnitRow[];
}

function writeTmpFile(root: string, relPath: string, content: string): string {
  const abs = join(root, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

function createIsolatedDocsSandbox(): string {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'caliper-metrics-docs-'));
  for (const entry of [
    'src',
    'test',
    'evaluation',
    'scripts',
    'tools',
    'node_modules',
    'tsconfig.json',
    'package.json',
  ]) {
    const srcPath = join(REPO_ROOT, entry);
    if (existsSync(srcPath)) {
      symlinkSync(srcPath, join(tmpRoot, entry));
    }
  }
  mkdirSync(join(tmpRoot, 'docs'), { recursive: true });
  cpSync(
    join(REPO_ROOT, 'docs/TESTING_ARCHITECTURE.md'),
    join(tmpRoot, 'docs/TESTING_ARCHITECTURE.md'),
  );
  cpSync(
    join(REPO_ROOT, 'docs/RULE_TEST_LEDGER.md'),
    join(tmpRoot, 'docs/RULE_TEST_LEDGER.md'),
  );
  return tmpRoot;
}

describe('report-test-metrics.mjs — directory prior attribution coverage', () => {
  it('maps all 14 Wave 3-4 test/matrix subdirectories and every existing matrix/legacy-split directory without falling through', () => {
    const validModules = new Set<string>(SUBSTANTIVE_MODULES);

    // Explicit regression assertions for the 14 previously unmapped Wave 3-4 directories
    const expectedPriors: ReadonlyArray<readonly [string, string]> = [
      ['test/matrix/web-extractor-node/classify-control-card-field.test.ts', 'adapters/web'],
      ['test/matrix/web-scan-runner-node/coverage-plan-folds-quiescence-and-wire-subdecoders.test.ts', 'adapters/web'],
      ['test/matrix/web-realchr-closure/l0-forms-and-optical-closure.chromium.test.ts', 'adapters/web'],
      ['test/matrix/adapters-web/linked-programs-vm.test.ts', 'adapters/web'],
      ['test/matrix/adapters-native/macos-protocol-security.test.ts', 'adapters/macos'],
      ['test/matrix/adapters-native/android-protocol-recovery.test.ts', 'adapters/android'],
      ['test/matrix/adapters-native/ios-protocol-recovery.test.ts', 'adapters/ios'],
      ['test/matrix/adapters-native/native-shared-xml-bounds-and-safearea.test.ts', 'adapters/native-shared'],
      ['test/matrix/macos-and-native-w4/macos-l0-geometry-and-desktop-stretch.test.ts', 'adapters/macos'],
      ['test/matrix/macos-and-native-w4/android-layers-offline-and-adb-edges.test.ts', 'adapters/android'],
      ['test/matrix/macos-and-native-w4/native-shared-chrome-and-layer-occlusions.test.ts', 'adapters/native-shared'],
      ['test/matrix/dynamic-advisories-w4/advisories-craft-layout-deep-edgecases.test.ts', 'core/advisories'],
      ['test/matrix/dynamic-advisories-w4/attribution-nine-patterns-and-tiebreak.test.ts', 'core/dynamic'],
      ['test/matrix/tokens-conventions-w4/l2-all-ten-conventions-and-actionbar-slots.test.ts', 'core/tokens'],
      ['test/matrix/dynamic-tokens-deep/dtcg-compile-nearest-and-proofs.test.ts', 'core/tokens'],
      ['test/matrix/dynamic-tokens-deep/theme-regression-and-focus-pixels.test.ts', 'core/dynamic'],
      ['test/matrix/l0-optical-deep/optical-v2-apca-halo-action-centroid.test.ts', 'core/optical'],
      ['test/matrix/runtime-and-interfaces/safe-fs-fifo-stack-and-race.test.ts', 'runtime'],
      ['test/matrix/runtime-and-interfaces/cli-subcommands-exit-and-sdk-symmetry.test.ts', 'interfaces/mcp+cli+sdk'],
      ['test/matrix/runtime-interfaces-w4/runtime-safe-fs-and-writer-edgecases.test.ts', 'runtime'],
      ['test/matrix/runtime-interfaces-w4/url-sanitize-and-diff-provenance-phase-d.test.ts', 'report/diff'],
      ['test/matrix/runtime-interfaces-w4/mcp-tools-allowlist-and-execution.test.ts', 'interfaces/mcp+cli+sdk'],
      ['test/matrix/tianmu-phase-a/phase-a-e2e.chromium.test.ts', 'adapters/web'],
      ['test/matrix/tianmu-phase-a/phase-a-core.test.ts', 'core/rules'],
      ['test/matrix/tianmu-phase-b/phase-b-e2e.chromium.test.ts', 'adapters/web'],
      ['test/matrix/tianmu-phase-b/phase-b-spacing-rails.test.ts', 'core/rails'],
      ['test/matrix/tianmu-phase-c/phase-c-e2e.chromium.test.ts', 'adapters/web'],
      ['test/matrix/tianmu-phase-c/phase-c-core.test.ts', 'core/tokens'],
      ['test/matrix/tianmu-phase-d/phase-d-browser.chromium.test.ts', 'adapters/web'],
      ['test/matrix/tianmu-phase-d/phase-d-provenance-diff.test.ts', 'report/diff'],
      ['test/matrix/mutation-killers/diff-core-killers.test.ts', 'report/diff'],
      ['test/matrix/mutation-killers/ink-runs-arc-zone-killers.test.ts', 'core/optical'],
      ['test/matrix/mutation-killers/rails-y-killers.test.ts', 'core/rails'],
      ['test/matrix/mutation-killers/native-occlusions-killers.test.ts', 'adapters/native-shared'],
      ['test/matrix/mutation-killers/spacing-collision-killers.test.ts', 'core/rules'],
      ['test/legacy-split/browser/codex-h1-h8-regressions.chromium.test.ts', 'adapters/web'],
      ['test/legacy-split/macos-adapter/privacy-redaction.test.ts', 'adapters/macos'],
      ['test/legacy-split/android-states/gaps-1-to-4.test.ts', 'adapters/android'],
      ['test/legacy-split/ios-states/control-ancestry-and-caption-cards.test.ts', 'adapters/ios'],
      ['test/legacy-split/report-coverage/macos-pt-and-optical-tri-state.test.ts', 'report/diff'],
    ];

    for (const [samplePath, expectedMod] of expectedPriors) {
      expect(directoryPriorModule(samplePath), `prior mismatch for ${samplePath}`).toBe(expectedMod);
    }

    // Exhaustive guard: every current subdirectory under test/matrix and test/legacy-split resolves to a valid prior
    const unmappedDirs: string[] = [];
    for (const parentRel of ['test/matrix', 'test/legacy-split']) {
      const parentAbs = join(REPO_ROOT, parentRel);
      const dirs = readdirSync(parentAbs, { withFileTypes: true }).filter((d) => d.isDirectory());
      expect(dirs.length).toBeGreaterThan(0);
      for (const dir of dirs) {
        const probe = `${parentRel}/${dir.name}/sample.test.ts`;
        const mapped = directoryPriorModule(probe) as string | null;
        if (!mapped || !validModules.has(mapped)) {
          unmappedDirs.push(`${parentRel}/${dir.name} -> ${String(mapped)}`);
        }
      }
    }
    expect(unmappedDirs).toEqual([]);
  });
});

describe('report-test-metrics.mjs — platform applicability masking & anti-miscount counterexamples', () => {
  const canonicalUnits = loadCanonical110Units(REPO_ROOT) as Array<{
    id: string;
    family: string;
    module: string;
    applicablePlatforms: Platform[];
    chromiumApplicable: boolean;
    nativeParserPlatforms: Array<'android' | 'ios' | 'macos'>;
  }>;

  it('derives L0/L1 applicability strictly from RULE_CATALOG and GUIDELINE_CATALOG and yields exact 99 Web / 62 macOS denominators', () => {
    expect(canonicalUnits).toHaveLength(110);
    const byId = new Map(canonicalUnits.map((u) => [u.id, u]));

    for (const rule of FINDING_RULES) {
      const unit = byId.get(rule);
      expect(unit).toBeDefined();
      expect([...unit!.applicablePlatforms].sort()).toEqual([...RULE_CATALOG[rule].applicablePlatforms].sort());
    }

    for (const [key, entry] of Object.entries(GUIDELINE_CATALOG)) {
      if (key === 'version') continue;
      const unit = byId.get(key);
      expect(unit).toBeDefined();
      const plat = (entry as { platform: string }).platform;
      const expected = plat === 'all' ? ['android', 'ios', 'macos', 'web'] : [plat];
      expect([...unit!.applicablePlatforms].sort()).toEqual(expected);
    }

    const webChromiumDenominator = canonicalUnits.filter((u) => u.chromiumApplicable).length;
    const macosNativeDenominator = canonicalUnits.filter((u) => u.nativeParserPlatforms.includes('macos')).length;
    const androidNativeDenominator = canonicalUnits.filter((u) => u.nativeParserPlatforms.includes('android')).length;
    const iosNativeDenominator = canonicalUnits.filter((u) => u.nativeParserPlatforms.includes('ios')).length;

    expect(webChromiumDenominator).toBe(99);
    expect(macosNativeDenominator).toBe(62);
    expect(androidNativeDenominator).toBe(66);
    expect(iosNativeDenominator).toBe(65);
  });

  it('counterexample #1: never counts mobile-only rules in Web negative-isolation Chromium tests as Web coverage', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'caliper-metrics-ce1-'));
    try {
      const negWebFile = writeTmpFile(
        tmpRoot,
        'test/web-negative-isolation.chromium.test.ts',
        `
        import { expect, it } from 'vitest';
        it('asserts mobile-only rules never emit on web', () => {
          const rules: string[] = [];
          expect(rules).not.toContain('safe-area-violation');
          expect(rules).not.toContain('touch-target-too-small');
          expect(rules).not.toContain('compact-body-margin');
          expect(rules).not.toContain('edgeToEdgeSurfaces');
        });
        `,
      );
      const progress = compute110UnitProgress(tmpRoot, canonicalUnits, [negWebFile]) as UnitProgressReport;
      const byId = new Map(progress.units.map((u) => [u.id, u]));

      for (const nonWebId of [
        'safe-area-violation',
        'touch-target-too-small',
        'compact-body-margin',
        'conventions.edgeToEdgeSurfaces',
      ]) {
        const row = byId.get(nonWebId)!;
        expect(row.chromiumApplicable).toBe(false);
        expect(row.chromiumFileCount).toBeNull();
        expect(row.nonApplicableChromiumMentionCount).toBe(1);
      }

      expect(progress.withChromiumCount).toBe(0);
      expect(progress.chromium.applicable).toBe(99);
      expect(progress.chromium.staticMentions).toBe(0);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('counterexample #2: never counts Android/iOS/Web-only rules co-located with macos.json as macOS coverage', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'caliper-metrics-ce2-'));
    try {
      const mixedFile = writeTmpFile(
        tmpRoot,
        'test/mixed-macos-and-non-macos.test.ts',
        `
        const macFixture = 'macos.json';
        const buildMacOSSnapshot = () => macFixture;
        const nonMacRules = [
          'safe-area-violation',
          'touch-target-too-small',
          'compact-body-margin',
          'web-target-size-minimum',
          'android-touch-target-spacing',
          'ios-layout-margins',
          'material3-typography-minimum',
          'peer-filter-label-inconsistency',
          'kpi-orphan-last-row',
          'desktop-primary-nav-ellipsis',
          'mobile-list-row-boxed-control-bloat',
          'dtcg',
        ];
        export { buildMacOSSnapshot, nonMacRules };
        `,
      );
      const progress = compute110UnitProgress(tmpRoot, canonicalUnits, [mixedFile]) as UnitProgressReport;
      const byId = new Map(progress.units.map((u) => [u.id, u]));

      for (const nonMacId of [
        'safe-area-violation',
        'touch-target-too-small',
        'compact-body-margin',
        'web-target-size-minimum',
        'android-touch-target-spacing',
        'ios-layout-margins',
        'material3-typography-minimum',
        'peer-filter-label-inconsistency',
        'kpi-orphan-last-row',
        'desktop-primary-nav-ellipsis',
        'mobile-list-row-boxed-control-bloat',
        'dtcg-tokens-import',
      ]) {
        const row = byId.get(nonMacId)!;
        expect(row.nativeParserApplicable.macos, `${nonMacId} must not be macOS-applicable`).toBe(false);
        expect(row.nativeParsers.macos, `${nonMacId} must report null for macOS`).toBeNull();
      }

      expect(progress.native.macos.applicable).toBe(62);
      expect(progress.native.macos.staticMentions).toBe(0);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('counterexample #3: strips comments and counts only real code mentions on applicable platforms', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'caliper-metrics-ce3-'));
    try {
      const commentOnly = writeTmpFile(
        tmpRoot,
        'test/comments-only.chromium.test.ts',
        `
        // 'x-rail-left-drift' buildMacOSSnapshot parseAndroid parseIos
        /* "y-rail-row-misalign" 'low-contrast-text' */
        export const empty = 1;
        `,
      );
      const validFile = writeTmpFile(
        tmpRoot,
        'test/valid-cross-platform.chromium.test.ts',
        `
        const parser = 'buildMacOSSnapshot';
        const activeRule = 'x-rail-right-drift';
        const compiler = 'dtcg';
        export { parser, activeRule, compiler };
        `,
      );
      const progress = compute110UnitProgress(tmpRoot, canonicalUnits, [commentOnly, validFile]) as UnitProgressReport;
      const byId = new Map(progress.units.map((u) => [u.id, u]));

      // Comment-only mentions must be ignored completely
      expect(byId.get('x-rail-left-drift')!.testFileCount).toBe(0);
      expect(byId.get('x-rail-left-drift')!.chromiumFileCount).toBe(0);
      expect(byId.get('x-rail-left-drift')!.nativeParsers.macos).toBe(false);
      expect(byId.get('low-contrast-text')!.testFileCount).toBe(0);

      // Applicable code mention is recorded accurately
      expect(byId.get('x-rail-right-drift')!.testFileCount).toBe(1);
      expect(byId.get('x-rail-right-drift')!.chromiumFileCount).toBe(1);
      expect(byId.get('x-rail-right-drift')!.nativeParsers.macos).toBe(true);
      expect(byId.get('x-rail-right-drift')!.nativeParsers.android).toBe(false);

      // Offline compiler dtcg-tokens-import has testFileCount=1 but null for Chromium and native parsers
      expect(byId.get('dtcg-tokens-import')!.testFileCount).toBe(1);
      expect(byId.get('dtcg-tokens-import')!.chromiumApplicable).toBe(false);
      expect(byId.get('dtcg-tokens-import')!.chromiumFileCount).toBeNull();
      expect(byId.get('dtcg-tokens-import')!.nativeParsers.macos).toBeNull();
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('report-test-metrics.mjs — honest wording, neutral trends, and --check-docs tamper guard', () => {
  it('omits misleading gapTo15x/gapTo20x backlogs and explicitly labels file-level static mentions', () => {
    const report = generateTestMetricsReport(REPO_ROOT) as {
      modules: Array<Record<string, unknown>>;
      unitProgress: UnitProgressReport;
    };
    expect(report.modules).toHaveLength(15);
    for (const m of report.modules) {
      expect(Object.hasOwn(m, 'gapTo15x')).toBe(false);
      expect(Object.hasOwn(m, 'gapTo20x')).toBe(false);
      expect(typeof m.srcSlocSharePct).toBe('number');
      expect(typeof m.tier3SlocSharePct).toBe('number');
    }

    expect(report.unitProgress.evidenceKind).toBe('file-level-static-mention-filtered-by-platform-applicability');
    expect(report.unitProgress.methodologyNote).toContain('NOT per-case dynamic execution proof');
    expect(report.unitProgress.chromium.applicable).toBe(99);
    expect(report.unitProgress.native.macos.applicable).toBe(62);

    const md = formatMetricsMarkdown(report) as string;
    expect(md).toContain('非用例级动态执行证明');
    expect(md).toContain('非补行任务单');
    expect(md).not.toContain('距 `1.5×` 缺口');
    expect(md).not.toContain('距 `2.0×` 缺口');
  }, 30_000);

  it('exits non-zero on --check-docs when managed docs are tampered and passes after --sync-docs', () => {
    const tmpRoot = createIsolatedDocsSandbox();
    try {
      // Ensure clean baseline first via --sync-docs in isolated sandbox
      execFileSync(process.execPath, [REPORT_SCRIPT_PATH, '--sync-docs', '--root', tmpRoot], {
        encoding: 'utf8',
      });
      const cleanCheck = spawnSync(process.execPath, [REPORT_SCRIPT_PATH, '--check-docs', '--root', tmpRoot], {
        encoding: 'utf8',
      });
      expect(cleanCheck.status).toBe(0);

      // Tamper #1: alter a figure inside docs/TESTING_ARCHITECTURE.md auto-generated block
      const archPath = join(tmpRoot, 'docs/TESTING_ARCHITECTURE.md');
      const origArch = readFileSync(archPath, 'utf8');
      const tamperedArch = origArch.replace('| L0-Core | 46 |', '| L0-Core | 999 |');
      expect(tamperedArch).not.toBe(origArch);
      writeFileSync(archPath, tamperedArch, 'utf8');

      const failArch = spawnSync(process.execPath, [REPORT_SCRIPT_PATH, '--check-docs', '--root', tmpRoot], {
        encoding: 'utf8',
      });
      expect(failArch.status).toBe(1);
      expect(failArch.stderr).toContain('docs/TESTING_ARCHITECTURE.md');

      // Restore arch and tamper #2: alter a line in docs/RULE_TEST_LEDGER.md auto-generated block
      writeFileSync(archPath, origArch, 'utf8');
      const ledgerPath = join(tmpRoot, 'docs/RULE_TEST_LEDGER.md');
      const origLedger = readFileSync(ledgerPath, 'utf8');
      const tamperedLedger = origLedger.replace('| `001` | `x-rail-left-drift` |', '| `001` | `fake-drifted-id` |');
      expect(tamperedLedger).not.toBe(origLedger);
      writeFileSync(ledgerPath, tamperedLedger, 'utf8');

      const failLedger = spawnSync(process.execPath, [REPORT_SCRIPT_PATH, '--check-docs', '--root', tmpRoot], {
        encoding: 'utf8',
      });
      expect(failLedger.status).toBe(1);
      expect(failLedger.stderr).toContain('docs/RULE_TEST_LEDGER.md');

      // Re-syncing restores byte-for-byte parity
      execFileSync(process.execPath, [REPORT_SCRIPT_PATH, '--sync-docs', '--root', tmpRoot], {
        encoding: 'utf8',
      });
      const restoredCheck = checkDocs(tmpRoot) as { ok: boolean; mismatches: string[] };
      expect(restoredCheck.ok).toBe(true);
      expect(restoredCheck.mismatches).toEqual([]);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  }, 60_000);
});
