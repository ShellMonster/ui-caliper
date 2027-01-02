import { readFileSync } from 'node:fs';
import { FINDING_RULES, type FindingRule, type PlatformKind } from '../../src/index.js';
import {
  assertFiniteNumber,
  assertNonEmptyString,
  assertOwnDataTree,
  assertStrictArray,
  assertStrictPlainObject,
} from './manifest-guards.js';
import {
  HIGH_RISK_FAMILY_IDS,
  type GroundTruthManifestV2,
  type HighRiskFamilyId,
  type MotherSampleManifest,
} from './types.js';

const VALID_RULES = new Set<string>(FINDING_RULES);
const VALID_FAMILIES = new Set<string>(HIGH_RISK_FAMILY_IDS);
const VALID_PLATFORMS = new Set<string>(['web', 'ios', 'android', 'macos']);
const VALID_ORIGINS = new Set<string>(['anonymized-real-capture', 'faithful-real-reconstruction']);
const VALID_DIRECTIONS = new Set<string>(['ltr', 'rtl']);
const VALID_THEMES = new Set<string>(['light', 'dark']);
const VALID_SCOPES = new Set<string>(['exhaustive-view', 'scoped-roi']);
const VALID_DOMAINS = new Set<string>(['geometry', 'optical', 'typography']);
const VALID_FORMATS = new Set<string>(['web-capture-json', 'android-xml', 'ios-wda-json', 'macos-ax-json']);
const VALID_AXES = new Set<string>(['x', 'y', 'size', 'spacing', 'optical', 'layer']);
const VALID_SPLITS = new Set<string>(['dev', 'holdout']);
const SYNTHETIC_TESTID_RE = /\bdata-testid\b/i;

export const MAX_GRAY_ZONE_RATIO = 0.03;

const MANIFEST_KEYS = new Set(['manifestVersion', 'corpusId', 'split', 'description', 'samples']);
const SAMPLE_KEYS = new Set([
  'sampleId', 'split', 'familyId', 'sourceClusterId', 'originKind', 'license', 'platform',
  'viewport', 'scaleFactor', 'direction', 'theme', 'annotationScope',
  'snapshotFormat', 'snapshotPath', 'screenshotPath', 'splitLayers',
  'analyzerOptions', 'spacingOptions', 'checkPillOptical', 'allowBudgetDegraded',
  'targetBindings', 'requiredCapturedTargets', 'requiredEvaluatedDomains',
  'baselineExpectedTP', 'forbiddenFP', 'monitoredGrayZone',
  'negativePerturbation', 'counterfactualInjection',
]);
const BINDING_KEYS = new Set([
  'bindingId', 'layerId', 'selectorPattern', 'nativeNodeIndex', 'role',
  'labelFingerprint', 'expectedRect', 'rectTolerance',
]);
const RECT_KEYS = new Set(['x', 'y', 'width', 'height']);
const EXPECTED_KEYS = new Set([
  'id', 'layerId', 'rule', 'subjectBindingId', 'anchorBindingId',
  'allowedAnchorBindingIds', 'symmetricPair', 'selfAnchor', 'axis',
  'signedDelta', 'deltaTolerance', 'severity', 'quantizationEdges', 'notes',
]);
const FORBIDDEN_KEYS = new Set(['bindingId', 'layerId', 'rules', 'reason']);
const GRAY_KEYS = new Set(['id', 'layerId', 'rule', 'subjectBindingId', 'anchorBindingId', 'reason']);
const PERTURB_KEYS = new Set(['description', 'ops']);
const INJECTION_KEYS = new Set([
  'description', 'ops', 'preChecks', 'injectedDirectDefects',
  'expectedConcomitantDefects', 'removedBaselineDefectIds', 'protectedBenignBindingIds',
]);

function validateRect(raw: unknown, path: string): void {
  const obj = assertStrictPlainObject(raw, path, RECT_KEYS);
  assertFiniteNumber(obj.x, `${path}.x`);
  assertFiniteNumber(obj.y, `${path}.y`);
  assertFiniteNumber(obj.width, `${path}.width`, 0.01);
  assertFiniteNumber(obj.height, `${path}.height`, 0.01);
}

function validateExpectedFinding(raw: unknown, path: string, bindingIds: ReadonlySet<string>): string {
  const obj = assertStrictPlainObject(raw, path, EXPECTED_KEYS);
  const id = assertNonEmptyString(obj.id, `${path}.id`);
  assertNonEmptyString(obj.layerId, `${path}.layerId`);
  const rule = assertNonEmptyString(obj.rule, `${path}.rule`);
  if (!VALID_RULES.has(rule)) throw new TypeError(`${path}.rule: unknown FindingRule "${rule}"`);
  const sub = assertNonEmptyString(obj.subjectBindingId, `${path}.subjectBindingId`);
  const anc = assertNonEmptyString(obj.anchorBindingId, `${path}.anchorBindingId`);
  if (!bindingIds.has(sub)) throw new RangeError(`${path}.subjectBindingId: "${sub}" not in targetBindings`);
  if (!bindingIds.has(anc)) throw new RangeError(`${path}.anchorBindingId: "${anc}" not in targetBindings`);
  if (obj.allowedAnchorBindingIds !== undefined) {
    for (const [i, rawId] of assertStrictArray(obj.allowedAnchorBindingIds, `${path}.allowedAnchorBindingIds`).entries()) {
      const aid = assertNonEmptyString(rawId, `${path}.allowedAnchorBindingIds[${i}]`);
      if (!bindingIds.has(aid)) throw new RangeError(`${path}.allowedAnchorBindingIds[${i}]: "${aid}" missing`);
    }
  }
  if (obj.symmetricPair !== undefined && typeof obj.symmetricPair !== 'boolean') throw new TypeError(`${path}.symmetricPair`);
  if (obj.selfAnchor !== undefined && typeof obj.selfAnchor !== 'boolean') throw new TypeError(`${path}.selfAnchor`);
  const axis = assertNonEmptyString(obj.axis, `${path}.axis`);
  if (!VALID_AXES.has(axis)) throw new TypeError(`${path}.axis: invalid "${axis}"`);
  assertFiniteNumber(obj.signedDelta, `${path}.signedDelta`);
  if (obj.deltaTolerance !== undefined) assertFiniteNumber(obj.deltaTolerance, `${path}.deltaTolerance`, 0);
  if (obj.severity !== 'error' && obj.severity !== 'warn') throw new TypeError(`${path}.severity`);
  if (obj.quantizationEdges !== undefined) assertFiniteNumber(obj.quantizationEdges, `${path}.quantizationEdges`, 1, 8);
  if (obj.notes !== undefined) assertNonEmptyString(obj.notes, `${path}.notes`);
  return id;
}

function validateBindings(raw: unknown, path: string): Set<string> {
  const arr = assertStrictArray(raw, path);
  if (arr.length === 0) throw new RangeError(`${path}: must not be empty`);
  const bindingIds = new Set<string>();
  for (let i = 0; i < arr.length; i++) {
    const bp = `${path}[${i}]`;
    const b = assertStrictPlainObject(arr[i], bp, BINDING_KEYS);
    const id = assertNonEmptyString(b.bindingId, `${bp}.bindingId`);
    if (bindingIds.has(id)) throw new RangeError(`${bp}.bindingId: duplicate "${id}"`);
    bindingIds.add(id);
    if (b.layerId !== undefined) assertNonEmptyString(b.layerId, `${bp}.layerId`);
    if (b.selectorPattern !== undefined) {
      const sel = assertNonEmptyString(b.selectorPattern, `${bp}.selectorPattern`);
      if (SYNTHETIC_TESTID_RE.test(sel)) {
        throw new TypeError(`${bp}.selectorPattern: synthetic data-testid selectors are forbidden`);
      }
    }
    if (b.nativeNodeIndex !== undefined) assertFiniteNumber(b.nativeNodeIndex, `${bp}.nativeNodeIndex`, 0);
    assertNonEmptyString(b.role, `${bp}.role`);
    if (b.labelFingerprint !== undefined) assertNonEmptyString(b.labelFingerprint, `${bp}.labelFingerprint`);
    validateRect(b.expectedRect, `${bp}.expectedRect`);
    if (b.rectTolerance !== undefined) assertFiniteNumber(b.rectTolerance, `${bp}.rectTolerance`, 0);
  }
  return bindingIds;
}

function validateMotherSample(raw: unknown, index: number): MotherSampleManifest {
  const path = `samples[${index}]`;
  const obj = assertStrictPlainObject(raw, path, SAMPLE_KEYS);
  assertNonEmptyString(obj.sampleId, `${path}.sampleId`);
  if (obj.split !== undefined && !VALID_SPLITS.has(String(obj.split))) {
    throw new TypeError(`${path}.split: invalid "${String(obj.split)}"`);
  }
  const familyId = assertNonEmptyString(obj.familyId, `${path}.familyId`);
  if (!VALID_FAMILIES.has(familyId)) throw new TypeError(`${path}.familyId: invalid "${familyId}"`);
  assertNonEmptyString(obj.sourceClusterId, `${path}.sourceClusterId`);
  if (!VALID_ORIGINS.has(assertNonEmptyString(obj.originKind, `${path}.originKind`))) throw new TypeError(`${path}.originKind`);
  assertNonEmptyString(obj.license, `${path}.license`);
  const platform = assertNonEmptyString(obj.platform, `${path}.platform`) as PlatformKind;
  if (!VALID_PLATFORMS.has(platform)) throw new TypeError(`${path}.platform: invalid "${platform}"`);

  const vp = assertStrictPlainObject(obj.viewport, `${path}.viewport`, new Set(['width', 'height']));
  assertFiniteNumber(vp.width, `${path}.viewport.width`, 200, 7680);
  assertFiniteNumber(vp.height, `${path}.viewport.height`, 200, 4320);
  assertFiniteNumber(obj.scaleFactor, `${path}.scaleFactor`, 0.5, 10);
  if (!VALID_DIRECTIONS.has(String(obj.direction))) throw new TypeError(`${path}.direction`);
  if (!VALID_THEMES.has(String(obj.theme))) throw new TypeError(`${path}.theme`);
  if (!VALID_SCOPES.has(String(obj.annotationScope))) throw new TypeError(`${path}.annotationScope`);
  if (!VALID_FORMATS.has(assertNonEmptyString(obj.snapshotFormat, `${path}.snapshotFormat`))) throw new TypeError(`${path}.snapshotFormat`);
  assertNonEmptyString(obj.snapshotPath, `${path}.snapshotPath`);
  if (obj.screenshotPath !== undefined) assertNonEmptyString(obj.screenshotPath, `${path}.screenshotPath`);
  if (obj.splitLayers !== undefined && typeof obj.splitLayers !== 'boolean') throw new TypeError(`${path}.splitLayers`);
  if (obj.checkPillOptical !== undefined && typeof obj.checkPillOptical !== 'boolean') throw new TypeError(`${path}.checkPillOptical`);
  if (obj.allowBudgetDegraded !== undefined && typeof obj.allowBudgetDegraded !== 'boolean') throw new TypeError(`${path}.allowBudgetDegraded`);
  if (obj.analyzerOptions !== undefined) assertOwnDataTree(obj.analyzerOptions, `${path}.analyzerOptions`);
  if (obj.spacingOptions !== undefined) assertOwnDataTree(obj.spacingOptions, `${path}.spacingOptions`);

  const bindingIds = validateBindings(obj.targetBindings, `${path}.targetBindings`);

  const reqTargets = assertStrictArray(obj.requiredCapturedTargets, `${path}.requiredCapturedTargets`);
  if (reqTargets.length === 0) throw new RangeError(`${path}.requiredCapturedTargets: empty`);
  for (const [i, rawId] of reqTargets.entries()) {
    const tid = assertNonEmptyString(rawId, `${path}.requiredCapturedTargets[${i}]`);
    if (!bindingIds.has(tid)) throw new RangeError(`${path}.requiredCapturedTargets[${i}]: "${tid}" missing`);
  }

  const reqDomains = assertStrictArray(obj.requiredEvaluatedDomains, `${path}.requiredEvaluatedDomains`);
  if (reqDomains.length === 0) throw new RangeError(`${path}.requiredEvaluatedDomains: empty`);
  for (const [i, rawDom] of reqDomains.entries()) {
    if (!VALID_DOMAINS.has(assertNonEmptyString(rawDom, `${path}.requiredEvaluatedDomains[${i}]`))) {
      throw new TypeError(`${path}.requiredEvaluatedDomains[${i}]: invalid domain`);
    }
  }

  const baselineIds = new Set<string>();
  for (const [i, item] of assertStrictArray(obj.baselineExpectedTP, `${path}.baselineExpectedTP`).entries()) {
    const eid = validateExpectedFinding(item, `${path}.baselineExpectedTP[${i}]`, bindingIds);
    if (baselineIds.has(eid)) throw new RangeError(`${path}.baselineExpectedTP[${i}]: duplicate "${eid}"`);
    baselineIds.add(eid);
  }

  for (const [i, item] of assertStrictArray(obj.forbiddenFP, `${path}.forbiddenFP`).entries()) {
    const fp = `${path}.forbiddenFP[${i}]`;
    const f = assertStrictPlainObject(item, fp, FORBIDDEN_KEYS);
    const bid = assertNonEmptyString(f.bindingId, `${fp}.bindingId`);
    if (!bindingIds.has(bid)) throw new RangeError(`${fp}.bindingId: "${bid}" missing`);
    if (f.layerId !== undefined) assertNonEmptyString(f.layerId, `${fp}.layerId`);
    const rules = assertStrictArray(f.rules, `${fp}.rules`);
    if (rules.length === 0) throw new RangeError(`${fp}.rules: empty`);
    for (const [j, rawRule] of rules.entries()) {
      const r = assertNonEmptyString(rawRule, `${fp}.rules[${j}]`);
      if (r !== '*' && !VALID_RULES.has(r as FindingRule)) throw new TypeError(`${fp}.rules[${j}]: unknown "${r}"`);
    }
    assertNonEmptyString(f.reason, `${fp}.reason`);
  }

  for (const [i, item] of assertStrictArray(obj.monitoredGrayZone, `${path}.monitoredGrayZone`).entries()) {
    const gp = `${path}.monitoredGrayZone[${i}]`;
    const g = assertStrictPlainObject(item, gp, GRAY_KEYS);
    assertNonEmptyString(g.id, `${gp}.id`);
    assertNonEmptyString(g.layerId, `${gp}.layerId`);
    if (!VALID_RULES.has(assertNonEmptyString(g.rule, `${gp}.rule`))) throw new TypeError(`${gp}.rule`);
    if (!bindingIds.has(assertNonEmptyString(g.subjectBindingId, `${gp}.subjectBindingId`))) throw new RangeError(`${gp}.subjectBindingId`);
    if (g.anchorBindingId !== undefined && !bindingIds.has(assertNonEmptyString(g.anchorBindingId, `${gp}.anchorBindingId`))) {
      throw new RangeError(`${gp}.anchorBindingId`);
    }
    assertNonEmptyString(g.reason, `${gp}.reason`);
  }

  const neg = assertStrictPlainObject(obj.negativePerturbation, `${path}.negativePerturbation`, PERTURB_KEYS);
  assertNonEmptyString(neg.description, `${path}.negativePerturbation.description`);
  const negOps = assertStrictArray(neg.ops, `${path}.negativePerturbation.ops`);
  if (negOps.length === 0) throw new RangeError(`${path}.negativePerturbation.ops: empty`);
  assertOwnDataTree(negOps, `${path}.negativePerturbation.ops`);

  const inj = assertStrictPlainObject(obj.counterfactualInjection, `${path}.counterfactualInjection`, INJECTION_KEYS);
  assertNonEmptyString(inj.description, `${path}.counterfactualInjection.description`);
  const injOps = assertStrictArray(inj.ops, `${path}.counterfactualInjection.ops`);
  if (injOps.length === 0) throw new RangeError(`${path}.counterfactualInjection.ops: empty`);
  assertOwnDataTree(injOps, `${path}.counterfactualInjection.ops`);
  const preChecks = assertStrictArray(inj.preChecks, `${path}.counterfactualInjection.preChecks`);
  if (preChecks.length === 0) throw new RangeError(`${path}.counterfactualInjection.preChecks: empty`);
  assertOwnDataTree(preChecks, `${path}.counterfactualInjection.preChecks`);
  const direct = assertStrictArray(inj.injectedDirectDefects, `${path}.counterfactualInjection.injectedDirectDefects`);
  if (direct.length === 0) throw new RangeError(`${path}.counterfactualInjection.injectedDirectDefects: empty`);
  for (const [i, d] of direct.entries()) validateExpectedFinding(d, `${path}.counterfactualInjection.injectedDirectDefects[${i}]`, bindingIds);
  for (const [i, c] of assertStrictArray(inj.expectedConcomitantDefects, `${path}.counterfactualInjection.expectedConcomitantDefects`).entries()) {
    validateExpectedFinding(c, `${path}.counterfactualInjection.expectedConcomitantDefects[${i}]`, bindingIds);
  }
  for (const [i, r] of assertStrictArray(inj.removedBaselineDefectIds, `${path}.counterfactualInjection.removedBaselineDefectIds`).entries()) {
    const rid = assertNonEmptyString(r, `${path}.counterfactualInjection.removedBaselineDefectIds[${i}]`);
    if (!baselineIds.has(rid)) throw new RangeError(`${path}.counterfactualInjection.removedBaselineDefectIds[${i}]: "${rid}" missing`);
  }
  for (const [i, p] of assertStrictArray(inj.protectedBenignBindingIds, `${path}.counterfactualInjection.protectedBenignBindingIds`).entries()) {
    const pid = assertNonEmptyString(p, `${path}.counterfactualInjection.protectedBenignBindingIds[${i}]`);
    if (!bindingIds.has(pid)) throw new RangeError(`${path}.counterfactualInjection.protectedBenignBindingIds[${i}]: "${pid}" missing`);
  }

  return obj as unknown as MotherSampleManifest;
}

export interface ParseManifestOptions {
  readonly enforceFullCorpusCoverage?: boolean;
  readonly minClustersPerFamily?: number;
  readonly expectedSplit?: 'dev' | 'holdout';
}

export function parseGroundTruthManifestV2(
  raw: unknown,
  options: ParseManifestOptions = {},
): GroundTruthManifestV2 {
  const root = assertStrictPlainObject(raw, 'manifest', MANIFEST_KEYS);
  if (root.manifestVersion !== 2) {
    throw new TypeError(`manifest.manifestVersion: expected 2, got ${String(root.manifestVersion)}`);
  }
  assertNonEmptyString(root.corpusId, 'manifest.corpusId');
  if (root.split !== undefined && !VALID_SPLITS.has(String(root.split))) {
    throw new TypeError(`manifest.split: invalid "${String(root.split)}"`);
  }
  if (options.expectedSplit !== undefined && root.split !== options.expectedSplit) {
    throw new TypeError(
      `manifest.split: expected "${options.expectedSplit}", got ${String(root.split)}`,
    );
  }
  assertNonEmptyString(root.description, 'manifest.description');
  const rawSamples = assertStrictArray(root.samples, 'manifest.samples');
  if (rawSamples.length === 0) throw new RangeError('manifest.samples: must not be empty');

  const seenSampleIds = new Set<string>();
  const clustersByFamily = new Map<HighRiskFamilyId, Set<string>>();
  let totalGrayZone = 0;
  let totalZoneDenominator = 0;

  for (let i = 0; i < rawSamples.length; i++) {
    const sample = validateMotherSample(rawSamples[i], i);
    if (seenSampleIds.has(sample.sampleId)) {
      throw new RangeError(`manifest.samples[${i}].sampleId: duplicate "${sample.sampleId}"`);
    }
    seenSampleIds.add(sample.sampleId);
    const famSet = clustersByFamily.get(sample.familyId) ?? new Set<string>();
    famSet.add(sample.sourceClusterId);
    clustersByFamily.set(sample.familyId, famSet);

    totalGrayZone += sample.monitoredGrayZone.length;
    totalZoneDenominator +=
      sample.baselineExpectedTP.length +
      sample.forbiddenFP.length +
      sample.counterfactualInjection.injectedDirectDefects.length +
      sample.monitoredGrayZone.length;
  }

  const grayRatio = totalZoneDenominator > 0 ? totalGrayZone / totalZoneDenominator : 0;
  if (grayRatio > MAX_GRAY_ZONE_RATIO + 1e-12) {
    throw new RangeError(
      `manifest: monitoredGrayZone ratio ${(grayRatio * 100).toFixed(2)}% exceeds hard cap ${(MAX_GRAY_ZONE_RATIO * 100).toFixed(1)}%`,
    );
  }

  const minPerFamily = options.minClustersPerFamily ?? (options.enforceFullCorpusCoverage ? 2 : 0);
  if (minPerFamily > 0) {
    for (const fam of HIGH_RISK_FAMILY_IDS) {
      const count = clustersByFamily.get(fam)?.size ?? 0;
      if (count < minPerFamily) {
        throw new RangeError(
          `manifest: family ${fam} has ${count} independent sourceClusterIds (requires >= ${minPerFamily})`,
        );
      }
    }
  }

  return root as unknown as GroundTruthManifestV2;
}

export function loadGroundTruthManifestV2(
  manifestPath: string,
  options: ParseManifestOptions = {},
): GroundTruthManifestV2 {
  const rawText = readFileSync(manifestPath, 'utf8');
  return parseGroundTruthManifestV2(JSON.parse(rawText), options);
}
