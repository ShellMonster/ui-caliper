import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { matchStructuredTokens } from '../src/adapters/web/extractor/page/coverage/token.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { formatOverlayFindingBadge } from '../src/core/rails/overlay-dto.js';
import { evaluateTokenMidBreak } from '../src/core/rules/coverage/token-mid-break.js';
import { analyzeTypographyRules } from '../src/core/rules/typography/run.js';
import { compileDtcgToLayoutSpecV2 } from '../src/core/tokens/v2/compile.js';
import { parseDtcgTokens } from '../src/core/tokens/v2/dtcg.js';
import { evaluateTokensV2 } from '../src/core/tokens/v2/evaluate.js';
import { parseLayoutSpec } from '../src/core/tokens/v2/validate.js';
import {
  classifyTextScript,
  classifyTypographyRole,
  isCjkUppercaseOpticalCompensation,
  isEyebrowHeadingCandidate,
  MAX_TYPOGRAPHY_SAMPLES,
} from '../src/core/typography-roles.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { ProbeVerdict } from '../src/core/types/l0/extensions.js';
import type { ScanView } from '../src/core/types/scan.js';
import type { TypographySample } from '../src/core/types/typography.js';
import { readBeforeReportFile } from '../src/interfaces/mcp/diff/read.js';
import { summarizeReportCoverage } from '../src/report/coverage/report.js';
import { summarizeViewCoverage } from '../src/report/coverage/view.js';
import { diffScanFindings } from '../src/report/finding-evidence.js';
import { buildHtmlReport } from '../src/report/html-report.js';

function makeSample(overrides: Partial<TypographySample> & { sampleId: string; fontSize: number }): TypographySample {
  return {
    source: 'css-computed',
    unit: 'pt',
    rect: makeBoxRect(16, 16, 120, 48),
    selector: `#${overrides.sampleId}`,
    label: overrides.label ?? `Item ${overrides.sampleId}`,
    regionId: 'main',
    groupContainerId: 'grp-1',
    role: 'segmented-tab',
    script: classifyTextScript(overrides.label ?? `Item ${overrides.sampleId}`),
    ...overrides,
  };
}

function makeAtom(overrides: Partial<VisualAtom> & { id: string }): VisualAtom {
  return {
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: overrides.id,
    text: overrides.id,
    selector: `#${overrides.id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: makeBoxRect(16, 16, 100, 48),
    ...overrides,
  };
}

describe('v0.10.0 PR1 Typography Core & Web Pipeline', () => {
  describe('Module 1: Typography roles & script classification SSOT', () => {
    it('classifies CJK, Latin, mixed, and other scripts accurately', () => {
      expect(classifyTextScript('首页设置')).toBe('cjk');
      expect(classifyTextScript('Inbox Settings')).toBe('latin');
      expect(classifyTextScript('邮件 Inbox')).toBe('mixed');
      expect(classifyTextScript('1234.0')).toBe('other');
      expect(classifyTextScript('   ')).toBe('other');
    });

    it('classifies semantic roles and decorative exclusions without LLM heuristics', () => {
      expect(classifyTypographyRole({ tag: 'h1', text: 'Mail' })).toBe('page-title');
      expect(classifyTypographyRole({ tag: 'h2', text: 'Confirm', inOverlay: true })).toBe('dialog-title');
      expect(classifyTypographyRole({ tag: 'h2', text: 'Folders' })).toBe('section-heading');
      expect(classifyTypographyRole({ tag: 'h3', text: 'Summary', inCard: true })).toBe('card-title');
      expect(classifyTypographyRole({ tag: 'a', text: 'Inbox', inNavContainer: true })).toBe('nav-item');
      expect(classifyTypographyRole({ tag: 'button', ariaRole: 'tab', text: 'All' })).toBe('segmented-tab');
      expect(classifyTypographyRole({ tag: 'button', text: 'Send', hasDistinctSurface: true })).toBe('button-solid');
      expect(classifyTypographyRole({ tag: 'button', text: 'Cancel', hasDistinctSurface: false })).toBe('button-ghost');
      expect(classifyTypographyRole({ tag: 'div', ariaRole: 'option', text: 'Drafts' })).toBe('menu-option');
      expect(classifyTypographyRole({ tag: 'label', text: 'To' })).toBe('form-label');
      expect(classifyTypographyRole({ tag: 'input', text: 'user@example.com' })).toBe('field-value');
      expect(classifyTypographyRole({ tag: 'th', text: 'Date' })).toBe('table-header');
      expect(classifyTypographyRole({ tag: 'span', text: 'Sender', inListRow: true, listRowPrimaryFontSize: 16, fontSize: 16 })).toBe('list-primary');
      expect(classifyTypographyRole({ tag: 'span', text: '10:30', inListRow: true, listRowPrimaryFontSize: 16, fontSize: 13 })).toBe('caption-meta');
      expect(classifyTypographyRole({ tag: 'p', text: 'This is a longer paragraph of body prose content.', lineCount: 2 })).toBe('body-prose');
      expect(classifyTypographyRole({ tag: 'code', text: 'npm run test' })).toBe('excluded-decorative');
      expect(classifyTypographyRole({ tag: 'button', text: 'Brand', isBrandLogo: true })).toBe('excluded-decorative');
      expect(classifyTypographyRole({ tag: 'span', text: '···' })).toBe('excluded-decorative');
    });

    it('recognizes eyebrow candidates and CJK/uppercase-ASCII optical compensation', () => {
      expect(isEyebrowHeadingCandidate({ text: 'NEW RELEASE', lineCount: 1, verticalGap: 8 })).toBe(true);
      expect(isEyebrowHeadingCandidate({ text: 'Normal Long Subtitle Heading Here', lineCount: 1, verticalGap: 8 })).toBe(false);
      expect(
        isCjkUppercaseOpticalCompensation(
          { script: 'cjk', label: '首页', fontSize: 14 },
          { script: 'latin', label: 'API', fontSize: 13 },
        ),
      ).toBe(true);
      expect(
        isCjkUppercaseOpticalCompensation(
          { script: 'cjk', label: '首页', fontSize: 15 },
          { script: 'latin', label: 'API', fontSize: 13 },
        ),
      ).toBe(false);
    });

    it('exposes MAX_TYPOGRAPHY_SAMPLES = 512', () => {
      expect(MAX_TYPOGRAPHY_SAMPLES).toBe(512);
    });
  });

  describe('Module 2: Wire decoder closed-schema validation for typographySamples', () => {
    const basePayload = {
      frameId: 'frame:0',
      viewport: { width: 1280, height: 720 },
      atoms: [],
      stats: {
        domNodesVisited: 10,
        prunedSubtrees: 0,
        tableRowsSampled: 0,
        virtualItemsSampled: 0,
        samplingTruncated: false,
        stopReason: 'complete',
        budgetReached: false,
        candidatesSampled: 0,
        supplementalNodesVisited: 0,
        supplementalBudgetReached: false,
        signalNodesIndexed: 10,
        textNodesScanned: 2,
        clipScanned: 0,
        probedOpticalAtomIds: [],
        extractTimeMs: 1,
      },
    };

    it('accepts valid typographySamples and rejects invalid or duplicate entries', () => {
      const valid = decodeDomExtractResult(
        JSON.stringify({
          ...basePayload,
          typographySamples: [
            makeSample({ sampleId: 'TS-1', fontSize: 13.5, unit: 'px' }),
          ],
          typographyTruncated: false,
        }),
      );
      expect(valid.typographySamples?.length).toBe(1);

      expect(() =>
        decodeDomExtractResult({
          ...basePayload,
          typographyTruncated: true,
        }),
      ).toThrow(/typographySamples/);

      expect(() =>
        decodeDomExtractResult({
          ...basePayload,
          typographySamples: [
            makeSample({ sampleId: 'TS-dup', fontSize: 14, unit: 'px' }),
            makeSample({ sampleId: 'TS-dup', fontSize: 14, unit: 'px' }),
          ],
        }),
      ).toThrow(/duplicate/i);

      expect(() =>
        decodeDomExtractResult({
          ...basePayload,
          typographySamples: [
            makeSample({ sampleId: 'TS-bad', fontSize: 0, unit: 'px' }),
          ],
        }),
      ).toThrow();
    });
  });

  describe('Module 3: L0 core typography rules & extensions', () => {
    it('detects lanyou-mail 11.5pt vs 13.5pt peer-font-size-drift and enforces exemptions', () => {
      const verdicts: ProbeVerdict[] = [];
      const res = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'ios',
        unit: 'pt',
        lang: 'en',
        probeVerdictsOut: verdicts,
        typographySamples: [
          makeSample({ sampleId: 't1', fontSize: 13.5, label: 'All' }),
          makeSample({ sampleId: 't2', fontSize: 13.5, label: 'Unread' }),
          makeSample({ sampleId: 't3', fontSize: 13.5, label: 'Flagged' }),
          makeSample({ sampleId: 't4', fontSize: 11.5, label: 'Attachments', isSelected: true }),
        ],
      });
      const drift = res.findings.filter((f) => f.rule === 'peer-font-size-drift');
      expect(drift.length).toBe(1);
      expect(drift[0].severity).toBe('error');
      expect(drift[0].deltaPx).toBe(-2);
      expect(drift[0].typographyMetrics?.measuredFontSize).toBe(11.5);
      expect(drift[0].typographyMetrics?.expectedFontSize).toBe(13.5);
      expect(verdicts.some((v) => v.subject.id === 't4' && v.state === 'failed')).toBe(true);

      // Unique selected enlarged Tab (16pt > 14pt) MUST be exempt!
      const selectedOk = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'ios',
        unit: 'pt',
        lang: 'en',
        typographySamples: [
          makeSample({ sampleId: 'a1', fontSize: 14, label: 'Tab 1' }),
          makeSample({ sampleId: 'a2', fontSize: 14, label: 'Tab 2' }),
          makeSample({ sampleId: 'a3', fontSize: 14, label: 'Tab 3' }),
          makeSample({ sampleId: 'a4', fontSize: 16, label: 'Tab 4', isSelected: true }),
        ],
      });
      expect(selectedOk.findings.filter((f) => f.rule === 'peer-font-size-drift')).toHaveLength(0);

      // CJK vs uppercase ASCII optical compensation (14px vs 13px) MUST be exempt!
      const cjkComp = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'zh',
        typographySamples: [
          makeSample({ sampleId: 'c1', unit: 'px', fontSize: 14, label: '首页', role: 'nav-item', script: 'cjk' }),
          makeSample({ sampleId: 'c2', unit: 'px', fontSize: 14, label: '消息', role: 'nav-item', script: 'cjk' }),
          makeSample({ sampleId: 'c3', unit: 'px', fontSize: 14, label: '设置', role: 'nav-item', script: 'cjk' }),
          makeSample({ sampleId: 'c4', unit: 'px', fontSize: 13, label: 'API', role: 'nav-item', script: 'latin' }),
        ],
      });
      expect(cjkComp.findings.filter((f) => f.rule === 'peer-font-size-drift')).toHaveLength(0);

      // Strong-bind N=2 pair micro-drift (13 vs 14) caught; intentional jump (12 vs 16) allowed.
      const pairDrift = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          makeSample({ sampleId: 'p1', unit: 'px', fontSize: 14, label: 'Save', role: 'button-solid', hasDistinctSurface: true }),
          makeSample({ sampleId: 'p2', unit: 'px', fontSize: 13, label: 'Cancel', role: 'button-solid', hasDistinctSurface: true }),
        ],
      });
      expect(pairDrift.findings.filter((f) => f.rule === 'peer-font-size-drift')).toHaveLength(1);

      const pairJump = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          makeSample({ sampleId: 'j1', unit: 'px', fontSize: 16, label: 'Save', role: 'button-solid', hasDistinctSurface: true }),
          makeSample({ sampleId: 'j2', unit: 'px', fontSize: 12, label: 'Skip', role: 'button-solid', hasDistinctSurface: true }),
        ],
      });
      expect(pairJump.findings.filter((f) => f.rule === 'peer-font-size-drift')).toHaveLength(0);

      // N>=4 strong-consensus single outlier (14×4 + 18) caught
      const singleOutlier = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          makeSample({ sampleId: 'o1', unit: 'px', fontSize: 14, label: 'Home', role: 'nav-item' }),
          makeSample({ sampleId: 'o2', unit: 'px', fontSize: 14, label: 'Inbox', role: 'nav-item' }),
          makeSample({ sampleId: 'o3', unit: 'px', fontSize: 14, label: 'Drafts', role: 'nav-item' }),
          makeSample({ sampleId: 'o4', unit: 'px', fontSize: 14, label: 'Trash', role: 'nav-item' }),
          makeSample({ sampleId: 'o5', unit: 'px', fontSize: 18, label: 'Spam', role: 'nav-item' }),
        ],
      });
      expect(singleOutlier.findings.filter((f) => f.rule === 'peer-font-size-drift')).toHaveLength(1);
    });

    it('detects heading-size-inversion and exempts uppercase eyebrow kickers', () => {
      const inverted = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          makeSample({
            sampleId: 'h2',
            unit: 'px',
            role: 'card-title',
            headingLevel: 2,
            fontSize: 14,
            label: 'Section Heading',
            rect: makeBoxRect(16, 16, 260, 36),
          }),
          makeSample({
            sampleId: 'h3',
            unit: 'px',
            role: 'card-title',
            headingLevel: 3,
            fontSize: 20,
            label: 'Subheading Larger',
            rect: makeBoxRect(16, 44, 260, 72),
          }),
        ],
      });
      expect(inverted.findings.filter((f) => f.rule === 'heading-size-inversion')).toHaveLength(1);

      const eyebrow = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          makeSample({
            sampleId: 'eb',
            unit: 'px',
            role: 'card-title',
            headingLevel: 2,
            fontSize: 12,
            lineCount: 1,
            label: 'FEATURED NEWS',
            rect: makeBoxRect(16, 16, 200, 30),
          }),
          makeSample({
            sampleId: 'mh',
            unit: 'px',
            role: 'card-title',
            headingLevel: 3,
            fontSize: 24,
            label: 'Launch Summary',
            rect: makeBoxRect(16, 38, 260, 70),
          }),
        ],
      });
      expect(eyebrow.findings.filter((f) => f.rule === 'heading-size-inversion')).toHaveLength(0);
    });

    it('detects text-line-box-cramped for tight single-line controls and multi-line leading', () => {
      const res = analyzeTypographyRules({
        retainedAtoms: [],
        platform: 'web',
        unit: 'px',
        lang: 'en',
        typographySamples: [
          makeSample({
            sampleId: 'btn',
            unit: 'px',
            role: 'button-solid',
            fontSize: 16,
            lineCount: 1,
            rect: makeBoxRect(16, 16, 100, 32), // 16px tall < 1.15 * 16 = 18.4px
          }),
          makeSample({
            sampleId: 'prose',
            unit: 'px',
            role: 'body-prose',
            fontSize: 16,
            lineCount: 3,
            lineHeight: 14, // 14 < 1.05 * 16 = 16.8
            rect: makeBoxRect(16, 60, 300, 110),
          }),
        ],
      });
      const cramped = res.findings.filter((f) => f.rule === 'text-line-box-cramped');
      expect(cramped).toHaveLength(2);
    });

    it('catches lanyou-mail 20pt label vs 48dp centered chip key-value misalignment', () => {
      const lbl = makeAtom({
        id: 'lbl-to',
        subKind: 'label',
        tag: 'label',
        label: 'To',
        text: 'To',
        lineCount: 1,
        rect: makeBoxRect(16, 100, 60, 120), // 20dp tall top-aligned, midY = 110
      });
      const chip = makeAtom({
        id: 'chip-user',
        subKind: 'pill',
        controlTag: 'chip',
        tag: 'button',
        label: 'Alice',
        text: 'Alice',
        rect: makeBoxRect(76, 100, 220, 148), // 48dp tall centered, midY = 124 (delta = -14dp)
      });
      const analysis = analyzeAtomsAndOptical({
        atoms: [lbl, chip],
        viewport: { width: 393, height: 852 },
        platform: 'android',
        unit: 'dp',
        checkPillOptical: false,
      });
      const misalign = analysis.findings.filter((f) => f.rule === 'form-label-control-misalign');
      expect(misalign.length).toBe(1);
      expect(misalign[0].deltaPx).toBe(-14);
    });

    it('matches and flags unit-quantity token-mid-break (e.g., 1234.0 MB)', () => {
      const tokens = matchStructuredTokens('Attachment size 1234.0 MB total, 256 GB max, 120 ms, 98.5 %');
      expect(tokens.map((t) => `${t.kind}:${t.text}`)).toEqual([
        'unit-quantity:1234.0 MB',
        'unit-quantity:256 GB',
        'unit-quantity:120 ms',
        'unit-quantity:98.5 %',
      ]);

      const out = evaluateTokenMidBreak([
        {
          kind: 'break',
          frameId: 'frame:0',
          subject: {
            id: 'W-1',
            scope: 'doc:0',
            container: 'main',
            selector: '#size',
            rect: makeBoxRect(10, 10, 80, 50),
          },
          token: 'unit-quantity',
          length: 9,
          offset: 7,
          lines: [makeBoxRect(10, 10, 75, 28), makeBoxRect(10, 30, 35, 48)],
        },
      ]);
      expect(out.candidates).toHaveLength(1);
      expect(out.candidates[0].rule).toBe('token-mid-break');
    });
  });

  describe('Module 4: L1 Web readable typography guidelines', () => {
    it('flags CJK < 12px, Latin < 11px, and out-of-range prose line-height as non-scoring info', () => {
      const analysis = analyzeAtomsAndOptical({
        atoms: [makeAtom({ id: 'a1', text: 'OK', fontSizePx: 14 })],
        viewport: { width: 1280, height: 720 },
        platform: 'web',
        unit: 'px',
        analyzerOptions: { guidelines: 'web-wcag' },
        typographySamples: [
          makeSample({ sampleId: 'cjk-small', unit: 'px', role: 'caption-meta', fontSize: 11, label: '中文小字', script: 'cjk' }),
          makeSample({ sampleId: 'lat-ok', unit: 'px', role: 'caption-meta', fontSize: 11, label: 'Latin', script: 'latin' }),
          makeSample({ sampleId: 'lat-tiny', unit: 'px', role: 'caption-meta', fontSize: 10, label: 'Tiny', script: 'latin' }),
          makeSample({ sampleId: 'fn-ok', unit: 'px', role: 'caption-meta', fontSize: 9, label: 'Legal', script: 'latin', isFootnote: true }),
          makeSample({ sampleId: 'prose-tight', unit: 'px', role: 'body-prose', fontSize: 16, lineCount: 3, lineHeight: 19, script: 'latin' }),
        ],
      });
      expect(analysis.guidelines?.state).toBe('measured');
      const ids = (analysis.guidelines?.items ?? []).map((i) => i.id);
      expect(ids).toContain('web-minimum-readable-font-size');
      expect(ids).toContain('prose-line-height-and-measure');
      for (const item of analysis.guidelines?.items ?? []) {
        expect(item.level).toBe('info');
        expect(item.autoFix).toBe(false);
        expect(item.affectsScore).toBe(false);
      }
    });
  });

  describe('Module 5: L2 LayoutSpec v2, DTCG composite typography, and empty-card fix', () => {
    it('parses and compiles DTCG 2025.10 composite $type: typography tokens', () => {
      const parsed = parseDtcgTokens({
        scale: {
          md: { $type: 'dimension', $value: { value: 14, unit: 'px' } },
        },
        type: {
          body: {
            $type: 'typography',
            $value: {
              fontSize: '{scale.md}',
              fontWeight: 'bold',
              lineHeight: 1.5,
            },
          },
        },
      });
      expect(parsed.tokens['type.body']).toEqual({
        path: 'type.body',
        type: 'typography',
        fontSize: { value: 14, unit: 'px' },
        fontWeight: 700,
        lineHeight: 1.5,
      });

      const compiled = compileDtcgToLayoutSpecV2(
        {
          type: {
            body: {
              $type: 'typography',
              $value: { fontSize: { value: 14, unit: 'px' }, fontWeight: 400 },
            },
          },
        },
        {
          version: 1,
          sets: [
            {
              id: 'web-type',
              platform: 'web',
              scope: '*',
              unit: 'px',
              tolerance: 0.25,
              metrics: { fontSize: ['type.body'] },
            },
          ],
        },
      );
      expect(compiled.spec.designTokens?.[0].values.fontSize).toEqual([14]);
    });

    it('enforces conventions.typographyRoles across breakpoints and emits PassedSpecProof', () => {
      const spec = parseLayoutSpec({
        version: 2,
        conventions: {
          typographyRoles: [
            {
              id: 'mobile-tab-135',
              platform: 'ios',
              width: { min: 360, maxExclusive: 480 },
              role: 'segmented-tab',
              allowedFontSizes: [13.5],
              tolerance: 0.25,
              unit: 'pt',
            },
          ],
        },
      });
      const res = evaluateTokensV2({
        spec,
        platform: 'ios',
        unit: 'pt',
        viewportWidth: 393,
        viewKey: 'v1',
        scopeId: 'doc:0',
        typographySamples: [
          makeSample({ sampleId: 's-bad', role: 'segmented-tab', fontSize: 11.5 }),
          makeSample({ sampleId: 's-ok', role: 'segmented-tab', fontSize: 13.5 }),
        ],
      });
      expect(res.violations).toHaveLength(1);
      expect((res.violations[0] as { delta?: number }).delta).toBe(-2);
      expect(res.passedProofs.some((p) => p.fact === 'fontSize' && p.atomIds.includes('s-ok'))).toBe(true);
    });

    it('does not validate inherited font-size on empty cards and emits specSkips when missing', () => {
      const analysis = analyzeAtomsAndOptical({
        atoms: [
          makeAtom({ id: 'card-empty', kind: 'card', subKind: 'card', tag: 'div', text: '', fontSizePx: 19 }),
        ],
        viewport: { width: 1280, height: 720 },
        platform: 'web',
        unit: 'px',
        analyzerOptions: {
          layoutSpec: {
            version: 2,
            designTokens: [
              {
                id: 'web-font-scale',
                platform: 'web',
                scope: '*',
                unit: 'px',
                tolerance: 0.25,
                values: { fontSize: [14, 16] },
              },
            ],
          },
        },
      });
      expect(analysis.specViolations ?? []).toHaveLength(0);
      expect(analysis.specSkips?.some((s) => s.skipReason.includes('no-font-size-samples'))).toBe(true);
    });
  });

  describe('Module 6: L3 craft typography advisories', () => {
    it('flags type-scale-sprawl, workspace-heading-body-scale-imbalance, and control-font-proportion-imbalance', () => {
      const sizes = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 24];
      const sprawlSamples: TypographySample[] = sizes.map((sz, idx) =>
        makeSample({ sampleId: `sp-${idx}`, unit: 'dp', role: 'caption-meta', fontSize: sz }),
      );
      const analysis = analyzeAtomsAndOptical({
        atoms: [],
        viewport: { width: 1280, height: 720 },
        platform: 'android',
        unit: 'dp',
        analyzerOptions: { advisories: 'craft', surface: 'app-workspace' },
        typographySamples: [
          ...sprawlSamples,
          makeSample({ sampleId: 'title', unit: 'dp', role: 'page-title', fontSize: 15 }),
          makeSample({ sampleId: 'body', unit: 'dp', role: 'body-prose', fontSize: 14, lineCount: 3 }),
          makeSample({
            sampleId: 'big-btn',
            unit: 'dp',
            role: 'button-solid',
            fontSize: 12,
            hasDistinctSurface: true,
            rect: makeBoxRect(0, 0, 56, 48), // 48 / 12 = 4.0 >= 3.6
            leadingIconHeight: 32, // 32 / 12 = 2.67 >= 2.4
          }),
        ],
      });
      expect(analysis.advisories?.state).toBe('measured');
      const ids = (analysis.advisories?.items ?? [])
        .map((i) => ('id' in i ? i.id : ''))
        .filter(Boolean);
      expect(ids).toContain('type-scale-sprawl');
      expect(ids).toContain('workspace-heading-body-scale-imbalance');
      expect(ids).toContain('control-font-proportion-imbalance');
      for (const item of analysis.advisories?.items ?? []) {
        expect(item.affectsScore).toBe(false);
        expect(item.affectsGate).toBe(false);
      }
    });
  });

  describe('Module 7: Coverage, redline badges, HTML, Diff, and MCP', () => {
    it('reports typography coverage, ASCII redline badges, escaped HTML, diff guards, and MCP validation', () => {
      const analysisWithTypo = analyzeAtomsAndOptical({
        atoms: [],
        viewport: { width: 393, height: 852 },
        platform: 'ios',
        unit: 'pt',
        typographySamples: [
          makeSample({ sampleId: 't1', fontSize: 13.5, label: 'All' }),
          makeSample({ sampleId: 't2', fontSize: 13.5, label: 'Unread' }),
          makeSample({ sampleId: 't3', fontSize: 13.5, label: 'Starred' }),
          makeSample({ sampleId: 't4', fontSize: 11.5, label: '<script>x</script>' }),
        ],
      });
      expect(analysisWithTypo.coverage?.typography?.state).toBe('measured');
      expect(analysisWithTypo.coverage?.typography?.samplesRetained).toBe(4);

      const finding = analysisWithTypo.findings.find((f) => f.rule === 'peer-font-size-drift')!;
      expect(formatOverlayFindingBadge(finding, 'pt')).toBe(`${finding.id} 11.5pt vs 13.5pt (-2pt)`);

      const viewBefore: ScanView = {
        url: 'app://mail',
        title: 'Mail',
        platform: 'ios',
        unit: 'pt',
        scaleFactor: 3,
        viewport: { id: 'iphone', label: 'iPhone', width: 393, height: 852 },
        analysis: analysisWithTypo,
        scannedAt: '2027-01-01T00:00:00Z',
      };
      const cov = summarizeViewCoverage(viewBefore, 'en');
      expect(cov.typography?.state).toBe('measured');
      expect(cov.typography?.label).toContain('4 sample(s)');
      const repCov = summarizeReportCoverage([viewBefore], 'en');
      expect(repCov.summaryLine).toContain('Typography: measured');

      const html = buildHtmlReport([viewBefore], { lang: 'en' });
      expect(html).toContain('Typography:');
      expect(html).not.toContain('<script>x</script>');

      // Diff without typography telemetry on after view MUST stay unverified
      const analysisNoTypo = analyzeAtomsAndOptical({
        atoms: [],
        viewport: { width: 393, height: 852 },
        platform: 'ios',
        unit: 'pt',
      });
      expect(analysisNoTypo.coverage?.typography?.state).toBe('not-run');
      expect(analysisNoTypo.coverage?.typography?.disabledReason).toBe('missing-typography-telemetry');
      const viewAfterNoTypo: ScanView = { ...viewBefore, analysis: analysisNoTypo };
      const changes = diffScanFindings([viewBefore], [viewAfterNoTypo], { sameConfiguration: true });
      const typoChange = changes.find((c) => c.before?.rule === 'peer-font-size-drift');
      expect(typoChange?.status).toBe('unverified');

      // MCP readBeforeReportFile accepts valid report with typography rules & coverage
      const dir = mkdtempSync(join(tmpdir(), 'caliper-typo-mcp-'));
      try {
        const reportPath = join(dir, 'report.json');
        writeFileSync(reportPath, JSON.stringify([viewBefore]));
        const loaded = readBeforeReportFile(reportPath, { allowedRootDir: dir });
        expect(loaded.views).toHaveLength(1);

        const badPath = join(dir, 'bad.json');
        const badView = {
          ...viewBefore,
          analysis: {
            ...viewBefore.analysis,
            coverage: {
              ...viewBefore.analysis.coverage,
              typography: { state: 'invalid', samplesCollected: -1, samplesRetained: 0 },
            },
          },
        };
        writeFileSync(badPath, JSON.stringify([badView]));
        expect(() => readBeforeReportFile(badPath, { allowedRootDir: dir })).toThrow();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});
