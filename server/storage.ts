/**
 * Leaderboard storage. Two implementations of IStorage:
 *   - PgStorage (./pgStorage.ts, Drizzle + Postgres) when DATABASE_URL is set;
 *   - MemStorage (this file) otherwise: in-memory, optionally persisted to a
 *     JSON file (LEADERBOARD_DATA_FILE, default .data/leaderboard.json) so the
 *     game works out of the box without a database.
 *
 * Semantics shared by both (and covered by the same test suite):
 *   - one row per (board, date, player) holding the player's best verified run;
 *     a lower or equal score never replaces it (the name is refreshed though);
 *   - every accepted run's resultHash is remembered: the same outcome submitted
 *     again by the same player is a 'duplicate' (idempotent retry), by another
 *     player it is 'claimed' (rejected by the API);
 *   - ranking: score desc, then earliest createdAt, then id; equal scores share
 *     a rank (rank = 1 + number of players with a strictly higher score).
 */
import fs from 'fs';
import path from 'path';
import type { Board } from '@shared/api';

export interface VerifiedScore {
  board: Board;
  /** '' for all-time, else 'YYYY-MM-DD'. */
  date: string;
  playerId: string;
  name: string;
  score: number;
  depth: number;
  gems: number;
  bestCombo: number;
  ticks: number;
  seed: number;
  rulesVersion: string;
  replayHash: string;
  resultHash: string;
  replay: string;
}

export interface RankedEntry {
  rank: number;
  playerId: string;
  name: string;
  score: number;
  depth: number;
  bestCombo: number;
  createdAt: Date;
}

export interface KnownRun {
  playerId: string;
  board: Board;
  date: string;
  score: number;
  depth: number;
  gems: number;
  bestCombo: number;
  ticks: number;
}

export type SubmitOutcome =
  | { outcome: 'inserted' | 'improved' | 'kept' | 'duplicate'; entry: RankedEntry }
  | { outcome: 'claimed'; entry: null };

export interface IStorage {
  readonly kind: 'memory' | 'postgres';
  /** Look up an accepted run by the hash of its canonical replay bytes (fast duplicate path, no re-simulation). */
  findRunByReplayHash(replayHash: string): Promise<KnownRun | null>;
  /** Atomically: claim the result hash, then insert / improve / keep the player's best. */
  submitScore(score: VerifiedScore, now: Date): Promise<SubmitOutcome>;
  getLeaderboard(board: Board, date: string, limit: number, offset: number): Promise<{ total: number; entries: RankedEntry[] }>;
  getPlayerEntry(board: Board, date: string, playerId: string): Promise<RankedEntry | null>;
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------
// In-memory implementation
// ---------------------------------------------------------------------------

interface MemRow extends Omit<VerifiedScore, 'resultHash'> {
  id: number;
  createdAt: Date;
}

interface MemRun extends KnownRun {
  resultHash: string;
  replayHash: string;
}

interface PersistedFile {
  version: 1;
  nextId: number;
  rows: (Omit<MemRow, 'createdAt'> & { createdAt: string })[];
  runs: MemRun[];
}

const boardKey = (board: string, date: string) => `${board}|${date}`;

function compareRows(a: MemRow, b: MemRow): number {
  return b.score - a.score || a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id;
}

export interface MemStorageOptions {
  /** JSON file to load from and persist to (null = memory only). */
  file?: string | null;
  /** Debounce for persistence writes (ms). */
  persistDelayMs?: number;
}

export class MemStorage implements IStorage {
  readonly kind = 'memory' as const;
  private boards = new Map<string, Map<string, MemRow>>();
  private sorted = new Map<string, MemRow[]>();
  private runsByResult = new Map<string, MemRun>();
  private runsByReplay = new Map<string, MemRun>();
  private nextId = 1;
  private readonly file: string | null;
  private readonly persistDelayMs: number;
  private persistTimer: NodeJS.Timeout | null = null;

  constructor(opts: MemStorageOptions = {}) {
    this.file = opts.file ?? null;
    this.persistDelayMs = opts.persistDelayMs ?? 1000;
    if (this.file) this.load(this.file);
  }

  async findRunByReplayHash(replayHash: string): Promise<KnownRun | null> {
    const r = this.runsByReplay.get(replayHash);
    return r ? { ...r } : null;
  }

  async submitScore(s: VerifiedScore, now: Date): Promise<SubmitOutcome> {
    const known = this.runsByResult.get(s.resultHash);
    if (known && known.playerId !== s.playerId) return { outcome: 'claimed', entry: null };

    const key = boardKey(s.board, s.date);
    let board = this.boards.get(key);
    if (!board) this.boards.set(key, (board = new Map()));
    const existing = board.get(s.playerId);

    let outcome: 'inserted' | 'improved' | 'kept' | 'duplicate';
    if (known) {
      outcome = 'duplicate';
    } else {
      const run: MemRun = {
        playerId: s.playerId, board: s.board, date: s.date, score: s.score, depth: s.depth, gems: s.gems,
        bestCombo: s.bestCombo, ticks: s.ticks, resultHash: s.resultHash, replayHash: s.replayHash,
      };
      this.runsByResult.set(s.resultHash, run);
      if (!this.runsByReplay.has(s.replayHash)) this.runsByReplay.set(s.replayHash, run);
      outcome = !existing ? 'inserted' : s.score > existing.score ? 'improved' : 'kept';
    }

    if (outcome === 'inserted' || outcome === 'improved') {
      const { resultHash: _r, ...rest } = s;
      board.set(s.playerId, { ...rest, id: existing?.id ?? this.nextId++, createdAt: now });
    } else if (existing && existing.name !== s.name) {
      existing.name = s.name;
    }
    this.sorted.delete(key);
    this.schedulePersist();
    const entry = await this.getPlayerEntry(s.board, s.date, s.playerId);
    return { outcome, entry: entry! };
  }

  private sortedRows(board: Board, date: string): MemRow[] {
    const key = boardKey(board, date);
    let rows = this.sorted.get(key);
    if (!rows) {
      rows = Array.from(this.boards.get(key)?.values() ?? []).sort(compareRows);
      this.sorted.set(key, rows);
    }
    return rows;
  }

  private ranked(rows: MemRow[], index: number): RankedEntry {
    // Equal scores share the rank of the first row with that score.
    let first = index;
    while (first > 0 && rows[first - 1].score === rows[index].score) first--;
    const r = rows[index];
    return { rank: first + 1, playerId: r.playerId, name: r.name, score: r.score, depth: r.depth, bestCombo: r.bestCombo, createdAt: r.createdAt };
  }

  async getLeaderboard(board: Board, date: string, limit: number, offset: number) {
    const rows = this.sortedRows(board, date);
    const entries: RankedEntry[] = [];
    for (let i = offset; i < Math.min(rows.length, offset + limit); i++) entries.push(this.ranked(rows, i));
    return { total: rows.length, entries };
  }

  async getPlayerEntry(board: Board, date: string, playerId: string): Promise<RankedEntry | null> {
    const row = this.boards.get(boardKey(board, date))?.get(playerId);
    if (!row) return null;
    const rows = this.sortedRows(board, date);
    return this.ranked(rows, rows.indexOf(row));
  }

  async close(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
      this.persistNow();
    }
  }

  // --- persistence -------------------------------------------------------

  private schedulePersist() {
    if (!this.file || this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistNow();
    }, this.persistDelayMs);
    this.persistTimer.unref?.();
  }

  persistNow() {
    if (!this.file) return;
    const data: PersistedFile = {
      version: 1,
      nextId: this.nextId,
      rows: Array.from(this.boards.values()).flatMap((b) => Array.from(b.values()).map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }))),
      runs: Array.from(this.runsByResult.values()),
    };
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error('[storage] could not persist leaderboard file:', (e as Error).message);
    }
  }

  private load(file: string) {
    let raw: unknown;
    try {
      if (!fs.existsSync(file)) return;
      raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      console.error('[storage] ignoring unreadable leaderboard file:', (e as Error).message);
      return;
    }
    const d = raw as Partial<PersistedFile>;
    if (!d || d.version !== 1 || !Array.isArray(d.rows) || !Array.isArray(d.runs)) return;
    const str = (v: unknown) => typeof v === 'string';
    const int = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v);
    for (const r of d.rows) {
      if (!r || !str(r.board) || !str(r.date) || !str(r.playerId) || !str(r.name) || !int(r.score) || !int(r.id)) continue;
      if (r.board !== 'all-time' && r.board !== 'daily') continue;
      const createdAt = new Date(r.createdAt);
      if (Number.isNaN(createdAt.getTime())) continue;
      const key = boardKey(r.board, r.date);
      if (!this.boards.has(key)) this.boards.set(key, new Map());
      this.boards.get(key)!.set(r.playerId, {
        id: r.id, board: r.board, date: r.date, playerId: r.playerId, name: r.name, score: r.score,
        depth: Number(r.depth) || 0, gems: Number(r.gems) || 0, bestCombo: Number(r.bestCombo) || 0, ticks: Number(r.ticks) || 0,
        seed: Number(r.seed) || 0, rulesVersion: String(r.rulesVersion), replayHash: String(r.replayHash), replay: String(r.replay ?? ''),
        createdAt,
      });
      this.nextId = Math.max(this.nextId, r.id + 1);
    }
    for (const run of d.runs) {
      if (!run || !str(run.resultHash) || !str(run.replayHash) || !str(run.playerId)) continue;
      const clean: MemRun = {
        playerId: run.playerId, board: run.board === 'daily' ? 'daily' : 'all-time', date: String(run.date ?? ''),
        score: Number(run.score) || 0, depth: Number(run.depth) || 0, gems: Number(run.gems) || 0,
        bestCombo: Number(run.bestCombo) || 0, ticks: Number(run.ticks) || 0, resultHash: run.resultHash, replayHash: run.replayHash,
      };
      this.runsByResult.set(clean.resultHash, clean);
      if (!this.runsByReplay.has(clean.replayHash)) this.runsByReplay.set(clean.replayHash, clean);
    }
    if (int(d.nextId)) this.nextId = Math.max(this.nextId, d.nextId!);
  }
}

/** DATABASE_URL set -> Postgres, else in-memory (persisted to LEADERBOARD_DATA_FILE / .data/leaderboard.json unless set to 'off'). */
export async function createStorage(env: NodeJS.ProcessEnv = process.env): Promise<IStorage> {
  if (env.DATABASE_URL) {
    const { PgStorage } = await import('./pgStorage');
    return PgStorage.connect(env.DATABASE_URL);
  }
  const file = env.LEADERBOARD_DATA_FILE === 'off' ? null : path.resolve(env.LEADERBOARD_DATA_FILE || '.data/leaderboard.json');
  return new MemStorage({ file });
}
