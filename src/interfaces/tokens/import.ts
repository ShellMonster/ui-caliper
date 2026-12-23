import { open, realpath } from 'node:fs/promises';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  compileDtcgToLayoutSpecV2,
  type CompileDtcgResult,
} from '../../core/tokens/v2/compile.js';
import {
  protectNativeInputs,
  writeNativeFile,
  type ProtectedInput,
} from '../../runtime/report-writer.js';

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

interface PinnedJsonInput {
  readonly parsed: unknown;
  readonly protectedInput: ProtectedInput;
}

async function readProtectedJsonFile(
  inputPath: string,
  label: string,
  maxBytes: number,
): Promise<PinnedJsonInput> {
  const absPath = resolve(inputPath);
  const handle = await open(absPath, 'r');
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile()) {
      throw new Error(`${label} "${absPath}" is not a regular file`);
    }
    if (info.size > BigInt(maxBytes)) {
      throw new RangeError(
        `${label} "${absPath}" exceeds maximum allowed size of ${maxBytes} bytes`,
      );
    }
    const text = await handle.readFile({ encoding: 'utf8' });
    const canonicalPath = await realpath(absPath);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      throw new SyntaxError(
        `Failed to parse ${label} JSON "${absPath}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return {
      parsed,
      protectedInput: {
        dev: info.dev,
        ino: info.ino,
        path: absPath,
        canonicalPath,
      },
    };
  } finally {
    await handle.close();
  }
}

/**
 * CLI/API handler for `caliper tokens import <file.tokens.json> --mapping <mapping.json> --out <spec.json>`.
 * Pins both input file descriptors/inodes before writing output via `writeNativeFile` to prevent
 * overwriting inputs directly or via symlinks/hardlinks.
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

  const [tokensInput, mappingInput] = await Promise.all([
    readProtectedJsonFile(options.tokensPath, 'tokens file', maxBytes),
    readProtectedJsonFile(options.mappingPath, 'mapping file', maxBytes),
  ]);

  const compiled = compileDtcgToLayoutSpecV2(tokensInput.parsed, mappingInput.parsed);
  const checkOutputPath = await protectNativeInputs([
    tokensInput.protectedInput,
    mappingInput.protectedInput,
  ]);

  const absOut = resolve(options.outPath);
  await mkdir(dirname(absOut), { recursive: true });
  const serialized = `${JSON.stringify(compiled.spec, null, 2)}\n`;
  await writeNativeFile(absOut, serialized, checkOutputPath);

  return {
    ...compiled,
    outPath: absOut,
  };
}
