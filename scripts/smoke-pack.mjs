import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const distEntry = join(repoRoot, 'dist/index.js');
const distCli = join(repoRoot, 'dist/interfaces/cli.js');
assert(
  existsSync(distEntry) && existsSync(distCli),
  'dist/ must be built before running smoke-pack.mjs',
);

const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
const expectedVersion = pkg.version;
assert(
  typeof expectedVersion === 'string' && expectedVersion.length > 0,
  'invalid package.json version',
);
assert.deepEqual(Object.keys(pkg.dependencies ?? {}), ['playwright']);

const tmp = mkdtempSync(join(tmpdir(), 'caliper-smoke-pack-'));
const cleanEnv = {
  ...process.env,
  npm_config_update_notifier: 'false',
  npm_config_offline: 'true',
};
delete cleanEnv.NODE_OPTIONS;

const run = (cmd, args, cwd, input) =>
  execFileSync(cmd, [...args], {
    cwd,
    env: cleanEnv,
    encoding: 'utf8',
    input,
    maxBuffer: 16 * 1024 * 1024,
  });

function collectProdDepDirs(rootPkgDir) {
  const visited = new Map();
  const walk = (pkgDir, isRoot) => {
    const pkgJsonPath = join(pkgDir, 'package.json');
    const meta = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
    if (!isRoot) {
      if (visited.has(meta.name)) return;
      visited.set(meta.name, pkgDir);
    }
    const req = createRequire(pkgJsonPath);
    for (const depName of Object.keys(meta.dependencies ?? {})) {
      const depPkgJson = req.resolve(`${depName}/package.json`);
      walk(dirname(depPkgJson), false);
    }
  };
  walk(rootPkgDir, true);
  return visited;
}

try {
  const depsDir = join(tmp, 'deps');
  mkdirSync(depsDir, { recursive: true });

  // Pack installed production dependencies locally so consumer install is 100% offline.
  const prodDepDirs = collectProdDepDirs(repoRoot);
  const overrides = {};
  for (const [depName, depDir] of prodDepDirs) {
    const depPackRaw = run(
      'npm',
      ['pack', '--ignore-scripts', '--pack-destination', depsDir, '--json'],
      depDir,
    );
    const [depPack] = JSON.parse(depPackRaw);
    assert(depPack?.filename, `npm pack failed for production dependency ${depName}`);
    const depTgz = join(depsDir, depPack.filename);
    assert(existsSync(depTgz), `missing packed dependency tarball: ${depTgz}`);
    overrides[depName] = `file:${depTgz}`;
  }

  const manifestRaw = run(
    'npm',
    ['pack', '--ignore-scripts', '--pack-destination', tmp, '--json'],
    repoRoot,
  );
  const [packInfo] = JSON.parse(manifestRaw);
  assert(packInfo?.filename, 'npm pack did not return a tarball filename');
  const tgzPath = join(tmp, packInfo.filename);
  assert(existsSync(tgzPath), `packed tarball missing: ${tgzPath}`);

  const consumerDir = join(tmp, 'consumer');
  mkdirSync(consumerDir, { recursive: true });
  writeFileSync(
    join(consumerDir, 'package.json'),
    `${JSON.stringify(
      {
        name: 'caliper-test-consumer',
        private: true,
        type: 'module',
        overrides,
      },
      null,
      2,
    )}\n`,
  );

  run(
    'npm',
    ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev', tgzPath],
    consumerDir,
  );

  // Verify only production dependencies were installed (zero devDependencies leaked).
  assert(existsSync(join(consumerDir, 'node_modules/playwright')), 'playwright missing in consumer');
  assert(!existsSync(join(consumerDir, 'node_modules/esbuild')), 'esbuild leaked into prod install');
  assert(!existsSync(join(consumerDir, 'node_modules/typescript')), 'typescript leaked into prod install');
  assert(!existsSync(join(consumerDir, 'node_modules/vitest')), 'vitest leaked into prod install');

  const caliperBin = join(consumerDir, 'node_modules/.bin/caliper');
  const helpOut = run(caliperBin, ['--help'], consumerDir);
  assert(helpOut.includes('Usage:'), 'CLI --help output missing Usage:');

  const versionOut = run(caliperBin, ['--version'], consumerDir).trim();
  assert.equal(versionOut, expectedVersion, `CLI --version mismatch: ${versionOut}`);

  const doctorRaw = run(caliperBin, ['doctor', '--json'], consumerDir);
  const doctorJson = JSON.parse(doctorRaw);
  assert.equal(doctorJson.ok, true, `CLI doctor --json reported ok=${String(doctorJson.ok)}`);
  assert.equal(doctorJson.chromiumLaunchOk, true, 'CLI doctor Chromium launch failed');

  const runtimeCheckScript = `
import assert from 'node:assert/strict';
import * as sdk from 'ui-caliper';
import { createRequire } from 'node:module';

const { chromium } = createRequire(new URL('./node_modules/ui-caliper/dist/index.js', import.meta.url))('playwright');
assert.equal(sdk.FINDING_RULES.length, 42);

const rpc = async (method, params = {}) => sdk.handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method, params });
const init = await rpc('initialize', {
  protocolVersion: '2024-11-05',
  capabilities: {},
  clientInfo: { name: 'smoke', version: '1' },
});
assert.equal(init?.result?.protocolVersion, '2024-11-05');
assert.equal(init?.result?.serverInfo?.version, ${JSON.stringify(expectedVersion)});

const tools = (await rpc('tools/list')).result.tools.map((t) => t.name);
assert.deepEqual(tools, [
  'layout_probe_scan',
  'layout_probe_mobile_scan',
  'layout_probe_macos_scan',
  'layout_probe_doctor',
  'layout_probe_diff',
]);

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent('<button>OK</button>');
  const f = sdk.extractVisualAtomsInBrowser;
  assert.equal(Object.hasOwn(f, 'toString'), false);
  assert(String(f).includes('$caliperOut'), 'root export bypasses linker');
  const out = await page.evaluate(f, { returnJsonString: true });
  assert.equal(JSON.parse(out).atoms.length, 1);
} finally {
  await browser.close();
}
`;
  run(process.execPath, ['--input-type=module'], consumerDir, runtimeCheckScript);

  writeFileSync(
    join(consumerDir, 'consumer.ts'),
    [
      "import {",
      "  analyzeRailGrid,",
      "  buildOverlayDto,",
      "  extractVisualAtomsInBrowser,",
      "  mergeAdditionalFindings,",
      "  validateLayoutSpec,",
      "  type CaptureSnapshot,",
      "  type CoreAtomAnalysisInput,",
      "  type FindingRule,",
      "  type LayoutFinding,",
      "  type LayoutSpec,",
      "  type SpecViolation,",
      "} from 'ui-caliper';",
      "const g = analyzeRailGrid([], { width: 1024, height: 768 });",
      "const { guidelines, specViolations, specSkips } = g;",
      "void guidelines; void specViolations; void specSkips;",
      "analyzeRailGrid([], g.viewport, { guidelines: 'off' });",
      "analyzeRailGrid([], g.viewport, { maxAtoms: 1 }, { rawAtomCount: 2 });",
      "buildOverlayDto({ ...g, specSkips: [] });",
      "void mergeAdditionalFindings(g, []).guidelines;",
      "const extra: LayoutFinding[] = [];",
      "const merged = mergeAdditionalFindings({ ...g, findings: [] as const }, extra);",
      "const count: number = merged.findings.length;",
      "void count;",
      "// @ts-expect-error findings.length must be widened number, not literal 0",
      "const literalZero: 0 = merged.findings.length;",
      "void literalZero;",
      "const spec: LayoutSpec = { version: 1, rules: [] };",
      "validateLayoutSpec(spec);",
      "const ruleMap: Partial<Record<FindingRule, number>> = { 'x-rail-left-drift': 1 };",
      "void ruleMap;",
      "declare const v: SpecViolation;",
      "const s: number | undefined = v.measured.start;",
      "void s;",
      "type SnapDropped = NonNullable<NonNullable<NonNullable<CaptureSnapshot['stats']>['truncation']>['findings']>['droppedByRule'];",
      "type InputDropped = NonNullable<NonNullable<NonNullable<CoreAtomAnalysisInput['stats']>['truncation']>['findings']>['droppedByRule'];",
      "const snapRuleKey: FindingRule = '' as keyof NonNullable<SnapDropped>;",
      "const inputRuleKey: FindingRule = '' as keyof NonNullable<InputDropped>;",
      "void snapRuleKey; void inputRuleKey;",
      "const badSnapStats: CaptureSnapshot['stats'] = {",
      "  truncation: {",
      "    findings: {",
      "      limit: 80, attempted: 81, retained: 80,",
      "      // @ts-expect-error invalid FindingRule key must fail",
      "      droppedByRule: { 'invalid-rule-id': 1 },",
      "    },",
      "  },",
      "};",
      "const badInputStats: CoreAtomAnalysisInput['stats'] = {",
      "  truncation: {",
      "    findings: {",
      "      limit: 80, attempted: 81, retained: 80,",
      "      // @ts-expect-error invalid FindingRule key must fail",
      "      droppedByRule: { 'invalid-rule-id': 1 },",
      "    },",
      "  },",
      "};",
      "void badSnapStats; void badInputStats;",
      "const evalFn = extractVisualAtomsInBrowser;",
      "void evalFn;",
      "",
    ].join('\n'),
  );
  writeFileSync(
    join(consumerDir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
      },
      files: ['consumer.ts'],
    }),
  );
  run(
    process.execPath,
    [join(repoRoot, 'node_modules/typescript/bin/tsc'), '-p', join(consumerDir, 'tsconfig.json')],
    consumerDir,
  );

  console.log(`smoke-pack OK (offline): ${packInfo.filename} (version ${expectedVersion})`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
