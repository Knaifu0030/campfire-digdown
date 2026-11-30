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
});
