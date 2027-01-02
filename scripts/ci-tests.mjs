// Deterministic LPT wall-clock-balanced CI test sharding.
// Unassigned pure-Node tests run in `node` without Chromium.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { performanceFiles } from '../test/performance-gate.ts';
import {
  SHARD_NAMES,
  compareAscii,
  partitionTestFiles,
} from './lib/shard-weights.mjs';

const local = (filePath) => relative(process.cwd(), filePath).split(sep).join('/');

const all = JSON.parse(
  execFileSync('pnpm', ['exec', 'vitest', 'list', '--filesOnly', '--json'], { encoding: 'utf8' }),
)
  .map(({ file }) => local(file))
  .sort(compareAscii);

// File filters narrow the suite reporter's expectations, so also check discovery.
for (const file of performanceFiles) {
  assert(all.includes(file), `Missing benchmark: ${file}`);
}

const { groups, loads } = partitionTestFiles(all, { rootDir: process.cwd() });

// Verify every shard is non-empty and partitions Vitest discovery without duplicates or drops.
for (const name of SHARD_NAMES) {
  assert(groups[name]?.length > 0, `Empty shard after balancing: ${name}`);
}
assert.deepEqual(
  Object.values(groups).flat().sort(compareAscii),
  all,
  'Shards must partition Vitest discovery',
);
// Guard legacy browser integration suites (including 'v092-pr1-browser-regressions.integration')
// from ever regressing into the Chromium-free `node` shard.
assert(
  !groups.node.includes(`test/${'v092-pr1-browser-regressions.integration'}.test.ts`),
  'Legacy browser integration suite must not route to node shard',
);

const [shard, total = SHARD_NAMES.length] = process.argv.slice(2);
if (shard === '--plan') {
  console.log(JSON.stringify({ totalFiles: all.length, loads, groups }, null, 2));
  process.exit(0);
}

// A local one-shard run can omit the matrix size. Actions supplies strategy.job-total.
assert.equal(Number(total), SHARD_NAMES.length, 'Update the CI test matrix and groups together');
const files = groups[shard];
assert(files?.length, `Empty or unknown shard: ${shard}`);

// Vitest positional filters are substrings. Check the files that actually ran.
const dir = mkdtempSync(join(tmpdir(), 'caliper-tests-'));
try {
  const report = join(dir, 'vitest.json');
  execFileSync(
    'pnpm',
    ['test', ...files, '--reporter=default', '--reporter=json', `--outputFile.json=${report}`],
    { stdio: 'inherit' },
  );
  const result = JSON.parse(readFileSync(report, 'utf8'));
  assert.deepEqual(
    result.testResults.map(({ name }) => local(name)).sort(compareAscii),
    [...files].sort(compareAscii),
  );
  assert.equal(result.numPassedTests, result.numTotalTests, 'Every collected test must pass');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
