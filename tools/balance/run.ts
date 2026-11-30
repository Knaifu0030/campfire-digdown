/**
 * Balance harness. Usage:
 *   npm run balance                       # novice/average/expert/perfect + upgraded average, 300 seeds each (~3 min)
 *   npm run balance -- --structural       # + mistake-free / survival-first variants (slow, ~10 min)
 *   npm run balance -- --n 100            # fewer seeds
 *   npm run balance -- --only novice,perfect
 *   npm run balance -- --dump perfect:1033   # print the live rows around that run's death
 *   npm run balance -- --sweep mistakeRate --profile average   (also greed, reactionDelay, timingJitter, minActionInterval)
 *   npm run balance -- --ablate           # each upgrade alone at max level
 *   npm run balance -- --gem-scale 0.5    # economy sensitivity (gems scaled)
 *   npx tsx tools/balance/trace.ts average 1000 150   # planner trace
 *   npx tsx tools/balance/dashSpacing.ts   # generator audit of forced-dash wall spacing
 *   npm run balance -- --maxTime 900 --overhead 12 --daily-every 8
 * Raw results go to tools/balance/out/*.json (git-ignored).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PATTERN_IDS } from '../../client/src/game/sim/worldGen';
import { UPGRADES, UPGRADE_IDS, getRunModifiers, purchaseUpgrade, totalUpgradeCost, nextUpgradeCost, type UpgradeLevels } from '../../client/src/game/meta/upgrades';
import { defaultSave, type SaveData } from '../../client/src/game/save';
import { finishRunOnSave } from '../../client/src/game/meta/progression';
import { MISSION_TEMPLATES } from '../../client/src/game/meta/missions';
import type { RunResult } from '../../client/src/game/meta/runResult';
import type { RunModifiers } from '../../client/src/game/sim/modifiers';
import { Rng } from '../../client/src/game/sim/rng';
import { PROFILES, cleanVariant, carefulVariant, type BotProfile } from './bots';
import { runOne, type RunRecord, type DeathInfo, N_PATTERNS } from './harness';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, 'out');

// ---------------------------------------------------------------------------
// args
// ---------------------------------------------------------------------------
const argv = process.argv.slice(2);
const arg = (name: string, def: string): string => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : def;
};
const N = Number(arg('n', '300'));
const SEED0 = Number(arg('seed0', '1000'));
const MAX_TIME = Number(arg('maxTime', '300'));
const OVERHEAD = Number(arg('overhead', '12')); // seconds of menu/death-screen time per run
const DAILY_EVERY = Number(arg('daily-every', '8'));
const ONLY = arg('only', '').split(',').filter(Boolean);
const DUMP = arg('dump', '');
/** Also run the mistake-free ('-clean') and survival-first ('-careful') variants of novice/average/expert (slow: they live long). */
const STRUCTURAL = argv.includes('--structural');
/** Economy sensitivity: scale the gems of every bootstrapped run (e.g. 0.5 = the player collects half what the bot does). */
const GEM_SCALE = Number(arg('gem-scale', '1'));

// ---------------------------------------------------------------------------
// upgrade sets
// ---------------------------------------------------------------------------
const lv = (o: Partial<UpgradeLevels>): UpgradeLevels => ({
  magnetDuration: 0, shieldDuration: 0, drillDuration: 0, dashCooldown: 0, comboWindow: 0,
  gemValue: 0, headStart: 0, luckyDig: 0, revive: 0, ...o,
});
const MID_LEVELS = lv({ magnetDuration: 3, shieldDuration: 3, drillDuration: 2, dashCooldown: 2, comboWindow: 2, gemValue: 3, luckyDig: 2, headStart: 1 });
const MAX_LEVELS = lv(Object.fromEntries(UPGRADE_IDS.map((id) => [id, UPGRADES[id].maxLevel])) as Partial<UpgradeLevels>);

function costOf(levels: UpgradeLevels): number {
  let t = 0;
  for (const id of UPGRADE_IDS) for (let l = 0; l < levels[id]; l++) t += UPGRADES[id].cost(l) ?? 0;
  return t;
}
const modsFor = (levels: UpgradeLevels): RunModifiers => getRunModifiers({ upgrades: levels } as SaveData);

// ---------------------------------------------------------------------------
// stats helpers
// ---------------------------------------------------------------------------
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
function pct(a: number[], q: number): number {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}
const f0 = (x: number) => String(Math.round(x));
const f1 = (x: number) => x.toFixed(1);
const f2 = (x: number) => x.toFixed(2);
const pad = (s: string, n: number) => s.padStart(n);
const padr = (s: string, n: number) => s.padEnd(n);

interface Dist { mean: number; median: number; p10: number; p90: number }
function dist(a: number[]): Dist {
  return { mean: mean(a), median: pct(a, 0.5), p10: pct(a, 0.1), p90: pct(a, 0.9) };
}

const CURVE = [50, 100, 200, 300, 450, 600, 800, 1000, 1500, 2000];

interface SetSummary {
  key: string;
  profile: BotProfile;
  upgrades: UpgradeLevels | null;
  n: number;
  depth: Dist; score: Dist; time: Dist; gems: Dist;
  gemsPerMin: number;
  causes: Record<string, number>;
  survival: Record<number, number>;
  powerupsSpawnedPer100: number;
  powerupsCollectedPerRun: number;
  combo: { mean: number; median: number; p90: number; max: number; buckets: Record<string, number> };
  perRun: { nearMisses: number; crackedSmashed: number; tnt: number; lavaTouches: number; dashes: number; revives: number; mistakes: number; decisions: number };
  deathsByPattern: { id: string; deaths: number; shareOfDeaths: number; encounters: number; per1000: number }[];
  deaths100ByPattern: { id: string; deaths: number; shareOfDeaths: number; encounters: number; per1000: number }[];
  dashWall: { rowsMet: number; deathsOnWalls: number; deathRate: number; runsMeetingWall: number; runsDiedOnWall: number };
  crackedDeathsOffWall: number;
  /** Share of deaths per world event active at death, and share of alive-time each event was active. */
  deathsByEvent: Record<string, number>;
  eventTimeShare: Record<string, number>;
  deathsFast: number;
}

function summarise(key: string, profile: BotProfile, upgrades: UpgradeLevels | null, recs: RunRecord[]): SetSummary {
  const n = recs.length;
  const causes: Record<string, number> = { rock: 0, cracked: 0, lava: 0, survived: 0 };
  for (const r of recs) causes[r.cause] = (causes[r.cause] ?? 0) + 1;
  for (const k of Object.keys(causes)) causes[k] = (causes[k] / n) * 100;
  const survival: Record<number, number> = {};
  for (const d of CURVE) survival[d] = (recs.filter((r) => r.depth >= d).length / n) * 100;
  const totalTime = recs.reduce((s, r) => s + r.time, 0);
  const totalGems = recs.reduce((s, r) => s + r.gems, 0);
  const spawned = recs.reduce((s, r) => s + r.powerupsSpawned, 0);
  const rowsSeen = recs.reduce((s, r) => s + r.rowsSeen, 0);
  const combos = recs.map((r) => r.bestCombo);
  const buckets: Record<string, number> = { '<5': 0, '5-9': 0, '10-19': 0, '20-39': 0, '40+': 0 };
  for (const c of combos) buckets[c < 5 ? '<5' : c < 10 ? '5-9' : c < 20 ? '10-19' : c < 40 ? '20-39' : '40+']++;
  for (const k of Object.keys(buckets)) buckets[k] = (buckets[k] / n) * 100;

  const encTotal = new Array<number>(N_PATTERNS).fill(0);
  const enc100Total = new Array<number>(N_PATTERNS).fill(0);
  const deathsBy = new Array<number>(N_PATTERNS).fill(0);
  const deaths100By = new Array<number>(N_PATTERNS).fill(0);
  let deaths = 0;
  let deaths100 = 0;
  for (const r of recs) {
    for (let i = 0; i < N_PATTERNS; i++) { encTotal[i] += r.enc[i]; enc100Total[i] += r.enc100[i]; }
    if (r.cause !== 'survived') {
      deaths++;
      const i = PATTERN_IDS.indexOf(r.deathPattern);
      if (i >= 0) {
        deathsBy[i]++;
        if (r.deathRow < 100) { deaths100++; deaths100By[i]++; }
      }
    }
  }
  const rank = (by: number[], encs: number[], total: number) =>
    by.map((d, i) => ({ id: PATTERN_IDS[i], deaths: d, shareOfDeaths: total ? (d / total) * 100 : 0, encounters: encs[i], per1000: encs[i] ? (d / encs[i]) * 1000 : 0 }))
      .filter((x) => x.deaths > 0)
      .sort((a, b) => b.deaths - a.deaths);

  let rowsMet = 0;
  let deathsOnWalls = 0;
  let runsMeeting = 0;
  let runsDied = 0;
  let crackedOff = 0;
  for (const r of recs) {
    rowsMet += r.dashRowsMet;
    if (r.dashRowsMet > 0 || r.deathOnDashRow) runsMeeting++;
    if (r.cause === 'cracked' && r.deathOnDashRow) { deathsOnWalls++; runsDied++; }
    else if (r.cause === 'cracked') crackedOff++;
  }
  const wallEnc = rowsMet + deathsOnWalls;
  const evDeaths: Record<string, number> = {};
  const evTime: Record<string, number> = {};
  for (const r of recs) {
    if (r.cause !== 'survived') evDeaths[r.deathEvent] = (evDeaths[r.deathEvent] ?? 0) + (100 / Math.max(1, deaths));
    for (const [k, v] of Object.entries(r.eventTime)) evTime[k] = (evTime[k] ?? 0) + v;
  }
  for (const k of Object.keys(evTime)) evTime[k] = (evTime[k] / Math.max(1e-9, totalTime)) * 100;

  return {
    key, profile, upgrades, n,
    depth: dist(recs.map((r) => r.depth)),
    score: dist(recs.map((r) => r.score)),
    time: dist(recs.map((r) => r.time)),
    gems: dist(recs.map((r) => r.gems)),
    gemsPerMin: totalTime > 0 ? (totalGems / totalTime) * 60 : 0,
    causes, survival,
    powerupsSpawnedPer100: rowsSeen ? (spawned / rowsSeen) * 100 : 0,
    powerupsCollectedPerRun: mean(recs.map((r) => r.powerups)),
    combo: { mean: mean(combos), median: pct(combos, 0.5), p90: pct(combos, 0.9), max: Math.max(...combos), buckets },
    perRun: {
      nearMisses: mean(recs.map((r) => r.nearMisses)), crackedSmashed: mean(recs.map((r) => r.crackedSmashed)),
      tnt: mean(recs.map((r) => r.tnt)), lavaTouches: mean(recs.map((r) => r.lavaTouches)), dashes: mean(recs.map((r) => r.dashes)),
      revives: mean(recs.map((r) => r.revivesUsed)), mistakes: mean(recs.map((r) => r.botMistakes)), decisions: mean(recs.map((r) => r.botDecisions)),
    },
    deathsByPattern: rank(deathsBy, encTotal, deaths),
    deaths100ByPattern: rank(deaths100By, enc100Total, deaths100),
    dashWall: { rowsMet, deathsOnWalls, deathRate: wallEnc ? (deathsOnWalls / wallEnc) * 100 : 0, runsMeetingWall: runsMeeting, runsDiedOnWall: runsDied },
    crackedDeathsOffWall: crackedOff,
    deathsByEvent: evDeaths,
    eventTimeShare: evTime,
    deathsFast: deaths ? (recs.filter((r) => r.cause !== 'survived' && (r.deathBurst || r.deathEvent === 'speed_tunnel')).length / deaths) * 100 : 0,
  };
}

function printSummary(s: SetSummary): void {
  const L: string[] = [];
  L.push(`\n=== ${s.key}  (n=${s.n}) ===`);
  L.push(`${padr('', 10)}${pad('mean', 8)}${pad('median', 8)}${pad('p10', 8)}${pad('p90', 8)}`);
  const row = (name: string, d: Dist, f: (x: number) => string) => L.push(`${padr(name, 10)}${pad(f(d.mean), 8)}${pad(f(d.median), 8)}${pad(f(d.p10), 8)}${pad(f(d.p90), 8)}`);
  row('depth', s.depth, f0); row('score', s.score, f0); row('time(s)', s.time, f1); row('gems', s.gems, f1);
  L.push(`gems/min ${f1(s.gemsPerMin)} | powerups spawned/100 rows ${f2(s.powerupsSpawnedPer100)} | collected/run ${f2(s.powerupsCollectedPerRun)}`);
  L.push(`deaths: ${Object.entries(s.causes).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${f1(v)}%`).join('  ')}`);
  L.push(`reach depth: ${CURVE.map((d) => `${d}:${f0(s.survival[d])}%`).join('  ')}`);
  L.push(`best combo: mean ${f1(s.combo.mean)} median ${f0(s.combo.median)} p90 ${f0(s.combo.p90)} max ${s.combo.max} | ${Object.entries(s.combo.buckets).map(([k, v]) => `${k}:${f0(v)}%`).join(' ')}`);
  L.push(`per run: nearMiss ${f1(s.perRun.nearMisses)} cracked ${f1(s.perRun.crackedSmashed)} tnt ${f1(s.perRun.tnt)} lava ${f1(s.perRun.lavaTouches)} dashes ${f1(s.perRun.dashes)}${s.perRun.revives ? ` revives ${f2(s.perRun.revives)}` : ''} | bot mistakes ${f1(s.perRun.mistakes)}/${f0(s.perRun.decisions)} decisions`);
  L.push(`deaths by pattern (top 8): ` + s.deathsByPattern.slice(0, 8).map((x) => `${x.id} ${f0(x.deaths)} (${f0(x.shareOfDeaths)}%, ${f1(x.per1000)}/1000enc)`).join('; '));
  L.push(`by deaths/1000 encounters (>=10 deaths): ` + s.deathsByPattern.filter((x) => x.deaths >= 10).sort((a, b) => b.per1000 - a.per1000).slice(0, 6).map((x) => `${x.id} ${f1(x.per1000)}`).join('; '));
  L.push(`deaths by active event (% of deaths | % of alive time): ` + Object.keys({ ...s.deathsByEvent, ...s.eventTimeShare }).map((k) => `${k} ${f0(s.deathsByEvent[k] ?? 0)}|${f0(s.eventTimeShare[k] ?? 0)}`).join('  ') + `; deaths with speed burst/tunnel ${f0(s.deathsFast)}%`);
  console.log(L.join('\n'));
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
mkdirSync(OUT, { recursive: true });

if (DUMP) {
  const [pname, seedStr] = DUMP.split(':');
  const prof = PROFILES[pname] ?? (pname.endsWith('-careful') ? carefulVariant(PROFILES[pname.replace('-careful', '')]) : cleanVariant(PROFILES[pname.replace('-clean', '')]));
  const r = runOne(Number(seedStr), prof, { maxTime: MAX_TIME, captureDeath: (d) => { console.log(d, '\n' + d.dumpLive); } });
  console.log(`depth ${r.depth} time ${f1(r.time)} cause ${r.cause} pattern ${r.deathPattern}`);
  process.exit(0);
}

if (argv.includes('--ablate')) {
  // npm run balance -- --ablate [--profile average] [--n 150]: each upgrade alone at max level vs none
  const base = PROFILES[arg('profile', 'average')];
  console.log(`upgrade ablation on '${base.name}' (n=${N}): each upgrade alone at max level`);
  console.log(`${padr('upgrade', 16)}${pad('cost', 7)}${pad('depth med', 10)}${pad('time med', 9)}${pad('gems/run', 9)}${pad('pu/run', 8)}${pad('>=300', 7)}${pad('>=600', 7)}`);
  const sets: [string, UpgradeLevels][] = [['(none)', lv({})], ...UPGRADE_IDS.map((id) => [id, lv({ [id]: UPGRADES[id].maxLevel })] as [string, UpgradeLevels])];
  for (const [name, levels] of sets) {
    const mods = modsFor(levels);
    const rs: RunRecord[] = [];
    for (let i = 0; i < N; i++) rs.push(runOne(SEED0 + i, base, { maxTime: MAX_TIME, modifiers: mods }));
    const sm = summarise(name, base, levels, rs);
    // banked gems include the gemValue multiplier
    const banked = mean(rs.map((r) => Math.floor(r.gems * mods.gemValueMult + 1e-9)));
    console.log(`${padr(name, 16)}${pad(f0(costOf(levels)), 7)}${pad(f0(sm.depth.median), 10)}${pad(f0(sm.time.median), 9)}${pad(f1(banked), 9)}${pad(f2(sm.powerupsCollectedPerRun), 8)}${pad(f0(sm.survival[300]) + '%', 7)}${pad(f0(sm.survival[600]) + '%', 7)}`);
  }
  process.exit(0);
}

if (arg('sweep', '')) {
  // npm run balance -- --sweep mistakeRate --profile average --n 150   (also: greed, reactionDelay, timingJitter)
  const field = arg('sweep', '') as keyof BotProfile;
  const base = PROFILES[arg('profile', 'average')];
  const values: Record<string, number[]> = {
    mistakeRate: [0, 0.01, 0.02, 0.04, 0.08, 0.12, 0.2, 0.3],
    greed: [0, 0.4, 1, 1.8, 3],
    reactionDelay: [0, 0.1, 0.2, 0.3, 0.45, 0.6],
    timingJitter: [0, 0.02, 0.05, 0.1, 0.2],
    minActionInterval: [0.05, 0.1, 0.15, 0.22, 0.3, 0.4],
  };
  console.log(`sweep of ${field} on '${base.name}' (n=${N}); other fields as the profile`);
  console.log(`${padr(String(field), 14)}${pad('depth med', 10)}${pad('p10', 7)}${pad('p90', 7)}${pad('time med', 9)}${pad('gems/run', 9)}${pad('gems/min', 9)}${pad('>=100', 7)}${pad('>=300', 7)}${pad('>=600', 7)}`);
  for (const v of values[field as string] ?? []) {
    const prof = { ...base, [field]: v } as BotProfile;
    const rs: RunRecord[] = [];
    for (let i = 0; i < N; i++) rs.push(runOne(SEED0 + i, prof, { maxTime: MAX_TIME }));
    const sm = summarise('sweep', prof, null, rs);
    console.log(`${padr(String(v), 14)}${pad(f0(sm.depth.median), 10)}${pad(f0(sm.depth.p10), 7)}${pad(f0(sm.depth.p90), 7)}${pad(f0(sm.time.median), 9)}${pad(f1(sm.gems.mean), 9)}${pad(f1(sm.gemsPerMin), 9)}${pad(f0(sm.survival[100]) + '%', 7)}${pad(f0(sm.survival[300]) + '%', 7)}${pad(f0(sm.survival[600]) + '%', 7)}`);
  }
  process.exit(0);
}

interface SetDef { key: string; profile: BotProfile; levels: UpgradeLevels | null; capture?: boolean }
const defs: SetDef[] = [
  { key: 'novice', profile: PROFILES.novice, levels: null },
  { key: 'average', profile: PROFILES.average, levels: null },
  { key: 'expert', profile: PROFILES.expert, levels: null },
  { key: 'perfect', profile: PROFILES.perfect, levels: null, capture: true },
  { key: 'average+mid', profile: PROFILES.average, levels: MID_LEVELS },
  { key: 'average+max', profile: PROFILES.average, levels: MAX_LEVELS },
];
if (STRUCTURAL) {
  for (const k of ['novice', 'average', 'expert']) defs.push({ key: `${k}-clean`, profile: cleanVariant(PROFILES[k]), levels: null });
  for (const k of ['novice', 'average', 'expert']) defs.push({ key: `${k}-careful`, profile: carefulVariant(PROFILES[k]), levels: null });
}
const active = defs.filter((d) => ONLY.length === 0 || ONLY.includes(d.key));

const summaries: Record<string, SetSummary> = {};
const records: Record<string, RunRecord[]> = {};
const perfectDeaths: DeathInfo[] = [];
const t0 = Date.now();

for (const d of active) {
  const mods = d.levels ? modsFor(d.levels) : undefined;
  const recs: RunRecord[] = [];
  const ts = Date.now();
  for (let i = 0; i < N; i++) {
    recs.push(runOne(SEED0 + i, d.profile, {
      maxTime: MAX_TIME,
      modifiers: mods,
      captureDeath: d.capture ? (info) => perfectDeaths.push(info) : undefined,
    }));
  }
  records[d.key] = recs;
  const sum = summarise(d.key, d.profile, d.levels, recs);
  summaries[d.key] = sum;
  printSummary(sum);
  writeFileSync(join(OUT, `${d.key.replace('+', '_')}.json`), JSON.stringify({ summary: sum, upgrades: d.levels, runs: recs }, null, 1));
  console.error(`  [${d.key}: ${((Date.now() - ts) / 1000).toFixed(1)}s]`);
}

// ---------------------------------------------------------------------------
// compact comparison table
// ---------------------------------------------------------------------------
console.log('\n=== compact table (median [p10-p90]) ===');
console.log(`${padr('set', 14)}${pad('depth', 20)}${pad('time s', 20)}${pad('gems/run', 10)}${pad('gems/min', 9)}${pad('pu/100r', 8)}${pad('>=100', 6)}${pad('>=300', 6)}${pad('>=600', 6)}`);
for (const d of active) {
  const s = summaries[d.key];
  console.log(`${padr(d.key, 14)}${pad(`${f0(s.depth.median)} [${f0(s.depth.p10)}-${f0(s.depth.p90)}]`, 20)}${pad(`${f0(s.time.median)} [${f0(s.time.p10)}-${f0(s.time.p90)}]`, 20)}${pad(f1(s.gems.mean), 10)}${pad(f1(s.gemsPerMin), 9)}${pad(f2(s.powerupsSpawnedPer100), 8)}${pad(f0(s.survival[100]) + '%', 6)}${pad(f0(s.survival[300]) + '%', 6)}${pad(f0(s.survival[600]) + '%', 6)}`);
}

// ---------------------------------------------------------------------------
// sanity checks
// ---------------------------------------------------------------------------
const checks: Record<string, unknown> = {};

if (summaries.perfect) {
  const recs = records.perfect;
  const died = recs.filter((r) => r.cause !== 'survived');
  console.log(`\n=== (a) perfect bot: ${died.length}/${recs.length} runs died; median depth ${f0(summaries.perfect.depth.median)}; died before 300: ${recs.filter((r) => r.depth < 300 && r.cause !== 'survived').length}, before 600: ${recs.filter((r) => r.depth < 600 && r.cause !== 'survived').length}, before 800: ${recs.filter((r) => r.depth < 800 && r.cause !== 'survived').length}, before 1000: ${recs.filter((r) => r.depth < 1000 && r.cause !== 'survived').length}`);
  const byCause: Record<string, number> = {};
  for (const r of died) byCause[r.cause] = (byCause[r.cause] ?? 0) + 1;
  const onWall = perfectDeaths.filter((x) => x.onDashRow).length;
  const wallPair = perfectDeaths.filter((x) => x.onDashRow && x.dashRowWithin14).length;
  const fast = perfectDeaths.filter((x) => x.rowsPerSec > 12).length;
  console.log(`   causes ${JSON.stringify(byCause)}; on a forced-dash row: ${onWall} (of which another wall <=14 rows above: ${wallPair}); death speed >12 rows/s: ${fast}; speed burst/tunnel active: ${perfectDeaths.filter((x) => x.speedBurst > 0 || x.event === 'speed_tunnel').length}`);
  const shallow = perfectDeaths.filter((x) => x.row < 1000).sort((a, b) => a.row - b.row);
  let dump = '';
  for (const x of perfectDeaths.sort((a, b) => a.row - b.row)) {
    dump += `\n##### seed ${x.seed} row ${x.row} cause ${x.cause} t=${f1(x.time)}s speed ${f1(x.rowsPerSec)} rows/s event ${x.event} burst ${f1(x.speedBurst)} onWall ${x.onDashRow} wallWithin14 ${x.dashRowWithin14}\n${x.dumpLive}`;
  }
  writeFileSync(join(OUT, 'perfect-deaths.txt'), '@ = bot lane, = = generator safe-path lane, - = consumed cell, % cracked, # hard, ~ lava, * gem\n' + dump);
  console.log(`   deaths before row 1000 (full dumps in out/perfect-deaths.txt): ${shallow.map((x) => `seed ${x.seed} row ${x.row} ${x.cause}${x.onDashRow ? '(wall)' : ''}${x.dashRowWithin14 ? '+wall<=14 above' : ''} v=${f1(x.rowsPerSec)}`).join('; ') || 'none'}`);
  checks.perfect = { died: died.length, byCause, onWall, wallPair, fast, shallow: shallow.map((x) => ({ seed: x.seed, row: x.row, cause: x.cause, onWall: x.onDashRow, wallWithin14: x.dashRowWithin14, rowsPerSec: x.rowsPerSec, event: x.event })) };
}

if (summaries.novice) {
  const s = summaries.novice;
  console.log(`\n=== (b) novice deaths in the first 100 rows: ${s.deaths100ByPattern.reduce((a, x) => a + x.deaths, 0)} of ${s.n} runs`);
  console.log('   ' + s.deaths100ByPattern.slice(0, 8).map((x) => `${x.id} ${x.deaths} (${f0(x.shareOfDeaths)}% of early deaths, ${f1(x.per1000)}/1000 enc over ${x.encounters} enc)`).join('\n   '));
  checks.noviceEarly = s.deaths100ByPattern;
}

if (summaries.average) {
  const s = summaries.average;
  console.log(`\n=== (c) forced-dash walls, average profile: met ${s.dashWall.rowsMet + s.dashWall.deathsOnWalls} walls in ${s.dashWall.runsMeetingWall} runs; died on a wall ${s.dashWall.deathsOnWalls} times => ${f1(s.dashWall.deathRate)}% of wall encounters, ${f1((s.dashWall.runsDiedOnWall / s.n) * 100)}% of all runs end on a wall; cracked deaths off-wall: ${s.crackedDeathsOffWall}`);
  for (const k of ['novice', 'expert', 'average-clean', 'perfect']) {
    const o = summaries[k];
    if (o) console.log(`   ${padr(k, 14)} wall encounters ${o.dashWall.rowsMet + o.dashWall.deathsOnWalls}, deaths ${o.dashWall.deathsOnWalls} (${f1(o.dashWall.deathRate)}%)`);
  }
  checks.dashWalls = Object.fromEntries(active.map((d) => [d.key, summaries[d.key].dashWall]));
}

// ---------------------------------------------------------------------------
// (d) economy: replay bootstrapped average-profile runs through the real meta layer
// ---------------------------------------------------------------------------
function economy(): void {
  const base = records.average;
  if (!base) return;
  const pools = [records.average, records['average+mid'] ?? records.average, records['average+max'] ?? records.average].map((rs) => rs.map((r) => ({ res: r.result, time: r.time })));
  const total = totalUpgradeCost();
  const midCost = costOf(MID_LEVELS);
  const CAMPAIGNS = 200;
  const MAX_RUNS = 4000;
  const rng = new Rng(12345);
  const firstAff: number[] = [];
  const firstAffMin: number[] = [];
  const firstBought: number[] = [];
  const milestones = [0.25, 0.5, 0.75, 1];
  const runsTo: Record<string, number[]> = {};
  const minsTo: Record<string, number[]> = {};
  const gemsPerRun: number[] = [];
  const missionShare: number[] = [];
  let missionGemsAll = 0;
  let runGemsAll = 0;
  for (const m of milestones) { runsTo[m] = []; minsTo[m] = []; }
  const minCost = Math.min(...UPGRADE_IDS.map((id) => UPGRADES[id].cost(0) ?? Infinity));

  for (let c = 0; c < CAMPAIGNS; c++) {
    let save: SaveData = defaultSave();
    let spent = 0;
    let minutes = 0;
    let gotFirstAff = false;
    let gotFirstBuy = false;
    const reached = new Set<number>();
    for (let run = 1; run <= MAX_RUNS; run++) {
      const frac = spent / total;
      const pool = pools[frac < 0.3 ? 0 : frac < 0.75 ? 1 : 2];
      const pick = pool[rng.int(pool.length)];
      const daily = DAILY_EVERY > 0 && run % DAILY_EVERY === 0;
      const mods = getRunModifiers(save);
      const res: RunResult = {
        ...pick.res,
        gems: Math.floor(pick.res.gems * GEM_SCALE),
        mode: daily ? 'daily' : 'normal',
        dailyDate: daily ? `2030-01-${String(run).padStart(5, '0')}` : undefined,
        gemValueMult: daily ? 1 : mods.gemValueMult,
      };
      const before = save.totalGems;
      const fin = finishRunOnSave(save, res, new Date(2030, 0, 1 + run));
      save = fin.save;
      minutes += (pick.time + OVERHEAD) / 60;
      gemsPerRun.push(fin.summary.gemsEarned + fin.summary.missionRewardGems);
      missionGemsAll += fin.summary.missionRewardGems;
      runGemsAll += fin.summary.gemsEarned;
      void before;
      if (!gotFirstAff && save.totalGems >= minCost) { gotFirstAff = true; firstAff.push(run); firstAffMin.push(minutes); }
      // spend: cheapest next level first, whenever affordable
      for (;;) {
        let bestId: (typeof UPGRADE_IDS)[number] | null = null;
        let bestCost = Infinity;
        for (const id of UPGRADE_IDS) {
          const cst = nextUpgradeCost(save, id);
          if (cst !== null && cst < bestCost) { bestCost = cst; bestId = id; }
        }
        if (!bestId || bestCost > save.totalGems) break;
        const r = purchaseUpgrade(save, bestId);
        if (!r.ok) break;
        save = r.save;
        spent += r.cost;
        if (!gotFirstBuy) { gotFirstBuy = true; firstBought.push(run); }
      }
      for (const m of milestones) {
        if (!reached.has(m) && spent >= total * m - 1e-6) { reached.add(m); runsTo[m].push(run); minsTo[m].push(minutes); }
      }
      if (reached.has(1)) break;
    }
  }
  const med = (a: number[]) => (a.length ? pct(a, 0.5) : NaN);
  console.log(`\n=== (d) economy (bootstrap of average-profile runs through the real meta layer; ${OVERHEAD}s menu overhead per run, 1 daily run per ${DAILY_EVERY}; cheapest-upgrade-first spending) ===`);
  console.log(`   gem scale ${GEM_SCALE}; tree cost ${total} gems (mid set ${midCost}); cheapest first level ${minCost}`);
  console.log(`   avg gems per run: collected ${f1(mean(base.map((r) => r.result.gems)))} | banked incl. mission rewards, over a campaign ${f1(mean(gemsPerRun))} (missions are ${f0((missionGemsAll / (missionGemsAll + runGemsAll)) * 100)}% of income)`);
  console.log(`   first upgrade affordable (${minCost} gems): median ${f1(med(firstAff))} runs (${f1(med(firstAffMin))} min) [p10 ${f1(pct(firstAff, 0.1))}, p90 ${f1(pct(firstAff, 0.9))} runs]`);
  for (const m of milestones) {
    console.log(`   ${f0(m * 100)}% of tree bought: median ${f0(med(runsTo[m]))} runs, ${f1(med(minsTo[m]) / 60)} h of play [p10 ${f1(pct(minsTo[m], 0.1) / 60)} h, p90 ${f1(pct(minsTo[m], 0.9) / 60)} h] (${runsTo[m].length}/${CAMPAIGNS} campaigns finished)`);
  }
  // quick mission income estimate from rewardBase
  const rb = MISSION_TEMPLATES.map((t) => t.rewardBase);
  console.log(`   mission rewardBase range ${Math.min(...rb)}-${Math.max(...rb)} (mean ${f1(mean(rb))}), +60% per tier; 3 active at a time`);
  checks.economy = {
    treeCost: total, minCost,
    firstAffordableRuns: { median: med(firstAff), p10: pct(firstAff, 0.1), p90: pct(firstAff, 0.9) },
    firstAffordableMinutes: med(firstAffMin),
    milestonesHours: Object.fromEntries(milestones.map((m) => [m, { medianRuns: med(runsTo[m]), medianHours: med(minsTo[m]) / 60, p10Hours: pct(minsTo[m], 0.1) / 60, p90Hours: pct(minsTo[m], 0.9) / 60 }])),
    avgGemsPerRunIncludingMissions: mean(gemsPerRun),
    missionShare: missionGemsAll / (missionGemsAll + runGemsAll),
  };
}
economy();

writeFileSync(join(OUT, 'summary.json'), JSON.stringify({ params: { N, SEED0, MAX_TIME, OVERHEAD, DAILY_EVERY, midCost: costOf(MID_LEVELS), maxCost: costOf(MAX_LEVELS) }, summaries, checks }, null, 1));
console.log(`\nraw results: ${OUT}  (total ${((Date.now() - t0) / 1000).toFixed(0)}s)`);
