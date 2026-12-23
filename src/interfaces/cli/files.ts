import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { open, readFile, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { InputSpecDocument } from '../../core/tokens/v2/types.js';
import { parseInputSpec } from '../../core/tokens/v2/validate.js';
import type { ProtectedInput } from '../../runtime/node-pipeline.js';
import { parseConfigFile, type ConfigFile } from '../request-schema.js';

export async function loadOptionalConfig(cwd: string): Promise<ConfigFile> {
  const cfgPath = resolve(cwd, 'caliper.config.json');
  if (!existsSync(cfgPath)) return {};
  const raw = await readFile(cfgPath, 'utf8');
  return parseConfigFile(JSON.parse(raw) as unknown);
}

export async function writeDefaultConfigFile(cwd: string, force: boolean): Promise<string> {
  const targetPath = resolve(cwd, 'caliper.config.json');
  if (existsSync(targetPath) && !force) {
    throw new Error(`caliper.config.json already exists at ${targetPath}. Pass --force to overwrite.`);
  }
  const template: ConfigFile = {
    viewports: ['13inch', '27inch-1080p'],
    outDir: './reports/caliper',
    screenshots: 'on-finding',
    captureCrops: true,
    maxCropsPerPage: 12,
    waitMs: 300,
    routes: ['/'],
    devCommand: 'pnpm dev',
    port: 5173,
  };
  await writeFile(targetPath, `${JSON.stringify(template, null, 2)}\n`, 'utf8');
  return targetPath;
}

export async function readProtectedLayoutSpec(
  rawPath: string,
): Promise<{ readonly spec: InputSpecDocument; readonly protectedInput: ProtectedInput }> {
  const path = resolve(rawPath);
  const canonicalPath = await realpath(path);
  const file = await open(canonicalPath, 'r');
  try {
    const { dev, ino } = await file.stat({ bigint: true });
    const raw: unknown = JSON.parse(await file.readFile('utf8'));
    const spec = parseInputSpec(raw);
    return {
      spec,
      protectedInput: { path, canonicalPath, dev, ino },
    };
  } finally {
    await file.close();
  }
}

export function openFileInBrowser(targetPath: string): void {
  if (process.platform === 'darwin') {
    spawn('open', [targetPath], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', targetPath], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [targetPath], { detached: true, stdio: 'ignore' }).unref();
  }
}
