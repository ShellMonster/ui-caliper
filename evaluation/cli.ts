import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  DEFAULT_INVARIANTS,
  DEFAULT_PLATFORMS,
  DEFAULT_SEEDS,
  runCrossPlatformEvaluation,
  SCALED_SEEDS,
} from './runner.js';
import type {
  AggregatedMetrics,
  EvaluationPlatform,
  EvaluationReport,
  InvariantKind,
} from './types.js';

function formatPct(val: number | null): string {
  return val === null ? 'n/a' : `${(val * 100).toFixed(1)}%`;
}

function formatNum(val: number | null): string {
  return val === null ? 'n/a' : val.toFixed(2);
}

export function formatMetricsTable(
  title: string,
  rows: ReadonlyArray<readonly [string, AggregatedMetrics]>,
): string {
  const lines: string[] = [];
  lines.push(`=== ${title} ===`);
  lines.push(
    [
      'Key'.padEnd(36),
      'Cases'.padStart(6),
      'Cap%'.padStart(7),
      'Prec'.padStart(7),
      'E2E Rec'.padStart(8),
      'FP'.padStart(4),
      'Loc%'.padStart(7),
      'P95Δ'.padStart(7),
      'Undec'.padStart(6),
    ].join(' '),
  );
  for (const [key, m] of rows) {
    lines.push(
      [
        key.slice(0, 36).padEnd(36),
        String(m.totalCases).padStart(6),
        formatPct(m.captureRate).padStart(7),
        formatPct(m.precision).padStart(7),
        formatPct(m.endToEndRecall).padStart(8),
        String(m.falsePositives).padStart(4),
        formatPct(m.objectLocalizationRate).padStart(7),
        formatNum(m.p95DeviationPx).padStart(7),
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
    formatMetricsTable('By Platform', Object.entries(report.byPlatform)),
    formatMetricsTable('By Invariant', Object.entries(report.byInvariant)),
    formatMetricsTable('By Scenario', Object.entries(report.byScenario)),
    formatMetricsTable('By Rule', Object.entries(report.byRule)),
  ];

  const failures = report.cases.filter(
    (c) =>
      c.unmatchedFindings.length > 0 ||
      c.faultDetails.some((fd) => fd.status !== 'matched') ||
      c.driverStatus !== 'ok',
  );
  if (failures.length > 0) {
    sections.push(`=== Non-Perfect Cases (${failures.length}) ===`);
    for (const f of failures.slice(0, 30)) {
      const notes = [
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
  preset: 'default' | 'scaled' | 'custom';
  seeds: number[];
  platforms: EvaluationPlatform[];
  invariants: InvariantKind[];
  scenarioIds?: string[];
  outPath?: string;
  json: boolean;
} {
  let preset: 'default' | 'scaled' | 'custom' = 'default';
  let seeds: number[] | undefined;
  let seedCount: number | undefined;
  let platforms: EvaluationPlatform[] = [...DEFAULT_PLATFORMS];
  let invariants: InvariantKind[] = [...DEFAULT_INVARIANTS];
  let scenarioIds: string[] | undefined;
  let outPath: string | undefined;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--preset' && argv[i + 1]) {
      const val = argv[++i]!;
      if (val !== 'default' && val !== 'scaled' && val !== 'custom') {
        throw new RangeError(`Invalid --preset value: ${val}`);
      }
      preset = val;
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
      platforms = argv[++i]!.split(',').map((s) => s.trim() as EvaluationPlatform);
    } else if (arg === '--invariants' && argv[i + 1]) {
      invariants = argv[++i]!.split(',').map((s) => s.trim() as InvariantKind);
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
          '  --preset default|scaled|custom    Suite preset (default: default)',
          '  --seed <int>                      Single deterministic seed',
          '  --seeds <n|s1,s2,...>             Number of generated seeds or explicit comma list',
          '  --platforms web,android,ios       Target platforms (comma-separated)',
          '  --invariants base,translation,... Invariants to apply (comma-separated)',
          '  --scenarios id1,id2               Filter specific scenario ids',
          '  --out <path.json>                 Write full JSON report to file',
          '  --json                            Print full JSON report to stdout',
        ].join('\n'),
      );
      process.exit(0);
    }
  }

  if (!seeds) {
    if (seedCount !== undefined) {
      seeds = Array.from({ length: seedCount }, (_, idx) => 1001 + idx * 97);
    } else {
      seeds = preset === 'scaled' ? [...SCALED_SEEDS] : [...DEFAULT_SEEDS];
    }
  }

  return { preset, seeds, platforms, invariants, scenarioIds, outPath, json };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const report = await runCrossPlatformEvaluation({
    preset: args.preset,
    seeds: args.seeds,
    platforms: args.platforms,
    invariants: args.invariants,
    scenarioIds: args.scenarioIds,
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
