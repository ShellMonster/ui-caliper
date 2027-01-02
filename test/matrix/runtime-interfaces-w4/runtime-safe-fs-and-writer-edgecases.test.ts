import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ScanView } from '../../../src/core/types/scan.js';
import {
  nativeArtifactWriter,
  protectNativeInputs,
  writeNativeFile,
  writeNativeReports,
  writeScanReportFiles,
} from '../../../src/runtime/report-writer.js';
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

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function makeMinimalView(): ScanView {
  return {
    url: 'http://127.0.0.1:4173/home',
    title: 'Home',
    platform: 'web',
    unit: 'px',
    scaleFactor: 1,
    viewport: { id: '13inch', label: '13inch', width: 1440, height: 900 },
    analysis: {
      viewport: { width: 1440, height: 900 },
      xRails: [],
      yRails: [],
      decisions: [],
      findings: [],
      metrics: {
        totalAtoms: 0,
        totalXRails: 0,
        totalYRails: 0,
        strongXRails: 0,
        strongYRails: 0,
        alignedEdgeCount: 0,
        offRailEdgeCount: 0,
        newRailEdgeCount: 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        findingCount: 0,
        crossRegionFindingCount: 0,
        gridScore: 100,
      },
      perf: { atomsExtracted: 0, analysisTimeMs: 1, xRailCount: 0, yRailCount: 0 },
    },
    scannedAt: '2027-01-02T00:00:00.000Z',
  };
}

describe('runtime/safe-fs.ts: isPathInsideRoot, nested missing-leaf symlink tracing, and exact byte bounds', () => {
  it('enforces exact isPathInsideRoot containment across root "/", exact match, sibling prefixes, and parent escapes', () => {
    expect(isPathInsideRoot('/var/app/reports', '/var/app')).toBe(true);
    expect(isPathInsideRoot('/var/app', '/var/app')).toBe(true);
    expect(isPathInsideRoot('/var/app/a/b/c.json', '/var/app')).toBe(true);
    expect(isPathInsideRoot('/var/app-other/report.json', '/var/app')).toBe(false);
    expect(isPathInsideRoot('/var', '/var/app')).toBe(false);
    expect(isPathInsideRoot('/etc/passwd', '/')).toBe(true);
    expect(isPathInsideRoot('/', '/')).toBe(true);
    expect(isPathInsideRoot('/', '/var/app')).toBe(false);
  });

  it('allows multi-level missing leaf directories inside root while blocking symlink escapes and outside targets in assertNoSymlinkEscapeInRootSync', () => {
    const root = makeTempDir('caliper-root-safe-');
    const outside = makeTempDir('caliper-root-out-');
    mkdirSync(join(root, 'a'), { recursive: true });

    // Multi-level non-existent leaf path under existing clean subdir succeeds
    const nestedFuture = join(root, 'a', 'nonexistent1', 'nonexistent2', 'report.json');
    expect(assertNoSymlinkEscapeInRootSync(nestedFuture, root, 'report')).toBe(nestedFuture);

    // Exact root itself succeeds (missingSegments.length === 0)
    expect(assertNoSymlinkEscapeInRootSync(root, root, 'root')).toBe(root);

    // Symlink ancestor with missing leaf segments is rejected
    const symOut = join(root, 'symOut');
    symlinkSync(outside, symOut);
    expect(() =>
      assertNoSymlinkEscapeInRootSync(join(symOut, 'nonexistent', 'report.json'), root, 'report'),
    ).toThrow(/traverses symbolic link/i);

    // Symlink inside root pointing to another clean subdir inside root is still rejected
    const symInside = join(root, 'symInside');
    symlinkSync(join(root, 'a'), symInside);
    expect(() =>
      assertNoSymlinkEscapeInRootSync(join(symInside, 'future', 'report.json'), root, 'report'),
    ).toThrow(/traverses symbolic link/i);

    // Direct outside path (existing and missing leaf) rejected
    expect(() =>
      assertNoSymlinkEscapeInRootSync(join(outside, 'x.json'), root, 'report'),
    ).toThrow(/escapes authorized directory/i);
  });

  it('enforces exact maxBytes vs maxBytes+1, 0-byte empty rules, and symlink leaf controls across async & sync readers', async () => {
    const root = makeTempDir('caliper-bounds-');
    const exactFile = join(root, 'exact-128k.bin');
    const overFile = join(root, 'over-128k.bin');
    const emptyFile = join(root, 'empty.bin');
    const payloadExact = Buffer.alloc(128 * 1024, 0x61); // 2 full 64 KiB chunks
    const payloadOver = Buffer.alloc(128 * 1024 + 1, 0x62);
    writeFileSync(exactFile, payloadExact);
    writeFileSync(overFile, payloadOver);
    writeFileSync(emptyFile, Buffer.alloc(0));

    // Async exact boundary succeeds; +1 byte fails
    const asyncExact = await readBoundedRegularFile(exactFile, {
      maxBytes: 128 * 1024,
      label: 'bin',
    });
    expect(asyncExact.buffer.byteLength).toBe(128 * 1024);
    expect(asyncExact.pinned.canonicalPath).toBe(exactFile);
    await expect(
      readBoundedRegularFile(overFile, { maxBytes: 128 * 1024, label: 'bin' }),
    ).rejects.toThrow(/exceeds maximum size/i);

    // Sync exact boundary succeeds; +1 byte fails
    const syncExact = readBoundedRegularFileInRootSync(exactFile, {
      allowedRootDir: root,
      maxBytes: 128 * 1024,
      label: 'sync-bin',
    });
    expect(syncExact.byteLength).toBe(128 * 1024);
    expect(syncExact.buffer.byteLength).toBe(128 * 1024);
    expect(() =>
      readBoundedRegularFileInRootSync(overFile, {
        allowedRootDir: root,
        maxBytes: 128 * 1024,
        label: 'sync-bin',
      }),
    ).toThrow(/exceeds limit/i);

    // Empty file behavior: allowEmpty=false rejects; allowEmpty=true succeeds
    await expect(
      readBoundedRegularFile(emptyFile, { maxBytes: 1024, label: 'empty' }),
    ).rejects.toThrow(/empty \(0 bytes\)/i);
    const allowedEmpty = await readBoundedRegularFile(emptyFile, {
      maxBytes: 1024,
      label: 'empty',
      allowEmpty: true,
    });
    expect(allowedEmpty.buffer.byteLength).toBe(0);

    // Leaf symlink rejected by default, allowed only when allowSymlinkLeaf=true
    const symLeaf = join(root, 'leaf-link.json');
    const jsonFile = join(root, 'data.json');
    writeFileSync(jsonFile, '{"ok":true}', 'utf8');
    symlinkSync(jsonFile, symLeaf);
    await expect(
      readBoundedRegularFile(symLeaf, { maxBytes: 1024, label: 'json' }),
    ).rejects.toThrow(/Refusing symlink input/i);
    const allowedSym = await readBoundedJsonFile(symLeaf, {
      maxBytes: 1024,
      label: 'json',
      allowSymlinkLeaf: true,
    });
    expect(allowedSym.parsed).toEqual({ ok: true });

    // Directory is rejected as non-regular file by both async and sync readers
    await expect(
      readBoundedRegularFile(root, { maxBytes: 1024, label: 'dir' }),
    ).rejects.toThrow(Error);
    expect(() =>
      readBoundedRegularFileInRootSync(root, {
        allowedRootDir: root,
        maxBytes: 1024,
        label: 'dir',
      }),
    ).toThrow(/must be a regular file/i);
  });

  it('catches dot/parent missingDepth symlink walks, non-directory output parents, and post-write inode swap detection', async () => {
    const root = makeTempDir('caliper-write-guard-');
    const cleanSub = join(root, 'clean', 'sub');
    mkdirSync(cleanSub, { recursive: true });
    const symDir = join(root, 'sym-dir');
    symlinkSync(cleanSub, symDir);

    // Clean raw uncollapsed path containing '.' and '..' without symlinks passes (kills M-006)
    await expect(
      assertNoSymlinkPathPrefix(`${root}/clean/./sub/../sub/file.json`, 'input'),
    ).resolves.toBeUndefined();
    await expect(
      assertNoSymlinkOutputPath(`${root}/clean/./missing-a/missing-b/out.json`),
    ).resolves.toBeUndefined();

    // Uncollapsed relative path (rawRoot === '') traversing a symlink then '..' out of it is caught only when startsAtRoot=false (kills M-005)
    const relSymCollapse = `${relative(process.cwd(), symDir)}/../clean/sub/file.json`;
    await expect(assertNoSymlinkPathPrefix(relSymCollapse, 'input')).rejects.toThrow(
      /Refusing symlink/i,
    );

    // Extra '..' past missingDepth === 0 followed by symlink climb still enforces lstat checks (kills M-007)
    const extraParentChain = `${root}/clean/sub/../missing1/../../sym-dir/out.json`;
    await expect(assertNoSymlinkPathPrefix(extraParentChain, 'input')).rejects.toThrow(
      /Refusing symlink/i,
    );

    // Uncollapsed missingDepth path that climbs back into a symlinked directory is caught
    const trickyRaw = `${root}/clean/missing1/missing2/../../../sym-dir/../clean/sub/out.json`;
    await expect(assertNoSymlinkPathPrefix(trickyRaw, 'input')).rejects.toThrow(/Refusing symlink/i);
    await expect(assertNoSymlinkOutputPath(trickyRaw)).rejects.toThrow(/Refusing to write output through symlink/i);

    // macOS depth-1 /tmp system alias is explicitly tolerated without false refusal (kills M-011 on darwin)
    const rawTmpDir = mkdtempSync(join(tmpdir(), 'caliper-macos-alias-'));
    tempDirs.push(rawTmpDir);
    await expect(assertNoSymlinkPathPrefix(`${rawTmpDir}/safe.json`, 'input')).resolves.toBeUndefined();
    await expect(assertNoSymlinkOutputPath(`${rawTmpDir}/out.json`)).resolves.toBeUndefined();

    // Output path where an intermediate ancestor is a regular file (not a directory) fails
    const blockerFile = join(root, 'not-a-dir');
    writeFileSync(blockerFile, 'x', 'utf8');
    await expect(assertNoSymlinkOutputPath(join(blockerFile, 'report.json'))).rejects.toThrow(
      /not a directory/i,
    );

    // Output path where the leaf exists as a directory fails
    await expect(assertNoSymlinkOutputPath(cleanSub)).rejects.toThrow(/is not a regular file/i);

    // writeProtectedRegularFile: new file create, overwrite truncate, checkOutputPath abort-before-truncate
    const target = join(cleanSub, 'report.json');
    const id1 = await writeProtectedRegularFile(target, '{"v":1}');
    expect(readFileSync(target, 'utf8')).toBe('{"v":1}');
    expect(id1).toBe(fileIdentityKey(statSync(target, { bigint: true })));

    await expect(
      writeProtectedRegularFile(target, '{"v":2}', () => {
        throw new Error('conflicts with protected input');
      }),
    ).rejects.toThrow(/conflicts with protected input/i);
    // Original content must remain untouched because checkOutputPath runs BEFORE truncate(0)
    expect(readFileSync(target, 'utf8')).toBe('{"v":1}');

    // Overwrite succeeds when checkOutputPath allows
    const id2 = await writeProtectedRegularFile(target, '{"v":2}');
    expect(id2).toBe(id1);
    expect(readFileSync(target, 'utf8')).toBe('{"v":2}');

    // Post-write inode swap detection: replacing target path during write raises "changed during write"
    const swapTarget = join(cleanSub, 'swap-target.json');
    const swapMoved = join(cleanSub, 'swap-moved.json');
    writeFileSync(swapTarget, 'initial', 'utf8');
    await expect(
      writeProtectedRegularFile(swapTarget, 'updated', () => {
        renameSync(swapTarget, swapMoved);
        writeFileSync(swapTarget, 'replaced-by-attacker', 'utf8');
      }),
    ).rejects.toThrow(/changed during write/i);

    // EEXIST -> ELOOP surfaces input conflict when symlink points to protected input
    const protectedInputFile = join(cleanSub, 'protected-input.json');
    writeFileSync(protectedInputFile, '{"src":1}', 'utf8');
    const inputChecker = await protectNativeInputs([protectedInputFile]);
    const symToProtected = join(cleanSub, 'sym-to-protected.json');
    symlinkSync(protectedInputFile, symToProtected);
    await expect(
      writeProtectedRegularFile(symToProtected, 'overwrite', inputChecker),
    ).rejects.toThrow(/conflicts with scan input/i);
    expect(readFileSync(protectedInputFile, 'utf8')).toBe('{"src":1}');
  });

  it('enforces assertOutputDirSafeFromBaselineSync across missing subdirs, symlinked crops, and hardlink/direct conflicts', () => {
    const root = makeTempDir('caliper-baseline-sync-');
    const baseDir = join(root, 'base');
    const outDir = join(root, 'out');
    mkdirSync(baseDir, { recursive: true });
    mkdirSync(join(outDir, 'screenshots'), { recursive: true });
    const baselinePath = join(baseDir, 'report.json');
    writeFileSync(baselinePath, '[]', 'utf8');
    const st = statSync(baselinePath, { bigint: true });
    const baseline = {
      originalPath: baselinePath,
      realPath: baselinePath,
      dev: st.dev,
      ino: st.ino,
    };

    // Clean outDir with missing screenshots/crops succeeds (ENOENT branch)
    expect(() =>
      assertOutputDirSafeFromBaselineSync(outDir, baseline, root, 'baseline'),
    ).not.toThrow();

    // Direct overwrite of baseline directory fails
    expect(() =>
      assertOutputDirSafeFromBaselineSync(baseDir, baseline, root, 'baseline'),
    ).toThrow(/would overwrite baseline/i);

    // Hardlink on report.html sharing baseline inode fails
    linkSync(baselinePath, join(outDir, 'report.html'));
    expect(() =>
      assertOutputDirSafeFromBaselineSync(outDir, baseline, root, 'baseline'),
    ).toThrow(/same inode/i);
    rmSync(join(outDir, 'report.html'));

    // Symlinked screenshots/crops subdir fails
    const otherDir = join(root, 'other');
    mkdirSync(otherDir, { recursive: true });
    symlinkSync(otherDir, join(outDir, 'screenshots', 'crops'));
    expect(() =>
      assertOutputDirSafeFromBaselineSync(outDir, baseline, root, 'baseline'),
    ).toThrow(/traverses symbolic link|symbolic link/i);

    // Non-directory screenshots/crops file fails
    rmSync(join(outDir, 'screenshots', 'crops'));
    writeFileSync(join(outDir, 'screenshots', 'crops'), 'file', 'utf8');
    expect(() =>
      assertOutputDirSafeFromBaselineSync(outDir, baseline, root, 'baseline'),
    ).toThrow(/is not a directory/i);

    // Non-directory outDir fails
    const fileAsOut = join(root, 'out-file');
    writeFileSync(fileAsOut, 'x', 'utf8');
    expect(() =>
      assertOutputDirSafeFromBaselineSync(fileAsOut, baseline, root, 'baseline'),
    ).toThrow(/is not a directory/i);
  });
});

describe('runtime/report-writer.ts: writeNativeReports, writeScanReportFiles, and writer error isolation', () => {
  it('handles omitted outDir, symlink outDir, isolated HTML write failure, and alias rejection cleanly', async () => {
    const view = makeMinimalView();

    // Omitted outDir returns empty object
    expect(await writeNativeReports([view], undefined, 'en', undefined, [])).toEqual({});

    // Symlinked outDir surfaces reportWriteErrors without throwing
    const root = makeTempDir('caliper-rw-');
    const realOut = join(root, 'real');
    mkdirSync(realOut, { recursive: true });
    const symOut = join(root, 'sym-out');
    symlinkSync(realOut, symOut);

    const symRes = await writeNativeReports([view], symOut, 'en', undefined, ['prior-err']);
    expect(symRes.reportJsonPath).toBeUndefined();
    expect(symRes.reportHtmlPath).toBeUndefined();
    expect(symRes.reportWriteErrors).toHaveLength(2);
    expect(symRes.reportWriteErrors?.[0]).toBe('prior-err');

    const scanSymRes = await writeScanReportFiles([view], symOut, { lang: 'en' });
    expect(scanSymRes.reportJsonPath).toBeUndefined();
    expect(scanSymRes.reportHtmlPath).toBeUndefined();
    expect(scanSymRes.errors).toHaveLength(1);

    // writeScanReportFiles isolates report.html symlink refusal so report.json still succeeds
    const isolatedDir = join(root, 'isolated');
    mkdirSync(isolatedDir, { recursive: true });
    const decoy = join(root, 'decoy.html');
    writeFileSync(decoy, 'decoy', 'utf8');
    symlinkSync(decoy, join(isolatedDir, 'report.html'));

    const isoRes = await writeScanReportFiles([view], isolatedDir, { lang: 'zh' });
    expect(isoRes.reportJsonPath).toBe(join(isolatedDir, 'report.json'));
    expect(isoRes.reportHtmlPath).toBeUndefined();
    expect(isoRes.errors).toHaveLength(1);
    expect(isoRes.errors[0]).toContain('write report.html');
    expect(JSON.parse(readFileSync(join(isolatedDir, 'report.json'), 'utf8'))).toHaveLength(1);

    // nativeArtifactWriter + writeNativeFile direct write and alias conflict
    const directDir = join(root, 'direct');
    mkdirSync(directDir, { recursive: true });
    const errors: string[] = [];
    const writer = nativeArtifactWriter(undefined, errors, true);
    const fA = join(directDir, 'a.txt');
    const fB = join(directDir, 'b.txt');
    const writtenA = await writer(fA, () => 'hello');
    expect(writtenA).toBe(fA);
    linkSync(fA, fB);
    const writtenB = await writer(fB, () => 'world');
    expect(writtenB).toBeUndefined();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('conflicts with written report');

    const directId = await writeNativeFile(join(directDir, 'c.txt'), 'ok', undefined);
    expect(directId).toContain(':');

    // writeNativeReports clean path writes both report.json and report.html and returns undefined reportWriteErrors
    const cleanReportDir = join(root, 'clean-reports');
    const cleanReportRes = await writeNativeReports([view], cleanReportDir, 'en', undefined, []);
    expect(cleanReportRes.reportJsonPath).toBe(join(cleanReportDir, 'report.json'));
    expect(cleanReportRes.reportHtmlPath).toBe(join(cleanReportDir, 'report.html'));
    expect(cleanReportRes.reportWriteErrors).toBeUndefined();
    expect(JSON.parse(readFileSync(cleanReportRes.reportJsonPath!, 'utf8'))).toHaveLength(1);
    expect(readFileSync(cleanReportRes.reportHtmlPath!, 'utf8')).toContain('<!doctype html>');

    // writeScanReportFiles clean path writes both artifacts with zero errors
    const cleanScanDir = join(root, 'clean-scan-reports');
    const cleanScanRes = await writeScanReportFiles([view], cleanScanDir, { lang: 'zh' });
    expect(cleanScanRes.errors).toEqual([]);
    expect(cleanScanRes.reportJsonPath).toBe(join(cleanScanDir, 'report.json'));
    expect(cleanScanRes.reportHtmlPath).toBe(join(cleanScanDir, 'report.html'));

    // protectNativeInputs supports pinned object identities and catches overwrite attempts against canonicalPath
    const pinnedSource = join(root, 'pinned-source.json');
    writeFileSync(pinnedSource, '{"pinned":true}', 'utf8');
    const pinnedRead = await readBoundedJsonFile(pinnedSource, { maxBytes: 1024, label: 'pinned' });
    const pinnedChecker = await protectNativeInputs([undefined, pinnedRead.pinned]);
    await expect(
      writeProtectedRegularFile(pinnedSource, '{"corrupted":true}', pinnedChecker),
    ).rejects.toThrow(/conflicts with scan input/i);
    expect(readFileSync(pinnedSource, 'utf8')).toBe('{"pinned":true}');

    // readBoundedJsonFile wraps malformed JSON as SyntaxError with label context
    const malformedJson = join(root, 'malformed.json');
    writeFileSync(malformedJson, '{not-valid-json', 'utf8');
    await expect(
      readBoundedJsonFile(malformedJson, { maxBytes: 1024, label: 'spec-config' }),
    ).rejects.toThrow(SyntaxError);

    // protectNativeInputs refreshes inode when input is replaced on disk before output publish
    const rotatingInput = join(root, 'rotating-input.json');
    writeFileSync(rotatingInput, '{"gen":1}', 'utf8');
    const rotatingChecker = await protectNativeInputs([rotatingInput]);
    const replacementTmp = join(root, 'rotating-replacement.json');
    writeFileSync(replacementTmp, '{"gen":2}', 'utf8');
    renameSync(replacementTmp, rotatingInput);
    const outDirConflict = join(root, 'rotating-out');
    mkdirSync(outDirConflict, { recursive: true });
    linkSync(rotatingInput, join(outDirConflict, 'report.json'));
    const rotatingWrite = await writeNativeReports([view], outDirConflict, 'en', rotatingChecker, []);
    expect(rotatingWrite.reportJsonPath).toBeUndefined();
    expect(rotatingWrite.reportHtmlPath).toBe(join(outDirConflict, 'report.html'));
    expect(rotatingWrite.reportWriteErrors).toBeDefined();
    expect(rotatingWrite.reportWriteErrors!.some((e) => e.includes('conflicts with scan input'))).toBe(true);
    expect(readFileSync(rotatingInput, 'utf8')).toBe('{"gen":2}');

    // readBoundedRegularFileInRootSync rejects symlink leaf, outside root, and oversize stream
    const symSync = join(root, 'sym-sync.json');
    symlinkSync(pinnedSource, symSync);
    expect(() =>
      readBoundedRegularFileInRootSync(symSync, { allowedRootDir: root, maxBytes: 1024, label: 'sync-in' }),
    ).toThrow(/Symbolic links are not allowed/i);

    const outsideRoot = makeTempDir('caliper-sync-outside-');
    const outsideFile = join(outsideRoot, 'escape.json');
    writeFileSync(outsideFile, '{}', 'utf8');
    expect(() =>
      readBoundedRegularFileInRootSync(outsideFile, { allowedRootDir: root, maxBytes: 1024, label: 'sync-in' }),
    ).toThrow(/escapes authorized directory/i);

    // writeNativeReports preserves prior artifactErrors even when report.json & report.html succeed
    const carryDir = join(root, 'carry-errors');
    const carryRes = await writeNativeReports([view], carryDir, 'zh', undefined, ['crop write skipped']);
    expect(carryRes.reportJsonPath).toBe(join(carryDir, 'report.json'));
    expect(carryRes.reportHtmlPath).toBe(join(carryDir, 'report.html'));
    expect(carryRes.reportWriteErrors).toEqual(['crop write skipped']);

    // assertNoSymlinkPathPrefix accepts clean absolute directory and rejects missing symlink chain
    const cleanCheck = join(root, 'carry-errors', 'report.json');
    await expect(assertNoSymlinkPathPrefix(cleanCheck, 'report')).resolves.toBeUndefined();
    const resolvedClean = resolve(cleanCheck);
    expect(isPathInsideRoot(resolvedClean, root)).toBe(true);
  });

  it('isolates report.json write failure from report.html, honors rejectAliases=false overwrites, and blocks symlinked screenshots dir', async () => {
    const view = makeMinimalView();
    const root = makeTempDir('caliper-rw-iso-');

    // Reverse isolation: report.json blocked by symlink -> report.html still persists cleanly
    const jsonBlockedDir = join(root, 'json-blocked');
    mkdirSync(jsonBlockedDir, { recursive: true });
    const decoyJson = join(root, 'decoy.json');
    writeFileSync(decoyJson, '{}', 'utf8');
    symlinkSync(decoyJson, join(jsonBlockedDir, 'report.json'));

    const revRes = await writeScanReportFiles([view], jsonBlockedDir, { lang: 'en' });
    expect(revRes.reportJsonPath).toBeUndefined();
    expect(revRes.reportHtmlPath).toBe(join(jsonBlockedDir, 'report.html'));
    expect(revRes.errors).toHaveLength(1);
    expect(revRes.errors[0]).toContain('write report.json');
    expect(readFileSync(revRes.reportHtmlPath!, 'utf8')).toContain('<!doctype html>');

    // nativeArtifactWriter with rejectAliases=false allows sequential overwrite of the same path
    const reuseDir = join(root, 'reuse');
    const reuseErrors: string[] = [];
    const reuseWriter = nativeArtifactWriter(undefined, reuseErrors, false);
    const reusedTarget = join(reuseDir, 'frame.png');
    expect(await reuseWriter(reusedTarget, () => 'v1')).toBe(reusedTarget);
    expect(await reuseWriter(reusedTarget, () => 'v2')).toBe(reusedTarget);
    expect(reuseErrors).toEqual([]);
    expect(readFileSync(reusedTarget, 'utf8')).toBe('v2');

    // assertOutputDirSafeFromBaselineSync rejects symlinked screenshots/ and directory masquerading as report.json
    const baseFile = join(root, 'base.json');
    writeFileSync(baseFile, '[]', 'utf8');
    const st = statSync(baseFile, { bigint: true });
    const baseline = { originalPath: baseFile, realPath: baseFile, dev: st.dev, ino: st.ino };

    const badOut1 = join(root, 'bad-out-1');
    mkdirSync(join(badOut1, 'report.json'), { recursive: true });
    expect(() => assertOutputDirSafeFromBaselineSync(badOut1, baseline, root, 'baseline')).toThrow(
      /not a regular file/i,
    );

    const badOut2 = join(root, 'bad-out-2');
    const realShots = join(root, 'real-shots');
    mkdirSync(badOut2, { recursive: true });
    mkdirSync(realShots, { recursive: true });
    symlinkSync(realShots, join(badOut2, 'screenshots'));
    expect(() => assertOutputDirSafeFromBaselineSync(badOut2, baseline, root, 'baseline')).toThrow(
      /traverses symbolic link|symbolic link/i,
    );
  });
});
