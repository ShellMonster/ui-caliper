import { relative, resolve, sep } from 'node:path';
import { Script } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ALLOWED_BROWSER_SRC_INPUT =
  /^src\/adapters\/web\/(?:[\w-]+\/page\/|page-shared\/|extractor\/wire\/limits\.ts$)/;
const ALLOWED_TEST_ENTRY = /^test\/(?:track[123]|support|fixtures)\//;
const VALID_EXPORT_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export interface CompiledTestBrowserEntry<TArgs = unknown, TResult = unknown> {
  readonly source: string;
  readonly map: string;
  readonly fn: (arg: TArgs) => TResult;
}

/**
 * Test-only browser entry compiler for Step B1/B2/B3 parallel tracks.
 * Compiles any browser page leaf into a single self-contained strict-mode function
 * using the exact same esbuild wrapper and browser input boundary as `scripts/link-browser.cjs`,
 * without touching the production 9-entry manifest.
 */
export function compileTestBrowserEntry<TArgs = unknown, TResult = unknown>(
  entryRelPath: string,
  exportName: string,
  repoRoot = REPO_ROOT,
): CompiledTestBrowserEntry<TArgs, TResult> {
  if (!VALID_EXPORT_NAME.test(exportName)) {
    throw new Error(`Invalid browser entry exportName: ${exportName}`);
  }
  const normalizedEntry = relative(repoRoot, resolve(repoRoot, entryRelPath))
    .split(sep)
    .join('/');
  if (
    !ALLOWED_BROWSER_SRC_INPUT.test(normalizedEntry) &&
    !ALLOWED_TEST_ENTRY.test(normalizedEntry)
  ) {
    throw new Error(`Disallowed test browser entry path: ${normalizedEntry}`);
  }

  const out = `dist/adapters/web/programs/__test_${exportName}.js`;
  const result = buildSync({
    absWorkingDir: repoRoot,
    write: false,
    bundle: true,
    platform: 'browser',
    target: 'es2022',
    format: 'esm',
    charset: 'utf8',
    treeShaking: true,
    keepNames: false,
    minify: false,
    legalComments: 'none',
    metafile: true,
    outfile: out,
    sourcemap: 'external',
    sourcesContent: false,
    stdin: {
      loader: 'ts',
      sourcefile: 'bootstrap.ts',
      resolveDir: repoRoot,
      contents: `import { ${exportName} as invoke } from "./${normalizedEntry}"; $caliperOut = invoke($caliperArg);`,
    },
    banner: {
      js: `function ${exportName}($caliperArg) {\n"use strict";\nlet $caliperOut;`,
    },
    footer: {
      js: 'return $caliperOut;\n}',
    },
  });

  for (const inputPath of Object.keys(result.metafile.inputs)) {
    if (inputPath === 'bootstrap.ts') continue;
    const id = relative(repoRoot, resolve(repoRoot, inputPath)).split(sep).join('/');
    if (!ALLOWED_BROWSER_SRC_INPUT.test(id) && !ALLOWED_TEST_ENTRY.test(id)) {
      throw new Error(`foreign browser input ${id}`);
    }
  }
  if (
    result.outputFiles.length !== 2 ||
    Object.values(result.metafile.outputs).some((output) => output.imports.length > 0)
  ) {
    throw new Error(`unclosed bundle ${exportName}`);
  }

  const source = result.outputFiles.find((f) => f.path.endsWith('.js'))!.text.trim();
  const map = result.outputFiles.find((f) => f.path.endsWith('.js.map'))!.text;
  if (!source.startsWith(`function ${exportName}(`)) {
    throw new Error(`invalid wrapper for ${exportName}`);
  }

  const fn = new Script(`(${source})`, {
    filename: `caliper-test/${exportName}.js`,
  }).runInThisContext() as (arg: TArgs) => TResult;

  return { source, map, fn };
}
