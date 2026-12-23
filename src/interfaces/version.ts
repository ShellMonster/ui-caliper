import { readFileSync } from 'node:fs';

export function readPackageVersion(fallback = '0.0.0'): string {
  try {
    const pkgPath = new URL('../../package.json', import.meta.url);
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' && pkg.version.trim().length > 0
      ? pkg.version.trim()
      : fallback;
  } catch {
    return fallback;
  }
}

export const UI_CALIPER_VERSION = readPackageVersion('unknown');
