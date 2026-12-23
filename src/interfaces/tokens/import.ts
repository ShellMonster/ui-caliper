import { constants, type BigIntStats } from 'node:fs';
import { lstat, mkdir, open, realpath, writeFile, type FileHandle } from 'node:fs/promises';
import { dirname, parse as parsePath, relative, resolve, sep } from 'node:path';
import {
  compileDtcgToLayoutSpecV2,
  type CompileDtcgResult,
} from '../../core/tokens/v2/compile.js';
import {
  protectNativeInputs,
  type OutputPathChecker,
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

function fileIdentity(info: Pick<BigIntStats, 'dev' | 'ino'>): string {
  return `${info.dev}:${info.ino}`;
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
 * Rejects symbolic links at the output target or on any existing directory component
 * under the user-supplied output path so `importTokens` can never follow a symlink to
 * truncate/overwrite an arbitrary external file.
 */
async function assertNoSymlinkOutputPath(rawOutPath: string, absOutPath: string): Promise<void> {
  // 1. Check the target leaf itself first (refuse existing symlink or non-regular file).
  try {
    const targetInfo = await lstat(absOutPath);
    if (targetInfo.isSymbolicLink()) {
      throw new Error(`Refusing to write output through symlink "${absOutPath}"`);
    }
    if (!targetInfo.isFile()) {
      throw new Error(`Output "${absOutPath}" is not a regular file`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }

  // 2. Walk every existing parent component of the output directory inside the supplied path
  //    (for relative paths walk from cwd; for absolute paths check parent directory itself and
  //    existing tail components) to reject symlinked output directories.
  const outDir = dirname(absOutPath);
  const parsedRoot = parsePath(absOutPath).root;
  const relFromCwd = relative(process.cwd(), outDir);
  const startBase =
    !rawOutPath.startsWith(parsedRoot) && !relFromCwd.startsWith('..')
      ? process.cwd()
      : dirname(outDir);
  const relSegs = relative(startBase, outDir).split(sep).filter((s) => s && s !== '.');

  let cur = startBase;
  for (const seg of relSegs) {
    if (seg === '..') {
      cur = resolve(cur, seg);
      continue;
    }
    cur = resolve(cur, seg);
    try {
      const info = await lstat(cur);
      if (info.isSymbolicLink()) {
        throw new Error(`Refusing to write output through symlinked directory "${cur}"`);
      }
      if (!info.isDirectory()) {
        throw new Error(`Output parent "${cur}" is not a directory`);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') break;
      throw err;
    }
  }
}

/**
 * Opens output with O_NOFOLLOW so symlinks are atomically rejected at the kernel level,
 * verifies regular-file type + input inode protection BEFORE truncating, writes on the
 * pinned descriptor, and re-verifies identity via lstat after write.
 */
async function writeNoFollowProtectedFile(
  absOutPath: string,
  data: string,
  checkOutputPath: OutputPathChecker,
): Promise<void> {
  const noFollow = constants.O_NOFOLLOW ?? 0;
  let file: FileHandle;
  let existing = false;
  try {
    file = await open(absOutPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow, 0o666);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    try {
      file = await open(absOutPath, constants.O_WRONLY | constants.O_NONBLOCK | noFollow);
    } catch (openErr) {
      if ((openErr as NodeJS.ErrnoException).code === 'ELOOP') {
        throw new Error(`Refusing to write output through symlink "${absOutPath}"`);
      }
      throw openErr;
    }
    existing = true;
  }

  try {
    const info = await file.stat({ bigint: true });
    if (!info.isFile()) {
      throw new Error(`Output "${absOutPath}" is not a regular file`);
    }
    await checkOutputPath(absOutPath, info);
    if (existing) {
      await file.truncate(0);
    }
    await writeFile(file, data, 'utf8');
    const postInfo = await lstat(absOutPath, { bigint: true });
    if (postInfo.isSymbolicLink() || fileIdentity(postInfo) !== fileIdentity(info)) {
      throw new Error(`Output "${absOutPath}" changed during write`);
    }
  } finally {
    await file.close();
  }
}

/**
 * CLI/API handler for `caliper tokens import <file.tokens.json> --mapping <mapping.json> --out <spec.json>`.
 * Pins both input file descriptors/inodes AND refuses symlinks on output path/directories
 * so external files and inputs can never be truncated or overwritten.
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
  await assertNoSymlinkOutputPath(options.outPath, absOut);
  await mkdir(dirname(absOut), { recursive: true });
  await assertNoSymlinkOutputPath(options.outPath, absOut);

  const serialized = `${JSON.stringify(compiled.spec, null, 2)}\n`;
  await writeNoFollowProtectedFile(absOut, serialized, checkOutputPath);

  return {
    ...compiled,
    outPath: absOut,
  };
}
