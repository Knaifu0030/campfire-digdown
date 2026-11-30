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
import { effectiveDashCooldown, type SimInput, type SimState } from '../../client/src/game/sim/simulation';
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
const MAX_D = 14;
const SQUEEZE_COST = 0.5;
/** Seconds after the press at which the bot aims to cross the cracked row (dash lasts 0.3 s). */
const DASH_LEAD = 0.1;

export interface BotProfile {
  name: string;
  reactionDelay: number;
  minActionInterval: number;
  mistakeRate: number;
  timingJitter: number;
  /** Rows the bot plans over (<= 12). */
  lookahead: number;
  greed: number;
  /** Weight of the penalty for ending the planned stretch in a squeezed lane (corridors, walls). */
  prudence: number;
  powerupGreed: number;
  dashSkill: number;
  /** Smash cracked rock that is not a forced wall (for points) when the dash is comfortably ready. */
  voluntaryDash: boolean;
  dashJitter: number;
  lavaBlind: number;
}

export const PROFILES: Record<string, BotProfile> = {
  novice: {
    name: 'novice', reactionDelay: 0.30, minActionInterval: 0.22, mistakeRate: 0.20, timingJitter: 0.08,
    lookahead: 7, greed: 0.45, prudence: 0.2, powerupGreed: 0.6, dashSkill: 0.6, voluntaryDash: false, dashJitter: 0.07, lavaBlind: 0.2,
  },
  average: {
    name: 'average', reactionDelay: 0.20, minActionInterval: 0.15, mistakeRate: 0.04, timingJitter: 0.035,
    lookahead: 10, greed: 1.0, prudence: 0.6, powerupGreed: 1.0, dashSkill: 0.93, voluntaryDash: true, dashJitter: 0.04, lavaBlind: 0.06,
  },
  expert: {
    name: 'expert', reactionDelay: 0.13, minActionInterval: 0.10, mistakeRate: 0.012, timingJitter: 0.015,
    lookahead: 12, greed: 1.8, prudence: 1.0, powerupGreed: 1.4, dashSkill: 0.99, voluntaryDash: true, dashJitter: 0.02, lavaBlind: 0.01,
  },
  perfect: {
    name: 'perfect', reactionDelay: 0, minActionInterval: 1 / 120, mistakeRate: 0, timingJitter: 0,
    lookahead: 12, greed: 0.4, prudence: 2.0, powerupGreed: 1.2, dashSkill: 1, voluntaryDash: false, dashJitter: 0, lavaBlind: 0,
  },
};

/** Same reaction/press limits as the named profile, but never makes a mistake (isolates level difficulty). */
export function cleanVariant(base: BotProfile): BotProfile {
  return { ...base, name: base.name + '-clean', mistakeRate: 0, timingJitter: 0, dashSkill: 1, dashJitter: 0, lavaBlind: 0 };
}

/** Same human limits (reaction, press rate, lookahead) but a survival-first, mistake-free player: isolates what the LEVEL demands. */
export function carefulVariant(base: BotProfile): BotProfile {
  return {
    ...cleanVariant(base), name: base.name + '-careful', greed: 0.4, prudence: 2.0, powerupGreed: 1.0, voluntaryDash: false,
  };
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
  private dashPressNoise = 0;
  // speed history (for the reaction-delay-old estimate)
  private readonly histT = new Float64Array(HIST);
  private readonly histV = new Float64Array(HIST);
  private histN = 0;

  debug: ((msg: string) => void) | null = null;
  /** Debug counters. */
  decisions = 0;
  mistakes = 0;

  // DP buffers
  private readonly V = new Float32Array((MAX_H + 2) * L * (MAX_S + 1) * 2 * (MAX_D + 1));
  private readonly pol = new Int8Array((MAX_H + 2) * L * (MAX_S + 1) * 2 * (MAX_D + 1));
  private readonly rowType = new Int8Array(MAX_H * L);
  private readonly rowSqueeze = new Float32Array(MAX_H * L);
  private readonly rowWall = new Uint8Array(MAX_H);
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
    if (this.dashRow >= 0 && !p.dashActive && p.dashCooldown <= 0) {
      const rowf = -p.y / ROW_SPACING;
      const dist = this.dashRow - rowf;
      // press when the target is half a dash-length away (current speed), shifted by this decision's timing error
      const vNow = this.estimateSpeed(state);
      // press so the cell is crossed DASH_LEAD seconds into the dash (dash covers 3.2x speed)
      const pressDist = Math.max(0.2, (DASH_LEAD + this.dashPressNoise) * DASH_SPEED_MULT * vNow);
      if (dist <= pressDist && dist > -0.2) {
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
    const D = prof.reactionDelay;
    const H = Math.max(2, Math.min(MAX_H, prof.lookahead, Math.floor(VISIBLE_ROWS - v * D)));
    const gneed = Math.max(1, Math.min(MAX_S, Math.ceil(v * prof.minActionInterval - 1e-9)));
    // A forced wall needs the lane settled before the dash starts: no press for `leadRows` rows before the cracked cell.
    // (A player who can press faster than DASH_LEAD/2 can still re-aim inside the window, so no lock for them.)
    const leadRows = prof.minActionInterval <= DASH_LEAD / 2 ? 0 : Math.min(MAX_S - 1, Math.ceil(DASH_LEAD * DASH_SPEED_MULT * v));
    const eT = Math.max(0, state.time - this.lastInputT);
    const first = c + 1;

    const S0 = gneed;
    // Earliest DP step j* at which a press is physically possible (time since the last press vs minActionInterval).
    const tWin = Math.max(0, first - rowf) / v;
    let jStar = 0;
    if (eT + 0.7 * tWin < prof.minActionInterval - 1e-9) {
      jStar = 1;
      while (jStar < S0 && eT + (jStar - 1) / v + tWin < prof.minActionInterval - 1e-9) jStar++;
    }
    const rootWait = jStar; // DP steps to wait before the first press is physically possible

    // ---- load the visible rows
    let hasCracked = false;
    for (let j = 0; j < H; j++) {
      for (let l = 0; l < L; l++) {
        const t = this.perceive(state, l, first + j);
        this.rowType[j * L + l] = t;
        if (t === B.CRACKED) hasCracked = true;
      }
      let wall = 1;
      for (let l = 0; l < L; l++) {
        const t = this.rowType[j * L + l];
        if (t !== B.HARD && t !== B.CRACKED) { wall = 0; break; }
      }
      this.rowWall[j] = wall;
      // squeeze: neighbours (or the shaft wall) that are lethal on this row
      for (let l = 0; l < L; l++) {
        let n = 0;
        for (let nb = l - 1; nb <= l + 1; nb += 2) {
          if (nb < 0 || nb >= L) n++;
          else {
            const t = this.rowType[j * L + nb];
            if (t === B.HARD || t === B.CRACKED || t === B.LAVA) n++;
          }
        }
        this.rowSqueeze[j * L + l] = n === 2 ? 1 : n === 1 ? 0.2 : 0;
      }
    }
    for (let j = 0; j < H; j++) {
      for (let l = 0; l < L; l++) this.rowGem[j * L + l] = this.rowType[j * L + l] === B.GEM ? 1 : 0;
    }
    // gems one row beyond the horizon are also visible (row first+H)
    for (let l = 0; l < L; l++) this.rowGem[H * L + l] = this.perceive(state, l, first + H) === B.GEM ? 1 : 0;

    const sPow = state.powerups;
    const drill = sPow.drill;
    const shieldT = sPow.shield;
    const cd = p.dashCooldown;
    const heatOk = p.heat < 0.4;

    const S = hasCracked && !p.dashActive ? Math.max(gneed, Math.min(MAX_S, leadRows + 1)) : gneed;
    const SN = S + 1;
    const sRoot = rootWait === 0 ? S : Math.max(0, gneed - rootWait);
    // dash readiness dimension: rows until the dash can be pressed again (only tracked when cracked rock is in view)
    const dmax = hasCracked ? Math.min(MAX_D, Math.max(1, Math.ceil(effCooldown(state) * v - 1e-9))) : 0;
    const DN = dmax + 1;
    const d0 = hasCracked ? Math.min(dmax, Math.max(0, Math.ceil(cd * v + DASH_LEAD * v - (first - rowf)))) : 0;

    const stride = (SN * 2) * DN; // per lane
    const base = (j: number) => j * L * stride;
    const at = (j: number, l: number, s: number, sh: number, d: number) => base(j) + l * stride + (s * 2 + sh) * DN + d;

    // ---- terminal: centre bias + penalty for ending in a squeezed lane (lethal/wall on both sides of the last rows)
    const lethalLike = (t: number) => t === B.HARD || t === B.CRACKED || t === B.LAVA;
    for (let l = 0; l < L; l++) {
      let squeeze = 0;
      for (let r = Math.max(0, H - 3); r < H; r++) {
        for (let nb = l - 1; nb <= l + 1; nb += 2) {
          if (nb < 0 || nb >= L || lethalLike(this.rowType[r * L + nb])) squeeze += 0.5;
        }
      }
      const tc = 0.08 * Math.abs(l - CENTER) + prof.prudence * squeeze;
      for (let s = 0; s < SN; s++) for (let sh = 0; sh < 2; sh++) for (let d = 0; d < DN; d++) this.V[at(H, l, s, sh, d)] = tc;
    }

    const gemV = prof.greed;
    const puG = prof.powerupGreed;
    const crackedV = 1.0 * prof.greed;
    const tntV = 0.5 * prof.greed;

    let tmpSh = 0;
    let tmpD = 0;
    /** Cost of entering (nl, row first+j) from a state with shield flag sh / dash-ready counter d. Sets tmpSh, tmpD. */
    const enter = (j: number, nl: number, sh: number, d: number, move: boolean, sNow: number): number => {
      const k = first + j;
      const t = this.rowType[j * L + nl] as BlockType;
      const tReach = Math.max(0, (k - rowf) / v);
      const drillOn = drill > tReach;
      const shieldOn = sh === 0 && shieldT > tReach;
      tmpSh = sh;
      tmpD = d > 0 ? d - 1 : 0;
      let cost = (move ? MOVE_COST : 0) + 0.03 * Math.abs(nl - CENTER) + SQUEEZE_COST * prof.prudence * this.rowSqueeze[j * L + nl];
      if (this.rowGem[(j + 1) * L + nl]) cost -= gemV;
      if (move && this.rowGem[j * L + nl]) cost -= gemV;
      switch (t) {
        case B.HARD:
          if (drillOn) break;
          if (shieldOn) { cost += SHIELD_COST; tmpSh = 1; } else cost += LETHAL;
          break;
        case B.CRACKED: {
          if (drillOn) { cost -= crackedV; break; }
          const wall = this.rowWall[j] === 1;
          if (!wall && !prof.voluntaryDash) { // treated as plain rock
            if (shieldOn) { cost += SHIELD_COST; tmpSh = 1; } else cost += LETHAL;
            break;
          }
          if (p.dashActive && tReach <= p.dashTimer) { cost += 0.8 - crackedV; break; } // already dashing: no new press
          // a forced wall needs the dash as soon as it is ready; a voluntary smash wants 0.3 s of slack
          const slack = wall ? 0 : 0.3;
          const settled = !move && sNow >= leadRows + 1; // lane unchanged through the dash window
          if (d === 0 && settled && (j > 0 || cd + slack <= tReach)) { cost += 0.8 - (wall ? 0 : crackedV); tmpD = dmax; }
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
      for (let l = 0; l < L; l++) {
        for (let s = 0; s < SN; s++) {
          for (let sh = 0; sh < 2; sh++) {
            for (let d = 0; d < DN; d++) {
              let best = Infinity;
              let bestNl = l;
              for (let nl = l - 1; nl <= l + 1; nl++) {
                if (nl < 0 || nl >= L) continue;
                const move = nl !== l;
                if (move && s < gneed) continue;
                const cost = enter(j, nl, sh, d, move, s);
                const s2 = move ? Math.min(S, 1) : Math.min(S, s + 1);
                const tot = cost + this.V[at(j + 1, nl, s2, tmpSh, tmpD)];
                if (tot < best) { best = tot; bestNl = nl; }
              }
              const i = at(j, l, s, sh, d);
              this.V[i] = best;
              this.pol[i] = bestNl;
            }
          }
        }
      }
    }

    // ---- root options for the next row
    const L0 = p.lane;
    const sh0 = shieldT > 0 ? 0 : 1;
    const opts: { nl: number; q: number }[] = [];
    for (let nl = L0 - 1; nl <= L0 + 1; nl++) {
      if (nl < 0 || nl >= L) continue;
      const move = nl !== L0;
      if (move && sRoot < gneed) continue;
      const cost = enter(0, nl, sh0, d0, move, sRoot);
      const s2 = move ? Math.min(S, 1) : Math.min(S, sRoot + 1);
      opts.push({ nl, q: cost + this.V[at(1, nl, s2, tmpSh, tmpD)] });
    }
    opts.sort((a, b) => a.q - b.q);
    if (this.debug) this.debug(`c=${c} lane=${L0} v=${v.toFixed(2)} gneed=${gneed} sRoot=${sRoot} H=${H} d0=${d0} opts=${opts.map((o) => o.nl + ':' + o.q.toFixed(2)).join(' ')} rows=${[0, 1, 2].map((j) => Array.from({ length: L }, (_, l) => this.rowType[j * L + l]).join('')).join('/')}`);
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
      this.fireAt = Math.max(state.time + jit + late, this.lastInputT + prof.minActionInterval);
    } else {
      this.moveDir = 0;
      if (prof.mistakeRate > 0 && opts.length > 1 && this.rng.next() < prof.mistakeRate * 0.15) {
        const alt = opts[1 + this.rng.int(opts.length - 1)].nl;
        this.mistakes++;
        this.moveDir = Math.sign(alt - L0);
        this.fireAt = Math.max(state.time + Math.max(0, this.gauss() * prof.timingJitter), this.lastInputT + prof.minActionInterval);
      }
    }

    // ---- dash target: first cracked cell along the planned path
    {
      let lane = L0;
      let s = sRoot;
      let sh = sh0;
      let d = d0;
      let found = -1;
      for (let j = 0; j < H; j++) {
        const nl = j === 0 ? choice : this.pol[at(j, lane, Math.min(S, s), sh, d)];
        const move = nl !== lane;
        const t = this.rowType[j * L + nl];
        if (t === B.CRACKED && drill <= Math.max(0, (first + j - rowf) / v)) { found = first + j; break; }
        s = move ? 1 : Math.min(S, s + 1);
        lane = nl;
        d = d > 0 ? d - 1 : 0;
        if (t === B.HARD && sh === 0 && shieldT > 0) sh = 1;
      }
      if (found >= 0) {
        if (found !== this.dashRow) {
          this.dashPressNoise = prof.dashJitter > 0 ? this.gauss() * prof.dashJitter : 0; // seconds
          this.dashRow = found;
        }
      } else {
        this.dashRow = -1;
      }
    }
  }
}

function effCooldown(state: SimState): number {
  return effectiveDashCooldown(state);
}
