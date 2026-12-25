import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..');

interface CorpusSite {
  id: string;
  url: string;
  tier: string;
  category: string;
  lang: string;
}

interface CorpusRunner {
  cmd: string;
  prefixArgs: string[];
}

interface CorpusOpts {
  viewports: string;
  timeoutMs: number;
  lang: string;
}

interface CorpusOutcome {
  status: 'ok' | 'partial-error' | 'error';
  error?: string;
  views: Array<{ error?: string }>;
}

interface CorpusModule {
  buildSiteScanArgs: (site: CorpusSite, runner: CorpusRunner, opts: CorpusOpts, siteOutDir: string) => string[];
  classifySiteScanOutcome: (
    site: CorpusSite,
    stdout: string,
    stderr: string,
    err: Error | null,
    durationMs: number,
  ) => CorpusOutcome;
  scanSingleSite: (site: CorpusSite, runner: CorpusRunner, opts: CorpusOpts) => Promise<CorpusOutcome>;
}

async function loadCorpusModule(): Promise<CorpusModule> {
  const url = pathToFileURL(join(REPO_ROOT, 'scripts', 'run-corpus-benchmark.mjs')).href;
  return (await import(url)) as CorpusModule;
}

const SAMPLE_SITE: CorpusSite = {
  id: 'site-503',
  url: 'https://example.test/503',
  tier: 'tier0-golden',
  category: 'test',
  lang: 'en',
};

describe('v0.9.2 PR 4 corpus benchmark, publish workflow guard, and SSOT dead-export cleanup', () => {
  it('classifies single-view HTTP 503 with allFailed: true as status "error" (never partial-error)', async () => {
    const { classifySiteScanOutcome } = await loadCorpusModule();
    const stdout = JSON.stringify({
      allFailed: true,
      views: [
        {
          viewport: '13inch',
          error: 'HTTP 503 Service Unavailable',
          findings: [],
        },
      ],
    });
    const outcome = classifySiteScanOutcome(SAMPLE_SITE, stdout, '', null, 42);
    expect(outcome.status).toBe('error');
    expect(outcome.error).toContain('HTTP 503');
    expect(outcome.views).toHaveLength(1);
    expect(outcome.views[0]?.error).toContain('503');

    // Empty views or every-view error without explicit allFailed flag also classifies as "error"
    const implicitAllFailed = classifySiteScanOutcome(
      SAMPLE_SITE,
      JSON.stringify({ views: [{ viewport: '13inch', error: 'net::ERR_CONNECTION_REFUSED' }] }),
      '',
      null,
      15,
    );
    expect(implicitAllFailed.status).toBe('error');

    // Mixed ok + error views remains "partial-error"
    const partial = classifySiteScanOutcome(
      SAMPLE_SITE,
      JSON.stringify({
        allFailed: false,
        views: [
          { viewport: '13inch', findings: [], metrics: { totalAtoms: 12, findingCount: 0, gridScore: 100 } },
          { viewport: '27inch-1080p', error: 'Navigation timeout', findings: [] },
        ],
      }),
      '',
      null,
      80,
    );
    expect(partial.status).toBe('partial-error');

    // All views ok remains "ok"
    const ok = classifySiteScanOutcome(
      SAMPLE_SITE,
      JSON.stringify({
        allFailed: false,
        views: [
          { viewport: '13inch', findings: [], metrics: { totalAtoms: 12, findingCount: 0, gridScore: 99 } },
        ],
      }),
      '',
      null,
      30,
    );
    expect(ok.status).toBe('ok');
  });

  it('passes an isolated --out directory per concurrent site worker and cleans it up without touching reports/latest', async () => {
    const { buildSiteScanArgs, scanSingleSite } = await loadCorpusModule();
    const tmpDir = mkdtempSync(join(tmpdir(), 'ui-caliper-corpus-test-'));
    const recordedOutDirsFile = join(tmpDir, 'out-dirs.log');
    const stubCli = join(tmpDir, 'stub-cli.mjs');
    const reportsLatest = join(REPO_ROOT, 'reports', 'latest');
    const hadReportsLatestBefore = existsSync(reportsLatest);

    writeFileSync(
      stubCli,
      `
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const argv = process.argv.slice(2);
const outIdx = argv.indexOf('--out');
const outDir = outIdx >= 0 ? argv[outIdx + 1] : '';
appendFileSync(${JSON.stringify(recordedOutDirsFile)}, outDir + '\\n');
if (!outDir) {
  process.stderr.write('missing --out\\n');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'report.json'), '{"ok":true}', 'utf8');
const url = argv[1] || '';
if (url.includes('503')) {
  process.stdout.write(JSON.stringify({
    allFailed: true,
    views: [{ viewport: '13inch', error: 'HTTP 503', findings: [] }],
  }));
} else {
  process.stdout.write(JSON.stringify({
    allFailed: false,
    views: [{ viewport: '13inch', findings: [], metrics: { totalAtoms: 8, findingCount: 0, gridScore: 100 } }],
  }));
}
`,
      'utf8',
    );

    try {
      const args = buildSiteScanArgs(
        SAMPLE_SITE,
        { cmd: process.execPath, prefixArgs: [stubCli] },
        { viewports: '13inch', timeoutMs: 5000, lang: 'en' },
        '/tmp/isolated-site-dir',
      );
      expect(args).toContain('--out');
      expect(args[args.indexOf('--out') + 1]).toBe('/tmp/isolated-site-dir');

      const siteA = { ...SAMPLE_SITE, id: 'site-a', url: 'https://example.test/ok-a' };
      const siteB = { ...SAMPLE_SITE, id: 'site-b', url: 'https://example.test/503-b' };
      const runner = { cmd: process.execPath, prefixArgs: [stubCli] };
      const opts = { viewports: '13inch', timeoutMs: 5000, lang: 'en' };

      const [resA, resB] = await Promise.all([
        scanSingleSite(siteA, runner, opts),
        scanSingleSite(siteB, runner, opts),
      ]);

      expect(resA.status).toBe('ok');
      expect(resB.status).toBe('error');
      expect(resB.error).toContain('503');

      const usedDirs = readFileSync(recordedOutDirsFile, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean);
      expect(usedDirs).toHaveLength(2);
      expect(new Set(usedDirs).size).toBe(2);
      for (const dir of usedDirs) {
        expect(dir).not.toContain('reports/latest');
        expect(existsSync(dir)).toBe(false);
      }
      expect(existsSync(reportsLatest)).toBe(hadReportsLatestBefore);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('guards .github/workflows/publish.yml against non-tag workflow_dispatch release leaks', () => {
    const workflow = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'publish.yml'), 'utf8');
    // Job-level guard on publish job
    expect(workflow).toMatch(/\bpublish:\n(?:[ \t]+.*\n)*?[ \t]+if:\s*startsWith\(github\.ref,\s*'refs\/tags\/v'\)/);
    // Tag verification step must run unconditionally with strict semver tag regex
    expect(workflow).toContain('Verify release tag matches package.json version');
    expect(workflow).toContain('^refs/tags/v[0-9]+\\.[0-9]+\\.[0-9]+$');
    // All 3 publish/release steps retain explicit defense-in-depth tag guards
    const guardedStepMatches = workflow.match(/if:\s*startsWith\(github\.ref,\s*'refs\/tags\/v'\)/g) ?? [];
    expect(guardedStepMatches.length).toBeGreaterThanOrEqual(4);
  });

  it('removes dead exports and consolidates SSOT constants across folds, assemble, and optical v2', async () => {
    const contrastWcag = await import('../src/core/optical/contrast-wcag.js');
    const dynamicOptions = await import('../src/interfaces/requests/dynamic/options.js');
    const coveragePlan = await import('../src/adapters/web/coverage/plan.js');
    const actionText = await import('../src/core/optical/v2/action-text.js');
    const targetGuidelines = await import('../src/core/target-guidelines.js');
    const optionsValidation = await import('../src/core/options-validation.js');

    expect('evaluateBinnedContrastRatio' in contrastWcag).toBe(false);
    expect('assertAllowedDynamicOptionKeys' in dynamicOptions).toBe(false);
    expect('FULL_PAGE_DEFAULT_FOLDS' in coveragePlan).toBe(false);
    expect('MAX_ALLOWED_FOLDS' in coveragePlan).toBe(false);
    expect(actionText.DEFAULT_MAX_ACTION_WITNESSES).toBe(48);
    expect(targetGuidelines.MAX_GUIDELINE_ITEMS).toBe(20);
    expect(optionsValidation.MAX_FOLDS).toBe(8);
  });

  it('executes main() cleanly when invoked through a symlinked path (e.g. macOS /tmp -> /private/tmp)', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'ui-caliper-corpus-symlink-'));
    try {
      const scriptReal = join(REPO_ROOT, 'scripts', 'run-corpus-benchmark.mjs');
      const scriptLink = join(tmpDir, 'corpus-link.mjs');
      symlinkSync(scriptReal, scriptLink);

      // 1. --help invoked via symlink must print non-empty usage
      const helpOut = execFileSync(process.execPath, [scriptLink, '--help'], {
        encoding: 'utf8',
      });
      expect(helpOut).toContain('UI Caliper Corpus Benchmark Runner');
      expect(helpOut).toContain('--out <dir|file.json>');

      // 2. Empty corpus invoked via symlink must write --out summary JSON
      const emptyCorpus = join(tmpDir, 'empty-sites.json');
      const outJson = join(tmpDir, 'out', 'summary.json');
      writeFileSync(emptyCorpus, JSON.stringify({ sites: [] }), 'utf8');
      execFileSync(
        process.execPath,
        [scriptLink, '--corpus', emptyCorpus, '--out', outJson],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
      expect(existsSync(outJson)).toBe(true);
      const summary = JSON.parse(readFileSync(outJson, 'utf8')) as {
        corpus: { totalSites: number; selectedSites: number };
        totals: { sitesFailed: number; sitesPartialError: number };
      };
      expect(summary.corpus.totalSites).toBe(0);
      expect(summary.corpus.selectedSites).toBe(0);
      expect(summary.totals.sitesFailed).toBe(0);
      expect(summary.totals.sitesPartialError).toBe(0);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
