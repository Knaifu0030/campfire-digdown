import { describe, it, expect, beforeEach, vi } from 'vitest';
import { checkPlayerName, sanitizePlayerName } from '@shared/playerName';
import { encodeReplay, type Replay } from '../replay';
import { IDENTITY_MODIFIERS } from '../../sim/modifiers';
import { RULES_VERSION } from '../rulesVersion';

function mockStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
    removeItem: (k: string) => {
      data.delete(k);
    },
  });
  return data;
}

const replay = (seed: number): Replay => ({
  rulesVersion: RULES_VERSION, mode: 'normal', seed, modifiers: { ...IDENTITY_MODIFIERS }, ticks: 500, events: [{ tick: 3, mask: 1 }],
});

const okResponse = (score: number) => ({
  board: 'all-time', date: null, outcome: 'inserted', claimMatched: true,
  verified: { score, depth: 5, gems: 0, bestCombo: 0, ticks: 500 },
  entry: { rank: 4, name: 'Me', score, depth: 5, bestCombo: 0, createdAt: '2026-11-30T00:00:00.000Z' },
});

function mockFetch(handler: (url: string, init?: RequestInit) => { status: number; body: unknown } | 'network') {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const r = handler(url, init);
    if (r === 'network') throw new TypeError('Failed to fetch');
    return { ok: r.status < 400, status: r.status, json: async () => r.body } as Response;
  });
  return calls;
}

describe('player names (shared rules)', () => {
  it.each([
    ['  Dig   Dug ', 'Dig Dug'],
    ['a\u0000b​c', 'abc'],
    ['ＡＢＣ', 'ABC'],
    ['Zoë_99-x', 'Zoë_99-x'],
    ['<script>', 'script'],
    ['abcdefghijklmnopqrstuvwxyz', 'abcdefghijklmnop'],
  ])('sanitises %j -> %j', (raw, out) => {
    expect(sanitizePlayerName(raw)).toBe(out);
  });

  it('rejects empty, non-strings, overlong input and blocked words', () => {
    expect(checkPlayerName('   ')).toEqual({ ok: false, reason: 'invalid' });
    expect(checkPlayerName(42)).toEqual({ ok: false, reason: 'invalid' });
    expect(checkPlayerName('x'.repeat(65))).toEqual({ ok: false, reason: 'invalid' });
    expect(checkPlayerName('F u c k')).toEqual({ ok: false, reason: 'blocked' });
    expect(checkPlayerName('sh1t')).toEqual({ ok: false, reason: 'blocked' });
    expect(checkPlayerName('Scott')).toEqual({ ok: true, name: 'Scott' });
  });

  it('is fast on hostile input (no ReDoS)', () => {
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) sanitizePlayerName(' '.repeat(30) + '\t'.repeat(30) + '!');
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

describe('net client', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  it('keeps the run pending until a name is set, then submits it', async () => {
    const data = mockStorage();
    const calls = mockFetch(() => ({ status: 200, body: okResponse(321) }));
    const net = await import('..');
    net.onRunFinished(replay(1), { score: 321, depth: 5 });
    expect(net.useNetStore.getState()).toMatchObject({ status: 'needs-name', pendingCount: 1 });
    expect(calls).toHaveLength(0);

    expect(net.setPlayerName('   ')).toEqual({ ok: false, reason: 'invalid' });
    expect(net.setPlayerName(' Me ')).toEqual({ ok: true, name: 'Me' });
    await net.flushPending();
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toMatchObject({ name: 'Me', playerId: net.getPlayerId(), replay: encodeReplay(replay(1)), claimed: { score: 321, depth: 5 } });
    expect(net.useNetStore.getState()).toMatchObject({ status: 'submitted', pendingCount: 0, lastSubmission: { rank: 4, board: 'all-time', score: 321, isBest: true } });
    expect(data.has(net.PENDING_KEY)).toBe(false);
    // The player id is stable.
    expect(data.get('digdown.net.playerId')).toBe(net.getPlayerId());
  });

  it('queues runs while offline, retries later, drops final rejections, caps the queue', async () => {
    const data = mockStorage({ 'digdown.net.name': 'Me' });
    let mode: 'down' | 'up' | 'reject' = 'down';
    const calls = mockFetch(() => (mode === 'down' ? 'network' : mode === 'up' ? { status: 200, body: okResponse(1) } : { status: 422, body: { error: { code: 'illegal_modifiers', message: 'no' } } }));
    const net = await import('..');
    for (let i = 0; i < 7; i++) {
      net.onRunFinished(replay(i));
      await net.flushPending();
    }
    expect(net.useNetStore.getState()).toMatchObject({ status: 'queued', pendingCount: net.MAX_PENDING, lastError: { code: 'network' } });
    expect(JSON.parse(data.get(net.PENDING_KEY)!)).toHaveLength(net.MAX_PENDING);

    mode = 'reject';
    calls.length = 0;
    await net.flushPending();
    expect(calls).toHaveLength(net.MAX_PENDING);
    expect(net.useNetStore.getState()).toMatchObject({ status: 'error', pendingCount: 0, lastError: { code: 'illegal_modifiers' } });

    mode = 'up';
    net.onRunFinished(replay(100));
    await net.flushPending();
    expect(net.useNetStore.getState()).toMatchObject({ status: 'submitted', pendingCount: 0 });
  });

  it('an empty flush (as at launch) does not wedge later flushes', async () => {
    mockStorage({ 'digdown.net.name': 'Me' });
    const calls = mockFetch(() => ({ status: 200, body: okResponse(5) }));
    const net = await import('..');
    await net.flushPending(); // nothing queued: resolves without any await inside
    net.onRunFinished(replay(1));
    await net.flushPending();
    expect(calls).toHaveLength(1);
    expect(net.useNetStore.getState()).toMatchObject({ status: 'submitted', pendingCount: 0 });
  });

  it('keeps the run when the server rejects the name', async () => {
    mockStorage({ 'digdown.net.name': 'Me' });
    mockFetch(() => ({ status: 422, body: { error: { code: 'name_rejected', message: 'no' } } }));
    const net = await import('..');
    net.onRunFinished(replay(1));
    await net.flushPending();
    expect(net.useNetStore.getState()).toMatchObject({ status: 'needs-name', pendingCount: 1 });
  });

  it('resets a stale status when a run finishes without a replay', async () => {
    mockStorage({ 'digdown.net.name': 'Me' });
    mockFetch(() => ({ status: 200, body: okResponse(5) }));
    const net = await import('..');
    net.onRunFinished(replay(1));
    await net.flushPending();
    expect(net.useNetStore.getState().status).toBe('submitted');
    net.onRunFinished(null);
    expect(net.useNetStore.getState()).toMatchObject({ status: 'idle', lastSubmission: null, lastError: null });
  });

  it('survives broken storage and a broken fetch', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    });
    vi.stubGlobal('fetch', () => {
      throw new Error('boom');
    });
    const net = await import('..');
    expect(() => net.onRunFinished(replay(1))).not.toThrow();
    expect(net.getPlayerId()).toMatch(/^[0-9a-f-]{36}$/);
    const lb = await net.fetchLeaderboard({ board: 'all-time' });
    expect(lb).toMatchObject({ ok: false, error: { code: 'network' } });
  });

  it('assisted runs (assist slow mode) are never queued or submitted', async () => {
    const data = mockStorage({ 'digdown.net.name': 'Me' });
    const calls = mockFetch(() => ({ status: 200, body: okResponse(1) }));
    const net = await import('..');
    net.onRunFinished(replay(1), { score: 1, depth: 5 }, { assist: true });
    await net.flushPending();
    expect(calls).toHaveLength(0);
    expect(data.has(net.PENDING_KEY)).toBe(false);
    expect(net.useNetStore.getState()).toMatchObject({ status: 'assist-run', pendingCount: 0 });
    // The next normal run submits as usual.
    net.onRunFinished(replay(2), { score: 1, depth: 5 }, { assist: false });
    await net.flushPending();
    expect(calls).toHaveLength(1);
    expect(net.useNetStore.getState()).toMatchObject({ status: 'submitted' });
  });

  it('native app without an API base stays quiet: no fetches, status disabled', async () => {
    mockStorage({ 'digdown.net.name': 'Me' });
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true } });
    const calls = mockFetch(() => ({ status: 200, body: okResponse(1) }));
    const net = await import('..');
    expect(net.isNetEnabled()).toBe(false);
    net.onRunFinished(replay(1), { score: 1, depth: 5 });
    await net.flushPending();
    const lb = await net.fetchLeaderboard({ board: 'all-time' });
    const sub = await net.submitRun(replay(1));
    expect(calls).toHaveLength(0);
    expect(lb).toMatchObject({ ok: false, error: { code: 'disabled' } });
    expect(sub).toMatchObject({ ok: false, error: { code: 'disabled' } });
    expect(net.useNetStore.getState()).toMatchObject({ status: 'disabled' });
    // setApiBase still works (e.g. configured at runtime).
    net.setApiBase('https://api.example.test/');
    expect(net.isNetEnabled()).toBe(true);
    await net.fetchLeaderboard({ board: 'all-time' });
    expect(calls[0].url.startsWith('https://api.example.test/api/leaderboard?')).toBe(true);
  });

  it('defaults the API base to VITE_API_BASE (native/config.ts API_BASE)', async () => {
    mockStorage();
    vi.stubEnv('VITE_API_BASE', 'https://digdown.example.test/');
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true } });
    const calls = mockFetch(() => ({ status: 200, body: { board: 'all-time', date: null, total: 0, limit: 10, offset: 0, entries: [], me: null } }));
    try {
      const net = await import('..');
      expect(net.getApiBase()).toBe('https://digdown.example.test');
      expect(net.isNetEnabled()).toBe(true);
      await net.fetchLeaderboard({ board: 'all-time' });
      expect(calls[0].url.startsWith('https://digdown.example.test/api/leaderboard?')).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('fetchLeaderboard builds the query with the local player id', async () => {
    mockStorage();
    const calls = mockFetch(() => ({ status: 200, body: { board: 'daily', date: '2026-11-30', total: 0, limit: 10, offset: 0, entries: [], me: null } }));
    const net = await import('..');
    const r = await net.fetchLeaderboard({ board: 'daily', date: '2026-11-30', limit: 10 });
    expect(r.ok).toBe(true);
    expect(calls[0].url).toBe(`/api/leaderboard?board=daily&date=2026-11-30&limit=10&player=${net.getPlayerId()}`);
  });
});
