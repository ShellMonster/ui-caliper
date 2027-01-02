import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseCliScanArgs } from '../../../src/interfaces/cli/parse-argv.js';
import {
  buildAnalyzerOptionsFromInput,
  parseBoundedNumber,
  parseConfigFile,
  parseMobileDensity,
  parseScanRequest,
} from '../../../src/interfaces/request-schema.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('CLI parseCliScanArgs: subcommand matrix, --no-* negation pairs, and mutual exclusion', () => {
  it('enforces CLI > caliper.config.json > default precedence including explicit false and 0 overrides', async () => {
    const cfg = parseConfigFile({
      viewports: ['14inch'],
      outDir: './cfg-out',
      screenshots: 'always',
      captureCrops: true,
      checkPillOptical: true,
      maxCropsPerPage: 20,
      waitMs: 500,
      timeoutMs: 45_000,
      exploreLayers: true,
      maxLayersPerPage: 10,
      extendedChecks: true,
      waitForFonts: true,
      allowHttpErrorStatus: true,
      allowServiceWorkers: true,
      sharedSession: true,
      mobileEmulation: true,
      opticalV2: true,
      focusProbe: true,
      themeSwitchProbe: true,
      rootCause: true,
      lang: 'en',
      advisories: 'all',
      surface: 'marketing-landing',
      gridStepPx: 8,
    });

    const parsed = await parseCliScanArgs(
      'scan',
      [
        'http://127.0.0.1:4173', '--viewports', '1280x800', '--out', './cli-out',
        '--screenshots', 'never', '--no-crops', '--no-pill-optical', '--no-extended-checks',
        '--no-wait-for-fonts', '--no-allow-http-error-status', '--no-allow-service-workers',
        '--no-shared-session', '--no-mobile-emulation', '--no-explore-layers', '--no-optical-v2',
        '--no-focus-probe', '--no-theme-switch-probe', '--no-root-cause', '--no-full-page',
        '--wait', '0', '--timeout', '1000', '--max-crops', '1', '--max-layers', '1',
        '--concurrency', '1', '--lang', 'zh', '--advisories', 'off',
        '--surface', 'app-workspace', '--json', '--open', '--fail-on-finding',
      ],
      cfg,
    );

    expect(parsed.positionals).toEqual(['http://127.0.0.1:4173']);
    expect(parsed.outDir).toBe('./cli-out');
    expect(parsed.screenshots).toBe('never');
    expect(parsed.captureCrops).toBe(false);
    expect(parsed.checkPillOptical).toBe(false);
    expect(parsed.exploreLayers).toBe(false);
    expect(parsed.waitAfterLoadMs).toBe(0);
    expect(parsed.timeoutMs).toBe(1000);
    expect(parsed.explicitTimeout).toBe(true);
    expect(parsed.maxCropsPerPage).toBe(1);
    expect(parsed.maxLayersPerPage).toBe(1);
    expect(parsed.webOptions.extendedChecks).toBe(false);
    expect(parsed.webOptions.waitForFonts).toBe(false);
    expect(parsed.webOptions.allowHttpErrorStatus).toBe(false);
    expect(parsed.webOptions.allowServiceWorkers).toBe(false);
    expect(parsed.webOptions.sharedSession).toBe(false);
    expect(parsed.webOptions.mobileEmulation).toBe(false);
    expect(parsed.webOptions.opticalV2).toBe(false);
    expect(parsed.webOptions.focusProbe).toBe(false);
    expect(parsed.webOptions.themeSwitchProbe).toBe(false);
    expect(parsed.webOptions.rootCause).toBe(false);
    expect(parsed.webOptions.fullPage).toBe(false);
    expect(parsed.webOptions.concurrency).toBe(1);
    expect(parsed.lang).toBe('zh');
    expect(parsed.asJson).toBe(true);
    expect(parsed.openReport).toBe(true);
    expect(parsed.failOnFinding).toBe(true);
    expect(parsed.analyzerOptions).toEqual({
      gridStepPx: 8,
      lang: 'zh',
      surface: 'app-workspace',
    });
  });

  it('rejects every conflicting --flag / --no-flag pair deterministically', async () => {
    const pairs: readonly (readonly [string, string])[] = [
      ['--crops', '--no-crops'],
      ['--pill-optical', '--no-pill-optical'],
      ['--extended-checks', '--no-extended-checks'],
      ['--full-page', '--no-full-page'],
      ['--optical-v2', '--no-optical-v2'],
      ['--focus-probe', '--no-focus-probe'],
      ['--responsive-sweep', '--no-responsive-sweep'],
      ['--theme-switch-probe', '--no-theme-switch-probe'],
      ['--root-cause', '--no-root-cause'],
      ['--explore-layers', '--no-explore-layers'],
      ['--wait-for-fonts', '--no-wait-for-fonts'],
      ['--allow-http-error-status', '--no-allow-http-error-status'],
      ['--allow-service-workers', '--no-allow-service-workers'],
      ['--shared-session', '--no-shared-session'],
      ['--mobile-emulation', '--no-mobile-emulation'],
    ];

    for (const [pos, neg] of pairs) {
      await expect(parseCliScanArgs('scan', [pos, neg], {})).rejects.toThrow(
        /Conflicting flags/i,
      );
      await expect(parseCliScanArgs('scan', [neg, pos], {})).rejects.toThrow(
        /Conflicting flags/i,
      );
    }
  });

  it('rejects all read-only --cdp-url and --responsive-sweep mutual-exclusion combinations', async () => {
    const cdpConflicts: readonly (readonly string[])[] = [
      ['--cdp-url', 'http://127.0.0.1:9222', '--explore-layers'],
      ['--cdp-url', 'http://127.0.0.1:9222', '--focus-probe'],
      ['--cdp-url', 'http://127.0.0.1:9222', '--responsive-sweep'],
      ['--cdp-url', 'http://127.0.0.1:9222', '--theme-switch-probe'],
      ['--cdp-url', 'http://127.0.0.1:9222', '--folds', '2'],
      ['--cdp-url', 'http://127.0.0.1:9222', '--full-page'],
      ['--cdp-url', 'http://127.0.0.1:9222', '--color-scheme', 'both'],
      ['--cdp-url', 'http://127.0.0.1:9222', '--color-scheme', 'dark'],
      ['--cdp-url', 'http://127.0.0.1:9222', '--consent-mode', 'dismiss'],
      ['--cdp-url', 'http://127.0.0.1:9222', '--storage-state', './state.json'],
      ['--cdp-url', 'http://127.0.0.1:9222', '--shared-session'],
      ['--cdp-url', 'http://127.0.0.1:9222', '--allow-service-workers'],
      ['--cdp-url', 'http://127.0.0.1:9222', '--viewports', '13inch'],
    ];

    for (const argv of cdpConflicts) {
      await expect(parseCliScanArgs('scan', argv, {})).rejects.toThrow(
        /cdpUrl cannot be combined|cannot be combined with cdpUrl/i,
      );
    }

    // Valid read-only CDP invocation with folds=1 and consentMode=isolate succeeds
    const validCdp = await parseCliScanArgs(
      'scan',
      ['--cdp-url', 'http://127.0.0.1:9222', '--folds', '1', '--consent-mode', 'isolate'],
      {},
    );
    expect(validCdp.webOptions.cdpUrl).toBe('http://127.0.0.1:9222');
    expect(validCdp.webOptions.folds).toBe(1);
    expect(validCdp.webOptions.consentMode).toBe('isolate');

    // --responsive-sweep conflicts with --folds > 1 and --explore-layers, but allows --folds 1
    await expect(
      parseCliScanArgs('scan', ['--responsive-sweep', '--folds', '2'], {}),
    ).rejects.toThrow(/responsiveSweep cannot be combined with folds > 1/i);
    await expect(
      parseCliScanArgs('scan', ['--responsive-sweep', '--full-page'], {}),
    ).rejects.toThrow(/responsiveSweep cannot be combined with folds > 1/i);
    await expect(
      parseCliScanArgs('scan', ['--responsive-sweep', '--explore-layers'], {}),
    ).rejects.toThrow(/responsiveSweep cannot be combined with exploreLayers/i);

    const validSweep = await parseCliScanArgs(
      'scan',
      ['--responsive-sweep', '--folds', '1'],
      {},
    );
    expect(validSweep.webOptions.responsiveSweep).toBe(true);
    expect(validSweep.webOptions.folds).toBe(1);
  });

  it('enforces exact knife-edge numeric bounds across folds, full-page, concurrency, crops, layers, timings, and observations', async () => {
    // Valid exact boundary endpoints
    const lowBounds = await parseCliScanArgs(
      'scan',
      [
        '--folds', '1', '--concurrency', '1', '--max-layers', '1', '--max-crops', '1',
        '--wait', '0', '--timeout', '1000', '--budget-ms', '1000',
        '--max-observations', '1', '--grid-step', '2',
      ],
      {},
    );
    expect(lowBounds.webOptions.folds).toBe(1);
    expect(lowBounds.webOptions.coverageMode).toBeUndefined();
    expect(lowBounds.webOptions.concurrency).toBe(1);
    expect(lowBounds.maxLayersPerPage).toBe(1);
    expect(lowBounds.maxCropsPerPage).toBe(1);
    expect(lowBounds.waitAfterLoadMs).toBe(0);
    expect(lowBounds.timeoutMs).toBe(1000);
    expect(lowBounds.webOptions.budgetMs).toBe(1000);
    expect(lowBounds.webOptions.maxObservations).toBe(1);
    expect(lowBounds.analyzerOptions?.gridStepPx).toBe(2);

    const highBounds = await parseCliScanArgs(
      'scan',
      [
        '--folds', '8', '--concurrency', '4', '--max-layers', '20', '--max-crops', '50',
        '--wait', '60000', '--timeout', '120000', '--budget-ms', '120000',
        '--max-observations', '32', '--grid-step', '32',
      ],
      {},
    );
    expect(highBounds.webOptions.folds).toBe(8);
    expect(highBounds.webOptions.coverageMode).toBe('enhanced');
    expect(highBounds.webOptions.concurrency).toBe(4);
    expect(highBounds.maxLayersPerPage).toBe(20);
    expect(highBounds.maxCropsPerPage).toBe(50);
    expect(highBounds.waitAfterLoadMs).toBe(60_000);
    expect(highBounds.timeoutMs).toBe(120_000);
    expect(highBounds.webOptions.budgetMs).toBe(120_000);
    expect(highBounds.webOptions.maxObservations).toBe(32);
    expect(highBounds.analyzerOptions?.gridStepPx).toBe(32);

    const fullPage = await parseCliScanArgs('scan', ['--full-page'], {});
    expect(fullPage.webOptions.fullPage).toBe(true);
    expect(fullPage.webOptions.coverageMode).toBe('enhanced');

    // Out-of-bounds and non-integer/NaN/Infinity knife edges
    const badArgs: readonly (readonly string[])[] = [
      ['--folds', '0'],
      ['--folds', '9'],
      ['--folds', '2.5'],
      ['--folds', 'NaN'],
      ['--folds', '1', '--full-page'],
      ['--concurrency', '0'],
      ['--concurrency', '5'],
      ['--concurrency', '1.5'],
      ['--max-layers', '0'],
      ['--max-layers', '21'],
      ['--max-layers', '2.5'],
      ['--max-crops', '0'],
      ['--max-crops', '51'],
      ['--max-crops', '3.5'],
      ['--wait', '60001'],
      ['--wait', 'Infinity'],
      ['--timeout', '999'],
      ['--timeout', '120001'],
      ['--timeout', 'NaN'],
      ['--budget-ms', '999'],
      ['--budget-ms', '120001'],
      ['--budget-ms', 'Infinity'],
      ['--max-observations', '0'],
      ['--max-observations', '33'],
      ['--max-observations', '4.2'],
      ['--grid-step', '1.9'],
      ['--grid-step', '32.1'],
      ['--unknown-flag'],
      ['--out'],
      ['--out', '--json'],
    ];

    for (const argv of badArgs) {
      await expect(parseCliScanArgs('scan', argv, {})).rejects.toThrow(Error);
    }
  });

  it('parses dev, mobile, and macos subcommand flags and validates platform-specific bounds and exclusions', async () => {
    const devParsed = await parseCliScanArgs(
      'dev',
      ['--port', '1024', '--routes', '/,/settings', '--cwd', './sub'],
      {},
    );
    expect(devParsed.validatedPort).toBe(1024);
    expect(devParsed.routesRaw).toBe('/,/settings');
    expect(devParsed.explicitDevFlagsUsed).toBe(true);
    expect(devParsed.timeoutMs).toBe(30_000);

    await expect(parseCliScanArgs('dev', ['--port', '1023'], {})).rejects.toThrow(RangeError);
    await expect(parseCliScanArgs('dev', ['--port', '65536'], {})).rejects.toThrow(RangeError);

    const androidParsed = await parseCliScanArgs(
      'mobile',
      [
        '--platform', 'android',
        '--serial', 'emulator-5554',
        '--density', '2.625',
        '--min-touch-target', '48',
        '--safe-area-top', '24',
        '--safe-area-bottom', '16',
        '--tree', './window.xml',
        '--screenshot', './screen.png',
      ],
      {},
    );
    expect(androidParsed.mobilePlatform).toBe('android');
    expect(androidParsed.validatedDensity).toBe(2.625);
    expect(androidParsed.serial).toBe('emulator-5554');
    expect(androidParsed.treePath).toBe('./window.xml');
    expect(androidParsed.screenshotPath).toBe('./screen.png');
    expect(androidParsed.explicitMobileFlagsUsed).toBe(true);
    expect(androidParsed.explicitNativeScreenshotFlagUsed).toBe(true);
    expect(androidParsed.analyzerOptions?.minTouchTargetPx).toBe(48);
    expect(androidParsed.analyzerOptions?.safeAreaInsets).toEqual({ top: 24, bottom: 16 });

    const iosParsed = await parseCliScanArgs(
      'mobile',
      ['--platform', 'ios', '--udid', 'booted', '--ios-driver', 'wda', '--wda-url', 'http://127.0.0.1:8100', '--scale', '3'],
      {},
    );
    expect(iosParsed.mobilePlatform).toBe('ios');
    expect(iosParsed.iosDriver).toBe('wda');
    expect(iosParsed.validatedDensity).toBe(3);

    await expect(parseCliScanArgs('mobile', ['--platform', 'windows'], {})).rejects.toThrow(/ios \| android/i);
    await expect(parseCliScanArgs('mobile', ['--ios-driver', 'xcuitest'], {})).rejects.toThrow(/auto \| wda \| idb/i);
    await expect(parseCliScanArgs('mobile', ['--platform', 'android', '--density', '0.24'], {})).rejects.toThrow(RangeError);
    await expect(parseCliScanArgs('mobile', ['--platform', 'android', '--density', '20.1'], {})).rejects.toThrow(RangeError);
    await expect(parseCliScanArgs('mobile', ['--platform', 'ios', '--density', '0.49'], {})).rejects.toThrow(RangeError);
    await expect(parseCliScanArgs('mobile', ['--platform', 'ios', '--density', '10.1'], {})).rejects.toThrow(RangeError);
    await expect(parseCliScanArgs('mobile', ['--density', '0'], {})).rejects.toThrow(RangeError);
    await expect(parseCliScanArgs('mobile', ['--min-touch-target', '15'], {})).rejects.toThrow(RangeError);
    await expect(parseCliScanArgs('mobile', ['--min-touch-target', '97'], {})).rejects.toThrow(RangeError);
    await expect(parseCliScanArgs('mobile', ['--safe-area-top', '201'], {})).rejects.toThrow(RangeError);
    await expect(parseCliScanArgs('mobile', ['--safe-area-bottom', '201'], {})).rejects.toThrow(RangeError);

    // macOS flags and analyzerOptions mobile-field exclusion
    const macParsed = await parseCliScanArgs(
      'macos',
      [
        '--pid', '4242',
        '--bundle-id', 'com.apple.TextEdit',
        '--window-id', '999',
        '--window-title', 'Untitled',
        '--include-screenshot=true',
        '--geometry-mode', 'unclipped',
        '--max-depth', '32',
        '--max-nodes', '5000',
        '--no-redact-inputs',
        '--min-touch-target', '44',
        '--safe-area-top', '20',
        '--timeout', '150',
      ],
      {},
    );
    expect(macParsed.explicitMacosFlagsUsed).toBe(true);
    expect(macParsed.macosPid).toBe(4242);
    expect(macParsed.macosBundleId).toBe('com.apple.TextEdit');
    expect(macParsed.macosWindowId).toBe(999);
    expect(macParsed.macosWindowTitle).toBe('Untitled');
    expect(macParsed.macosIncludeScreenshot).toBe(true);
    expect(macParsed.macosGeometryMode).toBe('unclipped');
    expect(macParsed.macosMaxDepth).toBe(32);
    expect(macParsed.macosMaxNodes).toBe(5000);
    expect(macParsed.macosRedactInputValues).toBe(false);
    // macos subcommand keeps rawTimeoutMs without forcing web timeoutMs floor of 1000
    expect(macParsed.rawTimeoutMs).toBe(150);
    // macos subcommand excludes mobile-only analyzer options
    expect(macParsed.analyzerOptions).toBeUndefined();

    const macFalseShot = await parseCliScanArgs('macos', ['--no-include-screenshot'], {});
    expect(macFalseShot.macosIncludeScreenshot).toBe(false);
    const macBareShot = await parseCliScanArgs('macos', ['--include-screenshot', '--json'], {});
    expect(macBareShot.macosIncludeScreenshot).toBe(true);
    expect(macBareShot.asJson).toBe(true);

    await expect(
      parseCliScanArgs('macos', ['--include-screenshot', 'true', '--no-include-screenshot'], {}),
    ).rejects.toThrow(/Conflicting --include-screenshot/i);
    await expect(
      parseCliScanArgs('macos', ['--include-screenshot=maybe'], {}),
    ).rejects.toThrow(/must be true or false/i);
    await expect(
      parseCliScanArgs('macos', ['--geometry-mode', 'raw'], {}),
    ).rejects.toThrow(/clipped \| unclipped/i);
  });

  it('loads --guidelines and protected --layout-spec files into analyzerOptions and pins protectedInputPaths', async () => {
    const dir = makeTempDir('caliper-argv-spec-');
    const specPath = join(dir, 'layout.spec.json');
    writeFileSync(
      specPath,
      JSON.stringify({
        version: 2,
        rules: [
          {
            id: 'main-margin',
            platform: 'web',
            scope: 'main',
            reference: 'viewport',
            pageMargin: { unit: 'px', exact: 24, tolerance: 2 },
          },
        ],
      }),
      'utf8',
    );

    const parsed = await parseCliScanArgs(
      'scan',
      ['--guidelines', 'auto', '--layout-spec', specPath],
      {},
    );
    expect(parsed.analyzerOptions?.guidelines).toBe('auto');
    expect(parsed.analyzerOptions?.layoutSpec?.version).toBe(2);
    expect(parsed.protectedInputPaths).toHaveLength(1);

    await expect(
      parseCliScanArgs('scan', ['--guidelines', 'wcag-strict'], {}),
    ).rejects.toThrow(Error);
  });
});

describe('request-schema: parseConfigFile, parseScanRequest, parseBoundedNumber, and buildAnalyzerOptionsFromInput', () => {
  it('rejects unknown keys, __proto__ own key, getter traps, non-objects, and type mismatches in parseConfigFile', () => {
    expect(() => parseConfigFile(null)).toThrow(TypeError);
    expect(() => parseConfigFile([])).toThrow(TypeError);
    expect(() => parseConfigFile('string')).toThrow(TypeError);
    expect(() => parseConfigFile({ unknownOption: true })).toThrow(/Unknown caliper\.config\.json field/i);

    const protoObj = JSON.parse('{"__proto__":{"polluted":true}}') as unknown;
    expect(() => parseConfigFile(protoObj)).toThrow(/Unknown caliper\.config\.json field "__proto__"/i);

    const getterTrap: Record<string, unknown> = {};
    Object.defineProperty(getterTrap, 'badKey', {
      enumerable: true,
      get: () => 'evil',
    });
    expect(() => parseConfigFile(getterTrap)).toThrow(/Unknown caliper\.config\.json field "badKey"/i);

    expect(() => parseConfigFile({ captureCrops: 'true' })).toThrow(TypeError);
    expect(() => parseConfigFile({ maxCropsPerPage: '12' })).toThrow(TypeError);
    expect(() => parseConfigFile({ maxCropsPerPage: 1.5 })).toThrow(RangeError);
    expect(() => parseConfigFile({ outDir: '' })).toThrow(RangeError);
    expect(() => parseConfigFile({ outDir: 123 })).toThrow(TypeError);
    expect(() => parseConfigFile({ viewports: '13inch' })).toThrow(TypeError);
    expect(() => parseConfigFile({ viewports: [''] })).toThrow(TypeError);
    expect(() => parseConfigFile({ screenshots: 'sometimes' })).toThrow(RangeError);
    expect(() => parseConfigFile({ lang: 'fr' })).toThrow(RangeError);
    expect(() => parseConfigFile({ advisories: 'invalid' })).toThrow(RangeError);
    expect(() => parseConfigFile({ surface: 'blog' })).toThrow(RangeError);

    // Valid config preserves explicit coverageMode only (does not auto-inject coverageMode for folds=2)
    const cfg = parseConfigFile({ folds: 2, maxCropsPerPage: 12, maxLayersPerPage: 6 });
    expect(cfg.folds).toBe(2);
    expect(cfg.coverageMode).toBeUndefined();
    expect(cfg.maxCropsPerPage).toBe(12);
    expect(cfg.maxLayersPerPage).toBe(6);

    const cfgExplicitCov = parseConfigFile({ coverageMode: 'standard', folds: 1 });
    expect(cfgExplicitCov.coverageMode).toBe('standard');
  });

  it('verifies parseScanRequest defaults, deferred-option rejection, and exact boundary values', () => {
    const defaults = parseScanRequest({});
    expect(defaults.maxCropsPerPage).toBe(12);
    expect(defaults.maxLayersPerPage).toBe(6);
    expect(defaults.waitAfterLoadMs).toBe(300);
    expect(defaults.timeoutMs).toBe(30_000);
    expect(defaults.screenshots).toBe('on-finding');
    expect(defaults.captureCrops).toBe(true);
    expect(defaults.checkPillOptical).toBe(true);
    expect(defaults.exploreLayers).toBe(false);
    expect(defaults.explicitViewports).toBe(false);

    // folds=1 without coverageMode stays undefined; folds=2 upgrades coverageMode to 'enhanced'
    const f1 = parseScanRequest({ folds: 1 });
    expect(f1.coverageMode).toBeUndefined();
    const f2 = parseScanRequest({ folds: 2 });
    expect(f2.coverageMode).toBe('enhanced');

    // Deferred unimplemented options are explicitly rejected
    expect(() => parseScanRequest({ reducedMotion: 'reduce' } as Record<string, unknown>)).toThrow(
      /Unsupported option "reducedMotion"/i,
    );
    expect(() => parseScanRequest({ screenshots: 'invalid' })).toThrow(RangeError);
    expect(() => parseScanRequest({ captureCrops: 'yes' })).toThrow(TypeError);
    expect(() => parseScanRequest({ checkPillOptical: 1 })).toThrow(TypeError);
    expect(() => parseScanRequest({ exploreLayers: 'true' })).toThrow(TypeError);

    // parseBoundedNumber & parseMobileDensity exact endpoints
    expect(parseBoundedNumber(undefined, 'n', 1, 10)).toBeUndefined();
    expect(parseBoundedNumber(1, 'n', 1, 10, true)).toBe(1);
    expect(parseBoundedNumber(10, 'n', 1, 10, true)).toBe(10);
    expect(() => parseBoundedNumber(0.99, 'n', 1, 10)).toThrow(RangeError);
    expect(() => parseBoundedNumber(10.01, 'n', 1, 10)).toThrow(RangeError);
    expect(() => parseBoundedNumber(NaN, 'n', 1, 10)).toThrow(TypeError);
    expect(() => parseBoundedNumber(Infinity, 'n', 1, 10)).toThrow(TypeError);

    expect(parseMobileDensity(0.25, 'android')).toBe(0.25);
    expect(parseMobileDensity(20, 'android')).toBe(20);
    expect(parseMobileDensity(0.5, 'ios')).toBe(0.5);
    expect(parseMobileDensity(10, 'ios')).toBe(10);

    // buildAnalyzerOptionsFromInput returns undefined when all fields are unset or off
    expect(buildAnalyzerOptionsFromInput({ advisories: 'off' })).toBeUndefined();
    expect(
      buildAnalyzerOptionsFromInput(
        { minTouchTargetPx: 44, safeAreaTop: 20, safeAreaBottom: 10 },
        { includeMobile: false },
      ),
    ).toBeUndefined();
    expect(
      buildAnalyzerOptionsFromInput(
        {
          gridStepPx: 4,
          minTouchTargetPx: 44,
          safeAreaTop: 20,
          safeAreaBottom: 10,
          lang: 'en',
          advisories: 'craft',
          surface: 'app-workspace',
        },
        { includeMobile: true },
      ),
    ).toEqual({
      gridStepPx: 4,
      minTouchTargetPx: 44,
      lang: 'en',
      advisories: 'craft',
      surface: 'app-workspace',
      safeAreaInsets: { top: 20, bottom: 10 },
    });
  });
});
