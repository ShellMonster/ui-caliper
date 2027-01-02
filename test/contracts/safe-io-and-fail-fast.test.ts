import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeAtomsAndOptical } from '../../src/index.js';
import { UI_CALIPER_VERSION } from '../../src/core/version.js';
import { handleDiff } from '../../src/interfaces/mcp/diff/handle.js';
import { McpInvalidParamsError } from '../../src/interfaces/mcp/protocol.js';
import {
  assertNoSymlinkOutputPath,
  assertNoSymlinkPathPrefix,
  readBoundedRegularFile,
  readBoundedRegularFileInRootSync,
  writeProtectedRegularFile,
} from '../../src/runtime/safe-fs.js';
import { makeAtom } from '../properties/harness.js';

function makeValidBaselineReportJson(): string {
  const atoms = [
    makeAtom('b1', 40, 40, 120, 36, { directParentId: 'g', controlGroupId: 'g' }),
    makeAtom('b2', 40, 92, 120, 36, { directParentId: 'g', controlGroupId: 'g' }),
    makeAtom('b3', 44, 144, 120, 36, { directParentId: 'g', controlGroupId: 'g' }),
  ];
  const analysis = analyzeAtomsAndOptical({
    atoms,
    viewport: { width: 1280, height: 800 },
    platform: 'web',
    unit: 'px',
  });
  return JSON.stringify(
    [
      {
        url: 'https://example.test/',
        title: 'Baseline',
        platform: 'web',
        unit: 'px',
        scaleFactor: 1,
        viewport: { id: '1280x800', label: '1280x800', width: 1280, height: 800 },
        analysis,
        provenance: {
          reportSchemaVersion: 2,
          configurationKey: 'cfg-safe-io',
          detectorVersion: UI_CALIPER_VERSION,
          planKey: 'plan-safe-io',
          urlFingerprint: 'sha256:safeio',
          sessionFingerprint: 'sha256:none',
          planned: 1,
          ordinal: 0,
          complete: true,
          key: {
            ordinal: 0,
            requested: 'https://example.test/',
            effective: 'https://example.test/',
            platform: 'web',
            profile: '1280x800',
            width: 1280,
            height: 800,
            scheme: 'light',
            motion: 'no-preference',
            step: 0,
            fold: 0,
            scrollX: 0,
            scrollY: 0,
            layerPath: ['base'],
          },
        },
        scannedAt: '2027-01-01T00:00:00.000Z',
      },
    ],
    null,
    2,
  );
}

describe('L-E.2 Safe I/O Symlink/Size/Directory Rejection & Fail-Fast Baseline Protection', () => {
  it('rejects symlinks (leaf, intermediate, raw .. traversal), directories, and oversized files in safe-fs', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'caliper-safe-io-'));
    try {
      const realDir = join(sandbox, 'real');
      const subDir = join(realDir, 'sub');
      mkdirSync(subDir, { recursive: true });
      const regularFile = join(subDir, 'data.json');
      writeFileSync(regularFile, '{"ok":true}');

      const leafLink = join(realDir, 'leaf-link.json');
      symlinkSync(regularFile, leafLink);

      const dirLink = join(sandbox, 'dir-link');
      symlinkSync(realDir, dirLink);

      // 1. Leaf symlink rejected on bounded async & sync reads and protected writes
      await expect(
        readBoundedRegularFile(leafLink, { maxBytes: 1024, label: 'test-input' }),
      ).rejects.toThrow(/symlink/i);
      expect(() =>
        readBoundedRegularFileInRootSync(leafLink, {
          allowedRootDir: sandbox,
          maxBytes: 1024,
          label: 'test-input',
        }),
      ).toThrow(/symbolic link/i);
      await expect(writeProtectedRegularFile(leafLink, 'tampered')).rejects.toThrow(/symlink/i);
      expect(readFileSync(regularFile, 'utf8')).toBe('{"ok":true}');

      // 2. Intermediate symlink & raw uncollapsed .. traversal through symlink rejected
      await expect(
        assertNoSymlinkPathPrefix(join(dirLink, 'sub', 'data.json'), 'input'),
      ).rejects.toThrow(/symlink/i);
      await expect(
        assertNoSymlinkOutputPath(join(dirLink, 'missing', '..', 'out.json')),
      ).rejects.toThrow(/symlink/i);

      // 3. Directory masquerading as file rejected
      await expect(
        readBoundedRegularFile(subDir, { maxBytes: 1024, label: 'dir-as-file' }),
      ).rejects.toThrow(/not a regular file|EISDIR/i);
      expect(() =>
        readBoundedRegularFileInRootSync(subDir, {
          allowedRootDir: sandbox,
          maxBytes: 1024,
          label: 'dir-as-file',
        }),
      ).toThrow(/regular file/i);

      // 4. Oversized file rejected cleanly before full allocation
      const bigFile = join(realDir, 'oversize.bin');
      writeFileSync(bigFile, Buffer.alloc(4096, 65));
      await expect(
        readBoundedRegularFile(bigFile, { maxBytes: 1024, label: 'oversize' }),
      ).rejects.toThrow(/exceeds maximum size/i);
      expect(() =>
        readBoundedRegularFileInRootSync(bigFile, {
          allowedRootDir: sandbox,
          maxBytes: 1024,
          label: 'oversize',
        }),
      ).toThrow(/exceeds limit/i);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('fails fast BEFORE invoking web scan on malformed, summary-only, oversized, symlinked, or missing-provenance baselines', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'caliper-diff-failfast-'));
    try {
      const validRaw = makeValidBaselineReportJson();
      const validPath = join(sandbox, 'valid-report.json');
      writeFileSync(validPath, validRaw);

      const corruptedPath = join(sandbox, 'corrupt.json');
      writeFileSync(corruptedPath, '{not valid json');

      const summaryOnlyPath = join(sandbox, 'summary-only.json');
      writeFileSync(summaryOnlyPath, JSON.stringify({ totalFindings: 3, views: [{ findingCount: 3 }] }));

      const badRuleObj = JSON.parse(validRaw);
      badRuleObj[0].analysis.findings = [
        {
          id: 'F-1',
          rule: 'fabricated-nonexistent-rule',
          axis: 'x',
          severity: 'warn',
          deltaPx: 4,
          crossRegion: false,
          message: 'bad',
          subject: makeAtom('s1', 10, 10, 50, 30),
          anchor: makeAtom('a1', 10, 50, 50, 30),
        },
      ];
      const badRulePath = join(sandbox, 'bad-rule.json');
      writeFileSync(badRulePath, JSON.stringify(badRuleObj));

      const symPath = join(sandbox, 'sym-baseline.json');
      symlinkSync(validPath, symPath);

      const dirPath = join(sandbox, 'dir-as-baseline');
      mkdirSync(dirPath);

      const outSafe = join(sandbox, 'safe-out');
      let scanCalls = 0;
      const mockRunner = async () => {
        scanCalls++;
        return { results: [] };
      };

      const badBaselines = [corruptedPath, summaryOnlyPath, badRulePath, symPath, dirPath];
      for (const badPath of badBaselines) {
        await expect(
          handleDiff(
            'ff-1',
            {
              beforeReportJsonPath: badPath,
              scan: { urls: ['https://example.test/'], outDir: outSafe },
            },
            { runWebScan: mockRunner, readOptions: { allowedRootDir: sandbox } },
          ),
        ).rejects.toThrow(McpInvalidParamsError);
      }

      // Oversized baseline must reject BEFORE scan
      const hugePath = join(sandbox, 'huge.json');
      writeFileSync(hugePath, validRaw);
      await expect(
        handleDiff(
          'ff-huge',
          {
            beforeReportJsonPath: hugePath,
            scan: { urls: ['https://example.test/'], outDir: outSafe },
          },
          { runWebScan: mockRunner, readOptions: { allowedRootDir: sandbox, maxBytes: 128 } },
        ),
      ).rejects.toThrow(McpInvalidParamsError);

      // Strict Fail-Fast guarantee: scanner was NEVER invoked on any rejected input
      expect(scanCalls).toBe(0);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('blocks baseline overwrite attacks (same dir, hardlink same inode, symlink report.json) BEFORE scan with zero file mutation', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'caliper-diff-overwrite-'));
    try {
      const baseDir = join(sandbox, 'baseline-dir');
      mkdirSync(baseDir, { recursive: true });
      const baselinePath = join(baseDir, 'report.json');
      const originalBytes = makeValidBaselineReportJson();
      writeFileSync(baselinePath, originalBytes);

      // Attack 1: outDir points directly at baseline-dir (would overwrite baseline-dir/report.json)
      // Attack 2: outDir has a hardlink sharing exact dev:ino with baselinePath
      const hardlinkDir = join(sandbox, 'hardlink-out');
      mkdirSync(hardlinkDir, { recursive: true });
      linkSync(baselinePath, join(hardlinkDir, 'report.json'));

      // Attack 3: outDir/report.json is a symlink pointing to baselinePath
      const symlinkOutDir = join(sandbox, 'symlink-out');
      mkdirSync(symlinkOutDir, { recursive: true });
      symlinkSync(baselinePath, join(symlinkOutDir, 'report.json'));

      // Attack 4: outDir itself is a symlink to baseDir
      const symlinkedDir = join(sandbox, 'symlinked-dir');
      symlinkSync(baseDir, symlinkedDir);

      let scanCalls = 0;
      const mockRunner = async () => {
        scanCalls++;
        return { results: [] };
      };

      for (const attackOutDir of [baseDir, hardlinkDir, symlinkOutDir, symlinkedDir]) {
        await expect(
          handleDiff(
            'atk',
            {
              beforeReportJsonPath: baselinePath,
              scan: { urls: ['https://example.test/'], outDir: attackOutDir },
            },
            { runWebScan: mockRunner, readOptions: { allowedRootDir: sandbox } },
          ),
        ).rejects.toThrow(McpInvalidParamsError);
      }

      // Scanner NEVER ran and original baseline bytes remain byte-for-byte intact
      expect(scanCalls).toBe(0);
      expect(readFileSync(baselinePath, 'utf8')).toBe(originalBytes);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});
