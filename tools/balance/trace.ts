/** Debug: print the bot's planner output from sim time >= t0.   npx tsx tools/balance/trace.ts <profile> <seed> <t0> */
import { createSim, stepSim, FIXED_DT } from '../../client/src/game/sim/simulation';
import { Bot, PROFILES, cleanVariant, carefulVariant } from './bots';
const [pname = 'perfect', seedS = '1000', t0S = '0'] = process.argv.slice(2);
const base = PROFILES[pname.replace(/-(clean|careful)$/, '')];
const prof = pname.endsWith('-careful') ? carefulVariant(base) : pname.endsWith('-clean') ? cleanVariant(base) : base;
const seed = Number(seedS);
const s = createSim(seed);
const bot = new Bot(prof, seed);
bot.debug = (m) => { if (s.time >= Number(t0S)) console.log(s.time.toFixed(3), m); };
for (let i = 0; i < 400000 && s.player.alive; i++) stepSim(FIXED_DT, bot.act(s), s);
