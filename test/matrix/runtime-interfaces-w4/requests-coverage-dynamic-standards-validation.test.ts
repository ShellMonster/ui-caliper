import { describe, expect, it } from 'vitest';
import {
  assertNoUnsupportedDeferredOptions,
  normalizeCoverageFolds,
  validateAdvisoryProfileOption,
  validateColorSchemeOption,
  validateConsentModeOption,
  validateCoverageModeOption,
  validateDynamicProbeConflicts,
  validateExtendedWebRequestOptions,
  validateReadOnlyCdpConflicts,
  validateSurfaceOption,
  validateWebTimingBounds,
} from '../../../src/core/options-validation.js';
import {
  parseCoverageOptions,
  validateLocalCdpUrl,
} from '../../../src/interfaces/requests/coverage/options.js';
import { parseDynamicRequestOptions } from '../../../src/interfaces/requests/dynamic/options.js';
import {
  normalizeStandardsRequestOptions,
  validateAdvisoryProfile,
  validateSurfaceKind,
  validateTokenImportCliOptions,
} from '../../../src/interfaces/requests/standards/options.js';

describe('validateLocalCdpUrl: strict loopback allowlist and secret-free error contract', () => {
  it('accepts local loopback http:// and ws:// endpoints on 127.0.0.1 and localhost', () => {
    const allowed = [
      'http://127.0.0.1:9222',
      'http://localhost:9222/json/version',
      'ws://127.0.0.1:9222/devtools/browser/abc-123',
      'ws://LOCALHOST:9333/devtools/page/def-456',
    ];
    for (const url of allowed) {
      expect(validateLocalCdpUrl(url)).toBe(url);
    }
  });

  it('rejects remote hosts, LAN IPs, 0.0.0.0, IPv6 non-allowlisted hosts, non-http/ws schemes, credentials, and fragments without echoing secrets', () => {
    const rejected: readonly { readonly url: string; readonly secret?: string; readonly pattern: RegExp }[] = [
      { url: 'not a valid url', pattern: /valid local http:\/\/ or ws:\/\//i },
      { url: 'https://127.0.0.1:9222', pattern: /http: or ws: protocol/i },
      { url: 'wss://localhost:9222/devtools/browser/x', pattern: /http: or ws: protocol/i },
      { url: 'file:///etc/passwd', pattern: /http: or ws: protocol/i },
      { url: 'http://admin:SuperSecretPass@127.0.0.1:9222', secret: 'SuperSecretPass', pattern: /embed credentials/i },
      { url: 'ws://userOnly@localhost:9222/devtools/browser/x', secret: 'userOnly', pattern: /embed credentials/i },
      { url: 'http://127.0.0.1:9222/#fragSecret', secret: 'fragSecret', pattern: /URL fragment/i },
      { url: 'http://0.0.0.0:9222', pattern: /local loopback host/i },
      { url: 'http://10.0.0.8:9222', pattern: /local loopback host/i },
      { url: 'http://192.168.1.50:9222', pattern: /local loopback host/i },
      { url: 'http://example.com:9222', pattern: /local loopback host/i },
      { url: 'ws://[::1]:9222/devtools/browser/x', pattern: /local loopback host/i },
      { url: 'http://localhost.evil.com:9222', pattern: /local loopback host/i },
    ];

    for (const tc of rejected) {
      let caught: unknown;
      try {
        validateLocalCdpUrl(tc.url);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(RangeError);
      const msg = (caught as Error).message;
      expect(msg).toMatch(tc.pattern);
      if (tc.secret) {
        expect(msg).not.toContain(tc.secret);
      } else {
        expect(msg).not.toContain(tc.url);
      }
    }
  });
});

describe('requests/coverage, requests/dynamic, requests/standards, and core/options-validation knife-edge matrix', () => {
  it('validates coverage folds, fullPage, maxObservations, enums, and read-only CDP conflicts across all exact endpoints', () => {
    expect(() => parseCoverageOptions(null as unknown as Record<string, unknown>)).toThrow(TypeError);
    expect(() => parseCoverageOptions([] as unknown as Record<string, unknown>)).toThrow(TypeError);

    const defaults = parseCoverageOptions({});
    expect(defaults).toEqual({
      extendedChecks: false,
      coverageMode: 'standard',
      folds: 1,
      fullPageApplied: false,
      colorScheme: 'light',
      consentMode: 'isolate',
      maxObservations: 32,
    });

    // Exact fold endpoints 1 and 8, fullPage -> 5, maxObservations endpoints 1 and 32
    expect(parseCoverageOptions({ folds: 1 }).folds).toBe(1);
    expect(parseCoverageOptions({ folds: 1 }).coverageMode).toBe('standard');
    expect(parseCoverageOptions({ folds: 2 }).coverageMode).toBe('enhanced');
    expect(parseCoverageOptions({ folds: 8 }).folds).toBe(8);
    expect(parseCoverageOptions({ fullPage: true })).toMatchObject({
      folds: 5,
      fullPageApplied: true,
      coverageMode: 'enhanced',
    });
    expect(parseCoverageOptions({ fullPage: true, coverageMode: 'standard' }).coverageMode).toBe('standard');
    expect(parseCoverageOptions({ maxObservations: 1 }).maxObservations).toBe(1);
    expect(parseCoverageOptions({ maxObservations: 32 }).maxObservations).toBe(32);
    expect(parseCoverageOptions({ mobileEmulation: true }).mobileEmulation).toBe(true);
    expect(parseCoverageOptions({ storageState: '  ./auth.json  ' }).storageState).toBe('./auth.json');

    // Exact out-of-range failures
    expect(() => normalizeCoverageFolds(0, undefined)).toThrow(RangeError);
    expect(() => normalizeCoverageFolds(9, undefined)).toThrow(RangeError);
    expect(() => normalizeCoverageFolds(1.5, undefined)).toThrow(RangeError);
    expect(() => normalizeCoverageFolds(1, true)).toThrow(/mutually exclusive/i);
    expect(() => normalizeCoverageFolds(undefined, 'yes')).toThrow(TypeError);
    expect(() => parseCoverageOptions({ maxObservations: 0 })).toThrow(RangeError);
    expect(() => parseCoverageOptions({ maxObservations: 33 })).toThrow(RangeError);
    expect(() => parseCoverageOptions({ maxObservations: 1.5 })).toThrow(RangeError);
    expect(() => parseCoverageOptions({ extendedChecks: 'yes' })).toThrow(TypeError);
    expect(() => parseCoverageOptions({ mobileEmulation: 1 })).toThrow(TypeError);
    expect(() => parseCoverageOptions({ storageState: '   ' })).toThrow(RangeError);
    expect(() => parseCoverageOptions({ storageState: 42 })).toThrow(TypeError);
    expect(() => parseCoverageOptions({ cdpUrl: '' })).toThrow(RangeError);
    expect(() => parseCoverageOptions({ cdpUrl: 123 })).toThrow(TypeError);

    // Enum validators return undefined on undefined and reject invalid values
    expect(validateCoverageModeOption(undefined)).toBeUndefined();
    expect(validateColorSchemeOption(undefined)).toBeUndefined();
    expect(validateConsentModeOption(undefined)).toBeUndefined();
    expect(validateCoverageModeOption('standard')).toBe('standard');
    expect(validateCoverageModeOption('enhanced')).toBe('enhanced');
    expect(validateColorSchemeOption('light')).toBe('light');
    expect(validateColorSchemeOption('dark')).toBe('dark');
    expect(validateColorSchemeOption('both')).toBe('both');
    expect(validateConsentModeOption('isolate')).toBe('isolate');
    expect(validateConsentModeOption('dismiss')).toBe('dismiss');
    expect(() => validateCoverageModeOption('deep')).toThrow(RangeError);
    expect(() => validateColorSchemeOption('system')).toThrow(RangeError);
    expect(() => validateConsentModeOption('accept')).toThrow(RangeError);
  });

  it('locks down validateWebTimingBounds, validateReadOnlyCdpConflicts, validateDynamicProbeConflicts, and validateExtendedWebRequestOptions', () => {
    // Timing boundaries: waitAfterLoadMs [0, 60000], timeoutMs [1000, 120000], budgetMs [1000, 120000]
    expect(() =>
      validateWebTimingBounds({ waitAfterLoadMs: 0, timeoutMs: 1000, budgetMs: 1000 }),
    ).not.toThrow();
    expect(() =>
      validateWebTimingBounds({ waitAfterLoadMs: 60_000, timeoutMs: 120_000, budgetMs: 120_000 }),
    ).not.toThrow();

    expect(() => validateWebTimingBounds({ waitAfterLoadMs: -1 })).toThrow(RangeError);
    expect(() => validateWebTimingBounds({ waitAfterLoadMs: 60_001 })).toThrow(RangeError);
    expect(() => validateWebTimingBounds({ waitAfterLoadMs: NaN })).toThrow(RangeError);
    expect(() => validateWebTimingBounds({ timeoutMs: 999 })).toThrow(RangeError);
    expect(() => validateWebTimingBounds({ timeoutMs: 120_001 })).toThrow(RangeError);
    expect(() => validateWebTimingBounds({ timeoutMs: Infinity })).toThrow(RangeError);
    expect(() => validateWebTimingBounds({ budgetMs: 999 })).toThrow(RangeError);
    expect(() => validateWebTimingBounds({ budgetMs: 120_001 })).toThrow(RangeError);
    expect(() => validateWebTimingBounds({ budgetMs: '2000' })).toThrow(RangeError);

    // Read-only CDP conflicts: no-op when cdpUrl absent, rejects each individual conflict when present
    expect(() =>
      validateReadOnlyCdpConflicts({
        storageState: './s.json',
        sharedSession: true,
        allowServiceWorkers: true,
        folds: 3,
        fullPage: true,
        colorScheme: 'dark',
        explicitViewports: true,
        consentMode: 'dismiss',
        exploreLayers: true,
        focusProbe: true,
        responsiveSweep: true,
        themeSwitchProbe: true,
        beforeScan: () => {},
        localStorageInit: { k: 'v' },
        layerInteractions: [{ triggerSelector: '#btn' }],
      }),
    ).not.toThrow();

    expect(() =>
      validateReadOnlyCdpConflicts({
        cdpUrl: 'http://127.0.0.1:9222',
        folds: 1,
        consentMode: 'isolate',
        localStorageInit: {},
        layerInteractions: [],
      }),
    ).not.toThrow();

    const conflictCases: readonly { readonly patch: Record<string, unknown>; readonly token: string }[] = [
      { patch: { storageState: './s.json' }, token: 'storageState' },
      { patch: { sharedSession: true }, token: 'sharedSession' },
      { patch: { allowServiceWorkers: true }, token: 'allowServiceWorkers' },
      { patch: { folds: 2 }, token: 'folds > 1' },
      { patch: { fullPage: true }, token: 'fullPage' },
      { patch: { colorScheme: 'light' }, token: 'colorScheme="light"' },
      { patch: { explicitViewports: true }, token: 'viewports' },
      { patch: { consentMode: 'dismiss' }, token: 'consentMode="dismiss"' },
      { patch: { exploreLayers: true }, token: 'exploreLayers' },
      { patch: { focusProbe: true }, token: 'focusProbe' },
      { patch: { responsiveSweep: true }, token: 'responsiveSweep' },
      { patch: { themeSwitchProbe: true }, token: 'themeSwitchProbe' },
      { patch: { beforeScan: () => {} }, token: 'beforeScan' },
      { patch: { localStorageInit: { token: '1' } }, token: 'localStorageInit' },
      { patch: { layerInteractions: [{ triggerSelector: '#x' }] }, token: 'layerInteractions' },
    ];
    for (const tc of conflictCases) {
      let msg = '';
      try {
        validateReadOnlyCdpConflicts({ cdpUrl: 'http://127.0.0.1:9222', ...tc.patch });
      } catch (err) {
        expect(err).toBeInstanceOf(RangeError);
        msg = (err as Error).message;
      }
      expect(msg).toContain(tc.token);
    }

    // Dynamic probe conflicts (including lockShift and whitespace-only cdpUrl)
    expect(() =>
      validateDynamicProbeConflicts({ cdpUrl: '   ', lockShift: true, responsiveSweep: true, folds: 1 }),
    ).not.toThrow();
    expect(() =>
      validateDynamicProbeConflicts({ cdpUrl: 'http://127.0.0.1:9222', lockShift: true }),
    ).toThrow(/Dynamic probes/i);
    expect(() =>
      validateDynamicProbeConflicts({ responsiveSweep: true, folds: 2 }),
    ).toThrow(/folds > 1/i);
    expect(() =>
      validateDynamicProbeConflicts({ responsiveSweep: true, exploreLayers: true }),
    ).toThrow(/exploreLayers/i);

    // parseDynamicRequestOptions typing and defaults
    expect(parseDynamicRequestOptions({})).toEqual({
      opticalV2: false,
      focusProbe: false,
      responsiveSweep: false,
      themeSwitchProbe: false,
      rootCause: false,
    });
    expect(
      parseDynamicRequestOptions({
        opticalV2: true,
        focusProbe: true,
        responsiveSweep: true,
        themeSwitchProbe: true,
        rootCause: true,
        folds: 1,
      }),
    ).toEqual({
      opticalV2: true,
      focusProbe: true,
      responsiveSweep: true,
      themeSwitchProbe: true,
      rootCause: true,
    });
    for (const flag of ['opticalV2', 'focusProbe', 'responsiveSweep', 'themeSwitchProbe', 'rootCause'] as const) {
      expect(() => parseDynamicRequestOptions({ [flag]: 'true' })).toThrow(TypeError);
    }

    // validateExtendedWebRequestOptions: concurrency [1,4], readySelector, waitForReady, booleans, cdpUrl
    expect(() =>
      validateExtendedWebRequestOptions({
        concurrency: 1,
        readySelector: '#app',
        waitForReady: () => {},
        fullPage: false,
        folds: 1,
      }),
    ).not.toThrow();
    expect(() => validateExtendedWebRequestOptions({ concurrency: 4 })).not.toThrow();
    expect(() => validateExtendedWebRequestOptions({ concurrency: 0 })).toThrow(RangeError);
    expect(() => validateExtendedWebRequestOptions({ concurrency: 5 })).toThrow(RangeError);
    expect(() => validateExtendedWebRequestOptions({ concurrency: 2.5 })).toThrow(RangeError);
    expect(() => validateExtendedWebRequestOptions({ readySelector: '   ' })).toThrow(TypeError);
    expect(() => validateExtendedWebRequestOptions({ waitForReady: 'fn' })).toThrow(TypeError);
    expect(() => validateExtendedWebRequestOptions({ cdpUrl: '   ' })).toThrow(RangeError);
    expect(() => validateExtendedWebRequestOptions({ isolateWatermarks: 'yes' })).toThrow(TypeError);
    expect(() => validateExtendedWebRequestOptions({ fullPage: true })).not.toThrow();
  });

  it('validates standards options (advisories comma-combinations, surface, layoutSpec, token import CLI options) and deferred option rejections', () => {
    expect(validateAdvisoryProfileOption(undefined)).toBeUndefined();
    expect(validateAdvisoryProfile(undefined)).toBe('off');
    expect(validateAdvisoryProfile('off')).toBe('off');
    expect(validateAdvisoryProfile('CRAFT')).toBe('craft');
    expect(validateAdvisoryProfile('ai-slop')).toBe('ai-slop');
    expect(validateAdvisoryProfile('all')).toBe('all');
    expect(validateAdvisoryProfile('ai-slop, craft')).toBe('all');
    expect(validateAdvisoryProfile('craft,craft')).toBe('craft');
    expect(validateAdvisoryProfile('ai-slop,ai-slop')).toBe('ai-slop');
    expect(validateAdvisoryProfile('all,craft')).toBe('all');

    expect(() => validateAdvisoryProfile(123)).toThrow(RangeError);
    expect(() => validateAdvisoryProfile('off,craft')).toThrow(/cannot combine "off"/i);
    expect(() => validateAdvisoryProfile('craft,')).toThrow(RangeError);
    expect(() => validateAdvisoryProfile('craft,unknown')).toThrow(RangeError);
    expect(() => validateAdvisoryProfile('unknown')).toThrow(RangeError);

    expect(validateSurfaceOption(undefined)).toBeUndefined();
    expect(validateSurfaceKind(undefined)).toBeUndefined();
    expect(validateSurfaceKind('auto')).toBe('auto');
    expect(validateSurfaceKind('app-workspace')).toBe('app-workspace');
    expect(validateSurfaceKind('marketing-landing')).toBe('marketing-landing');
    expect(() => validateSurfaceKind('dashboard')).toThrow(RangeError);
    expect(() => validateSurfaceKind(false)).toThrow(RangeError);

    const normalized = normalizeStandardsRequestOptions({
      advisories: 'ai-slop,craft',
      surface: 'marketing-landing',
      layoutSpec: {
        version: 2,
        rules: [
          {
            id: 'r1',
            platform: 'web',
            scope: 'main',
            reference: 'viewport',
            pageMargin: { unit: 'px', exact: 16, tolerance: 2 },
          },
        ],
      },
    });
    expect(normalized.advisories).toBe('all');
    expect(normalized.surface).toBe('marketing-landing');
    expect(normalized.layoutSpec?.version).toBe(2);
    expect(() => normalizeStandardsRequestOptions({ layoutSpec: { version: 1 } })).toThrow(Error);

    // validateTokenImportCliOptions
    expect(
      validateTokenImportCliOptions({
        tokensPath: ' ./tokens.json ',
        mappingPath: ' ./map.json ',
        outPath: ' ./out.json ',
      }),
    ).toEqual({
      tokensPath: './tokens.json',
      mappingPath: './map.json',
      outPath: './out.json',
    });
    expect(() => validateTokenImportCliOptions(null)).toThrow(TypeError);
    expect(() => validateTokenImportCliOptions([])).toThrow(TypeError);
    expect(() =>
      validateTokenImportCliOptions({ tokensPath: '', mappingPath: 'm.json', outPath: 'o.json' }),
    ).toThrow(TypeError);
    expect(() =>
      validateTokenImportCliOptions({
        tokensPath: 'a'.repeat(2049),
        mappingPath: 'm.json',
        outPath: 'o.json',
      }),
    ).toThrow(TypeError);

    // assertNoUnsupportedDeferredOptions ignores primitives/arrays and undefined values, rejects every deferred key
    expect(() => assertNoUnsupportedDeferredOptions(null, 'test')).not.toThrow();
    expect(() => assertNoUnsupportedDeferredOptions([], 'test')).not.toThrow();
    expect(() => assertNoUnsupportedDeferredOptions({ reducedMotion: undefined }, 'test')).not.toThrow();

    const deferredKeys = [
      'reducedMotion',
      'scrollStepPx',
      'maxFolds',
      'aiSlop',
      'tokens',
      'designTokens',
      'consistency',
      'attribution',
      'includeStyles',
      'includeRootCause',
      'emulateMedia',
    ];
    for (const key of deferredKeys) {
      expect(() => assertNoUnsupportedDeferredOptions({ [key]: true }, 'cli')).toThrow(
        new RegExp(`Unsupported option "${key}" in cli`),
      );
    }
  });
});
