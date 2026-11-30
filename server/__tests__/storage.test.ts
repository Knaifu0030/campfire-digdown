/**
 * One behavioural suite, run against MemStorage always and against PgStorage
 * when TEST_DATABASE_URL points at a (throwaway!) Postgres database: the suite
 * applies the migrations and TRUNCATES the tables.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { MemStorage, type IStorage, type VerifiedScore } from '../storage';
import { uuid } from './helpers';

let n = 0;
function score(p: Partial<VerifiedScore>): VerifiedScore {
  n++;
  return {
    board: 'all-time', date: '', playerId: uuid(1), name: 'Player', score: 100, depth: 10, gems: 1, bestCombo: 2, ticks: 1000,
    seed: 1, rulesVersion: 'test', replayHash: `replay-${n}`, resultHash: `result-${n}`, replay: 'RA', ...p,
  };
}
const t = (s: number) => new Date(Date.UTC(2026, 10, 30, 0, 0, s));

function suite(label: string, make: () => Promise<IStorage & { truncateAll?: () => Promise<void> }>, enabled = true) {
  describe.skipIf(!enabled)(`storage: ${label}`, () => {
    let st: IStorage & { truncateAll?: () => Promise<void> };
    beforeAll(async () => {
      st = await make();
    });
    beforeEach(async () => {
      if (st.truncateAll) await st.truncateAll();
      else st = await make();
    });
    afterAll(async () => {
      await st?.close();
    });

    it('insert / keep lower / improve / duplicate / claimed', async () => {
      const a = uuid(1);
      const first = score({ playerId: a, score: 500, name: 'Ann' });
      expect(await st.submitScore(first, t(1))).toMatchObject({ outcome: 'inserted', entry: { rank: 1, score: 500, name: 'Ann' } });

      const lower = await st.submitScore(score({ playerId: a, score: 300, name: 'Ann2' }), t(2));
      expect(lower).toMatchObject({ outcome: 'kept', entry: { score: 500, name: 'Ann2' } });
      expect(lower.entry!.createdAt.getTime()).toBe(t(1).getTime());

      const equal = await st.submitScore(score({ playerId: a, score: 500 }), t(3));
      expect(equal).toMatchObject({ outcome: 'kept', entry: { score: 500 } });

      expect(await st.submitScore(score({ playerId: a, score: 900, depth: 77 }), t(4))).toMatchObject({ outcome: 'improved', entry: { score: 900, depth: 77, rank: 1 } });

      expect(await st.submitScore({ ...first, name: 'Ann' }, t(5))).toMatchObject({ outcome: 'duplicate', entry: { score: 900 } });
      expect(await st.submitScore({ ...first, playerId: uuid(2) }, t(6))).toEqual({ outcome: 'claimed', entry: null });
      expect(await st.getPlayerEntry('all-time', '', uuid(2))).toBeNull();

      expect(await st.findRunByReplayHash(first.replayHash)).toMatchObject({ playerId: a, score: 500, board: 'all-time', date: '' });
      expect(await st.findRunByReplayHash('nope')).toBeNull();
      const lb = await st.getLeaderboard('all-time', '', 10, 0);
      expect(lb.total).toBe(1);
    });

    it('orders by score, then earliest; ties share a rank; pagination keeps ranks', async () => {
      await st.submitScore(score({ playerId: uuid(1), name: 'A', score: 100 }), t(10));
      await st.submitScore(score({ playerId: uuid(2), name: 'B', score: 200 }), t(20));
      await st.submitScore(score({ playerId: uuid(3), name: 'C', score: 100 }), t(5));
      await st.submitScore(score({ playerId: uuid(4), name: 'D', score: 50 }), t(1));
      await st.submitScore(score({ playerId: uuid(5), name: 'E', score: 100 }), t(30));

      const all = await st.getLeaderboard('all-time', '', 50, 0);
      expect(all.total).toBe(5);
      expect(all.entries.map((e) => [e.name, e.rank])).toEqual([['B', 1], ['C', 2], ['A', 2], ['E', 2], ['D', 5]]);

      const page = await st.getLeaderboard('all-time', '', 2, 2);
      expect(page.entries.map((e) => [e.name, e.rank])).toEqual([['A', 2], ['E', 2]]);
      const last = await st.getLeaderboard('all-time', '', 2, 4);
      expect(last.entries.map((e) => [e.name, e.rank])).toEqual([['D', 5]]);
      expect((await st.getLeaderboard('all-time', '', 2, 10)).entries).toEqual([]);

      expect(await st.getPlayerEntry('all-time', '', uuid(5))).toMatchObject({ name: 'E', rank: 2, score: 100 });
      expect(await st.getPlayerEntry('all-time', '', uuid(4))).toMatchObject({ rank: 5 });
    });

    it('keeps daily boards separate per date and from all-time', async () => {
      await st.submitScore(score({ board: 'daily', date: '2026-11-29', playerId: uuid(1), score: 10 }), t(1));
      await st.submitScore(score({ board: 'daily', date: '2026-11-30', playerId: uuid(1), score: 20 }), t(2));
      await st.submitScore(score({ board: 'all-time', playerId: uuid(1), score: 30 }), t(3));
      expect((await st.getLeaderboard('daily', '2026-11-29', 10, 0)).entries.map((e) => e.score)).toEqual([10]);
      expect((await st.getLeaderboard('daily', '2026-11-30', 10, 0)).entries.map((e) => e.score)).toEqual([20]);
      expect((await st.getLeaderboard('all-time', '', 10, 0)).entries.map((e) => e.score)).toEqual([30]);
      expect((await st.getLeaderboard('daily', '2026-11-28', 10, 0)).total).toBe(0);
    });

    it('hasPlayer: any board', async () => {
      expect(await st.hasPlayer(uuid(1))).toBe(false);
      await st.submitScore(score({ board: 'daily', date: '2026-11-29', playerId: uuid(1), score: 10 }), t(1));
      expect(await st.hasPlayer(uuid(1))).toBe(true);
      expect(await st.hasPlayer(uuid(2))).toBe(false);
    });

    it('pruneDailyBoardsBefore deletes old daily boards and their run hashes only', async () => {
      const old = score({ board: 'daily', date: '2026-08-01', playerId: uuid(1), score: 10 });
      await st.submitScore(old, t(1));
      await st.submitScore(score({ board: 'daily', date: '2026-11-29', playerId: uuid(1), score: 20 }), t(2));
      await st.submitScore(score({ board: 'all-time', playerId: uuid(1), score: 30 }), t(3));
      expect(await st.pruneDailyBoardsBefore('2026-09-01')).toBe(1);
      expect((await st.getLeaderboard('daily', '2026-08-01', 10, 0)).total).toBe(0);
      expect((await st.getLeaderboard('daily', '2026-11-29', 10, 0)).total).toBe(1);
      expect((await st.getLeaderboard('all-time', '', 10, 0)).total).toBe(1);
      expect(await st.findRunByReplayHash(old.replayHash)).toBeNull();
      expect(await st.pruneDailyBoardsBefore('2026-09-01')).toBe(0);
    });
  });
}

suite('memory', async () => new MemStorage());

const pgUrl = process.env.TEST_DATABASE_URL;
suite(
  'postgres',
  async () => {
    const { PgStorage } = await import('../pgStorage');
    const st = await PgStorage.connect(pgUrl!, { max: 4 });
    await st.migrate();
    await st.truncateAll();
    return st;
  },
  !!pgUrl,
);

describe('MemStorage persistence', () => {
  it('writes a JSON file and loads it back; ignores garbage', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'digdown-lb-'));
    const file = path.join(dir, 'lb.json');
    const a = new MemStorage({ file, persistDelayMs: 5 });
    const s = score({ playerId: uuid(9), score: 1234, name: 'Zed' });
    await a.submitScore(s, t(1));
    await a.close();
    const b = new MemStorage({ file });
    expect(await b.getPlayerEntry('all-time', '', uuid(9))).toMatchObject({ name: 'Zed', score: 1234, rank: 1 });
    expect(await b.submitScore({ ...s, playerId: uuid(10) }, t(2))).toMatchObject({ outcome: 'claimed' });

    fs.writeFileSync(file, '{"version":1,"rows":[{"__proto__":{"polluted":true},"board":"x"}],"runs":"nope"}');
    const c = new MemStorage({ file });
    expect((await c.getLeaderboard('all-time', '', 10, 0)).total).toBe(0);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('persists asynchronously, serialised, flushed on close; replay bodies only for the top rows', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'digdown-lb-'));
    const file = path.join(dir, 'lb.json');
    const a = new MemStorage({ file, persistDelayMs: 60_000, replayKeepTop: 2 });
    for (let i = 1; i <= 5; i++) await a.submitScore(score({ playerId: uuid(i), score: i * 100, replay: `REPLAY-${i}` }), t(i));
    expect(fs.existsSync(file)).toBe(false); // debounced, nothing written synchronously
    // Concurrent flushes never overlap and leave a complete file.
    await Promise.all([a.persistNow(), a.persistNow(), a.close()]);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(saved.rows).toHaveLength(5);
    const bodies = Object.fromEntries(saved.rows.map((r: { playerId: string; replay: string }) => [r.playerId, r.replay]));
    expect(bodies[uuid(5)]).toBe('REPLAY-5');
    expect(bodies[uuid(4)]).toBe('REPLAY-4');
    expect(bodies[uuid(3)]).toBe('');
    expect(bodies[uuid(1)]).toBe('');
    expect(saved.runs).toHaveLength(5); // hashes are kept for every row
    expect(fs.readdirSync(dir)).toEqual(['lb.json']); // no tmp file left behind
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('MemStorage retention', () => {
  it('keeps the best N rows per board; dropped rows lose their hashes; the submitter still gets a rank', async () => {
    const st = new MemStorage({ maxRowsPerBoard: 3 });
    for (let i = 1; i <= 3; i++) await st.submitScore(score({ playerId: uuid(i), score: i * 100 }), t(i));
    const low = score({ playerId: uuid(9), score: 50 });
    const r = await st.submitScore(low, t(10));
    expect(r).toMatchObject({ outcome: 'inserted', entry: { rank: 4, score: 50 } });
    expect(await st.getPlayerEntry('all-time', '', uuid(9))).toBeNull();
    expect(await st.findRunByReplayHash(low.replayHash)).toBeNull();

    // A better run pushes out the current last row (uuid(1), 100).
    await st.submitScore(score({ playerId: uuid(4), score: 400 }), t(11));
    expect((await st.getLeaderboard('all-time', '', 10, 0)).entries.map((e) => e.score)).toEqual([400, 300, 200]);
    expect(await st.getPlayerEntry('all-time', '', uuid(1))).toBeNull();
    expect(await st.hasPlayer(uuid(1))).toBe(false);
    expect(st.stats()).toMatchObject({ rows: 3, runs: 3, replayHashes: 3 });
  });

  it('bounds remembered outcome hashes per row but always keeps the best', async () => {
    const st = new MemStorage({ maxRunsPerRow: 3 });
    const best = score({ playerId: uuid(1), score: 1000 });
    await st.submitScore(best, t(1));
    for (let i = 0; i < 10; i++) await st.submitScore(score({ playerId: uuid(1), score: 10 + i }), t(2 + i));
    expect(st.stats().runs).toBe(3);
    expect(await st.findRunByReplayHash(best.replayHash)).toMatchObject({ score: 1000 });
    expect(await st.submitScore({ ...best, playerId: uuid(2) }, t(30))).toEqual({ outcome: 'claimed', entry: null });
  });

  it('prunes daily boards older than the retention window on submit and on load', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'digdown-lb-'));
    const file = path.join(dir, 'lb.json');
    const a = new MemStorage({ file, dailyRetentionDays: 10, now: () => new Date('2026-11-30T00:00:00Z') });
    await a.submitScore(score({ board: 'daily', date: '2026-11-25', playerId: uuid(1) }), new Date('2026-11-25T12:00:00Z'));
    await a.submitScore(score({ board: 'daily', date: '2026-11-15', playerId: uuid(1) }), new Date('2026-11-15T12:00:00Z'));
    // A submission on 2026-11-30 prunes boards before 2026-11-20.
    await a.submitScore(score({ board: 'daily', date: '2026-11-30', playerId: uuid(1) }), new Date('2026-11-30T12:00:00Z'));
    expect((await a.getLeaderboard('daily', '2026-11-15', 10, 0)).total).toBe(0);
    expect((await a.getLeaderboard('daily', '2026-11-25', 10, 0)).total).toBe(1);
    await a.close();

    const b = new MemStorage({ file, dailyRetentionDays: 10, now: () => new Date('2026-12-07T00:00:00Z') });
    expect((await b.getLeaderboard('daily', '2026-11-25', 10, 0)).total).toBe(0);
    expect((await b.getLeaderboard('daily', '2026-11-30', 10, 0)).total).toBe(1);
    expect(b.stats()).toMatchObject({ boards: 1, rows: 1, runs: 1 });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('applies the limits to an older, larger file on load', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'digdown-lb-'));
    const file = path.join(dir, 'lb.json');
    const a = new MemStorage({ file });
    for (let i = 1; i <= 6; i++) await a.submitScore(score({ playerId: uuid(i), score: i, replay: 'R'.repeat(100) }), t(i));
    await a.close();
    const b = new MemStorage({ file, maxRowsPerBoard: 4, replayKeepTop: 1 });
    expect(b.stats()).toMatchObject({ rows: 4, replayBodies: 1, runs: 4 });
    expect((await b.getLeaderboard('all-time', '', 10, 0)).entries.map((e) => e.score)).toEqual([6, 5, 4, 3]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
