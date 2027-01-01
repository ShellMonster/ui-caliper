// Balance by measured Actions timings. Unassigned files run without Chromium.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { performanceFiles } from '../test/performance-gate.ts';

const groups = {
  node: [],
  integration: [
    'browser.integration',
    'cross-platform-evaluation',
    'macos-evaluation',
    'step-c2-e2e-chromium',
    'step-c-part1-chromium-regressions',
    'step-c4-e2e-coverage-cdp',
    'step-c4-e2e-dynamic-standards',
    'step-c-part2-review-chromium',
    'step-c-part2-round3-chromium',
    'v091-p1-dogfood-regressions',
    'v091-p2-dogfood-regressions',
    'v092-pr1-browser-regressions.integration',
    'v092-pr2-browser-regressions.integration',
    'v092-pr2-review-fixes.integration',
    'v092-pr3-browser-regressions.integration',
    'v0100-pr1-typography.integration',
    'v0100-pr1-review-fixes.integration',
    'v0100-pr1-review-r2.integration',
    'v0100-pr1-review-r3.integration',
    'v0100-pr1-review-r4.integration',
    'v0100-pr2-nextsibling.integration',
    'v0100-pr2-form-id.integration',
    'v0100-pr3-sweep.integration',
    'v0100-pr4-browser.integration',
    'v0100-pr5-calibration.integration',
  ],
  layers: ['web-layer-discovery'],
  reliability: ['astra-a4-web-reliability-mcp'],
  ipc: ['astra-a3-dom-extractor-ipc-budget', 'astra-c-p2-web-targets', 'astra-integration-glue',
    'wave1-p0-regressions', 'wave2-wild-regressions', 'wave3-subpage-and-shadow-regressions',
    'wave4-r3-algorithm-regressions', 'wave5-root-cause-regressions', 'p0-ssot-regressions', 'p1-dedup-regressions'],
  layout: ['web-banner-layout', 'web-control-optics', 'web-peer-precision', 'web-pseudo-scrim', 'web-card-padding',
    'real-site-regression', 'floating-control-spacing', 'spacing-context'],
  // macos-interfaces exercises runDoctor(), which probes real Chromium.
  interfaces: ['macos-interfaces', 'astra-b2-p1-guidelines-spec', 'astra-c-p2-industry-guidelines',
    'icon-contact-report', 'icon-ink-contact', 'mobile-web-grid'],
};

// A local one-shard run can omit the matrix size. Actions supplies strategy.job-total.
const [shard, total = Object.keys(groups).length] = process.argv.slice(2);
assert.equal(Number(total), Object.keys(groups).length, 'Update the CI test matrix and groups together');
const local = path => relative(process.cwd(), path);
const all = JSON.parse(execFileSync('pnpm', ['exec', 'vitest', 'list', '--filesOnly', '--json'],
  { encoding: 'utf8' })).map(({ file }) => local(file)).sort();
// File filters narrow the suite reporter's expectations, so also check discovery.
for (const file of performanceFiles) assert(all.includes(file), `Missing benchmark: ${file}`);
const assigned = new Set();
for (const [name, files] of Object.entries(groups)) {
  groups[name] = files.map(base => {
    const file = `test/${base}.test.ts`;
    assert(!assigned.has(file), `Duplicate assignment: ${file}`);
    assigned.add(file);
    return file;
  });
}
for (const file of all) {
  if (!file.startsWith('test/track')) continue;
  const m = /^test\/track[123]\/(node|integration|layers|reliability|ipc|layout|interfaces)\/.+\.test\.ts$/.exec(file);
  assert(m, 'Unrouted track test: ' + file);
  if (m[1] === 'node') continue;
  assert(!assigned.has(file), 'Duplicate track test: ' + file);
  assigned.add(file);
  groups[m[1]].push(file);
}
groups.node = all.filter(file => !assigned.has(file));
assert.deepEqual(Object.values(groups).flat().sort(), all, 'Shards must partition Vitest discovery');
const files = groups[shard];
assert(files?.length, `Empty or unknown shard: ${shard}`);

// Vitest positional filters are substrings. Check the files that actually ran.
const dir = mkdtempSync(join(tmpdir(), 'caliper-tests-'));
try {
  const report = join(dir, 'vitest.json');
  execFileSync('pnpm', ['test', ...files, '--reporter=default', '--reporter=json', `--outputFile.json=${report}`],
    { stdio: 'inherit' });
  const result = JSON.parse(readFileSync(report, 'utf8'));
  assert.deepEqual(result.testResults.map(({ name }) => local(name)).sort(), files.sort());
  assert.equal(result.numPassedTests, result.numTotalTests, 'Every collected test must pass');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
