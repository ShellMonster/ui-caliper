import { validateBoxRect } from '../../../core/geometry.js';
import { RULE_CATALOG, type FindingRule } from '../../../core/rule-catalog.js';
import { isValidTypographyRole, MAX_TYPOGRAPHY_SAMPLES } from '../../../core/typography-roles.js';
import type { BoxRect } from '../../../core/types/bounds.js';
import type { ScanView } from '../../../core/types/scan.js';
import {
  assertOutputDirSafeFromBaselineSync,
  readBoundedRegularFileInRootSync,
} from '../../../runtime/safe-fs.js';
import { isRecord, McpInvalidParamsError } from '../protocol.js';

const EXTRA_ALLOWED_AXES_BY_RULE: Readonly<Record<string, readonly string[]>> = {
  'content-clipped-or-overflow': ['optical'],
  'form-label-control-misalign': ['y', 'x'],
  'popover-anchor-misalign': ['y'],
};

function isAllowedAxisForRule(rule: FindingRule, axis: string): boolean {
  const descriptor = RULE_CATALOG[rule];
  if (!descriptor) return false;
  if (descriptor.axis === axis) return true;
  const extras = EXTRA_ALLOWED_AXES_BY_RULE[rule];
  return Boolean(extras && extras.includes(axis));
}

export const MAX_BEFORE_REPORT_BYTES = 32 * 1024 * 1024;

export interface PinnedBeforeReport {
  readonly views: readonly ScanView[];
  readonly originalPath: string;
  readonly realPath: string;
  readonly dev: bigint;
  readonly ino: bigint;
  readonly byteLength: number;
}

export interface ReadBeforeReportOptions {
  /** Authorized directory boundary (defaults to `process.cwd()`); paths or symlinks escaping it are rejected. */
  readonly allowedRootDir?: string;
  /** Maximum readable file size in bytes (default & ceiling: 32 MiB). */
  readonly maxBytes?: number;
}

function withInvalidParams<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof McpInvalidParamsError) throw err;
    throw new McpInvalidParamsError(err instanceof Error ? err.message : String(err));
  }
}

function validateBoxRectLike(rect: unknown, path: string): void {
  if (!isRecord(rect)) {
    throw new McpInvalidParamsError(`${path} must be an object`);
  }
  try {
    validateBoxRect(path, rect as unknown as BoxRect);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new McpInvalidParamsError(
      msg.replace(`${path} width and height `, `${path}.width and height `),
    );
  }
}

function validateOptionalBoxRects(
  obj: Record<string, unknown>,
  path: string,
  keys: readonly string[],
): void {
  for (const key of keys) {
    if (obj[key] !== undefined) {
      validateBoxRectLike(obj[key], `${path}.${key}`);
    }
  }
}

function validateAtomLike(atom: unknown, path: string): void {
  if (!isRecord(atom)) {
    throw new McpInvalidParamsError(`${path} must be an object`);
  }
  if (typeof atom.selector !== 'string' || !atom.selector.trim()) {
    throw new McpInvalidParamsError(`${path}.selector must be a non-empty string`);
  }
  if (typeof atom.id !== 'string' || !atom.id.trim()) {
    throw new McpInvalidParamsError(`${path}.id must be a non-empty string`);
  }
  if (typeof atom.kind !== 'string' || !atom.kind.trim()) {
    throw new McpInvalidParamsError(`${path}.kind must be a non-empty string`);
  }
  validateBoxRectLike(atom.rect, `${path}.rect`);
  validateOptionalBoxRects(atom, path, ['visibleRect', 'visualRect', 'hitRect']);
}

function validateFindingEntry(finding: unknown, path: string): void {
  if (!isRecord(finding)) {
    throw new McpInvalidParamsError(`${path} must be a valid finding object`);
  }
  if (typeof finding.id !== 'string' || !finding.id.trim()) {
    throw new McpInvalidParamsError(`${path}.id must be a non-empty string`);
  }
  if (typeof finding.rule !== 'string' || !finding.rule.trim()) {
    throw new McpInvalidParamsError(`${path}.rule must be a non-empty string`);
  }
  if (!Object.prototype.hasOwnProperty.call(RULE_CATALOG, finding.rule)) {
    throw new McpInvalidParamsError(
      `${path}.rule "${finding.rule}" is not a valid L0 finding rule`,
    );
  }
  if (typeof finding.axis !== 'string' || !finding.axis.trim()) {
    throw new McpInvalidParamsError(`${path}.axis must be a non-empty string`);
  }
  if (!isAllowedAxisForRule(finding.rule as FindingRule, finding.axis)) {
    throw new McpInvalidParamsError(
      `${path}.axis "${finding.axis}" is not valid for rule "${finding.rule}"`,
    );
  }
  if (finding.severity !== 'error' && finding.severity !== 'warn') {
    throw new McpInvalidParamsError(`${path}.severity must be "error" or "warn"`);
  }
  if (
    finding.deltaPx !== null &&
    (typeof finding.deltaPx !== 'number' || !Number.isFinite(finding.deltaPx))
  ) {
    throw new McpInvalidParamsError(`${path}.deltaPx must be a finite number or null`);
  }
  if (typeof finding.message !== 'string') {
    throw new McpInvalidParamsError(`${path}.message must be a string`);
  }
  validateAtomLike(finding.subject, `${path}.subject`);
  validateAtomLike(finding.anchor, `${path}.anchor`);
}

function validateDecisionEntry(decision: unknown, path: string): void {
  if (!isRecord(decision)) {
    throw new McpInvalidParamsError(`${path} must be a valid AtomDecision object`);
  }
  if (typeof decision.atomId !== 'string' || !decision.atomId.trim()) {
    throw new McpInvalidParamsError(`${path}.atomId must be a non-empty string`);
  }
  if (typeof decision.selector !== 'string' || !decision.selector.trim()) {
    throw new McpInvalidParamsError(`${path}.selector must be a non-empty string`);
  }
  if (typeof decision.kind !== 'string' || !decision.kind.trim()) {
    throw new McpInvalidParamsError(`${path}.kind must be a non-empty string`);
  }
  if (typeof decision.label !== 'string') {
    throw new McpInvalidParamsError(`${path}.label must be a string`);
  }
  validateBoxRectLike(decision.rect, `${path}.rect`);
  validateOptionalBoxRects(decision, path, ['visibleRect', 'visualRect', 'hitRect']);
}

function validateProbeVerdictEntry(verdict: unknown, path: string): void {
  if (!isRecord(verdict)) {
    throw new McpInvalidParamsError(`${path} must be a valid ProbeVerdict object`);
  }
  if (!isRecord(verdict.subject)) {
    throw new McpInvalidParamsError(`${path}.subject must be an object`);
  }
  if (typeof verdict.subject.id !== 'string' || !verdict.subject.id.trim()) {
    throw new McpInvalidParamsError(`${path}.subject.id must be a non-empty string`);
  }
  if (typeof verdict.subject.scope !== 'string' || !verdict.subject.scope.trim()) {
    throw new McpInvalidParamsError(`${path}.subject.scope must be a non-empty string`);
  }
  if (typeof verdict.subject.selector !== 'string' || !verdict.subject.selector.trim()) {
    throw new McpInvalidParamsError(`${path}.subject.selector must be a non-empty string`);
  }
  validateBoxRectLike(verdict.subject.rect, `${path}.subject.rect`);
  validateOptionalBoxRects(verdict.subject, `${path}.subject`, ['visibleRect']);
  if (typeof verdict.rule !== 'string' || !verdict.rule.trim()) {
    throw new McpInvalidParamsError(`${path}.rule must be a non-empty string`);
  }
  if (!Object.prototype.hasOwnProperty.call(RULE_CATALOG, verdict.rule)) {
    throw new McpInvalidParamsError(
      `${path}.rule "${verdict.rule}" is not a valid L0 finding rule`,
    );
  }
  if (verdict.state !== 'passed' && verdict.state !== 'failed' && verdict.state !== 'unverified') {
    throw new McpInvalidParamsError(`${path}.state must be passed, failed, or unverified`);
  }
}

function validateProvenance(prov: unknown, path: string): void {
  if (!isRecord(prov)) {
    throw new McpInvalidParamsError(`${path} must be an object`);
  }
  if (typeof prov.reportSchemaVersion !== 'number' || !Number.isInteger(prov.reportSchemaVersion)) {
    throw new McpInvalidParamsError(`${path}.reportSchemaVersion must be an integer`);
  }
  if (typeof prov.configurationKey !== 'string' || !prov.configurationKey.trim()) {
    throw new McpInvalidParamsError(`${path}.configurationKey must be a non-empty string`);
  }
  if (typeof prov.detectorVersion !== 'string' || !prov.detectorVersion.trim()) {
    throw new McpInvalidParamsError(`${path}.detectorVersion must be a non-empty string`);
  }
  if (typeof prov.planKey !== 'string' || !prov.planKey.trim()) {
    throw new McpInvalidParamsError(`${path}.planKey must be a non-empty string`);
  }
  if (typeof prov.planned !== 'number' || !Number.isInteger(prov.planned) || prov.planned < 1) {
    throw new McpInvalidParamsError(`${path}.planned must be a positive integer`);
  }
  if (typeof prov.ordinal !== 'number' || !Number.isInteger(prov.ordinal) || prov.ordinal < 0) {
    throw new McpInvalidParamsError(`${path}.ordinal must be a non-negative integer`);
  }
  if (typeof prov.complete !== 'boolean') {
    throw new McpInvalidParamsError(`${path}.complete must be a boolean`);
  }
  if (!isRecord(prov.key)) {
    throw new McpInvalidParamsError(`${path}.key must be an object`);
  }
  const k = prov.key;
  if (typeof k.ordinal !== 'number' || !Number.isInteger(k.ordinal) || k.ordinal < 0) {
    throw new McpInvalidParamsError(`${path}.key.ordinal must be a non-negative integer`);
  }
  if (typeof k.requested !== 'string' || typeof k.effective !== 'string') {
    throw new McpInvalidParamsError(`${path}.key.requested and effective must be strings`);
  }
  if (typeof k.platform !== 'string' || typeof k.profile !== 'string') {
    throw new McpInvalidParamsError(`${path}.key.platform and profile must be strings`);
  }
  if (
    typeof k.width !== 'number' ||
    !Number.isFinite(k.width) ||
    typeof k.height !== 'number' ||
    !Number.isFinite(k.height)
  ) {
    throw new McpInvalidParamsError(`${path}.key.width and height must be finite numbers`);
  }
  if (typeof k.scheme !== 'string' || typeof k.motion !== 'string') {
    throw new McpInvalidParamsError(`${path}.key.scheme and motion must be strings`);
  }
  if (
    typeof k.step !== 'number' ||
    !Number.isInteger(k.step) ||
    typeof k.fold !== 'number' ||
    !Number.isInteger(k.fold)
  ) {
    throw new McpInvalidParamsError(`${path}.key.step and fold must be integers`);
  }
  if (
    typeof k.scrollX !== 'number' ||
    !Number.isFinite(k.scrollX) ||
    typeof k.scrollY !== 'number' ||
    !Number.isFinite(k.scrollY)
  ) {
    throw new McpInvalidParamsError(`${path}.key.scrollX and scrollY must be finite numbers`);
  }
  if (!Array.isArray(k.layerPath) || !k.layerPath.every((s) => typeof s === 'string')) {
    throw new McpInvalidParamsError(`${path}.key.layerPath must be a string array`);
  }
  if (
    prov.urlFingerprint !== undefined &&
    (typeof prov.urlFingerprint !== 'string' || !prov.urlFingerprint.trim())
  ) {
    throw new McpInvalidParamsError(`${path}.urlFingerprint must be a non-empty string`);
  }
  if (
    prov.sessionFingerprint !== undefined &&
    (typeof prov.sessionFingerprint !== 'string' || !prov.sessionFingerprint.trim())
  ) {
    throw new McpInvalidParamsError(`${path}.sessionFingerprint must be a non-empty string`);
  }
}

function validateCoverage(cov: unknown, path: string): void {
  if (!isRecord(cov)) {
    throw new McpInvalidParamsError(`${path} must be an object`);
  }
  if (!isRecord(cov.atoms)) {
    throw new McpInvalidParamsError(`${path}.atoms must be an object`);
  }
  if (!isRecord(cov.geometry)) {
    throw new McpInvalidParamsError(`${path}.geometry must be an object`);
  }
  if (!isRecord(cov.safeArea)) {
    throw new McpInvalidParamsError(`${path}.safeArea must be an object`);
  }
  if (!isRecord(cov.optical)) {
    throw new McpInvalidParamsError(`${path}.optical must be an object`);
  }
  if (
    cov.optical.probedOpticalAtomIds !== undefined &&
    (!Array.isArray(cov.optical.probedOpticalAtomIds) ||
      !cov.optical.probedOpticalAtomIds.every((id) => typeof id === 'string'))
  ) {
    throw new McpInvalidParamsError(`${path}.optical.probedOpticalAtomIds must be a string array`);
  }
  if (
    cov.optical.contrastPassedAtomIds !== undefined &&
    (!Array.isArray(cov.optical.contrastPassedAtomIds) ||
      !cov.optical.contrastPassedAtomIds.every((id) => typeof id === 'string'))
  ) {
    throw new McpInvalidParamsError(`${path}.optical.contrastPassedAtomIds must be a string array`);
  }
  if (cov.typography !== undefined) {
    if (!isRecord(cov.typography)) {
      throw new McpInvalidParamsError(`${path}.typography must be an object`);
    }
    if (cov.typography.state !== 'measured' && cov.typography.state !== 'not-run') {
      throw new McpInvalidParamsError(`${path}.typography.state must be "measured" or "not-run"`);
    }
    if (
      cov.typography.disabledReason !== undefined &&
      cov.typography.disabledReason !== 'missing-typography-telemetry' &&
      cov.typography.disabledReason !== 'no-visible-text'
    ) {
      throw new McpInvalidParamsError(`${path}.typography.disabledReason is invalid`);
    }
    if (
      typeof cov.typography.samplesCollected !== 'number' ||
      !Number.isInteger(cov.typography.samplesCollected) ||
      cov.typography.samplesCollected < 0 ||
      cov.typography.samplesCollected > MAX_TYPOGRAPHY_SAMPLES ||
      typeof cov.typography.samplesRetained !== 'number' ||
      !Number.isInteger(cov.typography.samplesRetained) ||
      cov.typography.samplesRetained < 0 ||
      cov.typography.samplesRetained > cov.typography.samplesCollected
    ) {
      throw new McpInvalidParamsError(
        `${path}.typography sample counts must be finite integers with 0 <= samplesRetained <= samplesCollected <= ${MAX_TYPOGRAPHY_SAMPLES}`,
      );
    }
    if (typeof cov.typography.truncated !== 'boolean') {
      throw new McpInvalidParamsError(`${path}.typography.truncated must be a boolean`);
    }
    if (
      !Array.isArray(cov.typography.rolesCovered) ||
      !cov.typography.rolesCovered.every((role) => isValidTypographyRole(role))
    ) {
      throw new McpInvalidParamsError(
        `${path}.typography.rolesCovered must be an array of valid TypographySemanticRole values`,
      );
    }
  }
}

function assertFullReportViews(parsed: unknown): readonly ScanView[] {
  if (!Array.isArray(parsed)) {
    if (isRecord(parsed) && ('views' in parsed || 'truncated' in parsed || 'findings' in parsed)) {
      throw new McpInvalidParamsError(
        'beforeReportJsonPath must contain a full report.json view array, not a compact summary or paginated payload',
      );
    }
    throw new McpInvalidParamsError(
      'beforeReportJsonPath must contain a JSON array of full ScanView objects',
    );
  }

  if (parsed.length === 0) {
    throw new McpInvalidParamsError('beforeReportJsonPath view array cannot be empty');
  }

  for (let i = 0; i < parsed.length; i++) {
    const view = parsed[i];
    if (!isRecord(view)) {
      throw new McpInvalidParamsError(`beforeReport[${i}] must be a ScanView object`);
    }
    if (view.truncated === true || typeof view.nextFindingOffset === 'number') {
      throw new McpInvalidParamsError(
        `beforeReport[${i}] appears to be a paginated summary, not a complete ScanView`,
      );
    }
    if (typeof view.url !== 'string' || !view.url.trim()) {
      throw new McpInvalidParamsError(`beforeReport[${i}].url must be a non-empty string`);
    }
    if (
      !isRecord(view.viewport) ||
      typeof view.viewport.width !== 'number' ||
      !Number.isFinite(view.viewport.width) ||
      view.viewport.width <= 0 ||
      typeof view.viewport.height !== 'number' ||
      !Number.isFinite(view.viewport.height) ||
      view.viewport.height <= 0
    ) {
      throw new McpInvalidParamsError(`beforeReport[${i}].viewport must have positive finite width and height`);
    }
    if (!isRecord(view.analysis)) {
      throw new McpInvalidParamsError(
        `beforeReport[${i}].analysis is required (summary-only payloads without full analysis are rejected)`,
      );
    }
    if (
      !Array.isArray(view.analysis.findings) ||
      !Array.isArray(view.analysis.decisions) ||
      !isRecord(view.analysis.viewport) ||
      typeof view.analysis.viewport.width !== 'number' ||
      !Number.isFinite(view.analysis.viewport.width) ||
      view.analysis.viewport.width <= 0 ||
      typeof view.analysis.viewport.height !== 'number' ||
      !Number.isFinite(view.analysis.viewport.height) ||
      view.analysis.viewport.height <= 0 ||
      !isRecord(view.analysis.metrics) ||
      !isRecord(view.analysis.perf)
    ) {
      throw new McpInvalidParamsError(
        `beforeReport[${i}].analysis must include complete findings, decisions, positive viewport, metrics, and perf`,
      );
    }
    const m = view.analysis.metrics;
    const p = view.analysis.perf;
    if (
      typeof m.totalAtoms !== 'number' ||
      !Number.isInteger(m.totalAtoms) ||
      m.totalAtoms < 0 ||
      typeof m.findingCount !== 'number' ||
      !Number.isInteger(m.findingCount) ||
      m.findingCount < 0 ||
      m.findingCount !== view.analysis.findings.length ||
      typeof m.gridScore !== 'number' ||
      !Number.isFinite(m.gridScore) ||
      m.gridScore < 0 ||
      m.gridScore > 100
    ) {
      throw new McpInvalidParamsError(
        `beforeReport[${i}].analysis.metrics must include valid integer totalAtoms, findingCount matching findings.length, and gridScore in [0, 100]`,
      );
    }
    if (
      typeof p.atomsExtracted !== 'number' ||
      !Number.isInteger(p.atomsExtracted) ||
      p.atomsExtracted < 0 ||
      typeof p.analysisTimeMs !== 'number' ||
      !Number.isFinite(p.analysisTimeMs) ||
      p.analysisTimeMs < 0
    ) {
      throw new McpInvalidParamsError(
        `beforeReport[${i}].analysis.perf must include valid numeric atomsExtracted and analysisTimeMs`,
      );
    }
    for (let j = 0; j < view.analysis.findings.length; j++) {
      validateFindingEntry(view.analysis.findings[j], `beforeReport[${i}].analysis.findings[${j}]`);
    }
    for (let j = 0; j < view.analysis.decisions.length; j++) {
      validateDecisionEntry(view.analysis.decisions[j], `beforeReport[${i}].analysis.decisions[${j}]`);
    }
    if (view.probeVerdicts !== undefined) {
      if (!Array.isArray(view.probeVerdicts)) {
        throw new McpInvalidParamsError(`beforeReport[${i}].probeVerdicts must be an array`);
      }
      for (let j = 0; j < view.probeVerdicts.length; j++) {
        validateProbeVerdictEntry(view.probeVerdicts[j], `beforeReport[${i}].probeVerdicts[${j}]`);
      }
    }
    if (view.analysis.coverage !== undefined) {
      validateCoverage(view.analysis.coverage, `beforeReport[${i}].analysis.coverage`);
    }
    if (view.layerAttempts !== undefined) {
      if (
        !Array.isArray(view.layerAttempts) ||
        !view.layerAttempts.every((a) => isRecord(a) && typeof a.status === 'string')
      ) {
        throw new McpInvalidParamsError(
          `beforeReport[${i}].layerAttempts must be an array of attempt objects`,
        );
      }
    }
    if (view.imageErrors !== undefined) {
      if (
        !Array.isArray(view.imageErrors) ||
        !view.imageErrors.every((e) => typeof e === 'string')
      ) {
        throw new McpInvalidParamsError(`beforeReport[${i}].imageErrors must be a string array`);
      }
    }
    if (view.provenance !== undefined) {
      validateProvenance(view.provenance, `beforeReport[${i}].provenance`);
    }
  }

  return parsed as ScanView[];
}

/**
 * Safely reads a local regular-file `report.json` baseline via a non-blocking, pinned file descriptor:
 * - Confines access to `options.allowedRootDir ?? process.cwd()`.
 * - Rejects symlinks, FIFOs/named pipes (without hanging via lstat + O_NONBLOCK | O_NOFOLLOW),
 *   directories, devices, and files escaping the authorized root.
 * - Enforces <= 32 MiB byte cap on both fstat and streaming read.
 * - Strictly validates every ScanView, finding, decision, and probeVerdict BEFORE any scan launches.
 * - Never reads embedded file paths (`screenshotPath`, `cropScreenshotPath`) from the JSON.
 */
export function readBeforeReportFile(
  rawPath: string,
  options: ReadBeforeReportOptions = {},
): PinnedBeforeReport {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw new McpInvalidParamsError('beforeReportJsonPath must be a non-empty string');
  }
  const maxBytes = Math.max(
    1024,
    Math.min(MAX_BEFORE_REPORT_BYTES, Math.floor(options.maxBytes ?? MAX_BEFORE_REPORT_BYTES)),
  );
  const loaded = withInvalidParams(() =>
    readBoundedRegularFileInRootSync(rawPath, {
      allowedRootDir: options.allowedRootDir ?? process.cwd(),
      maxBytes,
      label: 'beforeReportJsonPath',
    }),
  );

  let parsed: unknown;
  try {
    parsed = JSON.parse(loaded.buffer.toString('utf8'));
  } catch (err) {
    throw new McpInvalidParamsError(
      `beforeReportJsonPath contains invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const views = assertFullReportViews(parsed);
  return {
    views,
    originalPath: loaded.originalPath,
    realPath: loaded.realPath,
    dev: loaded.dev,
    ino: loaded.ino,
    byteLength: loaded.byteLength,
  };
}

/**
 * Prevents the fresh scan's `outDir` (or symlinks / hardlinks inside it, including `screenshots/`
 * and `screenshots/crops/`) from overwriting the pinned input baseline or escaping the authorized root.
 */
export function assertOutputDoesNotOverwriteBaseline(
  outDir: string | undefined,
  baseline: PinnedBeforeReport,
  options: { readonly allowedRootDir?: string } = {},
): void {
  if (!outDir) return;
  withInvalidParams(() =>
    assertOutputDirSafeFromBaselineSync(
      outDir,
      baseline,
      options.allowedRootDir ?? process.cwd(),
      'beforeReportJsonPath',
    ),
  );
}
