import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AdvisoryMode, AdvisoryProfile } from '../../../src/index.js';
import { VIEWPORT_PRESETS } from '../../../src/core/geometry.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { ScanView } from '../../../src/core/types/scan.js';
import {
  buildCliSummaryJson,
  formatCliViewCoverageLines,
} from '../../../src/interfaces/coverage-output.js';
import { diffScanFindings } from '../../../src/report/finding-evidence.js';
import { makeBoxRect, makeFrozenAtom } from '../../support/step-b-fixtures.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');

function makeComparableView(opts: {
  url?: string;
  urlFingerprint?: string;
  sessionFingerprint?: string;
  withFinding?: boolean;
  ordinal?: number;
  planned?: number;
}): ScanView {
  const baseButtons = Array.from({ length: 5 }, (_, i) =>
    makeFrozenAtom(`B-${i}`, makeBoxRect(40, 40 + i * 60, 120, 36), {
      kind: 'control',
      subKind: 'button',
      selector: `#btn-${i}`,
      label: `Action ${i}`,
    }),
  );
  const targetAtom = makeFrozenAtom(
    'A-target',
    makeBoxRect(opts.withFinding ? 44 : 40, 340, 120, 36),
    {
      kind: 'control',
      subKind: 'button',
      selector: '#cta-target',
      label: 'Primary',
    },
  );
  const analysis = analyzeAtomsAndOptical({
    atoms: [...baseButtons, targetAtom],
    viewport: { width: 1280, height: 800 },
    platform: 'web',
    unit: 'px',
    checkPillOptical: false,
  });
  return {
    url: opts.url ?? 'https://app.test/q',
    title: 'Test',
    platform: 'web',
    unit: 'px',
    scaleFactor: 1,
    httpStatus: 200,
    viewport: VIEWPORT_PRESETS['13inch'],
    provenance: {
      reportSchemaVersion: 2,
      detectorVersion: '0.8.4',
      configurationKey: 'cfg-1',
      planKey: 'plan-1',
      ordinal: opts.ordinal ?? 0,
      planned: opts.planned ?? 1,
      complete: true,
      urlFingerprint: opts.urlFingerprint ?? 'fp-default',
      sessionFingerprint: opts.sessionFingerprint ?? 'sess-default',
      key: {
        ordinal: opts.ordinal ?? 0,
        requested: opts.url ?? 'https://app.test/q',
        effective: opts.url ?? 'https://app.test/q',
        platform: 'web',
        profile: '13inch',
        width: 1280,
        height: 800,
        scheme: 'no-preference',
        motion: 'no-preference',
        step: 0,
        fold: 0,
        scrollX: 0,
        scrollY: 0,
        layerPath: ['base'],
      },
    },
    analysis,
    scannedAt: '2026-12-24T00:00:00.000Z',
  };
}

describe('Audit Group C — Diff Provenance, SDK Surface, CLI Output & Packaging (Items 24-29)', () => {
  it('#24: diffScanFindings honors urlFingerprint & sessionFingerprint (?bad->?good & session change return unverified; [?x=1,?x=2] self-diff has 0 ambiguous)', () => {
    const beforeBad = makeComparableView({ urlFingerprint: 'fp-bad', withFinding: true });
    expect(beforeBad.analysis.findings.length).toBeGreaterThan(0);
    const afterGood = makeComparableView({ urlFingerprint: 'fp-good', withFinding: false });
    expect(afterGood.analysis.findings.length).toBe(0);

    const urlDiff = diffScanFindings([beforeBad], [afterGood], { sameConfiguration: true });
    expect(urlDiff.some((c) => c.status === 'resolved')).toBe(false);
    expect(urlDiff.some((c) => c.status === 'unverified')).toBe(true);

    const beforeSess = makeComparableView({
      urlFingerprint: 'fp-same',
      sessionFingerprint: 'sess-A',
      withFinding: true,
    });
    const afterSess = makeComparableView({
      urlFingerprint: 'fp-same',
      sessionFingerprint: 'sess-B',
      withFinding: false,
    });
    const sessDiff = diffScanFindings([beforeSess], [afterSess], { sameConfiguration: true });
    expect(sessDiff.some((c) => c.status === 'resolved')).toBe(false);
    expect(sessDiff.some((c) => c.status === 'unverified')).toBe(true);

    // 2-query self-diff [?x=1, ?x=2] both redacted to /q but distinct urlFingerprints -> 0 ambiguous!
    const q1 = makeComparableView({ urlFingerprint: 'fp-x1', withFinding: true, ordinal: 0, planned: 2 });
    const q2 = makeComparableView({ urlFingerprint: 'fp-x2', withFinding: true, ordinal: 1, planned: 2 });
    const selfDiff = diffScanFindings([q1, q2], [q1, q2], { sameConfiguration: true });
    expect(selfDiff.length).toBeGreaterThan(0);
    expect(selfDiff.every((c) => c.status === 'persisting')).toBe(true);
    expect(selfDiff.some((c) => c.status === 'ambiguous')).toBe(false);
  });

  it('#25: AdvisoryMode is exported as an exact type alias of AdvisoryProfile', () => {
    const mode: AdvisoryMode = 'ai-slop';
    const profile: AdvisoryProfile = mode;
    expect(profile).toBe('ai-slop');
  });

  it('#26: CLI coverage output renders measured ai-slop advisories, and CLI --json includes comparisons', () => {
    const view = makeComparableView({ withFinding: false });
    const extendedView: ScanView = {
      ...view,
      analysis: {
        ...view.analysis,
        advisories: {
          version: 1,
          state: 'measured',
          mode: 'ai-slop',
          surface: 'marketing-landing',
          coverage: { eligible: 10, evaluated: 10, skipped: 0, truncated: 0 },
          ruleSkips: [],
          excludedBySpec: [],
          items: [
            {
              autoFix: false,
              affectsScore: false,
              affectsGate: false,
              level: 'advisory',
              action: 'design-taste-review',
              message: 'Co-occurring AI-slop signals detected',
              signals: [
                { id: 'S1', dimension: 'color', actual: 0.9, threshold: 0.5, sampleSize: 10, atomIds: ['A-1'] },
                { id: 'S4', dimension: 'structure', actual: 4, threshold: 3, sampleSize: 10, atomIds: ['A-1'] },
              ],
            },
          ],
        },
        comparisons: {
          version: 1,
          state: 'measured',
          items: [],
          coverage: { evaluated: 7, skipped: 0 },
        },
      } as ScanView['analysis'],
    };

    const lines = formatCliViewCoverageLines(extendedView, 'en');
    const joined = lines.join('\n');
    expect(joined).toContain('L3 advisories (ai-slop');
    expect(joined).toContain('[S1, S4]');

    const summary = buildCliSummaryJson([extendedView], { lang: 'en' });
    expect(
      (summary.views[0] as unknown as { comparisons?: { coverage?: { evaluated?: number } } })
        .comparisons?.coverage?.evaluated,
    ).toBe(7);
  });

  it('#27: CLI rejects `scan --platform android` and supports `-V --json` cleanly', () => {
    const cliDist = resolve(REPO_ROOT, 'dist/interfaces/cli.js');
    const verJson = execFileSync(process.execPath, [cliDist, '-V', '--json'], {
      encoding: 'utf8',
    });
    const parsedVer = JSON.parse(verJson) as { version: string };
    expect(parsedVer.version).toMatch(/^\d+\.\d+\.\d+/);

    const verPlain = execFileSync(process.execPath, [cliDist, '-V'], { encoding: 'utf8' }).trim();
    expect(verPlain).toBe(parsedVer.version);

    const badScan = spawnSync(
      process.execPath,
      [cliDist, 'scan', 'http://127.0.0.1:9/', '--platform', 'android'],
      { encoding: 'utf8' },
    );
    expect(badScan.status).not.toBe(0);
    expect(badScan.stderr).toMatch(/Mobile-only flags.*not supported by caliper scan/i);
  });

  it('#28 & #29: check-product.mjs forces npm offline/no-update-notifier and READMEs accurately document CLI vs SDK config loading', () => {
    const checkProd = readFileSync(resolve(REPO_ROOT, 'scripts/check-product.mjs'), 'utf8');
    const packEnv = readFileSync(resolve(REPO_ROOT, 'scripts/lib/pack-env.mjs'), 'utf8');
    expect(checkProd).toContain("./lib/pack-env.mjs");
    expect(packEnv).toContain("npm_config_update_notifier: 'false'");
    expect(packEnv).toContain("npm_config_offline: 'true'");

    const readmeEn = readFileSync(resolve(REPO_ROOT, 'README.md'), 'utf8');
    const readmeZh = readFileSync(resolve(REPO_ROOT, 'README.zh-CN.md'), 'utf8');
    expect(readmeEn).toContain('auto-load `caliper.config.json`');
    expect(readmeEn).toContain('does **not** auto-read `caliper.config.json`');
    expect(readmeZh).toContain('自动加载当前工作目录的 `caliper.config.json`');
    expect(readmeZh).toContain('**不会**自动读取当前工作目录的 `caliper.config.json`');
  });
});
