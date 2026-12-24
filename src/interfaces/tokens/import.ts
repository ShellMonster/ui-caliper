import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  compileDtcgToLayoutSpecV2,
  type CompileDtcgResult,
} from '../../core/tokens/v2/compile.js';
import { protectNativeInputs } from '../../runtime/report-writer.js';
import {
  assertNoSymlinkOutputPath,
  assertNoSymlinkPathPrefix,
  readBoundedJsonFile,
  writeProtectedRegularFile,
} from '../../runtime/safe-fs.js';

export const MAX_TOKEN_INPUT_BYTES = 10 * 1024 * 1024; // 10 MiB hard cap

export interface ImportTokensOptions {
  readonly tokensPath: string;
  readonly mappingPath: string;
  readonly outPath: string;
  readonly maxBytes?: number;
}

export interface ImportTokensResult extends CompileDtcgResult {
  readonly outPath: string;
}

/**
 * CLI/API handler for `caliper tokens import <file.tokens.json> --mapping <mapping.json> --out <spec.json>`.
 * Pins both input file descriptors/inodes AND refuses symlinks on ANY ancestor or target path
 * (relative or absolute) so external files and inputs can never be truncated or overwritten.
 */
export async function importTokens(options: ImportTokensOptions): Promise<ImportTokensResult> {
  if (!options || typeof options !== 'object') {
    throw new TypeError('importTokens options must be an object');
  }
  const maxBytes = options.maxBytes ?? MAX_TOKEN_INPUT_BYTES;
  if (!Number.isInteger(maxBytes) || maxBytes <= 0 || maxBytes > 64 * 1024 * 1024) {
    throw new RangeError('maxBytes must be a positive integer <= 64 MiB');
  }
  if (typeof options.tokensPath !== 'string' || !options.tokensPath.trim()) {
    throw new TypeError('tokensPath must be a non-empty string');
  }
  if (typeof options.mappingPath !== 'string' || !options.mappingPath.trim()) {
    throw new TypeError('mappingPath must be a non-empty string');
  }
  if (typeof options.outPath !== 'string' || !options.outPath.trim()) {
    throw new TypeError('outPath must be a non-empty string');
  }

  await Promise.all([
    assertNoSymlinkPathPrefix(resolve(options.tokensPath), 'tokens file'),
    assertNoSymlinkPathPrefix(resolve(options.mappingPath), 'mapping file'),
  ]);
  const [tokensInput, mappingInput] = await Promise.all([
    readBoundedJsonFile(options.tokensPath, { label: 'tokens file', maxBytes }),
    readBoundedJsonFile(options.mappingPath, { label: 'mapping file', maxBytes }),
  ]);

  const compiled = compileDtcgToLayoutSpecV2(tokensInput.parsed, mappingInput.parsed);
  const checkOutputPath = await protectNativeInputs([
    tokensInput.pinned,
    mappingInput.pinned,
  ]);

  const absOut = resolve(options.outPath);
  await assertNoSymlinkOutputPath(options.outPath, absOut);
  await mkdir(dirname(absOut), { recursive: true });
  await assertNoSymlinkOutputPath(options.outPath, absOut);

  const serialized = `${JSON.stringify(compiled.spec, null, 2)}\n`;
  await writeProtectedRegularFile(absOut, serialized, checkOutputPath);

  return {
    ...compiled,
    outPath: absOut,
  };
}
