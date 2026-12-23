import { constants, type BigIntStats } from 'node:fs';
import { mkdir, open, stat, writeFile, type FileHandle } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { normalizeReportLang } from '../core/i18n.js';
import type { ReportLang } from '../core/types/base.js';
import type { ExtendedScanView, ScanView } from '../core/types/scan.js';
import { buildHtmlReport, type HtmlReportOptions } from '../report/html-report.js';
import { serializeReportJson } from '../report/project.js';

export interface WriteReportResult {
  readonly reportJsonPath?: string;
  readonly reportHtmlPath?: string;
  readonly errors: readonly string[];
}

export type OutputPathChecker = (path: string, file: BigIntStats) => void | Promise<void>;

type FileIdentity = Pick<BigIntStats, 'dev' | 'ino'>;

/** A path can change between reading a CLI input and starting a scan. */
export type ProtectedInput = string | (FileIdentity & {
  readonly path: string;
  readonly canonicalPath: string;
});

function identity({ dev, ino }: FileIdentity): string {
  return `${dev}:${ino}`;
}

/** Pin read-time identities and recheck both names when publishing each artifact. */
export async function protectNativeInputs(paths: readonly (ProtectedInput | undefined)[]) {
  const inputs = new Map<string, string>();
  const names = new Set<string>();
  for (const entry of paths) {
    if (!entry) continue;
    if (typeof entry === 'string') {
      names.add(resolve(entry));
    } else {
      inputs.set(identity(entry), entry.path);
      names.add(entry.path);
      names.add(entry.canonicalPath);
    }
  }
  const refresh = async () => {
    for (const path of names) {
      inputs.set(identity(await stat(path, { bigint: true })), path);
    }
  };
  await refresh();
  return async (target: string, file: BigIntStats) => {
    // A dev server can replace the input after readiness, e.g. on the first request.
    await refresh();
    const input = inputs.get(identity(file));
    if (input) throw new Error(`Output ${target} conflicts with scan input ${input}`);
  };
}

export async function writeNativeFile(
  target: string,
  data: Buffer | string,
  checkOutputPath: OutputPathChecker | undefined,
): Promise<string> {
  // Never truncate by pathname. Pin the file first, even if it appeared during rendering.
  let file: FileHandle;
  let existing = false;
  try {
    file = await open(target, 'wx');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    file = await open(target, constants.O_WRONLY | constants.O_NONBLOCK);
    existing = true;
  }
  try {
    const info = await file.stat({ bigint: true });
    if (!info.isFile()) throw new Error(`Output ${target} is not a regular file`);
    await checkOutputPath?.(target, info);
    if (existing) await file.truncate(0);
    await writeFile(file, data);
    // A renamed descriptor is safe to write, but its old path is no longer our artifact.
    if (identity(await stat(target, { bigint: true })) !== identity(info)) {
      throw new Error(`Output ${target} changed during write`);
    }
    return identity(info);
  } finally {
    await file.close();
  }
}

export function nativeArtifactWriter(
  checkOutputPath: OutputPathChecker | undefined,
  errors: string[],
  rejectAliases = false,
) {
  const written = rejectAliases ? new Map<string, string>() : undefined;
  const check = written
    ? (target: string, file: BigIntStats) => {
        const previous = written.get(identity(file));
        if (previous) throw new Error(`Output ${target} conflicts with written report ${previous}`);
        return checkOutputPath?.(target, file);
      }
    : checkOutputPath;
  return async (target: string, render: () => Buffer | string): Promise<string | undefined> => {
    try {
      await mkdir(dirname(target), { recursive: true });
      const id = await writeNativeFile(target, render(), check);
      written?.set(id, target);
      return target;
    } catch (err) {
      errors.push(`write ${target}: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  };
}

export async function writeNativeReports(
  results: readonly (ScanView | ExtendedScanView)[],
  outDir: string | undefined,
  lang: ReportLang | undefined,
  checkOutputPath: OutputPathChecker | undefined,
  artifactErrors: readonly string[],
) {
  if (!outDir) return {};
  const reportWriteErrors = [...artifactErrors];
  const saveReport = nativeArtifactWriter(checkOutputPath, reportWriteErrors, true);
  const reportJsonPath = await saveReport(resolve(outDir, 'report.json'), () =>
    serializeReportJson(results, lang),
  );
  const reportHtmlPath = await saveReport(resolve(outDir, 'report.html'), () =>
    buildHtmlReport(results, { lang }),
  );
  return {
    reportJsonPath,
    reportHtmlPath,
    reportWriteErrors: reportWriteErrors.length ? reportWriteErrors : undefined,
  };
}

/**
 * Writes `report.json` and `report.html` independently so a failure in HTML generation/writing
 * never blocks persisting `report.json`, and returns explicit error details instead of swallowing them.
 */
export async function writeScanReportFiles(
  results: readonly (ScanView | ExtendedScanView)[],
  outDir: string,
  options: HtmlReportOptions = {},
): Promise<WriteReportResult> {
  const absOut = resolve(outDir);
  const errors: string[] = [];
  let reportJsonPath: string | undefined;
  let reportHtmlPath: string | undefined;

  try {
    await mkdir(absOut, { recursive: true });
  } catch (err) {
    errors.push(`mkdir(${absOut}): ${err instanceof Error ? err.message : String(err)}`);
    return { errors };
  }

  const lang: ReportLang = normalizeReportLang(options.lang);
  const jsonTarget = resolve(absOut, 'report.json');
  try {
    await writeFile(jsonTarget, serializeReportJson(results, lang), 'utf8');
    reportJsonPath = jsonTarget;
  } catch (err) {
    errors.push(`write report.json: ${err instanceof Error ? err.message : String(err)}`);
  }

  const htmlTarget = resolve(absOut, 'report.html');
  try {
    await writeFile(htmlTarget, buildHtmlReport(results, options), 'utf8');
    reportHtmlPath = htmlTarget;
  } catch (err) {
    errors.push(`write report.html: ${err instanceof Error ? err.message : String(err)}`);
  }

  return { reportJsonPath, reportHtmlPath, errors };
}
