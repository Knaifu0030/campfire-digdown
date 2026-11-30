/**
 * Run replays: everything needed to re-simulate a run bit-for-bit, in a compact
 * binary format. PURE (no DOM, no Node APIs): shared by the browser (recording,
 * submission) and the server (verification, via the `@/game/net/replay` alias).
 *
 * A replay is the run's seed, mode (+ daily date key), the RunModifiers the
 * sim was reset with, the RULES_VERSION it was played under, the total number
 * of sim steps, and the input stream: one (tick, mask) pair for every step
 * whose SimInput had at least one edge set. `tick` is the value `state.tick`
 * has AFTER that step (1-based), exactly as session.ts feeds `stepSim`.
 * Re-simulating `createSim(seed, { modifiers })` + `stepSim(FIXED_DT, input)`
 * for ticks 1..ticks reproduces the run.
 *
 * Wire format (then base64url, no padding):
 *   u8      magic 0x44 ('D')
 *   u8      REPLAY_FORMAT (1)
 *   u8      rules version length n (1..16), then n ASCII bytes [0-9a-z._-]
 *   u8      mode: 0 normal, 1 daily
 *   varint  daily only: days since 1970-01-01 of the date key
 *   varint  seed (uint32)
 *   u8      flags: bit0 startShield
 *   f64 x9  numeric modifiers in MODIFIER_NUMBER_FIELDS order (little endian)
 *   varint  ticks (total sim steps, ends on the game-over step)
 *   varint  event count
 *   varint  per event: ((tick - previousTick - 1) * 8) | mask   (mask 1..7, previousTick starts at 0)
 * Nothing may follow. Varints are unsigned LEB128, at most 5 bytes, canonical.
 *
 * Public API
 *   INPUT_LEFT / INPUT_RIGHT / INPUT_DASH, inputMask(input), maskToInput(mask)
 *   type Replay, type ReplayEvent, type ReplaySummary
 *   REPLAY_LIMITS                         hard caps (ticks, events, encoded length)
 *   encodeReplay(replay): string          validates first (throws ReplayError)
 *   decodeReplay(text): Replay            strict, throws ReplayError
 *   validateReplay(replay): void          structural checks (throws ReplayError)
 *   simulateReplay(replay): ReplaySummary synchronous re-simulation
 *   createReplaySimulation(replay)        incremental re-simulation ({ step(maxTicks): boolean, finish() })
 */
import { createSim, stepSim, FIXED_DT, type SimInput, type SimState } from '../sim/simulation';
import { IDENTITY_MODIFIERS, type RunModifiers } from '../sim/modifiers';

export const INPUT_LEFT = 1;
export const INPUT_RIGHT = 2;
export const INPUT_DASH = 4;

export const REPLAY_FORMAT = 1;
const MAGIC = 0x44;

export type ReplayMode = 'normal' | 'daily';

export interface ReplayEvent {
  /** Sim tick (1-based, = state.tick after the step) the input was applied to. */
  tick: number;
  /** INPUT_LEFT | INPUT_RIGHT | INPUT_DASH, never 0. */
  mask: number;
}

export interface Replay {
  rulesVersion: string;
  mode: ReplayMode;
  /** UTC 'YYYY-MM-DD' (daily mode only). */
  dateKey?: string;
  seed: number;
  modifiers: RunModifiers;
  /** Total sim steps of the run (state.tick at game over). */
  ticks: number;
  events: ReplayEvent[];
}

/** What a re-simulation produces (the server stores these numbers, never the client's). */
export interface ReplaySummary {
  score: number;
  depth: number;
  gems: number;
  bestCombo: number;
  ticks: number;
  /** Seconds the player was alive. */
  timeAlive: number;
  gameOver: boolean;
  /** Tick at which the player died (0 if never). */
  diedAtTick: number;
}

export const REPLAY_LIMITS = Object.freeze({
  /** 30 minutes of sim time. */
  maxTicks: 30 * 60 * 120,
  /** At most one event per tick anyway; this caps pathological streams. */
  maxEvents: 60_000,
  /** Encoded (base64url) length cap. */
  maxEncodedLength: 48_000,
  maxRulesVersionLength: 16,
});

export type ReplayErrorCode =
  | 'replay_malformed'
  | 'replay_too_large'
  | 'replay_invalid';

export class ReplayError extends Error {
  constructor(public readonly code: ReplayErrorCode, message: string) {
    super(message);
    this.name = 'ReplayError';
  }
}

/** Numeric RunModifiers fields in wire order. `startShield` is the flags byte. */
export const MODIFIER_NUMBER_FIELDS = [
  'magnetDurationBonus',
  'shieldDurationBonus',
  'drillDurationBonus',
  'speedBurstDurationBonus',
  'dashCooldownReduction',
  'comboWindowBonus',
  'revives',
  'powerupWeightMult',
  'gemValueMult',
] as const satisfies readonly (keyof RunModifiers)[];

export function inputMask(input: SimInput): number {
  return (input.moveLeft ? INPUT_LEFT : 0) | (input.moveRight ? INPUT_RIGHT : 0) | (input.dash ? INPUT_DASH : 0);
}

export function maskToInput(mask: number, out: SimInput = { moveLeft: false, moveRight: false, dash: false }): SimInput {
  out.moveLeft = (mask & INPUT_LEFT) !== 0;
  out.moveRight = (mask & INPUT_RIGHT) !== 0;
  out.dash = (mask & INPUT_DASH) !== 0;
  return out;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const RULES_RE = /^[0-9a-z._-]{1,16}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

function dateKeyToDays(key: string): number {
  if (!DATE_RE.test(key)) return NaN;
  const ms = Date.parse(`${key}T00:00:00Z`);
  if (!Number.isFinite(ms) || ms % DAY_MS !== 0) return NaN;
  const days = ms / DAY_MS;
  return daysToDateKey(days) === key ? days : NaN; // rejects 2026-02-31
}

function daysToDateKey(days: number): string {
  return new Date(days * DAY_MS).toISOString().slice(0, 10);
}

const isUint = (n: unknown, max: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;

/** Structural validation (types, ranges, monotonic ticks). Game-rule checks (legal modifiers, daily seed) are the server's. */
export function validateReplay(r: Replay): void {
  const bad = (msg: string): never => {
    throw new ReplayError('replay_invalid', msg);
  };
  if (typeof r !== 'object' || r === null) bad('replay must be an object');
  if (typeof r.rulesVersion !== 'string' || !RULES_RE.test(r.rulesVersion)) bad('bad rules version');
  if (r.mode !== 'normal' && r.mode !== 'daily') bad('bad mode');
  if (r.mode === 'daily') {
    if (typeof r.dateKey !== 'string' || !Number.isFinite(dateKeyToDays(r.dateKey))) bad('bad daily date key');
  } else if (r.dateKey !== undefined) bad('date key on a normal run');
  if (!isUint(r.seed, 0xffffffff)) bad('bad seed');
  const m = r.modifiers;
  if (typeof m !== 'object' || m === null) bad('bad modifiers');
  if (typeof m.startShield !== 'boolean') bad('bad modifiers.startShield');
  for (const f of MODIFIER_NUMBER_FIELDS) {
    const v = m[f];
    if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e6) bad(`bad modifiers.${f}`);
  }
  if (!isUint(r.ticks, REPLAY_LIMITS.maxTicks) || r.ticks < 1) {
    throw new ReplayError('replay_too_large', `ticks must be 1..${REPLAY_LIMITS.maxTicks}`);
  }
  if (!Array.isArray(r.events)) bad('bad events');
  if (r.events.length > REPLAY_LIMITS.maxEvents) throw new ReplayError('replay_too_large', 'too many input events');
  let prev = 0;
  for (const e of r.events) {
    if (typeof e !== 'object' || e === null || !isUint(e.tick, r.ticks) || e.tick <= prev) bad('event ticks must be increasing and within the run');
    if (!isUint(e.mask, 7) || e.mask === 0) bad('bad event mask');
    prev = e.tick;
  }
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

class Writer {
  private buf = new Uint8Array(256);
  len = 0;
  private ensure(n: number) {
    if (this.len + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }
  u8(v: number) {
    this.ensure(1);
    this.buf[this.len++] = v & 0xff;
  }
  varint(v: number) {
    // v is a non-negative integer < 2^32 (validated by callers).
    this.ensure(5);
    while (v >= 0x80) {
      this.buf[this.len++] = (v & 0x7f) | 0x80;
      v = Math.floor(v / 128);
    }
    this.buf[this.len++] = v;
  }
  f64(v: number) {
    this.ensure(8);
    new DataView(this.buf.buffer, this.buf.byteOffset + this.len, 8).setFloat64(0, v, true);
    this.len += 8;
  }
  bytes(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

class Reader {
  pos = 0;
  constructor(private readonly buf: Uint8Array) {}
  private fail(msg = 'unexpected end of replay'): never {
    throw new ReplayError('replay_malformed', msg);
  }
  get done() {
    return this.pos >= this.buf.length;
  }
  u8(): number {
    if (this.pos >= this.buf.length) this.fail();
    return this.buf[this.pos++];
  }
  varint(max = 0xffffffff): number {
    let result = 0;
    let mul = 1;
    for (let i = 0; i < 5; i++) {
      const b = this.u8();
      result += (b & 0x7f) * mul;
      if ((b & 0x80) === 0) {
        if (b === 0 && i > 0) this.fail('non-canonical varint');
        if (result > max) this.fail('varint out of range');
        return result;
      }
      mul *= 128;
    }
    return this.fail('varint too long');
  }
  f64(): number {
    if (this.pos + 8 > this.buf.length) this.fail();
    const v = new DataView(this.buf.buffer, this.buf.byteOffset + this.pos, 8).getFloat64(0, true);
    this.pos += 8;
    return v;
  }
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_INV = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < 64; i++) t[B64.charCodeAt(i)] = i;
  return t;
})();

export function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i] << 16;
    out += B64[n >> 18] + B64[(n >> 12) & 63];
  } else if (rest === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63];
  }
  return out;
}

export function base64UrlToBytes(text: string): Uint8Array {
  if (text.length % 4 === 1) throw new ReplayError('replay_malformed', 'bad base64url length');
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const v = c < 128 ? B64_INV[c] : -1;
    if (v < 0) throw new ReplayError('replay_malformed', 'bad base64url character');
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  // Leftover bits must be zero (canonical encoding).
  if ((acc & ((1 << bits) - 1)) !== 0) throw new ReplayError('replay_malformed', 'non-canonical base64url');
  return out.subarray(0, o);
}

export function encodeReplay(r: Replay): string {
  validateReplay(r);
  const w = new Writer();
  w.u8(MAGIC);
  w.u8(REPLAY_FORMAT);
  w.u8(r.rulesVersion.length);
  for (let i = 0; i < r.rulesVersion.length; i++) w.u8(r.rulesVersion.charCodeAt(i));
  w.u8(r.mode === 'daily' ? 1 : 0);
  if (r.mode === 'daily') w.varint(dateKeyToDays(r.dateKey!));
  w.varint(r.seed);
  w.u8(r.modifiers.startShield ? 1 : 0);
  for (const f of MODIFIER_NUMBER_FIELDS) w.f64(r.modifiers[f]);
  w.varint(r.ticks);
  w.varint(r.events.length);
  let prev = 0;
  for (const e of r.events) {
    w.varint((e.tick - prev - 1) * 8 + e.mask);
    prev = e.tick;
  }
  const text = bytesToBase64Url(w.bytes());
  if (text.length > REPLAY_LIMITS.maxEncodedLength) throw new ReplayError('replay_too_large', 'replay too large');
  return text;
}

export function decodeReplay(text: unknown): Replay {
  if (typeof text !== 'string' || text.length === 0) throw new ReplayError('replay_malformed', 'replay must be a non-empty string');
  if (text.length > REPLAY_LIMITS.maxEncodedLength) throw new ReplayError('replay_too_large', 'replay too large');
  const rd = new Reader(base64UrlToBytes(text));
  if (rd.u8() !== MAGIC) throw new ReplayError('replay_malformed', 'not a replay');
  const format = rd.u8();
  if (format !== REPLAY_FORMAT) throw new ReplayError('replay_malformed', `unsupported replay format ${format}`);
  const n = rd.u8();
  if (n < 1 || n > REPLAY_LIMITS.maxRulesVersionLength) throw new ReplayError('replay_malformed', 'bad rules version');
  let rulesVersion = '';
  for (let i = 0; i < n; i++) rulesVersion += String.fromCharCode(rd.u8());
  const modeByte = rd.u8();
  if (modeByte > 1) throw new ReplayError('replay_malformed', 'bad mode');
  const mode: ReplayMode = modeByte === 1 ? 'daily' : 'normal';
  // Days 0..2^17 covers 1970..2328.
  const dateKey = mode === 'daily' ? daysToDateKey(rd.varint(1 << 17)) : undefined;
  const seed = rd.varint();
  const flags = rd.u8();
  if (flags > 1) throw new ReplayError('replay_malformed', 'bad flags');
  const modifiers = { ...IDENTITY_MODIFIERS, startShield: flags === 1 } as RunModifiers;
  for (const f of MODIFIER_NUMBER_FIELDS) modifiers[f] = rd.f64();
  const ticks = rd.varint(REPLAY_LIMITS.maxTicks);
  const count = rd.varint(REPLAY_LIMITS.maxEvents);
  if (count > ticks) throw new ReplayError('replay_malformed', 'more events than ticks');
  const events: ReplayEvent[] = new Array(count);
  let prev = 0;
  for (let i = 0; i < count; i++) {
    const v = rd.varint(REPLAY_LIMITS.maxTicks * 8 + 7);
    const mask = v % 8;
    const tick = prev + Math.floor(v / 8) + 1;
    if (mask === 0) throw new ReplayError('replay_malformed', 'empty input event');
    if (tick > ticks) throw new ReplayError('replay_malformed', 'input event after the end of the run');
    events[i] = { tick, mask };
    prev = tick;
  }
  if (!rd.done) throw new ReplayError('replay_malformed', 'trailing bytes');
  const replay: Replay = { rulesVersion, mode, seed, modifiers, ticks, events };
  if (dateKey !== undefined) replay.dateKey = dateKey;
  validateReplay(replay);
  return replay;
}

// ---------------------------------------------------------------------------
// Re-simulation
// ---------------------------------------------------------------------------

export function summarizeSim(s: SimState, diedAtTick: number): ReplaySummary {
  return {
    score: Math.floor(s.score),
    depth: Math.floor(s.depth),
    gems: s.gems,
    bestCombo: s.bestCombo,
    ticks: s.tick,
    timeAlive: s.stats.timeAlive,
    gameOver: s.gameOver,
    diedAtTick,
  };
}

export interface ReplaySimulation {
  /** Advance up to `maxTicks` steps. Returns true when the whole replay has been simulated. */
  step(maxTicks: number): boolean;
  /** Summary of the simulation so far. */
  finish(): ReplaySummary;
  readonly state: SimState;
}

/**
 * Incremental re-simulation. Stops early (done) if the run reaches game over
 * before `replay.ticks`; the caller compares `summary.ticks` with `replay.ticks`.
 */
export function createReplaySimulation(replay: Replay): ReplaySimulation {
  const state = createSim(replay.seed, { modifiers: replay.modifiers });
  const input: SimInput = { moveLeft: false, moveRight: false, dash: false };
  let ei = 0;
  let diedAtTick = 0;
  const events = replay.events;
  return {
    state,
    step(maxTicks: number): boolean {
      for (let i = 0; i < maxTicks; i++) {
        if (state.tick >= replay.ticks || state.gameOver) return true;
        const next = state.tick + 1;
        if (ei < events.length && events[ei].tick === next) maskToInput(events[ei++].mask, input);
        else maskToInput(0, input);
        const alive = state.player.alive;
        stepSim(FIXED_DT, input, state);
        if (alive && !state.player.alive) diedAtTick = state.tick;
      }
      return state.tick >= replay.ticks || state.gameOver;
    },
    finish: () => summarizeSim(state, diedAtTick),
  };
}

export function simulateReplay(replay: Replay): ReplaySummary {
  const sim = createReplaySimulation(replay);
  sim.step(Number.POSITIVE_INFINITY);
  return sim.finish();
}
