import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  analyzeAtomsAndOptical,
  captureAndroidDeviceSnapshots,
  createPixelImage,
  encodePng,
  loadAndroidDumpSnapshots,
  loadIosDumpSnapshots,
  parseAndroidLayersFromXml,
  parseAndroidUiAutomatorXml,
  parseIosLayersFromTree,
  scanMobileTarget,
} from '../src/index.js';

// Reconstructed from emulator/simulator geometry, not native driver dumps.
// Capture boundaries and synthetic changes are recorded in docs/NATIVE_VALIDATION.md.
const fixtures = fileURLToPath(new URL('./fixtures/native-layout/', import.meta.url));
const androidPath = join(fixtures, 'android-clock.xml');
const iosPath = join(fixtures, 'ios-list.json');
const clock = readFileSync(androidPath, 'utf8');
const density = 2.625;

// Exercise density discovery without starting a process or connecting to a device.
vi.mock('node:child_process', async importOriginal => {
  const { promisify } = await import('node:util');
  const execFile = Object.assign(vi.fn(), {
    [promisify.custom]: async (_file: string, args: string[]) => {
      switch (args.join(' ')) {
        case 'shell wm density': return { stdout: 'Physical density: 420' };
        case 'shell wm size': return { stdout: 'Physical size: 1080x2400' };
        case 'shell uiautomator dump /dev/tty': return { stdout: clock };
        default: throw new Error('No device in offline replay');
      }
    },
  });
  return { ...await importOriginal<typeof import('node:child_process')>(), execFile };
});

describe('Android clock window and navigation geometry', () => {
  it('retains the full dpi divisor when replaying driver responses without a screenshot', async () => {
    const [base] = await captureAndroidDeviceSnapshots();
    expect(base.scaleFactor).toBe(2.625);
    expect(base.screenSizePx).toEqual({ width: 1080, height: 2400 });
    expect(base.rawScreenshotPng).toBeUndefined();
    expect(base.atoms.find(a => a.text === 'e')?.rect.bottom).toBe(890.29);
  });

  it('keeps an inset foreground hint separate from the full window at 420 dpi', async () => {
    const flat = parseAndroidUiAutomatorXml(clock, { density });
    expect(flat.viewport).toEqual({ width: 411.43, height: 914.29 });
    expect(flat.atoms.filter(a => a.inNavContainer).map(a => a.text))
      .toEqual(['more', 'a', 'b', 'c', 'd', 'e']);
    expect(flat.atoms.some(a => a.hasDistinctSurface === false)).toBe(false);

    const { results } = await scanMobileTarget({
      platform: 'android', treePath: androidPath, density,
      spacingOptions: { safeAreaInsets: { top: 40, bottom: 34 } },
    });
    expect(results.map(r => r.layer?.kind)).toEqual(['base', 'popover']);
    const [base, hint] = results;
    expect(base).toMatchObject({ unit: 'dp', scaleFactor: density, viewport: { width: 411, height: 914 } });
    expect(hint.viewport).toEqual(base.viewport);
    expect(hint.layer?.anchor?.surfaceRect).toMatchObject({ left: 165.71, top: 12.19, right: 399.24 });
    expect(hint.analysis.decisions.map(d => d.selector))
      .toEqual(['TextView[text="hint"]', 'TextView[text="action"]']);
    expect(base.analysis.decisions).toHaveLength(7);
    const fab = base.analysis.decisions.find(d => d.selector === 'Button[text="fab"]')!;
    expect(fab.rect).toMatchObject({ width: 80, height: 80, bottom: 810.29 });
    const tabs = base.analysis.decisions.filter(d => d.selector.startsWith('FrameLayout'));
    expect(tabs.map(t => t.rect.left)).toEqual([0, 82.29, 164.57, 246.86, 329.14]);
    expect(tabs[0].rect.top - fab.rect.bottom).toBeCloseTo(16);
    expect(base.analysis.findings.filter(f => [
      'safe-area-violation', 'sibling-gap-inconsistent', 'element-crowded', 'element-overlap',
    ].includes(f.rule))).toEqual([]);
    expect(hint.analysis.findings.filter(f => f.rule === 'safe-area-violation').map(f => f.subject.text))
      .toEqual(['hint']);
  });

  it.each([
    [627, 'sibling-gap-inconsistent'],
    [669, 'element-overlap'],
  ] as const)('detects a changed tab edge at %i px as %s', (right, rule) => {
    // Move only the right edge of C by ±21 physical pixels (8 dp).
    const xml = clock.replace('[432,2169][648,2337]', `[432,2169][${right},2337]`);
    const [base] = parseAndroidLayersFromXml(xml, { density });
    const { findings } = analyzeAtomsAndOptical({ ...base, platform: 'android' });
    expect(findings.filter(f => f.rule === 'element-crowded')).toEqual([]);
    expect(findings.filter(f => f.rule === rule)).toMatchObject([{
      anchor: { text: 'c' }, subject: { text: 'd' }, deltaPx: 8,
      spacingMetrics: { unit: 'dp', highlightRect: { width: 8 } },
    }]);
  });
});

describe('Android extra frame display bounds', () => {
  const app = `<node class="FrameLayout" bounds="[0,0][1080,2400]">
    <node class="Button" text="main" bounds="[45,190][340,316]"/></node>`;
  const popup = `<node class="PopupWindow" bounds="[435,32][1048,348]">
    <node class="Button" text="action" bounds="[488,187][616,313]"/></node>`;

  it.each([true, false])('inherits exact px bounds without screenshots (split=%s)', async splitDetectedLayers => {
    const dir = await mkdtemp(join(tmpdir(), 'caliper-frames-'));
    try {
      const base = join(dir, 'base.xml');
      const first = join(dir, 'first.xml');
      const last = join(dir, 'last.xml');
      const wider = join(dir, 'wider.xml');
      await writeFile(base, `<hierarchy>${app}</hierarchy>`);
      await writeFile(first, `<hierarchy>${popup}${app}</hierarchy>`);
      await writeFile(last, `<hierarchy>${app}${popup}</hierarchy>`);
      // A plain window one pixel too wide must still be rejected as the main window.
      const oversized = popup.replace('PopupWindow', 'FrameLayout').replace('[435,32][1048,348]', '[0,0][1081,2400]');
      await writeFile(wider, `<hierarchy>${oversized}${app}</hierarchy>`);
      const { results } = await scanMobileTarget({
        platform: 'android', treePath: splitDetectedLayers ? androidPath : base, density, splitDetectedLayers,
        extraLayers: [first, last, wider, androidPath].map(treePath => ({ treePath, kind: 'popover', label: 'menu' })),
      });
      expect(results).toHaveLength(splitDetectedLayers ? 6 : 5);
      const extras = results.slice(-4);
      for (const frame of extras) {
        expect(frame.viewport).toMatchObject({ width: 411, height: 914 });
        expect(frame.analysis.findings.filter(f => f.rule === 'element-crowded')).toEqual([]);
      }
      expect(extras.map(r => r.analysis.decisions.map(d => d.selector))).toEqual([
        ['Button[text="action"]'], ['Button[text="action"]'], ['Button[text="action"]'],
        ['TextView[text="hint"]', 'TextView[text="action"]'],
      ]);
      expect(extras[0].layer?.anchor?.surfaceRect).toMatchObject({ left: 165.71, top: 12.19, right: 399.24 });
      expect(extras[1].layer?.anchor).toEqual(extras[0].layer?.anchor);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('prefers the frame PNG over explicit dimensions and inherits missing axes from the base PNG', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'caliper-frame-png-'));
    try {
      const treePath = join(dir, 'base.xml');
      const framePath = join(dir, 'frame.xml');
      const screenshotPath = join(dir, 'base.png');
      const extraPng = join(dir, 'extra.png');
      await writeFile(treePath, `<hierarchy>${app.replace('2400', '2300')}</hierarchy>`);
      await writeFile(framePath, `<hierarchy>${popup}${app}</hierarchy>`);
      await writeFile(screenshotPath, encodePng(createPixelImage(1080, 2400)));
      await writeFile(extraPng, encodePng(createPixelImage(1200, 2500)));
      const frame = { treePath: framePath, kind: 'dropdown', label: 'menu' } as const;
      const sized = { ...frame, screenWidthPx: 1150, screenHeightPx: 2450 };
      const { results } = await scanMobileTarget({
        platform: 'android', treePath, screenshotPath, density: 2.8125, splitDetectedLayers: false,
        extraLayers: [{ ...sized, screenshotPath: extraPng }, sized, { ...frame, screenWidthPx: 1150 }, frame],
      });
      expect(results.map(r => [r.viewport.width, r.viewport.height])).toEqual([
        [384, 853], [427, 889], [409, 871], [409, 853], [384, 853],
      ]);
      for (const extra of results.slice(1)) {
        expect(extra.analysis.decisions.map(d => d.selector)).toEqual(['Button[text="action"]']);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('Android navigation hit frames and optical walls', () => {
  function row(parent: string, count: number, gap: number, visible: boolean, centered = false) {
    const width = 96 * count + (count - 1) * gap;
    const top = parent === 'Toolbar' ? 24 : 420;
    const image = createPixelImage(width + 32, 480, [255, 255, 255, 255]);
    const paint = (x: number, y: number, w: number, h: number, color: number[]) => {
      for (let j = y; j < y + h; j++) {
        for (let i = x; i < x + w; i++) image.data.set(color, 4 * (j * image.width + i));
      }
    };
    const frames = Array.from({ length: count }, (_, i) => {
      const x = 16 + i * (96 + gap);
      paint(x, top, 96, 48, [25, 45, 120, 255]);
      paint(x + 1, top + 1, 94, 46, [50, 85, 190, 255]);
      for (let k = 0; k < 4; k++) {
        paint(x + (centered ? 29 : 16) + k * 10, top + (centered ? 18 : 10), 8, 12, [255, 255, 255, 255]);
      }
      return `<node class="FrameLayout" clickable="true" selected="${i === 0}" content-desc="item${i}"
          bounds="[${x},${top}][${x + 96},${top + 48}]">
        <node class="ImageView" visible-to-user="${visible}" bounds="[${x + 8},${top + 8}][${x + 88},${top + 40}]"/>
      </node>`;
    });
    const xml = `<hierarchy><node class="FrameLayout" bounds="[0,0][${image.width},480]">
      <node class="${parent}" bounds="[16,${top}][${width + 16},${top + 48}]">${frames.join('')}</node>
    </node></hierarchy>`;
    const [base] = parseAndroidLayersFromXml(xml, { density: 1 });
    const { findings } = analyzeAtomsAndOptical({ ...base, platform: 'android', decodedScreenshot: image });
    return {
      crowded: findings.filter(f => f.rule === 'element-crowded').length,
      vertical: findings.filter(f => f.rule === 'pill-text-vertical-asymmetry').length,
      horizontal: findings.filter(f => f.rule === 'pill-text-horizontal-asymmetry').length,
    };
  }

  it.each([true, false])('keeps toolbar walls with visible-to-user=%s inset children', visible => {
    expect(row('Toolbar', 2, 1, visible)).toEqual({ crowded: 1, vertical: 2, horizontal: 2 });
  });

  it('checks optical walls even on abutting bottom destinations and rejects weak evidence', () => {
    expect(row('BottomNavigationView', 3, 0, true)).toEqual({ crowded: 0, vertical: 3, horizontal: 3 });
    expect(row('BottomNavigationView', 3, 0, false)).toEqual({ crowded: 2, vertical: 3, horizontal: 3 });
    expect(row('BottomNavigationView', 3, 1, true, true)).toEqual({ crowded: 2, vertical: 0, horizontal: 0 });
  });
});

describe('Android plain window selection', () => {
  const app = `<node class="FrameLayout" bounds="[0,24][400,760]">
    <node class="Button" text="base" bounds="[20,100][120,148]"/></node>`;
  const popup = `<node class="FrameLayout" bounds="[0,0][420,820]">
    <node class="Button" text="item" bounds="[20,100][120,148]"/></node>`;
  const xml = `<hierarchy>${app}${popup}</hierarchy>`;

  it('does not use a matching axis to infer an oversized second axis', () => {
    const sameWidth = xml.replace('[420,820]', '[400,820]');
    const options = { density: 1, screenWidthPx: 400 };
    const [base, overlay] = parseAndroidLayersFromXml(sameWidth, options);
    expect(base.atoms.map(a => a.text)).toEqual(['base']);
    expect(overlay.viewport).toEqual({ width: 400, height: 760 });
    expect(parseAndroidUiAutomatorXml(sameWidth, options).viewport).toEqual(overlay.viewport);
  });

  it('requires screen or application evidence before replacing a small inset root', () => {
    const small = app.replace('[0,24][400,760]', '[10,24][240,260]');
    const tree = `<hierarchy>${small}${popup}</hierarchy>`;
    expect(parseAndroidUiAutomatorXml(tree, { density: 1 }).viewport).toEqual({ width: 240, height: 260 });
    const [base] = parseAndroidLayersFromXml(tree, { density: 1, screenWidthPx: 420, screenHeightPx: 820 });
    expect(base.atoms.map(a => a.text)).toEqual(['item']);
    const withContent = tree.replace('[0,0][420,820]">', `[0,0][420,820]">
      <node class="FrameLayout" resource-id="android:id/content" bounds="[0,24][420,800]"/>`);
    expect(parseAndroidUiAutomatorXml(withContent, { density: 1 }).viewport).toEqual({ width: 420, height: 820 });
  });

  it.each([
    [{ screenWidthPx: 400, screenHeightPx: 800 }, 800, 'right', 20],
    [{ screenWidthPx: 400 }, 760, 'bottom', 60],
    [{ screenHeightPx: 800 }, 800, 'right', 20],
    [{}, 760, 'bottom', 60],
  ] as const)('keeps the inset application with screen bounds %j', (dimensions, height, direction, deltaPx) => {
    const options = { density: 1, ...dimensions };
    const flat = parseAndroidUiAutomatorXml(xml, options);
    expect(flat.viewport).toEqual({ width: 400, height });
    const layers = parseAndroidLayersFromXml(xml, options);
    expect(layers.map(l => l.viewport)).toEqual([flat.viewport, flat.viewport]);
    expect(layers.map(l => l.atoms.map(a => a.text))).toEqual([['base'], ['item']]);
    const analysis = analyzeAtomsAndOptical({ ...layers[1], platform: 'android' });
    expect(analysis.findings).toMatchObject([{
      rule: 'popover-viewport-overflow', deltaPx, spacingMetrics: { direction },
    }]);
  });

  it('uses known dimensions even when the overflowing window comes first', async () => {
    const reversed = `<hierarchy>${popup}${app}</hierarchy>`;
    for (const dimensions of [{ screenWidthPx: 400 }, { screenHeightPx: 800 }]) {
      const [base] = parseAndroidLayersFromXml(reversed, { density: 1, ...dimensions });
      expect(base.atoms.map(a => a.text)).toEqual(['base']);
    }
    const dir = await mkdtemp(join(tmpdir(), 'caliper-windows-'));
    try {
      const treePath = join(dir, 'windows.xml');
      const screenshotPath = join(dir, 'screen.png');
      await writeFile(treePath, reversed);
      await writeFile(screenshotPath, encodePng(createPixelImage(400, 800)));
      const [base] = await loadAndroidDumpSnapshots({ treePath, density: 1, screenshotPath });
      expect(base.atoms.map(a => a.text)).toEqual(['base']);
      const [flat] = await loadAndroidDumpSnapshots({
        treePath, density: 1, screenHeightPx: 800, splitDetectedLayers: false,
      });
      expect(flat.viewport).toMatchObject({ width: 400, height: 800 });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('Android physical button dimensions', () => {
  function buttons(w: number, h: number) {
    const nodes = Array.from({ length: 441 }, (_, i) => {
      const x = 15 + i % 21;
      const y = 200 + Math.floor(i / 21);
      return `<node class="Button" clickable="true" bounds="[${x},${y}][${x + w},${y + h}]"/>`;
    });
    return parseAndroidUiAutomatorXml(
      `<hierarchy><node class="FrameLayout" bounds="[0,0][1080,2400]">${nodes.join('')}</node></hierarchy>`,
      { density },
    ).atoms;
  }

  it('keeps all 21 × 21 translations of a 209 px square at 420 dpi', () => {
    const atoms = buttons(209, 209);
    expect(atoms).toHaveLength(441);
    expect(atoms.slice(0, 2).map(a => a.rect.width)).toEqual([79.62, 79.61]);
  });

  it('rejects non-square and over-80 dp controls at every translation', () => {
    expect(buttons(210, 209)).toHaveLength(0);
    expect(buttons(211, 211)).toHaveLength(0);
  });
});

describe('iOS fractional list geometry', () => {
  it('preserves point coordinates across a 3x scan and a synthetic 2x PNG', async () => {
    const { results: [page, extra] } = await scanMobileTarget({
      platform: 'ios', treePath: iosPath, scaleFactor: 3,
      extraLayers: [{ treePath: iosPath, kind: 'tab-panel', label: 'list' }],
      spacingOptions: { safeAreaInsets: { top: 80, bottom: 34 } },
    });
    expect(page).toMatchObject({ unit: 'pt', scaleFactor: 3, viewport: { width: 402, height: 874 } });
    expect(extra).toMatchObject({ unit: 'pt', scaleFactor: 3, viewport: page.viewport });
    expect(extra.analysis.decisions.map(d => d.rect)).toEqual(page.analysis.decisions.map(d => d.rect));
    expect(page.analysis.decisions.map(d => d.rect.top))
      .toEqual([62, 560.33, 612.67, 665, 717.33, 769.67, 822]);
    expect(page.analysis.findings.filter(f => f.rule === 'element-overlap')).toEqual([]);
    // Back is inside the artificial top inset but belongs to NavigationBar.
    expect(page.analysis.findings.filter(f => f.rule === 'safe-area-violation')).toMatchObject([{
      subject: { text: 'f' }, deltaPx: 34.33,
      spacingMetrics: { direction: 'bottom', safeAreaLineY: 840, unit: 'pt' },
    }]);

    const dir = await mkdtemp(join(tmpdir(), 'caliper-native-'));
    try {
      const screenshotPath = join(dir, 'blank.png');
      await writeFile(screenshotPath, encodePng(createPixelImage(804, 1748)));
      const [snapshot] = await loadIosDumpSnapshots({ treePath: iosPath, screenshotPath });
      expect(snapshot.scaleFactor).toBe(2);
      expect(snapshot.atoms.map(a => a.rect)).toEqual(page.analysis.decisions.map(d => d.rect));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('detects a 6 pt collision across separate collection cells', () => {
    const tree = JSON.parse(readFileSync(iosPath, 'utf8'));
    const last = tree.value.children[1].children.at(-1);
    last.rect.y -= 6;
    last.children[0].rect.y -= 6;
    const [base] = parseIosLayersFromTree(tree);
    const { findings } = analyzeAtomsAndOptical({ ...base, platform: 'ios' });
    expect(findings.filter(f => f.rule === 'element-overlap')).toMatchObject([{
      anchor: { text: 'e' }, subject: { text: 'f' }, deltaPx: 6,
      spacingMetrics: { unit: 'pt', highlightRect: { top: 816, width: 370, height: 6 } },
    }]);
  });
});

describe('synthetic landscape edge controls', () => {
  for (const platform of ['android', 'ios'] as const) {
    it.each([0, 6])(`${platform} keeps coincident controls in separate layers at %i units of overflow`, offset => {
      // Same 800 × 400 layout, encoded at 2 px/dp on Android and directly in pt on iOS.
      const layers = platform === 'android'
        ? parseAndroidLayersFromXml(`<hierarchy rotation="1">
            <node class="android.widget.FrameLayout" bounds="[0,0][1600,800]">
              <node class="android.widget.Button" text="base" bounds="[1440,320][1560,416]"/>
              <node class="android.widget.PopupMenu" bounds="[1400,280][${1600 + 2 * offset},460]">
                <node class="android.widget.Button" text="item" bounds="[1440,320][1560,416]"/>
              </node>
            </node>
          </hierarchy>`, { density: 2 })
        : parseIosLayersFromTree({
            type: 'Window', rect: { x: 0, y: 0, width: 800, height: 400 },
            children: [
              { type: 'Button', name: 'base', rect: { x: 720, y: 160, width: 60, height: 48 } },
              { type: 'Menu', rect: { x: 700, y: 140, width: 100 + offset, height: 90 }, children: [
                { type: 'MenuItem', name: 'item', rect: { x: 720, y: 160, width: 60, height: 48 } },
              ] },
            ],
          });
      expect(layers.map(l => [l.layer.kind, l.atoms.map(a => a.text)]))
        .toEqual([['base', ['base']], ['menu', ['item']]]);
      expect(layers[0].atoms[0].rect).toEqual(layers[1].atoms[0].rect);
      const [base, menu] = layers.map(layer => analyzeAtomsAndOptical({ ...layer, platform }));
      expect(menu.viewport).toEqual({ width: 800, height: 400 });
      expect(base.findings).toEqual([]);
      expect(menu.findings).toMatchObject(offset ? [{
        rule: 'popover-viewport-overflow', deltaPx: offset,
        spacingMetrics: { direction: 'right', unit: platform === 'android' ? 'dp' : 'pt' },
      }] : []);
    });
  }
});
