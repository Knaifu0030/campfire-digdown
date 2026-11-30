/**
 * zustand store with the leaderboard submission state, for the screens.
 *
 *   status
 *     'idle'        nothing happened yet this session
 *     'needs-name'  a finished run is waiting for the player to set a name (setPlayerName)
 *     'submitting'  a POST is in flight
 *     'submitted'   the last run was verified and stored (see lastSubmission)
 *     'queued'      the server was unreachable/busy; runs wait in localStorage (pendingCount) and are retried
 *     'error'       the server rejected the last run (see lastError; not retried)
 *     'assist-run'  the last run was played with assist slow mode and was not submitted
 *     'disabled'    no leaderboard server is configured (native build without VITE_API_BASE): offline only
 *   lastSubmission  the server's verdict on the most recent accepted run
 *   lastError       the most recent final error
 */
import { create } from 'zustand';
import type { Board, LeaderboardEntry, ScoreSubmissionResponse } from '@shared/api';
import type { NetError } from './api';

export type NetStatus = 'idle' | 'needs-name' | 'submitting' | 'submitted' | 'queued' | 'error' | 'assist-run' | 'disabled';

export interface LastSubmission {
  board: Board;
  /** Daily board date, null for all-time. */
  date: string | null;
  /** The player's rank on that board after this run (their best entry's rank). */
  rank: number;
  /** Server-verified numbers of THIS run. */
  score: number;
  depth: number;
  outcome: ScoreSubmissionResponse['outcome'];
  /** The player's best entry on the board. */
  entry: LeaderboardEntry;
  /** True if this run is now the player's best on the board. */
  isBest: boolean;
  /** False when the server's re-simulation disagreed with the local score (should not happen). */
  matchedLocal: boolean | null;
}

export interface NetStoreState {
  status: NetStatus;
  lastSubmission: LastSubmission | null;
  lastError: NetError | null;
  /** Runs waiting in the offline queue. */
  pendingCount: number;
  /** Stored display name (null = not set yet). */
  playerName: string | null;
}

export const useNetStore = create<NetStoreState>()(() => ({
  status: 'idle',
  lastSubmission: null,
  lastError: null,
  pendingCount: 0,
  playerName: null,
}));
