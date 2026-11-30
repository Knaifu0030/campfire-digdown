/**
 * Pure helpers: client-key normalisation, limiters, CORS / frame-ancestors env parsing.
 */
import { describe, it, expect } from 'vitest';
import { InFlightLimiter, normalizeIpKey } from '../rateLimit';
import { NewPlayerLimiter, envInt } from '../newPlayers';
import { DEFAULT_CORS_ORIGINS, isBareOrigin, parseCorsOrigins } from '../cors';
import { buildGameCsp, parseFrameAncestors } from '../csp';
import { parseTrustProxy } from '../app';

describe('normalizeIpKey', () => {
  it.each([
    ['1.2.3.4', '1.2.3.4'],
    ['::ffff:1.2.3.4', '1.2.3.4'],
    ['::FFFF:1.2.3.4', '1.2.3.4'],
    ['0:0:0:0:0:ffff:0102:0304', '1.2.3.4'],
    ['2001:db8:a:b:1:2:3:4', '2001:db8:a:b::/64'],
    ['2001:db8:a:b::1', '2001:db8:a:b::/64'],
    ['2001:0DB8:000a:000b::ffff', '2001:db8:a:b::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['', 'unknown'],
    [undefined, 'unknown'],
    ['not an ip', 'not an ip'],
  ])('%s -> %s', (ip, key) => {
    expect(normalizeIpKey(ip)).toBe(key);
  });
});

describe('InFlightLimiter', () => {
  it('caps concurrent operations per key and forgets idle keys', () => {
    const l = new InFlightLimiter(2);
    expect(l.tryAcquire('a')).toBe(true);
    expect(l.tryAcquire('a')).toBe(true);
    expect(l.tryAcquire('a')).toBe(false);
    expect(l.tryAcquire('b')).toBe(true);
    l.release('a');
    expect(l.tryAcquire('a')).toBe(true);
    l.release('a');
    l.release('a');
    l.release('b');
    expect(l.size).toBe(0);
  });
});

describe('NewPlayerLimiter', () => {
  it('counts distinct ids per key per window, release gives a slot back, window resets', () => {
    let now = 0;
    const l = new NewPlayerLimiter({ maxPerWindow: 2, windowMs: 1000, now: () => now });
    expect(l.reserve('ip', 'a')).toBe(true);
    expect(l.reserve('ip', 'a')).toBe(true); // same id again: no new slot
    expect(l.reserve('ip', 'b')).toBe(true);
    expect(l.reserve('ip', 'c')).toBe(false);
    expect(l.knows('ip', 'a')).toBe(true);
    expect(l.knows('ip', 'c')).toBe(false);
    expect(l.reserve('other', 'c')).toBe(true);
    l.release('ip', 'b');
    expect(l.reserve('ip', 'c')).toBe(true);
    expect(l.retryAfterSec('ip')).toBe(1);
    now = 1000;
    expect(l.knows('ip', 'a')).toBe(false);
    expect(l.reserve('ip', 'd')).toBe(true);
  });

  it('is memory-bounded', () => {
    let now = 0;
    const l = new NewPlayerLimiter({ maxPerWindow: 5, windowMs: 1000, maxKeys: 100, now: () => now });
    for (let i = 0; i < 1000; i++) l.reserve(`ip${i}`, 'x');
    expect(l.size).toBeLessThanOrEqual(100);
    now = 5000;
    l.reserve('late', 'x');
    for (let i = 0; i < 200; i++) l.reserve(`n${i}`, 'x');
    expect(l.size).toBeLessThanOrEqual(100);
  });

  it('envInt', () => {
    expect(envInt(undefined, 20)).toBe(20);
    expect(envInt('', 20)).toBe(20);
    expect(envInt(' 7 ', 20)).toBe(7);
    expect(envInt('0', 20)).toBe(20);
    expect(envInt('abc', 20)).toBe(20);
    expect(envInt('1.5', 20)).toBe(20);
  });
});

describe('CORS_ORIGINS parsing', () => {
  it('defaults are the packaged-app WebView origins', () => {
    expect([...parseCorsOrigins(undefined).origins]).toEqual([...DEFAULT_CORS_ORIGINS]);
    expect(DEFAULT_CORS_ORIGINS).toEqual(['https://localhost', 'capacitor://localhost', 'http://localhost']);
  });

  it('trims, ignores empty entries, lowercases, drops a trailing slash, rejects non-origins', () => {
    const { origins, rejected } = parseCorsOrigins(
      ' https://A.example.com ,, https://b.example:8443/ ,*,https://c.example/path,https://user@d.example,null, ,http://[::1]:5000,https://e.example?x',
    );
    expect(origins.has('https://a.example.com')).toBe(true);
    expect(origins.has('https://b.example:8443')).toBe(true);
    expect(origins.has('http://[::1]:5000')).toBe(true);
    expect(origins.has('https://localhost')).toBe(true);
    expect(rejected).toEqual(['*', 'https://c.example/path', 'https://user@d.example', 'null', 'https://e.example?x']);
  });

  it.each(['https://x.y', 'capacitor://localhost', 'http://localhost:5173'])('bare origin %s', (o) => expect(isBareOrigin(o)).toBe(true));
  it.each(['https://*.x.y', 'https://x.y/', 'x.y', 'https://', 'https://-x.y'])('not an origin %s', (o) => expect(isBareOrigin(o)).toBe(false));
});

describe('FRAME_ANCESTORS / CSP', () => {
  it('parses frame-ancestors', () => {
    expect(parseFrameAncestors(undefined).value).toBe("'self'");
    expect(parseFrameAncestors("'none'").value).toBe("'none'");
    expect(parseFrameAncestors('https://a.example https://*.b.example,https://a.example').value).toBe("'self' https://a.example https://*.b.example");
    expect(parseFrameAncestors('* data: https://ok.example/x').rejected).toEqual(['*', 'data:', 'https://ok.example/x']);
  });

  it('builds the policy', () => {
    const csp = buildGameCsp("'self'");
    expect(csp).toMatch(/^default-src 'self'; /);
    expect(csp).toContain("script-src 'self';");
    expect(csp).not.toMatch(/unsafe-eval/);
    expect(csp).toMatch(/frame-ancestors 'self'$/);
  });

  it('TRUST_PROXY parsing', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy('loopback')).toBe('loopback');
  });
});
