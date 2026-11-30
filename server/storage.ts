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
 *     a rank (rank = 1 + number of players with a strictly higher score);
 *   - hasPlayer(id): the id has a row on any board (the per-IP cap on new
 *     player ids never counts a returning player as new);
 *   - pruneDailyBoardsBefore(date): deletes daily boards dated before `date`.
 *
 * MemStorage retention (bounded memory and file size):
 *   - at most maxRowsPerBoard rows per board/date (LEADERBOARD_MAX_ROWS_PER_BOARD,
 *     default 5000): the best N are kept; a row that falls outside is dropped
 *     (that player's `me` is then null);
 *   - daily boards older than dailyRetentionDays (LEADERBOARD_DAILY_RETENTION_DAYS,
 *     default 90) are pruned (checked on load and on each submission);
 *   - outcome/replay hashes are kept only while their row exists, at most
 *     maxRunsPerRow per row (the current best's always);
 *   - replay bodies are kept only for the top replayKeepTop (100) rows of each
 *     board, in memory and in the file. Nothing in the server reads replay
 *     bodies back (the API returns numbers only; dedupe uses hashes): they are
 *     kept for the top of each board for manual audit / re-verification.
 *   - persistence is async (write a tmp file + rename), serialised, debounced,
 *     and flushed by close() (called on SIGTERM/SIGINT).
 */
import fs from 'fs';
import path from 'path';
import type { Board } from '@shared/api';
import { envInt } from './newPlayers';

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
  /** True when this player id has a row on any board. */
  hasPlayer(playerId: string): Promise<boolean>;
  /** Delete daily boards (rows and run hashes) dated strictly before `dateKey` (YYYY-MM-DD). Returns the rows deleted. */
  pruneDailyBoardsBefore(dateKey: string): Promise<number>;
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------
// In-memory implementation
// ---------------------------------------------------------------------------

type MemRow = Omit<VerifiedScore, 'resultHash'> & {
  id: number;
  createdAt: Date;
};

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
const splitBoardKey = (key: string): [Board, string] => {
  const i = key.indexOf('|');
  return [key.slice(0, i) as Board, key.slice(i + 1)];
};
const rowKey = (board: string, date: string, playerId: string) => `${board}|${date}|${playerId}`;

function compareRows(a: MemRow, b: MemRow): number {
  return b.score - a.score || a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id;
}

/** UTC date key `days` before `now` (same format as meta/daily dailyDateKey). */
export function dateKeyDaysBefore(now: Date, days: number): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

export const DEFAULT_MAX_ROWS_PER_BOARD = 5000;
export const DEFAULT_DAILY_RETENTION_DAYS = 90;
export const DEFAULT_REPLAY_KEEP_TOP = 100;
export const DEFAULT_MAX_RUNS_PER_ROW = 16;

export interface MemStorageOptions {
  /** JSON file to load from and persist to (null = memory only). */
  file?: string | null;
  /** Debounce for persistence writes (ms). */
  persistDelayMs?: number;
  maxRowsPerBoard?: number;
  dailyRetentionDays?: number;
  /** Replay bodies are kept for this many top rows per board. */
  replayKeepTop?: number;
  /** Outcome hashes remembered per row (the best run's is always kept). */
  maxRunsPerRow?: number;
  /** Clock for the daily-board pruning done on load (default: now). */
  now?: () => Date;
}

export class MemStorage implements IStorage {
  readonly kind = 'memory' as const;
  private boards = new Map<string, Map<string, MemRow>>();
  private sorted = new Map<string, MemRow[]>();
  private runsByResult = new Map<string, MemRun>();
  private runsByReplay = new Map<string, MemRun>();
  /** resultHashes of each row's runs, oldest first. */
  private runsByRow = new Map<string, string[]>();
  private nextId = 1;
  private readonly file: string | null;
  private readonly persistDelayMs: number;
  private readonly maxRowsPerBoard: number;
  private readonly dailyRetentionDays: number;
  private readonly replayKeepTop: number;
  private readonly maxRunsPerRow: number;
  private persistTimer: NodeJS.Timeout | null = null;
  private dirty = false;
  private writing: Promise<void> | null = null;
  private lastPruneCutoff = '';

  constructor(opts: MemStorageOptions = {}) {
    this.file = opts.file ?? null;
    this.persistDelayMs = opts.persistDelayMs ?? 1000;
    this.maxRowsPerBoard = Math.max(1, opts.maxRowsPerBoard ?? DEFAULT_MAX_ROWS_PER_BOARD);
    this.dailyRetentionDays = Math.max(1, opts.dailyRetentionDays ?? DEFAULT_DAILY_RETENTION_DAYS);
    this.replayKeepTop = Math.max(0, opts.replayKeepTop ?? DEFAULT_REPLAY_KEEP_TOP);
    this.maxRunsPerRow = Math.max(1, opts.maxRunsPerRow ?? DEFAULT_MAX_RUNS_PER_ROW);
    if (this.file) {
      this.load(this.file);
      // Apply the current limits to whatever the file held (it may predate them).
      this.pruneExpiredDailies((opts.now ?? (() => new Date()))());
      Array.from(this.boards.keys()).forEach((key) => this.enforceBoardLimits(key));
    }
  }

  async findRunByReplayHash(replayHash: string): Promise<KnownRun | null> {
    const r = this.runsByReplay.get(replayHash);
    if (!r) return null;
    const { resultHash: _r, replayHash: _h, ...known } = r;
    return known;
  }

  async submitScore(s: VerifiedScore, now: Date): Promise<SubmitOutcome> {
    this.pruneExpiredDailies(now);
    const known = this.runsByResult.get(s.resultHash);
    if (known && known.playerId !== s.playerId) return { outcome: 'claimed', entry: null };

    const key = boardKey(s.board, s.date);
    let board = this.boards.get(key);
    if (!board) this.boards.set(key, (board = new Map()));
    const existing = board.get(s.playerId);

    let outcome: 'inserted' | 'improved' | 'kept' | 'duplicate';
    if (known) outcome = 'duplicate';
    else outcome = !existing ? 'inserted' : s.score > existing.score ? 'improved' : 'kept';

    if (outcome === 'inserted' || outcome === 'improved') {
      const { resultHash: _r, ...rest } = s;
      board.set(s.playerId, { ...rest, id: existing?.id ?? this.nextId++, createdAt: now });
    } else if (existing && existing.name !== s.name) {
      existing.name = s.name;
    }
    if (!known && board.has(s.playerId)) {
      this.addRun({
        playerId: s.playerId, board: s.board, date: s.date, score: s.score, depth: s.depth, gems: s.gems,
        bestCombo: s.bestCombo, ticks: s.ticks, resultHash: s.resultHash, replayHash: s.replayHash,
      });
    }
    this.sorted.delete(key);
    // Rank among everyone who submitted, taken before retention may drop the row (then it is
    // just not stored: the response still shows where the run placed).
    const entry = await this.getPlayerEntry(s.board, s.date, s.playerId);
    this.enforceBoardLimits(key);
    if (board.size === 0) this.boards.delete(key);
    this.schedulePersist();
    return { outcome, entry: entry! };
  }

  private addRun(run: MemRun) {
    this.runsByResult.set(run.resultHash, run);
    if (!this.runsByReplay.has(run.replayHash)) this.runsByReplay.set(run.replayHash, run);
    const rk = rowKey(run.board, run.date, run.playerId);
    let list = this.runsByRow.get(rk);
    if (!list) this.runsByRow.set(rk, (list = []));
    list.push(run.resultHash);
    if (list.length > this.maxRunsPerRow) {
      // Forget the oldest run that is not the row's current best.
      const best = this.boards.get(boardKey(run.board, run.date))?.get(run.playerId)?.replayHash;
      const i = list.findIndex((h) => this.runsByResult.get(h)?.replayHash !== best);
      if (i >= 0) this.deleteRun(list.splice(i, 1)[0]);
    }
  }

  private deleteRun(resultHash: string) {
    const run = this.runsByResult.get(resultHash);
    if (!run) return;
    this.runsByResult.delete(resultHash);
    if (this.runsByReplay.get(run.replayHash) === run) this.runsByReplay.delete(run.replayHash);
  }

  private deleteRow(board: Map<string, MemRow>, row: MemRow) {
    board.delete(row.playerId);
    const rk = rowKey(row.board, row.date, row.playerId);
    for (const h of this.runsByRow.get(rk) ?? []) this.deleteRun(h);
    this.runsByRow.delete(rk);
  }

  /** Keep the best maxRowsPerBoard rows, and replay bodies only for the top replayKeepTop. */
  private enforceBoardLimits(key: string) {
    const board = this.boards.get(key);
    if (!board) return;
    const [b, d] = splitBoardKey(key);
    let rows = this.sortedRows(b, d);
    if (rows.length > this.maxRowsPerBoard) {
      for (const row of rows.slice(this.maxRowsPerBoard)) this.deleteRow(board, row);
      rows = rows.slice(0, this.maxRowsPerBoard);
      this.sorted.set(key, rows);
    }
    for (let i = this.replayKeepTop; i < rows.length; i++) rows[i].replay = '';
  }

  /** Prune daily boards older than the retention window (does the work once per new cutoff date). */
  private pruneExpiredDailies(now: Date) {
    const cutoff = dateKeyDaysBefore(now, this.dailyRetentionDays);
    if (cutoff === this.lastPruneCutoff) return;
    this.lastPruneCutoff = cutoff;
    if (this.pruneDailiesSync(cutoff) > 0) this.schedulePersist();
  }

  private pruneDailiesSync(dateKey: string): number {
    let deleted = 0;
    for (const key of Array.from(this.boards.keys())) {
      const [b, d] = splitBoardKey(key);
      if (b !== 'daily' || d === '' || d >= dateKey) continue;
      const board = this.boards.get(key)!;
      for (const row of Array.from(board.values())) {
        this.deleteRow(board, row);
        deleted++;
      }
      this.boards.delete(key);
      this.sorted.delete(key);
    }
    return deleted;
  }

  async pruneDailyBoardsBefore(dateKey: string): Promise<number> {
    const n = this.pruneDailiesSync(dateKey);
    if (n > 0) this.schedulePersist();
    return n;
  }

  async hasPlayer(playerId: string): Promise<boolean> {
    for (const board of Array.from(this.boards.values())) if (board.has(playerId)) return true;
    return false;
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

  /** Diagnostic counters (tests). */
  stats() {
    let rows = 0;
    let replayBodies = 0;
    this.boards.forEach((b) =>
      b.forEach((r) => {
        rows++;
        if (r.replay) replayBodies++;
      }),
    );
    return { boards: this.boards.size, rows, replayBodies, runs: this.runsByResult.size, replayHashes: this.runsByReplay.size };
  }

  async close(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    await this.persistNow();
  }

  // --- persistence -------------------------------------------------------

  private schedulePersist() {
    if (!this.file) return;
    this.dirty = true;
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistNow();
    }, this.persistDelayMs);
    this.persistTimer.unref?.();
  }

  private snapshot(): string {
    const data: PersistedFile = {
      version: 1,
      nextId: this.nextId,
      rows: Array.from(this.boards.values()).flatMap((b) => Array.from(b.values()).map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }))),
      runs: Array.from(this.runsByResult.values()),
    };
    return JSON.stringify(data);
  }

  /** Write the file if anything changed: async, never two writes at once. Resolves when written. */
  async persistNow(): Promise<void> {
    if (!this.file) return;
    while (this.writing) await this.writing;
    if (!this.dirty) return;
    this.dirty = false;
    const file = this.file;
    const json = this.snapshot();
    this.writing = (async () => {
      try {
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        await fs.promises.writeFile(tmp, json);
        await fs.promises.rename(tmp, file);
      } catch (e) {
        this.dirty = true; // retried with the next change or on close
        console.error('[storage] could not persist leaderboard file:', (e as Error).message);
      }
    })().finally(() => {
      this.writing = null;
    });
    await this.writing;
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
      // Hashes are only kept while their row exists.
      if (!this.boards.get(boardKey(clean.board, clean.date))?.has(clean.playerId)) continue;
      if (this.runsByResult.has(clean.resultHash)) continue;
      this.addRun(clean);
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
  return new MemStorage({
    file,
    maxRowsPerBoard: envInt(env.LEADERBOARD_MAX_ROWS_PER_BOARD, DEFAULT_MAX_ROWS_PER_BOARD),
    dailyRetentionDays: envInt(env.LEADERBOARD_DAILY_RETENTION_DAYS, DEFAULT_DAILY_RETENTION_DAYS),
  });
}
