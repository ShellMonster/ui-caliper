/**
 * Canonical Single Source of Truth (SSOT) for bounded, non-blocking, symlink-safe
 * file reads and protected output writes across `runtime`, `adapters`, and `interfaces`.
 *
 * Security invariants:
 * - All fd opens use `O_NONBLOCK` (never hangs on writer-less FIFOs / named pipes) and
 *   `O_NOFOLLOW` by default (rejects symlinks atomically at the kernel level).
 * - Bounded chunked reads (`64 KiB`) enforce `maxBytes` on the opened fd (TOCTOU-safe).
 * - Protected output writes open with `O_CREAT | O_EXCL | O_NOFOLLOW`, fall back on `EEXIST`
 *   to `O_WRONLY | O_NONBLOCK | O_NOFOLLOW`, verify regular-file + `dev:ino` input conflicts
 *   BEFORE truncating, and re-verify via `lstat` after writing.
 */

import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  statSync,
  type BigIntStats,
} from 'node:fs';
import {
  lstat,
  open,
  readlink,
  realpath,
  stat,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { dirname, parse as parsePath, relative, resolve, sep } from 'node:path';

const READ_CHUNK_BYTES = 64 * 1024;
const NO_FOLLOW_FLAG = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0;
const NON_BLOCK_FLAG = typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0;

export type FileIdentity = Pick<BigIntStats, 'dev' | 'ino'>;

/** Pinned file identity recorded at read time to block outputs from overwriting inputs. */
export type PinnedFileIdentity = FileIdentity & {
  readonly path: string;
  readonly canonicalPath: string;
};

export type OutputPathChecker = (path: string, file: BigIntStats) => void | Promise<void>;

export function fileIdentityKey(info: FileIdentity): string {
  return `${info.dev}:${info.ino}`;
}

export function isPathInsideRoot(candidateReal: string, rootReal: string): boolean {
  const rel = relative(rootReal, candidateReal);
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && rel !== '..');
}

async function isMacOsSystemRootSymlink(pathSegment: string): Promise<boolean> {
  if (process.platform !== 'darwin') return false;
  if (pathSegment !== '/tmp' && pathSegment !== '/var' && pathSegment !== '/etc') {
    return false;
  }
  try {
    const linkTarget = await readlink(pathSegment);
    return linkTarget === `private${pathSegment}` || linkTarget === `/private${pathSegment}`;
  } catch {
    return false;
  }
}

export interface ReadBoundedFileOptions {
  readonly maxBytes: number;
  readonly label: string;
  /** Default `false`: rejects empty (0-byte) files when `false`. */
  readonly allowEmpty?: boolean;
  /** Default `false`: rejects leaf symlinks via `O_NOFOLLOW` when `false`. */
  readonly allowSymlinkLeaf?: boolean;
}

export interface BoundedReadResult {
  readonly buffer: Buffer;
  readonly pinned: PinnedFileIdentity;
}

/**
 * Bounded, non-blocking, TOCTOU-safe regular file reader on a single opened fd.
 * Reads in 64 KiB chunks up to `maxBytes + 1` bytes and returns both bytes and pinned `dev:ino`.
 */
export async function readBoundedRegularFile(
  filePath: string,
  options: ReadBoundedFileOptions,
): Promise<BoundedReadResult> {
  const { maxBytes, label } = options;
  const allowEmpty = options.allowEmpty ?? false;
  const allowSymlinkLeaf = options.allowSymlinkLeaf ?? false;
  const absPath = resolve(filePath);
  const openFlags =
    constants.O_RDONLY | NON_BLOCK_FLAG | (allowSymlinkLeaf ? 0 : NO_FOLLOW_FLAG);

  let handle: FileHandle;
  try {
    handle = await open(absPath, openFlags);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ELOOP') {
      throw new RangeError(`Refusing symlink input for ${label}: "${filePath}"`);
    }
    throw err;
  }

  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile()) {
      throw new TypeError(`${label} "${filePath}" is not a regular file`);
    }
    if (!allowEmpty && info.size === 0n) {
      throw new RangeError(`${label} "${filePath}" is empty (0 bytes)`);
    }
    if (info.size > BigInt(maxBytes)) {
      throw new RangeError(
        `${label} "${filePath}" exceeds maximum size (${info.size.toString()} bytes exceeds limit ${maxBytes})`,
      );
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const scratch = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, Math.max(1, maxBytes + 1)));
    while (true) {
      const remainingAllow = maxBytes - totalBytes + 1;
      const toRead = Math.min(scratch.length, remainingAllow);
      const { bytesRead } = await handle.read(scratch, 0, toRead, null);
      if (bytesRead === 0) break;
      totalBytes += bytesRead;
      if (totalBytes > maxBytes) {
        throw new RangeError(
          `${label} "${filePath}" exceeds maximum size (${totalBytes}+ bytes exceeds limit ${maxBytes})`,
        );
      }
      chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
    }

    if (!allowEmpty && totalBytes === 0) {
      throw new RangeError(`${label} "${filePath}" is empty (0 bytes)`);
    }

    const canonicalPath = await realpath(absPath);
    return {
      buffer: Buffer.concat(chunks, totalBytes),
      pinned: {
        path: absPath,
        canonicalPath,
        dev: info.dev,
        ino: info.ino,
      },
    };
  } finally {
    await handle.close();
  }
}

export async function readBoundedJsonFile(
  filePath: string,
  options: ReadBoundedFileOptions,
): Promise<{ readonly parsed: unknown; readonly pinned: PinnedFileIdentity }> {
  const { buffer, pinned } = await readBoundedRegularFile(filePath, {
    ...options,
    allowEmpty: options.allowEmpty ?? true,
  });
  let parsed: unknown;
  try {
    parsed = JSON.parse(buffer.toString('utf8'));
  } catch (err) {
    throw new SyntaxError(
      `Failed to parse ${options.label} JSON "${filePath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return { parsed, pinned };
}

async function walkPathPrefixNoSymlinks(
  absPath: string,
  options: { readonly mode: 'input' | 'output'; readonly label?: string },
): Promise<{ readonly root: string; readonly deepestExistingDir?: string }> {
  const { root } = parsePath(absPath);
  const tail = absPath.slice(root.length);
  const segments = tail.split(sep).filter(Boolean);

  let cur = root;
  let deepestExistingDir: string | undefined;

  for (let i = 0; i < segments.length; i++) {
    const isLeaf = i === segments.length - 1;
    cur = i === 0 ? `${root}${segments[i]}` : `${cur}${sep}${segments[i]}`;
    try {
      const info = await lstat(cur);
      if (info.isSymbolicLink()) {
        if (!isLeaf && i === 0 && (await isMacOsSystemRootSymlink(cur))) {
          deepestExistingDir = cur;
          continue;
        }
        if (options.mode === 'input') {
          throw new RangeError(`Refusing symlink in ${options.label ?? 'path'}: "${cur}"`);
        }
        throw new Error(`Refusing to write output through symlink "${cur}"`);
      }
      if (options.mode === 'output') {
        if (isLeaf) {
          if (!info.isFile()) {
            throw new Error(`Output "${cur}" is not a regular file`);
          }
        } else {
          if (!info.isDirectory()) {
            throw new Error(`Output parent "${cur}" is not a directory`);
          }
          deepestExistingDir = cur;
        }
      } else if (!isLeaf && info.isDirectory()) {
        deepestExistingDir = cur;
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        break;
      }
      throw err;
    }
  }
  return { root, deepestExistingDir };
}

async function verifyCanonicalDirNoSymlink(
  dirPath: string,
  root: string,
  options: { readonly mode: 'input' | 'output'; readonly label?: string },
): Promise<string> {
  const realDir = await realpath(dirPath);
  const firstSeg = dirPath.slice(root.length).split(sep).filter(Boolean)[0];
  const firstPath = firstSeg ? `${root}${firstSeg}` : undefined;
  const expectedCanonical =
    firstPath && (await isMacOsSystemRootSymlink(firstPath))
      ? `${await realpath(firstPath)}${dirPath.slice(firstPath.length)}`
      : dirPath;
  if (realDir !== expectedCanonical) {
    if (options.mode === 'input') {
      throw new RangeError(`Refusing symlink in ${options.label ?? 'path'}: "${dirPath}"`);
    }
    throw new Error(`Refusing to write output through symlink "${dirPath}"`);
  }
  return realDir;
}

function throwSymlinkRefusal(
  targetPath: string,
  options: { readonly mode: 'input' | 'output'; readonly label?: string },
): never {
  if (options.mode === 'input') {
    throw new RangeError(`Refusing symlink in ${options.label ?? 'path'}: "${targetPath}"`);
  }
  throw new Error(`Refusing to write output through symlink "${targetPath}"`);
}

/**
 * Walks raw uncollapsed segments BEFORE `path.resolve()` folds `..` using a lexical path stack
 * plus a `missingDepth` counter so hitting `ENOENT` on a non-existent segment (e.g. `missing` in
 * `../sibling/missing/../link/../files/later.json`) NEVER breaks early: once subsequent `..` pops
 * `missingDepth` back to 0, subsequent existing segments like `link` are still `lstat`-checked and
 * every existing ancestor along the stack is `realpath`-verified.
 */
async function assertNoSymlinkInRawPath(
  rawPath: string,
  absPath: string,
  options: { readonly mode: 'input' | 'output'; readonly label?: string },
): Promise<void> {
  const { root } = parsePath(absPath);
  const isWin32 = process.platform === 'win32';
  const rawRoot = parsePath(rawPath).root;
  const startsAtRoot = rawRoot.length > 0;
  const basePath = startsAtRoot ? root : process.cwd();
  const stack: string[] = basePath.slice(root.length).split(sep).filter(Boolean);

  const buildCurrentPath = (): string =>
    stack.length === 0 ? root : `${root}${stack.join(sep)}`;

  const rawTail = startsAtRoot ? rawPath.slice(rawRoot.length) : rawPath;
  const rawSegments = (isWin32 ? rawTail.split(/[/\\]/) : rawTail.split('/')).filter(Boolean);
  let missingDepth = 0;

  for (let i = 0; i < rawSegments.length; i++) {
    const seg = rawSegments[i];
    if (seg === '.') continue;
    if (seg === '..') {
      if (missingDepth > 0) {
        missingDepth--;
      }
      if (stack.length > 0) {
        stack.pop();
      }
      if (missingDepth === 0 && stack.length > 0) {
        const curDir = buildCurrentPath();
        try {
          const info = await lstat(curDir);
          if (info.isSymbolicLink()) {
            if (!(stack.length === 1 && (await isMacOsSystemRootSymlink(curDir)))) {
              throwSymlinkRefusal(curDir, options);
            }
          } else if (info.isDirectory()) {
            await verifyCanonicalDirNoSymlink(curDir, root, options);
          }
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        }
      }
      continue;
    }

    stack.push(seg);
    if (missingDepth > 0) {
      missingDepth++;
      continue;
    }

    const curPath = buildCurrentPath();
    try {
      const info = await lstat(curPath);
      if (info.isSymbolicLink()) {
        if (stack.length === 1 && (await isMacOsSystemRootSymlink(curPath))) {
          continue;
        }
        throwSymlinkRefusal(curPath, options);
      }
      if (info.isDirectory()) {
        await verifyCanonicalDirNoSymlink(curPath, root, options);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        missingDepth = 1;
        continue;
      }
      throw err;
    }
  }
}

/**
 * Walks raw uncollapsed segments (BEFORE `path.resolve()` folds `..`) AND every resolved prefix
 * from filesystem root down to `resolve(rawPath)`, rejecting any symlink component (except depth-1
 * macOS system aliases `/tmp`, `/var`, `/etc` -> `private/*`).
 */
export async function assertNoSymlinkPathPrefix(
  rawPath: string,
  label = 'path',
): Promise<void> {
  const absPath = resolve(rawPath);
  const opts = { mode: 'input' as const, label };
  await assertNoSymlinkInRawPath(rawPath, absPath, opts);
  const { root, deepestExistingDir } = await walkPathPrefixNoSymlinks(absPath, opts);
  if (deepestExistingDir) {
    await verifyCanonicalDirNoSymlink(deepestExistingDir, root, opts);
  }
}

/**
 * Walks raw uncollapsed segments (BEFORE `path.resolve()` folds `..`) AND every resolved prefix
 * from filesystem root down to `absOutPath`, verifying zero symlink ancestors regardless of
 * whether `outPath` is inside or outside `process.cwd()` (except depth-1 macOS aliases `/tmp`, `/var`, `/etc`).
 */
export async function assertNoSymlinkOutputPath(
  rawOutPath: string,
  absOutPath: string = resolve(rawOutPath),
): Promise<void> {
  const opts = { mode: 'output' as const };
  await assertNoSymlinkInRawPath(rawOutPath, absOutPath, opts);
  const { root, deepestExistingDir } = await walkPathPrefixNoSymlinks(absOutPath, opts);

  if (deepestExistingDir) {
    const realAncestor = await verifyCanonicalDirNoSymlink(deepestExistingDir, root, opts);
    const isRelativeUnderCwd =
      !rawOutPath.startsWith(root) && !relative(process.cwd(), absOutPath).startsWith('..');
    if (isRelativeUnderCwd) {
      const realCwd = await realpath(process.cwd());
      const rel = relative(realCwd, realAncestor);
      if (rel.startsWith('..')) {
        throw new Error(
          `Refusing to write output outside working directory via "${deepestExistingDir}"`,
        );
      }
    }
  }
}

/**
 * Atomic, `O_NOFOLLOW`-protected file writer:
 * 1. Tries exclusive create (`O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW`).
 * 2. On `EEXIST`, re-opens with `O_WRONLY | O_NONBLOCK | O_NOFOLLOW` (on `ELOOP`, surfaces input
 *    conflict when the symlink targets a protected input, otherwise refuses symlink write).
 * 3. Verifies regular-file type + `checkOutputPath` BEFORE truncating.
 * 4. Writes on the pinned descriptor and re-verifies `!isSymbolicLink()` + `dev:ino` via `lstat`.
 */
export async function writeProtectedRegularFile(
  target: string,
  data: Buffer | string,
  checkOutputPath?: OutputPathChecker,
): Promise<string> {
  let file: FileHandle;
  let existing = false;
  try {
    file = await open(
      target,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW_FLAG,
      0o666,
    );
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    try {
      file = await open(target, constants.O_WRONLY | NON_BLOCK_FLAG | NO_FOLLOW_FLAG);
    } catch (openErr) {
      if ((openErr as NodeJS.ErrnoException).code === 'ELOOP') {
        if (checkOutputPath) {
          try {
            const targetStat = await stat(target, { bigint: true });
            await checkOutputPath(target, targetStat);
          } catch (conflictErr) {
            if (conflictErr instanceof Error && /conflicts with/i.test(conflictErr.message)) {
              throw conflictErr;
            }
          }
        }
        throw new Error(`Refusing to write output through symlink "${target}"`);
      }
      throw openErr;
    }
    existing = true;
  }

  try {
    const info = await file.stat({ bigint: true });
    if (!info.isFile()) throw new Error(`Output ${target} is not a regular file`);
    await checkOutputPath?.(target, info);
    if (existing) await file.truncate(0);
    await writeFile(file, data);
    const postInfo = await lstat(target, { bigint: true });
    if (postInfo.isSymbolicLink() || fileIdentityKey(postInfo) !== fileIdentityKey(info)) {
      throw new Error(`Output ${target} changed during write`);
    }
    return fileIdentityKey(info);
  } finally {
    await file.close();
  }
}

/**
 * Synchronous full-prefix symlink & root-containment check for MCP diff baseline/output paths.
 */
export function assertNoSymlinkEscapeInRootSync(
  targetPath: string,
  allowedRealRoot: string,
  label: string,
): string {
  const abs = resolve(targetPath);
  const missingSegments: string[] = [];
  let cursor = abs;
  while (true) {
    try {
      lstatSync(cursor);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error(
          `Cannot inspect ${label}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      const parent = dirname(cursor);
      if (parent === cursor) break;
      missingSegments.unshift(relative(parent, cursor));
      cursor = parent;
    }
  }

  const relFromRoot = relative(allowedRealRoot, cursor);
  if (!relFromRoot.startsWith('..') && relFromRoot !== '..') {
    const parts = relFromRoot ? relFromRoot.split(sep).filter(Boolean) : [];
    let walk = allowedRealRoot;
    for (const part of parts) {
      walk = resolve(walk, part);
      const st = lstatSync(walk);
      if (st.isSymbolicLink()) {
        throw new Error(`${label} traverses symbolic link "${walk}"; refusing symlink path`);
      }
    }
  }

  const realExisting = realpathSync(cursor);
  if (!isPathInsideRoot(realExisting, allowedRealRoot)) {
    throw new Error(`${label} escapes authorized directory "${allowedRealRoot}"`);
  }
  const effectiveReal =
    missingSegments.length > 0 ? resolve(realExisting, ...missingSegments) : realExisting;
  if (!isPathInsideRoot(effectiveReal, allowedRealRoot)) {
    throw new Error(`${label} escapes authorized directory "${allowedRealRoot}"`);
  }
  return effectiveReal;
}

export interface BoundedSyncReadResult {
  readonly buffer: Buffer;
  readonly originalPath: string;
  readonly realPath: string;
  readonly dev: bigint;
  readonly ino: bigint;
  readonly byteLength: number;
}

/**
 * Synchronous bounded, non-blocking, symlink-rejecting file reader scoped inside `allowedRootDir`.
 */
export function readBoundedRegularFileInRootSync(
  rawPath: string,
  options: {
    readonly allowedRootDir: string;
    readonly maxBytes: number;
    readonly label: string;
  },
): BoundedSyncReadResult {
  const { maxBytes, label } = options;
  const resolvedPath = resolve(rawPath);
  const effectiveRoot = resolve(options.allowedRootDir);
  const allowedReal = realpathSync(effectiveRoot);

  const linkStat = lstatSync(resolvedPath);
  if (linkStat.isSymbolicLink()) {
    throw new Error(`Symbolic links are not allowed for ${label}: "${rawPath}"`);
  }
  if (!linkStat.isFile()) {
    throw new Error(
      `${label} must be a regular file (rejected non-regular file/FIFO/directory): "${rawPath}"`,
    );
  }

  const realPath = assertNoSymlinkEscapeInRootSync(resolvedPath, allowedReal, label);
  const fd = openSync(realPath, constants.O_RDONLY | NO_FOLLOW_FLAG | NON_BLOCK_FLAG);
  try {
    const info = fstatSync(fd, { bigint: true });
    if (!info.isFile()) {
      throw new Error(`${label} must be a regular file: "${rawPath}"`);
    }
    if (info.size > BigInt(maxBytes)) {
      throw new Error(
        `${label} size (${info.size.toString()} bytes) exceeds limit (${maxBytes} bytes)`,
      );
    }
    const chunks: Buffer[] = [];
    const buf = Buffer.allocUnsafe(READ_CHUNK_BYTES);
    let totalBytes = 0;
    while (true) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      totalBytes += n;
      if (totalBytes > maxBytes) {
        throw new Error(`${label} exceeded maximum size (${maxBytes} bytes) during read`);
      }
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return {
      buffer: Buffer.concat(chunks, totalBytes),
      originalPath: resolvedPath,
      realPath,
      dev: info.dev,
      ino: info.ino,
      byteLength: totalBytes,
    };
  } finally {
    closeSync(fd);
  }
}

/**
 * Synchronous baseline-overwrite check for an output directory and its standard artifact files/subdirs.
 */
export function assertOutputDirSafeFromBaselineSync(
  outDir: string,
  baseline: Readonly<{
    readonly originalPath: string;
    readonly realPath: string;
    readonly dev: bigint;
    readonly ino: bigint;
  }>,
  allowedRootDir: string,
  baselineLabel: string,
): void {
  const resolvedOut = resolve(outDir);
  const allowedReal = realpathSync(resolve(allowedRootDir));
  const effectiveOutReal = assertNoSymlinkEscapeInRootSync(resolvedOut, allowedReal, 'scan.outDir');

  let outDirStat;
  try {
    outDirStat = lstatSync(resolvedOut);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  if (outDirStat) {
    if (outDirStat.isSymbolicLink()) {
      throw new Error(`scan.outDir "${outDir}" is a symbolic link; refusing to write through symlink`);
    }
    if (!outDirStat.isDirectory()) {
      throw new Error(`scan.outDir "${outDir}" exists and is not a directory`);
    }
  }

  const checkFile = (candidatePath: string, label: string): void => {
    if (candidatePath === baseline.originalPath || candidatePath === baseline.realPath) {
      throw new Error(`${label} would overwrite ${baselineLabel}; choose a separate output directory`);
    }
    let st;
    try {
      st = lstatSync(candidatePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        try {
          const parentReal = realpathSync(dirname(candidatePath));
          const resolvedViaParent = resolve(parentReal, relative(dirname(candidatePath), candidatePath));
          if (resolvedViaParent === baseline.realPath || resolvedViaParent === baseline.originalPath) {
            throw new Error(`${label} resolves through directory alias to ${baselineLabel}`);
          }
        } catch (innerErr) {
          if (innerErr instanceof Error && innerErr.message.includes('alias')) throw innerErr;
        }
        return;
      }
      throw err;
    }
    if (st.isSymbolicLink()) {
      throw new Error(`${label} is a symbolic link; refusing to write report through symlink`);
    }
    if (!st.isFile()) {
      throw new Error(`${label} exists and is not a regular file`);
    }
    const targetReal = realpathSync(candidatePath);
    if (targetReal === baseline.realPath || targetReal === baseline.originalPath) {
      throw new Error(`${label} resolves to ${baselineLabel}; choose a separate output directory`);
    }
    const targetStat = statSync(candidatePath, { bigint: true });
    if (targetStat.dev === baseline.dev && targetStat.ino === baseline.ino) {
      throw new Error(`${label} shares the same inode as ${baselineLabel} (hardlink/alias conflict)`);
    }
  };

  const checkSubdir = (dirPath: string, label: string): void => {
    assertNoSymlinkEscapeInRootSync(dirPath, allowedReal, label);
    let st;
    try {
      st = lstatSync(dirPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    if (st.isSymbolicLink()) {
      throw new Error(`${label} is a symbolic link; refusing to write artifacts through symlink`);
    }
    if (!st.isDirectory()) {
      throw new Error(`${label} exists and is not a directory`);
    }
  };

  checkFile(resolve(effectiveOutReal, 'report.json'), 'scan.outDir/report.json');
  checkFile(resolve(effectiveOutReal, 'report.html'), 'scan.outDir/report.html');
  checkSubdir(resolve(effectiveOutReal, 'screenshots'), 'scan.outDir/screenshots');
  checkSubdir(resolve(effectiveOutReal, 'screenshots', 'crops'), 'scan.outDir/screenshots/crops');
}
