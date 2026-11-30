/**
 * Hardening: CORS (F1), per-client new-player cap (F2a), CSP on the game page (F3),
 * proxy warning + client keys (F4), HSTS (F5), per-client verification concurrency (F6).
 * The app runs in-process on an ephemeral port; with trustProxy the tests pick the
 * client address through X-Forwarded-For.
 */
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { createServer, type Server } from 'http';
import { createApp, errorHandler, DEFAULT_SUBMIT_RATE, type AppOptions } from '../app';
import { MemStorage, type IStorage } from '../storage';
import { serveStatic } from '../static';
import { distinctRuns, playRun, uuid } from './helpers';

const NOW = new Date('2026-11-30T10:00:00Z');

let server: Server | null = null;
let base: string;

async function listen(app: ReturnType<typeof createApp>) {
  server = createServer(app);
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

async function start(opts: Partial<AppOptions> = {}) {
  const app = createApp({
    storage: new MemStorage(), now: () => NOW, log: false, corsOrigins: '',
    submitRateLimit: { capacity: 1000, refillPerSec: 1000 }, warn: () => {}, ...opts,
  });
  await listen(app);
  return app;
}

afterEach(async () => {
  if (server) await new Promise((r) => server!.close(r));
  server = null;
});

const post = (body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/scores`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

describe('CORS (F1)', () => {
  it('allowed origin: GET, preflight and POST get the CORS headers; never credentials', async () => {
    await start();
    const origin = 'https://localhost';
    const g = await fetch(`${base}/api/leaderboard?board=all-time`, { headers: { Origin: origin } });
    expect(g.status).toBe(200);
    expect(g.headers.get('access-control-allow-origin')).toBe(origin);
    expect(g.headers.get('access-control-allow-credentials')).toBeNull();
    expect(g.headers.get('vary')).toMatch(/Origin/);
    expect(g.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(g.headers.get('cache-control')).toMatch(/public/);

    const pre = await fetch(`${base}/api/scores`, {
      method: 'OPTIONS',
      headers: { Origin: 'capacitor://localhost', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('capacitor://localhost');
    expect(pre.headers.get('access-control-allow-methods')).toBe('GET, POST, OPTIONS');
    expect(pre.headers.get('access-control-allow-headers')).toBe('Content-Type');
    expect(pre.headers.get('access-control-max-age')).toBe('600');
    expect(pre.headers.get('access-control-allow-credentials')).toBeNull();
    expect(await pre.text()).toBe('');

    const run = playRun({ seed: 41, inputSeed: 41 });
    const p = await post({ playerId: uuid(1), name: 'App', replay: run.text }, { Origin: origin });
    expect(p.status).toBe(200);
    expect(p.headers.get('access-control-allow-origin')).toBe(origin);
    // Errors carry the header too, so the app can read the error code.
    const bad = await post({}, { Origin: origin });
    expect(bad.status).toBe(400);
    expect(bad.headers.get('access-control-allow-origin')).toBe(origin);
  });

  it('disallowed origin: no CORS headers, request handled normally; no Origin unaffected', async () => {
    await start();
    for (const origin of ['https://evil.example', 'null', 'https://localhost.evil.example', 'https://localhost:8443']) {
      const g = await fetch(`${base}/api/leaderboard?board=all-time`, { headers: { Origin: origin } });
      expect(g.status, origin).toBe(200);
      expect(g.headers.get('access-control-allow-origin'), origin).toBeNull();
      expect(g.headers.get('cross-origin-resource-policy')).toBe('same-origin');
      const pre = await fetch(`${base}/api/scores`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } });
      expect(pre.status).toBe(204);
      expect(pre.headers.get('access-control-allow-origin')).toBeNull();
      expect(pre.headers.get('access-control-allow-methods')).toBeNull();
    }
    const plain = await fetch(`${base}/api/leaderboard?board=all-time`);
    expect(plain.status).toBe(200);
    expect(plain.headers.get('access-control-allow-origin')).toBeNull();
    expect(plain.headers.get('vary')).toMatch(/Origin/); // cacheable page varies by Origin
  });

  it('CORS_ORIGINS adds exact origins', async () => {
    await start({ corsOrigins: ' https://Portal.Example.com , ,https://bad.example/path' });
    const ok = await fetch(`${base}/api/health`, { headers: { Origin: 'https://portal.example.com' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://portal.example.com');
    const no = await fetch(`${base}/api/health`, { headers: { Origin: 'https://bad.example' } });
    expect(no.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('preflights are answered before the body parser and rate-limited with the read bucket', async () => {
    await start({ readRateLimit: { capacity: 2, refillPerSec: 0.001 } });
    const opt = () =>
      fetch(`${base}/api/scores`, { method: 'OPTIONS', headers: { Origin: 'https://localhost', 'Content-Type': 'application/json' }, body: '{bad' });
    expect((await opt()).status).toBe(204);
    expect((await opt()).status).toBe(204);
    const limited = await opt();
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toMatch(/^\d+$/);
  });
});

describe('HSTS (F5) and proxy handling (F4)', () => {
  it('HSTS only on secure requests (trusted proxy says https)', async () => {
    await start({ trustProxy: 1 });
    const https = await fetch(`${base}/api/health`, { headers: { 'X-Forwarded-Proto': 'https' } });
    expect(https.headers.get('strict-transport-security')).toBe('max-age=15552000');
    const http = await fetch(`${base}/api/health`);
    expect(http.headers.get('strict-transport-security')).toBeNull();
  });

  it('an untrusted X-Forwarded-Proto does not turn HSTS on', async () => {
    await start({ trustProxy: false });
    const r = await fetch(`${base}/api/health`, { headers: { 'X-Forwarded-Proto': 'https' } });
    expect(r.headers.get('strict-transport-security')).toBeNull();
  });

  it('warns once when forwarded headers arrive while trust proxy is off', async () => {
    const warnings: string[] = [];
    await start({ trustProxy: false, warn: (m) => warnings.push(m) });
    await fetch(`${base}/api/health`);
    expect(warnings).toEqual([]);
    await fetch(`${base}/api/health`, { headers: { 'X-Forwarded-For': '203.0.113.9' } });
    await fetch(`${base}/api/health`, { headers: { Forwarded: 'for=203.0.113.9' } });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/TRUST_PROXY/);
  });

  it('no warning when trust proxy is configured', async () => {
    const warnings: string[] = [];
    await start({ trustProxy: 1, warn: (m) => warnings.push(m) });
    await fetch(`${base}/api/health`, { headers: { 'X-Forwarded-For': '203.0.113.9' } });
    expect(warnings).toEqual([]);
  });

  it('IPv4-mapped IPv6 and IPv4 share a bucket; one IPv6 /64 shares a bucket', async () => {
    await start({ trustProxy: true, readRateLimit: { capacity: 2, refillPerSec: 0.001 } });
    const read = (ip: string) => fetch(`${base}/api/leaderboard?board=all-time`, { headers: { 'X-Forwarded-For': ip } });
    expect((await read('198.51.100.7')).status).toBe(200);
    expect((await read('::ffff:198.51.100.7')).status).toBe(200);
    expect((await read('198.51.100.7')).status).toBe(429);
    expect((await read('2001:db8:1:2::1')).status).toBe(200);
    expect((await read('2001:db8:1:2:ffff:1:2:3')).status).toBe(200);
    expect((await read('2001:db8:1:2::abcd')).status).toBe(429);
    expect((await read('2001:db8:1:3::1')).status).toBe(200); // another /64
  });
});

describe('submission limits (F2a, F6)', () => {
  it('default submit burst is 5 (the client offline queue size)', () => {
    expect(DEFAULT_SUBMIT_RATE).toEqual({ capacity: 5, refillPerSec: 1 / 6 });
  });

  it('per-client cap on new player ids; known and returning players are unaffected', async () => {
    const storage = new MemStorage();
    await start({ storage, trustProxy: true, maxNewPlayersPerClient: 2 });
    const runs = distinctRuns(6, { seed: 700 });
    const from = (ip: string) => ({ 'X-Forwarded-For': ip });
    const A = '192.0.2.10';
    expect((await post({ playerId: uuid(1), name: 'One', replay: runs[0].text }, from(A))).status).toBe(200);
    // A failed submission does not use up the quota.
    expect((await post({ playerId: uuid(2), name: 'Two', replay: 'AAAA' }, from(A))).status).toBe(400);
    expect((await post({ playerId: uuid(2), name: 'Two', replay: runs[1].text }, from(A))).status).toBe(200);
    const third = await post({ playerId: uuid(3), name: 'Three', replay: runs[2].text }, from(A));
    expect(third.status).toBe(429);
    expect(third.headers.get('retry-after')).toMatch(/^\d+$/);
    const body = await third.json();
    expect(body.error.code).toBe('rate_limited');
    expect(body.error.message).toMatch(/new players/);
    expect(await storage.hasPlayer(uuid(3))).toBe(false);

    // Known ids from this client keep working.
    expect((await post({ playerId: uuid(1), name: 'One', replay: runs[3].text }, from(A))).status).toBe(200);
    // A different client has its own quota.
    expect((await post({ playerId: uuid(3), name: 'Three', replay: runs[2].text }, from('192.0.2.11'))).status).toBe(200);
    // A returning player (stored, first seen from another network) is never counted as new.
    expect((await post({ playerId: uuid(3), name: 'Three', replay: runs[4].text }, from(A))).status).toBe(200);
  });

  it('per-client in-flight verification cap of 2 (429, Retry-After 1); other clients unaffected', async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const mem = new MemStorage();
    const storage: IStorage = Object.assign(Object.create(mem) as MemStorage, {
      findRunByReplayHash: async (h: string) => {
        await gate;
        return mem.findRunByReplayHash(h);
      },
    });
    await start({ storage, trustProxy: true });
    const runs = distinctRuns(4, { seed: 800 });
    const A = { 'X-Forwarded-For': '192.0.2.20' };
    const p1 = post({ playerId: uuid(1), name: 'A', replay: runs[0].text }, A);
    const p2 = post({ playerId: uuid(2), name: 'B', replay: runs[1].text }, A);
    await new Promise((r) => setTimeout(r, 100));
    const third = await post({ playerId: uuid(3), name: 'C', replay: runs[2].text }, A);
    expect(third.status).toBe(429);
    expect(third.headers.get('retry-after')).toBe('1');
    expect((await third.json()).error.code).toBe('rate_limited');
    const other = post({ playerId: uuid(4), name: 'D', replay: runs[3].text }, { 'X-Forwarded-For': '192.0.2.21' });
    await new Promise((r) => setTimeout(r, 50));
    open();
    expect((await p1).status).toBe(200);
    expect((await p2).status).toBe(200);
    expect((await other).status).toBe(200);
    // Slots are released afterwards.
    expect((await post({ playerId: uuid(3), name: 'C', replay: runs[2].text }, A)).status).toBe(200);
  });
});

describe('leaderboard caching', () => {
  it('?player= responses are never publicly cacheable; public pages vary by Origin', async () => {
    await start();
    const mine = await fetch(`${base}/api/leaderboard?board=all-time&player=${uuid(1)}`);
    expect(mine.headers.get('cache-control')).toBe('private, no-store');
    const pub = await fetch(`${base}/api/leaderboard?board=all-time`);
    expect(pub.headers.get('cache-control')).toMatch(/^public/);
    expect(pub.headers.get('vary')).toMatch(/Origin/);
  });
});

describe('request bodies', () => {
  it('compressed bodies are refused (no inflate), with a generic message', async () => {
    await start();
    const { gzipSync } = await import('zlib');
    const r = await fetch(`${base}/api/scores`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
      body: gzipSync(JSON.stringify({ playerId: uuid(1), name: 'A', replay: 'AAAA' })),
    });
    expect(r.status).toBe(415);
    expect(await r.json()).toEqual({ error: { code: 'bad_request', message: 'bad request' } });
  });
});

describe('game page CSP (F3)', () => {
  function makeDist() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'digdown-dist-'));
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>t</title>');
    fs.writeFileSync(path.join(dir, 'sw.js'), 'self.addEventListener("fetch", () => {});');
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'assets', 'app-abc.js'), 'console.log(1)');
    return dir;
  }

  async function startStatic(frameAncestors?: string) {
    const dir = makeDist();
    const app = createApp({ storage: new MemStorage(), log: false, warn: () => {} });
    serveStatic(app, { distPath: dir, frameAncestors });
    app.use(errorHandler);
    await listen(app);
    return dir;
  }

  const directives = (csp: string) => Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(' ')]));

  it('HTML responses carry the CSP; scripts and the service worker do not', async () => {
    const dir = await startStatic();
    for (const p of ['/', '/index.html', '/some/spa/route']) {
      const r = await fetch(base + p);
      expect(r.status, p).toBe(200);
      expect(r.headers.get('content-type'), p).toMatch(/text\/html/);
      const csp = r.headers.get('content-security-policy');
      expect(csp, p).toBeTruthy();
      const d = directives(csp!);
      expect(d['default-src']).toBe("'self'");
      expect(d['script-src']).toBe("'self'");
      expect(d['script-src']).not.toMatch(/unsafe/);
      expect(d['object-src']).toBe("'none'");
      expect(d['base-uri']).toBe("'self'");
      expect(d['frame-ancestors']).toBe("'self'");
      expect(d['worker-src']).toBe("'self'");
      expect(d['style-src']).toBe("'self' 'unsafe-inline'");
      for (const k of ['img-src', 'font-src', 'media-src', 'connect-src', 'manifest-src']) expect(d[k], k).toBe("'self'");
    }
    for (const p of ['/sw.js', '/assets/app-abc.js']) {
      const r = await fetch(base + p);
      expect(r.status, p).toBe(200);
      expect(r.headers.get('content-security-policy'), p).toBeNull();
    }
    // API keeps its own strict policy.
    expect((await fetch(`${base}/api/health`)).headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('FRAME_ANCESTORS adds embedding origins (invalid entries ignored)', async () => {
    const dir = await startStatic('https://games.example.com, https://*.portal.example javascript:alert(1)');
    const csp = (await fetch(base + '/')).headers.get('content-security-policy')!;
    expect(directives(csp)['frame-ancestors']).toBe("'self' https://games.example.com https://*.portal.example");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
