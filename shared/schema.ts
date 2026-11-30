/**
 * Postgres schema (Drizzle). Used by server/pgStorage.ts and `npm run db:push`.
 *
 * scores: one row per (board, date, player): the player's best verified run on
 *   that board. `date` is '' for the all-time board and 'YYYY-MM-DD' for daily
 *   boards (a NOT NULL sentinel keeps the unique constraint simple).
 * replays: every accepted run (outcome hash + replay hash + verified numbers),
 *   so the same run cannot be submitted twice or claimed by another player.
 */
import { pgTable, text, integer, bigint, timestamp, uniqueIndex, index, serial, varchar } from 'drizzle-orm/pg-core';

export const scores = pgTable(
  'scores',
  {
    id: serial('id').primaryKey(),
    board: varchar('board', { length: 16 }).notNull(),
    date: varchar('date', { length: 10 }).notNull().default(''),
    playerId: varchar('player_id', { length: 36 }).notNull(),
    name: varchar('name', { length: 64 }).notNull(),
    score: integer('score').notNull(),
    depth: integer('depth').notNull(),
    gems: integer('gems').notNull(),
    bestCombo: integer('best_combo').notNull(),
    ticks: integer('ticks').notNull(),
    seed: bigint('seed', { mode: 'number' }).notNull(),
    rulesVersion: varchar('rules_version', { length: 16 }).notNull(),
    replayHash: varchar('replay_hash', { length: 64 }).notNull(),
    replay: text('replay').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('scores_board_date_player_uq').on(t.board, t.date, t.playerId),
    index('scores_board_date_rank_idx').on(t.board, t.date, t.score.desc(), t.createdAt, t.id),
    // "Does this player exist on any board" (per-IP cap on new player ids, server/routes.ts).
    index('scores_player_idx').on(t.playerId),
  ],
);

export const replays = pgTable(
  'replays',
  {
    /** Digest of the run's outcome (see server/verify.ts resultHash). */
    hash: varchar('hash', { length: 64 }).primaryKey(),
    /** sha256 of the canonical replay encoding (fast duplicate lookup). */
    replayHash: varchar('replay_hash', { length: 64 }).notNull(),
    playerId: varchar('player_id', { length: 36 }).notNull(),
    board: varchar('board', { length: 16 }).notNull(),
    date: varchar('date', { length: 10 }).notNull().default(''),
    score: integer('score').notNull(),
    depth: integer('depth').notNull(),
    gems: integer('gems').notNull(),
    bestCombo: integer('best_combo').notNull(),
    ticks: integer('ticks').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [index('replays_replay_hash_idx').on(t.replayHash)],
);

export type ScoreRow = typeof scores.$inferSelect;
export type NewScoreRow = typeof scores.$inferInsert;
