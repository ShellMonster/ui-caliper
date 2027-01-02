import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- pure Node ESM CI sharding library without .d.ts
import * as shardWeights from '../../scripts/lib/shard-weights.mjs';
// @ts-expect-error -- pure Node ESM AST quality guard without .d.ts
import * as testQuality from '../../scripts/check-test-quality.mjs';

const {
  CHROMIUM_SHARDS,
  LEGACY_CHROMIUM_TEST_FILES,
  LEGACY_CHROMIUM_WEIGHTS_SEC,
  SHARD_BASE_OVERHEAD_SEC,
  SHARD_NAMES,
  balanceChromiumShards,
  estimateWeightFromSource,
  isChromiumTestFile,
  partitionTestFiles,
} = shardWeights;

const { MAX_NEW_TEST_LINES, QUALITY_RULES, auditSourceText, auditWorkspace } = testQuality;

interface Violation {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

interface ShardLoad {
  readonly fileCount: number;
  readonly testWeightSec: number;
  readonly overheadSec: number;
  readonly totalLoadSec: number;
}

interface PartitionResult {
  readonly groups: Record<string, string[]>;
  readonly loads: Record<string, ShardLoad>;
  readonly fileWeights: Record<string, number>;
}

const REPO_ROOT = resolve(__dirname, '../..');
const QUALITY_SCRIPT = join(REPO_ROOT, 'scripts/check-test-quality.mjs');

function discoverRealTestFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
        out.push(relative(REPO_ROOT, full).split(sep).join('/'));
      }
    }
  };
  walk(join(REPO_ROOT, 'test'));
  return out.sort();
}

describe('W2-4.A Deterministic LPT CI Shard Balancing (scripts/lib/shard-weights.mjs)', () => {
  it('partitions all discovered repo test files completely with zero duplicates, zero drops, and balanced wall-clock loads', () => {
    const allFiles = discoverRealTestFiles();
    expect(allFiles.length).toBeGreaterThanOrEqual(180);

    const plan = partitionTestFiles(allFiles, { rootDir: REPO_ROOT }) as PartitionResult;
    expect(Object.keys(plan.groups)).toEqual([...SHARD_NAMES]);

    // 1) Exact partition invariant: flat sorted union === allFiles, every shard non-empty
    const flat = Object.values(plan.groups).flat().sort();
    expect(flat).toEqual(allFiles);
    for (const shard of SHARD_NAMES as readonly string[]) {
      expect(plan.groups[shard].length, `shard ${shard} must be non-empty`).toBeGreaterThan(0);
    }

    // 2) `node` shard is strictly Chromium-free
    for (const nodeFile of plan.groups.node) {
      expect(isChromiumTestFile(nodeFile), `${nodeFile} must not be Chromium`).toBe(false);
    }

    // 3) All 69 existing Chromium files are balanced across 6 shards (eliminating legacy 39 vs 1 skew)
    const chromiumLoads = (CHROMIUM_SHARDS as readonly string[]).map((s) => plan.loads[s]);
    const fileCounts = chromiumLoads.map((l) => l.fileCount);
    const totalLoads = chromiumLoads.map((l) => l.totalLoadSec);
    expect(Math.max(...fileCounts)).toBeLessThanOrEqual(15);
    expect(Math.min(...fileCounts)).toBeGreaterThanOrEqual(8);
    expect(Math.max(...totalLoads) - Math.min(...totalLoads)).toBeLessThanOrEqual(6);

    // 4) `layers` (+20s evaluation) and `interfaces` (+7s smoke) have pre-deducted overhead
    expect(plan.loads.layers.overheadSec).toBe(SHARD_BASE_OVERHEAD_SEC.layers);
    expect(plan.loads.interfaces.overheadSec).toBe(SHARD_BASE_OVERHEAD_SEC.interfaces);
    expect(plan.loads.layers.testWeightSec).toBeLessThan(plan.loads.integration.testWeightSec);
    expect(plan.loads.interfaces.testWeightSec).toBeLessThan(plan.loads.integration.testWeightSec);
    expect(LEGACY_CHROMIUM_TEST_FILES.size).toBe(51);
    expect(Object.keys(LEGACY_CHROMIUM_WEIGHTS_SEC).length).toBe(69);
  });

  it('auto-routes future unmerged W2-1/W2-2 *.chromium.test.ts and *.integration.test.ts files without hardcoding filenames', () => {
    const syntheticAll = [
      ...Object.keys(LEGACY_CHROMIUM_WEIGHTS_SEC),
      'test/matrix/l0-chromium-e2e/card-drift.chromium.test.ts',
      'test/optics-gt/freetype-coretext.chromium.test.ts',
      'test/matrix/l2-specs-tokens/dtcg-live.integration.test.ts',
      'test/contracts/offline-replay.test.ts',
      'test/matrix/l0-rails/pure-node.test.ts',
    ];
    const sources: Record<string, string> = {
      'test/matrix/l0-chromium-e2e/card-drift.chromium.test.ts':
        `import { it, expect } from 'vitest';\n` +
        `it.each([1, 2, 3, 4, 5, 6])('case %i', (n) => { expect(n).toBeGreaterThan(0); });\n`.repeat(3),
      'test/optics-gt/freetype-coretext.chromium.test.ts':
        `import { it, expect } from 'vitest';\nit('single', () => { expect(1).toBe(1); });\n`,
      'test/matrix/l2-specs-tokens/dtcg-live.integration.test.ts':
        `import { it, expect } from 'vitest';\nit('a', () => { expect(1).toBe(1); });\nit('b', () => { expect(2).toBe(2); });\n`,
    };

    const plan = partitionTestFiles(syntheticAll, { sourceOverrides: sources }) as PartitionResult;
    const chromiumAssigned = new Set((CHROMIUM_SHARDS as readonly string[]).flatMap((s) => plan.groups[s]));

    expect(chromiumAssigned.has('test/matrix/l0-chromium-e2e/card-drift.chromium.test.ts')).toBe(true);
    expect(chromiumAssigned.has('test/optics-gt/freetype-coretext.chromium.test.ts')).toBe(true);
    expect(chromiumAssigned.has('test/matrix/l2-specs-tokens/dtcg-live.integration.test.ts')).toBe(true);
    expect(plan.groups.node).toEqual([
      'test/contracts/offline-replay.test.ts',
      'test/matrix/l0-rails/pure-node.test.ts',
    ]);

    // Higher test registration density yields strictly higher deterministic AST weight
    const heavyW = plan.fileWeights['test/matrix/l0-chromium-e2e/card-drift.chromium.test.ts'];
    const lightW = plan.fileWeights['test/optics-gt/freetype-coretext.chromium.test.ts'];
    expect(heavyW).toBeGreaterThan(lightW);
    expect(estimateWeightFromSource(sources['test/matrix/l0-chromium-e2e/card-drift.chromium.test.ts'])).toBe(heavyW);
  });

  it('produces byte-identical shard assignments regardless of input permutation and rejects unrouted track paths', () => {
    const base = [...Object.keys(LEGACY_CHROMIUM_WEIGHTS_SEC)];
    const reversed = [...base].reverse();
    const rotated = [...base.slice(17), ...base.slice(0, 17)];

    const r1 = balanceChromiumShards(base);
    const r2 = balanceChromiumShards(reversed);
    const r3 = balanceChromiumShards(rotated);

    expect(JSON.stringify(r1)).toBe(JSON.stringify(r2));
    expect(JSON.stringify(r1)).toBe(JSON.stringify(r3));

    expect(() =>
      partitionTestFiles(['test/track2/unknown-bucket/foo.test.ts']),
    ).toThrow(/Unrouted track test/);
  });
});

describe('W2-4.C Anti-Slop AST Test Quality Guard (scripts/check-test-quality.mjs)', () => {
  it.each([
    {
      name: '1. NO_SKIP_OR_ONLY catches it.skip, describe.skip, and it.skip.each',
      file: 'test/matrix/l0-rails/bad-skip.test.ts',
      expectedRule: 'NO_SKIP_OR_ONLY',
      expectedMinCount: 3,
      code: `
import { describe, expect, it } from 'vitest';
describe.skip('skipped suite', () => {
  it.skip('skipped test', () => { expect(1).toBe(1); });
  it.skip.each([1, 2])('skipped each %i', (n) => { expect(n).toBeGreaterThan(0); });
});
`,
    },
    {
      name: '2. NO_SKIP_OR_ONLY catches test.only, it.todo, and non-whitelisted it.runIf',
      file: 'test/contracts/bad-only-todo.test.ts',
      expectedRule: 'NO_SKIP_OR_ONLY',
      expectedMinCount: 3,
      code: `
import { expect, it, test } from 'vitest';
test.only('focused test', () => { expect(1).toBe(1); });
it.todo('unfinished test');
it.runIf(process.platform !== 'win32')('unlisted runIf', () => { expect(1).toBe(1); });
`,
    },
    {
      name: '3. NO_HARD_SLEEP catches page.waitForTimeout',
      file: 'test/matrix/l0-dom-layers/bad-wait.chromium.test.ts',
      expectedRule: 'NO_HARD_SLEEP',
      expectedMinCount: 1,
      code: `
import { expect, it } from 'vitest';
it('waits blindly', async () => {
  const page = { waitForTimeout: async (_ms: number) => {} };
  await page.waitForTimeout(250);
  expect(1 + 1).toBe(2);
});
`,
    },
    {
      name: '4. NO_HARD_SLEEP catches new Promise(setTimeout), custom sleep(), and timers/promises alias',
      file: 'test/contracts/bad-sleep.test.ts',
      expectedRule: 'NO_HARD_SLEEP',
      expectedMinCount: 3,
      code: `
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it } from 'vitest';
const sleep = async (_ms: number) => {};
it('sleeps repeatedly', async () => {
  await new Promise((r) => setTimeout(r, 50));
  await sleep(25);
  await delay(10);
  expect(true).toBe(true);
});
`,
    },
    {
      name: '5. NO_CONDITIONAL_ASSERT catches if (findings.length > 0) { expect(...) } silent skip',
      file: 'test/matrix/l0-spacing/bad-if-assert.test.ts',
      expectedRule: 'NO_CONDITIONAL_ASSERT',
      expectedMinCount: 1,
      code: `
import { expect, it } from 'vitest';
it('silently passes when findings is empty', () => {
  const findings: Array<{ deltaPx: number }> = [];
  if (findings.length > 0) {
    expect(findings[0].deltaPx).toBe(4);
  }
});
`,
    },
    {
      name: '6. NO_CONDITIONAL_ASSERT catches loop-only assertions over runtime findings array',
      file: 'test/matrix/l0-spacing/bad-loop-assert.test.ts',
      expectedRule: 'NO_CONDITIONAL_ASSERT',
      expectedMinCount: 1,
      code: `
import { expect, it } from 'vitest';
it('passes with zero checks when runtime array is empty', () => {
  const findings = (() => [] as Array<{ rule: string }>)();
  for (const f of findings) {
    expect(f.rule).toBe('element-overlap');
  }
});
`,
    },
    {
      name: '7. NO_CONDITIONAL_ASSERT catches expect(x?.prop).not.toBe(...) and .not.toEqual(...) optional-chain pseudo-negatives',
      file: 'test/matrix/l0-optical/bad-optchain-neg.test.ts',
      expectedRule: 'NO_CONDITIONAL_ASSERT',
      expectedMinCount: 2,
      code: `
import { expect, it } from 'vitest';
it('vacuously passes when finding is undefined', () => {
  const finding: { deltaPx: number; rule: string } | undefined = undefined;
  expect(finding?.deltaPx).not.toBe(0);
  expect(finding?.rule).not.toEqual('low-contrast-text');
});
`,
    },
    {
      name: '8. NO_HOLLOW_TEST catches zero-assertion callback and weak existence-only assertions',
      file: 'test/contracts/bad-hollow.test.ts',
      expectedRule: 'NO_HOLLOW_TEST',
      expectedMinCount: 2,
      code: `
import { expect, it } from 'vitest';
it('has zero assertions', () => {
  const sum = 1 + 2;
  void sum;
});
it('only asserts existence', () => {
  const res = { items: [] as number[] };
  expect(res).toBeDefined();
  expect(res).toBeTruthy();
  expect(res).not.toBeNull();
  expect(Array.isArray(res.items)).toBe(true);
});
`,
    },
    {
      name: '9. NO_LARGE_SNAPSHOT catches toMatchSnapshot and toMatchInlineSnapshot',
      file: 'test/matrix/l1-guidelines/bad-snapshot.test.ts',
      expectedRule: 'NO_LARGE_SNAPSHOT',
      expectedMinCount: 2,
      code: `
import { expect, it } from 'vitest';
it('uses brittle snapshots', () => {
  expect({ a: 1 }).toMatchSnapshot();
  expect({ b: 2 }).toMatchInlineSnapshot('"{}"');
});
`,
    },
    {
      name: '10. NO_UNROUTED_CHROMIUM_LAUNCH catches playwright .launch() and browser-pool imports in node-routed tests',
      file: 'test/matrix/l0-rails/unrouted-browser.test.ts',
      expectedRule: 'NO_UNROUTED_CHROMIUM_LAUNCH',
      expectedMinCount: 2,
      code: `
import { chromium } from 'playwright';
import { withSharedPage } from '../../kit/browser-pool/index.js';
import { expect, it } from 'vitest';
it('launches browser inside node shard', async () => {
  const browser = await chromium.launch();
  await withSharedPage(async () => {});
  expect(browser).toBeDefined();
  expect(typeof browser.close).toBe('function');
});
`,
    },
  ])('accurately intercepts anti-slop pattern: $name', ({ file, expectedRule, expectedMinCount, code }) => {
    const hits = auditSourceText(code, file) as Violation[];
    const matching = hits.filter((v) => v.rule === expectedRule);
    expect(matching.length).toBeGreaterThanOrEqual(expectedMinCount);
    for (const v of matching) {
      expect(v.file).toBe(file);
      expect(v.line).toBeGreaterThan(0);
      expect(v.message.length).toBeGreaterThan(10);
    }
  });

  it('enforces NEW_TEST_MAX_550_LINES knife-edge boundary (550 passes, 551 fails) across new domains and evaluation/real-corpus', () => {
    const header = `import { expect, it } from 'vitest';\nit('ok', () => { expect(1).toBe(1); });\n`;
    const padTo = (targetLines: number): string => {
      const baseLines = 2;
      return header + '// pad\n'.repeat(targetLines - baseLines);
    };

    const atLimit = auditSourceText(padTo(MAX_NEW_TEST_LINES), 'test/matrix/l0-rails/at-limit.test.ts') as Violation[];
    expect(atLimit).toEqual([]);

    const overLimit = auditSourceText(
      padTo(MAX_NEW_TEST_LINES + 1),
      'test/matrix/l0-rails/over-limit.test.ts',
    ) as Violation[];
    expect(overLimit).toHaveLength(1);
    expect(overLimit[0]).toMatchObject({
      rule: 'NEW_TEST_MAX_550_LINES',
      file: 'test/matrix/l0-rails/over-limit.test.ts',
      line: MAX_NEW_TEST_LINES + 1,
    });

    const corpusOver = auditSourceText(
      '// pad\n'.repeat(MAX_NEW_TEST_LINES + 5),
      'evaluation/real-corpus/manifest.ts',
    ) as Violation[];
    expect(corpusOver).toHaveLength(1);
    expect(corpusOver[0].rule).toBe('NEW_TEST_MAX_550_LINES');
  });

  it('produces zero false positives on legitimate it.each, fail-fast throw guards, contract helpers, and *.chromium.test.ts', () => {
    const cleanNodeTest = `
import type { Page } from 'playwright';
import { describe, expect, it } from 'vitest';
import { expectCleanWithExecutionProof, expectFindingContract } from '../kit/contracts/index.js';

describe('valid contract suite', () => {
  it.each([
    { dx: 1.5, expectHit: false },
    { dx: 4.0, expectHit: true },
  ])('knife-edge dx=$dx', ({ dx, expectHit }) => {
    const res = { ok: true as const, findings: expectHit ? [{ rule: 'x-rail-left-drift', deltaPx: dx }] : [] };
    if (!res.ok) throw new Error('unexpected failure');
    if (expectHit) {
      expectFindingContract(res.findings, { rule: 'x-rail-left-drift', deltaPx: dx });
    } else {
      expectCleanWithExecutionProof(res, { expectedTargets: ['a'] });
    }
  });

  it('allows type-only playwright references in node tests', () => {
    const maybePage: Page | null = null;
    expect(maybePage).toBeNull();
  });
});
`;
    expect(auditSourceText(cleanNodeTest, 'test/matrix/l0-rails/valid-suite.test.ts')).toEqual([]);

    const cleanChromiumTest = `
import { chromium } from 'playwright';
import { withSharedPage } from '../../kit/browser-pool/index.js';
import { expect, it } from 'vitest';

it('runs in Chromium shard without triggering NO_UNROUTED_CHROMIUM_LAUNCH', async () => {
  const b = await chromium.launch();
  await withSharedPage(async () => {});
  expect(typeof b.close).toBe('function');
  await b.close();
});
`;
    expect(
      auditSourceText(cleanChromiumTest, 'test/matrix/l0-chromium-e2e/valid-browser.chromium.test.ts'),
    ).toEqual([]);
  });

  it('audits a temp workspace via CLI returning exit 1 on violations and passes with 0 violations on the real repo', () => {
    expect(QUALITY_RULES).toHaveLength(7);

    // 1) Real workspace must pass cleanly with zero violations
    const realReport = auditWorkspace(REPO_ROOT) as { filesScanned: number; violations: Violation[] };
    expect(realReport.filesScanned).toBeGreaterThanOrEqual(200);
    expect(realReport.violations).toEqual([]);

    // 2) Temp workspace with deliberate violation must exit non-zero and report file:line + rule code
    const tmp = mkdtempSync(join(tmpdir(), 'caliper-ast-guard-'));
    try {
      mkdirSync(join(tmp, 'test/contracts'), { recursive: true });
      writeFileSync(
        join(tmp, 'test/contracts/broken.test.ts'),
        `import { expect, it } from 'vitest';\nit.skip('bad', () => { expect(1).toBe(1); });\n`,
      );
      let exitCode = 0;
      let combinedOutput = '';
      try {
        execFileSync(process.execPath, [QUALITY_SCRIPT, '--root', tmp], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        const e = err as { status?: number; stdout?: string; stderr?: string };
        exitCode = e.status ?? 1;
        combinedOutput = `${e.stdout ?? ''}\n${e.stderr ?? ''}`;
      }
      expect(exitCode).toBe(1);
      expect(combinedOutput).toContain('test/contracts/broken.test.ts:2');
      expect(combinedOutput).toContain('[NO_SKIP_OR_ONLY]');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);
});
