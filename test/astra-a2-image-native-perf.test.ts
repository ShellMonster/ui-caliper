import { link, mkdir, mkdtemp, open, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { afterEach, expect, it, vi } from 'vitest';
import { loadAndroidDumpSnapshot } from '../src/adapters/android/offline.js';
import { captureIosDeviceSnapshots } from '../src/adapters/ios/drivers.js';
import { loadIosDumpSnapshot } from '../src/adapters/ios/offline.js';
import { MAX_IOS_TREE_BYTES } from '../src/adapters/ios/types.js';
import { scanMacOSWindow } from '../src/adapters/macos/scan.js';
import { scanMobileTarget } from '../src/adapters/mobile.js';
import { drawRedlineOnPixelImage, renderFindingCropPngFromImage } from '../src/core/offscreen-redline.js';
import { createPixelImage, createPngFrame, cropPixelImage, decodePng, encodePng, framePixels, MAX_PNG_INPUT_BYTES } from '../src/core/png-codec.js';
import type { OverlayDto } from '../src/core/types/l0/overlay.js';
import { writeScanReportFiles } from '../src/runtime/report-writer.js';
import { analyzeCaptureSnapshot } from '../src/runtime/node-pipeline.js';

const trackedFrames = vi.hoisted(() => [] as Array<{
  readonly pixels: Map<Buffer, unknown>;
  peakSize: number;
  released: boolean;
}>);

vi.mock('../src/core/png-codec.js', async (importOriginal) => {
  const codec = await importOriginal<typeof import('../src/core/png-codec.js')>();
  return {
    ...codec,
    createPngFrame() {
      const frame = codec.createPngFrame();
      const pixels = codec.framePixels(frame.options)!;
      const entry = { pixels, peakSize: 0, released: false };
      const origSet = pixels.set.bind(pixels);
      pixels.set = (key, value) => {
        const out = origSet(key, value);
        entry.peakSize = Math.max(entry.peakSize, pixels.size);
        return out;
      };
      const origRelease = frame.release;
      trackedFrames.push(entry);
      return {
        options: frame.options,
        release() {
          entry.released = true;
          origRelease();
        },
      };
    },
  };
});

vi.mock('node:zlib', async (importOriginal) => {
  const zlib = await importOriginal<typeof import('node:zlib')>();
  return { ...zlib, inflateSync: vi.fn(zlib.inflateSync) };
});

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, mkdir: vi.fn(fs.mkdir), open: vi.fn(fs.open), writeFile: vi.fn(fs.writeFile) };
});

// A fake idb creates a sparse file at the limit. Grow it after stat to exercise
// the stream byte counter even when the size check succeeds.
vi.mock('node:child_process', async (importOriginal) => {
  const cp = await importOriginal<typeof import('node:child_process')>();
  const fs = await import('node:fs/promises');
  const { promisify } = await import('node:util');
  const execFile = Object.assign(vi.fn(), {
    [promisify.custom]: async (cmd: string, args: string[]) => {
      if (cmd !== 'idb' || args[0] !== 'screenshot') throw new Error('Unexpected command');
      const path = args.at(-1)!;
      await fs.writeFile(path, '');
      await fs.truncate(path, 64 * 1024 * 1024);
    },
  });
  return { ...cp, execFile };
});

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return {
    ...fs,
    createReadStream(path: string) {
      if (path.endsWith('screen.png')) fs.appendFileSync(path, 'x');
      return fs.createReadStream(path);
    },
  };
});

const iosTree = JSON.stringify({
  type: 'XCUIElementTypeApplication', rect: { x: 0, y: 0, width: 393, height: 852 },
  children: [{ type: 'XCUIElementTypeButton', label: 'Buy', rect: { x: 40, y: 100, width: 100, height: 44 } }],
});
const androidTree = `<hierarchy>
  <node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
    <node class="android.widget.Button" clickable="true" text="Base" bounds="[60,300][420,444]"/>
    <node class="androidx.appcompat.app.AlertDialog" bounds="[90,480][990,1800]">
      <node class="android.widget.Button" clickable="true" text="Outer" bounds="[150,540][510,684]"/>
      <node class="android.widget.DropDownListView" bounds="[150,720][690,1140]">
        <node class="android.widget.CheckedTextView" text="One" bounds="[162,732][678,864]"/>
        <node class="android.widget.CheckedTextView" text="Two" bounds="[162,876][678,1008]"/>
      </node>
    </node>
  </node>
</hierarchy>`;

let dir: string | undefined;
async function files(tree: string, png?: Buffer) {
  dir = await mkdtemp(join(tmpdir(), 'caliper-frame-'));
  const treePath = join(dir, 'tree.txt');
  const screenshotPath = join(dir, 'screen.png');
  await writeFile(treePath, tree);
  if (png) await writeFile(screenshotPath, png);
  return { treePath, screenshotPath };
}

afterEach(async () => {
  trackedFrames.length = 0;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

it.each([true, false])('retains WDA geometry after a seven-byte PNG (split=%s)', async splitDetectedLayers => {
  const bad = Buffer.from('invalid');
  const [snapshot] = await captureIosDeviceSnapshots({
    driver: 'wda', splitDetectedLayers,
    parseOptions: splitDetectedLayers ? { scaleFactor: 2 } : {},
    _hooks: {
      fetchWdaTree: async () => iosTree,
      fetchWdaScreenshot: async () => bad,
      isSimulatorUdid: async () => false,
    },
  });
  expect(snapshot.atoms).toHaveLength(1);
  expect(snapshot.rawScreenshotPng).toBeUndefined();
  expect(snapshot.deviceInfo?.screenshotError).toMatch(/wda screenshot: Invalid PNG signature/);
  const result = await analyzeCaptureSnapshot(snapshot);
  expect(result.analysis.coverage?.atoms.retained).toBe(1);
  expect(result.analysis.coverage?.optical.disabledReason).toBe('no-screenshot');
  await expect(loadIosDumpSnapshot({ ...await files(iosTree, bad), scaleFactor: 2 })).rejects.toThrow(/signature/);
});

it.each([1, 4000])('discards a valid %i × 1 PNG with an unusable live scale', async width => {
  const png = encodePng(createPixelImage(width, 1));
  for (const splitDetectedLayers of [true, false]) {
    const [snapshot] = await captureIosDeviceSnapshots({
      driver: 'wda', splitDetectedLayers,
      _hooks: {
        fetchWdaTree: async () => iosTree, fetchWdaScreenshot: async () => png,
        isSimulatorUdid: async () => false,
      },
    });
    expect(snapshot.rawScreenshotPng).toBeUndefined();
    expect(snapshot.scaleFactor).toBe(3);
    expect(snapshot.deviceInfo?.screenshotError).toContain(`scaleFactor ${width === 1 ? 0 : 10.18}`);
    const { analysis } = await analyzeCaptureSnapshot(snapshot);
    expect(analysis.coverage?.atoms.retained).toBe(1);
    expect(analysis.coverage?.optical.disabledReason).toBe('no-screenshot');
  }
  await expect(loadIosDumpSnapshot(await files(iosTree, png))).rejects.toThrow(/scaleFactor/);
});

it('retains primary failure evidence and identifies a successful simctl fallback', async () => {
  const png = encodePng(createPixelImage(786, 1704));
  const [snapshot] = await captureIosDeviceSnapshots({
    driver: 'wda',
    _hooks: {
      fetchWdaTree: async () => iosTree, fetchWdaScreenshot: async () => Buffer.from('invalid'),
      isSimulatorUdid: async () => true, captureSimctlScreenshot: async () => png,
    },
  });
  expect(snapshot.rawScreenshotPng).toBe(png);
  expect(snapshot.scaleFactor).toBe(2);
  expect(snapshot.deviceInfo).toMatchObject({
    driver: 'wda', screenshotError: expect.stringMatching(/wda screenshot: Invalid PNG signature.*simctl/),
  });
});

it('stops idb screenshot streaming if the file grows one byte beyond the limit after stat', async () => {
  const [snapshot] = await captureIosDeviceSnapshots({
    driver: 'idb',
    _hooks: { fetchIdbTree: async () => iosTree, isSimulatorUdid: async () => false },
  });
  expect(snapshot.atoms).toHaveLength(1);
  expect(snapshot.rawScreenshotPng).toBeUndefined();
  expect(snapshot.deviceInfo?.screenshotError).toContain(`idb screenshot exceeds limit ${MAX_PNG_INPUT_BYTES}`);
  expect(inflateSync).not.toHaveBeenCalled();
});

it('cancels a chunked WDA tree at the byte limit without waiting for EOF', async () => {
  const cancel = vi.fn();
  const chunk = new Uint8Array(1024 * 1024);
  let sent = 0;
  vi.stubGlobal('fetch', async () => new Response(new ReadableStream({
    pull(controller) {
      controller.enqueue(chunk);
      sent += chunk.length;
    },
    cancel,
  })));
  await expect(captureIosDeviceSnapshots({ driver: 'wda' })).rejects.toThrow(/source exceeds limit/);
  expect(cancel).toHaveBeenCalledOnce();
  expect(sent).toBeLessThanOrEqual(MAX_IOS_TREE_BYTES + 2 * chunk.length);
});

it('rejects an oversized WDA screenshot header before reading the body', async () => {
  const cancel = vi.fn();
  vi.stubGlobal('fetch', async () => new Response(new ReadableStream({ cancel }), {
    headers: { 'content-length': '100000000' },
  }));
  const [snapshot] = await captureIosDeviceSnapshots({
    driver: 'wda', _hooks: { fetchWdaTree: async () => iosTree, isSimulatorUdid: async () => false },
  });
  expect(cancel).toHaveBeenCalledOnce();
  expect(snapshot.deviceInfo?.screenshotError).toMatch(/screenshot exceeds limit/);
  expect(snapshot.atoms).toHaveLength(1);
});

it('inflates once across three Android layers, and once again for a separate frame', async () => {
  const paths = await files(androidTree, encodePng(createPixelImage(5120, 2880)));
  const options = { ...paths, platform: 'android', density: 2, checkPillOptical: false, captureScreenshots: 'never' } as const;
  const { results } = await scanMobileTarget(options);
  expect(results.map(r => r.analysis.coverage?.atoms.retained)).toEqual([1, 1, 2]);
  expect(inflateSync).toHaveBeenCalledTimes(1);
  vi.clearAllMocks();
  const multi = await scanMobileTarget({
    ...options, extraLayers: [{ ...paths, label: 'Second frame', kind: 'dialog' }],
  });
  expect(multi.results).toHaveLength(4);
  expect(inflateSync).toHaveBeenCalledTimes(2);
});

it('reuses validated pixels in the iOS and macOS runtimes', async () => {
  const paths = await files(iosTree, encodePng(createPixelImage(786, 1704)));
  const ios = await scanMobileTarget({ ...paths, platform: 'ios' });
  expect(ios.results[0].scaleFactor).toBe(2);
  expect(inflateSync).toHaveBeenCalledTimes(1);
  await writeFile(paths.screenshotPath, encodePng(createPixelImage(1440, 920)));
  const mac = await scanMacOSWindow({
    captureJsonPath: 'test/fixtures/macos-capture/retina-window-full.json',
    screenshotPath: paths.screenshotPath,
  });
  expect(mac.snapshot.macos.screenshotValidated).toBe(true);
  expect(inflateSync).toHaveBeenCalledTimes(2);
});

it('preserves edge provenance in snapshots, coverage, and safe-area findings', async () => {
  const { treePath } = await files(`<hierarchy>
    <node class="android.widget.FrameLayout" bounds="[0,0][400,800]">
      <node class="android.view.View" resource-id="android:id/statusBarBackground" bounds="[0,0][400,24]"/>
      <node class="android.view.View" resource-id="android:id/navigationBarBackground" bounds="[0,764][400,800]"/>
      <node class="android.widget.Button" text="Buy" clickable="true" bounds="[50,730][200,780]"/>
    </node></hierarchy>`);
  const snap = await loadAndroidDumpSnapshot({
    treePath, density: 1, nativeMeasurements: { windowSafeAreaInsets: { top: 42, left: 0 } },
  });
  expect(snap.safeArea).toEqual({
    insets: { top: 42, bottom: 36, left: 0 }, source: 'window-insets',
    edgeSources: { top: 'window-insets', bottom: 'accessibility-tree', left: 'window-insets' },
  });
  const { analysis } = await analyzeCaptureSnapshot(snap);
  expect(analysis.coverage?.safeArea).toMatchObject({
    status: 'measured',
    top: { inset: 42, source: 'window-insets', confirmed: true },
    bottom: { inset: 36, source: 'accessibility-tree', confirmed: true },
  });
  expect(analysis.findings.find(f => f.rule === 'safe-area-violation')?.spacingMetrics)
    .toMatchObject({ direction: 'bottom', evidenceSource: 'accessibility-tree' });
  const override = await analyzeCaptureSnapshot(snap, {
    spacingOptions: {
      snapshotSafeArea: {
        insets: { top: 50, bottom: 38 }, source: 'accessibility-tree',
        edgeSources: { top: 'accessibility-tree', bottom: 'window-insets' },
      },
    },
  });
  expect(override.analysis.coverage?.safeArea).toMatchObject({
    top: { inset: 50, source: 'accessibility-tree' },
    bottom: { inset: 38, source: 'window-insets' },
  });
  expect(override.analysis.findings.find(f => f.rule === 'safe-area-violation')?.spacingMetrics)
    .toMatchObject({ direction: 'bottom', evidenceSource: 'window-insets' });
  const plainOverride = await analyzeCaptureSnapshot(snap, {
    spacingOptions: { snapshotSafeArea: { insets: { top: 50 }, source: 'accessibility-tree' } },
  });
  expect(plainOverride.analysis.coverage?.safeArea.top?.source).toBe('accessibility-tree');
  const explicit = await analyzeCaptureSnapshot(snap, { spacingOptions: { safeAreaInsets: { bottom: 0 } } });
  expect(explicit.analysis.coverage?.safeArea.bottom).toEqual({ inset: 0, source: 'explicit-config', confirmed: true });
});

async function artifactScanOptions() {
  const tree = `<hierarchy>
    <node class="android.widget.FrameLayout" bounds="[0,0][400,800]">
      <node class="android.widget.Button" text="Top" clickable="true" bounds="[40,80][140,116]"/>
      <node class="android.widget.Button" text="Middle" clickable="true" bounds="[40,360][140,396]"/>
      <node class="android.widget.Button" text="Bottom" clickable="true" bounds="[40,675][140,711]"/>
    </node></hierarchy>`;
  const paths = await files(tree, encodePng(createPixelImage(400, 800)));
  return {
    ...paths, platform: 'android', density: 1, checkPillOptical: false,
    outDir: dirname(paths.treePath), captureScreenshots: 'always',
  } as const;
}

it.each(['same path', 'symlink', 'hard link'])('never overwrites an extra frame input (%s)', async alias => {
  const options = await artifactScanOptions();
  const extra = { treePath: options.treePath, kind: 'dialog', label: 'Extra' } as const;
  const warmup = await scanMobileTarget({ ...options, extraLayers: [extra] });
  const fullPath = warmup.results[0].screenshotPath!;
  const input = alias === 'same path' ? fullPath : join(options.outDir, 'bad.png');
  const bad = Buffer.from('invalid');
  await rm(fullPath);
  await writeFile(input, bad);
  if (alias === 'symlink') await symlink(input, fullPath);
  if (alias === 'hard link') await link(input, fullPath);
  await expect(scanMobileTarget({
    ...options, extraLayers: [{ ...extra, screenshotPath: input }],
  })).rejects.toThrow(/Invalid PNG signature/);
  expect(await readFile(input)).toEqual(bad);
});

it('protects the primary tree and PNG from report and crop aliases', async () => {
  const options = await artifactScanOptions();
  const warmup = await scanMobileTarget(options);
  const crop = warmup.results[0].crops![0].screenshotPath;
  const tree = await readFile(options.treePath);
  const png = await readFile(options.screenshotPath);
  await rm(crop);
  await rm(warmup.reportJsonPath!);
  await link(options.screenshotPath, crop);
  await symlink(options.treePath, warmup.reportJsonPath!);
  const result = await scanMobileTarget(options);
  expect(result.reportWriteErrors).toHaveLength(2);
  expect(result.reportWriteErrors?.every(e => e.includes('conflicts with scan input'))).toBe(true);
  expect(result.results[0].crops?.map(c => c.screenshotPath)).not.toContain(crop);
  expect(await readFile(options.treePath)).toEqual(tree);
  expect(await readFile(options.screenshotPath)).toEqual(png);
});

it.each(['json', 'html'])('writes the other report when report.%s aliases an input', async ext => {
  const options = await artifactScanOptions();
  const conflict = join(options.outDir, `report.${ext}`);
  const tree = await readFile(options.treePath);
  await symlink(options.treePath, conflict);
  const result = await scanMobileTarget(options);
  expect(result.reportWriteErrors).toEqual([expect.stringContaining('conflicts with scan input')]);
  expect(result.reportWriteErrors![0]).toContain(conflict);
  expect(await readFile(options.treePath)).toEqual(tree);
  const other = ext === 'json' ? result.reportHtmlPath : result.reportJsonPath;
  expect(ext === 'json' ? result.reportJsonPath : result.reportHtmlPath).toBeUndefined();
  expect(other).toBe(join(options.outDir, ext === 'json' ? 'report.html' : 'report.json'));
  expect((await readFile(other!)).length).toBeGreaterThan(0);
});

it('refuses a late hard link inserted by mkdir before creating a new screenshot', async () => {
  const options = await artifactScanOptions();
  const target = (await scanMobileTarget(options)).results[0].screenshotPath!;
  const tree = await readFile(options.treePath);
  await rm(target);
  // The old path-only guard had already accepted the missing target here.
  vi.mocked(mkdir).mockImplementationOnce(async () => {
    await link(options.treePath, target);
    return undefined;
  });
  const result = await scanMobileTarget(options);
  expect(await readFile(options.treePath)).toEqual(tree);
  expect(result.results[0].screenshotPath).toBeUndefined();
  expect(result.reportWriteErrors).toEqual([expect.stringContaining('conflicts with scan input')]);
});

it('keeps an existing file pinned across a name swap immediately before truncation', async () => {
  const options = await artifactScanOptions();
  const target = (await scanMobileTarget(options)).results[0].screenshotPath!;
  const saved = join(options.outDir, 'original.png');
  const tree = await readFile(options.treePath);
  const png = await readFile(target);
  await writeFile(target, Buffer.alloc(png.length + 100));
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  // The exclusive create on `target` fails with EEXIST. Interpose on the 2nd open of `target`.
  let targetOpens = 0;
  vi.mocked(open).mockImplementation(async (path, flags, mode) => {
    const file = await fs.open(path, flags, mode);
    if (String(path) === target && ++targetOpens === 1) {
      const truncate = file.truncate.bind(file);
      vi.spyOn(file, 'truncate').mockImplementationOnce(async length => {
        await rename(target, saved);
        await link(options.treePath, target);
        return truncate(length);
      });
    }
    return file;
  });
  const result = await scanMobileTarget(options);
  expect(result.results[0].screenshotPath).toBeUndefined();
  expect(result.reportWriteErrors).toEqual([expect.stringContaining('changed during write')]);
  expect(await readFile(target)).toEqual(tree);
  expect(await readFile(saved)).toEqual(png);
});

it('creates and replaces both reports with the same bytes as the shared report renderer', async () => {
  const options = await artifactScanOptions();
  for (const lang of ['en', 'zh'] as const) {
    const result = await scanMobileTarget({ ...options, lang });
    expect(result.reportWriteErrors).toBeUndefined();
    const reference = await writeScanReportFiles(result.results, join(options.outDir, 'reference'), { lang });
    expect(await readFile(result.reportJsonPath!, 'utf8')).toBe(await readFile(reference.reportJsonPath!, 'utf8'));
    expect(await readFile(result.reportHtmlPath!, 'utf8')).toBe(await readFile(reference.reportHtmlPath!, 'utf8'));
  }
});

it.each(['overview', 'middle crop'])('preserves geometry and other files on ENOSPC writing the %s', async failure => {
  const options = await artifactScanOptions();
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
  const writer = vi.mocked(writeFile);
  if (failure === 'middle crop') writer.mockImplementationOnce(fs.writeFile).mockImplementationOnce(fs.writeFile);
  writer.mockRejectedValueOnce(Object.assign(new Error('ENOSPC: disk full'), { code: 'ENOSPC' }));
  const result = await scanMobileTarget(options);
  const view = result.results[0];
  expect(view.analysis.findings).toHaveLength(3);
  expect(result.reportWriteErrors).toEqual([expect.stringMatching(/\.png: ENOSPC/)]);
  if (failure === 'overview') expect(view.screenshotPath).toBeUndefined();
  else expect(await readFile(view.screenshotPath!)).toBeTruthy();
  const paths = view.crops!.map(c => c.screenshotPath);
  expect(paths).toHaveLength(failure === 'overview' ? 3 : 2);
  expect(view.analysis.findings.flatMap(f => f.cropScreenshotPath ?? []).sort()).toEqual([...paths].sort());
  for (const path of paths) expect((await readFile(path)).length).toBeGreaterThan(0);
  const persisted = JSON.parse(await readFile(result.reportJsonPath!, 'utf8'))[0];
  expect(persisted.screenshotPath).toBe(view.screenshotPath);
  expect(persisted.crops.map((c: { screenshotPath: string }) => c.screenshotPath)).toEqual(paths);
});

function chunk(name: string, data: Buffer) {
  const result = Buffer.alloc(12 + data.length);
  result.writeUInt32BE(data.length);
  result.write(name, 4);
  data.copy(result, 8);
  let crc = -1;
  for (const byte of result.subarray(4, -4)) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  result.writeUInt32BE((~crc) >>> 0, result.length - 4);
  return result;
}

// Forward filter known raw samples independently of the decoder. Every filter
// occurs twice, including Paeth across row swaps and a fresh None row after it.
function filteredPng(color: number, depth: number, interlace = 0, firstFilter = 0) {
  const width = 17, height = 10;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([depth, color, 0, 0, interlace], 8);
  const step = depth / 8;
  const bpp = [1, 0, 3, 1, 2, 0, 4][color] * step;
  const stride = width * bpp;
  const raw = Buffer.alloc(stride * height);
  const packed = Buffer.alloc((stride + 1) * height);
  const rgba: number[] = [];
  for (let y = 0; y < height; y++) {
    const filter = (y + firstFilter) % 5;
    packed[y * (stride + 1)] = filter;
    for (let i = 0; i < stride; i++) {
      const pos = y * stride + i;
      const value = raw[pos] = (pos * 31 + y * y * 13) % (color === 3 ? 2 : 256);
      const a = i >= bpp ? raw[pos - bpp] : 0;
      const b = raw[pos - stride] ?? 0;
      const c = i >= bpp ? raw[pos - stride - bpp] ?? 0 : 0;
      const distances = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      const nearest = [a, b, c][distances.indexOf(Math.min(...distances))];
      packed[pos + y + 1] = value - [0, a, b, Math.floor((a + b) / 2), nearest][filter];
    }
    for (let i = y * stride; i < (y + 1) * stride; i += bpp) {
      const v = raw[i];
      if (color === 3) rgba.push(...(v ? [255, 10, 30, 0] : [3, 4, 5, 255]));
      else if (color === 0 || color === 4) rgba.push(v, v, v, color === 4 ? raw[i + step] : 255);
      else rgba.push(v, raw[i + step], raw[i + 2 * step], color === 6 ? raw[i + 3 * step] : 255);
    }
  }
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    ...(color === 3 ? [chunk('PLTE', Buffer.from([3, 4, 5, 255, 10, 30])), chunk('tRNS', Buffer.from([255, 0]))] : []),
    chunk('IDAT', deflateSync(packed)), chunk('IEND', Buffer.alloc(0)),
  ]);
  return { png, rgba };
}

it.each([[0, 8], [2, 8], [3, 8], [4, 8], [6, 8], [0, 16], [2, 16], [4, 16], [6, 16]])(
  'reconstructs all five filters byte-for-byte for color %i at %i bits', (color, depth) => {
    const { png, rgba } = filteredPng(color, depth);
    expect(Array.from(decodePng(png).data)).toEqual(rgba);
  },
);

it.each([1, 2, 3, 4])('uses zero previous samples for first-row PNG filter %i', filter => {
  const { png, rgba } = filteredPng(2, 8, 0, filter);
  expect(Array.from(decodePng(png).data)).toEqual(rgba);
});

it('continues to reject Adam7 before inflation', () => {
  expect(() => decodePng(filteredPng(6, 8, 1).png)).toThrow(/Adam7/);
  expect(inflateSync).not.toHaveBeenCalled();
});

it.each([1, 2, 2.625])('matches full-frame dashed rails and clipped Unicode badges at %sx', scaleFactor => {
  const image = createPixelImage(Math.round(400 * scaleFactor), Math.round(800 * scaleFactor));
  for (let i = 0; i < image.data.length; i++) image.data[i] = (i * 17 + (i >>> 8)) & 255;
  const rect = { left: 10, top: 40, width: 380, height: 740, right: 390, bottom: 780, midX: 200, midY: 410 };
  const dto: OverlayDto = {
    hudTitle: '', metrics: { gridScore: 20, strongXRails: 0, strongYRails: 0, findingCount: 2 },
    xRails: [], yRails: [],
    findings: (['x', 'y'] as const).map((axis, i) => ({
      id: String(i), rule: i ? 'y-rail-row-misalign' : 'x-rail-left-drift', axis, severity: i ? 'warn' : 'error',
      badgeText: '边缘 Δ 1.2dp 🚀 Extra long label', subjectRect: rect, anchorRect: rect,
      railCoord: i ? 119.8 : 72.5, deltaPx: 1.2,
    })),
  };
  for (const clip of [
    { x: 37.51, y: 53.15, width: 123.25, height: 120.2 },
    { x: -3.5, y: -2.5, width: 80, height: 120 },
    { x: 310.5, y: 738.5, width: 112, height: 84 },
  ]) {
    const painted = drawRedlineOnPixelImage(image, dto, {
      scaleFactor, focusClip: clip, showGlobalRails: false, showHud: false,
    });
    const reference = cropPixelImage(painted, {
      x: Math.round(clip.x * scaleFactor), y: Math.round(clip.y * scaleFactor),
      width: Math.round(clip.width * scaleFactor), height: Math.round(clip.height * scaleFactor),
    });
    const actual = decodePng(renderFindingCropPngFromImage(image, dto, clip, scaleFactor));
    expect([actual.width, actual.height]).toEqual([reference.width, reference.height]);
    expect(Buffer.from(actual.data).equals(Buffer.from(reference.data))).toBe(true);
  }
});

it('releases decoded mobile PNG frames in finally when analyzeCaptureSnapshot throws', async () => {
  dir = await mkdtemp(join(tmpdir(), 'caliper-mobile-frame-err-'));
  const screenshotPath = join(dir, 'android-clock.png');
  await writeFile(screenshotPath, encodePng(createPixelImage(1080, 2400, [245, 245, 245, 255])));

  trackedFrames.length = 0;
  await expect(
    scanMobileTarget({
      platform: 'android',
      treePath: join(process.cwd(), 'test/fixtures/native-layout/android-clock.xml'),
      screenshotPath,
      analyzerOptions: { maxAtoms: 0 },
    }),
  ).rejects.toThrow(/maxAtoms/);

  expect(trackedFrames.length).toBeGreaterThan(0);
  expect(trackedFrames.some((f) => f.peakSize > 0)).toBe(true);
  for (const frame of trackedFrames) {
    expect(frame.released).toBe(true);
    expect(frame.pixels.size).toBe(0);
  }
  void createPngFrame;
  void framePixels;
});

it('releases decoded macOS PNG frames in finally when analyzeCaptureSnapshot throws', async () => {
  dir = await mkdtemp(join(tmpdir(), 'caliper-macos-frame-err-'));
  const screenshotPath = join(dir, 'retina-window-full.png');
  await writeFile(screenshotPath, encodePng(createPixelImage(1440, 920, [245, 245, 245, 255])));

  trackedFrames.length = 0;
  await expect(
    scanMacOSWindow({
      captureJsonPath: join(process.cwd(), 'test/fixtures/macos-capture/retina-window-full.json'),
      screenshotPath,
      analyzerOptions: { maxAtoms: 0 },
    }),
  ).rejects.toThrow(/maxAtoms/);

  expect(trackedFrames.length).toBeGreaterThan(0);
  expect(trackedFrames.some((f) => f.peakSize > 0)).toBe(true);
  for (const frame of trackedFrames) {
    expect(frame.released).toBe(true);
    expect(frame.pixels.size).toBe(0);
  }
});
