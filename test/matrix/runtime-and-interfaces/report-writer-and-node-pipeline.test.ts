import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPixelImage, createPngFrame, encodePng } from '../../../src/core/png-codec.js';
import type { CaptureSnapshot } from '../../../src/core/types/analysis.js';
import type { PlatformKind, CoordUnit } from '../../../src/core/types/base.js';
import type { TypographySample } from '../../../src/core/types/typography.js';
import {
  analyzeCaptureSnapshot,
  attachCropPathsToAnalysis,
  buildCropArtifact,
  protectNativeInputs,
  sanitizeArtifactSlug,
  writeNativeReports,
} from '../../../src/runtime/node-pipeline.js';
import { nativeArtifactWriter, writeScanReportFiles } from '../../../src/runtime/report-writer.js';
import { readBoundedRegularFile, writeProtectedRegularFile } from '../../../src/runtime/safe-fs.js';
import { box as makeBox, makeAtom } from '../../properties/harness.js';

function withSandbox<T>(prefix: string, fn: (sandbox: string) => T | Promise<T>): Promise<T> {
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  return Promise.resolve()
    .then(() => fn(sandbox))
    .finally(() => {
      rmSync(sandbox, { recursive: true, force: true });
    });
}

function makeTypoSample(id: string, fontSize: number, unit: CoordUnit = 'pt'): TypographySample {
  return {
    sampleId: id,
    atomId: id,
    source: 'native-bridge',
    selector: `[data-testid="${id}"]`,
    label: `Text ${id}`,
    role: 'body-prose',
    fontSize,
    unit,
    fontWeight: 400,
    lineHeight: fontSize * 1.5,
    script: 'latin',
    rect: makeBox(24, 24, 200, 24),
  };
}

function makeBaseSnapshot(
  platform: PlatformKind,
  unit: CoordUnit,
  withFinding: boolean,
  overrides: Partial<CaptureSnapshot> = {},
): CaptureSnapshot {
  const groupOpts = { directParentId: 'grp', controlGroupId: 'grp', hasDistinctSurface: true };
  const atoms = withFinding
    ? [
        makeAtom('btn-1', 24, 40, 120, 48, groupOpts),
        makeAtom('btn-2', 24, 104, 120, 48, groupOpts),
        makeAtom('btn-3', 31, 168, 120, 48, groupOpts), // 7px X-rail left drift
      ]
    : [
        makeAtom('btn-1', 24, 40, 120, 48, groupOpts),
        makeAtom('btn-2', 24, 104, 120, 48, groupOpts),
        makeAtom('btn-3', 24, 168, 120, 48, groupOpts),
      ];
  return {
    platform,
    unit,
    scaleFactor: 1,
    target: `${platform}://home`,
    title: `${platform} Home`,
    viewport: { id: 'v1', label: 'v1', width: 400, height: 320 },
    atoms,
    ...overrides,
  };
}

describe('report-writer: protectNativeInputs refresh, alias rejection, and HTML failure isolation', () => {
  it('refreshes input inodes when a builder unlinks and recreates an input file before artifact writes', async () => {
    await withSandbox('caliper-protect-', async (sandbox) => {
      const stringInput = join(sandbox, 'tree.xml');
      const pinnedInput = join(sandbox, 'shot.png');
      writeFileSync(stringInput, '<hierarchy v="1"/>');
      writeFileSync(pinnedInput, 'png-v1');
      const { pinned } = await readBoundedRegularFile(pinnedInput, {
        maxBytes: 1024,
        label: 'shot',
      });

      const checker = await protectNativeInputs([stringInput, pinned, undefined]);

      // Simulate atomic rebuild replacing stringInput with a brand-new inode.
      unlinkSync(stringInput);
      writeFileSync(stringInput, '<hierarchy v="2"/>');

      await expect(
        writeProtectedRegularFile(stringInput, 'TAMPERED', checker),
      ).rejects.toThrow(/conflicts with scan input/);
      expect(readFileSync(stringInput, 'utf8')).toBe('<hierarchy v="2"/>');

      // Hardlink pointing to the pinned input is also blocked before truncation.
      const hardlinkOut = join(sandbox, 'aliased.png');
      linkSync(pinnedInput, hardlinkOut);
      await expect(
        writeProtectedRegularFile(hardlinkOut, 'TAMPERED', checker),
      ).rejects.toThrow(/conflicts with scan input/);
      expect(readFileSync(pinnedInput, 'utf8')).toBe('png-v1');
    });
  });

  it('rejects hardlink alias between report.json and report.html in writeNativeReports and isolates HTML failure in writeScanReportFiles', async () => {
    await withSandbox('caliper-reports-', async (sandbox) => {
      const view = await analyzeCaptureSnapshot(makeBaseSnapshot('web', 'px', true));

      // outDir omitted returns empty object cleanly.
      const noOut = await writeNativeReports([view], undefined, 'en', undefined, []);
      expect(noOut).toEqual({});

      // Symlinked outDir refuses write and records error.
      const realTarget = join(sandbox, 'real-out');
      mkdirSync(realTarget, { recursive: true });
      const symOut = join(sandbox, 'sym-out');
      symlinkSync(realTarget, symOut);
      const symRes = await writeNativeReports([view], symOut, 'en', undefined, ['prior-err']);
      expect(symRes.reportJsonPath).toBeUndefined();
      expect(symRes.reportHtmlPath).toBeUndefined();
      expect(symRes.reportWriteErrors).toBeDefined();
      expect(symRes.reportWriteErrors![0]).toBe('prior-err');
      expect(symRes.reportWriteErrors![1]).toMatch(/Refusing symlink/);

      // Hardlink aliasing report.html to report.json: report.json writes, report.html fails with alias conflict.
      const aliasOut = join(sandbox, 'alias-out');
      mkdirSync(aliasOut, { recursive: true });
      const preJson = join(aliasOut, 'report.json');
      const preHtml = join(aliasOut, 'report.html');
      writeFileSync(preJson, 'placeholder');
      linkSync(preJson, preHtml);

      const aliasRes = await writeNativeReports([view], aliasOut, 'en', undefined, []);
      expect(aliasRes.reportJsonPath).toBe(preJson);
      expect(aliasRes.reportHtmlPath).toBeUndefined();
      expect(aliasRes.reportWriteErrors).toBeDefined();
      expect(aliasRes.reportWriteErrors!.length).toBe(1);
      expect(aliasRes.reportWriteErrors![0]).toMatch(/conflicts with written report/);
      // report.json must remain valid JSON (not overwritten by HTML).
      const parsedJson = JSON.parse(readFileSync(preJson, 'utf8'));
      expect(Array.isArray(parsedJson)).toBe(true);
      expect(parsedJson.length).toBe(1);

      // nativeArtifactWriter(rejectAliases=false) allows distinct writes; errors array captures failures.
      const writerErrors: string[] = [];
      const writer = nativeArtifactWriter(undefined, writerErrors, false);
      const okFile = join(sandbox, 'sub', 'a.txt');
      expect(await writer(okFile, () => 'hello')).toBe(okFile);
      expect(writerErrors).toEqual([]);

      // writeScanReportFiles isolates report.html directory collision while persisting report.json.
      const isoOut = join(sandbox, 'iso-out');
      mkdirSync(join(isoOut, 'report.html'), { recursive: true });
      const isoRes = await writeScanReportFiles([view], isoOut, { lang: 'en' });
      expect(isoRes.reportJsonPath).toBe(join(isoOut, 'report.json'));
      expect(isoRes.reportHtmlPath).toBeUndefined();
      expect(isoRes.errors.length).toBe(1);
      expect(isoRes.errors[0]).toMatch(/^write report\.html:/);
      expect(existsSync(join(isoOut, 'report.json'))).toBe(true);
      expect(JSON.parse(readFileSync(join(isoOut, 'report.json'), 'utf8')).length).toBe(1);

      // writeScanReportFiles rejects symlinked outDir cleanly.
      const badScanOut = await writeScanReportFiles([view], symOut, { lang: 'zh' });
      expect(badScanOut.reportJsonPath).toBeUndefined();
      expect(badScanOut.reportHtmlPath).toBeUndefined();
      expect(badScanOut.errors.length).toBe(1);
      expect(badScanOut.errors[0]).toMatch(/^mkdir\(/);
    });
  });
});

describe('node-pipeline: slug/crop helpers, 9-tier resolveNativeAppKey, screenshot/crop matrix, and truncation flags', () => {
  it('normalizes artifact slugs, formats zh/en crop summaries, and attaches crop paths immutably', async () => {
    expect(sanitizeArtifactSlug('https://app.example.com/a/b?x=1&y=2')).toBe('app_example_com_a_b_x_1_y_2');
    expect(sanitizeArtifactSlug('http://localhost:3000/foo---bar')).toBe('localhost_3000_foo---bar');
    expect(sanitizeArtifactSlug('___!!!///___')).toBe('capture');
    expect(sanitizeArtifactSlug('')).toBe('capture');
    expect(sanitizeArtifactSlug(`https://${'a'.repeat(80)}`).length).toBe(48);

    const view = await analyzeCaptureSnapshot(makeBaseSnapshot('web', 'px', true));
    const finding = view.analysis.findings[0];
    expect(finding).toBeDefined();

    const planned = {
      id: 'CROP-1',
      findings: [finding, { ...finding, id: 'F-EXTRA', message: 'Second msg' }],
      severity: finding.severity,
      clip: { x: 0, y: 0, width: 100, height: 100 },
    };
    const zhCrop = buildCropArtifact(planned, '/tmp/c.png', 'zh');
    const enCrop = buildCropArtifact(planned, '/tmp/c.png', 'en');
    expect(zhCrop.summary).toBe(`${finding.message}；Second msg`);
    expect(enCrop.summary).toBe(`${finding.message}; Second msg`);
    expect(zhCrop.rules).toEqual([finding.rule]);

    // Empty map returns exact original analysis reference.
    expect(attachCropPathsToAnalysis(view.analysis, new Map())).toBe(view.analysis);
    const enriched = attachCropPathsToAnalysis(view.analysis, new Map([[finding.id, '/tmp/c.png']]));
    expect(enriched.findings[0].cropScreenshotPath).toBe('/tmp/c.png');
    expect(view.analysis.findings[0].cropScreenshotPath).toBeUndefined();
  });

  it('enforces the full 9-level resolveNativeAppKey precedence chain and prevents unidentified bucket collisions', async () => {
    const sample = makeTypoSample('t1', 16);
    const runKey = async (extra: Record<string, unknown>): Promise<string> => {
      const snap = {
        ...makeBaseSnapshot('macos', 'pt', false, { typographySamples: [sample] }),
        ...extra,
      } as CaptureSnapshot;
      const res = await analyzeCaptureSnapshot(snap);
      expect(res.consistencyObservations).toBeDefined();
      expect(res.consistencyObservations!.length).toBeGreaterThan(0);
      expect(res.consistencyObservations![0].appKey).toBeDefined();
      return res.consistencyObservations![0].appKey!;
    };

    // 1. appId wins over everything else.
    expect(
      await runKey({
        appId: '  explicit.app  ',
        deviceInfo: { packageName: 'pkg.a', bundleId: 'bnd.a', appName: 'AppA', id: 'dev1', name: 'DevName' },
        macos: { window: { bundleId: 'mac.bnd', appName: 'MacApp' } },
      }),
    ).toBe('explicit.app');

    // 2. deviceInfo.packageName > bundleId
    expect(
      await runKey({
        appId: '   ',
        deviceInfo: { packageName: 'com.acme.android', bundleId: 'com.acme.ios', appName: 'AppA', id: 'd1', name: 'N1' },
      }),
    ).toBe('com.acme.android');

    // 3. deviceInfo.bundleId > appName
    expect(
      await runKey({
        deviceInfo: { bundleId: 'com.acme.ios', appName: 'AppA', id: 'd1', name: 'N1' },
      }),
    ).toBe('com.acme.ios');

    // 4. deviceInfo.appName > macos.window.bundleId
    expect(
      await runKey({
        deviceInfo: { appName: 'MyNativeApp', id: 'd1', name: 'N1' },
        macos: { window: { bundleId: 'com.mac.win', appName: 'MacWin' } },
      }),
    ).toBe('MyNativeApp');

    // 5. macos.window.bundleId > macos.window.appName
    expect(
      await runKey({
        deviceInfo: { id: 'd1', name: 'N1' },
        macos: { window: { bundleId: 'com.mac.win', appName: 'MacWin' } },
      }),
    ).toBe('com.mac.win');

    // 6. macos.window.appName > deviceInfo.id
    expect(
      await runKey({
        deviceInfo: { id: 'd1', name: 'N1' },
        macos: { window: { bundleId: ' ', appName: 'MacWindowApp' } },
      }),
    ).toBe('MacWindowApp');

    // 7. deviceInfo.id > deviceInfo.name
    expect(await runKey({ deviceInfo: { id: 'emulator-5554', name: 'Pixel 8' } })).toBe('emulator-5554');

    // 8. deviceInfo.name > unidentified fallback
    expect(await runKey({ deviceInfo: { name: 'iPhone 15 Pro' } })).toBe('iPhone 15 Pro');

    // 9. Two unidentified dumps with identical platform & target MUST receive distinct UUID-salted keys.
    const unidA = await runKey({});
    const unidB = await runKey({});
    expect(unidA).toMatch(/^unidentified:macos:macos:\/\/home#[0-9a-f-]{36}$/);
    expect(unidB).toMatch(/^unidentified:macos:macos:\/\/home#[0-9a-f-]{36}$/);
    expect(unidA).not.toBe(unidB);
  });

  it('exercises captureScreenshots x captureCrops x lang, framePixels cache hit, occlusion overflow, and truncation flags', async () => {
    await withSandbox('caliper-pipe-', async (sandbox) => {
      const solidPng = encodePng(createPixelImage(400, 320, [255, 255, 255, 255]));

      // 1. Clean snapshot with on-finding writes NEITHER screenshot NOR crops (kills `findings.length > 0` -> `>= 0`).
      const cleanOut = join(sandbox, 'clean-on-finding');
      const cleanRes = await analyzeCaptureSnapshot(
        makeBaseSnapshot('android', 'dp', false, {
          atoms: [makeAtom('solo-1', 24, 40, 120, 48, { directParentId: 'grp', controlGroupId: 'grp', hasDistinctSurface: true })],
          rawScreenshotPng: solidPng,
          typographySamples: [],
        }),
        { outDir: cleanOut, captureScreenshots: 'on-finding', captureCrops: true },
      );
      expect(cleanRes.analysis.findings).toEqual([]);
      expect(cleanRes.screenshotPath).toBeUndefined();
      expect(cleanRes.crops).toBeUndefined();
      expect(cleanRes.consistencyObservations).toBeUndefined();
      expect(cleanRes.probeVerdicts).toBeUndefined();

      // Aligned column emits probeVerdicts (kills `probeVerdictsOut.length > 0` -> `>= 0` in reverse).
      const verdictRes = await analyzeCaptureSnapshot(
        makeBaseSnapshot('android', 'dp', false, { rawScreenshotPng: solidPng }),
        { captureScreenshots: 'never' },
      );
      expect(verdictRes.probeVerdicts).toBeDefined();
      expect(verdictRes.probeVerdicts!.length).toBeGreaterThan(0);

      // 2. Clean snapshot with always writes screenshot only (no crops).
      const alwaysOut = join(sandbox, 'clean-always');
      const alwaysRes = await analyzeCaptureSnapshot(
        makeBaseSnapshot('ios', 'pt', false, { rawScreenshotPng: solidPng }),
        { outDir: alwaysOut, captureScreenshots: 'always', captureCrops: true },
      );
      expect(alwaysRes.screenshotPath).toBeDefined();
      expect(existsSync(alwaysRes.screenshotPath!)).toBe(true);
      expect(alwaysRes.crops).toBeUndefined();

      // 3. Finding snapshot with on-finding + crops + lang='en' attaches crop paths and writes PNGs.
      const findingOut = join(sandbox, 'finding-en');
      const findingRes = await analyzeCaptureSnapshot(
        makeBaseSnapshot('web', 'px', true, {
          rawScreenshotPng: solidPng,
          typographySamples: [makeTypoSample('body-1', 16, 'px')],
          typographyTruncated: true,
        }),
        { outDir: findingOut, captureScreenshots: 'on-finding', captureCrops: true, lang: 'en' },
      );
      expect(findingRes.analysis.findings.length).toBeGreaterThan(0);
      expect(findingRes.screenshotPath).toBeDefined();
      expect(existsSync(findingRes.screenshotPath!)).toBe(true);
      expect(findingRes.crops).toBeDefined();
      expect(findingRes.crops!.length).toBeGreaterThan(0);
      expect(findingRes.analysis.findings[0].cropScreenshotPath).toBe(findingRes.crops![0].screenshotPath);
      expect(findingRes.consistencyObservations).toBeDefined();
      expect(findingRes.consistencyObservations![0].complete).toBe(false);
      expect(findingRes.analysis.coverage?.typography?.truncated).toBe(true);

      // Decorative-only typographySamples yields 0 observations -> consistencyObservations omitted (undefined, not []).
      const decorativeOnlyRes = await analyzeCaptureSnapshot(
        makeBaseSnapshot('web', 'px', false, {
          atoms: [makeAtom('solo-dec', 24, 40, 120, 48, { directParentId: 'grp', controlGroupId: 'grp' })],
          typographySamples: [{ ...makeTypoSample('dec-1', 12, 'px'), role: 'excluded-decorative' }],
        }),
        { captureScreenshots: 'never' },
      );
      expect(decorativeOnlyRes.consistencyObservations).toBeUndefined();

      // 4. Finding snapshot with captureScreenshots='never' skips both screenshot and crops.
      const neverOut = join(sandbox, 'finding-never');
      const neverRes = await analyzeCaptureSnapshot(
        makeBaseSnapshot('web', 'px', true, { rawScreenshotPng: solidPng }),
        { outDir: neverOut, captureScreenshots: 'never', captureCrops: true },
      );
      expect(neverRes.screenshotPath).toBeUndefined();
      expect(neverRes.crops).toBeUndefined();

      // 5. Failed crop write (!saved guard): crop is NOT added to crops[] or attached to findings, error recorded.
      const failCropOut = join(sandbox, 'fail-crop');
      const failCropRes = await analyzeCaptureSnapshot(
        makeBaseSnapshot('macos', 'pt', true, { rawScreenshotPng: solidPng }),
        {
          outDir: failCropOut,
          captureScreenshots: 'on-finding',
          captureCrops: true,
          checkOutputPath: (target) => {
            if (target.includes(`${join('screenshots', 'crops')}`)) {
              throw new Error('blocked crop write');
            }
          },
        },
      );
      expect(failCropRes.screenshotPath).toBeDefined();
      expect(failCropRes.crops).toBeUndefined();
      expect(failCropRes.analysis.findings[0].cropScreenshotPath).toBeUndefined();
      expect(failCropRes.reportWriteErrors).toBeDefined();
      expect(failCropRes.reportWriteErrors!.some((e) => e.includes('blocked crop write'))).toBe(true);

      // 6. framePixels pre-decoded cache hit avoids decodePng() on a sentinel non-PNG buffer.
      const frame = createPngFrame();
      const sentinelBuf = Buffer.from('not-a-valid-png-must-use-cache');
      frame.options[Object.getOwnPropertySymbols(frame.options)[0] as never];
      // Populate via public createPngFrame + framePixels contract.
      const cachedImg = createPixelImage(400, 320, [240, 240, 240, 255]);
      const mapSym = Object.getOwnPropertySymbols(frame.options)[0];
      (frame.options as Record<symbol, Map<Buffer, ReturnType<typeof createPixelImage>>>)[mapSym].set(
        sentinelBuf,
        cachedImg,
      );
      const cachedRes = await analyzeCaptureSnapshot(
        makeBaseSnapshot('web', 'px', false, { rawScreenshotPng: sentinelBuf }),
        { ...frame.options, captureScreenshots: 'never' },
      );
      expect(cachedRes.analysis.coverage).toBeDefined();
      expect(cachedRes.analysis.coverage!.optical.executed).toBe(true);
      frame.release();

      // 7. opticalOcclusionOverflow: options override takes precedence over snapshot field.
      const ovRes = await analyzeCaptureSnapshot(
        makeBaseSnapshot('android', 'dp', false, {
          rawScreenshotPng: solidPng,
          opticalOcclusionOverflow: { count: 300, limit: 256 },
        }),
        {
          opticalOcclusionOverflow: { count: 512, limit: 256 },
          captureScreenshots: 'never',
        },
      );
      expect(ovRes.analysis.coverage).toBeDefined();
      expect(ovRes.analysis.coverage!.optical.executed).toBe(false);
      expect(ovRes.analysis.coverage!.optical.disabledReason).toBe('occlusion-limit-exceeded');
      expect(ovRes.analysis.coverage!.optical.occlusionCount).toBe(512);
      expect(ovRes.analysis.coverage!.optical.occlusionLimit).toBe(256);

      // 8. unlabeledIconTargetsTruncated propagates into L1 icon-control-accessible-name coverage.
      const iconAtom = makeAtom('icon-1', 24, 40, 32, 32, {
        isGraphicControl: true,
        controlTag: 'icon-button',
        accessibleNameState: 'empty',
      });
      const iconTruncRes = await analyzeCaptureSnapshot(
        makeBaseSnapshot('ios', 'pt', false, {
          unlabeledIconTargets: [iconAtom],
          unlabeledIconTargetsTruncated: 7,
        }),
        { analyzerOptions: { guidelines: 'auto' }, captureScreenshots: 'never' },
      );
      expect(iconTruncRes.analysis.guidelines).toBeDefined();
      expect(iconTruncRes.analysis.guidelines!.coverage.truncated).toBe(7);
    });
  });
});
