import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import { extractVisualAtomsInBrowser as browserEntry } from '../../../src/index.js';
import {
  makeFrozenActionFixture,
  makeFrozenBreakFixture,
  makeFrozenCoverFixture,
  makeFrozenPinFixture,
  makeFrozenPlotFixture,
} from '../../support/step-b-fixtures.js';

const REPO_ROOT = resolve(__dirname, '../../..');

function makeSyntheticAtom(id: string, testId?: string): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${id}"`,
    selector: `#${id}`,
    ...(testId ? { testId } : {}),
    regionId: 'main',
    ancestorAtomIds: [],
    rect: {
      left: 20,
      top: 20,
      right: 120,
      bottom: 56,
      width: 100,
      height: 36,
      midX: 70,
      midY: 38,
    },
  };
}

describe('Architecture Guards — browser linker, dist checks, and SDK surface', () => {
  it('requires a real browser callable in Vitest, not a toString disguise', () => {
    const f = browserEntry;
    const text = Function.prototype.toString.call(f);
    expect(Object.hasOwn(f, 'toString')).toBe(false);
    expect(String(f)).toBe(text);
    const run = (arg: string, env: object) =>
      runInNewContext('(' + text + ')(' + arg + ')', env, {
        timeout: 1500,
        contextCodeGeneration: { strings: false, wasm: false },
      });
    expect(typeof runInNewContext('(' + text + ')', Object.create(null))).toBe('function');
    const env = {
      performance: { now: () => 1 },
      window: { innerWidth: 1024, innerHeight: 768, getComputedStyle: () => ({}) },
      document: { documentElement: {}, body: {}, querySelector: () => null },
    };
    expect(JSON.parse(run('{rootSelector:"#missing",returnJsonString:true}', env)).atoms).toEqual([]);
    expect(runInNewContext('(function f(o){return leaked(o)})', {})).toBeTypeOf('function');
    expect(() => runInNewContext('(function f(o){return leaked(o)})({})', {})).toThrow(/leaked/);
  });

  it('verifies all 10 browser programs link cleanly and match check-product when dist is built', () => {
    const linker = createRequire(import.meta.url)(join(REPO_ROOT, 'scripts/link-browser.cjs')) as {
      names: readonly string[];
      link: (name: string) => { source: string; map: string };
    };
    expect(linker.names).toHaveLength(10);
    for (const name of linker.names) {
      const { source } = linker.link(name);
      const fn = runInNewContext('(' + source + ')', Object.create(null), {
        timeout: 1500,
        contextCodeGeneration: { strings: false, wasm: false },
      });
      expect(typeof fn).toBe('function');
      expect(Function.prototype.toString.call(fn)).toBe(source);
    }
    if (existsSync(join(REPO_ROOT, 'dist/adapters/web/programs/extractVisualAtomsInBrowser.js'))) {
      execFileSync(process.execPath, [join(REPO_ROOT, 'scripts/check-product.mjs')], {
        cwd: REPO_ROOT,
        stdio: 'pipe',
      });
    }
  }, 20_000);

  it('rejects a stale linked program source map in scripts/check-product.mjs', () => {
    const distDir = join(REPO_ROOT, 'dist');
    if (!existsSync(distDir)) {
      expect(existsSync(join(REPO_ROOT, 'scripts/check-product.mjs'))).toBe(true);
    } else {
      const tmpRoot = mkdtempSync(join(tmpdir(), 'caliper-stale-map-'));
      try {
        for (const entry of ['src', 'scripts', 'node_modules', 'package.json', 'LICENSE', 'README.md', 'README.zh-CN.md']) {
          const srcEntry = join(REPO_ROOT, entry);
          if (existsSync(srcEntry)) symlinkSync(srcEntry, join(tmpRoot, entry));
        }
        cpSync(distDir, join(tmpRoot, 'dist'), { recursive: true });
        writeFileSync(
          join(tmpRoot, 'dist/adapters/web/programs/extractVisualAtomsInBrowser.js.map'),
          '{"version":3,"sources":["stale.ts"],"names":[],"mappings":""}',
        );
        expect(() =>
          execFileSync(process.execPath, ['scripts/check-product.mjs'], {
            cwd: tmpRoot,
            stdio: 'pipe',
          }),
        ).toThrow(/stale map/);
      } finally {
        rmSync(tmpRoot, { recursive: true, force: true });
      }
    }
  }, 30_000);

  it('rejects nested stray coverage directories like dist/report/coverage/coverage/stray.js in scripts/check-product.mjs', () => {
    const distDir = join(REPO_ROOT, 'dist');
    if (!existsSync(distDir)) {
      expect(existsSync(join(REPO_ROOT, 'scripts/check-product.mjs'))).toBe(true);
    } else {
      const tmpRoot = mkdtempSync(join(tmpdir(), 'caliper-stray-cov-'));
      try {
        for (const entry of ['src', 'scripts', 'node_modules', 'package.json', 'LICENSE', 'README.md', 'README.zh-CN.md']) {
          const srcEntry = join(REPO_ROOT, entry);
          if (existsSync(srcEntry)) symlinkSync(srcEntry, join(tmpRoot, entry));
        }
        cpSync(distDir, join(tmpRoot, 'dist'), { recursive: true });
        const stray = join(tmpRoot, 'dist/report/coverage/coverage/stray.js');
        mkdirSync(dirname(stray), { recursive: true });
        writeFileSync(stray, 'export const stray = 1;\n');
        expect(() =>
          execFileSync(process.execPath, ['scripts/check-product.mjs'], {
            cwd: tmpRoot,
            stdio: 'pipe',
          }),
        ).toThrow(/dist\/report\/coverage\/coverage\/stray\.js/);
      } finally {
        rmSync(tmpRoot, { recursive: true, force: true });
      }
    }
  }, 30_000);

  it('configures Vitest watch invalidation and forceRerunTriggers for browser page leaf files', async () => {
    const cfgMod = await import('../../../vitest.config.js');
    const cfg = cfgMod.default as {
      plugins?: Array<{ name?: string; configureServer?: (server: unknown) => void }>;
      test?: { forceRerunTriggers?: string[] };
    };
    expect(cfg.test).toBeDefined();
    expect(cfg.test!.forceRerunTriggers).toEqual(
      expect.arrayContaining([
        '**/src/adapters/web/**/page/**/*.ts',
        '**/src/adapters/web/page-shared/**/*.ts',
        '**/src/adapters/web/extractor/wire/limits.ts',
        '**/scripts/link-browser.cjs',
      ]),
    );
    expect(cfg.plugins).toBeDefined();
    const plugin = cfg.plugins!.find((p) => p?.name === 'caliper-browser-program-watch-invalidation');
    expect(plugin).toBeDefined();
    expect(plugin!.configureServer).toBeTypeOf('function');

    const listeners: Array<(file: string) => void> = [];
    const invalidated: string[] = [];
    const programId = join(REPO_ROOT, 'src/adapters/web/programs/extractVisualAtomsInBrowser.ts');
    const otherId = join(REPO_ROOT, 'src/core/rails/analyze.ts');
    const mockModProgram = { id: programId };
    const mockModOther = { id: otherId };
    plugin!.configureServer!({
      watcher: { on: (_event: string, fn: (file: string) => void) => listeners.push(fn) },
      moduleGraph: {
        idToModuleMap: new Map([
          [programId, mockModProgram],
          [otherId, mockModOther],
        ]),
        invalidateModule: (mod: { id: string }) => invalidated.push(mod.id),
      },
    });
    expect(listeners).toHaveLength(1);
    listeners[0](join(REPO_ROOT, 'src/core/rails/analyze.ts'));
    expect(invalidated).toEqual([]);
    listeners[0](join(REPO_ROOT, 'src/adapters/web/page-shared/trigger-shell.ts'));
    expect(invalidated).toEqual([programId]);
  });

  it('preserves exact v0.9.0 root SDK surface and strict TS consumer signatures without requiring pre-built dist', async () => {
    const baseline = JSON.parse(
      readFileSync(join(REPO_ROOT, 'test/fixtures/public-api.json'), 'utf8'),
    ) as {
      values: string[];
      types: string[];
      coreRules: string[];
      extendedOnlyRules: string[];
      rules: string[];
      guidelineKeys: string[];
    };

    const packEnv = (await import(
      pathToFileURL(join(REPO_ROOT, 'scripts/lib/pack-env.mjs')).href
    )) as {
      readonly collectModuleExportedTypeNames: (
        tsMod: typeof ts,
        program: ts.Program,
        entryPath: string,
      ) => string[];
      readonly buildStrictSdkConsumerSource: (moduleSpecifier: string) => string;
      readonly runStrictSdkConsumerTypecheck: (opts: {
        consumerDir: string;
        repoRoot: string;
        moduleSpecifier: string;
        useCleanEnv?: boolean;
      }) => void;
    };

    // 1. Exact v0.9.0 public API parity directly against src/index.ts (works on cold checkouts with no dist/)
    const parsedCfg = ts.parseJsonConfigFileContent(
      ts.readConfigFile(join(REPO_ROOT, 'tsconfig.json'), ts.sys.readFile).config,
      ts.sys,
      REPO_ROOT,
    );
    const program = ts.createProgram(parsedCfg.fileNames, parsedCfg.options);
    const exportedTypes = packEnv.collectModuleExportedTypeNames(
      ts,
      program,
      join(REPO_ROOT, 'src/index.ts'),
    );
    const rootSdk = await import('../../../src/index.js');
    const exportedValues = Object.keys(rootSdk).sort();
    expect(exportedValues).toEqual(baseline.values);
    expect(exportedTypes).toEqual(baseline.types);
    expect(rootSdk.CORE_FINDING_RULES).toEqual(baseline.coreRules);
    expect(rootSdk.EXTENDED_ONLY_FINDING_RULES).toEqual(baseline.extendedOnlyRules);
    expect(rootSdk.FINDING_RULES).toEqual(baseline.rules);
    expect(Object.keys(rootSdk.RULE_CATALOG).sort()).toEqual([...baseline.rules].sort());
    expect(Object.keys(rootSdk.GUIDELINE_CATALOG).sort()).toEqual(baseline.guidelineKeys);

    // 2. Runtime check for 4-argument analyzeRailGrid forwarding internalContext
    const atom = makeSyntheticAtom('a1');
    const truncated = rootSdk.analyzeRailGrid(
      [atom],
      { width: 1024, height: 768 },
      { maxAtoms: 1 },
      { rawAtomCount: 2 },
    );
    expect(truncated.perf.truncation).toBeDefined();
    expect(truncated.perf.truncation!.atoms).toEqual({ limit: 1, total: 2, retained: 1 });

    // 3. Real strict TS consumer compile check (uses dist/index.d.ts when built, otherwise src/index.ts — never skipped!)
    const distDir = join(REPO_ROOT, 'dist');
    const hasBuiltDist = existsSync(join(distDir, 'index.d.ts'));
    const entrySpec = hasBuiltDist
      ? join(distDir, 'index.js').replace(/\\/g, '/')
      : join(REPO_ROOT, 'src/index.js').replace(/\\/g, '/');
    const tmpDir = mkdtempSync(join(tmpdir(), 'caliper-sdk-strict-'));
    try {
      symlinkSync(join(REPO_ROOT, 'node_modules'), join(tmpDir, 'node_modules'));
      writeFileSync(join(tmpDir, 'package.json'), '{"type":"module"}');
      packEnv.runStrictSdkConsumerTypecheck({
        consumerDir: tmpDir,
        repoRoot: REPO_ROOT,
        moduleSpecifier: entrySpec,
      });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }

    // 4. Mutation test: an unexpected extra exported type in dist/index.d.ts must fail scripts/sdk-surface.mjs
    if (hasBuiltDist) {
      const mutRoot = mkdtempSync(join(tmpdir(), 'caliper-sdk-mut-'));
      try {
        for (const entry of ['src', 'scripts', 'test', 'node_modules', 'package.json', 'tsconfig.json']) {
          const srcEntry = join(REPO_ROOT, entry);
          if (existsSync(srcEntry)) symlinkSync(srcEntry, join(mutRoot, entry));
        }
        cpSync(distDir, join(mutRoot, 'dist'), { recursive: true });
        const mutatedDts = join(mutRoot, 'dist/index.d.ts');
        writeFileSync(mutatedDts, `${readFileSync(mutatedDts, 'utf8')}\nexport type UnexpectedLeakType = string;\n`);
        expect(() =>
          execFileSync(process.execPath, ['scripts/sdk-surface.mjs'], {
            cwd: mutRoot,
            stdio: 'pipe',
          }),
        ).toThrow();
      } finally {
        rmSync(mutRoot, { recursive: true, force: true });
      }
    } else {
      expect(existsSync(join(REPO_ROOT, 'scripts/sdk-surface.mjs'))).toBe(true);
    }
  }, 60_000);

  it('links browser entries cleanly into null-prototype VMs and provides deeply frozen Step B witness fixtures', () => {
    const source = Function.prototype.toString.call(browserEntry);
    expect(Object.hasOwn(browserEntry, 'toString')).toBe(false);
    expect(String(browserEntry)).toBe(source);

    const vmFn = runInNewContext(`(${source})`, Object.create(null), {
      timeout: 1500,
      contextCodeGeneration: { strings: false, wasm: false },
    });
    expect(typeof vmFn).toBe('function');

    const env = {
      performance: { now: () => 1 },
      window: { innerWidth: 1024, innerHeight: 768, getComputedStyle: () => ({}) },
      document: { documentElement: {}, body: {}, querySelector: () => null },
    };
    const raw = runInNewContext(
      `(${source})({rootSelector:"#absent",returnJsonString:true})`,
      env,
      { timeout: 1500, contextCodeGeneration: { strings: false, wasm: false } },
    ) as string;
    const parsed = JSON.parse(raw);
    expect(parsed.frameId).toBe('frame:0');
    expect(parsed.atoms).toEqual([]);

    const action = makeFrozenActionFixture();
    const cover = makeFrozenCoverFixture();
    const plot = makeFrozenPlotFixture();
    const brk = makeFrozenBreakFixture();
    const pin = makeFrozenPinFixture();
    expect(action.witness.kind).toBe('action');
    expect(cover.witness.kind).toBe('cover');
    expect(plot.witness.kind).toBe('plot');
    expect(brk.witness.kind).toBe('break');
    expect(pin.witness.kind).toBe('pin');
    for (const fixture of [action, cover, plot, brk, pin]) {
      expect(Object.isFrozen(fixture)).toBe(true);
      expect(Object.isFrozen(fixture.context)).toBe(true);
      expect(Object.isFrozen(fixture.witness)).toBe(true);
    }
  });
});
