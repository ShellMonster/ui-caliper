import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  DEFAULT_INVARIANTS,
  DEFAULT_PLATFORMS,
  DEFAULT_SEEDS,
  FOUR_PLATFORMS,
  runCrossPlatformEvaluation,
  SCALED_SEEDS,
} from './runner.js';
import type {
  AggregatedMetrics,
  EvaluationPlatform,
  EvaluationPreset,
  EvaluationReport,
  InvariantKind,
} from './types.js';

const VALID_PLATFORMS = new Set<EvaluationPlatform>(['web', 'android', 'ios', 'macos']);
const VALID_PRESETS = new Set<EvaluationPreset>([
  'default',
  'scaled',
  'four-platform',
  'four-platform-scaled',
  'custom',
]);
const VALID_INVARIANTS = new Set<InvariantKind>([
  'base',
  'translation',
  'enumeration-order',
  'density-scale',
  'mirror-x',
]);

function formatPct(val: number | null): string {
  return val === null ? 'n/a' : `${(val * 100).toFixed(1)}%`;
}

function formatNum(val: number | null): string {
  return val === null ? 'n/a' : val.toFixed(2);
}

/**
 * Determine whether an evaluation run must fail with a non-zero CLI exit code.
 * Never allows driver errors/skips, false negatives, false positives, or empty suites
 * to exit 0 as a false success.
 */
export function shouldEvaluationFail(report: EvaluationReport): boolean {
  const m = report.overall;
  if (m.totalCases === 0) return true;
  if (m.driverErrorCases > 0 || m.driverSkippedCases > 0 || m.driverUnknownCases > 0) {
    return true;
  }
  if (m.falseNegatives > 0 || m.falsePositives > 0) return true;
  if (m.uncapturedPositives > 0 || m.undecidablePositives > 0) return true;
  if (m.capturedElements < m.expectedElements || m.missingCaptureCases > 0) return true;
  if (m.duplicateCaptureCases > 0) return true;
  if (m.geometryMismatchCases > 0) return true;
  if (m.unitMismatchCases > 0) return true;
  return false;
}

export function formatMetricsTable(
  title: string,
  rows: ReadonlyArray<readonly [string, AggregatedMetrics]>,
): string {
  const lines: string[] = [];
  lines.push(`=== ${title} ===`);
  lines.push(
    [
      'Key'.padEnd(34),
      'Cases'.padStart(6),
      'Cap%'.padStart(7),
      'Prec'.padStart(7),
      'E2E Rec'.padStart(8),
      'FP'.padStart(4),
      'Loc%'.padStart(7),
      'P95Δ'.padStart(7),
      'MaxΔ'.padStart(7),
      'Undec'.padStart(6),
    ].join(' '),
  );
  for (const [key, m] of rows) {
    const unitKeys = Object.keys(m.deviationByUnit);
    const mixedUnits = unitKeys.length > 1;
    const p95Cell = mixedUnits ? 'per-u' : formatNum(m.p95DeviationPx);
    const maxCell = mixedUnits ? 'per-u' : formatNum(m.maxDeviationPx);
    lines.push(
      [
        key.slice(0, 34).padEnd(34),
        String(m.totalCases).padStart(6),
        formatPct(m.captureRate).padStart(7),
        formatPct(m.precision).padStart(7),
        formatPct(m.endToEndRecall).padStart(8),
        String(m.falsePositives).padStart(4),
        formatPct(m.objectLocalizationRate).padStart(7),
        p95Cell.padStart(7),
        maxCell.padStart(7),
        String(m.uncapturedPositives + m.undecidablePositives).padStart(6),
      ].join(' '),
    );
  }
  return lines.join('\n');
}

export function formatReportSummary(report: EvaluationReport): string {
  const sections: string[] = [
    `Cross-Platform UI Evaluation (preset=${report.preset}, seeds=[${report.seeds.join(',')}], platforms=[${report.platforms.join(',')}], duration=${report.totalDurationMs}ms)`,
    formatMetricsTable('Overall', [['overall', report.overall]]),
    formatMetricsTable('By Unit (separated px / dp / pt)', Object.entries(report.byUnit)),
    formatMetricsTable('By Platform', Object.entries(report.byPlatform)),
    formatMetricsTable('By Invariant', Object.entries(report.byInvariant)),
    formatMetricsTable('By Scenario', Object.entries(report.byScenario)),
    formatMetricsTable('By Rule', Object.entries(report.byRule)),
  ];

  if (report.evidenceSummary) {
    const ev = report.evidenceSummary;
    const sourcesText = Object.entries(ev.sourcesByPlatform)
      .map(([p, srcs]) => `${p}=${srcs.join('+')}`)
      .join(', ');
    const excludedText = Object.entries(ev.excludedRulesByPlatform)
      .map(([p, rules]) => `${p}=[${rules.join(',')}]`)
      .join(', ');
    sections.push(
      [
        '=== Evidence Scope ===',
        `syntheticOnly=${ev.syntheticOnly} liveCaptureCases=${ev.liveDeviceOrWindowCaptureCases} geometryOnlyCases=${ev.geometryOnlyCases} opticalCheckedCases=${ev.opticalCheckedCases} negativeGlobalCoordCases=${ev.negativeGlobalCoordCases}`,
        `uncapturedPositives=${ev.uncapturedPositives} falsePositives=${ev.falsePositives} unknownCases=${ev.unknownCases} skippedCases=${ev.skippedCases} errorCases=${ev.errorCases}`,
        ...(sourcesText ? [`sources: ${sourcesText}`] : []),
        ...(excludedText ? [`excludedInapplicableRules: ${excludedText}`] : []),
      ].join('\n'),
    );
  }

  const failures = report.cases.filter(
    (c) =>
      c.unmatchedFindings.length > 0 ||
      c.faultDetails.some((fd) => fd.status !== 'matched') ||
      c.driverStatus !== 'ok' ||
      c.missingExpectedIds.length > 0 ||
      c.duplicateCapturedIds.length > 0 ||
      c.geometryMismatchIds.length > 0 ||
      c.unitMismatch,
  );
  if (failures.length > 0) {
    sections.push(`=== Non-Perfect Cases (${failures.length}) ===`);
    for (const f of failures.slice(0, 30)) {
      const notes = [
        ...(f.driverStatus !== 'ok' && f.driverReason ? [`driver:${f.driverReason}`] : []),
        ...(f.unitMismatch ? [`unit:expected=${f.expectedUnit},got=${f.unit}`] : []),
        ...(f.missingExpectedIds.length > 0 ? [`missing:[${f.missingExpectedIds.join(',')}]`] : []),
        ...(f.duplicateCapturedIds.length > 0 ? [`dup:[${f.duplicateCapturedIds.join(',')}]`] : []),
        ...(f.geometryMismatchIds.length > 0 ? [`geom:[${f.geometryMismatchIds.join(',')}]`] : []),
        ...f.faultDetails
          .filter((fd) => fd.status !== 'matched')
          .map((fd) => `${fd.expected.rule}:${fd.status}(${fd.note ?? ''})`),
        ...f.unmatchedFindings.map(
          (uf) => `FP:${uf.rule}@${uf.subjectId ?? '?'}[${uf.reason}]`,
        ),
      ];
      sections.push(`- ${f.caseKey} [status=${f.driverStatus}]: ${notes.join('; ')}`);
    }
  }

  return sections.join('\n\n');
}

function parseArgs(argv: readonly string[]): {
  preset: EvaluationPreset;
  seeds: number[];
  platforms: EvaluationPlatform[];
  invariants: InvariantKind[];
  scenarioIds?: string[];
  enableMacosOfflineDriver?: boolean;
  outPath?: string;
  json: boolean;
} {
  let preset: EvaluationPreset = 'default';
  let seeds: number[] | undefined;
  let seedCount: number | undefined;
  let platforms: EvaluationPlatform[] | undefined;
  let invariants: InvariantKind[] = [...DEFAULT_INVARIANTS];
  let scenarioIds: string[] | undefined;
  let enableMacosOfflineDriver: boolean | undefined;
  let outPath: string | undefined;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--preset' && argv[i + 1]) {
      const val = argv[++i]! as EvaluationPreset;
      if (!VALID_PRESETS.has(val)) {
        throw new RangeError(`Invalid --preset value: ${val}`);
      }
      preset = val;
    } else if (arg === '--with-macos-offline') {
      enableMacosOfflineDriver = true;
    } else if (arg === '--seed' && argv[i + 1]) {
      const n = Number(argv[++i]!);
      if (!Number.isInteger(n)) throw new RangeError(`Invalid --seed value`);
      seeds = [n];
    } else if (arg === '--seeds' && argv[i + 1]) {
      const raw = argv[++i]!;
      if (raw.includes(',')) {
        seeds = raw.split(',').map((s) => {
          const n = Number(s.trim());
          if (!Number.isInteger(n)) throw new RangeError(`Invalid seed in --seeds: ${s}`);
          return n;
        });
      } else {
        const count = Number(raw);
        if (!Number.isInteger(count) || count < 1 || count > 200) {
          throw new RangeError(`Invalid --seeds count: ${raw}`);
        }
        seedCount = count;
      }
    } else if (arg === '--platforms' && argv[i + 1]) {
      platforms = argv[++i]!.split(',').map((s) => {
        const p = s.trim() as EvaluationPlatform;
        if (!VALID_PLATFORMS.has(p)) {
          throw new RangeError(`Invalid platform in --platforms: ${s}`);
        }
        return p;
      });
    } else if (arg === '--invariants' && argv[i + 1]) {
      invariants = argv[++i]!.split(',').map((s) => {
        const inv = s.trim() as InvariantKind;
        if (!VALID_INVARIANTS.has(inv)) {
          throw new RangeError(`Invalid invariant in --invariants: ${s}`);
        }
        return inv;
      });
    } else if (arg === '--scenarios' && argv[i + 1]) {
      scenarioIds = argv[++i]!.split(',').map((s) => s.trim());
    } else if (arg === '--out' && argv[i + 1]) {
      outPath = argv[++i]!;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: pnpm exec tsx evaluation/cli.ts [options]',
          '',
          'Options:',
          '  --preset default|scaled|four-platform|four-platform-scaled|custom',
          '                                    Suite preset (default: default)',
          '  --with-macos-offline              Explicitly enable the offline macOS AX Protocol 1.0.0 driver',
          '  --seed <int>                      Single deterministic seed',
          '  --seeds <n|s1,s2,...>             Number of generated seeds or explicit comma list',
          '  --platforms web,android,ios,macos Target platforms (comma-separated)',
          '  --invariants base,translation,... Invariants to apply (comma-separated)',
          '  --scenarios id1,id2               Filter specific scenario ids',
          '  --out <path.json>                 Write full JSON report to file',
          '  --json                            Print full JSON report to stdout',
        ].join('\n'),
      );
      process.exit(0);
    }
  }

  const isFourPlatformPreset = preset === 'four-platform' || preset === 'four-platform-scaled';
  if (!platforms) {
    platforms = isFourPlatformPreset ? [...FOUR_PLATFORMS] : [...DEFAULT_PLATFORMS];
  }

  if (!seeds) {
    if (seedCount !== undefined) {
      seeds = Array.from({ length: seedCount }, (_, idx) => 1001 + idx * 97);
    } else {
      seeds =
        preset === 'scaled' || preset === 'four-platform-scaled'
          ? [...SCALED_SEEDS]
          : [...DEFAULT_SEEDS];
    }
  }

  return {
    preset,
    seeds,
    platforms,
    invariants,
    scenarioIds,
    enableMacosOfflineDriver,
    outPath,
    json,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const report = await runCrossPlatformEvaluation({
    preset: args.preset,
    seeds: args.seeds,
    platforms: args.platforms,
    invariants: args.invariants,
    scenarioIds: args.scenarioIds,
    enableMacosOfflineDriver: args.enableMacosOfflineDriver,
  });

  if (args.outPath) {
    const abs = resolve(args.outPath);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, JSON.stringify(report, null, 2), 'utf8');
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatReportSummary(report));
  }

  if (shouldEvaluationFail(report)) {
    process.exitCode = 1;
  }
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith('evaluation/cli.ts') || process.argv[1].endsWith('evaluation\\cli.ts'));
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
