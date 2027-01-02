import { execFileSync } from 'node:child_process';
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  assertNoSymlinkEscapeInRootSync,
  assertNoSymlinkOutputPath,
  assertNoSymlinkPathPrefix,
  assertOutputDirSafeFromBaselineSync,
  fileIdentityKey,
  isPathInsideRoot,
  readBoundedJsonFile,
  readBoundedRegularFile,
  readBoundedRegularFileInRootSync,
  writeProtectedRegularFile,
} from '../../../src/runtime/safe-fs.js';

function withSandbox<T>(prefix: string, fn: (sandbox: string) => T | Promise<T>): Promise<T> {
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  return Promise.resolve()
    .then(() => fn(sandbox))
    .finally(() => {
      rmSync(sandbox, { recursive: true, force: true });
    });
}

describe('safe-fs: POSIX FIFO O_NONBLOCK, lexical missingDepth stack, 64 KiB chunking, and baseline traps', () => {
  it('rejects writer-less POSIX FIFO without blocking across async read, sync root read, and protected write', { timeout: 2000 }, async () => {
    await withSandbox('caliper-fifo-', async (sandbox) => {
      const fifoPath = join(sandbox, 'writerless.fifo');
      execFileSync('mkfifo', [fifoPath]);

      const t0 = performance.now();
      await expect(
        readBoundedRegularFile(fifoPath, { maxBytes: 1024, label: 'fifo-input' }),
      ).rejects.toThrow(TypeError);
      await expect(
        readBoundedRegularFile(fifoPath, { maxBytes: 1024, label: 'fifo-input' }),
      ).rejects.toThrow(/is not a regular file/);

      expect(() =>
        readBoundedRegularFileInRootSync(fifoPath, {
          allowedRootDir: sandbox,
          maxBytes: 1024,
          label: 'fifo-sync',
        }),
      ).toThrow(/rejected non-regular file\/FIFO\/directory/);

      await expect(writeProtectedRegularFile(fifoPath, 'payload')).rejects.toThrow(
        /is not a regular file|ENXIO/,
      );

      const elapsedMs = performance.now() - t0;
      expect(elapsedMs).toBeLessThan(500);
    });
  });

  it('catches uncollapsed missingDepth symlink traversal, self-loops, dot segments, cwd escape, and macOS root aliases', async () => {
    await withSandbox('caliper-lex-', async (sandbox) => {
      const realDir = join(sandbox, 'real');
      const targetDir = join(sandbox, 'target');
      mkdirSync(join(realDir, 'nested'), { recursive: true });
      mkdirSync(join(targetDir, 'sub'), { recursive: true });
      const dirLink = join(sandbox, 'dir-link');
      symlinkSync(targetDir, dirLink);

      // Goes down 2 missing levels (missingDepth=2), pops back to 0 via ../.., steps onto dir-link,
      // then bounces OUT via `..` back into real/nested/out.json so path.resolve() contains ZERO symlinks:
      // ONLY assertNoSymlinkInRawPath's missingDepth stack unwinding can intercept dir-link (kills M02a & M02b!).
      const bypassPath = `${realDir}/missing1/missing2/../../../dir-link/../real/nested/out.json`;
      expect(resolve(bypassPath)).toBe(join(realDir, 'nested', 'out.json'));
      await expect(assertNoSymlinkPathPrefix(bypassPath, 'token-input')).rejects.toThrow(RangeError);
      await expect(assertNoSymlinkPathPrefix(bypassPath, 'token-input')).rejects.toThrow(
        /Refusing symlink in token-input/,
      );
      await expect(assertNoSymlinkOutputPath(bypassPath)).rejects.toThrow(
        /Refusing to write output through symlink/,
      );

      // Stepping into an existing symlink and popping back out via `..` must still reject.
      const stepInOut = `${dirLink}/../real/nested/clean.json`;
      await expect(assertNoSymlinkPathPrefix(stepInOut, 'step-in-out')).rejects.toThrow(
        /Refusing symlink/,
      );

      // Self-looping symlinks (loopA <-> loopB) must reject cleanly without hanging.
      const loopA = join(sandbox, 'loopA');
      const loopB = join(sandbox, 'loopB');
      symlinkSync(loopB, loopA);
      symlinkSync(loopA, loopB);
      await expect(assertNoSymlinkPathPrefix(join(loopA, 'x.json'), 'loop')).rejects.toThrow(
        /Refusing symlink/,
      );
      await expect(assertNoSymlinkOutputPath(join(loopA, 'x.json'))).rejects.toThrow(
        /Refusing to write output through symlink/,
      );

      // Benign `.` segments and `..` over purely real directories pass cleanly.
      const cleanDotPath = `${realDir}/./nested/../nested/./out.json`;
      await expect(assertNoSymlinkPathPrefix(cleanDotPath, 'clean-dot')).resolves.toBeUndefined();
      await expect(assertNoSymlinkOutputPath(cleanDotPath)).resolves.toBeUndefined();

      // Relative path under process.cwd() must start from cwd, not filesystem root.
      await expect(assertNoSymlinkPathPrefix('src/runtime/safe-fs.ts', 'rel-src')).resolves.toBeUndefined();

      // Existing non-regular leaf (directory) and non-directory parent (regular file) rejected for output.
      const regularLeaf = join(realDir, 'file-as-parent');
      writeFileSync(regularLeaf, 'x');
      await expect(assertNoSymlinkOutputPath(realDir)).rejects.toThrow(/is not a regular file/);
      await expect(assertNoSymlinkOutputPath(join(regularLeaf, 'child.json'))).rejects.toThrow(
        /is not a directory|ENOTDIR/,
      );

      // Relative output escaping realpath(process.cwd()) triggers working-directory refusal.
      const dirA = join(sandbox, 'cwd-a');
      const dirB = join(sandbox, 'cwd-b');
      mkdirSync(dirA, { recursive: true });
      mkdirSync(dirB, { recursive: true });
      const cwdSpy = vi.spyOn(process, 'cwd');
      try {
        cwdSpy
          .mockReturnValueOnce(dirA)
          .mockReturnValueOnce(dirA)
          .mockReturnValueOnce(dirB);
        await expect(
          assertNoSymlinkOutputPath('out.json', join(dirA, 'out.json')),
        ).rejects.toThrow(/Refusing to write output outside working directory via/);
      } finally {
        cwdSpy.mockRestore();
      }

      // macOS depth-1 system alias (/tmp -> /private/tmp) is permitted while depth >= 2 symlink is rejected.
      const macTmpBase = mkdtempSync(join('/tmp', 'caliper-macalias-'));
      try {
        const deepReal = join(macTmpBase, 'real-sub');
        mkdirSync(deepReal, { recursive: true });
        const deepLink = join(macTmpBase, 'deep-link');
        symlinkSync(deepReal, deepLink);
        const underTmp = join(macTmpBase, 'real-sub', 'ok.json');
        await expect(assertNoSymlinkPathPrefix(underTmp, 'mac-alias')).resolves.toBeUndefined();
        await expect(assertNoSymlinkOutputPath(underTmp)).resolves.toBeUndefined();
        await expect(
          assertNoSymlinkPathPrefix(join(deepLink, 'bad.json'), 'mac-deep'),
        ).rejects.toThrow(/Refusing symlink/);
      } finally {
        rmSync(macTmpBase, { recursive: true, force: true });
      }
    });
  });

  it('enforces 0-byte, 64 KiB chunk boundaries, exact maxBytes vs maxBytes+1, and malformed JSON parse-error wrapping', async () => {
    await withSandbox('caliper-chunks-', async (sandbox) => {
      const emptyFile = join(sandbox, 'empty.bin');
      writeFileSync(emptyFile, Buffer.alloc(0));

      await expect(
        readBoundedRegularFile(emptyFile, { maxBytes: 1024, label: 'empty-check', allowEmpty: false }),
      ).rejects.toThrow(RangeError);
      await expect(
        readBoundedRegularFile(emptyFile, { maxBytes: 1024, label: 'empty-check' }),
      ).rejects.toThrow(/is empty \(0 bytes\)/);

      const allowedEmpty = await readBoundedRegularFile(emptyFile, {
        maxBytes: 1024,
        label: 'empty-ok',
        allowEmpty: true,
      });
      expect(allowedEmpty.buffer.length).toBe(0);
      expect(typeof allowedEmpty.pinned.dev).toBe('bigint');
      expect(typeof allowedEmpty.pinned.ino).toBe('bigint');
      expect(allowedEmpty.pinned.canonicalPath).toBe(emptyFile);

      // Knife-edge around READ_CHUNK_BYTES (65,536) and exact maxBytes ceiling.
      const sizes = [65_535, 65_536, 65_537, 131_072];
      for (const size of sizes) {
        const filePath = join(sandbox, `buf-${size}.bin`);
        const payload = Buffer.alloc(size);
        for (let i = 0; i < size; i += 1021) payload[i] = (i * 31) & 0xff;
        payload[size - 1] = 0x5a;
        writeFileSync(filePath, payload);

        // Exact maxBytes === size MUST succeed (kills `>` -> `>=` mutations).
        const asyncExact = await readBoundedRegularFile(filePath, {
          maxBytes: size,
          label: `async-${size}`,
        });
        expect(asyncExact.buffer.length).toBe(size);
        expect(asyncExact.buffer.equals(payload)).toBe(true);
        expect(asyncExact.pinned.canonicalPath).toBe(filePath);

        const syncExact = readBoundedRegularFileInRootSync(filePath, {
          allowedRootDir: sandbox,
          maxBytes: size,
          label: `sync-${size}`,
        });
        expect(syncExact.byteLength).toBe(size);
        expect(syncExact.buffer.equals(payload)).toBe(true);
        expect(syncExact.dev).toBe(asyncExact.pinned.dev);
        expect(syncExact.ino).toBe(asyncExact.pinned.ino);
        expect(syncExact.realPath).toBe(filePath);

        // maxBytes === size - 1 MUST reject (size exceeds maxBytes by 1 byte).
        await expect(
          readBoundedRegularFile(filePath, { maxBytes: size - 1, label: `over-${size}` }),
        ).rejects.toThrow(/exceeds maximum size/);
        expect(() =>
          readBoundedRegularFileInRootSync(filePath, {
            allowedRootDir: sandbox,
            maxBytes: size - 1,
            label: `sync-over-${size}`,
          }),
        ).toThrow(/exceeds limit/);
      }

      // Leaf symlink opt-in vs default refusal.
      const realJson = join(sandbox, 'valid.json');
      writeFileSync(realJson, '{"version":2,"ok":true}');
      const leafLink = join(sandbox, 'leaf.json');
      symlinkSync(realJson, leafLink);

      await expect(
        readBoundedRegularFile(leafLink, { maxBytes: 1024, label: 'leaf-default' }),
      ).rejects.toThrow(/Refusing symlink input/);
      const followed = await readBoundedRegularFile(leafLink, {
        maxBytes: 1024,
        label: 'leaf-allow',
        allowSymlinkLeaf: true,
      });
      expect(followed.buffer.toString('utf8')).toBe('{"version":2,"ok":true}');
      expect(followed.pinned.canonicalPath).toBe(realJson);

      // readBoundedJsonFile valid & malformed UTF-8 JSON SyntaxError wrapping.
      const okJson = await readBoundedJsonFile(realJson, { maxBytes: 1024, label: 'spec' });
      expect(okJson.parsed).toEqual({ version: 2, ok: true });
      expect(okJson.pinned.canonicalPath).toBe(realJson);

      const badJson = join(sandbox, 'broken.json');
      writeFileSync(badJson, '{"unclosed": [1, 2');
      await expect(
        readBoundedJsonFile(badJson, { maxBytes: 1024, label: 'broken-spec' }),
      ).rejects.toThrow(SyntaxError);
      await expect(
        readBoundedJsonFile(badJson, { maxBytes: 1024, label: 'broken-spec' }),
      ).rejects.toThrow(/Failed to parse broken-spec JSON/);
    });
  });

  it('propagates EEXIST->ELOOP input conflicts without mutating inputs and enforces assertOutputDirSafeFromBaselineSync traps', async () => {
    await withSandbox('caliper-race-', async (sandbox) => {
      const protectedInput = join(sandbox, 'baseline.json');
      const originalContent = '{"protected":true,"seq":42}';
      writeFileSync(protectedInput, originalContent);
      const { pinned } = await readBoundedRegularFile(protectedInput, {
        maxBytes: 1024,
        label: 'protected',
      });
      const protectedKey = fileIdentityKey(pinned);

      const checkConflict = (target: string, file: { dev: bigint; ino: bigint }) => {
        if (fileIdentityKey(file) === protectedKey) {
          throw new Error(`Output ${target} conflicts with scan input ${protectedInput}`);
        }
      };

      // Output symlink pointing to protected input: EEXIST -> ELOOP must surface conflict error & leave input untouched.
      const linkToProtected = join(sandbox, 'out-link.json');
      symlinkSync(protectedInput, linkToProtected);
      await expect(
        writeProtectedRegularFile(linkToProtected, 'OVERWRITTEN', checkConflict),
      ).rejects.toThrow(/conflicts with scan input/);
      expect(readFileSync(protectedInput, 'utf8')).toBe(originalContent);

      // Output symlink pointing to a non-protected file still refuses symlink write.
      const otherFile = join(sandbox, 'other.json');
      writeFileSync(otherFile, '{"other":1}');
      const linkToOther = join(sandbox, 'other-link.json');
      symlinkSync(otherFile, linkToOther);
      await expect(
        writeProtectedRegularFile(linkToOther, 'OVERWRITTEN', checkConflict),
      ).rejects.toThrow(/Refusing to write output through symlink/);
      expect(readFileSync(otherFile, 'utf8')).toBe('{"other":1}');

      // Existing regular file rejected by checkOutputPath BEFORE truncation.
      const hardlinkTarget = join(sandbox, 'hardlink-out.json');
      linkSync(protectedInput, hardlinkTarget);
      await expect(
        writeProtectedRegularFile(hardlinkTarget, 'SHOULD-NOT-TRUNCATE', checkConflict),
      ).rejects.toThrow(/conflicts with scan input/);
      expect(readFileSync(protectedInput, 'utf8')).toBe(originalContent);

      // Normal create + overwrite of safe output succeeds and returns consistent dev:ino key.
      const safeOut = join(sandbox, 'safe-out.json');
      const createdKey = await writeProtectedRegularFile(safeOut, 'first', checkConflict);
      const updatedKey = await writeProtectedRegularFile(safeOut, 'second-write', checkConflict);
      expect(updatedKey).toBe(createdKey);
      expect(readFileSync(safeOut, 'utf8')).toBe('second-write');

      // assertNoSymlinkEscapeInRootSync + isPathInsideRoot checks.
      expect(isPathInsideRoot(sandbox, sandbox)).toBe(true);
      expect(isPathInsideRoot(join(sandbox, 'a', 'b'), sandbox)).toBe(true);
      expect(isPathInsideRoot(resolve(sandbox, '..'), sandbox)).toBe(false);

      const nestedNew = join(sandbox, 'fresh-out', 'deep', 'nested');
      expect(assertNoSymlinkEscapeInRootSync(nestedNew, sandbox, 'fresh')).toBe(nestedNew);
      expect(() =>
        assertNoSymlinkEscapeInRootSync(resolve(sandbox, '..', 'outside.json'), sandbox, 'escape'),
      ).toThrow(/escapes authorized directory/);

      // assertOutputDirSafeFromBaselineSync: clean non-existent outDir & subdirs pass cleanly.
      const baseDir = join(sandbox, 'base-dir');
      mkdirSync(baseDir, { recursive: true });
      const baseReport = join(baseDir, 'report.json');
      writeFileSync(baseReport, '[]');
      const baseRead = readBoundedRegularFileInRootSync(baseReport, {
        allowedRootDir: sandbox,
        maxBytes: 4096,
        label: 'base',
      });

      const cleanOutDir = join(sandbox, 'clean-out');
      mkdirSync(cleanOutDir, { recursive: true });
      expect(() =>
        assertOutputDirSafeFromBaselineSync(cleanOutDir, baseRead, sandbox, 'beforeReportJsonPath'),
      ).not.toThrow();

      // Non-existent outDir inside allowed root also passes.
      expect(() =>
        assertOutputDirSafeFromBaselineSync(
          join(sandbox, 'not-yet-created', 'sub'),
          baseRead,
          sandbox,
          'beforeReportJsonPath',
        ),
      ).not.toThrow();

      // outDir exists as a regular file -> rejected.
      const fileAsOutDir = join(sandbox, 'file-out-dir');
      writeFileSync(fileAsOutDir, 'nope');
      expect(() =>
        assertOutputDirSafeFromBaselineSync(fileAsOutDir, baseRead, sandbox, 'beforeReportJsonPath'),
      ).toThrow(/exists and is not a directory/);

      // report.json does not exist (ENOENT) yet parent directory alias resolves to baseline.realPath.
      const aliasOutDir = join(sandbox, 'alias-check-dir');
      mkdirSync(aliasOutDir, { recursive: true });
      expect(() =>
        assertOutputDirSafeFromBaselineSync(
          aliasOutDir,
          {
            originalPath: join(sandbox, 'different-label', 'report.json'),
            realPath: join(aliasOutDir, 'report.json'),
            dev: baseRead.dev,
            ino: baseRead.ino,
          },
          sandbox,
          'beforeReportJsonPath',
        ),
      ).toThrow(/would overwrite beforeReportJsonPath/);

      // outDir/report.json exists as a directory -> rejected.
      const dirReportOut = join(sandbox, 'dir-report-out');
      mkdirSync(join(dirReportOut, 'report.json'), { recursive: true });
      expect(() =>
        assertOutputDirSafeFromBaselineSync(dirReportOut, baseRead, sandbox, 'beforeReportJsonPath'),
      ).toThrow(/exists and is not a regular file/);

      // outDir/screenshots exists as a regular file -> rejected.
      const fileShotsOut = join(sandbox, 'file-shots-out');
      mkdirSync(fileShotsOut, { recursive: true });
      writeFileSync(join(fileShotsOut, 'screenshots'), 'not-a-dir');
      expect(() =>
        assertOutputDirSafeFromBaselineSync(fileShotsOut, baseRead, sandbox, 'beforeReportJsonPath'),
      ).toThrow(/scan\.outDir\/screenshots exists and is not a directory/);

      // outDir/screenshots/crops is a symlink escaping root or symlink subdir -> rejected.
      const symCropsOut = join(sandbox, 'sym-crops-out');
      mkdirSync(join(symCropsOut, 'screenshots'), { recursive: true });
      symlinkSync(baseDir, join(symCropsOut, 'screenshots', 'crops'));
      expect(() =>
        assertOutputDirSafeFromBaselineSync(symCropsOut, baseRead, sandbox, 'beforeReportJsonPath'),
      ).toThrow(/symbolic link/);

      // outDir/screenshots/crops is a regular file -> rejected.
      const fileCropsOut = join(sandbox, 'file-crops-out');
      mkdirSync(join(fileCropsOut, 'screenshots'), { recursive: true });
      writeFileSync(join(fileCropsOut, 'screenshots', 'crops'), 'not-a-dir');
      expect(() =>
        assertOutputDirSafeFromBaselineSync(fileCropsOut, baseRead, sandbox, 'beforeReportJsonPath'),
      ).toThrow(/scan\.outDir\/screenshots\/crops exists and is not a directory/);
    });
  });
});
