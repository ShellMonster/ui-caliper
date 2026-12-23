import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import type { DiffableScanView } from '../../../report/dynamic/diff.js';
import { isRecord, McpInvalidParamsError } from '../protocol.js';

export const MAX_BEFORE_REPORT_BYTES = 32 * 1024 * 1024;

export interface PinnedBeforeReport {
  readonly views: readonly DiffableScanView[];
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

function isPathInsideRoot(candidateReal: string, rootReal: string): boolean {
  const rel = relative(rootReal, candidateReal);
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && rel !== '..');
}

function validateBoxRectLike(rect: unknown, path: string): void {
  if (!isRecord(rect)) {
    throw new McpInvalidParamsError(`${path} must be an object`);
  }
  for (const key of ['left', 'top', 'right', 'bottom', 'width', 'height', 'midX', 'midY'] as const) {
    const val = rect[key];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new McpInvalidParamsError(`${path}.${key} must be a finite number`);
    }
  }
  if ((rect.width as number) < 0 || (rect.height as number) < 0) {
    throw new McpInvalidParamsError(`${path}.width and height must be non-negative`);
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
  if (typeof finding.axis !== 'string' || !finding.axis.trim()) {
    throw new McpInvalidParamsError(`${path}.axis must be a non-empty string`);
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
  if (typeof verdict.rule !== 'string' || !verdict.rule.trim()) {
    throw new McpInvalidParamsError(`${path}.rule must be a non-empty string`);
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
}

function assertNoSymlinkEscapeInPath(
  targetPath: string,
  allowedRealRoot: string,
  label: string,
): string {
  const abs = resolve(targetPath);
  // Walk upward to the deepest existing ancestor, collecting trailing missing segments
  const missingSegments: string[] = [];
  let cursor = abs;
  while (true) {
    try {
      lstatSync(cursor);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new McpInvalidParamsError(
          `Cannot inspect ${label}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      const parent = dirname(cursor);
      if (parent === cursor) break;
      missingSegments.unshift(relative(parent, cursor));
      cursor = parent;
    }
  }

  // Verify every component between allowedRealRoot and `cursor` contains zero symlinks
  const relFromRoot = relative(allowedRealRoot, cursor);
  if (!relFromRoot.startsWith('..') && relFromRoot !== '..') {
    const parts = relFromRoot ? relFromRoot.split(sep).filter(Boolean) : [];
    let walk = allowedRealRoot;
    for (const part of parts) {
      walk = resolve(walk, part);
      const st = lstatSync(walk);
      if (st.isSymbolicLink()) {
        throw new McpInvalidParamsError(
          `${label} traverses symbolic link "${walk}"; refusing symlink path`,
        );
      }
    }
  }

  const realExisting = realpathSync(cursor);
  if (!isPathInsideRoot(realExisting, allowedRealRoot)) {
    throw new McpInvalidParamsError(
      `${label} escapes authorized directory "${allowedRealRoot}"`,
    );
  }
  const effectiveReal = missingSegments.length > 0 ? resolve(realExisting, ...missingSegments) : realExisting;
  if (!isPathInsideRoot(effectiveReal, allowedRealRoot)) {
    throw new McpInvalidParamsError(
      `${label} escapes authorized directory "${allowedRealRoot}"`,
    );
  }
  return effectiveReal;
}

function assertFullReportViews(parsed: unknown): readonly DiffableScanView[] {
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

  return parsed as DiffableScanView[];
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
  const resolvedPath = resolve(rawPath);
  const effectiveRoot = resolve(options.allowedRootDir ?? process.cwd());

  let allowedReal: string;
  try {
    allowedReal = realpathSync(effectiveRoot);
  } catch (err) {
    throw new McpInvalidParamsError(
      `Authorized root directory "${effectiveRoot}" is not accessible: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // Reject symlinks and non-regular files (including mkfifo named pipes) BEFORE openSync
  let linkStat;
  try {
    linkStat = lstatSync(resolvedPath);
  } catch (err) {
    throw new McpInvalidParamsError(
      `Cannot access beforeReportJsonPath "${rawPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (linkStat.isSymbolicLink()) {
    throw new McpInvalidParamsError(
      `Symbolic links are not allowed for beforeReportJsonPath: "${rawPath}"`,
    );
  }
  if (!linkStat.isFile()) {
    throw new McpInvalidParamsError(
      `beforeReportJsonPath must be a regular file (rejected non-regular file/FIFO/directory): "${rawPath}"`,
    );
  }

  const realPath = assertNoSymlinkEscapeInPath(resolvedPath, allowedReal, 'beforeReportJsonPath');

  const noFollowFlag = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0;
  const nonBlockFlag = typeof fsConstants.O_NONBLOCK === 'number' ? fsConstants.O_NONBLOCK : 0;
  let fd: number;
  try {
    fd = openSync(realPath, fsConstants.O_RDONLY | noFollowFlag | nonBlockFlag);
  } catch (err) {
    throw new McpInvalidParamsError(
      `Cannot open beforeReportJsonPath "${rawPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile()) {
      throw new McpInvalidParamsError(
        `beforeReportJsonPath must be a regular file: "${rawPath}"`,
      );
    }
    if (stat.size > BigInt(maxBytes)) {
      throw new McpInvalidParamsError(
        `beforeReportJsonPath size (${stat.size.toString()} bytes) exceeds limit (${maxBytes} bytes)`,
      );
    }

    const chunks: Buffer[] = [];
    const buf = Buffer.allocUnsafe(64 * 1024);
    let totalBytes = 0;
    while (true) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      totalBytes += n;
      if (totalBytes > maxBytes) {
        throw new McpInvalidParamsError(
          `beforeReportJsonPath exceeded maximum size (${maxBytes} bytes) during read`,
        );
      }
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }

    const rawText = Buffer.concat(chunks, totalBytes).toString('utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      throw new McpInvalidParamsError(
        `beforeReportJsonPath contains invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const views = assertFullReportViews(parsed);
    return {
      views,
      originalPath: resolvedPath,
      realPath,
      dev: stat.dev,
      ino: stat.ino,
      byteLength: totalBytes,
    };
  } finally {
    closeSync(fd);
  }
}

function checkCandidateOutputPath(
  candidatePath: string,
  baseline: PinnedBeforeReport,
  label: string,
): void {
  if (candidatePath === baseline.originalPath || candidatePath === baseline.realPath) {
    throw new McpInvalidParamsError(
      `${label} would overwrite beforeReportJsonPath; choose a separate output directory`,
    );
  }

  let lstat;
  try {
    lstat = lstatSync(candidatePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      // Also check whether the parent directory is a symlink pointing to baseline's directory
      try {
        const parentReal = realpathSync(dirname(candidatePath));
        const resolvedViaParent = resolve(parentReal, relative(dirname(candidatePath), candidatePath));
        if (resolvedViaParent === baseline.realPath || resolvedViaParent === baseline.originalPath) {
          throw new McpInvalidParamsError(
            `${label} resolves through directory alias to beforeReportJsonPath`,
          );
        }
      } catch (innerErr) {
        if (innerErr instanceof McpInvalidParamsError) throw innerErr;
      }
      return;
    }
    throw new McpInvalidParamsError(
      `Cannot inspect ${label}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (lstat.isSymbolicLink()) {
    throw new McpInvalidParamsError(
      `${label} is a symbolic link; refusing to write report through symlink`,
    );
  }
  if (!lstat.isFile()) {
    throw new McpInvalidParamsError(`${label} exists and is not a regular file`);
  }

  const targetReal = realpathSync(candidatePath);
  if (targetReal === baseline.realPath || targetReal === baseline.originalPath) {
    throw new McpInvalidParamsError(
      `${label} resolves to beforeReportJsonPath; choose a separate output directory`,
    );
  }

  const targetStat = statSync(candidatePath, { bigint: true });
  if (targetStat.dev === baseline.dev && targetStat.ino === baseline.ino) {
    throw new McpInvalidParamsError(
      `${label} shares the same inode as beforeReportJsonPath (hardlink/alias conflict)`,
    );
  }
}

function checkOutputSubdirectory(
  dirPath: string,
  allowedReal: string,
  label: string,
): void {
  assertNoSymlinkEscapeInPath(dirPath, allowedReal, label);
  let st;
  try {
    st = lstatSync(dirPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw new McpInvalidParamsError(
      `Cannot inspect ${label}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (st.isSymbolicLink()) {
    throw new McpInvalidParamsError(
      `${label} is a symbolic link; refusing to write artifacts through symlink`,
    );
  }
  if (!st.isDirectory()) {
    throw new McpInvalidParamsError(`${label} exists and is not a directory`);
  }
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
  const resolvedOut = resolve(outDir);
  const effectiveRoot = resolve(options.allowedRootDir ?? process.cwd());
  const allowedReal = realpathSync(effectiveRoot);

  // Reject symlink traversal at ANY ancestor component (even when leaf `outDir` does not exist yet!)
  const effectiveOutReal = assertNoSymlinkEscapeInPath(resolvedOut, allowedReal, 'scan.outDir');

  let outDirStat;
  try {
    outDirStat = lstatSync(resolvedOut);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new McpInvalidParamsError(
        `Cannot inspect scan.outDir "${outDir}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  if (outDirStat) {
    if (outDirStat.isSymbolicLink()) {
      throw new McpInvalidParamsError(
        `scan.outDir "${outDir}" is a symbolic link; refusing to write through symlink`,
      );
    }
    if (!outDirStat.isDirectory()) {
      throw new McpInvalidParamsError(`scan.outDir "${outDir}" exists and is not a directory`);
    }
  }

  checkCandidateOutputPath(resolve(effectiveOutReal, 'report.json'), baseline, 'scan.outDir/report.json');
  checkCandidateOutputPath(resolve(effectiveOutReal, 'report.html'), baseline, 'scan.outDir/report.html');
  checkOutputSubdirectory(resolve(effectiveOutReal, 'screenshots'), allowedReal, 'scan.outDir/screenshots');
  checkOutputSubdirectory(
    resolve(effectiveOutReal, 'screenshots', 'crops'),
    allowedReal,
    'scan.outDir/screenshots/crops',
  );
}
