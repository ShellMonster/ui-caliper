import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { LayoutSpec } from '../../core/types/l2/spec.js';
import type { ProtectedInput } from '../../runtime/node-pipeline.js';
import type { ConfigFile } from '../request-schema.js';

const MAX_LAYOUT_SPEC_BYTES = 10 * 1024 * 1024;

export async function loadOptionalConfig(cwd: string): Promise<ConfigFile> {
  const cfgPath = resolve(cwd, 'caliper.config.json');
  if (!existsSync(cfgPath)) return {};
  const [raw, { parseConfigFile }] = await Promise.all([
    readFile(cfgPath, 'utf8'),
    import('../request-schema.js'),
  ]);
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
): Promise<{ readonly spec: LayoutSpec; readonly protectedInput: ProtectedInput }> {
  const [{ readBoundedJsonFile }, { parseLayoutSpec }] = await Promise.all([
    import('../../runtime/safe-fs.js'),
    import('../../core/tokens/v2/validate.js'),
  ]);
  const { parsed, pinned } = await readBoundedJsonFile(rawPath, {
    maxBytes: MAX_LAYOUT_SPEC_BYTES,
    label: 'layout-spec file',
    allowSymlinkLeaf: true,
  });
  const spec = parseLayoutSpec(parsed);
  return {
    spec,
    protectedInput: pinned,
  };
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
