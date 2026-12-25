#!/usr/bin/env node

/**
 * Zero-dependency 1,216-site online corpus benchmark runner.
 *
 * Reads `docs/corpus/sites.json`, filters to `status === 'active'` only, runs
 * `caliper scan` in isolated worker processes with bounded concurrency, and
 * writes a deterministic, diffable summary JSON report.
 *
 * Usage:
 *   node scripts/run-corpus-benchmark.mjs --tier tier0-golden --limit 5 --out /tmp/caliper-smoke-bench
 */

import { execFile } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..');
const DEFAULT_CORPUS_PATH = join(REPO_ROOT, 'docs', 'corpus', 'sites.json');

function printHelp() {
  console.log(`UI Caliper Corpus Benchmark Runner

Usage:
  node scripts/run-corpus-benchmark.mjs [options]

Options:
  --tier <t1,t2>         Filter by tier (tier0-golden, tier1-structured, tier2-wild, tier3-stress)
  --category <c1,c2>     Filter by category (e.g. design-system, devtools-opensource)
  --limit <n>            Maximum number of active sites to scan
  --concurrency <n>      Parallel site worker count (default: 2, range: 1..8)
  --viewports <spec>     Viewport preset(s) or WxH passed to caliper scan (default: 13inch)
  --timeout <ms>         Per-page navigation timeout in ms (default: 25000)
  --lang <zh|en>         Diagnostic language (default: en)
  --corpus <path>        Override corpus JSON path (default: docs/corpus/sites.json)
  --out <dir|file.json>  Output directory (writes summary.json) or explicit .json path
  --help, -h             Show this help
`);
}

function parseCsvFlag(raw) {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parsePositiveInt(name, raw, min, max) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}], got "${raw}"`);
  }
  return n;
}

function parseArgs(argv) {
  const opts = {
    tiers: [],
    categories: [],
    limit: undefined,
    concurrency: 2,
    viewports: '13inch',
    timeoutMs: 25_000,
    lang: 'en',
    corpusPath: DEFAULT_CORPUS_PATH,
    outPath: undefined,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
      continue;
    }
    const next = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${arg}`);
      }
      return argv[++i];
    };
    if (arg === '--tier') {
      opts.tiers.push(...parseCsvFlag(next()));
    } else if (arg.startsWith('--tier=')) {
      opts.tiers.push(...parseCsvFlag(arg.slice('--tier='.length)));
    } else if (arg === '--category') {
      opts.categories.push(...parseCsvFlag(next()));
    } else if (arg.startsWith('--category=')) {
      opts.categories.push(...parseCsvFlag(arg.slice('--category='.length)));
    } else if (arg === '--limit') {
      opts.limit = parsePositiveInt('--limit', next(), 1, 10_000);
    } else if (arg.startsWith('--limit=')) {
      opts.limit = parsePositiveInt('--limit', arg.slice('--limit='.length), 1, 10_000);
    } else if (arg === '--concurrency') {
      opts.concurrency = parsePositiveInt('--concurrency', next(), 1, 8);
    } else if (arg.startsWith('--concurrency=')) {
      opts.concurrency = parsePositiveInt('--concurrency', arg.slice('--concurrency='.length), 1, 8);
    } else if (arg === '--viewports') {
      opts.viewports = next();
    } else if (arg.startsWith('--viewports=')) {
      opts.viewports = arg.slice('--viewports='.length);
    } else if (arg === '--timeout') {
      opts.timeoutMs = parsePositiveInt('--timeout', next(), 1_000, 120_000);
    } else if (arg.startsWith('--timeout=')) {
      opts.timeoutMs = parsePositiveInt('--timeout', arg.slice('--timeout='.length), 1_000, 120_000);
    } else if (arg === '--lang') {
      const lang = next();
      if (lang !== 'zh' && lang !== 'en') {
        throw new RangeError(`--lang must be "zh" or "en", got "${lang}"`);
      }
      opts.lang = lang;
    } else if (arg.startsWith('--lang=')) {
      const lang = arg.slice('--lang='.length);
      if (lang !== 'zh' && lang !== 'en') {
        throw new RangeError(`--lang must be "zh" or "en", got "${lang}"`);
      }
      opts.lang = lang;
    } else if (arg === '--corpus') {
      opts.corpusPath = resolve(next());
    } else if (arg.startsWith('--corpus=')) {
      opts.corpusPath = resolve(arg.slice('--corpus='.length));
    } else if (arg === '--out') {
      opts.outPath = resolve(next());
    } else if (arg.startsWith('--out=')) {
      opts.outPath = resolve(arg.slice('--out='.length));
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

function resolveCliCommand() {
  const distCli = join(REPO_ROOT, 'dist', 'interfaces', 'cli.js');
  if (existsSync(distCli)) {
    return { cmd: process.execPath, prefixArgs: [distCli] };
  }
  const tsxCli = join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const srcCli = join(REPO_ROOT, 'src', 'interfaces', 'cli.ts');
  if (existsSync(tsxCli) && existsSync(srcCli)) {
    return { cmd: process.execPath, prefixArgs: [tsxCli, srcCli] };
  }
  throw new Error('Cannot locate built dist/interfaces/cli.js or node_modules/tsx/dist/cli.mjs');
}

function parseJsonFromStdout(stdout) {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function sortRecordKeys(record) {
  const sorted = {};
  for (const key of Object.keys(record).sort()) {
    sorted[key] = record[key];
  }
  return sorted;
}

export function buildSiteScanArgs(site, runner, opts, siteOutDir) {
  return [
    ...runner.prefixArgs,
    'scan',
    site.url,
    '--viewports',
    opts.viewports,
    '--screenshots',
    'never',
    '--out',
    siteOutDir,
    '--timeout',
    String(opts.timeoutMs),
    '--lang',
    opts.lang,
    '--json',
  ];
}

export function classifySiteScanOutcome(site, stdout, stderr, err, durationMs) {
  const parsed = parseJsonFromStdout(stdout || '');
  if (!parsed || !Array.isArray(parsed.views)) {
    const message =
      (stderr || '').trim().split('\n').slice(-2).join(' | ') ||
      (err ? err.message : 'Invalid JSON output from caliper scan');
    return {
      id: site.id,
      url: site.url,
      tier: site.tier,
      category: site.category,
      lang: site.lang,
      status: 'error',
      durationMs,
      error: message,
      totalFindings: 0,
      errorFindings: 0,
      warnFindings: 0,
      ruleCounts: {},
      views: [],
    };
  }

  const ruleCounts = {};
  let errorFindings = 0;
  let warnFindings = 0;
  let anyViewError = false;

  const views = parsed.views.map((v) => {
    const viewFindings = Array.isArray(v.findings) ? v.findings : [];
    for (const f of viewFindings) {
      ruleCounts[f.rule] = (ruleCounts[f.rule] ?? 0) + 1;
      if (f.severity === 'error') errorFindings++;
      else warnFindings++;
    }
    if (v.error) anyViewError = true;
    return {
      viewport: v.viewport ?? 'unknown',
      atoms:
        typeof v.metrics?.totalAtoms === 'number'
          ? v.metrics.totalAtoms
          : typeof v.atoms === 'number'
            ? v.atoms
            : 0,
      findings:
        typeof v.metrics?.findingCount === 'number'
          ? v.metrics.findingCount
          : viewFindings.length,
      gridScore:
        typeof v.metrics?.gridScore === 'number'
          ? v.metrics.gridScore
          : typeof v.gridScore === 'number'
            ? v.gridScore
            : null,
      extractionConfidence:
        v.coverage?.extractionConfidence ??
        v.coverageSummary?.extractionConfidence ??
        v.extractionConfidence ??
        null,
      ...(v.error ? { error: v.error } : {}),
    };
  });

  const allViewsFailed =
    parsed.allFailed === true ||
    views.length === 0 ||
    views.every((v) => Boolean(v.error));
  const status = allViewsFailed ? 'error' : anyViewError ? 'partial-error' : 'ok';
  const firstViewError = views.find((v) => v.error)?.error;

  return {
    id: site.id,
    url: site.url,
    tier: site.tier,
    category: site.category,
    lang: site.lang,
    status,
    ...(allViewsFailed && firstViewError ? { error: firstViewError } : {}),
    durationMs,
    totalFindings: errorFindings + warnFindings,
    errorFindings,
    warnFindings,
    ruleCounts: sortRecordKeys(ruleCounts),
    views,
  };
}

export function scanSingleSite(site, runner, opts) {
  const startedAt = Date.now();
  const siteOutDir = mkdtempSync(join(tmpdir(), 'caliper-corpus-site-'));
  const args = buildSiteScanArgs(site, runner, opts, siteOutDir);

  // Allow enough process headroom for multiple viewports + Playwright startup/teardown
  const vpCount = Math.max(1, opts.viewports.split(',').filter(Boolean).length);
  const processTimeoutMs = Math.max(45_000, opts.timeoutMs * vpCount + 25_000);

  return new Promise((resolveSite) => {
    execFile(
      runner.cmd,
      args,
      {
        cwd: REPO_ROOT,
        timeout: processTimeoutMs,
        maxBuffer: 24 * 1024 * 1024,
        encoding: 'utf8',
      },
      (err, stdout, stderr) => {
        try {
          const durationMs = Date.now() - startedAt;
          resolveSite(classifySiteScanOutcome(site, stdout, stderr, err, durationMs));
        } finally {
          rmSync(siteOutDir, { recursive: true, force: true });
        }
      },
    );
  });
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const workerCount = Math.min(concurrency, items.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = nextIdx++;
        if (idx >= items.length) break;
        results[idx] = await worker(items[idx], idx);
      }
    }),
  );

  return results;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const corpusRaw = readFileSync(opts.corpusPath, 'utf8');
  const corpus = JSON.parse(corpusRaw);
  const allSites = Array.isArray(corpus.sites) ? corpus.sites : [];
  const activeSites = allSites.filter((s) => s.status === 'active');

  let selected = activeSites;
  if (opts.tiers.length > 0) {
    const tierSet = new Set(opts.tiers);
    selected = selected.filter((s) => tierSet.has(s.tier));
  }
  if (opts.categories.length > 0) {
    const catSet = new Set(opts.categories);
    selected = selected.filter((s) => catSet.has(s.category));
  }
  if (opts.limit !== undefined) {
    selected = selected.slice(0, opts.limit);
  }

  const runner = resolveCliCommand();
  console.error(
    `[corpus-benchmark] Scanning ${selected.length} active site(s) (concurrency=${opts.concurrency}, viewports=${opts.viewports}, timeout=${opts.timeoutMs}ms)...`,
  );

  const startedAt = Date.now();
  const siteResults = await runPool(selected, opts.concurrency, async (site, idx) => {
    const res = await scanSingleSite(site, runner, opts);
    const v0 = res.views[0];
    const confTag = v0?.extractionConfidence ? ` [${v0.extractionConfidence}]` : '';
    console.error(
      `  (${idx + 1}/${selected.length}) ${site.id}: ${res.status} — ${res.totalFindings} finding(s)${confTag} (${res.durationMs}ms)`,
    );
    return res;
  });

  // Deterministic ordering by site id for clean diffs across benchmark runs
  siteResults.sort((a, b) => a.id.localeCompare(b.id));

  const globalRuleCounts = {};
  const totals = {
    sitesScanned: siteResults.length,
    sitesOk: 0,
    sitesPartialError: 0,
    sitesFailed: 0,
    viewsTotal: 0,
    viewsWithErrors: 0,
    viewsUnscorable: 0,
    viewsLowCoverage: 0,
    totalFindings: 0,
    errorFindings: 0,
    warnFindings: 0,
    elapsedMs: Date.now() - startedAt,
  };

  for (const s of siteResults) {
    if (s.status === 'ok') totals.sitesOk++;
    else if (s.status === 'partial-error') totals.sitesPartialError++;
    else totals.sitesFailed++;

    totals.totalFindings += s.totalFindings;
    totals.errorFindings += s.errorFindings;
    totals.warnFindings += s.warnFindings;
    for (const [rule, count] of Object.entries(s.ruleCounts)) {
      globalRuleCounts[rule] = (globalRuleCounts[rule] ?? 0) + count;
    }
    for (const v of s.views) {
      totals.viewsTotal++;
      if (v.error) totals.viewsWithErrors++;
      if (v.extractionConfidence === 'unscorable') totals.viewsUnscorable++;
      if (v.extractionConfidence === 'low-coverage') totals.viewsLowCoverage++;
    }
  }

  const summary = {
    schemaVersion: '1.0.0',
    generatedAt: new Date().toISOString(),
    filters: {
      tiers: opts.tiers,
      categories: opts.categories,
      limit: opts.limit ?? null,
      viewports: opts.viewports,
      timeoutMs: opts.timeoutMs,
      lang: opts.lang,
      concurrency: opts.concurrency,
    },
    corpus: {
      version: corpus.version ?? null,
      totalSites: allSites.length,
      activeSites: activeSites.length,
      skippedNonActive: allSites.length - activeSites.length,
      selectedSites: selected.length,
    },
    totals,
    ruleCounts: sortRecordKeys(globalRuleCounts),
    sites: siteResults,
  };

  const jsonOutput = `${JSON.stringify(summary, null, 2)}\n`;
  if (opts.outPath) {
    const targetFile = opts.outPath.endsWith('.json')
      ? opts.outPath
      : join(opts.outPath, 'summary.json');
    mkdirSync(dirname(targetFile), { recursive: true });
    writeFileSync(targetFile, jsonOutput, 'utf8');
    console.error(`[corpus-benchmark] Wrote summary to ${targetFile}`);
  } else {
    process.stdout.write(jsonOutput);
  }
}

const isDirectRun = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(__filename);
  } catch {
    return resolve(process.argv[1]) === resolve(__filename);
  }
})();

if (isDirectRun) {
  main().catch((err) => {
    console.error(`[corpus-benchmark] Fatal error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
