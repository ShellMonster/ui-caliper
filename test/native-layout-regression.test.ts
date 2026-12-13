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
    expect(base.rawScreenshotPng).toBeUndefined();
    expect(base.atoms.find(a => a.text === 'e')?.rect.bottom).toBe(890.29);
  });

  it('keeps an inset foreground hint separate from the full window at 420 dpi', async () => {
    const flat = parseAndroidUiAutomatorXml(clock, { density });
    expect(flat.viewport).toEqual({ width: 411.43, height: 914.29 });
    expect(flat.atoms.filter(a => a.inNavContainer).map(a => a.text))
      .toEqual(['more', 'a', 'b', 'c', 'd', 'e']);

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
    expect(findings.filter(f => f.rule === rule)).toMatchObject([{
      anchor: { text: 'c' }, subject: { text: 'd' }, deltaPx: 8,
      spacingMetrics: { unit: 'dp', highlightRect: { width: 8 } },
    }]);
  });
});

describe('iOS fractional list geometry', () => {
  it('preserves point coordinates across a 3x scan and a synthetic 2x PNG', async () => {
    const { results: [page] } = await scanMobileTarget({
      platform: 'ios', treePath: iosPath, scaleFactor: 3,
      spacingOptions: { safeAreaInsets: { top: 80, bottom: 34 } },
    });
    expect(page).toMatchObject({ unit: 'pt', scaleFactor: 3, viewport: { width: 402, height: 874 } });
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
