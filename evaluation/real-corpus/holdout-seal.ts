import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertFiniteNumber,
  assertNonEmptyString,
  assertStrictPlainObject,
} from './manifest-guards.js';
import {
  compareStructuralFingerprints,
  computeStructuralFingerprint,
  DEFAULT_CLONE_THRESHOLDS,
  isStructuralClonePair,
  type StructuralCloneThresholds,
  type StructuralFingerprint,
} from './structure-fingerprint.js';
import type { GroundTruthManifestV2, MotherSampleManifest } from './types.js';

export const HOLDOUT_SEAL_VERSION = 1 as const;

export class HoldoutSealTamperedError extends Error {
  readonly sampleId?: string;
  readonly field: string;
  readonly expected?: string;
  readonly actual?: string;

  constructor(
    message: string,
    details: {
      readonly sampleId?: string;
      readonly field: string;
      readonly expected?: string;
      readonly actual?: string;
    },
  ) {
    super(message);
    this.name = 'HoldoutSealTamperedError';
    this.sampleId = details.sampleId;
    this.field = details.field;
    this.expected = details.expected;
    this.actual = details.actual;
  }
}

export type CorpusLeakageKind =
  | 'sample-id'
  | 'source-cluster'
  | 'snapshot-content'
  | 'duplicate-cluster'
  | 'structural-clone';

export class CorpusLeakageError extends Error {
  readonly kind: CorpusLeakageKind;
  readonly overlappingKeys: readonly string[];

  constructor(
    message: string,
    details: {
      readonly kind: CorpusLeakageKind;
      readonly overlappingKeys: readonly string[];
    },
  ) {
    super(message);
    this.name = 'CorpusLeakageError';
    this.kind = details.kind;
    this.overlappingKeys = details.overlappingKeys;
  }
}

export interface HoldoutSampleDigest {
  readonly sampleId: string;
  readonly familyId: string;
  readonly sourceClusterId: string;
  readonly platform: string;
  readonly snapshotSha256: string;
  readonly screenshotSha256: string | null;
  readonly bindingsSha256: string;
  readonly truthSha256: string;
  readonly sampleDigest: string;
}

export interface HoldoutSealFile {
  readonly sealVersion: 1;
  readonly algorithm: 'sha256';
  readonly corpusId: string;
  readonly split: 'holdout';
  readonly sealedAt: string;
  readonly sampleCount: number;
  readonly clusterCount: number;
  readonly treeDigest: string;
  readonly samples: Readonly<Record<string, HoldoutSampleDigest>>;
}

export interface ClusterIsolationReport {
  readonly devSampleCount: number;
  readonly devClusterCount: number;
  readonly holdoutSampleCount: number;
  readonly holdoutClusterCount: number;
  readonly totalIndependentClusters: number;
  readonly overlappingSampleIds: readonly string[];
  readonly overlappingClusters: readonly string[];
  readonly overlappingContentHashes: readonly string[];
  readonly maxCrossSplitRectJaccard: number;
  readonly maxIntraSplitRectJaccard: number;
}

function sha256Buffer(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Deterministic key-sorted JSON serialization for canonical cryptographic hashing. */
export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const pairs = keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`);
  return `{${pairs.join(',')}}`;
}

function normalizeSnapshotBytes(sample: MotherSampleManifest, rawText: string): string {
  if (sample.snapshotFormat === 'android-xml') {
    return rawText.replace(/\r\n/g, '\n').trim();
  }
  return canonicalizeJson(JSON.parse(rawText));
}

export function computeSampleContentHash(
  sample: MotherSampleManifest,
  fixtureRoot: string,
  snapshotOverride?: string,
  screenshotOverride?: Buffer,
): { readonly snapshotSha256: string; readonly screenshotSha256: string | null; readonly combinedSha256: string } {
  const rawText = snapshotOverride ?? readFileSync(resolve(fixtureRoot, sample.snapshotPath), 'utf8');
  const normalized = normalizeSnapshotBytes(sample, rawText);
  const snapshotSha256 = sha256Buffer(normalized);

  let screenshotSha256: string | null = null;
  if (sample.screenshotPath) {
    const pngBytes = screenshotOverride ?? readFileSync(resolve(fixtureRoot, sample.screenshotPath));
    screenshotSha256 = sha256Buffer(pngBytes);
  }

  const combinedSha256 = sha256Buffer(
    `${sample.snapshotFormat}\0${snapshotSha256}\0${screenshotSha256 ?? 'none'}`,
  );
  return { snapshotSha256, screenshotSha256, combinedSha256 };
}

export function computeHoldoutSampleDigest(
  sample: MotherSampleManifest,
  fixtureRoot: string,
  overrides?: { readonly snapshotText?: string; readonly screenshotPng?: Buffer },
): HoldoutSampleDigest {
  const content = computeSampleContentHash(
    sample,
    fixtureRoot,
    overrides?.snapshotText,
    overrides?.screenshotPng,
  );

  const bindingsPayload = {
    targetBindings: sample.targetBindings,
    requiredCapturedTargets: sample.requiredCapturedTargets,
    requiredEvaluatedDomains: sample.requiredEvaluatedDomains,
  };
  const bindingsSha256 = sha256Buffer(canonicalizeJson(bindingsPayload));

  const truthPayload = {
    baselineExpectedTP: sample.baselineExpectedTP,
    forbiddenFP: sample.forbiddenFP,
    monitoredGrayZone: sample.monitoredGrayZone,
    negativePerturbation: sample.negativePerturbation,
    counterfactualInjection: sample.counterfactualInjection,
  };
  const truthSha256 = sha256Buffer(canonicalizeJson(truthPayload));

  const metaPayload = {
    sampleId: sample.sampleId,
    familyId: sample.familyId,
    sourceClusterId: sample.sourceClusterId,
    platform: sample.platform,
    viewport: sample.viewport,
    scaleFactor: sample.scaleFactor,
    direction: sample.direction,
    theme: sample.theme,
    snapshotFormat: sample.snapshotFormat,
    splitLayers: sample.splitLayers ?? false,
    analyzerOptions: sample.analyzerOptions ?? null,
    spacingOptions: sample.spacingOptions ?? null,
    checkPillOptical: sample.checkPillOptical ?? null,
    snapshotSha256: content.snapshotSha256,
    screenshotSha256: content.screenshotSha256,
    bindingsSha256,
    truthSha256,
  };

  return {
    sampleId: sample.sampleId,
    familyId: sample.familyId,
    sourceClusterId: sample.sourceClusterId,
    platform: sample.platform,
    snapshotSha256: content.snapshotSha256,
    screenshotSha256: content.screenshotSha256,
    bindingsSha256,
    truthSha256,
    sampleDigest: sha256Buffer(canonicalizeJson(metaPayload)),
  };
}

function computeTreeDigest(
  corpusId: string,
  samples: Readonly<Record<string, HoldoutSampleDigest>>,
): string {
  const ordered = Object.keys(samples)
    .sort()
    .map((id) => `${id}:${samples[id]!.sampleDigest}`);
  return sha256Buffer(`${HOLDOUT_SEAL_VERSION}\0${corpusId}\0${ordered.join('\n')}`);
}

/** Builds a deterministic SHA-256 cryptographic seal for a Holdout manifest and fixture directory. */
export function buildHoldoutSeal(
  manifest: GroundTruthManifestV2,
  fixtureRoot: string,
  sealedAt = '2026-04-20T00:00:00.000Z',
): HoldoutSealFile {
  const sampleMap: Record<string, HoldoutSampleDigest> = {};
  const clusters = new Set<string>();
  const ordered = [...manifest.samples].sort((a, b) => a.sampleId.localeCompare(b.sampleId));
  for (const sample of ordered) {
    sampleMap[sample.sampleId] = computeHoldoutSampleDigest(sample, fixtureRoot);
    clusters.add(sample.sourceClusterId);
  }
  return {
    sealVersion: HOLDOUT_SEAL_VERSION,
    algorithm: 'sha256',
    corpusId: manifest.corpusId,
    split: 'holdout',
    sealedAt,
    sampleCount: ordered.length,
    clusterCount: clusters.size,
    treeDigest: computeTreeDigest(manifest.corpusId, sampleMap),
    samples: sampleMap,
  };
}

const SEAL_ROOT_KEYS = new Set([
  'sealVersion', 'algorithm', 'corpusId', 'split', 'sealedAt',
  'sampleCount', 'clusterCount', 'treeDigest', 'samples',
]);
const SEAL_ENTRY_KEYS = new Set([
  'sampleId', 'familyId', 'sourceClusterId', 'platform',
  'snapshotSha256', 'screenshotSha256', 'bindingsSha256', 'truthSha256', 'sampleDigest',
]);

export function parseHoldoutSealFile(raw: unknown): HoldoutSealFile {
  const root = assertStrictPlainObject(raw, 'holdoutSeal', SEAL_ROOT_KEYS);
  if (root.sealVersion !== HOLDOUT_SEAL_VERSION) {
    throw new HoldoutSealTamperedError(`Unsupported sealVersion: ${String(root.sealVersion)}`, {
      field: 'sealVersion',
      expected: String(HOLDOUT_SEAL_VERSION),
      actual: String(root.sealVersion),
    });
  }
  if (root.algorithm !== 'sha256') {
    throw new HoldoutSealTamperedError(`Unsupported seal algorithm: ${String(root.algorithm)}`, {
      field: 'algorithm',
      expected: 'sha256',
      actual: String(root.algorithm),
    });
  }
  assertNonEmptyString(root.corpusId, 'holdoutSeal.corpusId');
  if (root.split !== 'holdout') {
    throw new HoldoutSealTamperedError(`Seal split must be "holdout", got "${String(root.split)}"`, {
      field: 'split',
      expected: 'holdout',
      actual: String(root.split),
    });
  }
  assertNonEmptyString(root.sealedAt, 'holdoutSeal.sealedAt');
  assertFiniteNumber(root.sampleCount, 'holdoutSeal.sampleCount', 1);
  assertFiniteNumber(root.clusterCount, 'holdoutSeal.clusterCount', 1);
  assertNonEmptyString(root.treeDigest, 'holdoutSeal.treeDigest');

  const rawSamples = assertStrictPlainObject(root.samples, 'holdoutSeal.samples');
  for (const [key, entry] of Object.entries(rawSamples)) {
    const e = assertStrictPlainObject(entry, `holdoutSeal.samples.${key}`, SEAL_ENTRY_KEYS);
    assertNonEmptyString(e.sampleId, `holdoutSeal.samples.${key}.sampleId`);
    assertNonEmptyString(e.familyId, `holdoutSeal.samples.${key}.familyId`);
    assertNonEmptyString(e.sourceClusterId, `holdoutSeal.samples.${key}.sourceClusterId`);
    assertNonEmptyString(e.platform, `holdoutSeal.samples.${key}.platform`);
    assertNonEmptyString(e.snapshotSha256, `holdoutSeal.samples.${key}.snapshotSha256`);
    if (e.screenshotSha256 !== null) {
      assertNonEmptyString(e.screenshotSha256, `holdoutSeal.samples.${key}.screenshotSha256`);
    }
    assertNonEmptyString(e.bindingsSha256, `holdoutSeal.samples.${key}.bindingsSha256`);
    assertNonEmptyString(e.truthSha256, `holdoutSeal.samples.${key}.truthSha256`);
    assertNonEmptyString(e.sampleDigest, `holdoutSeal.samples.${key}.sampleDigest`);
  }
  return root as unknown as HoldoutSealFile;
}

export function loadHoldoutSealFile(sealPath: string): HoldoutSealFile {
  return parseHoldoutSealFile(JSON.parse(readFileSync(sealPath, 'utf8')));
}

export interface VerifyHoldoutSealOptions {
  readonly snapshotOverrides?: ReadonlyMap<string, string>;
  readonly screenshotOverrides?: ReadonlyMap<string, Buffer>;
}

/**
 * Verifies a Holdout manifest and its on-disk fixtures against `holdout-seal.json`.
 * Throws `HoldoutSealTamperedError` on any 1-byte mismatch in snapshot, PNG, bindings, truth, or tree digest.
 */
export function verifyHoldoutSeal(
  manifest: GroundTruthManifestV2,
  seal: HoldoutSealFile,
  fixtureRoot: string,
  options: VerifyHoldoutSealOptions = {},
): { readonly verifiedSamples: number; readonly treeDigest: string } {
  if (manifest.corpusId !== seal.corpusId) {
    throw new HoldoutSealTamperedError(
      `Holdout corpusId mismatch: expected "${seal.corpusId}", got "${manifest.corpusId}"`,
      { field: 'corpusId', expected: seal.corpusId, actual: manifest.corpusId },
    );
  }
  if (manifest.samples.length !== seal.sampleCount) {
    throw new HoldoutSealTamperedError(
      `Holdout sampleCount mismatch: sealed ${seal.sampleCount}, got ${manifest.samples.length}`,
      { field: 'sampleCount', expected: String(seal.sampleCount), actual: String(manifest.samples.length) },
    );
  }

  const sealIds = new Set(Object.keys(seal.samples));
  const computedMap: Record<string, HoldoutSampleDigest> = {};

  for (const sample of manifest.samples) {
    const sealed = seal.samples[sample.sampleId];
    if (!sealed) {
      throw new HoldoutSealTamperedError(`Unsealed sample "${sample.sampleId}" found in holdout manifest`, {
        sampleId: sample.sampleId,
        field: 'samples',
      });
    }
    sealIds.delete(sample.sampleId);
    const actual = computeHoldoutSampleDigest(sample, fixtureRoot, {
      snapshotText: options.snapshotOverrides?.get(sample.sampleId),
      screenshotPng: options.screenshotOverrides?.get(sample.sampleId),
    });
    computedMap[sample.sampleId] = actual;

    const fields: readonly (keyof HoldoutSampleDigest)[] = [
      'familyId',
      'sourceClusterId',
      'platform',
      'snapshotSha256',
      'screenshotSha256',
      'bindingsSha256',
      'truthSha256',
      'sampleDigest',
    ];
    for (const f of fields) {
      if (actual[f] !== sealed[f]) {
        throw new HoldoutSealTamperedError(
          `Holdout seal tampered on sample "${sample.sampleId}" field "${f}"`,
          {
            sampleId: sample.sampleId,
            field: f,
            expected: String(sealed[f]),
            actual: String(actual[f]),
          },
        );
      }
    }
  }

  if (sealIds.size > 0) {
    throw new HoldoutSealTamperedError(
      `Holdout manifest missing sealed sample(s): ${[...sealIds].sort().join(', ')}`,
      { field: 'samples', expected: [...sealIds].sort().join(','), actual: 'missing' },
    );
  }

  const actualTreeDigest = computeTreeDigest(manifest.corpusId, computedMap);
  if (actualTreeDigest !== seal.treeDigest) {
    throw new HoldoutSealTamperedError('Holdout seal root treeDigest mismatch', {
      field: 'treeDigest',
      expected: seal.treeDigest,
      actual: actualTreeDigest,
    });
  }

  return { verifiedSamples: manifest.samples.length, treeDigest: actualTreeDigest };
}

/**
 * Enforces strict cluster-level physical isolation between Dev and Holdout splits:
 * - Zero shared `sampleId`
 * - Zero shared `sourceClusterId`
 * - Zero shared normalized snapshot+screenshot content hashes
 * - Unique `sourceClusterId` within each split (prevents intra-split inflation)
 */
export function assertZeroClusterLeakage(params: {
  readonly devManifest: GroundTruthManifestV2;
  readonly devFixtureRoot: string;
  readonly holdoutManifest: GroundTruthManifestV2;
  readonly holdoutFixtureRoot: string;
  readonly requireUniqueClustersWithinSplit?: boolean;
  readonly cloneThresholds?: StructuralCloneThresholds;
  readonly holdoutSnapshotOverrides?: ReadonlyMap<string, string>;
}): ClusterIsolationReport {
  const { devManifest, devFixtureRoot, holdoutManifest, holdoutFixtureRoot } = params;
  const enforceUnique = params.requireUniqueClustersWithinSplit ?? true;
  const thresholds = params.cloneThresholds ?? DEFAULT_CLONE_THRESHOLDS;

  const devSampleIds = new Set<string>();
  const devClusters = new Set<string>();
  const devContentHashes = new Map<string, string>();
  const intraDupClusters: string[] = [];
  const devFingerprints: StructuralFingerprint[] = [];

  for (const s of devManifest.samples) {
    devSampleIds.add(s.sampleId);
    if (enforceUnique && devClusters.has(s.sourceClusterId)) {
      intraDupClusters.push(`dev:${s.sourceClusterId}`);
    }
    devClusters.add(s.sourceClusterId);
    const h = computeSampleContentHash(s, devFixtureRoot).combinedSha256;
    devContentHashes.set(h, s.sampleId);
    devFingerprints.push(computeStructuralFingerprint(s, devFixtureRoot, 'dev'));
  }

  const holdoutClusters = new Set<string>();
  const overlappingSampleIds: string[] = [];
  const overlappingClusters: string[] = [];
  const overlappingContentHashes: string[] = [];
  const holdoutFingerprints: StructuralFingerprint[] = [];

  for (const s of holdoutManifest.samples) {
    if (devSampleIds.has(s.sampleId)) overlappingSampleIds.push(s.sampleId);
    if (devClusters.has(s.sourceClusterId)) overlappingClusters.push(s.sourceClusterId);
    if (enforceUnique && holdoutClusters.has(s.sourceClusterId)) {
      intraDupClusters.push(`holdout:${s.sourceClusterId}`);
    }
    holdoutClusters.add(s.sourceClusterId);
    const snapOverride = params.holdoutSnapshotOverrides?.get(s.sampleId);
    const h = computeSampleContentHash(s, holdoutFixtureRoot, snapOverride).combinedSha256;
    const matchedDev = devContentHashes.get(h);
    if (matchedDev) overlappingContentHashes.push(`${matchedDev}<->${s.sampleId}:${h.slice(0, 12)}`);
    holdoutFingerprints.push(computeStructuralFingerprint(s, holdoutFixtureRoot, 'holdout', snapOverride));
  }

  if (intraDupClusters.length > 0) {
    throw new CorpusLeakageError(
      `Duplicate sourceClusterId within split: ${intraDupClusters.join(', ')}`,
      { kind: 'duplicate-cluster', overlappingKeys: intraDupClusters },
    );
  }
  if (overlappingSampleIds.length > 0) {
    throw new CorpusLeakageError(
      `Dev/Holdout sampleId leakage detected: ${overlappingSampleIds.join(', ')}`,
      { kind: 'sample-id', overlappingKeys: overlappingSampleIds },
    );
  }
  if (overlappingClusters.length > 0) {
    throw new CorpusLeakageError(
      `Dev/Holdout sourceClusterId leakage detected: ${overlappingClusters.join(', ')}`,
      { kind: 'source-cluster', overlappingKeys: overlappingClusters },
    );
  }
  if (overlappingContentHashes.length > 0) {
    throw new CorpusLeakageError(
      `Dev/Holdout snapshot content hash leakage detected: ${overlappingContentHashes.join(', ')}`,
      { kind: 'snapshot-content', overlappingKeys: overlappingContentHashes },
    );
  }

  // Enforce text-free structural & normalized geometric anti-clone guard (cross-split & intra-split)
  const cloneViolations: string[] = [];
  let maxCrossSplitRectJaccard = 0;
  let maxIntraSplitRectJaccard = 0;

  const inspectPair = (a: StructuralFingerprint, b: StructuralFingerprint, crossSplit: boolean) => {
    if (a.platform !== b.platform) return;
    const sim = compareStructuralFingerprints(a, b);
    if (crossSplit) maxCrossSplitRectJaccard = Math.max(maxCrossSplitRectJaccard, sim.rectJaccard);
    else maxIntraSplitRectJaccard = Math.max(maxIntraSplitRectJaccard, sim.rectJaccard);
    if (isStructuralClonePair(sim, thresholds)) {
      cloneViolations.push(
        `${sim.sampleA}<->${sim.sampleB}(sameRoles=${sim.sameRoleSequence},rectJ=${sim.rectJaccard.toFixed(2)},sizeJ=${sim.sizeJaccard.toFixed(2)},roleBG=${sim.roleBigramJaccard.toFixed(2)})`,
      );
    }
  };

  for (const d of devFingerprints) {
    for (const h of holdoutFingerprints) inspectPair(d, h, true);
  }
  for (let i = 0; i < devFingerprints.length; i++) {
    for (let j = i + 1; j < devFingerprints.length; j++) inspectPair(devFingerprints[i]!, devFingerprints[j]!, false);
  }
  for (let i = 0; i < holdoutFingerprints.length; i++) {
    for (let j = i + 1; j < holdoutFingerprints.length; j++) inspectPair(holdoutFingerprints[i]!, holdoutFingerprints[j]!, false);
  }

  if (cloneViolations.length > 0) {
    throw new CorpusLeakageError(
      `Structural/geometric clone detected (${cloneViolations.length} pairs): ${cloneViolations.slice(0, 6).join('; ')}`,
      { kind: 'structural-clone', overlappingKeys: cloneViolations },
    );
  }

  return {
    devSampleCount: devManifest.samples.length,
    devClusterCount: devClusters.size,
    holdoutSampleCount: holdoutManifest.samples.length,
    holdoutClusterCount: holdoutClusters.size,
    totalIndependentClusters: devClusters.size + holdoutClusters.size,
    overlappingSampleIds: [],
    overlappingClusters: [],
    overlappingContentHashes: [],
    maxCrossSplitRectJaccard,
    maxIntraSplitRectJaccard,
  };
}
