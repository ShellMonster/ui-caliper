import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadAndroidDumpSnapshot } from '../src/adapters/android/offline.js';
import { loadIosDumpSnapshot } from '../src/adapters/ios/offline.js';
import {
  DEFAULT_MAX_NATIVE_TREE_BYTES,
  readBoundedFileBuffer,
  scanBoundedXmlTree,
} from '../src/adapters/native-xml-scanner.js';
import {
  HARD_MAX_ATOMS as WIRE_HARD_MAX_ATOMS,
  MAX_ATOM_FACTS,
} from '../src/adapters/web/extractor/wire/limits.js';
import { HARD_MAX_ATOMS as CORE_HARD_MAX_ATOMS } from '../src/core/rails/canonical.js';
import { launchScanBrowser, scanUrls } from '../src/adapters/web/browser.js';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import { relativeLuminance, wcagContrastRatio } from '../src/core/geometry.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { Browser } from 'playwright';

describe('P1 SSOT & Deduplication Regressions', () => {
  let server: Server;
  let baseUrl: string;
  let browser: Browser;

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/portal') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><head><style>
          * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; }
          body { padding: 32px; background: #f8fafc; }
          .card { width: 260px; height: 90px; padding: 20px; overflow: hidden; border: 1px solid #cbd5e1; border-radius: 12px; background: #fff; }
          #open-menu { height: 36px; padding: 0 14px; border: 1px solid #94a3b8; border-radius: 8px; background: #fff; color: #0f172a; font-size: 14px; }
          #portal-menu {
            display: none;
            position: fixed;
            left: 52px;
            top: 96px;
            width: 220px;
            padding: 8px;
            border: 1px solid #cbd5e1;
            border-radius: 10px;
            background: #ffffff;
            box-shadow: 0 12px 24px rgba(15,23,42,0.14);
            z-index: 1000;
          }
          #portal-menu.open { display: flex; flex-direction: column; gap: 6px; }
          #portal-menu [role="menuitem"] { height: 34px; padding: 0 10px; display: flex; align-items: center; border-radius: 6px; color: #0f172a; font-size: 14px; }
        </style></head><body>
          <div class="card">
            <button id="open-menu" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="portal-menu">Actions</button>
            <div id="portal-menu" role="menu">
              <button type="button" role="menuitem">Edit Profile</button>
              <button type="button" role="menuitem">Duplicate</button>
              <button type="button" role="menuitem">Archive</button>
              <button type="button" role="menuitem">Delete</button>
            </div>
          </div>
          <script>
            const btn = document.getElementById('open-menu');
            const menu = document.getElementById('portal-menu');
            btn.addEventListener('click', () => {
              const open = menu.classList.toggle('open');
              btn.setAttribute('aria-expanded', String(open));
            });
            document.addEventListener('keydown', (e) => {
              if (e.key === 'Escape') {
                menu.classList.remove('open');
                btn.setAttribute('aria-expanded', 'false');
              }
            });
          </script>
        </body></html>`);
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('failed to bind test server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
    browser = await launchScanBrowser(false);
  });

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('P1-1: position:fixed menu inside overflow:hidden card is NOT clipped by card bounds in layer probe', async () => {
    const out = await scanUrls({
      urls: [`${baseUrl}/portal`],
      viewports: [{ id: 'desk', label: 'Desktop', width: 1024, height: 700 }],
      exploreLayers: true,
      captureScreenshots: 'never',
      checkPillOptical: false,
    });

    const menuLayer = out.results.find((r) => r.layer?.kind === 'menu');
    expect(menuLayer).toBeDefined();
    // Card ends at top=32+90=122, whereas the fixed menu runs from top=96 to ~266 (height ~170px).
    // With offsetParent-aware clipping, the menu surface must keep its full ~170px height!
    expect(menuLayer!.layer?.anchor?.surfaceRect.height).toBeGreaterThan(150);
    expect(menuLayer!.scaleFactor).toBe(2);
  });

  it('P1-2: shared frame R-Tree in pipeline matches standalone analyzeSpacingAndGeometry and unified IEC luminance', () => {
    // Check IEC 61966-2-1 threshold (0.04045) for sRGB = 10 (10/255 = 0.0392156... vs 10.3/255 = 0.04039)
    expect(relativeLuminance(10, 10, 10)).toBeCloseTo(10 / 255 / 12.92, 6);
    expect(wcagContrastRatio([0, 0, 0], [255, 255, 255])).toBe(21);
    expect(wcagContrastRatio([149, 149, 149], [255, 255, 255])).toBeCloseTo(2.9953461357, 9);
    expect(wcagContrastRatio([106, 106, 106], [234, 234, 234])).toBeCloseTo(4.4959183500, 9);

    const atoms: VisualAtom[] = [
      {
        id: 'h1',
        kind: 'heading',
        subKind: 'heading',
        tag: 'h2',
        label: 'h2 "Section"',
        selector: '#h1',
        regionId: 'main',
        ancestorAtomIds: [],
        rect: { left: 40, top: 40, right: 240, bottom: 72, width: 200, height: 32, midX: 140, midY: 56 },
      },
      {
        id: 'b1',
        kind: 'control',
        subKind: 'button',
        tag: 'button',
        label: 'button "Save"',
        selector: '#b1',
        regionId: 'main',
        ancestorAtomIds: [],
        rect: { left: 40, top: 96, right: 140, bottom: 132, width: 100, height: 36, midX: 90, midY: 114 },
      },
      {
        id: 'b2',
        kind: 'control',
        subKind: 'button',
        tag: 'button',
        label: 'button "Cancel"',
        selector: '#b2',
        regionId: 'main',
        ancestorAtomIds: [],
        rect: { left: 130, top: 96, right: 230, bottom: 132, width: 100, height: 36, midX: 180, midY: 114 },
      },
    ];

    const vp = { width: 1280, height: 800 };
    const standalone = analyzeSpacingAndGeometry(atoms, vp);
    const pipeline = analyzeAtomsAndOptical({ atoms, viewport: vp, checkPillOptical: false });
    const overlapStandalone = standalone.findings.filter((f) => f.rule === 'element-overlap');
    const overlapPipeline = pipeline.findings.filter((f) => f.rule === 'element-overlap');
    expect(overlapStandalone.length).toBe(1);
    expect(overlapPipeline.length).toBe(1);
    expect(overlapPipeline[0].deltaPx).toBe(overlapStandalone[0].deltaPx);
  });

  it('P1-3: eliminates duplicate nav-link viewport clipping reports and caches ray-cast occlusion cleanly', async () => {
    const page = await browser.newPage({ viewport: { width: 393, height: 852 } });
    try {
      // 1) Viewport-edge clipped nav-link under body overflow-x:hidden -> exactly ONE finding (no dual-channel duplicate)
      await page.setContent(`<!doctype html><style>
        * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; }
        html, body { overflow-x: hidden; }
        header { display: flex; align-items: center; padding: 8px; white-space: nowrap; }
        header nav { display: flex; gap: 12px; }
        header nav a { color: #111; text-decoration: none; font-size: 16px; padding: 0 4px; }
      </style>
      <header><nav>
        <a href="#1">Active</a><a href="#2">Recent</a><a href="#3">Comments</a>
        <a href="#4">Search</a><a href="#5">Topics</a><a id="clipped-login" href="#6">Login</a>
      </nav></header>`);
      const ext1 = await page.evaluate(extractVisualAtomsInBrowser, {});
      const loginAtom = ext1.atoms.find((a) => a.selector === '#clipped-login');
      expect(loginAtom).toBeDefined();
      expect(loginAtom!.rect.right).toBeGreaterThan(395);
      const res1 = analyzeAtomsAndOptical({ ...ext1, checkPillOptical: false });
      const loginClips = res1.findings.filter(
        (f) => f.rule === 'content-clipped-or-overflow' && f.subject.selector === '#clipped-login',
      );
      expect(loginClips.length).toBe(1);

      // 2) Inner sub-viewport clipped nav container still reports once via Probe D
      await page.setViewportSize({ width: 1024, height: 700 });
      await page.setContent(`<!doctype html><style>
        * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; }
        .subnav { width: 180px; overflow: hidden; display: flex; gap: 16px; white-space: nowrap; padding: 8px; }
        .subnav a { color: #111; text-decoration: none; font-size: 15px; }
      </style>
      <nav class="subnav">
        <a href="#1">Overview</a><a href="#2">Analytics</a><a id="inner-clip" href="#3">Settings</a>
      </nav>`);
      const ext2 = await page.evaluate(extractVisualAtomsInBrowser, {});
      const res2 = analyzeAtomsAndOptical({ ...ext2, checkPillOptical: false });
      expect(
        res2.findings.filter(
          (f) => f.rule === 'content-clipped-or-overflow' && f.subject.selector === '#inner-clip',
        ).length,
      ).toBe(1);

      // 3) Floating FAB above a fixed bar (higher z-index) is NOT falsely flagged as occluded
      await page.setContent(`<!doctype html><style>
        * { box-sizing: border-box; margin: 0; }
        header { position: fixed; top: 0; left: 0; width: 100%; height: 56px; background: #0f172a; z-index: 20; }
        #fab { position: fixed; top: 10px; right: 20px; width: 44px; height: 44px; border-radius: 999px; background: #2563eb; color: #fff; border: 0; z-index: 50; }
      </style>
      <header><div>Bar</div></header>
      <button id="fab" aria-label="Help">?</button>`);
      const ext3 = await page.evaluate(extractVisualAtomsInBrowser, {});
      const fabAtom = ext3.atoms.find((a) => a.selector === '#fab');
      expect(fabAtom?.isFloatingTool).toBe(true);
      expect(
        ext3.pageMeta?.occludedControls?.some((s) => s.occludedSelector === '#fab') ?? false,
      ).toBe(false);
    } finally {
      await page.close();
    }
  });

  it('P1-4: shared native XML scanner and bounded file reader reject 0-byte/oversized files and preserve dump loaders', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'caliper-p1-4-'));
    try {
      const emptyFile = join(dir, 'empty.xml');
      await writeFile(emptyFile, '');
      await expect(readBoundedFileBuffer(emptyFile, 1024, 'Test XML')).rejects.toThrow(
        /empty \(0 bytes\)/,
      );

      const bigFile = join(dir, 'big.xml');
      await writeFile(bigFile, 'x'.repeat(2048));
      await expect(readBoundedFileBuffer(bigFile, 1024, 'Test XML')).rejects.toThrow(
        /exceeds limit 1024/,
      );

      // Single & double quotes + entities + wrapper transparency
      const nodes = scanBoundedXmlTree(
        `<?xml version="1.0"?><hierarchy><node class='android.widget.Button' text="Save &amp; Exit" bounds="[0,0][100,40]" /></hierarchy>`,
        {
          label: 'Android',
          wrapperTags: new Set(['hierarchy']),
          acceptTag: (t) => t === 'node',
        },
      );
      expect(nodes).toHaveLength(1);
      expect(nodes[0].attrs.text).toBe('Save & Exit');

      expect(() =>
        scanBoundedXmlTree(`<hierarchy><node text="broken"></hierarchy>`, {
          label: 'Android',
          wrapperTags: new Set(['hierarchy']),
          acceptTag: (t) => t === 'node',
        }),
      ).toThrow(/unclosed tag <node>/);

      // Delegation check: loadAndroidDumpSnapshot and loadIosDumpSnapshot
      const androidXml = join(dir, 'android.xml');
      await writeFile(
        androidXml,
        `<?xml version="1.0"?><hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]"><node class="android.widget.Button" text="Continue" clickable="true" enabled="true" bounds="[60,300][420,444]" /></node></hierarchy>`,
      );
      const aSnap = await loadAndroidDumpSnapshot({ treePath: androidXml, density: 3 });
      expect(aSnap.platform).toBe('android');
      expect(aSnap.layer).toBeUndefined();
      expect(aSnap.atoms.some((a) => a.text === 'Continue')).toBe(true);

      const iosXml = join(dir, 'ios.xml');
      await writeFile(
        iosXml,
        `<?xml version="1.0"?><AppiumAUT><XCUIElementTypeApplication x="0" y="0" width="393" height="852" visible="true" enabled="true"><XCUIElementTypeButton name="goBtn" label="Go" x="20" y="100" width="120" height="44" visible="true" enabled="true" /></XCUIElementTypeApplication></AppiumAUT>`,
      );
      const iSnap = await loadIosDumpSnapshot({ treePath: iosXml, scaleFactor: 3 });
      expect(iSnap.platform).toBe('ios');
      expect(iSnap.layer).toBeUndefined();
      expect(iSnap.atoms.some((a) => a.text === 'Go')).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('SSOT parity: core, wire, and fact atom caps remain strictly identical', () => {
    expect(CORE_HARD_MAX_ATOMS).toBe(WIRE_HARD_MAX_ATOMS);
    expect(MAX_ATOM_FACTS).toBe(CORE_HARD_MAX_ATOMS);
    expect(DEFAULT_MAX_NATIVE_TREE_BYTES).toBe(20 * 1024 * 1024);
  });
});
