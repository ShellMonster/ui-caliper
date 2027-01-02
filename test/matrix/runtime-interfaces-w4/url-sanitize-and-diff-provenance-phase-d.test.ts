import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { ProbeVerdict } from '../../../src/core/types/l0/extensions.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import type { AtomDecision } from '../../../src/core/types/l0/rail.js';
import type { ScanView, ViewProvenance } from '../../../src/core/types/scan.js';
import {
  redactSecretsInText,
  sanitizeRouteUrlForProvenance,
  sanitizeUrlForDisplay,
} from '../../../src/core/url-sanitize.js';
import { UI_CALIPER_VERSION } from '../../../src/core/version.js';
import { handleDiff } from '../../../src/interfaces/mcp/diff/handle.js';
import {
  evaluateV2PlanComparability,
  evaluateViewCoverageSignature,
} from '../../../src/report/diff-core.js';
import { diffExtendedScanViews } from '../../../src/report/dynamic/diff.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function box(left: number, top: number, width: number, height: number): BoxRect {
  return { left, top, right: left + width, bottom: top + height, width, height, midX: left + width / 2, midY: top + height / 2 };
}

function makeDecision(id: string, selector: string, label: string, rect: BoxRect): AtomDecision {
  return {
    atomId: id, kind: 'control', selector, testId: id, label, rect,
    edges: {
      left: { edge: 'left', coord: rect.left, status: 'aligned', railId: 'XL-1', deltaPx: 0 },
      right: { edge: 'right', coord: rect.right, status: 'aligned', railId: 'XR-1', deltaPx: 0 },
      top: { edge: 'top', coord: rect.top, status: 'aligned', railId: 'YT-1', deltaPx: 0 },
      bottom: { edge: 'bottom', coord: rect.bottom, status: 'aligned', railId: 'YB-1', deltaPx: 0 },
      midY: { edge: 'midY', coord: rect.midY, status: 'aligned', railId: 'YM-1', deltaPx: 0 },
    },
  };
}

function makeProvenance(
  url: string,
  overrides: Partial<ViewProvenance> = {},
  keyOverrides: Partial<ViewProvenance['key']> = {},
): ViewProvenance {
  return {
    reportSchemaVersion: 2,
    detectorVersion: UI_CALIPER_VERSION,
    configurationKey: 'cfg-phase-d-w4',
    urlFingerprint: `fp:${url}`,
    sessionFingerprint: 'sess-phase-d',
    planKey: 'web:13inch:1440x900:light:f1',
    planned: 1,
    ordinal: 0,
    complete: true,
    ...overrides,
    key: {
      ordinal: 0,
      requested: url,
      effective: url,
      platform: 'web',
      profile: '13inch',
      width: 1440,
      height: 900,
      scheme: 'light',
      motion: 'no-preference',
      step: 0,
      fold: 0,
      scrollX: 0,
      scrollY: 0,
      layerPath: ['base'],
      ...keyOverrides,
    },
  };
}

function makePhaseDView(params: {
  readonly url?: string;
  readonly findings?: readonly LayoutFinding[];
  readonly skippedOccluded?: number;
  readonly opticalExecuted?: boolean;
  readonly opticalDisabledReason?: ScanView['analysis']['coverage'] extends infer C
    ? C extends { readonly optical: { readonly disabledReason?: infer R } }
      ? R
      : never
    : never;
  readonly provenance?: ViewProvenance;
  readonly scaleFactor?: number;
  readonly extensions?: { readonly truncated: boolean; readonly truncatedChannels: readonly string[] };
  readonly probeVerdicts?: readonly ProbeVerdict[];
}): ScanView {
  const url = params.url ?? 'http://127.0.0.1:4173/orders?id=1625';
  const findings = params.findings ?? [];
  const d1 = makeDecision('save-btn', '#save-btn', 'Save', box(24, 80, 120, 32));
  const d2 = makeDecision('cancel-btn', '#cancel-btn', 'Cancel', box(20, 140, 120, 32));
  return {
    url,
    title: 'Orders',
    platform: 'web',
    unit: 'px',
    scaleFactor: params.scaleFactor ?? 1,
    viewport: { id: '13inch', label: '13inch', width: 1440, height: 900 },
    provenance: params.provenance,
    probeVerdicts: params.probeVerdicts,
    analysis: {
      viewport: { width: 1440, height: 900 },
      xRails: [],
      yRails: [],
      decisions: [d1, d2],
      findings,
      metrics: {
        totalAtoms: 2,
        totalXRails: 1,
        totalYRails: 2,
        strongXRails: 1,
        strongYRails: 2,
        alignedEdgeCount: 10,
        offRailEdgeCount: findings.length,
        newRailEdgeCount: 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        findingCount: findings.length,
        crossRegionFindingCount: 0,
        gridScore: findings.length > 0 ? 92 : 100,
      },
      perf: { atomsExtracted: 2, extractTimeMs: 3, analysisTimeMs: 2, xRailCount: 1, yRailCount: 2 },
      coverage: {
        completeCoverageClaimed: false,
        extractionConfidence: 'normal',
        atoms: { collected: 2, retained: 2, truncated: 0 },
        bounds: { withVisualRect: 2, withHitRect: 2, withVisibleRect: 2 },
        geometry: {
          railsExecuted: true,
          spacingExecuted: true,
          domRulesExecuted: true,
          mobileRulesApplicable: false,
          truncated: false,
        },
        safeArea: { applicable: false, status: 'not-applicable' },
        optical: {
          executed: params.opticalExecuted ?? true,
          ...(params.opticalDisabledReason ? { disabledReason: params.opticalDisabledReason } : {}),
          eligible: 2,
          skippedOccluded: params.skippedOccluded ?? 0,
          skippedTruncated: 0,
          evaluable: 2,
          evaluated: 2,
          insufficientEvidence: 0,
          occludedAtoms: [],
          probedOpticalAtomIds: ['save-btn', 'cancel-btn'],
          contrastPassedAtomIds: ['save-btn', 'cancel-btn'],
        },
        ...(params.extensions ? { extensions: params.extensions } : {}),
      },
    },
    scannedAt: '2027-01-02T00:00:00.000Z',
  };
}

function makeDriftFinding(): LayoutFinding {
  return {
    id: 'F-1', rule: 'x-rail-left-drift', axis: 'x', severity: 'error', deltaPx: 4, crossRegion: false, message: 'Save drifted 4px',
    subject: { id: 'save-btn', kind: 'control', tag: 'button', selector: '#save-btn', testId: 'save-btn', label: 'Save', rect: box(24, 80, 120, 32), regionId: 'main', ancestorAtomIds: [] },
    anchor: { id: 'cancel-btn', kind: 'control', tag: 'button', selector: '#cancel-btn', testId: 'cancel-btn', label: 'Cancel', rect: box(20, 140, 120, 32), regionId: 'main', ancestorAtomIds: [] },
  };
}

describe('core/url-sanitize.ts: Phase D #10 knife-edge caps, independent sensitive-value detectors, and text redaction', () => {
  it('enforces exact knife-edge limits for MAX_SAFE_PARAM_VALUE_LEN (64), MAX_SAFE_QUERY_PARAMS (16), and MAX_SAFE_QUERY_LEN (256)', () => {
    // 64-char safe value (uses underscore/space-free non-opaque characters like Chinese or hyphenated words <24 opaque)
    const val64 = `${'order-item_'.repeat(5)}123456789`; // length 64, has '-' and '_' so let's ensure not opaque-token
    expect(val64).toHaveLength(64);
    // Use percent-encoded space (%20) or colon (:) which fails OPAQUE_TOKEN_VALUE_RE (/^[A-Za-z0-9._~+/-]{24,}=*$/)
    const safe64 = `v:${'a'.repeat(62)}`;
    const over65 = `v:${'a'.repeat(63)}`;
    expect(safe64).toHaveLength(64);
    expect(over65).toHaveLength(65);
    expect(sanitizeRouteUrlForProvenance(`https://app.example.com/p?label=${safe64}`)).toBe(
      `https://app.example.com/p?label=${safe64}`,
    );
    expect(sanitizeRouteUrlForProvenance(`https://app.example.com/p?label=${over65}`)).toBe(
      'https://app.example.com/p',
    );

    // Exact 16 query params retained vs 17th dropped
    const params16 = Array.from({ length: 16 }, (_, i) => `k${i}=${i}`).join('&');
    const params17 = `${params16}&k16=16`;
    expect(sanitizeRouteUrlForProvenance(`https://app.example.com/p?${params16}`)).toBe(
      `https://app.example.com/p?${params16}`,
    );
    expect(sanitizeRouteUrlForProvenance(`https://app.example.com/p?${params17}`)).toBe(
      `https://app.example.com/p?${params16}`,
    );

    // Exact 256-char query retained vs 257-char pair skipped
    // 10 pairs: 9 pairs of "pN=v:xxxxxxxxxxxxxxx" (20 chars) + '&' (1) = 189; wait calculate exact length
    const p1 = `a=v:${'x'.repeat(59)}`; // 63 chars
    const p2 = `b=v:${'y'.repeat(59)}`; // 63 chars
    const p3 = `c=v:${'z'.repeat(59)}`; // 63 chars
    const p4 = `d=v:${'w'.repeat(60)}`; // 64 chars -> total = 63+1+63+1+63+1+64 = 256
    const q256 = `${p1}&${p2}&${p3}&${p4}`;
    expect(q256).toHaveLength(256);
    expect(sanitizeRouteUrlForProvenance(`https://app.example.com/p?${q256}`)).toBe(
      `https://app.example.com/p?${q256}`,
    );
    const p4Over = `d=v:${'w'.repeat(61)}`; // total = 257
    const q257 = `${p1}&${p2}&${p3}&${p4Over}`;
    expect(q257).toHaveLength(257);
    expect(sanitizeRouteUrlForProvenance(`https://app.example.com/p?${q257}`)).toBe(
      `https://app.example.com/p?${p1}&${p2}&${p3}`,
    );
  });

  it('independently triggers every sensitive-value and sensitive-key detector (no dead guards)', () => {
    // Empty param value, bare flag param, empty segment '&&', and eqIdx === 0 ('=value') knife edges
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/p?flag&&empty=&tab=1')).toBe(
      'https://app.example.com/p?flag&empty=&tab=1',
    );
    // eqIdx === 0 with safe value 'token' (key is '', value is 'token' -> preserved; kills M-023)
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/p?=token&ok=1')).toBe(
      'https://app.example.com/p?=token&ok=1',
    );
    // eqIdx === 0 with sensitive value (11-digit phone -> stripped; kills M-024)
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/p?=13912345678&ok=1')).toBe(
      'https://app.example.com/p?ok=1',
    );
    // Clean SPA hash route with zero query parameters emits no trailing '?' (kills M-029)
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/#/orders/list')).toBe(
      'https://app.example.com/#/orders/list',
    );
    // Empty input returns placeholder
    expect(sanitizeRouteUrlForProvenance('   ')).toBe('<redacted-url>');

    // 1. Nested/PII char ('?','=','@','://') on short non-email value
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/p?q=http://x&ok=1')).toBe(
      'https://app.example.com/p?ok=1',
    );
    // 2. Email value (also caught by @, verify email in path segment too)
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/users/alice@corp.io?ok=1')).toBe(
      'https://app.example.com/users/<redacted>?ok=1',
    );
    // 3. 11-digit CN mobile phone (distinct from 16+ hex and decimal snowflake)
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/p?q=13912345678&ok=1')).toBe(
      'https://app.example.com/p?ok=1',
    );
    // 4. Auth scheme (Bearer / Basic with space -> fails opaque/hex/high-entropy)
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/p?q=Bearer%20tok1&ok=1')).toBe(
      'https://app.example.com/p?ok=1',
    );
    // 5. JWT value (19 chars < 24 opaque cap, has dot so fails hex, lower+upper -> test exact JWT detector)
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/p?q=eyJaaaaaaaa.bbbbbbbb&ok=1')).toBe(
      'https://app.example.com/p?ok=1',
    );
    // 6. Opaque 24+ pure-lowercase token (not hex because 'g'..'z', no upper/digit so ONLY OPAQUE_TOKEN_VALUE_RE triggers)
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/p?q=ghijklmnopqrstuvwxyzabcd&ok=1')).toBe(
      'https://app.example.com/p?ok=1',
    );
    // 7. 16-char lowercase hex secret (length 16 < 24 opaque, no upper -> ONLY HEX_SECRET_VALUE_RE triggers)
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/p?q=0123456789abcdef&ok=1')).toBe(
      'https://app.example.com/p?ok=1',
    );
    // 8. 16-char mixed case + digit non-hex (has 'z' -> not hex, len 16 < 24 -> ONLY hasUpper && hasLower && hasDigit)
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/p?q=Ab3zEf6gHj9kLm2p&ok=1')).toBe(
      'https://app.example.com/p?ok=1',
    );
    // 9. 16-char lowercase + digit + base64 symbol '+' (no upper, not hex -> ONLY (hasUpper||hasLower) && hasDigit && /[+/=]/)
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/p?q=ghij1234klmn56+7&ok=1')).toBe(
      'https://app.example.com/p?ok=1',
    );
    // 10. Abbreviated key names and URL-encoded key names
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/p?ak=1&sk=2&tk=3&%74%6f%6b%65%6e=4&ok=1')).toBe(
      'https://app.example.com/p?ok=1',
    );
    // 11. SPA hash route keeps safe route & safe query, strips inline token=secret and non-route bare fragments
    expect(
      sanitizeRouteUrlForProvenance('https://user:pass@app.example.com/#/orders/token=abc123/detail?tab=2&api_key=k9'),
    ).toBe('https://app.example.com/#/orders/<redacted>/detail?tab=2');
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/orders#token=xyz')).toBe(
      'https://app.example.com/orders',
    );
    expect(sanitizeRouteUrlForProvenance('https://app.example.com/orders#')).toBe(
      'https://app.example.com/orders',
    );
    // 12. Protocol-relative, about:, data:, blob:, and invalid URL fallback
    expect(sanitizeRouteUrlForProvenance('//u:p@cdn.example.com/app?tab=1&secret=s')).toBe(
      '//cdn.example.com/app?tab=1',
    );
    expect(sanitizeRouteUrlForProvenance('about:blank?x=1')).toBe('about:blank');
    expect(sanitizeRouteUrlForProvenance('not a url')).toBe('<redacted-url>');
  });

  it('redacts mixed URLs, balanced vs unbalanced parens, single-quoted URLs, devtools secrets, and local CDP hosts in error text', () => {
    // sanitizeUrlForDisplay fallback modes
    expect(sanitizeUrlForDisplay('   ', { invalidFallback: 'strip' })).toBe('');
    expect(sanitizeUrlForDisplay('   ', { invalidFallback: 'placeholder' })).toBe('<redacted-url>');
    expect(
      sanitizeUrlForDisplay('https://u:p@host/devtools/browser/sec-1?a=1#h'),
    ).toBe('https://host/devtools/browser/<redacted>');
    expect(
      sanitizeUrlForDisplay('//u:p@host/devtools/page/sec-2?a=1#h'),
    ).toBe('//host/devtools/page/<redacted>');
    expect(
      sanitizeUrlForDisplay('http://u:p@bad host/devtools/browser/sec?q=1', { invalidFallback: 'strip' }),
    ).toBe('http://bad host/devtools/browser/<redacted>');

    // Single-quoted URL at offset === 1 and offset > 1 (kills offset - 1 sign mutant M-034)
    const quotedAtZero = redactSecretsInText("'https://u:p@a.com/x?token=s1' failed");
    expect(quotedAtZero).toBe("'https://a.com/x' failed");
    const quotedAtOffset = redactSecretsInText("Error at 'https://u:p@a.com/x?token=s1' now");
    expect(quotedAtOffset).toBe("Error at 'https://a.com/x' now");
    const unquotedTrailingQuote = redactSecretsInText("https://a.com/x' trailing");
    expect(unquotedTrailingQuote).toBe("https://a.com/x' trailing");

    // Balanced parentheses inside URL preserved vs trailing unmatched ')' stripped (kills M-032)
    const balanced = redactSecretsInText('See (https://a.com/wiki/Foo_(bar)?token=123).');
    expect(balanced).toBe('See (https://a.com/wiki/Foo_(bar)).');
    const balancedCollapsed = redactSecretsInText('See https://a.com/wiki/Foo_(bar) done', {
      collapseEndpoints: true,
    });
    expect(balancedCollapsed).toBe('See <redacted-endpoint> done');

    // Mixed URLs + protocol-relative + bare query param + maskLocalCdpHost + collapseEndpoints
    const mixed =
      "Failed fetching 'http://127.0.0.1:9222/devtools/browser/UUID-1' and //u:p@cdn.io/a?key=k1 plus ?access_token=rawTok";
    const redacted = redactSecretsInText(mixed, { maskLocalCdpHost: true });
    expect(redacted).not.toContain('UUID-1');
    expect(redacted).not.toContain('u:p');
    expect(redacted).not.toContain('k1');
    expect(redacted).not.toContain('rawTok');
    expect(redacted).toContain('<local-cdp-host>');

    const collapsed = redactSecretsInText('Connect ws://127.0.0.1:9222/devtools/browser/sec failed', {
      collapseEndpoints: true,
    });
    expect(collapsed).toBe('Connect <redacted-endpoint> failed');
  });
});

describe('Item 687 Phase D Provenance & Coverage Comparability Contract (diff-core + MCP handleDiff)', () => {
  it('allows legitimate skippedOccluded > 0 variance without falsely triggering coverage-mismatch, while blocking real config/optical/completeness regressions', async () => {
    const url = 'http://127.0.0.1:4173/orders?id=1625';
    const before = makePhaseDView({
      url,
      findings: [makeDriftFinding()],
      skippedOccluded: 2,
      provenance: makeProvenance(url),
    });
    // After scan has different legitimate skippedOccluded (e.g. sticky topbar covered 5 elements) and fixed drift
    const after = makePhaseDView({
      url,
      findings: [],
      skippedOccluded: 5,
      provenance: makeProvenance(url),
    });

    const reasonsBefore = new Set<string>();
    const reasonsAfter = new Set<string>();
    expect(evaluateViewCoverageSignature(before, 'before', reasonsBefore)).toBe(
      evaluateViewCoverageSignature(after, 'after', reasonsAfter),
    );
    expect([...reasonsBefore]).toEqual([]);
    expect([...reasonsAfter]).toEqual([]);

    const plan = evaluateV2PlanComparability([before], [after]);
    expect(plan.planComparable).toBe(true);
    expect(plan.reasons).toEqual([]);

    const diff = diffExtendedScanViews([before], [after]);
    expect(diff.comparable).toBe(true);
    expect(diff.changes).toHaveLength(1);
    expect(diff.changes[0].status).toBe('resolved');

    // End-to-end through MCP handleDiff confirms resolved is emitted under skippedOccluded variance
    const root = makeTempDir('caliper-phase-d-diff-');
    const beforePath = join(root, 'before.json');
    writeFileSync(beforePath, JSON.stringify([before]), 'utf8');
    const mcpResp = await handleDiff(
      'phase-d-1',
      {
        mode: 'regression',
        beforeReportJsonPath: beforePath,
        scan: { urls: [url] },
      },
      {
        readOptions: { allowedRootDir: root },
        runWebScan: async () => ({ results: [after] }),
      },
    );
    const mcpBody = JSON.parse(
      (mcpResp.result as { readonly content: readonly { readonly text: string }[] }).content[0].text,
    ) as { readonly comparable: boolean; readonly changes: readonly { readonly status: string }[] };
    expect(mcpBody.comparable).toBe(true);
    expect(mcpBody.changes[0].status).toBe('resolved');
  });

  it('strictly blocks false resolved on configurationKey, viewport/scaleFactor, optical degradation, scrollY drift > 4px, incomplete provenance, and missing provenance', () => {
    const url = 'http://127.0.0.1:4173/orders?id=1625';
    const before = makePhaseDView({
      url,
      findings: [makeDriftFinding()],
      provenance: makeProvenance(url),
    });

    const blockingVariants: readonly { readonly name: string; readonly after: ScanView; readonly reason: string }[] = [
      {
        name: 'configurationKey changed',
        after: makePhaseDView({ url, findings: [], provenance: makeProvenance(url, { configurationKey: 'cfg-other' }) }),
        reason: 'configuration-mismatch',
      },
      {
        name: 'viewport width changed',
        after: makePhaseDView({ url, findings: [], provenance: makeProvenance(url, {}, { width: 1280 }) }),
        reason: 'viewport-or-dpr-mismatch',
      },
      {
        name: 'optical.executed degraded true -> false',
        after: makePhaseDView({
          url,
          findings: [],
          opticalExecuted: false,
          opticalDisabledReason: 'no-screenshot',
          provenance: makeProvenance(url),
        }),
        reason: 'coverage-mismatch',
      },
      {
        name: 'complete: false',
        after: makePhaseDView({ url, findings: [], provenance: makeProvenance(url, { complete: false }) }),
        reason: 'incomplete-plan-provenance',
      },
      {
        name: 'scrollY drift > 4px',
        after: makePhaseDView({ url, findings: [], provenance: makeProvenance(url, {}, { scrollY: 5 }) }),
        reason: 'scroll-position-mismatch',
      },
      {
        name: 'missing provenance',
        after: makePhaseDView({ url, findings: [], provenance: undefined }),
        reason: 'missing-configuration-provenance',
      },
    ];

    for (const tc of blockingVariants) {
      const diff = diffExtendedScanViews([before], [tc.after]);
      expect(diff.comparable).toBe(false);
      expect(diff.reasons).toContain(tc.reason);
      expect(diff.changes.every((c) => c.status !== 'resolved')).toBe(true);
    }
  });

  it('isolates failed target groups from healthy target groups and decouples per-channel extension truncation', () => {
    const urlA = 'http://127.0.0.1:4173/a';
    const urlB = 'http://127.0.0.1:4173/b';
    const beforeA = makePhaseDView({
      url: urlA,
      findings: [makeDriftFinding()],
      provenance: makeProvenance(urlA, { planned: 2, ordinal: 0 }, { ordinal: 0 }),
    });
    const afterA = makePhaseDView({
      url: urlA,
      findings: [],
      provenance: makeProvenance(urlA, { planned: 2, ordinal: 0 }, { ordinal: 0 }),
    });
    const beforeB = makePhaseDView({
      url: urlB,
      findings: [],
      provenance: makeProvenance(urlB, { planned: 2, ordinal: 1 }, { ordinal: 1 }),
    });
    const afterBDegraded = makePhaseDView({
      url: urlB,
      findings: [],
      opticalExecuted: false,
      opticalDisabledReason: 'no-screenshot',
      provenance: makeProvenance(urlB, { planned: 2, ordinal: 1 }, { ordinal: 1 }),
    });

    const plan = evaluateV2PlanComparability([beforeA, beforeB], [afterA, afterBDegraded]);
    expect(plan.planComparable).toBe(false);
    const slotFlags = [...plan.slotComparableMap.values()];
    // Target A slot stays true while Target B slot is false (Phase D target-group isolation)
    expect(slotFlags.filter(Boolean)).toHaveLength(1);
    expect(slotFlags.filter((v) => !v)).toHaveLength(1);

    // Channel decoupling: truncatedChannels=['chart'] blocks empty-chart-canvas but allows token-mid-break
    const tokenFinding: LayoutFinding = {
      ...makeDriftFinding(),
      rule: 'token-mid-break',
      witnessId: 'w-tok-1',
    };
    const chartFinding: LayoutFinding = {
      ...makeDriftFinding(),
      id: 'F-2',
      rule: 'empty-chart-canvas',
      witnessId: 'w-chart-1',
    };
    const makeVerdict = (id: string, rule: LayoutFinding['rule'], state: ProbeVerdict['state']): ProbeVerdict => ({
      rule,
      state,
      subject: { id, scope: 'main', container: 'main', selector: '#save-btn', label: 'Save', rect: box(24, 80, 120, 32) },
    });
    const beforeExt = makePhaseDView({
      url: urlA,
      findings: [tokenFinding, chartFinding],
      provenance: makeProvenance(urlA),
      extensions: { truncated: true, truncatedChannels: ['chart'] },
      probeVerdicts: [
        makeVerdict('w-tok-1', 'token-mid-break', 'failed'),
        makeVerdict('w-chart-1', 'empty-chart-canvas', 'failed'),
      ],
    });
    const afterExt = makePhaseDView({
      url: urlA,
      findings: [],
      provenance: makeProvenance(urlA),
      extensions: { truncated: true, truncatedChannels: ['chart'] },
      probeVerdicts: [
        makeVerdict('w-tok-1', 'token-mid-break', 'passed'),
        makeVerdict('w-chart-1', 'empty-chart-canvas', 'passed'),
      ],
    });
    const extDiff = diffExtendedScanViews([beforeExt], [afterExt]);
    const tokChange = extDiff.changes.find((c) => c.before?.rule === 'token-mid-break');
    const chartChange = extDiff.changes.find((c) => c.before?.rule === 'empty-chart-canvas');
    expect(tokChange).toBeDefined();
    expect(chartChange).toBeDefined();
    expect(tokChange?.status).toBe('resolved');
    expect(chartChange?.status).toBe('unverified');
    expect(chartChange?.reason).toBe('extension-channel-truncated');
  });
});
