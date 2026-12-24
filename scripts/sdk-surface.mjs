import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import {
  collectModuleExportedTypeNames,
  runStrictSdkConsumerTypecheck,
} from './lib/pack-env.mjs';

const base = process.cwd();
const collectTypes = (fileNames, options, entry) => {
  const program = ts.createProgram(fileNames, options);
  return collectModuleExportedTypeNames(ts, program, entry);
};
const cfg = ts.parseJsonConfigFileContent(
  ts.readConfigFile('tsconfig.json', ts.sys.readFile).config,
  ts.sys,
  base,
);
const srcTypes = collectTypes(cfg.fileNames, cfg.options, join(base, 'src/index.ts'));
const distEntry = join(base, 'dist/index.d.ts');
const distTypes = collectTypes(
  [distEntry],
  {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    skipLibCheck: true,
    noEmit: true,
  },
  distEntry,
);
assert.deepEqual(distTypes, srcTypes, 'dist/index.d.ts vs src/index.ts types');
const sdk = await import(pathToFileURL(join(base, 'dist/index.js')).href);
const report = {
  values: Object.keys(sdk).sort(),
  types: distTypes,
  coreRules: sdk.CORE_FINDING_RULES,
  extendedOnlyRules: sdk.EXTENDED_ONLY_FINDING_RULES,
  rules: sdk.FINDING_RULES,
  guidelineKeys: Object.keys(sdk.GUIDELINE_CATALOG).sort(),
};
if (process.argv.includes('--capture')) {
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} else {
  const want = JSON.parse(readFileSync('test/fixtures/public-api.json', 'utf8'));
  for (const key of ['values', 'types', 'coreRules', 'extendedOnlyRules', 'rules', 'guidelineKeys']) {
    assert.deepEqual(report[key], want[key], 'public-api ' + key);
  }
  assert.equal(report.coreRules.length, 42);
  assert.equal(report.extendedOnlyRules.length, 4);
  assert.equal(report.rules.length, 46);
  assert.deepEqual(Object.keys(sdk.RULE_CATALOG).sort(), [...report.rules].sort());

  // Strict TypeScript consumer compile check against unified v0.9.0 SDK surface
  const tmp = mkdtempSync(join(tmpdir(), 'caliper-sdk-surface-'));
  try {
    symlinkSync(join(base, 'node_modules'), join(tmp, 'node_modules'));
    writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
    const distSpec = join(base, 'dist/index.js').replace(/\\/g, '/');
    runStrictSdkConsumerTypecheck({
      consumerDir: tmp,
      repoRoot: base,
      moduleSpecifier: distSpec,
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
