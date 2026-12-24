import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import {
  buildStrictSdkConsumerSource,
  collectModuleExportedTypeNames,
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
  rules: sdk.FINDING_RULES,
  extendedRules: sdk.EXTENDED_FINDING_RULES,
  guidelineKeys: Object.keys(sdk.GUIDELINE_CATALOG).sort(),
};
if (process.argv.includes('--capture')) {
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} else {
  // 1. Strict superset backwards-compatibility against frozen 0.8.1 public API
  const want081 = JSON.parse(readFileSync('test/fixtures/public-api-081.json', 'utf8'));
  for (const key of ['values', 'types']) {
    const missing = want081[key].filter((x) => !report[key].includes(x));
    assert.deepEqual(missing, [], 'missing 0.8.1 ' + key);
  }
  assert.deepEqual(report.rules, want081.rules, '0.8.1 FINDING_RULES must stay exact 42');
  assert.deepEqual(
    report.guidelineKeys,
    want081.guidelineKeys,
    '0.8.1 GUIDELINE_CATALOG keys must stay exact',
  );
  assert.equal(report.rules.length, 42);
  assert.deepEqual(Object.keys(sdk.RULE_CATALOG).sort(), [...report.rules].sort());

  // 2. Strict superset backwards-compatibility against frozen 0.8.3 public API
  const want083 = JSON.parse(readFileSync('test/fixtures/public-api-083.json', 'utf8'));
  for (const key of ['values', 'types']) {
    const missing = want083[key].filter((x) => !report[key].includes(x));
    assert.deepEqual(missing, [], 'missing 0.8.3 ' + key);
  }
  assert.deepEqual(
    report.extendedRules,
    want083.extendedRules,
    '0.8.3 EXTENDED_FINDING_RULES must stay exact 46',
  );
  assert.equal(report.extendedRules.length, 46);
  assert.deepEqual(Object.keys(sdk.EXTENDED_RULE_CATALOG).sort(), [...report.extendedRules].sort());

  // 3. Exact equality against 0.8.4 public API golden (catches any accidental leaks immediately)
  const want084 = JSON.parse(readFileSync('test/fixtures/public-api-084.json', 'utf8'));
  for (const key of ['values', 'types', 'rules', 'extendedRules', 'guidelineKeys']) {
    assert.deepEqual(report[key], want084[key], '0.8.4 ' + key);
  }

  // 4. Strict TypeScript consumer compile check for 0.8.1 legacy, 0.8.3 additive, and 0.8.4 additive signatures
  const tmp = mkdtempSync(join(tmpdir(), 'caliper-sdk-surface-'));
  try {
    symlinkSync(join(base, 'node_modules'), join(tmp, 'node_modules'));
    writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
    const distSpec = join(base, 'dist/index.js').replace(/\\/g, '/');
    writeFileSync(join(tmp, 'consumer.ts'), buildStrictSdkConsumerSource(distSpec));
    writeFileSync(
      join(tmp, 'tsconfig.json'),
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
    execFileSync(
      process.execPath,
      [join(base, 'node_modules/typescript/bin/tsc'), '-p', join(tmp, 'tsconfig.json')],
      { cwd: tmp, stdio: 'pipe' },
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
