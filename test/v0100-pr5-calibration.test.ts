import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MACOS_CAPTURE_SCHEMA_VERSION } from '../src/adapters/macos/types.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { analyzeTypographyRules } from '../src/core/rules/typography/run.js';
import { buildTypographyPeerKey, classifyTextScript } from '../src/core/typography-roles.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { TypographySample } from '../src/core/types/typography.js';
import { handleMcpJsonRpc } from '../src/interfaces/mcp/handlers.js';

function makeSample(
  overrides: Partial<TypographySample> & { sampleId: string; fontSize: number },
): TypographySample {
  const label = overrides.label ?? `Item ${overrides.sampleId}`;
  return {
    source: 'css-computed',
    unit: 'px',
    rect: makeBoxRect(16, 16, 200, 56),
    selector: `#${overrides.sampleId}`,
    label,
    regionId: 'main',
    groupContainerId: 'grp-1',
    role: 'segmented-tab',
    script: classifyTextScript(label),
    ...overrides,
  };
}

function makeAtom(id: string, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: id,
    text: id,
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'form-1',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    rect: makeBoxRect(16, 16, 160, 52),
    ...overrides,
  };
}

describe('v0.10.0 PR5 Generic Real-World Calibration Regressions (Node)', () => {
  describe('1. peer-font-size-drift: headingLevel isolation & unstructured role exclusion', () => {
    it('isolates section-heading by headingLevel so h2 and h3 in the same container never compare', () => {
      const h2 = makeSample({
        sampleId: 'h2-1',
        role: 'section-heading',
        headingLevel: 2,
        fontSize: 30,
        label: 'Examples',
      });
      const h3a = makeSample({
        sampleId: 'h3-1',
        role: 'section-heading',
        headingLevel: 3,
        fontSize: 26,
        label: 'Custom Width',
      });
      const h3b = makeSample({
        sampleId: 'h3-2',
        role: 'section-heading',
        headingLevel: 3,
        fontSize: 26,
        label: 'Custom Height',
      });
      expect(buildTypographyPeerKey(h2)).not.toBe(buildTypographyPeerKey(h3a));

      const res = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [h2, h3a, h3b],
      });
      expect(res.findings.filter((f) => f.rule === 'peer-font-size-drift')).toHaveLength(0);

      // Same-level h3 drift MUST still trigger
      const h3Drift = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          h3a,
          h3b,
          makeSample({
            sampleId: 'h3-3',
            role: 'section-heading',
            headingLevel: 3,
            fontSize: 24,
            label: 'Drifted Subheading',
          }),
        ],
      });
      expect(h3Drift.findings.filter((f) => f.rule === 'peer-font-size-drift')).toHaveLength(1);
    });

    it('excludes caption-meta and body-prose from L0 peer-font-size-drift while keeping L1/L2/L3 coverage', () => {
      const samples: TypographySample[] = [
        makeSample({ sampleId: 'p1', role: 'body-prose', fontSize: 18, label: 'Lead paragraph copy for hero.' }),
        makeSample({ sampleId: 'p2', role: 'body-prose', fontSize: 14, label: 'Standard paragraph one copy.' }),
        makeSample({ sampleId: 'p3', role: 'body-prose', fontSize: 14, label: 'Standard paragraph two copy.' }),
        makeSample({ sampleId: 'p4', role: 'body-prose', fontSize: 14, label: 'Standard paragraph three copy.' }),
        makeSample({ sampleId: 'c1', role: 'caption-meta', fontSize: 12, label: 'v2.4.0' }),
        makeSample({ sampleId: 'c2', role: 'caption-meta', fontSize: 13, label: 'Jan 2027' }),
        makeSample({ sampleId: 'c3', role: 'caption-meta', fontSize: 13, label: 'Author' }),
        makeSample({ sampleId: 'c4', role: 'caption-meta', fontSize: 13, label: 'License' }),
      ];
      const analysis = analyzeAtomsAndOptical({
        atoms: [],
        viewport: { width: 1280, height: 720 },
        platform: 'web',
        unit: 'px',
        typographySamples: samples,
        analyzerOptions: {
          guidelines: 'web-wcag',
          layoutSpec: {
            version: 2,
            conventions: {
              typographyRoles: [
                {
                  id: 'prose-14',
                  platform: 'web',
                  role: 'body-prose',
                  allowedFontSizes: [14],
                  tolerance: 0.25,
                  unit: 'px',
                },
              ],
            },
          },
        },
      });
      expect(analysis.findings.filter((f) => f.rule === 'peer-font-size-drift')).toHaveLength(0);
      // L2 explicit typographyRoles contract still catches body-prose drift
      expect(analysis.specViolations?.some((v) => v.ruleId === 'prose-14')).toBe(true);
    });

    it('continues catching structured peer roles (list-primary, form-label, button-solid, segmented-tab)', () => {
      const res = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          makeSample({ sampleId: 'lp1', role: 'list-primary', fontSize: 15, slotIndex: 0 }),
          makeSample({ sampleId: 'lp2', role: 'list-primary', fontSize: 15, slotIndex: 0 }),
          makeSample({ sampleId: 'lp3', role: 'list-primary', fontSize: 13, slotIndex: 0 }),
        ],
      });
      expect(res.findings.filter((f) => f.rule === 'peer-font-size-drift')).toHaveLength(1);
    });
  });

  describe('2. text-line-box-cramped: display leading-none, sub-pixel jitter, tiny indicators', () => {
    it('allows display headings (>=24u) with leading-none (0.95x-1.05x) and flags severe <0.90x overlap', () => {
      const okDisplay = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          makeSample({
            sampleId: 'hero-96',
            role: 'page-title',
            headingLevel: 1,
            fontSize: 96,
            lineCount: 2,
            lineHeight: 96, // 1.00x leading-none
            rect: makeBoxRect(16, 16, 900, 208),
          }),
          makeSample({
            sampleId: 'hero-42',
            role: 'section-heading',
            headingLevel: 2,
            fontSize: 42,
            lineCount: 2,
            lineHeight: 44, // 1.048x (previously flagged -0.1px)
            rect: makeBoxRect(16, 240, 800, 328),
          }),
          makeSample({
            sampleId: 'hero-32',
            role: 'section-heading',
            headingLevel: 2,
            fontSize: 32,
            lineCount: 2,
            lineHeight: 30.4, // 0.95x tight display heading
            rect: makeBoxRect(16, 360, 700, 421),
          }),
        ],
      });
      expect(okDisplay.findings.filter((f) => f.rule === 'text-line-box-cramped')).toHaveLength(0);

      const severeDisplay = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          makeSample({
            sampleId: 'hero-bad',
            role: 'page-title',
            headingLevel: 1,
            fontSize: 48,
            lineCount: 2,
            lineHeight: 38, // 38 < 43.2 (0.90*48) and deficit 5.2 >= 1.0
            rect: makeBoxRect(16, 16, 800, 92),
          }),
        ],
      });
      expect(severeDisplay.findings.filter((f) => f.rule === 'text-line-box-cramped')).toHaveLength(1);
    });

    it('suppresses sub-pixel deficit < 0.5u on regular text (<24u) while catching real squeeze', () => {
      const res = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          makeSample({
            sampleId: 'subpixel-ok',
            role: 'body-prose',
            fontSize: 12.6,
            lineCount: 2,
            lineHeight: 13, // 13.23 - 13 = 0.23 < 0.5
            rect: makeBoxRect(16, 16, 260, 42),
          }),
          makeSample({
            sampleId: 'real-cramped',
            role: 'body-prose',
            fontSize: 16,
            lineCount: 2,
            lineHeight: 15, // 16.8 - 15 = 1.8 >= 0.5
            rect: makeBoxRect(16, 60, 260, 90),
          }),
        ],
      });
      const hits = res.findings.filter((f) => f.rule === 'text-line-box-cramped');
      expect(hits).toHaveLength(1);
      expect(hits[0].subject.id).toBe('real-cramped');
    });

    it('skips tiny <= 16x16 circular/dot indicators but NEVER exempts 16x16 square "OK" buttons or >=24u body-prose', () => {
      const res = analyzeTypographyRules({
        retainedAtoms: [
          makeAtom('ok-sq', {
            tag: 'button',
            subKind: 'button',
            controlTag: 'button',
            label: 'OK',
            text: 'OK',
            borderRadiusPx: 0,
            rect: makeBoxRect(100, 300, 116, 316),
            visualRect: makeBoxRect(100, 300, 116, 316),
          }),
        ],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          makeSample({
            sampleId: 'dot-1',
            role: 'button-solid',
            hasDistinctSurface: true,
            fontSize: 14,
            lineCount: 1,
            label: '1',
            rect: makeBoxRect(100, 300, 112, 312),
            visualRect: makeBoxRect(100, 300, 112, 312),
          }),
          makeSample({
            sampleId: 'ok-sq',
            atomId: 'ok-sq',
            role: 'button-solid',
            hasDistinctSurface: true,
            fontSize: 15,
            lineCount: 1,
            label: 'OK',
            rect: makeBoxRect(100, 300, 116, 316),
            visualRect: makeBoxRect(100, 300, 116, 316),
          }),
          makeSample({
            sampleId: 'prose-24',
            role: 'body-prose',
            fontSize: 24,
            lineCount: 3,
            lineHeight: 22,
            label: 'Large body prose paragraph with cramped 22px line height.',
            rect: makeBoxRect(16, 400, 400, 466),
          }),
        ],
      });
      const crampedIds = res.findings
        .filter((f) => f.rule === 'text-line-box-cramped')
        .map((f) => f.subject.id);
      expect(crampedIds).not.toContain('dot-1');
      expect(crampedIds).toContain('ok-sq');
      expect(crampedIds).toContain('prose-24');
    });
  });

  describe('3. heading-size-inversion: display eyebrow kicker exemption vs real inversions', () => {
    it('exempts short single-line eyebrow heading directly above >=32u display heading (>=2.0x)', () => {
      const res = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          makeSample({
            sampleId: 'eyebrow-h1',
            role: 'page-title',
            headingLevel: 1,
            fontSize: 18,
            lineCount: 1,
            label: 'Pricing',
            rect: makeBoxRect(16, 16, 200, 40),
          }),
          makeSample({
            sampleId: 'display-h2',
            role: 'section-heading',
            headingLevel: 2,
            fontSize: 48,
            lineCount: 2,
            label: 'Flexible pricing designed to scale',
            rect: makeBoxRect(16, 56, 700, 160), // gap = 16 <= 24
          }),
        ],
      });
      expect(res.findings.filter((f) => f.rule === 'heading-size-inversion')).toHaveLength(0);
    });

    it('still flags standard heading inversions (14 vs 20, 16 vs 22, 18 vs 24) and long/multi-line headings', () => {
      for (const [hiFs, loFs] of [
        [14, 20],
        [16, 22],
        [18, 24],
      ] as const) {
        const res = analyzeTypographyRules({
          retainedAtoms: [],
          platform: 'web',
          unit: 'px',
          lang: 'en',
          typographySamples: [
            makeSample({
              sampleId: `hi-${hiFs}`,
              role: 'section-heading',
              headingLevel: 2,
              fontSize: hiFs,
              lineCount: 1,
              label: 'Section Title',
              rect: makeBoxRect(16, 16, 300, 40),
            }),
            makeSample({
              sampleId: `lo-${loFs}`,
              role: 'section-heading',
              headingLevel: 3,
              fontSize: loFs,
              lineCount: 1,
              label: 'Subheading',
              rect: makeBoxRect(16, 48, 300, 80),
            }),
          ],
        });
        expect(res.findings.filter((f) => f.rule === 'heading-size-inversion')).toHaveLength(1);
      }

      // Long non-eyebrow heading above a display heading MUST still trigger
      const longHi = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          makeSample({
            sampleId: 'hi-long',
            role: 'page-title',
            headingLevel: 1,
            fontSize: 18,
            lineCount: 1,
            label: 'This heading is far too long to be a short kicker',
            rect: makeBoxRect(16, 16, 600, 40),
          }),
          makeSample({
            sampleId: 'lo-big',
            role: 'section-heading',
            headingLevel: 2,
            fontSize: 48,
            lineCount: 1,
            label: 'Big Subheading',
            rect: makeBoxRect(16, 48, 600, 100),
          }),
        ],
      });
      expect(longHi.findings.filter((f) => f.rule === 'heading-size-inversion')).toHaveLength(1);

      // Missing measured lineCount MUST NOT assume single-line on EITHER eyebrow path
      for (const flagEyebrow of [false, true]) {
        for (const belowTop of [56, 64]) {
          // gap = 16 (legacy eyebrow path) and gap = 24 (display eyebrow path)
          const resMissing = analyzeTypographyRules({
            retainedAtoms: [],
            platform: 'web',
            unit: 'px',
            lang: 'en',
            typographySamples: [
              makeSample({
                sampleId: `hi-no-lc-${flagEyebrow}-${belowTop}`,
                role: 'section-heading',
                headingLevel: 2,
                fontSize: 18,
                label: 'NEWS',
                ...(flagEyebrow ? { isEyebrowCandidate: true } : {}),
                rect: makeBoxRect(16, 16, 200, 40),
              }),
              makeSample({
                sampleId: `lo-48-${flagEyebrow}-${belowTop}`,
                role: 'section-heading',
                headingLevel: 3,
                fontSize: 48,
                lineCount: 2,
                label: 'Major headline',
                rect: makeBoxRect(16, belowTop, 700, belowTop + 96),
              }),
            ],
          });
          const inv = resMissing.findings.filter((f) => f.rule === 'heading-size-inversion');
          expect(inv).toHaveLength(1);
          expect(inv[0].deltaPx).toBe(-30);
        }
      }

      // With measured lineCount === 1, NEWS at gap 16 exempts cleanly
      const measuredSingleLine = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          makeSample({
            sampleId: 'hi-lc1',
            role: 'section-heading',
            headingLevel: 2,
            fontSize: 18,
            lineCount: 1,
            label: 'NEWS',
            isEyebrowCandidate: true,
            rect: makeBoxRect(16, 16, 200, 40),
          }),
          makeSample({
            sampleId: 'lo-lc1',
            role: 'section-heading',
            headingLevel: 3,
            fontSize: 48,
            lineCount: 2,
            label: 'Major headline',
            rect: makeBoxRect(16, 56, 700, 152),
          }),
        ],
      });
      expect(measuredSingleLine.findings.filter((f) => f.rule === 'heading-size-inversion')).toHaveLength(0);
    });
  });

  describe('4. column-control-height-inconsistent: structured controls only', () => {
    it('excludes generic div event blocks and logo anchor links while catching structured select/button drift', () => {
      const divEvents = [
        makeAtom('ev1', { tag: 'div', subKind: 'pill', controlTag: 'pill', rect: makeBoxRect(100, 100, 260, 120) }),
        makeAtom('ev2', { tag: 'div', subKind: 'pill', controlTag: 'pill', rect: makeBoxRect(100, 140, 260, 160) }),
        makeAtom('ev3', { tag: 'div', subKind: 'pill', controlTag: 'pill', rect: makeBoxRect(100, 180, 260, 232) }),
      ];
      const divRes = analyzeTypographyRules({
        retainedAtoms: divEvents,
        viewportWidth: 1280,
        platform: 'web',
        unit: 'px',
        lang: 'en',
      });
      expect(divRes.findings.filter((f) => f.rule === 'column-control-height-inconsistent')).toHaveLength(0);

      const logoLinks = [
        makeAtom('l1', { tag: 'a', subKind: 'button', controlTag: 'link', text: '', rect: makeBoxRect(100, 100, 240, 142) }),
        makeAtom('l2', { tag: 'a', subKind: 'button', controlTag: 'link', text: '', rect: makeBoxRect(100, 160, 240, 202) }),
        makeAtom('l3', { tag: 'a', subKind: 'button', controlTag: 'link', text: '', rect: makeBoxRect(100, 220, 240, 255) }),
      ];
      const linkRes = analyzeTypographyRules({
        retainedAtoms: logoLinks,
        viewportWidth: 1280,
        platform: 'web',
        unit: 'px',
        lang: 'en',
      });
      expect(linkRes.findings.filter((f) => f.rule === 'column-control-height-inconsistent')).toHaveLength(0);

      // Real form buttons / selects in the same column MUST still fire
      const realButtons = [
        makeAtom('b1', { tag: 'button', subKind: 'button', controlTag: 'button', rect: makeBoxRect(100, 100, 260, 136) }),
        makeAtom('b2', { tag: 'button', subKind: 'button', controlTag: 'button', rect: makeBoxRect(100, 150, 260, 186) }),
        makeAtom('b3', { tag: 'button', subKind: 'button', controlTag: 'button', rect: makeBoxRect(100, 200, 260, 248) }),
      ];
      const btnRes = analyzeTypographyRules({
        retainedAtoms: realButtons,
        viewportWidth: 1280,
        platform: 'web',
        unit: 'px',
        lang: 'en',
      });
      expect(btnRes.findings.filter((f) => f.rule === 'column-control-height-inconsistent')).toHaveLength(1);

      // Custom <div role="button"> and <a role="button"> controls in a column MUST still fire (+12)
      for (const tag of ['div', 'a'] as const) {
        const customBtns = [
          makeAtom(`${tag}-1`, { tag, role: 'button', subKind: 'button', controlTag: 'button', rect: makeBoxRect(100, 100, 260, 136) }),
          makeAtom(`${tag}-2`, { tag, role: 'button', subKind: 'button', controlTag: 'button', rect: makeBoxRect(100, 150, 260, 186) }),
          makeAtom(`${tag}-3`, { tag, role: 'button', subKind: 'button', controlTag: 'button', rect: makeBoxRect(100, 200, 260, 236) }),
          makeAtom(`${tag}-4`, { tag, role: 'button', subKind: 'button', controlTag: 'button', rect: makeBoxRect(100, 250, 260, 298) }),
        ];
        const customRes = analyzeTypographyRules({
          retainedAtoms: customBtns,
          viewportWidth: 1280,
          platform: 'web',
          unit: 'px',
          lang: 'en',
        });
        const hits = customRes.findings.filter((f) => f.rule === 'column-control-height-inconsistent');
        expect(hits).toHaveLength(1);
        expect(hits[0].deltaPx).toBe(12);
      }
    });
  });

  describe('5. Native MCP tools support advisories: "craft" cleanly (0 -32602) and reject web-only "ai-slop"', () => {
    it('accepts advisories: "craft" on layout_probe_mobile_scan & layout_probe_macos_scan and rejects "ai-slop"', async () => {
      const tmp = mkdtempSync(join(tmpdir(), 'caliper-pr5-native-mcp-'));
      try {
        const xmlPath = join(tmp, 'android.xml');
        const mobileOut = join(tmp, 'mobile-out');
        writeFileSync(
          xmlPath,
          `<hierarchy rotation="0">
            <node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
              <node class="android.widget.Button" resource-id="pkg:id/ok" text="OK"
                    bounds="[48,200][300,350]" font-size="14" font-weight="500" />
            </node>
          </hierarchy>`,
        );
        const mobRes = (await handleMcpJsonRpc({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'layout_probe_mobile_scan',
            arguments: {
              platform: 'android',
              treePath: xmlPath,
              density: 3,
              advisories: 'craft',
              outDir: mobileOut,
            },
          },
        })) as { error?: { code: number }; result?: { isError?: boolean } };
        expect(mobRes.error).toBeUndefined();
        expect(mobRes.result?.isError).toBe(false);
        const mobViews = JSON.parse(readFileSync(join(mobileOut, 'report.json'), 'utf8')) as Array<{
          analysis?: { advisories?: { state?: string } };
        }>;
        expect(mobViews[0]?.analysis?.advisories?.state).toBe('measured');

        const macPath = join(tmp, 'macos.json');
        const macOut = join(tmp, 'macos-out');
        const winRect = makeBoxRect(0, 0, 800, 600);
        const btnRect = makeBoxRect(40, 80, 160, 128);
        writeFileSync(
          macPath,
          JSON.stringify({
            schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION, platform: 'macos', unit: 'pt', status: 'ok',
            capturedAt: '2027-01-01T00:00:00Z', permissions: { accessibility: true, screenRecording: false },
            request: {
              pid: 1, bundleId: 'com.example.app', windowId: 1, windowTitle: 'Settings', geometryOnly: true,
              screenshotOutPath: null, maxDepth: 16, maxNodes: 1000, timeoutMs: 5000, redactInputValues: true,
            },
            display: null, displays: [],
            window: {
              windowId: 1, pid: 1, bundleId: 'com.example.app', appName: 'App', title: 'Settings', role: 'AXWindow',
              subrole: null, isMain: true, isFocused: true, frameGlobalPt: winRect, frameLocalPt: winRect,
              visibleFrameGlobalPt: winRect, visibleFrameLocalPt: winRect, isClippedByDisplay: false,
              contentRectLocalPt: winRect, titlebarHeightPt: 28, toolbarHeightPt: 0,
              coordinateSpace: { globalOriginPt: { x: 0, y: 0 }, localOriginPt: { x: 0, y: 0 }, globalYAxis: 'down', scaleFactor: 2 },
            },
            screenshot: {
              status: 'skipped_geometry_only', format: null, filePath: null, scaleFactor: null,
              logicalSizePt: null, physicalSizePx: null, contentRectLocalPt: null, failureReason: null,
            },
            root: {
              id: 'w1', parentId: null, depth: 0, role: 'AXWindow', subrole: null, roleCategory: 'window',
              title: 'Settings', label: null, identifier: null, value: null, valueRedacted: false,
              enabled: true, focused: false, selected: null, frameGlobalPt: winRect, frameLocalPt: winRect,
              clippedLocalPt: winRect, isClippedByWindow: false, inTitlebar: false, inToolbar: false, inNavigation: false,
              children: [{
                id: 'b1', parentId: 'w1', depth: 1, role: 'AXButton', subrole: null, roleCategory: 'button',
                title: 'Apply', label: null, identifier: 'applyBtn', value: null, valueRedacted: false,
                enabled: true, focused: false, selected: null, frameGlobalPt: btnRect, frameLocalPt: btnRect,
                clippedLocalPt: btnRect, typography: { fontSize: 12, fontWeight: 500 },
                isClippedByWindow: false, inTitlebar: false, inToolbar: false, inNavigation: false, children: [],
              }],
            },
            stats: {
              nodesVisited: 2, nodesEmitted: 2, prunedHiddenCount: 0, prunedOffscreenCount: 0,
              prunedDepthCount: 0, prunedNodeCapCount: 0, redactedValueCount: 0, maxDepthReached: 1,
              truncated: false, truncationReason: null, elapsedMs: 1,
            },
            warnings: [], error: null,
          }),
        );
        const macRes = (await handleMcpJsonRpc({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'layout_probe_macos_scan',
            arguments: {
              captureJsonPath: macPath,
              advisories: 'craft',
              outDir: macOut,
            },
          },
        })) as { error?: { code: number }; result?: { isError?: boolean } };
        expect(macRes.error).toBeUndefined();
        expect(macRes.result?.isError).toBe(false);
        const macViews = JSON.parse(readFileSync(join(macOut, 'report.json'), 'utf8')) as Array<{
          analysis?: { advisories?: { state?: string } };
        }>;
        expect(macViews[0]?.analysis?.advisories?.state).toBe('measured');

        // Standard advisories: "off" succeeds cleanly; web-only "ai-slop", getters (0 hits), and prototype-inherited advisories MUST return -32602
        const mobOff = (await handleMcpJsonRpc({
          jsonrpc: '2.0',
          id: 10,
          method: 'tools/call',
          params: { name: 'layout_probe_mobile_scan', arguments: { platform: 'android', treePath: xmlPath, density: 3, advisories: 'off' } },
        })) as { error?: { code: number }; result?: { isError?: boolean } };
        expect(mobOff.error).toBeUndefined();
        expect(mobOff.result?.isError).toBe(false);

        const macOff = (await handleMcpJsonRpc({
          jsonrpc: '2.0',
          id: 11,
          method: 'tools/call',
          params: { name: 'layout_probe_macos_scan', arguments: { captureJsonPath: macPath, advisories: 'off' } },
        })) as { error?: { code: number }; result?: { isError?: boolean } };
        expect(macOff.error).toBeUndefined();
        expect(macOff.result?.isError).toBe(false);

        for (const [name, baseArgs] of [
          ['layout_probe_mobile_scan', { platform: 'android', treePath: xmlPath, density: 3 }],
          ['layout_probe_macos_scan', { captureJsonPath: macPath }],
        ] as const) {
          const bad = (await handleMcpJsonRpc({
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name, arguments: { ...baseArgs, advisories: 'ai-slop' } },
          })) as { error?: { code: number } };
          expect(bad.error?.code).toBe(-32602);

          let getterHits = 0;
          const getterArgs: Record<string, unknown> = { ...baseArgs };
          Object.defineProperty(getterArgs, 'advisories', {
            enumerable: true,
            get() {
              getterHits++;
              return 'craft';
            },
          });
          const getterRes = (await handleMcpJsonRpc({
            jsonrpc: '2.0',
            id: 4,
            method: 'tools/call',
            params: { name, arguments: getterArgs },
          })) as { error?: { code: number } };
          expect(getterRes.error?.code).toBe(-32602);
          expect(getterHits).toBe(0);

          let throwHits = 0;
          const throwingArgs: Record<string, unknown> = { ...baseArgs };
          Object.defineProperty(throwingArgs, 'advisories', {
            enumerable: true,
            get() {
              throwHits++;
              throw new Error('boom');
            },
          });
          const throwRes = (await handleMcpJsonRpc({
            jsonrpc: '2.0',
            id: 5,
            method: 'tools/call',
            params: { name, arguments: throwingArgs },
          })) as { error?: { code: number } };
          expect(throwRes.error?.code).toBe(-32602);
          expect(throwHits).toBe(0);

          const protoArgs = Object.assign(Object.create({ advisories: 'craft' }), baseArgs);
          const protoRes = (await handleMcpJsonRpc({
            jsonrpc: '2.0',
            id: 6,
            method: 'tools/call',
            params: { name, arguments: protoArgs },
          })) as { error?: { code: number } };
          expect(protoRes.error?.code).toBe(-32602);
        }
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    });
  });
});
