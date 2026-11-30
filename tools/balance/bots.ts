/**
 * Simulated players for balance testing. A bot only reads what a human sees
 * (the blocks of the next ~12 rows, its own lane/speed/powerup timers) and is
 * held back by human limits:
 *
 *   reactionDelay      s between perceiving and acting. Modelled two ways: the bot's picture of the
 *                      shaft and of its own speed is that of `reactionDelay` seconds ago, so at speed v it
 *                      effectively sees only (12 - v*delay) rows ahead and mis-times anything that
 *                      changed in the last delay (speed bursts, dashes, gap boosts).
 *   minActionInterval  s between two key presses (a lane switch needs 1 press).
 *   timingJitter       s, std-dev of how late a planned press lands inside its row window.
 *   mistakeRate        chance per lane-switch decision of acting late or picking a worse lane
 *                      (plus a small chance of a spurious press when nothing was needed).
 *   dashSkill          chance (per wall row) that the bot recognises it must dash cracked rock;
 *                      otherwise it treats the cracked cell as solid rock.
 *   dashJitter         s, std-dev of dash press timing (the dash is only 0.3 s long).
 *   lavaBlind          chance (per cell) that a lava cell is misread as plain ground.
 *   greed / powerupGreed  weights of gems / powerups against the cost of a detour.
 *
 * Planning: every time a new row is crossed the bot runs a short-horizon DP over lane sequences
 * (state = lane, rows since last press, shield spent) that respects exactly the presses that are
 * physically possible at the current speed and minActionInterval. Hazard cells cost ~1000 (survival
 * first), then gems/powerups/combo cells give negative cost, presses a small positive cost.
 */
import { BlockType, LANE_COUNT, ROW_SPACING, DASH_DURATION, DASH_SPEED_MULT } from '../../client/src/game/constants';
import type { SimInput, SimState } from '../../client/src/game/sim/simulation';
import { Rng } from '../../client/src/game/sim/rng';

const B = BlockType;
const L = LANE_COUNT;
const CENTER = (L - 1) / 2;
const VISIBLE_ROWS = 12;
const LETHAL = 1000;
const SHIELD_COST = 30;
const LAVA_COST = 45;
const MOVE_COST = 0.25;
const MAX_H = 14;
const MAX_S = 9;

export interface BotProfile {
  name: string;
  reactionDelay: number;
  minActionInterval: number;
  mistakeRate: number;
  timingJitter: number;
  /** Rows the bot plans over (<= 12). */
  lookahead: number;
  greed: number;
  powerupGreed: number;
  dashSkill: number;
  dashJitter: number;
  lavaBlind: number;
}

export const PROFILES: Record<string, BotProfile> = {
  novice: {
    name: 'novice', reactionDelay: 0.30, minActionInterval: 0.22, mistakeRate: 0.10, timingJitter: 0.06,
    lookahead: 8, greed: 0.45, powerupGreed: 0.6, dashSkill: 0.75, dashJitter: 0.07, lavaBlind: 0.2,
  },
  average: {
    name: 'average', reactionDelay: 0.20, minActionInterval: 0.15, mistakeRate: 0.04, timingJitter: 0.035,
    lookahead: 10, greed: 1.0, powerupGreed: 1.0, dashSkill: 0.93, dashJitter: 0.04, lavaBlind: 0.06,
  },
  expert: {
    name: 'expert', reactionDelay: 0.13, minActionInterval: 0.10, mistakeRate: 0.012, timingJitter: 0.015,
    lookahead: 12, greed: 1.8, powerupGreed: 1.4, dashSkill: 0.99, dashJitter: 0.02, lavaBlind: 0.01,
  },
  perfect: {
    name: 'perfect', reactionDelay: 0, minActionInterval: 1 / 120, mistakeRate: 0, timingJitter: 0,
    lookahead: 12, greed: 1.8, powerupGreed: 1.4, dashSkill: 1, dashJitter: 0, lavaBlind: 0,
  },
};

/** Same reaction/press limits as the named profile, but never makes a mistake (isolates level difficulty). */
export function cleanVariant(base: BotProfile): BotProfile {
  return { ...base, name: base.name + '-clean', mistakeRate: 0, timingJitter: 0, dashSkill: 1, dashJitter: 0, lavaBlind: 0 };
}

function hash01(a: number, b: number, c: number): number {
  let h = (a ^ Math.imul(b + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(c + 0x7f4a7c15, 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const HIST = 128;

export class Bot {
  readonly profile: BotProfile;
  private readonly rng: Rng;
  private readonly salt: number;
  private readonly input: SimInput = { moveLeft: false, moveRight: false, dash: false };

  private lastInputT = -1e9;
  private plannedFor = -2;
  private moveDir = 0;
  private fireAt = 0;
  // dash target (row of a cracked cell the plan crosses) and its press distance in rows
  private dashRow = -1;
  private dashPressDist = 0;
  // speed history (for the reaction-delay-old estimate)
  private readonly histT = new Float64Array(HIST);
  private readonly histV = new Float64Array(HIST);
  private histN = 0;

  /** Debug counters. */
  decisions = 0;
  mistakes = 0;

  // DP buffers
  private readonly V = new Float32Array((MAX_H + 2) * L * (MAX_S + 1) * 2);
  private readonly pol = new Int8Array((MAX_H + 2) * L * (MAX_S + 1) * 2);
  private readonly rowType = new Int8Array(MAX_H * L);
  private readonly rowGem = new Uint8Array((MAX_H + 1) * L);

  constructor(profile: BotProfile, seed: number) {
    this.profile = profile;
    this.rng = new Rng((seed ^ 0xb07b07) >>> 0);
    this.salt = (seed * 2654435761) >>> 0;
  }

  private gauss(): number {
    const u = Math.max(1e-9, this.rng.next());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.rng.next());
  }

  /** Speed (rows/s) as the bot believes it: the value `reactionDelay` ago, unless it is dashing (it knows). */
  private estimateSpeed(state: SimState): number {
    const p = state.player;
    const D = this.profile.reactionDelay;
    let v = p.speed;
    if (D > 0 && !p.dashActive && this.histN > 0) {
      const target = state.time - D;
      // newest-first scan
      v = this.histV[(this.histN - 1) % HIST];
      for (let i = this.histN - 1; i >= Math.max(0, this.histN - HIST); i--) {
        const idx = i % HIST;
        v = this.histV[idx];
        if (this.histT[idx] <= target) break;
      }
    }
    return Math.max(0.5, v) / ROW_SPACING;
  }

  /** Called once per sim tick, before stepSim. Returns a reused input object. */
  act(state: SimState): SimInput {
    const inp = this.input;
    inp.moveLeft = inp.moveRight = inp.dash = false;
    const p = state.player;
    if (!p.alive) return inp;
    const t = state.time;
    const idx = this.histN % HIST;
    this.histT[idx] = t;
    this.histV[idx] = p.speed;
    this.histN++;

    const c = p.lastCheckedRow;
    if (c !== this.plannedFor) {
      this.plannedFor = c;
      this.replan(state, c);
    }

    // --- execute the pending lane switch
    if (this.moveDir !== 0 && t >= this.fireAt) {
      if (t - this.lastInputT >= this.profile.minActionInterval - 1e-9) {
        if (this.moveDir < 0) inp.moveLeft = true;
        else inp.moveRight = true;
        this.lastInputT = t;
        this.moveDir = 0;
      }
    }

    // --- dash press
    if (this.dashRow >= 0 && !p.dashActive && p.dashCooldown <= 0 && t - this.lastInputT >= -1) {
      const rowf = -p.y / ROW_SPACING;
      const dist = this.dashRow - rowf;
      if (dist <= this.dashPressDist && dist > -0.2) {
        inp.dash = true;
        this.dashRow = -1;
      }
    }
    return inp;
  }

  // -------------------------------------------------------------------------

  /** What the bot believes is at (lane,row): 0 ground, else a BlockType. Unbroken, non-hash-misread. */
  private perceive(state: SimState, lane: number, row: number): number {
    const cell = state.grid.get(lane, row);
    if (!cell || cell.broken) return B.EMPTY;
    const t = cell.type;
    if (t === B.LAVA && this.profile.lavaBlind > 0 && hash01(this.salt, row, lane) < this.profile.lavaBlind) return B.SOFT;
    if (t === B.CRACKED && this.profile.dashSkill < 1 && hash01(this.salt ^ 0x5a5a, row, 0) >= this.profile.dashSkill) return B.HARD;
    return t;
  }

  private replan(state: SimState, c: number): void {
    const prof = this.profile;
    const p = state.player;
    const rowf = -p.y / ROW_SPACING;
    const v = this.estimateSpeed(state);
    const vNow = Math.max(0.5, p.speed) / ROW_SPACING;
    const D = prof.reactionDelay;
    const H = Math.max(2, Math.min(MAX_H, prof.lookahead, Math.floor(VISIBLE_ROWS - v * D - 0.0)));
    const gneed = Math.max(1, Math.min(MAX_S, Math.ceil(v * prof.minActionInterval - 1e-9)));
    const S = gneed;
    const SN = S + 1;
    const eT = Math.max(0, state.time - this.lastInputT);
    const sRoot = Math.min(S, Math.floor(eT * v + 0.5));

    // ---- load the visible rows
    const first = c + 1;
    for (let j = 0; j < H; j++) {
      for (let l = 0; l < L; l++) this.rowType[j * L + l] = this.perceive(state, l, first + j);
    }
    for (let j = 0; j <= H; j++) {
      for (let l = 0; l < L; l++) this.rowGem[j * L + l] = this.rowType[j * L + l] === B.GEM && j < H ? 1 : 0;
    }
    // gems one row beyond the horizon are also visible (row first+H)
    for (let l = 0; l < L; l++) this.rowGem[H * L + l] = this.perceive(state, l, first + H) === B.GEM ? 1 : 0;

    const drillT = p.powerups?.drill ?? 0;
    const sPow = state.powerups;
    const drill = sPow.drill;
    const shieldT = sPow.shield;
    const cd = p.dashCooldown;
    const heatOk = p.heat < 0.4;

    // ---- terminal
    const stride2 = SN * 2;
    const base = (j: number) => j * L * stride2;
    for (let l = 0; l < L; l++) {
      const tc = 0.08 * Math.abs(l - CENTER);
      for (let s = 0; s < SN; s++) {
        for (let sh = 0; sh < 2; sh++) this.V[base(H) + l * stride2 + s * 2 + sh] = tc;
      }
    }

    // cell entry cost; fills tmpSh. Hoisted as a closure-free inline function via arrow for clarity.
    const gemV = prof.greed;
    const puG = prof.powerupGreed;
    const crackedV = 1.0 * prof.greed;
    const tntV = 0.5 * prof.greed;

    let tmpSh = 0;
    const enter = (j: number, nl: number, sh: number, move: boolean): number => {
      const k = first + j;
      const t = this.rowType[j * L + nl] as BlockType;
      const tReach = Math.max(0, (k - rowf) / v);
      const drillOn = drill > tReach + 0.0;
      const shieldOn = sh === 0 && shieldT > tReach;
      tmpSh = sh;
      let cost = (move ? MOVE_COST : 0) + 0.03 * Math.abs(nl - CENTER);
      // gems: credit gem at (nl,k+1) (collected by the 'nearby' rule) and (nl,k) if we just arrived
      if (this.rowGem[(j + 1) * L + nl]) cost -= gemV;
      if (move && this.rowGem[j * L + nl]) cost -= gemV;
      switch (t) {
        case B.HARD:
          if (drillOn) break;
          if (shieldOn) { cost += SHIELD_COST; tmpSh = 1; } else cost += LETHAL;
          break;
        case B.CRACKED: {
          if (drillOn) { cost -= crackedV; break; }
          // dash feasible by then? (ready, or active long enough)
          const dashing = p.dashActive && tReach <= p.dashTimer;
          if (dashing || cd <= tReach) cost += 0.8 - crackedV;
          else if (shieldOn) { cost += SHIELD_COST; tmpSh = 1; } else cost += LETHAL;
          break;
        }
        case B.LAVA:
          if (drillOn || (p.dashActive && tReach <= p.dashTimer)) break;
          cost += heatOk ? LAVA_COST : LETHAL;
          break;
        case B.TNT: cost -= tntV; break;
        case B.POWERUP_SHIELD: cost -= 6 * puG; break;
        case B.POWERUP_MAGNET: cost -= 3 * puG; break;
        case B.POWERUP_DRILL: cost -= 5 * puG; break;
        case B.POWERUP_SPEED: cost -= 1 * puG; break;
        default: break;
      }
      return cost;
    };

    // ---- backward DP
    for (let j = H - 1; j >= 0; j--) {
      const bj = base(j);
      const bn = base(j + 1);
      for (let l = 0; l < L; l++) {
        for (let s = 0; s < SN; s++) {
          for (let sh = 0; sh < 2; sh++) {
            let best = Infinity;
            let bestNl = l;
            for (let nl = l - 1; nl <= l + 1; nl++) {
              if (nl < 0 || nl >= L) continue;
              const move = nl !== l;
              if (move && s < gneed) continue;
              const cost = enter(j, nl, sh, move);
              const s2 = move ? Math.min(S, 1) : Math.min(S, s + 1);
              const tot = cost + this.V[bn + nl * stride2 + s2 * 2 + tmpSh];
              if (tot < best) { best = tot; bestNl = nl; }
            }
            this.V[bj + l * stride2 + s * 2 + sh] = best;
            this.pol[bj + l * stride2 + s * 2 + sh] = bestNl;
          }
        }
      }
    }

    // ---- root options for the next row
    const L0 = p.lane;
    const sh0 = shieldT > 0 ? 0 : 1;
    const bn1 = base(1);
    const opts: { nl: number; q: number }[] = [];
    for (let nl = L0 - 1; nl <= L0 + 1; nl++) {
      if (nl < 0 || nl >= L) continue;
      const move = nl !== L0;
      if (move && sRoot < gneed) continue;
      const cost = enter(0, nl, sh0, move);
      const s2 = move ? Math.min(S, 1) : Math.min(S, sRoot + 1);
      opts.push({ nl, q: cost + this.V[bn1 + nl * stride2 + s2 * 2 + tmpSh] });
    }
    opts.sort((a, b) => a.q - b.q);
    let choice = opts[0].nl;

    // ---- human error
    if (choice !== L0) {
      this.decisions++;
      let late = 0;
      if (prof.mistakeRate > 0 && this.rng.next() < prof.mistakeRate) {
        this.mistakes++;
        if (this.rng.next() < 0.5 || opts.length < 2) late = 0.08 + this.rng.next() * 0.22;
        else choice = opts[1].nl;
      }
      this.moveDir = Math.sign(choice - L0);
      const jit = prof.timingJitter > 0 ? Math.max(0, this.gauss() * prof.timingJitter) : 0;
      this.fireAt = state.time + jit + late;
    } else {
      this.moveDir = 0;
      if (prof.mistakeRate > 0 && opts.length > 1 && this.rng.next() < prof.mistakeRate * 0.15) {
        const alt = opts[1 + this.rng.int(opts.length - 1)].nl;
        this.mistakes++;
        this.moveDir = Math.sign(alt - L0);
        this.fireAt = state.time + Math.max(0, this.gauss() * prof.timingJitter);
      }
    }

    // ---- dash target: first cracked cell along the planned path
    if (!p.dashActive || this.dashRow < 0) {
      let lane = L0;
      let s = sRoot;
      let sh = sh0;
      // follow the policy from the root, honouring the (possibly mistaken) first step
      let found = -1;
      for (let j = 0; j < H; j++) {
        const bj = base(j);
        let nl: number;
        if (j === 0) nl = choice;
        else nl = this.pol[bj + lane * stride2 + Math.min(S, s) * 2 + sh];
        const move = nl !== lane;
        const t = this.rowType[j * L + nl];
        if (t === B.CRACKED && drill <= Math.max(0, (first + j - rowf) / v)) { found = first + j; break; }
        s = move ? 1 : Math.min(S, s + 1);
        lane = nl;
        if (t === B.HARD && sh === 0 && shieldT > 0) sh = 1;
      }
      if (found >= 0) {
        if (found !== this.dashRow) {
          const W = DASH_DURATION * DASH_SPEED_MULT * vNow; // rows covered by one dash
          const noise = prof.dashJitter > 0 ? this.gauss() * prof.dashJitter * vNow : 0;
          this.dashPressDist = Math.max(0.3, 0.5 * W + noise);
          this.dashRow = found;
        }
      } else if (this.dashRow < first) {
        this.dashRow = -1;
      }
    }
  }
}
