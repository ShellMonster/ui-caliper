import { describe, expect, it } from 'vitest';
import {
  redactSecretsInText,
  sanitizeRouteUrlForProvenance,
  sanitizeUrlForDisplay,
} from '../../../src/core/url-sanitize.js';
import { buildFailedScanView } from '../../../src/adapters/web/scan/persist.js';

describe('Phase D (#10): Hardened sanitizeRouteUrlForProvenance & failure redaction boundaries', () => {
  it('retains non-sensitive route params and SPA hash routes without false positives on decimal business IDs', () => {
    expect(
      sanitizeRouteUrlForProvenance('http://127.0.0.1:59537/traffic-pool/order-edit?id=1625&tab=targeting'),
    ).toBe('http://127.0.0.1:59537/traffic-pool/order-edit?id=1625&tab=targeting');

    expect(
      sanitizeRouteUrlForProvenance('https://app.example.com/#/flow/ad-slots?page=2'),
    ).toBe('https://app.example.com/#/flow/ad-slots?page=2');

    // Pure 16-digit decimal order snowflake ID is preserved (hex detector requires [a-f])
    expect(
      sanitizeRouteUrlForProvenance('https://app.example.com/orders?orderId=1850123456789012&tab=basic'),
    ).toBe('https://app.example.com/orders?orderId=1850123456789012&tab=basic');

    // Normal business keys containing substrings like 'task', 'back', 'link' are NOT false-blocked by abbrev filter
    expect(
      sanitizeRouteUrlForProvenance('https://app.example.com/view?task=review&rank=2&block=top'),
    ).toBe('https://app.example.com/view?task=review&rank=2&block=top');
  });

  it('strips sensitive keys, abbreviated keys, PII, JWTs, 16+ hex/mixed high-entropy values, userinfo, and non-route hashes', () => {
    expect(
      sanitizeRouteUrlForProvenance(
        'http://127.0.0.1:59537/order-edit?id=1625&token=abc123xyz&access_key=SECRET&ticket=ST-9981&code=oauth_code_1',
      ),
    ).toBe('http://127.0.0.1:59537/order-edit?id=1625');

    expect(
      sanitizeRouteUrlForProvenance(
        'http://127.0.0.1:59537/order-edit?id=1625&ak=0123456789abcdef0123&sk=secret1&tk=tok1&rk=ref1&pk=pub1&uk=usr1&ik=id1&mk=m1&api_id=a1&app_secret=s1&client_secret=s2&open_id=o1&union_id=u1&phone=13800138000&email=a%40b.com',
      ),
    ).toBe('http://127.0.0.1:59537/order-edit?id=1625');

    // Unknown parameter keys carrying sensitive values: JWT, 16+ hex, 16+ mixed high-entropy, 11-digit phone, >64 char value
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig';
    const oversize = 'a'.repeat(65);
    expect(
      sanitizeRouteUrlForProvenance(
        `https://app.example.com/p?id=42&custom=${jwt}&h=0123456789abcdef&m=Ab3dEf6gHj9kLm2p&s=abc123def45678+/=&p=13800138000&big=${oversize}`,
      ),
    ).toBe('https://app.example.com/p?id=42');

    // Userinfo + non-route hash fragment + devtools browser token stripped
    expect(
      sanitizeRouteUrlForProvenance(
        'http://user:pass@127.0.0.1:59537/order-edit?id=1625#access_token=secret',
      ),
    ).toBe('http://127.0.0.1:59537/order-edit?id=1625');

    expect(
      sanitizeRouteUrlForProvenance(
        'ws://127.0.0.1:9222/devtools/browser/9f8e7d6c-5b4a-3210-abcd-ef0123456789',
      ),
    ).toBe('ws://127.0.0.1:9222/devtools/browser/<redacted>');
  });

  it('enforces max 16 query params, max 256 query length, and keeps error stacks fully stripped', () => {
    const twentyParams = Array.from({ length: 20 }, (_, i) => `p${i}=${i}`).join('&');
    const cappedCount = sanitizeRouteUrlForProvenance(`https://app.example.com/list?${twentyParams}`);
    expect(cappedCount.split('?')[1]?.split('&')).toHaveLength(16);

    const longQuery = Array.from({ length: 12 }, (_, i) => `field_${i}=${'v'.repeat(30)}`).join('&');
    const cappedLen = sanitizeRouteUrlForProvenance(`https://app.example.com/list?${longQuery}`);
    expect((cappedLen.split('?')[1] ?? '').length).toBeLessThanOrEqual(256);

    // Failed ScanView.url preserves safe route params, while error text strips all query params via sanitizeUrlForDisplay
    const rawFailUrl = 'http://127.0.0.1:59537/order-edit?id=1625&token=SECRET999';
    const failed = buildFailedScanView({
      url: rawFailUrl,
      viewport: { id: '1440x900', label: '1440x900', width: 1440, height: 900 },
      phase: 'navigation',
      timings: { totalMs: 10, navigationMs: 10, waitMs: 0, extractionMs: 0, imageMs: 0, coreMs: 0, renderSaveMs: 0, reloadCount: 0 },
      err: new Error(`Failed to load ${rawFailUrl}`),
    });
    expect(failed.url).toBe('http://127.0.0.1:59537/order-edit?id=1625');
    expect(failed.error).not.toContain('SECRET999');
    expect(failed.error).not.toContain('id=1625');
    expect(sanitizeUrlForDisplay(rawFailUrl)).toBe('http://127.0.0.1:59537/order-edit');
    expect(redactSecretsInText(`Err at ${rawFailUrl}`)).toBe('Err at http://127.0.0.1:59537/order-edit');
  });
});
