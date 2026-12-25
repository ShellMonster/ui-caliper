import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeStandards } from '../src/adapters/web/extractor/wire/standards/decode.js';
import { collectStyleTelemetry } from '../src/adapters/web/extractor/page/standards/telemetry.js';
import { measureHaloAnnulusContrast } from '../src/core/optical/v2/halo.js';
import { createColumnVerticalEnclosureIndex } from '../src/core/optical/v2/halo-column-index.js';
import { sanitizeBorderlessNavLinkInkRect } from '../src/core/optical/v2/action-text.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import type { PixelImage } from '../src/core/png-codec.js';
import { analyzeRailGrid } from '../src/core/rails/analyze.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { BoxRect } from '../src/core/types/bounds.js';
import type { ProbeVerdict } from '../src/core/types/l0/extensions.js';
import type { ExtractedPageContext } from '../src/core/types/observation.js';

function makeRect(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: id,
    selector: `#${id}`,
    regionId: 'reg-1',
    ancestorAtomIds: [],
    rect: makeRect(left, top, width, height),
    ...overrides,
  };
}

function makeSolidImage(width: number, height: number, r: number, g: number, b: number): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

function setPixel(img: PixelImage, x: number, y: number, r: number, g: number, b: number): void {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const idx = (y * img.width + x) * 4;
  img.data[idx] = r;
  img.data[idx + 1] = g;
  img.data[idx + 2] = b;
  img.data[idx + 3] = 255;
}

describe('v0.9.2 PR1 Review Fixes', () => {
  it('[Review-1] registers v092-pr1-browser-regressions.integration in CI integration shard', () => {
    const ciSrc = readFileSync(resolve(process.cwd(), 'scripts/ci-tests.mjs'), 'utf8');
    expect(ciSrc).toContain("'v092-pr1-browser-regressions.integration'");
  });

  it('[Review-2] keeps Halo vertical scan O(W*H) even on drifting [220..227]^3 light stripes', () => {
    const measureForHeight = (roiH: number) => {
      const pad = 6;
      const roiW = 12;
      const width = roiW + pad * 2;
      const height = roiH + pad * 2;
      const base = makeSolidImage(width, height, 255, 255, 255);
      const top3: readonly [number, number, number][] = [
        [246, 230, 230],
        [230, 246, 230],
        [230, 230, 246],
      ];
      let seq = 0;
      for (let ry = 0; ry < roiH; ry++) {
        for (let rx = 0; rx < roiW; rx++) {
          const x = pad + rx;
          const y = pad + ry;
          const isTopOrBottomBorder = ry < 2 || ry >= roiH - 2;
          const isDarkStripe = Math.floor(rx / 3) % 2 === 0;
          if (isTopOrBottomBorder || isDarkStripe) {
            setPixel(base, x, y, 0, 0, 0);
          } else if (ry < 5) {
            const [r, g, b] = top3[(ry - 2) % 3];
            setPixel(base, x, y, r, g, b);
          } else {
            const code = seq++ % 512;
            const r = 220 + ((code >> 6) & 7);
            const g = 220 + ((code >> 3) & 7);
            const b = 220 + (code & 7);
            setPixel(base, x, y, r, g, b);
          }
        }
      }
      let dataReads = 0;
      const countedData = new Proxy(base.data, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && /^\d+$/.test(prop)) {
            dataReads++;
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      const res = measureHaloAnnulusContrast(
        { width, height, data: countedData },
        makeRect(pad, pad, roiW, roiH),
        1,
        { distantBg: [255, 255, 255] },
      );
      return { dataReads, res };
    };

    const r128 = measureForHeight(128);
    const r256 = measureForHeight(256);
    const r512 = measureForHeight(512);
    expect(r128.res).not.toBeNull();
    expect(r256.res).not.toBeNull();
    expect(r512.res).not.toBeNull();
    // Strictly linear in H instead of O(W*H^2) (~2.44M reads at H=512 before fix)
    expect(r512.dataReads).toBeLessThan(150_000);
    expect(r512.dataReads / Math.max(1, r256.dataReads)).toBeLessThan(2.35);
    expect(r256.dataReads / Math.max(1, r128.dataReads)).toBeLessThan(2.35);
  });

  it('[Review-3] keeps grid-column overlap check O(N) on wide rows of 250/500/1000 cards', () => {
    const measureRectReads = (n: number) => {
      let rectReads = 0;
      const cards: VisualAtom[] = Array.from({ length: n }, (_, i) => {
        const raw = makeAtom(`C-${i}`, 20 + 6 * i, 50, 2, 32, {
          kind: 'card',
          subKind: 'card',
          tag: 'div',
        });
        return new Proxy(raw, {
          get(target, prop, receiver) {
            if (prop === 'rect') rectReads++;
            return Reflect.get(target, prop, receiver);
          },
        });
      });
      const res = analyzeSpacingAndGeometry(cards, { width: 7680, height: 800 }, { maxAtoms: 1200 });
      return { rectReads, findings: res.findings };
    };

    const r250 = measureRectReads(250);
    const r500 = measureRectReads(500);
    const r1000 = measureRectReads(1000);
    expect(r1000.findings.filter((f) => f.rule === 'grid-column-width-drift')).toHaveLength(0);
    // Strictly linear in N (~185k reads at n=1000 instead of 4.18M O(N^2))
    expect(r1000.rectReads).toBeLessThan(350_000);
    expect(r1000.rectReads / Math.max(1, r500.rectReads)).toBeLessThan(2.35);
    expect(r500.rectReads / Math.max(1, r250.rectReads)).toBeLessThan(2.35);
  });

  it('[Review-4] bounds nav-link textLineRects to 64 in opticalV2 without reading tail or crashing on 65th null', () => {
    const runCase = (count: number, poison65thNull: boolean) => {
      const baseRect = makeRect(50, 32, 90, 16);
      const rawLines: unknown[] = Array.from({ length: count }, (_, i) =>
        poison65thNull && i === 64 ? null : baseRect,
      );
      let tailReads = 0;
      const proxiedLines = new Proxy(rawLines as BoxRect[], {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && /^\d+$/.test(prop) && Number(prop) >= 64) {
            tailReads++;
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      const navAtom = makeAtom('nav-1', 20, 20, 160, 40, {
        subKind: 'nav-link',
        tag: 'a',
        hasDistinctSurface: false,
        text: 'Docs',
        label: 'Docs',
        fontSizePx: 14,
        textLineRects: proxiedLines,
      });
      const img = makeSolidImage(240, 200, 255, 255, 255);
      for (let y = 34; y < 46; y++) {
        for (let x = 54; x < 120; x++) {
          setPixel(img, x, y, 20, 20, 20);
        }
      }
      const res = analyzeAtomsAndOptical({
        atoms: [navAtom],
        viewport: { width: 240, height: 200 },
        decodedScreenshot: img,
        opticalV2: true,
      });
      return { res, tailReads };
    };

    const r400 = runCase(400, false);
    const r4000 = runCase(4000, false);
    const rNull65 = runCase(100, true);

    expect(r400.tailReads).toBe(0);
    expect(r4000.tailReads).toBe(0);
    expect(rNull65.tailReads).toBe(0);
    expect(r400.res.coverage?.geometry.truncated).toBe(true);
    expect(r400.res.perf.truncation?.candidates?.limit).toBe(64);
    expect(r400.res.perf.truncation?.candidates?.truncatedQueries).toBeGreaterThanOrEqual(1);
    expect(rNull65.res.coverage?.geometry.truncated).toBe(true);

    // Direct call with invalid entry inside first 64 must also filter safely without throwing
    const direct = sanitizeBorderlessNavLinkInkRect(
      {
        subKind: 'nav-link',
        hasDistinctSurface: false,
        rect: makeRect(20, 20, 160, 40),
        fontSizePx: 14,
        text: 'Docs',
        label: 'Docs',
        textLineRects: [null as unknown as BoxRect, makeRect(50, 32, 90, 16)],
      },
      makeRect(50, 32, 2, 16),
    );
    expect(direct.collapsedFallbackApplied).toBe(true);
    expect(direct.inkRect.width).toBe(90);
  });

  it('[Review-5] caps emitted scopeTokens at 512 chars so 503-char id passes wire decode with testId/regionId intact', () => {
    const longId = 'a'.repeat(503);
    const fakeEl = {
      tagName: 'DIV',
      id: longId,
      children: [],
      parentElement: null,
      getAttribute(name: string) {
        return name === 'data-testid' ? 'buy' : null;
      },
      getBoundingClientRect() {
        return { left: 20, top: 20, right: 240, bottom: 120, width: 220, height: 100, x: 20, y: 20 } as DOMRect;
      },
      ownerDocument: {
        defaultView: {
          innerWidth: 600,
          innerHeight: 400,
          getComputedStyle() {
            return {
              display: 'block',
              visibility: 'visible',
              opacity: '1',
              backgroundColor: 'rgb(255, 0, 0)',
              backgroundImage: 'none',
              borderRadius: '10px',
              borderTopLeftRadius: '10px',
              borderTopRightRadius: '10px',
              borderBottomRightRadius: '10px',
              borderBottomLeftRadius: '10px',
              borderTopWidth: '0px',
              borderRightWidth: '0px',
              borderBottomWidth: '0px',
              borderLeftWidth: '0px',
              borderTopStyle: 'none',
              boxShadow: 'none',
              color: 'rgb(255, 255, 255)',
              fontSize: '16px',
              textAlign: 'left',
              animationName: 'none',
              filter: 'none',
              backdropFilter: 'none',
              webkitBackgroundClip: 'border-box',
              backgroundClip: 'border-box',
              webkitTextFillColor: 'rgb(255, 255, 255)',
            } as unknown as CSSStyleDeclaration;
          },
        },
      },
    } as unknown as Element;

    const atomByElement = new WeakMap<
      Element,
      { id: string; selector: string; testId?: string; regionId?: string }
    >();
    atomByElement.set(fakeEl, {
      id: 'A-1',
      selector: '[data-testid="buy"]',
      testId: 'buy',
      regionId: 'reg-1',
    });

    const facts = collectStyleTelemetry(fakeEl, { atomByElement });
    const decoded = decodeStandards({ version: 1, styles: facts }).styles!;
    expect(decoded.radiusSamples.length).toBeGreaterThan(0);
    for (const s of decoded.radiusSamples) {
      expect(s.scopeTokens).toContain('testId:buy');
      expect(s.scopeTokens).toContain('regionId:reg-1');
      for (const tok of s.scopeTokens ?? []) {
        expect(tok.length).toBeLessThanOrEqual(512);
      }
    }
    for (const c of decoded.colorSamples ?? []) {
      expect(c.scopeTokens).toContain('testId:buy');
      for (const tok of c.scopeTokens ?? []) {
        expect(tok.length).toBeLessThanOrEqual(512);
      }
    }
  });

  it('[Review-6] finds true same-row separator even after 96 off-row separators at same X', () => {
    const buttons = [
      makeAtom('B-1', 10, 780, 40, 28),
      makeAtom('B-2', 58, 780, 40, 28),
      makeAtom('B-3', 114, 780, 40, 28),
      makeAtom('B-4', 162, 780, 40, 28),
    ];
    const separators: BoxRect[] = [
      ...Array.from({ length: 96 }, (_, i) => makeRect(104, 8 * i, 1, 6)),
      makeRect(105, 780, 2, 28),
    ];

    const withRealSep = analyzeSpacingAndGeometry(
      buttons,
      { width: 800, height: 900 },
      { separators },
    );
    expect(withRealSep.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);

    // Negative control: without the real same-row separator, uneven gap (8 / 16 / 8) is detected
    const withoutRealSep = analyzeSpacingAndGeometry(
      buttons,
      { width: 800, height: 900 },
      { separators: separators.slice(0, 96) },
    );
    expect(
      withoutRealSep.findings.filter((f) => f.rule === 'sibling-gap-inconsistent').length,
    ).toBeGreaterThan(0);
  });

  it('[Review-7] attributes 64-rail X candidate cap to candidateRails (limit=64), not railMembers (limit=48)', () => {
    const cards: VisualAtom[] = Array.from({ length: 66 }, (_, i) =>
      makeAtom(`C-${i}`, i === 0 ? 20 : 25 + i / 100, 50 * i, 100, 32, {
        kind: 'card',
        subKind: 'card',
        tag: 'div',
      }),
    );
    const res = analyzeRailGrid(cards, { width: 1440, height: 4000 }, { alignTolerancePx: 0 });
    const cand = res.perf.truncation?.candidates;
    expect(cand).toBeDefined();
    expect(cand?.limit).toBe(64);
    expect(cand?.truncatedQueries).toBe(2);
    expect(cand?.candidateRails?.limit).toBe(64);
    expect(cand?.candidateRails?.truncatedQueries).toBe(2);
    expect(cand?.railMembers?.limit).toBe(48);
    expect(cand?.railMembers?.truncatedQueries).toBe(0);
  });

  it('[Review-8] strict SDK consumer source asserts mergedFindingsDropped, scopeTokens, and candidateRails', () => {
    const packEnvSrc = readFileSync(resolve(process.cwd(), 'scripts/lib/pack-env.mjs'), 'utf8');
    expect(packEnvSrc).toContain('mergedFindingsDropped');
    expect(packEnvSrc).toContain('radiusSampleCheck.scopeTokens');
    expect(packEnvSrc).toContain('colorSampleCheck.scopeTokens');
    expect(packEnvSrc).toContain('candidateRails');
  });

  it('[Review-R2-1] avoids quadratic tree descent on 3-color cycling and jittered 4-color simplex columns with 100% exact parity', () => {
    const cycle3: readonly [number, number, number][] = [
      [220, 220, 220],
      [246, 220, 220],
      [220, 246, 220],
    ];
    const buildCycleImage = (roiH: number): PixelImage => {
      const pad = 6;
      const roiW = 12;
      const img = makeSolidImage(roiW + pad * 2, roiH + pad * 2, 255, 255, 255);
      for (let ry = 0; ry < roiH; ry++) {
        for (let rx = 0; rx < roiW; rx++) {
          const x = pad + rx;
          const y = pad + ry;
          if (ry < 2 || ry >= roiH - 2 || Math.floor(rx / 3) % 2 === 0) {
            setPixel(img, x, y, 0, 0, 0);
          } else {
            const [r, g, b] = cycle3[(ry - 2) % 3];
            setPixel(img, x, y, r, g, b);
          }
        }
      }
      return img;
    };

    const naiveEnclosed = (
      img: PixelImage,
      cx: number,
      cy: number,
      padY0: number,
      padH: number,
      core: readonly [number, number, number],
      halo: readonly [number, number, number],
    ): boolean => {
      const distSq = (x: number, y: number, c: readonly [number, number, number]) => {
        const idx = (y * img.width + x) * 4;
        const dr = img.data[idx] - c[0];
        const dg = img.data[idx + 1] - c[1];
        const db = img.data[idx + 2] - c[2];
        return dr * dr + dg * dg + db * db;
      };
      let topY = -1;
      for (let y = cy - 1; y >= padY0; y--) {
        if (distSq(cx, y, core) > 1024) {
          topY = y;
          break;
        }
      }
      if (topY < 0 || distSq(cx, topY, halo) > 1600) return false;
      let botY = -1;
      for (let y = cy + 1; y < padY0 + padH; y++) {
        if (distSq(cx, y, core) > 1024) {
          botY = y;
          break;
        }
      }
      return botY >= 0 && distSq(cx, botY, halo) <= 1600;
    };

    const visitsByH: Record<number, number> = {};
    for (const roiH of [512, 1024, 2048]) {
      const img = buildCycleImage(roiH);
      const pad = 6;
      let nodeVisits = 0;
      const query = createColumnVerticalEnclosureIndex(img, pad, 12, pad - 4, roiH + 8, () => {
        nodeVisits++;
      });
      // Query EVERY row of light-stripe column cx = pad + 4 and verify 100% parity with naive scan
      const cx = pad + 4;
      for (let ry = 2; ry < roiH - 2; ry++) {
        const y = pad + ry;
        const c = cycle3[(ry - 2) % 3];
        const got = query(cx, y, c, [0, 0, 0]);
        const expected =
          roiH === 512
            ? naiveEnclosed(img, cx, y, pad - 4, roiH + 8, c, [0, 0, 0])
            : (ry - 2) % 3 === 0;
        expect(got).toBe(expected ? 'enclosed' : 'not-enclosed');
      }
      visitsByH[roiH] = nodeVisits;

      // Full measureHaloAnnulusContrast must stay fast and valid
      const t0 = performance.now();
      const res = measureHaloAnnulusContrast(img, makeRect(pad, pad, 12, roiH), 1, {
        distantBg: [255, 255, 255],
      });
      const elapsedMs = performance.now() - t0;
      expect(res).not.toBeNull();
      expect(elapsedMs).toBeLessThan(200);
    }
    // 3-color cycle should visit O(log H) nodes total (<< 2,898,381 quadratic blowup)
    expect(visitsByH[2048]).toBeLessThan(2000);
    expect(visitsByH[2048] / Math.max(1, visitsByH[1024])).toBeLessThan(2.5);

    // Adversarial unique-RGB24 jittered 4-color simplex (defeats rgb24 cache + AABB + centroid ball)
    const roiH = 512;
    const pad = 6;
    const simImg = makeSolidImage(24, roiH + pad * 2, 255, 255, 255);
    const simplexCols: Array<[number, number, number]> = [];
    for (let ry = 0; ry < roiH; ry++) {
      const y = pad + ry;
      if (ry < 2 || ry >= roiH - 2) {
        setPixel(simImg, pad + 4, y, 0, 0, 0);
        simplexCols.push([0, 0, 0]);
      } else {
        const m = (ry - 2) % 4;
        const k = Math.floor((ry - 2) / 4);
        const col: [number, number, number] =
          m === 0
            ? [220 + (k & 3), 220 + ((k >> 2) & 3), 220 + ((k >> 4) & 3)]
            : m === 1
              ? [246, 220, 220]
              : m === 2
                ? [220, 246, 220]
                : [220, 220, 246];
        setPixel(simImg, pad + 4, y, col[0], col[1], col[2]);
        simplexCols.push(col);
      }
    }
    let simplexVisits = 0;
    const simQuery = createColumnVerticalEnclosureIndex(simImg, pad, 12, pad - 4, roiH + 8, () => {
      simplexVisits++;
    });
    for (let ry = 2; ry < roiH - 2; ry++) {
      const y = pad + ry;
      const got = simQuery(pad + 4, y, simplexCols[ry], [0, 0, 0]);
      const expected = naiveEnclosed(simImg, pad + 4, y, pad - 4, roiH + 8, simplexCols[ry], [0, 0, 0]);
      expect(got).toBe(expected ? 'enclosed' : 'not-enclosed');
    }
    expect(simplexVisits).toBeLessThan(10_000);
  });

  const makeActionContext = (opts: {
    width: number; height: number; scaleFactor?: number; atoms?: VisualAtom[]; masks?: BoxRect[];
    id: string; atomId: string; selector: string; label: string; rect: BoxRect; lines: BoxRect[];
    probedOpticalAtomIds?: string[];
  }): ExtractedPageContext => ({
    key: {
      ordinal: 0, requested: `http://127.0.0.1/${opts.id}`, effective: `http://127.0.0.1/${opts.id}`,
      platform: 'web', profile: 'default', width: opts.width, height: opts.height,
      scheme: 'no-preference', motion: 'no-preference', step: 0, fold: 0, scrollX: 0, scrollY: 0, layerPath: [],
    },
    generation: 1, frameId: 'frame:0', unit: 'px', scaleFactor: opts.scaleFactor ?? 1, scopes: [],
    atoms: opts.atoms ?? [],
    targets: { state: 'not-run', reason: 'not-requested' },
    masks: { state: 'measured', data: opts.masks ?? [], truncated: false },
    witnesses: {
      state: 'measured', truncated: false,
      data: [{
        kind: 'action', frameId: 'frame:0',
        subject: { id: opts.id, atomId: opts.atomId, scope: 'doc:0', container: 'main', selector: opts.selector, label: opts.label, rect: opts.rect },
        lines: opts.lines, size: 14, weight: 400, wall: false, enabled: true,
      }],
    },
    styles: { state: 'not-run', reason: 'not-requested' },
    workspace: { state: 'not-run', reason: 'not-requested' },
    stats: opts.probedOpticalAtomIds ? { probedOpticalAtomIds: opts.probedOpticalAtomIds } : {},
  });

  it('[Review-R2-2] never emits passed verdict when action textLineRects exceed 64 and propagates truncation regardless of opticalV2', () => {
    const buildScenario = (failLineIdx: number) => {
      const width = 300;
      const height = 1600;
      const img = makeSolidImage(width, height, 255, 255, 255);
      const lines: BoxRect[] = [];
      for (let i = 0; i < 65; i++) {
        const top = 8 + 24 * i;
        lines.push(makeRect(40, top, 200, 20));
        const c = i === failLineIdx ? 0xaa : 0x00;
        for (let bar = 0; bar < 6; bar++) {
          const bx = 48 + bar * 28;
          for (let y = top + 4; y < top + 16; y++) {
            for (let x = bx; x < bx + 4; x++) setPixel(img, x, y, c, c, c);
          }
        }
      }
      const context = makeActionContext({
        width,
        height,
        id: 'act-65',
        atomId: 'A-act-65',
        selector: '#long-action',
        label: 'Long Action Link',
        rect: makeRect(40, 8, 200, 65 * 24),
        lines,
      });
      return { img, context, viewport: { width, height } };
    };

    const tailFail = buildScenario(64);
    for (const opticalV2 of [false, true]) {
      const verdicts: ProbeVerdict[] = [];
      const res = analyzeAtomsAndOptical({
        atoms: [],
        viewport: tailFail.viewport,
        decodedScreenshot: tailFail.img,
        extendedChecks: true,
        opticalV2,
        extendedContext: tailFail.context,
        probeVerdictsOut: verdicts,
      });
      expect(res.coverage?.geometry.truncated).toBe(true);
      expect(res.perf.truncation?.candidates?.limit).toBeGreaterThanOrEqual(64);
      expect(res.perf.truncation?.candidates?.truncatedQueries).toBeGreaterThanOrEqual(1);
      expect(verdicts).toHaveLength(1);
      expect(verdicts[0].state).toBe('unverified');
      expect(verdicts[0].reason).toBe('text-lines-truncated');
      expect(res.coverage?.optical.contrastPassedAtomIds ?? []).not.toContain('A-act-65');
    }

    const headFail = buildScenario(10);
    for (const opticalV2 of [false, true]) {
      const verdicts: ProbeVerdict[] = [];
      const res = analyzeAtomsAndOptical({
        atoms: [],
        viewport: headFail.viewport,
        decodedScreenshot: headFail.img,
        extendedChecks: true,
        opticalV2,
        extendedContext: headFail.context,
        probeVerdictsOut: verdicts,
      });
      expect(res.coverage?.geometry.truncated).toBe(true);
      expect(res.findings.some((f) => f.rule === 'low-contrast-text')).toBe(true);
      expect(verdicts).toHaveLength(1);
      expect(verdicts[0].state).toBe('failed');
    }
  });

  it('[Review-R3-1] prunes unique-upper + 2-color-lower adversarial column in O(H log H) with exact parity', () => {
    const buildSplitImg = (roiH: number) => {
      const pad = 6;
      const roiW = 12;
      const img = makeSolidImage(roiW + pad * 2, roiH + pad * 2, 255, 255, 255);
      const half = Math.floor(roiH / 2);
      const colColors: Array<[number, number, number]> = [];
      for (let ry = 0; ry < roiH; ry++) {
        const j = Math.max(0, ry - 2);
        const light: [number, number, number] =
          ry < half
            ? [216 + (j % 8), 216 + (Math.floor(j / 8) % 8), 212 + (Math.floor(j / 64) % 16)]
            : ry % 2 === 0
              ? [246, 220, 220]
              : [220, 246, 220];
        colColors.push(ry < 2 ? [0, 0, 0] : light);
        for (let rx = 0; rx < roiW; rx++) {
          const isBlack = ry < 2 || Math.floor(rx / 3) % 2 === 0;
          const c = isBlack ? ([0, 0, 0] as const) : light;
          setPixel(img, pad + rx, pad + ry, c[0], c[1], c[2]);
        }
      }
      return { img, colColors, pad, roiW, roiH };
    };

    const visits: Record<number, number> = {};
    for (const roiH of [512, 1024, 2048]) {
      const { img, colColors, pad, roiW } = buildSplitImg(roiH);
      let nodeVisits = 0;
      const q = createColumnVerticalEnclosureIndex(img, pad, roiW, pad - 4, roiH + 8, () => {
        nodeVisits++;
      });
      for (let ry = 2; ry < roiH; ry++) {
        expect(q(pad + 4, pad + ry, colColors[ry], [0, 0, 0])).toBe('not-enclosed');
      }
      visits[roiH] = nodeVisits;
    }
    expect(visits[2048]).toBeLessThan(80_000);
    expect(visits[2048] / Math.max(1, visits[1024])).toBeLessThan(2.6);
    expect(visits[1024] / Math.max(1, visits[512])).toBeLessThan(2.6);
  });

  it('[Review-R3-2] revokes contrastPassedAtomIds when same atomId is unverified or failed while keeping passing peer', () => {
    const runDpr5 = (grayLineIdx: number, opticalV2: boolean) => {
      const dpr = 5;
      const vw = 300;
      const vh = 200;
      const img = makeSolidImage(vw * dpr, vh * dpr, 255, 255, 255);
      const lines: BoxRect[] = [];
      for (let i = 0; i < 65; i++) {
        lines.push(makeRect(45, 26 + i, 190, 1));
        const c = i === grayLineIdx ? 0xaa : 0x00;
        const pyBase = (26 + i) * dpr;
        for (let py = pyBase + 1; py < pyBase + 4; py++) {
          for (let px = 250; px <= 1149; px++) {
            if (px % 6 < 2) setPixel(img, px, py, c, c, c);
          }
        }
      }
      // Passing control atom 'b' in lower half with dark black text bars
      for (let py = 135 * dpr; py < 150 * dpr; py++) {
        for (let px = 50 * dpr; px < 220 * dpr; px++) {
          if (px % 6 < 2) setPixel(img, px, py, 0, 0, 0);
        }
      }
      const navAtom = makeAtom('a', 30, 20, 240, 82, {
        subKind: 'nav-link',
        tag: 'a',
        hasDistinctSurface: false,
        text: 'Link A',
        label: 'Link A',
        fontSizePx: 1,
        textLineRects: lines,
      });
      const passAtom = makeAtom('b', 30, 120, 240, 50, {
        subKind: 'nav-link',
        tag: 'a',
        hasDistinctSurface: false,
        text: 'Link B',
        label: 'Link B',
        fontSizePx: 14,
      });
      const context = makeActionContext({
        width: vw,
        height: vh,
        scaleFactor: dpr,
        atoms: [navAtom, passAtom],
        id: 'act-a',
        atomId: 'a',
        selector: '#a',
        label: 'Link A',
        rect: navAtom.rect,
        lines,
        probedOpticalAtomIds: ['a', 'b'],
      });
      const verdicts: ProbeVerdict[] = [];
      const res = analyzeAtomsAndOptical({
        atoms: [navAtom, passAtom],
        viewport: { width: vw, height: vh },
        scaleFactor: dpr,
        decodedScreenshot: img,
        stats: { probedOpticalAtomIds: ['a', 'b'] },
        extendedChecks: true,
        opticalV2,
        extendedContext: context,
        probeVerdictsOut: verdicts,
      });
      return { res, verdicts };
    };

    for (const opticalV2 of [false, true]) {
      const truncCase = runDpr5(64, opticalV2);
      expect(truncCase.verdicts[0]?.state).toBe('unverified');
      expect(truncCase.res.coverage?.optical.contrastPassedAtomIds).toEqual(['b']);
      expect(truncCase.res.coverage?.geometry.truncated).toBe(true);

      const failCase = runDpr5(63, opticalV2);
      expect(failCase.verdicts[0]?.state).toBe('failed');
      expect(failCase.res.findings.some((f) => f.rule === 'low-contrast-text')).toBe(true);
      expect(failCase.res.coverage?.optical.contrastPassedAtomIds).toEqual(['b']);
    }
  });

  it('[Review-R3-3] preserves 65-line truncation metadata even when occluded early-return fires', () => {
    const width = 300;
    const height = 1600;
    const img = makeSolidImage(width, height, 255, 255, 255);
    const lines = Array.from({ length: 65 }, (_, i) => makeRect(40, 8 + 24 * i, 200, 20));
    const context = makeActionContext({
      width,
      height,
      masks: [makeRect(0, 0, 300, 200)],
      id: 'act-occ',
      atomId: 'A-occ',
      selector: '#occ-action',
      label: 'Occluded Action',
      rect: makeRect(40, 8, 200, 65 * 24),
      lines,
    });
    for (const opticalV2 of [false, true]) {
      const verdicts: ProbeVerdict[] = [];
      const res = analyzeAtomsAndOptical({
        atoms: [],
        viewport: { width, height },
        decodedScreenshot: img,
        extendedChecks: true,
        opticalV2,
        extendedContext: context,
        probeVerdictsOut: verdicts,
      });
      expect(verdicts[0]?.state).toBe('unverified');
      expect(verdicts[0]?.reason).toBe('occluded');
      expect(res.coverage?.geometry.truncated).toBe(true);
      expect(res.perf.truncation?.candidates?.limit).toBeGreaterThanOrEqual(64);
      expect(res.perf.truncation?.candidates?.truncatedQueries).toBeGreaterThanOrEqual(1);
    }
  });
});
