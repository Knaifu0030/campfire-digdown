/**
 * The Express app in-process on an ephemeral port, exercised with Node's fetch.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { AddressInfo } from 'net';
import { createServer, type Server } from 'http';
import { createApp, type AppOptions } from '../app';
import { MemStorage } from '../storage';
import { encodeReplay } from '@/game/net/replay';
import { RULES_VERSION } from '@/game/net/rulesVersion';
import { distinctRuns, playRun, uuid } from './helpers';

const NOW = new Date('2026-11-30T10:00:00Z');

let server: Server;
let base: string;

async function start(opts: Partial<AppOptions> = {}) {
  const app = createApp({ storage: new MemStorage(), now: () => NOW, log: false, submitRateLimit: { capacity: 1000, refillPerSec: 1000 }, ...opts });
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  await new Promise((r) => server.close(r));
});

const post = (body: unknown, raw?: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/scores`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: raw ?? JSON.stringify(body) });
const get = (q: string) => fetch(`${base}/api/leaderboard?${q}`);

describe('API', () => {
  beforeEach(() => start());

  it('health', async () => {
    const r = await fetch(`${base}/api/health`);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, rulesVersion: RULES_VERSION, storage: 'memory' });
    expect(r.headers.get('x-powered-by')).toBeNull();
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('cache-control')).toBe('no-store');
  });

  it('happy path: stores the server-computed score, ignores the claim, shows on the board', async () => {
    const run = playRun({ seed: 21, inputSeed: 21 });
    const r = await post({ playerId: uuid(1), name: '  Dig   Dug!! ', replay: run.text, claimed: { score: 999_999, depth: 1 } });
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body).toMatchObject({
      board: 'all-time', date: null, outcome: 'inserted', claimMatched: false,
      verified: { score: run.score, depth: run.depth, gems: run.gems, ticks: run.ticks },
      entry: { rank: 1, name: 'Dig Dug', score: run.score, depth: run.depth },
    });
    const lb = await (await get(`board=all-time&player=${uuid(1)}`)).json();
    expect(lb).toMatchObject({ board: 'all-time', date: null, total: 1, entries: [{ rank: 1, name: 'Dig Dug', score: run.score }], me: { rank: 1, inTop: true } });
    expect(lb.entries[0].playerId).toBeUndefined();

    // Same replay again (offline-queue retry): idempotent.
    const again = await (await post({ playerId: uuid(1), name: 'Dig Dug', replay: run.text, claimed: { score: run.score, depth: run.depth } })).json();
    expect(again).toMatchObject({ outcome: 'duplicate', claimMatched: true, verified: { score: run.score } });
    expect((await (await get('board=all-time')).json()).total).toBe(1);

    // Another player cannot claim the same run.
    const stolen = await post({ playerId: uuid(2), name: 'Thief', replay: run.text });
    expect(stolen.status).toBe(409);
    expect(await stolen.json()).toEqual({ error: { code: 'replay_already_claimed', message: expect.any(String) } });
  });

  it('a lower score does not replace the best; a tampered replay is scored by the server', async () => {
    const [hi, lo] = distinctRuns(2, { seed: 300 });
    expect((await (await post({ playerId: uuid(3), name: 'P', replay: hi.text })).json()).outcome).toBe('inserted');
    const r2 = await (await post({ playerId: uuid(3), name: 'P', replay: lo.text })).json();
    expect(r2).toMatchObject({ outcome: 'kept', verified: { score: lo.score }, entry: { score: hi.score } });

    // "Tampered": the low run's header with the high run's claimed numbers and fewer inputs.
    const forged = encodeReplay({ ...lo.replay, events: lo.replay.events.filter((_, i) => i % 2 === 1) });
    const r3 = await post({ playerId: uuid(4), name: 'Forger', replay: forged, claimed: { score: hi.score * 10, depth: 9999 } });
    const b3 = await r3.json();
    if (r3.status === 200) {
      expect(b3.verified.score).not.toBe(hi.score * 10);
      expect(b3.claimMatched).toBe(false);
      expect(b3.entry.score).toBe(b3.verified.score);
    } else {
      expect(['tick_mismatch', 'run_incomplete']).toContain(b3.error.code);
    }
  });

  it('daily board: today accepted, stale/wrong seed rejected, boards per date', async () => {
    const today = playRun({ mode: 'daily', dateKey: '2026-11-30', inputSeed: 3 });
    const r = await (await post({ playerId: uuid(5), name: 'Daily', replay: today.text })).json();
    expect(r).toMatchObject({ board: 'daily', date: '2026-11-30', outcome: 'inserted', verified: { score: today.score } });
    const lb = await (await get('board=daily')).json();
    expect(lb).toMatchObject({ board: 'daily', date: '2026-11-30', total: 1 });
    expect((await (await get('board=daily&date=2026-11-29')).json()).total).toBe(0);
    expect((await (await get('board=all-time')).json()).total).toBe(0);

    const stale = playRun({ mode: 'daily', dateKey: '2026-11-20', inputSeed: 3 });
    const rs = await post({ playerId: uuid(5), name: 'Daily', replay: stale.text });
    expect(rs.status).toBe(422);
    expect((await rs.json()).error.code).toBe('daily_date_out_of_range');
    const wrong = encodeReplay({ ...today.replay, seed: 12345 });
    expect((await (await post({ playerId: uuid(5), name: 'Daily', replay: wrong })).json()).error.code).toBe('daily_seed_mismatch');
  });

  it.each([
    ['missing fields', {}, 400, 'bad_request'],
    ['bad player id', { playerId: 'me', name: 'A', replay: 'AAAA' }, 400, 'invalid_player_id'],
    ['empty name', { playerId: uuid(1), name: '!!!', replay: 'AAAA' }, 400, 'invalid_name'],
    ['blocked name', { playerId: uuid(1), name: 'sh1t head', replay: 'AAAA' }, 422, 'name_rejected'],
    ['garbage replay', { playerId: uuid(1), name: 'A', replay: 'AAAA' }, 400, 'replay_malformed'],
    ['wrong type', { playerId: uuid(1), name: 'A', replay: 42 }, 400, 'bad_request'],
  ])('validation: %s', async (_n, body, status, code) => {
    const r = await post(body);
    expect(r.status).toBe(status);
    expect(await r.json()).toEqual({ error: { code, message: expect.any(String) } });
  });

  it('rules version, oversize body, malformed JSON, unknown route, prototype keys', async () => {
    const run = playRun({ seed: 2 });
    const old = encodeReplay({ ...run.replay, rulesVersion: 'v0' });
    const ro = await post({ playerId: uuid(1), name: 'A', replay: old });
    expect(ro.status).toBe(409);
    expect((await ro.json()).error.code).toBe('rules_version_mismatch');

    const big = await post(null, JSON.stringify({ playerId: uuid(1), name: 'A', replay: 'A'.repeat(70_000) }));
    expect(big.status).toBe(413);
    expect((await big.json()).error.code).toBe('payload_too_large');
    const longReplay = await post({ playerId: uuid(1), name: 'A', replay: 'A'.repeat(50_000) });
    expect(longReplay.status).toBe(413);

    const bad = await post(null, '{"playerId":');
    expect(bad.status).toBe(400);
    const badBody = await bad.json();
    expect(badBody.error.code).toBe('bad_request');
    expect(JSON.stringify(badBody)).not.toMatch(/at .*\.ts|node_modules/);

    const nf = await fetch(`${base}/api/nope`);
    expect(nf.status).toBe(404);
    expect((await nf.json()).error.code).toBe('not_found');

    const proto = await post(null, `{"__proto__":{"admin":true},"constructor":{"prototype":{"x":1}},"playerId":"${uuid(7)}","name":"Proto","replay":"${run.text}"}`);
    expect(proto.status).toBe(200);
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('leaderboard: ordering, pagination, own rank outside the top, query validation, cache headers', async () => {
    const runs = distinctRuns(5, { seed: 500 });
    for (let i = 0; i < runs.length; i++) await post({ playerId: uuid(100 + i), name: `P${i}`, replay: runs[i].text });
    const lb = await (await get('board=all-time&limit=3')).json();
    expect(lb.total).toBe(5);
    expect(lb.entries.map((e: { name: string; rank: number }) => [e.name, e.rank])).toEqual([['P0', 1], ['P1', 2], ['P2', 3]]);
    const scores = lb.entries.map((e: { score: number }) => e.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);

    const p2 = await (await get('board=all-time&limit=2&offset=2')).json();
    expect(p2.entries.map((e: { rank: number }) => e.rank)).toEqual([3, 4]);

    const mine = await get(`board=all-time&limit=2&player=${uuid(104)}`);
    expect(mine.headers.get('cache-control')).toMatch(/private/);
    expect((await mine.json()).me).toMatchObject({ name: 'P4', rank: 5, inTop: false });
    const unknown = await (await get(`board=all-time&player=${uuid(999)}`)).json();
    expect(unknown.me).toBeNull();

    const pub = await get('board=all-time');
    expect(pub.headers.get('cache-control')).toMatch(/public, max-age=10/);
    expect((await get('board=daily&date=2026-11-01')).headers.get('cache-control')).toMatch(/max-age=3600/);

    for (const q of ['board=weekly', 'limit=0', 'limit=1000', 'board=daily&date=2026-13-01', 'board=daily&date=2027-01-01', 'player=x', 'limit=1&limit=2']) {
      const r = await get(q);
      expect(r.status, q).toBe(400);
      expect((await r.json()).error.code).toBe('bad_request');
    }
  });
  // Ties (equal scores share a rank) are covered against both storages in storage.test.ts.
});

describe('API rate limiting', () => {
  beforeEach(() => start({ submitRateLimit: { capacity: 2, refillPerSec: 0.001 }, readRateLimit: { capacity: 3, refillPerSec: 0.001 } }));

  it('limits POST /api/scores and GET /api/leaderboard per IP', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 3; i++) codes.push((await post({ playerId: uuid(1), name: 'A', replay: 'AAAA' })).status);
    expect(codes).toEqual([400, 400, 429]);
    const limited = await post({});
    expect(limited.headers.get('retry-after')).toMatch(/^\d+$/);
    expect((await limited.json()).error.code).toBe('rate_limited');

    const reads: number[] = [];
    for (let i = 0; i < 4; i++) reads.push((await get('board=all-time')).status);
    expect(reads).toEqual([200, 200, 200, 429]);
    // Health is not limited.
    expect((await fetch(`${base}/api/health`)).status).toBe(200);
  });
});
