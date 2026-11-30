import { LANE_COUNT, BlockType, GEN_CRACKED_MIN_ROW, GEN_POWERUP_MIN_ROW, GEN_POWERUP_SOFT_GAP, GEN_LATE_GRIT_EXTRA_CAP } from '../../constants';
import type { Chunk } from './chunk';
import { lavaRamp, minDashSpacing } from './difficulty';
import { detSin } from '../detMath';

/**
 * Hand-designed, parameterised level patterns. Each builder writes one chunk
 * (a few to ~20 rows) through the Chunk context in a canonical lane frame
 * (mirrored variants come from Chunk.mirror / Chunk.orient). Builders only
 * shape the content; the path solver then proves (or carves) the safe path,
 * so a builder that occasionally boxes itself in can never produce an unfair
 * row, it just gets a softened cell.
 *
 * Legend used in the comments: . empty  o soft  # hard  % cracked  * gem
 * T tnt  ~ lava  P powerup.
 */

const B = BlockType;
const L = LANE_COUNT;
const LAST = L - 1;

export interface PatternDef {
  id: string;
  /** Earliest chunk start row. */
  minRow: number;
  /** Only used by the scripted tutorial. */
  tutorial?: boolean;
  /** Relief pattern forced after intense ones. */
  breather?: boolean;
  /** Scale of the post-solve background hazard pass (times difficulty). */
  grit?: number;
  /** Selection weight at chunk start (0 = not eligible). */
  weight: (c: Chunk) => number;
  build: (c: Chunk) => void;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Random hard/soft/gem/... ground, the "filler" texture. */
function noiseRow(c: Chunk, r: number, hardP: number, gemP: number, emptyP: number, crackP: number, lavaP: number): void {
  const rng = c.rng;
  let run = 0;
  for (let l = 0; l < L; l++) {
    const x = rng.next();
    let t: BlockType;
    if (x < emptyP) t = B.EMPTY;
    else if (x < emptyP + hardP) t = B.HARD;
    else if (x < emptyP + hardP + gemP) t = B.GEM;
    else if (x < emptyP + hardP + gemP + crackP) t = B.CRACKED;
    else if (x < emptyP + hardP + gemP + crackP + lavaP) t = B.LAVA;
    else t = B.SOFT;
    // Break up long hard walls so rows stay readable.
    run = t === B.HARD ? run + 1 : 0;
    if (run >= 4) {
      t = B.SOFT;
      run = 0;
    }
    c.set(r, l, t);
  }
}

/** Sprinkle hard rock with probability p in rows [r0,r1), avoiding the planned lane (and its neighbours if wide). */
function sprinkleAroundPlan(c: Chunk, r0: number, r1: number, p: number, t: BlockType, clearance: number): void {
  const rng = c.rng;
  for (let r = r0; r < r1; r++) {
    const pl = c.plan[r];
    for (let l = 0; l < L; l++) {
      if (Math.abs(l - pl) <= clearance) continue;
      if (c.get(r, l) !== B.SOFT) continue;
      if (rng.next() < p) c.set(r, l, t);
    }
  }
}

/**
 * Depth-scaled background hazards, applied by the generator *after* the safe
 * path is solved (so it never touches a path cell): rocks (cracked or lava
 * when deep) in rows that have no hazard yet, at most 1-3 per row and never
 * side by side, so the pattern's structure stays readable. In the late game
 * (Chunk.late > 0) the per-row cap rises and rows that already have hazards
 * are topped up to it as well.
 */
export function applyGrit(c: Chunk, p: number): void {
  if (p <= 0) return;
  const rng = c.rng;
  const cells = c.cells;
  for (let r = 0; r < c.n; r++) {
    const base = r * L;
    let hazards = 0;
    for (let l = 0; l < L; l++) {
      const t = cells[base + l];
      if (t === B.HARD || t === B.CRACKED || t === B.LAVA) hazards++;
    }
    // Early on only hazard-free rows get grit; in the late game rows that already have
    // hazards are topped up too (at a rate scaled by c.late) until the per-row cap.
    if (hazards > 0 && c.late <= 0) continue;
    const maxPerRow = 1 + Math.round(2 * c.diff + GEN_LATE_GRIT_EXTRA_CAP * c.late);
    const pr = hazards > 0 ? p * c.late : p;
    let placed = hazards;
    let prev = -2;
    for (let l = 0; l < L && placed < maxPerRow; l++) {
      const t = cells[base + l];
      if (l === c.path[r] || c.keep[base + l] || (t !== B.SOFT && t !== B.EMPTY) || l === prev + 1 || rng.next() >= pr) continue;
      const x = rng.next();
      cells[base + l] = c.canLava(r) && x < 0.25 ? B.LAVA : c.canCrack(r) && x < 0.4 ? B.CRACKED : B.HARD;
      placed++;
      prev = l;
    }
  }
}

// ---------------------------------------------------------------------------
// Tutorial
// ---------------------------------------------------------------------------

/** Plain soft ground with a short gem line in the entry lane: teaches digging + collecting. */
const introSoft: PatternDef = {
  id: 'introSoft',
  minRow: 0,
  tutorial: true,
  weight: () => 0,
  build(c) {
    c.begin(8);
    c.softField(0, 8, 0.15, 0.0);
    for (let r = 3; r < 6; r++) c.set(r, c.entry, B.GEM);
    c.heat = 0;
  },
};

/** Gem trail that weaves one lane at a time: teaches lane switching, no hazards. */
const introGems: PatternDef = {
  id: 'introGems',
  minRow: 0,
  tutorial: true,
  weight: () => 0,
  build(c) {
    const n = 7;
    c.begin(n);
    c.softField(0, n, 0.12, 0.0);
    const plan = c.planPath(n, 0.6, 1, LAST - 1, true, 2);
    for (let r = 0; r < n; r++) c.set(r, plan[r], B.GEM);
    c.heat = 0;
  },
};

/** First hard rocks: one isolated rock every few rows, far from the path, wide gaps. */
const introRocks: PatternDef = {
  id: 'introRocks',
  minRow: 0,
  tutorial: true,
  weight: () => 0,
  build(c) {
    const n = 8;
    c.begin(n);
    c.softField(0, n, 0.12, 0.05);
    const rng = c.rng;
    const plan = c.planPath(n, 0.15, 1, LAST - 1);
    for (let r = 1; r < n; r += 3) {
      // one rock at least two lanes away from the path, plus sometimes a second far away
      const pl = plan[r];
      let lane = rng.int(L);
      for (let tries = 0; tries < 6 && Math.abs(lane - pl) < 2; tries++) lane = rng.int(L);
      if (Math.abs(lane - pl) >= 2) c.set(r, lane, B.HARD);
      if (c.startRow > 20 && rng.next() < 0.5) {
        const far = pl < 3 ? LAST : 0;
        if (Math.abs(far - lane) >= 2) c.set(r, far, B.HARD);
      }
      if (r + 1 < n) c.set(r + 1, pl, B.GEM);
    }
    c.heat = 0.1;
  },
};

// ---------------------------------------------------------------------------
// Relief / texture
// ---------------------------------------------------------------------------

/** Open breather: soft ground, pockets of air, a few gems. Never any hazard. */
const breather: PatternDef = {
  id: 'breather',
  minRow: 0,
  breather: true,
  weight: () => 0.3,
  build(c) {
    const n = c.diff > 0.5 ? 3 + c.rng.int(2) : 3 + c.rng.int(3);
    c.begin(n);
    c.softField(0, n, 0.25, 0.09);
    c.heat = 0;
  },
};

/** Tuned random filler so the shaft never feels templated. */
const filler: PatternDef = {
  id: 'filler',
  minRow: 0,
  weight: (c) => 2.0 + 1.5 * c.diff,
  build(c) {
    const rng = c.rng;
    const n = 6 + rng.int(7);
    c.begin(n);
    const d = c.diff;
    const hardP = 0.07 + (0.3 * d + 0.3 * d * d) * (0.8 + 0.4 * c.intensity);
    const gemP = 0.07 + 0.03 * d;
    const emptyP = 0.13 - 0.04 * d;
    // Path-first: plan a loose weaving line, then roll noise everywhere else.
    const plan = c.planPath(n, 0.3);
    for (let r = 0; r < n; r++) {
      const crackP = c.canCrack(r) ? 0.04 * d : 0;
      const lavaP = c.canLava(r) ? 0.05 * lavaRamp(c.row(r)) : 0;
      noiseRow(c, r, hardP, gemP, emptyP, crackP, lavaP);
      const t = c.get(r, plan[r]);
      if (t === B.HARD || t === B.CRACKED || t === B.LAVA) c.set(r, plan[r], B.SOFT);
    }
    c.heat = 0.25 + 0.4 * d;
  },
};

/** A weaving trail of gems through soft ground, a little hard rock off the trail. */
const gemTrail: PatternDef = {
  id: 'gemTrail',
  grit: 0.15,
  minRow: 0,
  weight: (c) => 1.0 - 0.4 * c.diff,
  build(c) {
    const rng = c.rng;
    const n = 8 + rng.int(6);
    c.begin(n);
    c.softField(0, n, 0.15, 0.02);
    const plan = c.planPath(n, 0.4);
    for (let r = 0; r < n; r++) c.set(r, plan[r], B.GEM);
    sprinkleAroundPlan(c, 0, n, 0.04 + 0.12 * c.diff, B.HARD, 1);
    c.heat = 0.15;
  },
};

/** Thick dig layer: all soft with buried 2x2 gem clusters and lone hard nuggets. */
const softBand: PatternDef = {
  id: 'softBand',
  minRow: 0,
  weight: (c) => 0.7 - 0.3 * c.diff,
  build(c) {
    const rng = c.rng;
    const n = 6 + rng.int(5);
    c.begin(n, B.SOFT);
    const clusters = 1 + rng.int(3);
    for (let i = 0; i < clusters; i++) {
      const r = rng.int(n - 1);
      const l = rng.int(L - 1);
      c.set(r, l, B.GEM);
      c.set(r, l + 1, B.GEM);
      c.set(r + 1, l, B.GEM);
      c.set(r + 1, l + 1, B.GEM);
    }
    const nugP = 0.3 + 0.5 * c.diff;
    const plan = c.planPath(n, 0.2);
    for (let r = 1; r < n; r++) {
      if (rng.next() >= nugP) continue;
      const l = rng.int(L);
      if (l !== plan[r]) c.set(r, l, B.HARD);
    }
    c.heat = 0.2;
  },
};

/** Diamond of gems around a hard core. */
const gemDiamond: PatternDef = {
  id: 'gemDiamond',
  grit: 0.18,
  minRow: 20,
  weight: (c) => 0.7 - 0.3 * c.diff,
  build(c) {
    const rng = c.rng;
    const lead = c.gap + 1;
    const n = lead + 6;
    c.begin(n);
    c.softField(0, n, 0.12, 0.0);
    const cl = 2 + rng.int(3);
    const r0 = lead;
    c.set(r0, cl, B.GEM);
    c.set(r0 + 1, cl - 1, B.GEM);
    c.set(r0 + 1, cl + 1, B.GEM);
    c.set(r0 + 2, cl - 2, B.GEM);
    c.set(r0 + 2, cl + 2, B.GEM);
    c.set(r0 + 3, cl - 1, B.GEM);
    c.set(r0 + 3, cl + 1, B.GEM);
    c.set(r0 + 4, cl, B.GEM);
    c.set(r0 + 2, cl, B.HARD);
    c.protect(r0 - 1, r0 + 6, cl - 3, cl + 3);
    if (c.diff > 0.35) {
      c.set(r0 + 1, cl, B.HARD);
      c.set(r0 + 3, cl, B.HARD);
    }
    c.heat = 0.2;
  },
};

// ---------------------------------------------------------------------------
// Structures
// ---------------------------------------------------------------------------

/** Vertical hard pillars with gem columns between them. */
const pillars: PatternDef = {
  id: 'pillars',
  grit: 0.18,
  minRow: 50,
  weight: () => 0.8,
  build(c) {
    const rng = c.rng;
    const n = 6 + rng.int(5);
    c.begin(n);
    c.softField(0, n, 0.1, 0.0);
    const offset = rng.int(2);
    let dropped = c.diff < 0.3 && rng.next() < 0.6 ? 1 : 0;
    let gemCol = -1;
    for (let l = offset; l < L; l += 2) {
      if (l === c.entry) continue;
      if (dropped > 0 && rng.next() < 0.4) {
        dropped--;
        continue;
      }
      for (let r = 1; r < n; r++) {
        const crack = c.canCrack(r) && rng.next() < 0.05 * c.diff;
        c.set(r, l, crack ? B.CRACKED : B.HARD);
      }
      if (gemCol < 0 && l + 1 < L && l + 1 !== c.entry) gemCol = l + 1;
    }
    if (gemCol >= 0) for (let r = 1; r < n; r += 2) if (c.get(r, gemCol) !== B.HARD) c.set(r, gemCol, B.GEM);
    c.heat = 0.3;
  },
};

/** Zigzag corridor carved through hard rock, narrowing with intensity. */
const zigzag: PatternDef = {
  id: 'zigzag',
  minRow: 50,
  weight: (c) => 0.3 + 1.0 * c.diff,
  build(c) {
    const rng = c.rng;
    const n = 10 + rng.int(7);
    c.begin(n);
    let w = c.intensity < 0.35 ? 3 : c.intensity < 0.7 ? 2 : 1;
    if (c.diff < 0.25) w = Math.max(w, 2);
    const plan = c.planPath(n, 0.75, 0, LAST, true, c.gap + rng.int(2));
    for (let r = 0; r < n; r++) {
      const p = plan[r];
      const lo = clamp(p - (w === 3 ? 1 : rng.int(w)), 0, L - w);
      for (let l = 0; l < L; l++) {
        const inside = l >= lo && l < lo + w;
        if (inside) c.set(r, l, l === p && rng.next() < 0.3 ? B.GEM : B.SOFT);
        else c.set(r, l, r === 0 ? B.SOFT : rng.next() < 0.88 ? B.HARD : B.SOFT);
      }
    }
    c.heat = 0.45 + 0.35 * c.intensity;
  },
};

/** The shaft narrows to a one- or two-lane neck (with gems) and opens again. */
const funnel: PatternDef = {
  id: 'funnel',
  grit: 0.15,
  minRow: 40,
  weight: (c) => 0.4 + 0.6 * c.diff,
  build(c) {
    const rng = c.rng;
    const n = 8 + rng.int(5);
    c.begin(n);
    const fc = c.entry;
    const minW = c.diff < 0.3 ? 3 : c.intensity > 0.6 ? 1 : 2;
    for (let r = 0; r < n; r++) {
      const t = n > 1 ? r / (n - 1) : 0;
      const w = L - Math.round((L - minW) * detSin(Math.PI * t));
      const lo = clamp(fc - ((w - 1) >> 1), 0, L - w);
      for (let l = 0; l < L; l++) {
        if (l < lo || l >= lo + w) c.set(r, l, B.HARD);
        else c.set(r, l, w <= minW + 1 && l === fc ? B.GEM : rng.next() < 0.15 ? B.EMPTY : B.SOFT);
      }
    }
    c.heat = 0.4 + 0.3 * c.intensity;
  },
};

/** Alternating hard rows (every other lane) whose parity flips: shift one lane per layer. */
const checker: PatternDef = {
  id: 'checker',
  grit: 0.27,
  minRow: 50,
  weight: (c) => 0.3 + 0.6 * c.diff,
  build(c) {
    const rng = c.rng;
    const k = Math.max(c.gap, 2) + (c.diff < 0.3 ? 1 : 0);
    const layers = 3 + rng.int(2);
    const first = Math.max(1, c.firstShift);
    const n = first + layers * k + 1;
    c.begin(n);
    c.softField(0, n, 0.12, 0.03);
    let par = (c.entry + 1) & 1;
    for (let i = 0; i < layers; i++) {
      const r = first + i * k;
      for (let l = 0; l < L; l++) {
        if ((l & 1) === par) c.set(r, l, B.HARD);
        else if (rng.next() < 0.35) c.set(r, l, B.GEM);
        else c.set(r, l, B.SOFT);
      }
      par ^= 1;
    }
    c.heat = 0.4 + 0.2 * c.intensity;
  },
};

/** Hard "teeth" jutting alternately from the left and right walls. */
const teeth: PatternDef = {
  id: 'teeth',
  grit: 0.27,
  minRow: 60,
  weight: (c) => 0.3 + 0.7 * c.diff,
  build(c) {
    const rng = c.rng;
    c.orient();
    const t = c.intensity > 0.45 && c.diff > 0.2 ? 4 : 3;
    const k = t === 4 ? 2 * c.gap + 1 : Math.max(c.gap, 2) + 1;
    const count = 3 + rng.int(2);
    const lead = c.firstShift + c.gap + 1;
    const n = lead + count * k;
    c.begin(n);
    c.softField(0, n, 0.12, 0.03);
    for (let i = 0; i < count; i++) {
      const r = lead + i * k;
      const left = (i & 1) === 0;
      for (let j = 0; j < t; j++) c.set(r, left ? j : LAST - j, B.HARD);
      // reward pocket tucked under the tooth
      if (r + 1 < n && rng.next() < 0.6) c.set(r + 1, left ? 0 : LAST, B.GEM);
    }
    c.heat = 0.45 + 0.3 * c.intensity;
  },
};

/** Full-width hard gates with a single opening that jumps 2-3 lanes each time. */
const slalom: PatternDef = {
  id: 'slalom',
  grit: 0.24,
  minRow: 60,
  weight: (c) => 0.3 + 0.8 * c.diff,
  build(c) {
    const rng = c.rng;
    const gw = c.diff < 0.15 ? 3 : c.intensity > 0.6 && c.diff > 0.3 ? 1 : 2;
    const gates = 3 + rng.int(3);
    // Pre-compute gate positions and spacing (stored in plan[] as scratch).
    let g = clamp(c.entry - rng.int(gw), 0, L - gw);
    const pos: number[] = scratchGates;
    const rowsAt: number[] = scratchGateRows;
    let r = Math.max(1, c.firstShift);
    let prev = g;
    let dir = g + gw / 2 < L / 2 ? 1 : -1;
    for (let i = 0; i < gates; i++) {
      if (i > 0) {
        const jump = 2 + rng.int(2);
        let ng = prev + dir * jump;
        if (ng < 0 || ng > L - gw) {
          dir = -dir;
          ng = prev + dir * jump;
        }
        g = clamp(ng, 0, L - gw);
        const dist = Math.max(0, Math.abs(g - prev) - (gw - 1));
        r += dist * c.gap + 1 + rng.int(2);
        dir = -dir;
      }
      pos[i] = g;
      rowsAt[i] = r;
      prev = g;
    }
    const n = Math.min(r + 2, 30);
    c.begin(n);
    c.softField(0, n, 0.12, 0.02);
    for (let i = 0; i < gates; i++) {
      const gr = rowsAt[i];
      if (gr >= n) break;
      const gl = pos[i];
      for (let l = 0; l < L; l++) {
        if (l >= gl && l < gl + gw) c.set(gr, l, rng.next() < 0.5 ? B.GEM : B.SOFT);
        else c.set(gr, l, B.HARD);
      }
      if (gw === 1 && c.canCrack(gr)) {
        // a dashable "alternative" gate somewhere else
        let cl = rng.int(L);
        if (cl === gl) cl = (cl + 3) % L;
        c.set(gr, cl, B.CRACKED);
      }
    }
    c.heat = 0.5 + 0.3 * c.intensity;
  },
};
const scratchGates: number[] = [0, 0, 0, 0, 0, 0];
const scratchGateRows: number[] = [0, 0, 0, 0, 0, 0];

/** Scattered boulders around a planned weaving line. */
const boulders: PatternDef = {
  id: 'boulders',
  minRow: 80,
  weight: (c) => 0.2 + 1.3 * c.diff,
  build(c) {
    const rng = c.rng;
    const n = 10 + rng.int(6);
    c.begin(n);
    c.softField(0, n, 0.1, 0.07);
    c.planPath(n, 0.35);
    const p = 0.2 + 0.25 * c.intensity;
    for (let r = 0; r < n; r++) {
      const pl = c.plan[r];
      for (let l = 0; l < L; l++) {
        if (l === pl || rng.next() >= p) continue;
        const x = rng.next();
        const t = c.canLava(r) && x < 0.12 ? B.LAVA : c.canCrack(r) && x < 0.25 ? B.CRACKED : B.HARD;
        c.set(r, l, t);
      }
    }
    c.heat = 0.5 + 0.35 * c.intensity;
  },
};

/** Free-fall shaft: open air (speed boost) with a floating gem line, ending in a soft landing. */
const freefall: PatternDef = {
  id: 'freefall',
  minRow: 40,
  weight: () => 0.5,
  build(c) {
    const rng = c.rng;
    const n = 7 + rng.int(4) + Math.round(4 * c.diff);
    c.begin(n, B.EMPTY);
    const walls = c.diff > 0.3 && rng.next() < 0.6;
    const plan = c.planPath(n, 0.3, walls ? 1 : 0, walls ? LAST - 1 : LAST);
    for (let r = 0; r < n - 2; r++) {
      if (walls && r > c.gap) {
        c.set(r, 0, B.HARD);
        c.set(r, LAST, B.HARD);
      }
      if ((r & 1) === 0) c.set(r, plan[r], B.GEM);
    }
    c.fillRow(n - 2, B.SOFT);
    c.fillRow(n - 1, B.SOFT);
    c.set(n - 1, plan[n - 1], B.GEM);
    c.heat = 0.15;
  },
};

// ---------------------------------------------------------------------------
// Rewards
// ---------------------------------------------------------------------------

/** Gem vault on one side, walled in by hard rock, entered through a 1-lane door (cracked when deep). */
const gemVault: PatternDef = {
  id: 'gemVault',
  grit: 0.12,
  minRow: 40,
  weight: () => 0.6,
  build(c) {
    const rng = c.rng;
    c.orient(); // canonical entry >= 3, vault lives in lanes 0..1 with a wall at 2
    const n = 7;
    c.begin(n);
    c.softField(0, n, 0.1, 0.02, 3, LAST);
    sprinkleRight(c, 1, n, 0.1 * c.diff);
    c.fillRow(0, B.SOFT, 0, 2);
    const door = rng.int(2);
    c.set(1, door, c.canCrack(1) && rng.next() < 0.5 * c.diff + 0.1 ? B.CRACKED : B.SOFT);
    c.set(1, 1 - door, B.HARD);
    c.set(1, 2, B.HARD);
    for (let r = 2; r <= 4; r++) {
      c.set(r, 0, B.GEM);
      c.set(r, 1, B.GEM);
      c.set(r, 2, B.HARD);
    }
    c.fillRow(5, B.SOFT, 0, 2);
    c.fillRow(6, B.SOFT, 0, 2);
    c.protect(0, n, 0, 3);
    c.heat = 0.3;
  },
};

function sprinkleRight(c: Chunk, r0: number, r1: number, p: number): void {
  const rng = c.rng;
  for (let r = r0; r < r1; r++) {
    for (let l = 3; l < L; l++) if (l !== c.entry && rng.next() < p) c.set(r, l, B.HARD);
  }
}

/** TNT cache: a TNT behind a 1-lane hard door; the blast clears the rock and grabs the hidden gems. */
const tntCache: PatternDef = {
  id: 'tntCache',
  grit: 0.12,
  minRow: 50,
  weight: () => 0.5,
  build(c) {
    c.orient(); // canonical entry >= 3, cache centred on lane 1
    const n = 6;
    c.begin(n);
    c.softField(0, n, 0.1, 0.02, 3, LAST);
    //   r1: # o #
    //   r2: * T *   (+ wall on lane 3 when the path is clear of it)
    //   r3: # * #
    //   r4: o o o
    c.set(1, 0, B.HARD);
    c.set(1, 1, B.SOFT);
    c.set(1, 2, B.HARD);
    c.set(2, 0, B.GEM);
    c.set(2, 1, B.TNT);
    c.set(2, 2, B.GEM);
    c.set(3, 0, B.HARD);
    c.set(3, 1, B.GEM);
    c.set(3, 2, B.HARD);
    if (c.entry >= 4) {
      c.set(2, 3, B.HARD);
      c.set(3, 3, B.HARD);
    }
    c.protect(0, 5, 0, 3);
    c.heat = 0.25;
  },
};

/** Risk/reward split: a hard divider; plain safe side vs a gem-rich side full of hazards. */
const riskSplit: PatternDef = {
  id: 'riskSplit',
  minRow: 60,
  weight: (c) => 0.4 + 0.5 * c.diff,
  build(c) {
    const rng = c.rng;
    c.orient(); // safe side = right (contains entry), risky side = left
    const m = c.entry >= 5 ? 2 + rng.int(3) : c.entry === 4 ? 2 + rng.int(2) : 2;
    const n = 10 + rng.int(6);
    c.begin(n);
    c.softField(0, n, 0.12, 0.02, m + 1, LAST);
    for (let r = 1; r < n - 1; r++) {
      c.set(r, m, B.HARD);
      for (let l = 0; l < m; l++) {
        const x = rng.next();
        let t: BlockType = B.SOFT;
        if (x < 0.45) t = B.GEM;
        else if (x < 0.65) t = B.HARD;
        else if (x < 0.77 && c.canCrack(r)) t = B.CRACKED;
        else if (x < 0.9 && c.canLava(r)) t = B.LAVA;
        c.set(r, l, t);
        c.addBias(r, l, 2);
      }
    }
    c.fillRow(0, B.SOFT, 0, m);
    c.fillRow(n - 1, B.SOFT, 0, m);
    c.heat = 0.4;
  },
};

/** Powerup in a walled side alcove (cracked door when deep). */
const powerupAlcove: PatternDef = {
  id: 'powerupAlcove',
  grit: 0.12,
  minRow: GEN_POWERUP_MIN_ROW,
  weight: (c) =>
    c.rowsSincePowerup * c.powerupMult < GEN_POWERUP_SOFT_GAP
      ? 0
      : c.powerupMult * (0.6 + (c.rowsSincePowerup * c.powerupMult - GEN_POWERUP_SOFT_GAP) / 15),
  build(c) {
    const rng = c.rng;
    c.orient(); // alcove on lane 0, wall on lane 1
    const n = 6;
    c.begin(n);
    c.softField(0, n, 0.12, 0.03, 2, LAST);
    sprinkleRight(c, 1, n, 0.08 * c.diff);
    c.fillRow(0, B.SOFT, 0, 1);
    c.set(1, 0, c.canCrack(1) && rng.next() < 0.4 * c.diff ? B.CRACKED : B.SOFT);
    c.powerup(2, 0);
    c.set(3, 0, B.GEM);
    for (let r = 1; r <= 3; r++) c.set(r, 1, B.HARD);
    c.protect(0, n, 0, 2);
    c.fillRow(4, B.SOFT, 0, 1);
    c.fillRow(5, B.SOFT, 0, 1);
    c.heat = 0.15;
  },
};

// ---------------------------------------------------------------------------
// Dash
// ---------------------------------------------------------------------------

/**
 * Forced-dash wall: clear run-up, then a full-width row of CRACKED/HARD
 * (>= 2 cracked lanes, more when shallow), then safe recovery rows with gems.
 */
/** Upper bound on the wall's row offset inside a crackedWall chunk (runUp - 1 <= 4 whenever the pattern is eligible). */
const CRACKED_WALL_REACH = 4;
const crackedWall: PatternDef = {
  id: 'crackedWall',
  minRow: GEN_CRACKED_MIN_ROW,
  // The wall row lands <= CRACKED_WALL_REACH rows into the chunk; the spacing at that (deeper) row is conservative.
  weight: (c) => (c.rowsSinceDash + 4 < minDashSpacing(c.startRow + CRACKED_WALL_REACH) ? 0 : 0.35 + 0.6 * c.diff),
  build(c) {
    const rng = c.rng;
    const runUp = Math.max(3 + rng.int(2) + (c.diff < 0.25 ? 1 : 0), minDashSpacing(c.startRow + CRACKED_WALL_REACH) + 1 - c.rowsSinceDash);
    const n = runUp + 4;
    c.begin(n);
    c.softField(0, runUp, 0.2, 0.0);
    const d = c.diff;
    const cracks = d < 0.15 ? 5 : d < 0.35 ? 4 : d < 0.6 ? 3 + rng.int(2) - (rng.next() < 0.3 ? 1 : 0) : 2 + rng.int(2);
    const w = runUp - 1;
    c.fillRow(w, B.HARD);
    // Shallow: the entry lane is always cracked (no move needed). Deeper: maybe not.
    let placed = 0;
    if (d < 0.35 || c.firstShift > w - 1 || rng.next() < 0.5) {
      c.set(w, c.entry, B.CRACKED);
    } else {
      // one lane over: needs a (well spaced) shift during the run-up
      const side = c.entry === 0 ? 1 : c.entry === LAST ? -1 : rng.next() < 0.5 ? -1 : 1;
      c.set(w, c.entry + side, B.CRACKED);
    }
    placed++;
    for (let tries = 0; placed < cracks && tries < 40; tries++) {
      const l = rng.int(L);
      if (c.get(w, l) === B.CRACKED) continue;
      c.set(w, l, B.CRACKED);
      placed++;
    }
    // Hint gems in the row above each cracked cell, reward gems below.
    for (let l = 0; l < L; l++) {
      if (c.get(w, l) !== B.CRACKED) continue;
      c.set(w - 1, l, B.EMPTY);
      c.set(w + 1, l, B.GEM);
    }
    c.markDash(w);
    c.softField(w + 2, n, 0.15, 0.08);
    c.heat = 0.75;
  },
};

/** Cracked floor over a gem bed; dash through it for the bonus or take the plain side lanes. */
const crackedFloor: PatternDef = {
  id: 'crackedFloor',
  grit: 0.12,
  minRow: 70,
  weight: () => 0.4,
  build(c) {
    const rng = c.rng;
    c.orient(); // bonus on lanes 0..3/4, plain side on the right
    const width = 4 + (c.entry >= 6 && rng.next() < 0.5 ? 1 : 0);
    const lead = c.firstShift + 2 * c.gap + 1;
    const n = lead + 5;
    c.begin(n);
    c.softField(0, n, 0.1, 0.02);
    const f = lead;
    for (let l = 0; l < width; l++) {
      c.set(f, l, B.CRACKED);
      c.set(f + 1, l, B.GEM);
      c.set(f + 2, l, rng.next() < 0.7 ? B.GEM : B.SOFT);
      c.addBias(f + 1, l, 2);
      c.addBias(f + 2, l, 2);
    }
    c.set(f + 1, width, B.HARD);
    c.set(f + 2, width, B.HARD);
    c.protect(f - 1, f + 4, 0, width);
    c.heat = 0.35;
  },
};

// ---------------------------------------------------------------------------
// Lava (depth >= 300)
// ---------------------------------------------------------------------------

/** Lava pools around a winding soft channel, with gems daringly close to the lava. */
const lavaField: PatternDef = {
  id: 'lavaField',
  minRow: 300,
  weight: (c) => 0.5 + 0.8 * lavaRamp(c.startRow),
  build(c) {
    const rng = c.rng;
    const n = 10 + rng.int(5);
    c.begin(n);
    c.softField(0, n, 0.08, 0.0);
    c.planPath(n, 0.4);
    const p = 0.22 + 0.25 * c.intensity;
    for (let r = 0; r < n; r++) {
      const pl = c.plan[r];
      for (let l = 0; l < L; l++) {
        if (l === pl) continue;
        const x = rng.next();
        if (x < p) c.set(r, l, B.LAVA);
        else if (x < p + 0.06) c.set(r, l, B.HARD);
        else if (x < p + 0.16) c.set(r, l, B.GEM);
      }
    }
    c.heat = 0.5 + 0.3 * c.intensity;
  },
};

/** Lava walls with narrow soft gaps (hard posts at the edges). */
const lavaGates: PatternDef = {
  id: 'lavaGates',
  grit: 0.21,
  minRow: 320,
  weight: (c) => 0.4 + 0.6 * lavaRamp(c.startRow),
  build(c) {
    const rng = c.rng;
    const gw = c.intensity > 0.6 ? 1 : 2;
    const count = 3 + rng.int(2);
    const pos = scratchGates;
    const rowsAt = scratchGateRows;
    let g = clamp(c.entry - rng.int(gw), 0, L - gw);
    let prev = g;
    let r = Math.max(1, c.firstShift);
    for (let i = 0; i < count; i++) {
      if (i > 0) {
        const jump = 1 + rng.int(3);
        let ng = prev + (rng.next() < 0.5 ? -jump : jump);
        if (ng < 0 || ng > L - gw) ng = prev - (ng - prev);
        g = clamp(ng, 0, L - gw);
        const dist = Math.max(0, Math.abs(g - prev) - (gw - 1));
        r += dist * c.gap + 2;
      }
      pos[i] = g;
      rowsAt[i] = r;
      prev = g;
    }
    const n = Math.min(r + 2, 30);
    c.begin(n);
    c.softField(0, n, 0.1, 0.04);
    for (let i = 0; i < count; i++) {
      const gr = rowsAt[i];
      if (gr >= n) break;
      for (let l = 0; l < L; l++) {
        const inGate = l >= pos[i] && l < pos[i] + gw;
        c.set(gr, l, inGate ? B.SOFT : l === 0 || l === LAST ? B.HARD : B.LAVA);
      }
      if (gr > 0) c.set(gr - 1, pos[i], B.GEM);
    }
    c.heat = 0.55;
  },
};

/** All patterns. Order is stable (indices are used for stats). */
export const PATTERNS: readonly PatternDef[] = [
  introSoft,
  introGems,
  introRocks,
  breather,
  filler,
  gemTrail,
  softBand,
  gemDiamond,
  pillars,
  zigzag,
  funnel,
  checker,
  teeth,
  slalom,
  boulders,
  freefall,
  gemVault,
  tntCache,
  riskSplit,
  powerupAlcove,
  crackedWall,
  crackedFloor,
  lavaField,
  lavaGates,
];

export const PATTERN_IDS: readonly string[] = PATTERNS.map((p) => p.id);

/** Scripted tutorial order (by chunk). */
export const TUTORIAL_SEQUENCE: readonly PatternDef[] = [introSoft, introGems, introRocks, introRocks, introRocks];

export const BREATHER: PatternDef = breather;
