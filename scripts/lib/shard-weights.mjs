import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

export const CHROMIUM_SHARDS = Object.freeze([
  'integration',
  'layers',
  'reliability',
  'ipc',
  'layout',
  'interfaces',
]);

export const SHARD_NAMES = Object.freeze(['node', ...CHROMIUM_SHARDS]);

/**
 * Extra non-Vitest wall-clock overhead (seconds) executed by CI on specific shards:
 * - `layers` runs `evaluation/cli.ts --preset four-platform-scaled`
 * - `interfaces` downloads `dist` and runs CLI `--help`/`--version`/`doctor --json`
 */
export const SHARD_BASE_OVERHEAD_SEC = Object.freeze({
  integration: 0,
  layers: 20,
  reliability: 0,
  ipc: 0,
  layout: 0,
  interfaces: 7,
});

export const DEFAULT_UNKNOWN_CHROMIUM_WEIGHT_SEC = 8;

const TRACK_TEST_RE =
  /^test\/track[123]\/(node|integration|layers|reliability|ipc|layout|interfaces)\/.+\.test\.ts$/;
const TRACK_CHROMIUM_RE =
  /^test\/track[123]\/(integration|layers|reliability|ipc|layout|interfaces)\/.+\.test\.ts$/;
const NAMING_CHROMIUM_RE = /\.(?:chromium|integration)\.test\.ts$/;

/**
 * Frozen set of the 51 pre-existing root test files that launch Chromium or invoke
 * Chromium-backed drivers/doctor. New Chromium tests must use `*.chromium.test.ts`
 * or `*.integration.test.ts` (or live under `test/track[123]/<chromium-shard>/`)
 * so they are discovered automatically without editing this file.
 */
export const LEGACY_CHROMIUM_TEST_FILES = Object.freeze(
  new Set([
    'test/astra-a3-dom-extractor-ipc-budget.test.ts',
    'test/astra-a4-web-reliability-mcp.test.ts',
    'test/astra-b2-p1-guidelines-spec.test.ts',
    'test/astra-c-p2-industry-guidelines.test.ts',
    'test/astra-c-p2-web-targets.test.ts',
    'test/astra-integration-glue.test.ts',
    'test/browser.integration.test.ts',
    'test/cross-platform-evaluation.test.ts',
    'test/floating-control-spacing.test.ts',
    'test/icon-contact-report.test.ts',
    'test/icon-ink-contact.test.ts',
    'test/macos-evaluation.test.ts',
    'test/macos-interfaces.test.ts',
    'test/mobile-web-grid.test.ts',
    'test/p0-ssot-regressions.test.ts',
    'test/p1-dedup-regressions.test.ts',
    'test/real-site-regression.test.ts',
    'test/spacing-context.test.ts',
    'test/step-c-part1-chromium-regressions.test.ts',
    'test/step-c-part2-review-chromium.test.ts',
    'test/step-c-part2-round3-chromium.test.ts',
    'test/step-c2-e2e-chromium.test.ts',
    'test/step-c4-e2e-coverage-cdp.test.ts',
    'test/step-c4-e2e-dynamic-standards.test.ts',
    'test/v0100-pr1-review-fixes.integration.test.ts',
    'test/v0100-pr1-review-r2.integration.test.ts',
    'test/v0100-pr1-review-r3.integration.test.ts',
    'test/v0100-pr1-review-r4.integration.test.ts',
    'test/v0100-pr1-typography.integration.test.ts',
    'test/v0100-pr2-form-id.integration.test.ts',
    'test/v0100-pr2-nextsibling.integration.test.ts',
    'test/v0100-pr3-sweep.integration.test.ts',
    'test/v0100-pr4-browser.integration.test.ts',
    'test/v0100-pr5-calibration.integration.test.ts',
    'test/v091-p1-dogfood-regressions.test.ts',
    'test/v091-p2-dogfood-regressions.test.ts',
    'test/v092-pr1-browser-regressions.integration.test.ts',
    'test/v092-pr2-browser-regressions.integration.test.ts',
    'test/v092-pr2-review-fixes.integration.test.ts',
    'test/v092-pr3-browser-regressions.integration.test.ts',
    'test/wave1-p0-regressions.test.ts',
    'test/wave2-wild-regressions.test.ts',
    'test/wave3-subpage-and-shadow-regressions.test.ts',
    'test/wave4-r3-algorithm-regressions.test.ts',
    'test/wave5-root-cause-regressions.test.ts',
    'test/web-banner-layout.test.ts',
    'test/web-card-padding.test.ts',
    'test/web-control-optics.test.ts',
    'test/web-layer-discovery.test.ts',
    'test/web-peer-precision.test.ts',
    'test/web-pseudo-scrim.test.ts',
  ]),
);

/**
 * Calibrated duration weights (seconds) for the 69 existing Chromium test files
 * (51 legacy root files + 18 `test/track[123]/*` Chromium files) on Ubuntu CI runners.
 */
export const LEGACY_CHROMIUM_WEIGHTS_SEC = Object.freeze({
  'test/browser.integration.test.ts': 26,
  'test/astra-a4-web-reliability-mcp.test.ts': 24,
  'test/web-layer-discovery.test.ts': 22,
  'test/wave5-root-cause-regressions.test.ts': 18,
  'test/cross-platform-evaluation.test.ts': 16,
  'test/astra-a3-dom-extractor-ipc-budget.test.ts': 15,
  'test/track3/integration/standards-chromium.test.ts': 14,
  'test/v092-pr3-browser-regressions.integration.test.ts': 14,
  'test/v092-pr2-review-fixes.integration.test.ts': 13,
  'test/track1/integration/coverage-regressions-runtime.test.ts': 13,
  'test/track3/integration/round3-micro-sweep-chromium.test.ts': 12,
  'test/track1/ipc/coverage-regressions-browser.test.ts': 12,
  'test/step-c-part2-review-chromium.test.ts': 11,
  'test/step-c-part1-chromium-regressions.test.ts': 11,
  'test/v092-pr2-browser-regressions.integration.test.ts': 11,
  'test/v0100-pr4-browser.integration.test.ts': 11,
  'test/web-control-optics.test.ts': 11,
  'test/macos-interfaces.test.ts': 10,
  'test/track3/integration/dogfood-fixes-chromium.test.ts': 10,
  'test/track3/integration/audit-group-d-chromium.test.ts': 10,
  'test/step-c4-e2e-coverage-cdp.test.ts': 10,
  'test/step-c2-e2e-chromium.test.ts': 10,
  'test/v091-p2-dogfood-regressions.test.ts': 10,
  'test/wave2-wild-regressions.test.ts': 10,
  'test/web-banner-layout.test.ts': 10,
  'test/track2/integration/dynamic-probes.test.ts': 9,
  'test/track3/integration/pr3-review-fixes-regressions.test.ts': 9,
  'test/step-c-part2-round3-chromium.test.ts': 9,
  'test/v0100-pr3-sweep.integration.test.ts': 9,
  'test/wave4-r3-algorithm-regressions.test.ts': 9,
  'test/wave3-subpage-and-shadow-regressions.test.ts': 9,
  'test/wave1-p0-regressions.test.ts': 9,
  'test/web-peer-precision.test.ts': 9,
  'test/track3/integration/pr3-p1-dynamic-cli-provenance.test.ts': 8,
  'test/track1/ipc/coverage-collector.test.ts': 8,
  'test/step-c4-e2e-dynamic-standards.test.ts': 8,
  'test/v091-p1-dogfood-regressions.test.ts': 8,
  'test/v0100-pr1-review-fixes.integration.test.ts': 8,
  'test/astra-b2-p1-guidelines-spec.test.ts': 8,
  'test/p0-ssot-regressions.test.ts': 8,
  'test/track1/integration/coverage-runtime.test.ts': 7,
  'test/track2/integration/audit-group-b-chromium.test.ts': 7,
  'test/track3/integration/round2-dogfood-polish-chromium.test.ts': 7,
  'test/track2/ipc/dynamic-collect.test.ts': 7,
  'test/v0100-pr2-form-id.integration.test.ts': 7,
  'test/spacing-context.test.ts': 7,
  'test/astra-integration-glue.test.ts': 7,
  'test/astra-c-p2-web-targets.test.ts': 7,
  'test/icon-ink-contact.test.ts': 7,
  'test/track3/integration/pr3-p2-t0-fp-and-redline-badges.test.ts': 6,
  'test/track3/integration/pr3-p0-optical-action-regressions.test.ts': 6,
  'test/v0100-pr5-calibration.integration.test.ts': 6,
  'test/v092-pr1-browser-regressions.integration.test.ts': 6,
  'test/macos-evaluation.test.ts': 6,
  'test/mobile-web-grid.test.ts': 6,
  'test/astra-c-p2-industry-guidelines.test.ts': 6,
  'test/p1-dedup-regressions.test.ts': 5,
  'test/icon-contact-report.test.ts': 5,
  'test/real-site-regression.test.ts': 5,
  'test/track2/integration/round2-runtime-chromium.test.ts': 5,
  'test/v0100-pr1-review-r3.integration.test.ts': 4,
  'test/v0100-pr1-review-r2.integration.test.ts': 4,
  'test/v0100-pr1-review-r4.integration.test.ts': 4,
  'test/v0100-pr1-typography.integration.test.ts': 4,
  'test/web-card-padding.test.ts': 4,
  'test/v0100-pr2-nextsibling.integration.test.ts': 3,
  'test/floating-control-spacing.test.ts': 3,
  'test/web-pseudo-scrim.test.ts': 3,
  'test/track3/ipc/standards-browser-vm.test.ts': 2,
});

/**
 * Frozen stems of the 87 pre-existing pure-Node `.test.ts` files outside the new
 * Wave 1+ strict directories. Combined with the 69 keys in `LEGACY_CHROMIUM_WEIGHTS_SEC`,
 * this freezes the exact 156 legacy non-strict `.test.ts` files (zero new exemptions).
 */
const LEGACY_NODE_TEST_BASES = [
  'android-control-states', 'architecture-ssot', 'astra-a1-core-correctness-perf', 'astra-a1-form-perf',
  'astra-a2-image-native-perf', 'astra-b1-p0-evidence-calibration', 'capture-evidence', 'crops-cli-mcp',
  'finding-evidence', 'html-optical-skip', 'icon-text-optics', 'interface-coverage',
  'ios-control-states', 'layers', 'layout-integrity-rules', 'macos-adapter',
  'mobile-and-optical', 'native-bounds-evidence', 'native-layer-evidence', 'native-layout-regression',
  'native-occlusion-limit-fallback', 'native-state-matrix', 'performance-gate', 'quality-eval-selfcheck',
  'rails', 'report-capture-coverage', 'spacing-and-mobile-rules', 'spatial-collision',
  'step-c-part1-review-regressions', 'step-c-part1-round2-regressions', 'step-c-part2-review-node',
  'step-c1-wire-and-catalog', 'step-c3-cli-sdk-options', 'step-p1-center-drift-bounds',
  'step-p2-spatial-bounds', 'step-p3-hot-path-bounds', 'track1/node/audit-group-a',
  'track1/node/coverage-cdp-proxy', 'track1/node/coverage-infra', 'track1/node/coverage-regressions',
  'track1/node/coverage-rules', 'track1/node/round2-core-polish', 'track1/node/round3-micro-sweep-node',
  'track2/node/action-text', 'track2/node/attribution', 'track2/node/audit-group-b-node',
  'track2/node/compare-perf', 'track2/node/compare', 'track2/node/mcp-diff-identity',
  'track2/node/mcp-diff', 'track2/node/optical-v2', 'track2/node/round2-runtime-node',
  'track3/node/advisories', 'track3/node/audit-group-c', 'track3/node/consistency',
  'track3/node/dogfood-fixes-node', 'track3/node/isolation', 'track3/node/round2-ssot-cli-diff',
  'track3/node/tokens-v2', 'v0100-pr1-review-fixes', 'v0100-pr1-review-r2',
  'v0100-pr1-review-r3', 'v0100-pr1-review-r4', 'v0100-pr1-typography',
  'v0100-pr2-native-and-heights', 'v0100-pr2-review-fixes', 'v0100-pr2-review-r2',
  'v0100-pr3-consistency-sweep', 'v0100-pr3-r2-regressions', 'v0100-pr4-blind-review-regressions',
  'v0100-pr4-dynamic-and-cross-state', 'v0100-pr4-r2-blind-review', 'v0100-pr4-standards-and-glare',
  'v0100-pr5-calibration', 'v0101-native-fp-regressions', 'v0101-r1-blind-review-regressions',
  'v0101-r2-blind-review-regressions', 'v0101-r3-blind-review-regressions', 'v0102-audit-bugfixes',
  'v092-pr1-core-p1', 'v092-pr1-core-p2', 'v092-pr1-review-fixes',
  'v092-pr1-review-r4', 'v092-pr2-adapters-node', 'v092-pr3-diff-interfaces-node',
  'v092-pr3-review-fixes-node', 'v092-pr4-corpus-benchmark',
];

export const LEGACY_NON_STRICT_TEST_FILES = Object.freeze(
  new Set([
    ...Object.keys(LEGACY_CHROMIUM_WEIGHTS_SEC),
    ...LEGACY_NODE_TEST_BASES.map((base) => `test/${base}.test.ts`),
  ]),
);

export function normalizeRelPath(filePath) {
  return String(filePath).replace(/\\/g, '/').replace(/^\.\//, '');
}

export function compareAscii(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

export function validateTrackTestPath(relPath) {
  const normalized = normalizeRelPath(relPath);
  if (normalized.startsWith('test/track')) {
    assert(TRACK_TEST_RE.test(normalized), `Unrouted track test: ${normalized}`);
  }
}

export function isTrackChromiumTestFile(relPath) {
  return TRACK_CHROMIUM_RE.test(normalizeRelPath(relPath));
}

export function isNamingRoutedChromiumTestFile(relPath) {
  return NAMING_CHROMIUM_RE.test(normalizeRelPath(relPath));
}

/**
 * Single source of truth determining whether a test file requires Chromium.
 * Pure Node tests return false and are routed to the Chromium-free `node` shard.
 */
export function isChromiumTestFile(relPath) {
  const normalized = normalizeRelPath(relPath);
  return (
    LEGACY_CHROMIUM_TEST_FILES.has(normalized) ||
    TRACK_CHROMIUM_RE.test(normalized) ||
    NAMING_CHROMIUM_RE.test(normalized)
  );
}

/**
 * Deterministic static weight estimator (seconds) for unknown Chromium test files,
 * derived solely from line count and AST `it`/`test`/`it.each` registration density.
 */
export function estimateWeightFromSource(sourceText) {
  const text = String(sourceText);
  const lines = text.length === 0 ? 0 : text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/).length;
  const sf = ts.createSourceFile('estimate.ts', text, ts.ScriptTarget.Latest, true);
  let testCases = 0;

  function visit(node) {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (ts.isIdentifier(expr) && (expr.text === 'it' || expr.text === 'test')) {
        testCases += 1;
      } else if (
        ts.isCallExpression(expr) &&
        ts.isPropertyAccessExpression(expr.expression) &&
        (expr.expression.name.text === 'each' || expr.expression.name.text === 'for') &&
        ts.isIdentifier(expr.expression.expression) &&
        (expr.expression.expression.text === 'it' || expr.expression.expression.text === 'test')
      ) {
        const arg0 = expr.arguments[0];
        if (arg0 && ts.isArrayLiteralExpression(arg0) && arg0.elements.length > 0) {
          testCases += arg0.elements.length;
        } else {
          testCases += 4;
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);

  const raw = 3 + testCases * 0.45 + lines / 180;
  return round2(Math.min(45, Math.max(3, raw)));
}

export function getTestWeightSec(relPath, options = {}) {
  const normalized = normalizeRelPath(relPath);
  if (Object.hasOwn(LEGACY_CHROMIUM_WEIGHTS_SEC, normalized)) {
    return LEGACY_CHROMIUM_WEIGHTS_SEC[normalized];
  }
  if (options.sourceOverrides && Object.hasOwn(options.sourceOverrides, normalized)) {
    return estimateWeightFromSource(options.sourceOverrides[normalized]);
  }
  if (options.rootDir) {
    const absPath = join(options.rootDir, normalized);
    if (existsSync(absPath)) {
      return estimateWeightFromSource(readFileSync(absPath, 'utf8'));
    }
  }
  return DEFAULT_UNKNOWN_CHROMIUM_WEIGHT_SEC;
}

/**
 * Deterministic LPT (Longest Processing Time) greedy bin-packing across the 6 Chromium
 * shards, pre-seeding `layers` and `interfaces` with their CI extra-step overhead so
 * total wall-clock duration stays balanced across every shard.
 */
export function balanceChromiumShards(chromiumFiles, options = {}) {
  const shardNames = options.shards ? [...options.shards] : [...CHROMIUM_SHARDS];
  assert(shardNames.length > 0, 'At least one Chromium shard is required');
  const overheadMap = options.overheadSec ?? SHARD_BASE_OVERHEAD_SEC;

  const seen = new Set();
  const weighted = [];
  for (const rawFile of chromiumFiles) {
    const file = normalizeRelPath(rawFile);
    assert(!seen.has(file), `Duplicate Chromium test assignment: ${file}`);
    seen.add(file);
    weighted.push({ file, weight: getTestWeightSec(file, options) });
  }

  weighted.sort((a, b) => (b.weight !== a.weight ? b.weight - a.weight : compareAscii(a.file, b.file)));

  const bins = shardNames.map((name) => {
    const overheadSec = Number(overheadMap[name] ?? 0);
    return {
      name,
      files: [],
      testWeightSec: 0,
      overheadSec,
      totalLoadSec: overheadSec,
    };
  });

  const fileWeights = {};
  for (const item of weighted) {
    fileWeights[item.file] = item.weight;
    let best = bins[0];
    for (let i = 1; i < bins.length; i++) {
      if (bins[i].totalLoadSec < best.totalLoadSec) {
        best = bins[i];
      }
    }
    best.files.push(item.file);
    best.testWeightSec = round2(best.testWeightSec + item.weight);
    best.totalLoadSec = round2(best.overheadSec + best.testWeightSec);
  }

  const shards = {};
  const loads = {};
  for (const bin of bins) {
    bin.files.sort(compareAscii);
    shards[bin.name] = bin.files;
    loads[bin.name] = {
      fileCount: bin.files.length,
      testWeightSec: bin.testWeightSec,
      overheadSec: bin.overheadSec,
      totalLoadSec: bin.totalLoadSec,
    };
  }

  return { shards, loads, fileWeights };
}

/**
 * Partitions all discovered Vitest files into `node` + 6 load-balanced Chromium shards.
 */
export function partitionTestFiles(allFiles, options = {}) {
  const normalizedAll = allFiles.map(normalizeRelPath);
  const seen = new Set();
  const chromiumFiles = [];
  const nodeFiles = [];

  for (const file of normalizedAll) {
    assert(!seen.has(file), `Duplicate discovered test file: ${file}`);
    seen.add(file);
    validateTrackTestPath(file);
    if (isChromiumTestFile(file)) {
      chromiumFiles.push(file);
    } else {
      nodeFiles.push(file);
    }
  }

  nodeFiles.sort(compareAscii);
  const balanced = balanceChromiumShards(chromiumFiles, options);
  const groups = { node: nodeFiles, ...balanced.shards };
  const sortedExpected = [...normalizedAll].sort(compareAscii);
  const sortedPartitioned = Object.values(groups).flat().sort(compareAscii);
  assert.deepEqual(sortedPartitioned, sortedExpected, 'Shards must partition Vitest discovery');

  return {
    groups,
    loads: {
      node: {
        fileCount: nodeFiles.length,
        testWeightSec: 0,
        overheadSec: 0,
        totalLoadSec: 0,
      },
      ...balanced.loads,
    },
    fileWeights: balanced.fileWeights,
  };
}
