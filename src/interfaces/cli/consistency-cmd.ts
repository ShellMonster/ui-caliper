import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  analyzeCrossViewConsistency,
} from '../../core/advisories/consistency.js';
import {
  parseCrossViewObservation,
} from '../../core/advisories/consistency-typography.js';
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
import {
  assertNoSymlinkOutputPath,
  readBoundedJsonFile,
  writeProtectedRegularFile,
} from '../../runtime/safe-fs.js';
import { parseBoundedNumber, parseCliNumber, parseLanguage } from '../request-schema.js';

const MAX_REPORT_JSON_BYTES = 32 * 1024 * 1024;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

async function readProtectedReportJson(
  rawPath: string,
): Promise<{ readonly parsed: unknown; readonly protectedInput: ProtectedInput }> {
  const { parsed, pinned } = await readBoundedJsonFile(rawPath, {
    maxBytes: MAX_REPORT_JSON_BYTES,
    label: 'caliper consistency input',
  });
  return { parsed, protectedInput: pinned };
}

function extractObservationsFromReport(parsed: unknown, sourceLabel: string): CrossViewObservation[] {
  const out: CrossViewObservation[] = [];

  if (isRecord(parsed) && Array.isArray(parsed.observations)) {
    for (const item of parsed.observations) {
      const obs = parseCrossViewObservation(item);
      if (obs) out.push(obs);
    }
    return out;
  }

  if (!Array.isArray(parsed)) {
    throw new TypeError(
      `caliper consistency input "${sourceLabel}" must be a report.json view array or { observations: [...] }`,
    );
  }

  for (const entry of parsed) {
    const direct = parseCrossViewObservation(entry);
    if (direct) {
      out.push(direct);
      continue;
    }
    if (isRecord(entry) && Array.isArray(entry.consistencyObservations)) {
      for (const rawObs of entry.consistencyObservations) {
        const obs = parseCrossViewObservation(rawObs);
        if (obs) out.push(obs);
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
    const extracted = extractObservationsFromReport(loaded.parsed, rawPath);
    for (let j = 0; j < extracted.length; j++) {
      observations.push(extracted[j]);
    }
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
    await assertNoSymlinkOutputPath(outDir, resolve(absOut, 'consistency-report.json'));
    await mkdir(absOut, { recursive: true });
    const checkOutputPath = await protectNativeInputs(protectedInputs);
    reportJsonPath = resolve(absOut, 'consistency-report.json');
    reportHtmlPath = resolve(absOut, 'consistency-report.html');
    await writeProtectedRegularFile(
      reportJsonPath,
      `${JSON.stringify(result, null, 2)}\n`,
      checkOutputPath,
    );
    await writeProtectedRegularFile(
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
    const totalBuckets = result.buckets.length + (result.typographyBuckets?.length ?? 0);
    console.log(
      `[caliper consistency] observations=${result.totals.rawObservations} | templates=${result.totals.dedupedTemplates} | buckets=${totalBuckets} | advisories=${result.totals.advisoriesEmitted} | conflicts=${result.totals.conflicts}`,
    );
    for (const adv of result.advisories) {
      console.log(`  - [ADVISORY] ${adv.bucketKey}: ${adv.message}`);
    }
    for (const adv of result.typographyAdvisories ?? []) {
      console.log(`  - [TYPOGRAPHY] ${adv.bucketKey}: ${adv.message}`);
    }
    if (result.totals.truncated) {
      console.log(
        `[caliper consistency] truncated=${result.totals.truncatedCount ?? 0} observation(s) exceeded cap`,
      );
    }
    if (reportJsonPath) console.log(`[caliper consistency] JSON report: ${reportJsonPath}`);
    if (reportHtmlPath) console.log(`[caliper consistency] HTML report: ${reportHtmlPath}`);
  }
}
