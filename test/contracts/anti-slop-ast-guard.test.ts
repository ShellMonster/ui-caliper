import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
  SHARD_NAMES,
  TRACK_NODE_OVERRIDE_TEST_FILES,
  balanceChromiumShards,
  estimateWeightFromSource,
  isChromiumTestFile,
  partitionTestFiles,
} = shardWeights;

const {
  LEGACY_LINE_LIMIT_EXEMPT_TEST_FILES,
  LEGACY_NON_STRICT_TEST_FILES,
  MAX_NEW_TEST_LINES,
  QUALITY_RULES,
  auditSourceText,
  auditWorkspace,
  isLineLimitStrictDomain,
  isStrictTestDomain,
} = testQuality;

interface Violation { readonly rule: string; readonly file: string; readonly line: number; readonly message: string; }
interface ShardLoad { readonly fileCount: number; readonly testWeightSec: number; readonly overheadSec: number; readonly totalLoadSec: number; }
interface PartitionResult { readonly groups: Record<string, string[]>; readonly loads: Record<string, ShardLoad>; readonly fileWeights: Record<string, number>; }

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
    expect(Object.values(plan.groups).flat().sort()).toEqual(allFiles);
    for (const shard of SHARD_NAMES as readonly string[]) {
      expect(plan.groups[shard].length, `shard ${shard} must be non-empty`).toBeGreaterThan(0);
    }

    // 2) `node` shard is strictly Chromium-free
    for (const nodeFile of plan.groups.node) {
      expect(isChromiumTestFile(nodeFile), `${nodeFile} must not be Chromium`).toBe(false);
    }

    // 3) All Chromium test files are balanced across 6 shards (eliminating legacy 39 vs 1 skew)
    const chromiumLoads = (CHROMIUM_SHARDS as readonly string[]).map((s) => plan.loads[s]);
    const fileCounts = chromiumLoads.map((l) => l.fileCount);
    const totalBrowserFiles = fileCounts.reduce((sum, count) => sum + count, 0);
    const totalLoads = chromiumLoads.map((l) => l.totalLoadSec);
    expect(Math.max(...fileCounts)).toBeLessThanOrEqual(Math.ceil(totalBrowserFiles / 6) + 2);
    expect(Math.max(...fileCounts) - Math.min(...fileCounts)).toBeLessThanOrEqual(3);
    expect(Math.min(...fileCounts)).toBeGreaterThanOrEqual(8);
    expect(Math.max(...totalLoads) - Math.min(...totalLoads)).toBeLessThanOrEqual(6);

    // 4) Independent literal assertions + monotonic decreasing ratchets (never add exemptions; 0 ghost paths)
    expect(plan.loads.layers.overheadSec).toBe(20);
    expect(plan.loads.interfaces.overheadSec).toBe(7);
    expect(plan.loads.layers.testWeightSec).toBeLessThan(plan.loads.integration.testWeightSec);
    expect(plan.loads.interfaces.testWeightSec).toBeLessThan(plan.loads.integration.testWeightSec);
    expect(isChromiumTestFile('test/track3/ipc/standards-browser-vm.test.ts')).toBe(false);
    expect(plan.groups.node).toContain('test/track3/ipc/standards-browser-vm.test.ts');

    const weightKeys = Object.keys(LEGACY_CHROMIUM_WEIGHTS_SEC);
    expect(LEGACY_CHROMIUM_TEST_FILES.size).toBeLessThanOrEqual(51);
    expect(weightKeys.length).toBeLessThanOrEqual(68);
    expect(TRACK_NODE_OVERRIDE_TEST_FILES.size).toBeLessThanOrEqual(1);
    expect(LEGACY_NON_STRICT_TEST_FILES.size).toBeLessThanOrEqual(40);
    expect(LEGACY_LINE_LIMIT_EXEMPT_TEST_FILES.size).toBeLessThanOrEqual(33);

    const allTrackedPaths = [
      ...LEGACY_CHROMIUM_TEST_FILES,
      ...weightKeys,
      ...TRACK_NODE_OVERRIDE_TEST_FILES,
      ...LEGACY_NON_STRICT_TEST_FILES,
      ...LEGACY_LINE_LIMIT_EXEMPT_TEST_FILES,
    ];
    expect(allTrackedPaths.length).toBeGreaterThan(0);
    for (const relPath of allTrackedPaths) {
      expect(existsSync(join(REPO_ROOT, relPath)), `ghost path must be removed: ${relPath}`).toBe(true);
    }
    for (const p of LEGACY_LINE_LIMIT_EXEMPT_TEST_FILES as Set<string>) {
      expect(LEGACY_NON_STRICT_TEST_FILES.has(p), `disjoint legacy sets: ${p}`).toBe(false);
    }
    expect('LEGACY_NON_STRICT_TEST_FILES' in shardWeights).toBe(false);
  });

  it('decouples shard weight keys from AST strictness and enforces strict behavioral rules on graduated/line-exempt legacy files', () => {
    // Graduated clean files with static weights remain strictly audited even when present in LEGACY_CHROMIUM_WEIGHTS_SEC
    expect(Object.hasOwn(LEGACY_CHROMIUM_WEIGHTS_SEC, 'test/browser.integration.test.ts')).toBe(true);
    expect(isStrictTestDomain('test/browser.integration.test.ts')).toBe(true);
    expect(isLineLimitStrictDomain('test/browser.integration.test.ts')).toBe(true);
    // Deleted ghost paths stay strictly governed if ever recreated, and weight overrides never relax AST strictness
    const syntheticWeights = { ...LEGACY_CHROMIUM_WEIGHTS_SEC, 'test/layers.test.ts': 12 };
    expect(syntheticWeights['test/layers.test.ts']).toBe(12);
    expect(isStrictTestDomain('test/layers.test.ts')).toBe(true);
    const slop = `import { it, expect } from 'vitest';\nit('slop', async () => { await new Promise((r) => setTimeout(r, 10)); expect(1).toBe(1); });\n`;
    expect((auditSourceText(slop, 'test/browser.integration.test.ts') as Violation[]).map((v) => v.rule)).toContain('NO_HARD_SLEEP');
    // Line-limit-only legacy files waive 550 lines but STILL enforce behavioral AST rules
    const lineExempt = 'test/wave1-p0-regressions.test.ts';
    expect(LEGACY_LINE_LIMIT_EXEMPT_TEST_FILES.has(lineExempt)).toBe(true);
    expect(isStrictTestDomain(lineExempt)).toBe(true);
    expect(isLineLimitStrictDomain(lineExempt)).toBe(false);
    const longClean = `import { expect, it } from 'vitest';\nit('ok', () => { expect(1).toBe(1); });\n` + '// pad\n'.repeat(560);
    expect(auditSourceText(longClean, lineExempt)).toEqual([]);
    expect((auditSourceText(slop, lineExempt) as Violation[]).map((v) => v.rule)).toContain('NO_HARD_SLEEP');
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

    const heavyW = plan.fileWeights['test/matrix/l0-chromium-e2e/card-drift.chromium.test.ts'];
    const lightW = plan.fileWeights['test/optics-gt/freetype-coretext.chromium.test.ts'];
    expect(heavyW).toBeGreaterThan(lightW);
    expect(estimateWeightFromSource(sources['test/matrix/l0-chromium-e2e/card-drift.chromium.test.ts'])).toBe(heavyW);
  });

  it('produces byte-identical shard assignments regardless of permutation and rejects duplicate or unrouted paths', () => {
    const base = [...Object.keys(LEGACY_CHROMIUM_WEIGHTS_SEC)];
    const r1 = balanceChromiumShards(base);
    const r2 = balanceChromiumShards([...base].reverse());
    const r3 = balanceChromiumShards([...base.slice(17), ...base.slice(0, 17)]);
    expect(JSON.stringify(r1)).toBe(JSON.stringify(r2));
    expect(JSON.stringify(r1)).toBe(JSON.stringify(r3));

    // Reject duplicate files across exact, `./`, and Windows `\` path variants (kills MUT-8)
    expect(() => balanceChromiumShards(['test/a.chromium.test.ts', 'test/a.chromium.test.ts'])).toThrow(/Duplicate/);
    expect(() => balanceChromiumShards(['test/a.chromium.test.ts', './test/a.chromium.test.ts'])).toThrow(/Duplicate/);
    expect(() => balanceChromiumShards(['test/a.chromium.test.ts', 'test\\a.chromium.test.ts'])).toThrow(/Duplicate/);
    expect(() => partitionTestFiles(['test/a.test.ts', './test/a.test.ts'])).toThrow(/Duplicate/);
    expect(() => partitionTestFiles(['test/a.test.ts', 'test\\a.test.ts'])).toThrow(/Duplicate/);
    expect(() => partitionTestFiles(['test/track2/unknown-bucket/foo.test.ts'])).toThrow(/Unrouted track test/);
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
      name: '4. NO_HARD_SLEEP catches setTimeout, sleep(), timers/promises named/namespace/default imports, and self.setTimeout',
      file: 'test/contracts/bad-sleep.test.ts',
      expectedRule: 'NO_HARD_SLEEP',
      expectedMinCount: 6,
      code: `
import { setTimeout as delay } from 'node:timers/promises';
import * as tp from 'node:timers/promises';
import timersDefault from 'timers/promises';
import { expect, it } from 'vitest';
const sleep = async (_ms: number) => {};
it('sleeps repeatedly', async () => {
  await new Promise((r) => setTimeout(r, 50));
  await sleep(25);
  await delay(10);
  await tp.setTimeout(10);
  await timersDefault.setTimeout(10);
  self.setTimeout(() => {}, 10);
  expect(true).toBe(true);
});
`,
    },
    {
      name: '5. NO_CONDITIONAL_ASSERT catches if-without-else and empty else-if chain escapes',
      file: 'test/matrix/l0-spacing/bad-if-assert.test.ts',
      expectedRule: 'NO_CONDITIONAL_ASSERT',
      expectedMinCount: 3,
      code: `
import { expect, it } from 'vitest';
it('silently passes on empty findings', () => {
  const findings: Array<{ deltaPx: number }> = [];
  if (findings.length > 0) { expect(findings[0].deltaPx).toBe(4); }
});
it('escapes via empty else-if without else', () => {
  const findings: number[] = [];
  if (findings.length > 0) { expect(findings[0]).toBe(1); } else if (findings.length < 0) {}
});
it('escapes via empty middle else-if with trailing else', () => {
  const findings: number[] = [];
  if (findings.length > 0) { expect(findings[0]).toBe(1); }
  else if (findings.length === 0) {}
  else { expect(findings.length).toBeLessThan(0); }
});
`,
    },
    {
      name: '6. NO_CONDITIONAL_ASSERT catches short-circuit &&/||/??, unbalanced ternary ?:, loop-only, and .forEach() escapes',
      file: 'test/matrix/l0-spacing/bad-shortcircuit-foreach.test.ts',
      expectedRule: 'NO_CONDITIONAL_ASSERT',
      expectedMinCount: 5,
      code: `
import { expect, it } from 'vitest';
it('escapes via short-circuit and ternary', () => {
  const findings: number[] = [];
  findings.length > 0 && expect(findings[0]).toBe(1);
  findings.length === 0 || expect(findings[0]).toBe(2);
  findings.length > 0 ? expect(findings[0]).toBe(3) : undefined;
});
it('escapes via runtime loop', () => {
  const findings = (() => [] as Array<{ rule: string }>)();
  for (const f of findings) { expect(f.rule).toBe('element-overlap'); }
});
it('escapes via runtime forEach', () => {
  const findings: Array<{ rule: string }> = [];
  findings.forEach((f) => expect(f.rule).toBe('x'));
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
it('has zero assertions', () => { const sum = 1 + 2; void sum; });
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
      name: '10. NO_UNROUTED_CHROMIUM_LAUNCH catches playwright .launch(), browser-pool, launchScanBrowser, scanUrls, and startDevAndScan',
      file: 'test/matrix/l0-rails/unrouted-browser.test.ts',
      expectedRule: 'NO_UNROUTED_CHROMIUM_LAUNCH',
      expectedMinCount: 6,
      code: `
import { chromium } from 'playwright';
import { withSharedPage } from '../../kit/browser-pool/index.js';
import { launchScanBrowser, scanUrls as runScan } from '../../src/adapters/web/browser.js';
import * as browserAdapter from '../../src/adapters/web/browser.js';
import { startDevAndScan } from '../../src/adapters/web/dev-runner.js';
import { expect, it } from 'vitest';
it('launches browser inside node shard', async () => {
  const browser = await chromium.launch();
  await withSharedPage(async () => {});
  const scanBrowser = await launchScanBrowser();
  await runScan({ urls: ['http://127.0.0.1:4173'] });
  await browserAdapter.scanUrls({ urls: ['http://127.0.0.1:4173'] });
  await startDevAndScan({ command: 'npm run dev', port: 4173 });
  expect(typeof browser.close).toBe('function');
  expect(typeof scanBrowser.close).toBe('function');
});
`,
    },
    {
      name: '11. Vitest import aliases (it as t, describe as d, * as v) are caught by NO_SKIP_OR_ONLY and NO_HOLLOW_TEST',
      file: 'test/matrix/l0-rails/aliased-vitest.test.ts',
      expectedRule: 'NO_SKIP_OR_ONLY',
      expectedMinCount: 3,
      code: `
import { describe as d, expect as exp, it as t } from 'vitest';
import * as v from 'vitest';
d.skip('aliased skipped suite', () => {
  t.skip('aliased skipped test', () => { exp(1).toBe(1); });
  v.it.only('ns focused test', () => { exp(1).toBe(1); });
});
`,
    },
    {
      name: '12. Aliased Vitest callback and expect.soft weak/optional-chain assertions are still enforced',
      file: 'test/matrix/l0-rails/aliased-soft-hollow.test.ts',
      expectedRule: 'NO_HOLLOW_TEST',
      expectedMinCount: 2,
      code: `
import { expect as exp, it as t } from 'vitest';
t('aliased empty test', () => { const n = 1; void n; });
t('expect.soft weak-only test', () => {
  const res = { ok: true };
  exp.soft(res).toBeDefined();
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

  it('enforces independent 550/551 knife-edge line cap and zero-new-exemption strictness on brand-new *.test.ts / *.integration.test.ts', () => {
    expect(MAX_NEW_TEST_LINES).toBe(550);
    const header = `import { expect, it } from 'vitest';\nit('ok', () => { expect(1).toBe(1); });\n`;
    const padTo = (n: number): string => header + '// pad\n'.repeat(n - 2);

    // Independent literals 550 vs 551 (kills MUT-1a: MAX_NEW_TEST_LINES 550 -> 551)
    expect(auditSourceText(padTo(550), 'test/matrix/l0-rails/at-limit.test.ts')).toEqual([]);
    const overTest = auditSourceText(padTo(551), 'test/matrix/l0-rails/over-limit.test.ts') as Violation[];
    expect(overTest).toHaveLength(1);
    expect(overTest[0]).toMatchObject({
      rule: 'NEW_TEST_MAX_550_LINES',
      file: 'test/matrix/l0-rails/over-limit.test.ts',
      line: 551,
    });

    expect(auditSourceText('// pad\n'.repeat(550), 'evaluation/real-corpus/ok.ts')).toEqual([]);
    const corpusOver = auditSourceText('// pad\n'.repeat(551), 'evaluation/real-corpus/over.ts') as Violation[];
    expect(corpusOver).toHaveLength(1);
    expect(corpusOver[0]).toMatchObject({
      rule: 'NEW_TEST_MAX_550_LINES',
      file: 'evaluation/real-corpus/over.ts',
      line: 551,
    });

    // B-3: Any brand-new root *.test.ts or *.integration.test.ts outside frozen 156 legacy set gets ALL strict rules
    const slop =
      `import { it, expect } from 'vitest';\n` +
      `it('slop', async () => {\n` +
      `  await new Promise((r) => setTimeout(r, 100));\n` +
      `  const arr: number[] = [];\n` +
      `  if (arr.length > 0) expect(arr[0]).toBe(1);\n` +
      `});\n` +
      `it('empty', () => {});\n` +
      '// pad\n'.repeat(550);

    for (const newPath of ['test/foo.integration.test.ts', 'test/brand-new.test.ts']) {
      const rules = new Set((auditSourceText(slop, newPath) as Violation[]).map((v) => v.rule));
      expect(rules.has('NO_HARD_SLEEP'), newPath).toBe(true);
      expect(rules.has('NO_CONDITIONAL_ASSERT'), newPath).toBe(true);
      expect(rules.has('NO_HOLLOW_TEST'), newPath).toBe(true);
      expect(rules.has('NEW_TEST_MAX_550_LINES'), newPath).toBe(true);
    }
  });

  it('produces zero false positives on it.each, fail-fast throws, expect.soft, mocked/rejected scanUrls, and *.chromium.test.ts', () => {
    const cleanNodeTest = `
import type { Page } from 'playwright';
import { describe, expect as exp, it as t } from 'vitest';
import { scanUrls } from '../../src/adapters/web/browser.js';
import { expectCleanWithExecutionProof, expectFindingContract } from '../kit/contracts/index.js';

describe('valid contract suite', () => {
  t.each([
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

  t('allows type-only playwright, expect.soft, rejected scanUrls validation, and static non-empty forEach', async () => {
    const maybePage: Page | null = null;
    exp.soft(maybePage).toBeNull();
    await exp(scanUrls({ urls: [] })).rejects.toThrow(/at least one/i);
    (['a', 'b'] as const).forEach((x) => exp(x.length).toBe(1));
  });
});
`;
    expect(auditSourceText(cleanNodeTest, 'test/matrix/l0-rails/valid-suite.test.ts')).toEqual([]);
    const optChainSoft = `import { expect, it } from 'vitest';\nit('bad soft', () => { const f: { x: number } | undefined = undefined; expect.soft(f?.x).not.toBe(0); });\n`;
    expect((auditSourceText(optChainSoft, 'test/matrix/l0-rails/bad-soft-opt.test.ts') as Violation[]).map((v) => v.rule)).toContain('NO_CONDITIONAL_ASSERT');

    const cleanChromiumTest = `import { chromium } from 'playwright';
import { withSharedPage } from '../../kit/browser-pool/index.js';
import { expect, it } from 'vitest';
it('runs in Chromium shard without triggering NO_UNROUTED_CHROMIUM_LAUNCH', async () => {
  const b = await chromium.launch(); await withSharedPage(async () => {}); expect(typeof b.close).toBe('function'); await b.close();
});\n`;
    expect(auditSourceText(cleanChromiumTest, 'test/matrix/l0-chromium-e2e/valid-browser.chromium.test.ts')).toEqual([]);
  });

  it('audits real workspace with 0 violations and exits 1 on violating temp workspace even when invoked via symlink', () => {
    expect(QUALITY_RULES).toHaveLength(7);
    const realReport = auditWorkspace(REPO_ROOT) as { filesScanned: number; violations: Violation[] };
    expect(realReport.filesScanned).toBeGreaterThanOrEqual(200);
    expect(realReport.violations).toEqual([]);

    const tmp = mkdtempSync(join(tmpdir(), 'caliper-ast-guard-'));
    try {
      mkdirSync(join(tmp, 'test/contracts'), { recursive: true });
      writeFileSync(join(tmp, 'test/contracts/broken.test.ts'), `import { expect, it } from 'vitest';\nit.skip('bad', () => { expect(1).toBe(1); });\n`);
      const symlinkScript = join(tmp, 'check-test-quality-link.mjs');
      symlinkSync(QUALITY_SCRIPT, symlinkScript);
      for (const entryPath of [QUALITY_SCRIPT, symlinkScript]) {
        let exitCode = 0;
        let combinedOutput = '';
        try {
          execFileSync(process.execPath, [entryPath, '--root', tmp], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (err) {
          const e = err as { status?: number; stdout?: string; stderr?: string };
          exitCode = e.status ?? 1;
          combinedOutput = `${e.stdout ?? ''}\n${e.stderr ?? ''}`;
        }
        expect(exitCode, `entry=${entryPath}`).toBe(1);
        expect(combinedOutput, `entry=${entryPath}`).toContain('test/contracts/broken.test.ts:2');
        expect(combinedOutput, `entry=${entryPath}`).toContain('[NO_SKIP_OR_ONLY]');
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);
});
