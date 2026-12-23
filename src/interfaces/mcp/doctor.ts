import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import {
  checkMacOSToolchain,
  type MacOSToolchainDiagnostics,
} from '../../adapters/macos/scan.js';

const execFileAsync = promisify(execFile);

export interface MobileToolchainDiagnostics {
  readonly adbAvailable: boolean;
  readonly simctlAvailable: boolean;
  readonly idbAvailable: boolean;
  readonly wdaReachable: boolean;
}

export interface DoctorCheckResult {
  readonly ok: boolean;
  readonly nodeVersion: string;
  readonly chromiumExecutable: string;
  readonly chromiumExists: boolean;
  readonly chromiumLaunchOk: boolean;
  readonly mobile: MobileToolchainDiagnostics;
  readonly macos: MacOSToolchainDiagnostics;
  readonly error?: string;
}

async function commandExists(cmd: string, args: string[]): Promise<boolean> {
  try {
    await execFileAsync(cmd, args, { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

async function checkWdaReachable(wdaUrl = 'http://127.0.0.1:8100'): Promise<boolean> {
  try {
    const res = await fetch(`${wdaUrl.replace(/\/+$/, '')}/status`, {
      signal: AbortSignal.timeout(1200),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function runDoctor(): Promise<DoctorCheckResult> {
  const nodeVersion = process.version;
  let chromiumExecutable = '';
  let chromiumExists = false;
  let chromiumLaunchOk = false;
  let error: string | undefined;

  const mobilePromise = Promise.all([
    commandExists('adb', ['version']),
    commandExists('xcrun', ['simctl', 'help']),
    commandExists('idb', ['--help']),
    checkWdaReachable(),
  ]).then(([adbAvailable, simctlAvailable, idbAvailable, wdaReachable]) => ({
    adbAvailable,
    simctlAvailable,
    idbAvailable,
    wdaReachable,
  }));
  const macosPromise = checkMacOSToolchain();

  try {
    chromiumExecutable = chromium.executablePath();
    chromiumExists = Boolean(chromiumExecutable) && existsSync(chromiumExecutable);
    if (chromiumExists) {
      const browser = await chromium.launch({ headless: true });
      try {
        chromiumLaunchOk = browser.isConnected();
      } finally {
        await browser.close();
      }
    } else {
      error = 'Playwright Chromium binary not found. Run: pnpm exec playwright install chromium';
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  const [mobile, macos] = await Promise.all([mobilePromise, macosPromise]);

  return {
    ok: chromiumExists && chromiumLaunchOk,
    nodeVersion,
    chromiumExecutable,
    chromiumExists,
    chromiumLaunchOk,
    mobile,
    macos,
    error,
  };
}
