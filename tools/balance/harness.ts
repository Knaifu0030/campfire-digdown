/** Runs one bot through one seeded sim and records everything the balance report needs. */
import { createSim, stepSim, FIXED_DT, type RunModifiers } from '../../client/src/game/sim/simulation';
import { generatorFor, PATTERN_IDS } from '../../client/src/game/sim/worldGen';
import { runResultFromSim, type RunResult } from '../../client/src/game/meta/runResult';
import { BlockType, LANE_COUNT, INITIAL_EMPTY_ROWS, GameEvent } from '../../client/src/game/constants';
import { Bot, type BotProfile } from './bots';

export const N_PATTERNS = PATTERN_IDS.length;

export interface RunRecord {
  seed: number;
  depth: number;
  score: number;
  time: number;
  gems: number;
  bestCombo: number;
  /** 'rock' | 'cracked' | 'lava' | 'survived' (hit the time cap). */
  cause: string;
  deathRow: number;
  deathPattern: string;
  /** Death happened on a forced-dash row (safe path crosses cracked rock there). */
  deathOnDashRow: boolean;
  /** World event active at death ('none' if none / survived), speed burst running, death speed in rows/s. */
  deathEvent: string;
  deathBurst: boolean;
  deathRowsPerSec: number;
  /** Seconds each world event was active during the run. */
  eventTime: Record<string, number>;
  nearMisses: number;
  crackedSmashed: number;
  tnt: number;
  powerups: number;
  lavaTouches: number;
  dashes: number;
  revivesUsed: number;
  /** Powerup blocks that appeared in rows the player saw (for powerups per 100 rows). */
  powerupsSpawned: number;
  rowsSeen: number;
  /** Forced-dash rows passed / died on. */
  dashRowsMet: number;
  /** Encounters (chunks entered) per pattern index, and rows spent in each. */
  enc: number[];
  rowsIn: number[];
  /** Same as enc / rowsIn but only for rows < 100 (the opening). */
  enc100: number[];
  rowsIn100: number[];
  botDecisions: number;
  botMistakes: number;
  result: RunResult;
}

export interface DeathInfo {
  seed: number;
  row: number;
  lane: number;
  cause: string;
  time: number;
  speed: number;
  event: string;
  speedBurst: number;
  drill: number;
  shield: number;
  dash: boolean;
  /** Death on a forced-dash row, and whether another forced-dash row lay within the 14 rows before it. */
  onDashRow: boolean;
  dashRowWithin14: boolean;
  rowsPerSec: number;
  dumpLive: string;
}

const CHARS: Record<number, string> = {
  [BlockType.EMPTY]: '.', [BlockType.SOFT]: 'o', [BlockType.HARD]: '#', [BlockType.GEM]: '*',
  [BlockType.POWERUP_SHIELD]: 'S', [BlockType.POWERUP_MAGNET]: 'M', [BlockType.POWERUP_SPEED]: 'V',
  [BlockType.CRACKED]: '%', [BlockType.TNT]: 'T', [BlockType.LAVA]: '~', [BlockType.POWERUP_DRILL]: 'D',
};

export interface RunOptions {
  maxTime: number;
  modifiers?: Readonly<RunModifiers>;
  /** Capture the live grid around the death (used for the perfect bot). */
  captureDeath?: (d: DeathInfo) => void;
}

export function runOne(seed: number, profile: BotProfile, opts: RunOptions): RunRecord {
  const s = createSim(seed, { modifiers: opts.modifiers });
  const bot = new Bot(profile, seed);
  const gen = generatorFor(s.rng.world);
  const enc = new Array<number>(N_PATTERNS).fill(0);
  const rowsIn = new Array<number>(N_PATTERNS).fill(0);
  const enc100 = new Array<number>(N_PATTERNS).fill(0);
  const rowsIn100 = new Array<number>(N_PATTERNS).fill(0);
  const laneAt = new Map<number, number>();

  let seenRow = -1;
  let lastChunk = -1;
  let dashRowsMet = 0;
  let scanned = INITIAL_EMPTY_ROWS - 1;
  let powerupsSpawned = 0;
  let rowsSeen = 0;
  let cause = 'survived';
  let deathRow = -1;
  let deathPattern = '';
  let deathOnDashRow = false;
  let deathEvent = 'none';
  let deathBurst = false;
  let deathRowsPerSec = 0;
  const eventTime: Record<string, number> = {};
  const maxTicks = Math.ceil(opts.maxTime / FIXED_DT);

  for (let i = 0; i < maxTicks; i++) {
    const input = bot.act(s);
    stepSim(FIXED_DT, input, s);

    const p = s.player;
    const evNow = s.worldEvent.active;
    if (evNow !== GameEvent.NONE) eventTime[evNow] = (eventTime[evNow] ?? 0) + FIXED_DT;
    // rows entered this tick
    while (seenRow < p.lastCheckedRow) {
      seenRow++;
      laneAt.set(seenRow, p.lane);
      if (seenRow >= INITIAL_EMPTY_ROWS) {
        const pi = gen.patternIndexAt(seenRow);
        if (pi >= 0) {
          const cs = gen.chunkStartAt(seenRow);
          if (cs !== lastChunk) { lastChunk = cs; enc[pi]++; if (seenRow < 100) enc100[pi]++; }
          rowsIn[pi]++;
          if (seenRow < 100) rowsIn100[pi]++;
        }
        if (gen.dashRowAt(seenRow)) dashRowsMet++;
      }
    }
    // powerups appearing in the rows the player can see
    const target = Math.floor(-p.y / 1.1) + 12;
    while (scanned < target) {
      scanned++;
      if (scanned < INITIAL_EMPTY_ROWS) continue;
      rowsSeen++;
      for (let l = 0; l < LANE_COUNT; l++) {
        const t = s.grid.get(l, scanned)?.type;
        if (t === BlockType.POWERUP_SHIELD || t === BlockType.POWERUP_MAGNET || t === BlockType.POWERUP_SPEED || t === BlockType.POWERUP_DRILL) powerupsSpawned++;
      }
    }

    if (!p.alive) {
      for (const e of s.events) {
        if (e.type === 'died') {
          cause = e.cause;
          deathRow = e.row;
          const pi = gen.patternIndexAt(e.row);
          deathPattern = pi >= 0 ? PATTERN_IDS[pi] : 'start';
          deathOnDashRow = gen.dashRowAt(e.row);
          deathEvent = s.worldEvent.active;
          deathBurst = s.powerups.speedBurst > 0;
          deathRowsPerSec = p.speed / 1.1;
          if (opts.captureDeath) {
            let dump = '';
            for (let r = e.row - 14; r <= e.row + 4; r++) {
              let line = String(r).padStart(5) + ' |';
              const has = s.grid.hasRow(r);
              const path = gen.pathLaneAt(r);
              const my = laneAt.get(r);
              for (let l = 0; l < LANE_COUNT; l++) {
                const t = s.grid.get(l, r)?.type ?? BlockType.EMPTY;
                let ch = CHARS[t] ?? '?';
                // broken cells were already consumed by the player; show them as '-'
                if (has && s.grid.get(l, r)?.broken) ch = '-';
                const mark = my === l ? '@' : path === l ? '=' : ' ';
                line += mark === ' ' ? ` ${ch} ` : `${mark}${ch}${mark === '@' ? '@' : '='}`.slice(0, 3);
              }
              line += '|';
              if (r === e.row) line += '  <== died here';
              const pi2 = gen.patternIndexAt(r);
              if (pi2 >= 0 && gen.chunkStartAt(r) === r) line += `  [${PATTERN_IDS[pi2]}]`;
              dump += line + '\n';
            }
            opts.captureDeath({
              seed, row: e.row, lane: e.lane, cause: e.cause, time: s.time, speed: p.speed,
              event: s.worldEvent.active as GameEvent, speedBurst: s.powerups.speedBurst, drill: s.powerups.drill,
              shield: s.powerups.shield, dash: p.dashActive,
              onDashRow: gen.dashRowAt(e.row),
              dashRowWithin14: (() => { for (let r = e.row - 14; r < e.row; r++) if (gen.dashRowAt(r)) return true; return false; })(),
              rowsPerSec: p.speed / 1.1, dumpLive: dump,
            });
          }
        }
      }
      break;
    }
  }

  const result = runResultFromSim(s, 'normal');
  return {
    seed,
    depth: s.depth,
    score: Math.floor(s.score),
    time: s.stats.timeAlive,
    gems: s.gems,
    bestCombo: s.bestCombo,
    cause,
    deathRow,
    deathPattern,
    deathOnDashRow,
    deathEvent,
    deathBurst,
    deathRowsPerSec,
    eventTime,
    nearMisses: s.stats.nearMisses,
    crackedSmashed: s.stats.crackedSmashed,
    tnt: s.stats.tntExploded,
    powerups: s.stats.powerupsCollected,
    lavaTouches: s.stats.lavaTouches,
    dashes: s.stats.dashesUsed,
    revivesUsed: s.stats.revivesUsed,
    powerupsSpawned,
    rowsSeen,
    dashRowsMet,
    enc,
    rowsIn,
    enc100,
    rowsIn100,
    botDecisions: bot.decisions,
    botMistakes: bot.mistakes,
    result,
  };
}
