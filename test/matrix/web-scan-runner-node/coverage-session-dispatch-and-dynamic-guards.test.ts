import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  computeSessionPartitionFingerprint,
  loadProtectedStorageState,
  matchesCdpTargetUrl,
  MAX_STORAGE_STATE_BYTES,
  redactEndpointUrl,
  summarizeLocalStorageInitDigests,
  summarizeStorageStateKeys,
} from '../../../src/adapters/web/coverage/session.js';
import {
  dispatchDynamicProbes,
  validateDynamicDispatchPlan,
} from '../../../src/adapters/web/dynamic/dispatch.js';
import { createFakePage } from './_helpers.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('coverage/session: one-way secret hashing, bounded storageState loading, and exact CDP URL matching', () => {
  it('hashes cookie/localStorage values one-way with zero raw secret leakage and stable sort order', async () => {
    const rawCookieVal = 'SECRET_COOKIE_TOKEN_987654';
    const rawLsVal = 'SECRET_JWT_PAYLOAD_ABCDEF';
    const summary = summarizeStorageStateKeys({
      cookies: [
        { name: 'sid', domain: 'app.test', path: '/', value: rawCookieVal },
        { name: 'csrf', domain: 'app.test', path: '/api', value: 'x' },
      ],
      origins: [
        {
          origin: 'https://app.test',
          localStorage: [
            { name: 'auth_token', value: rawLsVal },
            { name: 'theme', value: 'dark' },
          ],
        },
        {
          origin: 'https://empty.test',
          localStorage: [],
        },
      ],
    });
    expect(summary).toHaveLength(5);
    expect(summary.join('\n')).not.toContain(rawCookieVal);
    expect(summary.join('\n')).not.toContain(rawLsVal);
    expect([...summary].sort()).toEqual(summary);
    expect(summary.some((s) => s.startsWith('cookie:sid@app.test:/='))).toBe(true);
    expect(summary.some((s) => s === 'origin:https://empty.test')).toBe(true);

    expect(summarizeLocalStorageInitDigests(undefined)).toBeUndefined();
    expect(summarizeLocalStorageInitDigests({})).toBeUndefined();
    const lsDigests = summarizeLocalStorageInitDigests({ z: 'secretZ', a: 'secretA' });
    expect(lsDigests).toHaveLength(2);
    expect(lsDigests![0].startsWith('a=')).toBe(true);
    expect(lsDigests!.join(',')).not.toContain('secretA');
    expect(lsDigests!.join(',')).not.toContain('secretZ');

    // Session fingerprint changes when cookies change and falls back cleanly on readOnlyCdp or cookie error
    const fakeWithCookies = createFakePage({
      cookies: async () => [{ name: 'sid', domain: 'app.test', path: '/', value: 'v1' }],
    });
    const fakeChangedCookies = createFakePage({
      cookies: async () => [{ name: 'sid', domain: 'app.test', path: '/', value: 'v2' }],
    });
    const fakeThrowingCookies = createFakePage({
      cookies: async () => {
        throw new Error('cookies unavailable');
      },
    });
    const fp1 = await computeSessionPartitionFingerprint({
      page: fakeWithCookies.page,
      rawPageUrl: 'https://app.test/home',
      storageStateKeys: summary,
    });
    const fp2 = await computeSessionPartitionFingerprint({
      page: fakeChangedCookies.page,
      rawPageUrl: 'https://app.test/home',
      storageStateKeys: summary,
    });
    const fpCdp = await computeSessionPartitionFingerprint({
      page: fakeWithCookies.page,
      rawPageUrl: 'https://app.test/home',
      readOnlyCdp: true,
      storageStateKeys: summary,
    });
    const fpErr = await computeSessionPartitionFingerprint({
      page: fakeThrowingCookies.page,
      rawPageUrl: 'https://app.test/home',
      storageStateKeys: summary,
    });
    expect(fp1).not.toBe(fp2);
    expect(fp1).not.toBe(fpCdp);
    expect(fpCdp).toBe(fpErr);
  });

  it('enforces bounded O_NOFOLLOW loading and strict schema validation in loadProtectedStorageState', async () => {
    const dir = await makeTempDir('caliper-storage-');

    const validPath = join(dir, 'state.json');
    await writeFile(
      validPath,
      JSON.stringify({ cookies: [{ name: 'c', value: '1' }], origins: [] }),
      'utf8',
    );
    const loaded = await loadProtectedStorageState(validPath);
    expect(loaded.state.cookies).toHaveLength(1);
    expect(loaded.state.origins).toEqual([]);
    const pinnedPath = typeof loaded.protectedInput === 'string'
      ? loaded.protectedInput
      : loaded.protectedInput.path;
    expect(pinnedPath).toBe(validPath);

    // Symlink must be rejected
    const symPath = join(dir, 'state-link.json');
    await symlink(validPath, symPath);
    await expect(loadProtectedStorageState(symPath)).rejects.toThrow(/symlink|symbolic|ELOOP/i);

    // Malformed JSON, array root, missing cookies/origins arrays, and oversized file rejected
    const badJson = join(dir, 'bad.json');
    await writeFile(badJson, '{not-json', 'utf8');
    await expect(loadProtectedStorageState(badJson)).rejects.toThrow(TypeError);

    const arrJson = join(dir, 'arr.json');
    await writeFile(arrJson, '[]', 'utf8');
    await expect(loadProtectedStorageState(arrJson)).rejects.toThrow(TypeError);

    const missingKeys = join(dir, 'missing.json');
    await writeFile(missingKeys, '{"cookies":[]}', 'utf8');
    await expect(loadProtectedStorageState(missingKeys)).rejects.toThrow(TypeError);

    const oversized = join(dir, 'huge.json');
    await writeFile(oversized, Buffer.alloc(MAX_STORAGE_STATE_BYTES + 16, 0x20));
    await expect(loadProtectedStorageState(oversized)).rejects.toThrow(RangeError);
  });

  it('matches CDP targets strictly by exact origin+pathname (+optional query/hash) without prefix leaks', () => {
    expect(matchesCdpTargetUrl('https://app.test/private?token=FAKE', 'https://app.test/pri')).toBe(false);
    expect(
      matchesCdpTargetUrl('https://app.test/private?token=FAKE#/admin', 'https://app.test/private#/public'),
    ).toBe(false);
    expect(
      matchesCdpTargetUrl('https://app.test/private?token=FAKE#/admin', 'https://app.test/private'),
    ).toBe(true);
    expect(
      matchesCdpTargetUrl('https://app.test/private?tab=2#/admin', 'https://app.test/private?tab=2#/admin'),
    ).toBe(true);
    expect(
      matchesCdpTargetUrl('https://app.test/private?tab=1', 'https://app.test/private?tab=2'),
    ).toBe(false);
    expect(matchesCdpTargetUrl('not-a-url', 'https://app.test/private')).toBe(false);

    expect(
      redactEndpointUrl('ws://u:p@127.0.0.1:9222/devtools/browser/550e8400-e29b-41d4-a716-446655440000?secret=1#h'),
    ).toBe('ws://127.0.0.1:9222/devtools/browser/<redacted>');
  });
});

describe('dynamic/dispatch: mutual-exclusion guardrails and sequential empty dispatch', () => {
  it('rejects every forbidden dynamic probe combination with RangeError and passes valid non-conflicting plans', async () => {
    const conflicts: ReadonlyArray<Parameters<typeof validateDynamicDispatchPlan>[0]> = [
      { cdpUrl: 'http://127.0.0.1:9222', focusProbe: true },
      { cdpUrl: 'http://127.0.0.1:9222', responsiveSweep: true },
      { cdpUrl: 'http://127.0.0.1:9222', themeSwitchProbe: true },
      { cdpUrl: 'http://127.0.0.1:9222', lockShift: true },
      { responsiveSweep: true, folds: 2 },
      { responsiveSweep: true, exploreLayers: true },
    ];
    for (const bad of conflicts) {
      expect(() => validateDynamicDispatchPlan(bad)).toThrow(RangeError);
    }

    const fake = createFakePage();
    const emptyRes = await dispatchDynamicProbes(fake.page, {
      focusProbe: false,
      responsiveSweep: false,
      themeSwitchProbe: false,
      lockShift: false,
      folds: 1,
    });
    expect(emptyRes).toEqual({});
  });
});
