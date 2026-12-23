import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  analyzeCrossViewConsistency,
} from '../../core/advisories/consistency.js';
import type {
  CrossViewConsistencyOptions,
  CrossViewConsistencyResult,
  CrossViewObservation,
} from '../../core/advisories/types.js';
import { normalizeReportLang } from '../../core/i18n.js';
import type { ReportLang } from '../../core/types/base.js';
import { escapeHtml } from '../../report/html/escape.js';
import {
  projectConsistencySummary,
  renderConsistencyHtmlSection,
} from '../../report/standards/consistency.js';
import {
  protectNativeInputs,
  type ProtectedInput,
} from '../../runtime/report-writer.js';
import { parseBoundedNumber, parseCliNumber, parseLanguage } from '../request-schema.js';

const MAX_REPORT_JSON_BYTES = 32 * 1024 * 1024;
const READ_CHUNK_BYTES = 64 * 1024;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

async function readProtectedReportJson(
  rawPath: string,
): Promise<{ readonly parsed: unknown; readonly protectedInput: ProtectedInput }> {
  const absPath = resolve(rawPath);
  const linkInfo = await lstat(absPath);
  if (linkInfo.isSymbolicLink()) {
    throw new RangeError(`Refusing symlink input for caliper consistency: "${rawPath}"`);
  }
  if (!linkInfo.isFile()) {
    throw new RangeError(`Input for caliper consistency must be a regular file: "${rawPath}"`);
  }

  const openFlags =
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const handle = await open(absPath, openFlags);
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile()) {
      throw new RangeError(`Input is not a regular file: "${rawPath}"`);
    }
    if (info.size > BigInt(MAX_REPORT_JSON_BYTES)) {
      throw new RangeError(
        `Input "${rawPath}" exceeds maximum allowed size (${MAX_REPORT_JSON_BYTES} bytes)`,
      );
    }

    const chunks: Buffer[] = [];
    let total = 0;
    const scratch = Buffer.allocUnsafe(READ_CHUNK_BYTES);
    while (true) {
      const toRead = Math.min(READ_CHUNK_BYTES, MAX_REPORT_JSON_BYTES - total + 1);
      const { bytesRead } = await handle.read(scratch, 0, toRead, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > MAX_REPORT_JSON_BYTES) {
        throw new RangeError(
          `Input "${rawPath}" exceeded maximum allowed size (${MAX_REPORT_JSON_BYTES} bytes)`,
        );
      }
      chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
    }

    const text = Buffer.concat(chunks, total).toString('utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      throw new SyntaxError(
        `Invalid JSON in "${rawPath}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const canonicalPath = await realpath(absPath);
    return {
      parsed,
      protectedInput: {
        path: absPath,
        canonicalPath,
        dev: info.dev,
        ino: info.ino,
      },
    };
  } finally {
    await handle.close();
  }
}

function isObservationLike(value: unknown): value is CrossViewObservation {
  if (!isRecord(value)) return false;
  return (
    typeof value.viewId === 'string' &&
    typeof value.pageKey === 'string' &&
    typeof value.surfaceKey === 'string' &&
    typeof value.platform === 'string' &&
    typeof value.viewportWidth === 'number' &&
    Number.isFinite(value.viewportWidth) &&
    typeof value.direction === 'string' &&
    typeof value.archetype === 'string' &&
    typeof value.logicalSlot === 'string'
  );
}

function extractObservationsFromReport(parsed: unknown, sourceLabel: string): CrossViewObservation[] {
  const out: CrossViewObservation[] = [];

  if (isRecord(parsed) && Array.isArray(parsed.observations)) {
    for (const item of parsed.observations) {
      if (isObservationLike(item)) out.push(item);
    }
    return out;
  }

  if (!Array.isArray(parsed)) {
    throw new TypeError(
      `caliper consistency input "${sourceLabel}" must be a report.json view array or { observations: [...] }`,
    );
  }

  for (const entry of parsed) {
    if (isObservationLike(entry)) {
      out.push(entry);
      continue;
    }
    if (isRecord(entry) && Array.isArray(entry.consistencyObservations)) {
      for (const obs of entry.consistencyObservations) {
        if (isObservationLike(obs)) out.push(obs);
      }
    }
  }
  return out;
}

function buildConsistencyHtmlDocument(
  result: CrossViewConsistencyResult,
  lang: ReportLang,
): string {
  const title =
    lang === 'zh'
      ? 'UI Caliper 跨视图一致性分析报告'
      : 'UI Caliper Cross-View Consistency Report';
  const body = renderConsistencyHtmlSection(result, lang);
  return `<!DOCTYPE html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 24px; color: #111827; background: #f9fafb; }
  h1, h3 { margin: 0 0 12px; }
  section { background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; }
  table { border-collapse: collapse; width: 100%; margin-top: 12px; }
  th, td { border: 1px solid #e5e7eb; padding: 6px 10px; text-align: left; font-size: 13px; }
  th { background: #f3f4f6; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
${body}
</body>
</html>
`;
}

async function writeProtectedTextFile(
  targetPath: string,
  content: string,
  checkOutputPath: Awaited<ReturnType<typeof protectNativeInputs>>,
): Promise<void> {
  const noFollow = constants.O_NOFOLLOW ?? 0;
  let existing = false;
  let handle;
  try {
    handle = await open(
      targetPath,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow,
      0o666,
    );
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    handle = await open(targetPath, constants.O_WRONLY | constants.O_NONBLOCK | noFollow);
    existing = true;
  }
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile()) throw new Error(`Output "${targetPath}" is not a regular file`);
    await checkOutputPath(targetPath, info);
    if (existing) await handle.truncate(0);
    await writeFile(handle, content, 'utf8');
  } finally {
    await handle.close();
  }
}

/**
 * CLI handler for:
 *   `caliper consistency <report1.json> [report2.json ...] [--out <dir>] [--lang zh|en] [--json]`
 */
export async function runConsistencySubcommand(rest: readonly string[]): Promise<void> {
  const inputPaths: string[] = [];
  let outDir: string | undefined;
  let lang: ReportLang = 'zh';
  let asJson = false;
  let minTemplates: number | undefined;
  let minConsensusRatio: number | undefined;
  let alpha: number | undefined;
  let minDistinctPages: number | undefined;

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const consumeValue = (flag: string): string => {
      const next = rest[i + 1];
      if (next === undefined || !next.trim() || next.startsWith('-')) {
        throw new RangeError(`Missing value for ${flag}`);
      }
      i++;
      return next;
    };

    if (arg === '--out') {
      outDir = consumeValue(arg);
    } else if (arg === '--lang') {
      lang = normalizeReportLang(parseLanguage(consumeValue(arg).toLowerCase(), 'lang'));
    } else if (arg === '--min-templates') {
      minTemplates = parseBoundedNumber(parseCliNumber(consumeValue(arg)), 'minTemplates', 2, 1000, true);
    } else if (arg === '--min-consensus') {
      minConsensusRatio = parseBoundedNumber(
        parseCliNumber(consumeValue(arg)),
        'minConsensusRatio',
        0.501,
        0.9999,
      );
    } else if (arg === '--alpha') {
      alpha = parseBoundedNumber(parseCliNumber(consumeValue(arg)), 'alpha', 0.0001, 1);
    } else if (arg === '--min-distinct-pages') {
      minDistinctPages = parseBoundedNumber(
        parseCliNumber(consumeValue(arg)),
        'minDistinctPages',
        1,
        1000,
        true,
      );
    } else if (arg === '--json') {
      asJson = true;
    } else if (!arg.startsWith('-')) {
      inputPaths.push(arg);
    } else {
      throw new RangeError(`Unknown flag for caliper consistency: ${arg}`);
    }
  }

  if (inputPaths.length === 0) {
    throw new RangeError(
      'Usage: caliper consistency <report1.json> [report2.json ...] [--out <dir>] [--lang zh|en] [--json]',
    );
  }

  const protectedInputs: ProtectedInput[] = [];
  const observations: CrossViewObservation[] = [];

  for (const rawPath of inputPaths) {
    const loaded = await readProtectedReportJson(rawPath);
    protectedInputs.push(loaded.protectedInput);
    observations.push(...extractObservationsFromReport(loaded.parsed, rawPath));
  }

  const options: CrossViewConsistencyOptions = {
    lang,
    ...(minTemplates !== undefined ? { minTemplates } : {}),
    ...(minConsensusRatio !== undefined ? { minConsensusRatio } : {}),
    ...(alpha !== undefined ? { alpha } : {}),
    ...(minDistinctPages !== undefined ? { minDistinctPages } : {}),
  };

  const result = analyzeCrossViewConsistency(observations, options);
  const summary = projectConsistencySummary(result);

  let reportJsonPath: string | undefined;
  let reportHtmlPath: string | undefined;
  if (outDir) {
    const absOut = resolve(outDir);
    await mkdir(absOut, { recursive: true });
    const checkOutputPath = await protectNativeInputs(protectedInputs);
    reportJsonPath = resolve(absOut, 'consistency-report.json');
    reportHtmlPath = resolve(absOut, 'consistency-report.html');
    await writeProtectedTextFile(reportJsonPath, `${JSON.stringify(result, null, 2)}\n`, checkOutputPath);
    await writeProtectedTextFile(
      reportHtmlPath,
      buildConsistencyHtmlDocument(result, lang),
      checkOutputPath,
    );
  }

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          summary,
          result,
          ...(reportJsonPath ? { reportJsonPath } : {}),
          ...(reportHtmlPath ? { reportHtmlPath } : {}),
        },
        null,
        2,
      ),
    );
  } else {
    console.log(
      `[caliper consistency] observations=${result.totals.rawObservations} | templates=${result.totals.dedupedTemplates} | buckets=${result.buckets.length} | advisories=${result.totals.advisoriesEmitted} | conflicts=${result.totals.conflicts}`,
    );
    for (const adv of result.advisories) {
      console.log(`  - [ADVISORY] ${adv.bucketKey}: ${adv.message}`);
    }
    if (reportJsonPath) console.log(`[caliper consistency] JSON report: ${reportJsonPath}`);
    if (reportHtmlPath) console.log(`[caliper consistency] HTML report: ${reportHtmlPath}`);
  }
}
