'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { VGC, savedLines } = require('./helpers.js');
require('../vendor/smogon-calc.js');
require('../lib/advisor.js');

const calc = globalThis.SmogonCalc;
const flat = (n, hp = 180) => ({ hp, atk: n, def: n, spa: n, spd: n, spe: n });
const me = (species, moves, extra) => ({ species, stats: flat(120), ability: '', item: '', moves, ...extra });
const foe = (name, moves, extra) => ({
  name, forme: name, moves: Object.entries(moves).map(([id, p]) => ({ id, p })), abilities: [], ability: null, item: null,
  spread: { nature: 'Serious', sp: {} }, source: 'prueba', ...extra,
});
const PIXILATE = { ability: 'Pixilate', abilities: [{ id: 'pixilate', p: 1 }], item: 'fairyfeather', spread: { nature: 'Modest', sp: { spa: 32 } } };
const SYLVEON = foe('Sylveon', { hypervoice: 1, hyperbeam: 0.6 }, PIXILATE);
const INDEEDEE = foe('Indeedee-F', { followme: 0.99, helpinghand: 0.88, psychic: 0.86 }, { ability: 'Psychic Surge', abilities: [{ id: 'psychicsurge', p: 0.99 }] });
const TEAM = [
  me('Latias', ['dragondance', 'dragonclaw', 'steelwing'], { ability: 'levitate' }),
  me('Garchomp', ['earthquake', 'dragonclaw'], { ability: 'roughskin' }),
  me('Heatran', ['heatwave', 'flashcannon'], { ability: 'flashfire' }),
  me('Archaludon', ['thunderbolt', 'dracometeor'], { ability: 'stamina' }),
  me('Sinistcha', ['matchagotcha'], { ability: 'hospitality' }),
  me('Incineroar', ['fakeout', 'darkestlariat'], { ability: 'intimidate' }),
];
const run = (rivals, mine = TEAM, extra) => VGC.advise({ mine, rivals, ...extra }, calc);
const cellOf = (a, mine, rival) => a.matrix.find((r) => r.name === mine).cells[a.rivals.findIndex((r) => r.name === rival)];
const rank = (a, names) => a.ranking.find((r) => [...r.names].sort().join() === [...names].sort().join());

test('the packed calculator is the pinned one and gives its numbers', () => {
  assert.match(fs.readFileSync(path.join(__dirname, '../vendor/smogon-calc.js'), 'utf8'), /^\/\/ @smogon\/calc 0\.11\.0 \(MIT\)/);
  const c = cellOf(run([SYLVEON]), 'Garchomp', 'Sylveon');
  const gen = calc.Generations.get(9);
  assert.strictEqual(c.best.move, 'Earthquake');
  assert.ok(gen.moves.get('hypervoice').target === 'allAdjacentFoes');
});

test('stats solve back to the spread that gives them', () => {
  const base = { hp: 80, atk: 90, def: 100, spa: 110, spd: 120, spe: 70 };
  const sp = { hp: 10, atk: 32, def: 4, spa: 0, spd: 0, spe: 20 };
  assert.deepStrictEqual(VGC.inferSpread(base, VGC.statsOf(base, sp, 'Adamant')), { nature: 'Adamant', sp });
  assert.strictEqual(VGC.inferSpread(base, flat(900)), null);
});

test('my Mega stone puts the Mega in the matrix', () => {
  const base = calc.Generations.get(9).species.get('latias').baseStats;
  const latias = me('Latias', ['dragonclaw'], { item: 'latiasite', ability: 'levitate', stats: VGC.statsOf(base, { atk: 32, spe: 32 }, 'Adamant') });
  const a = run([SYLVEON], [latias, ...TEAM.slice(1)]);
  assert.strictEqual(a.matrix[0].forme, 'Latias-Mega');
});

test('Hyper Beam is shown with its mark and does not count', () => {
  const plain = run([foe('Sylveon', { hypervoice: 1 }, PIXILATE)]);
  const beam = run([SYLVEON]);
  const c = cellOf(beam, 'Heatran', 'Sylveon');
  assert.deepStrictEqual([c.worst.move, c.worst.counted], ['Hyper Beam', false]);
  for (const [i, row] of beam.matrix.entries()) assert.strictEqual(row.cells[0].score, plain.matrix[i].cells[0].score);
});

test('a near-certain area attack costs each one it takes down, more when shared', () => {
  const a = run([SYLVEON, INDEEDEE]);
  const [area] = a.areas.filter((x) => x.move === 'Hyper Voice');
  assert.strictEqual(area.helper, 'Indeedee-F');
  const falls = area.hits.filter((h) => h.falls).map((h) => h.name);
  assert.ok(falls.includes('Garchomp') && falls.includes('Latias'), falls.join());
  assert.ok(!falls.includes('Heatran'));
  assert.strictEqual(rank(a, ['Latias', 'Garchomp', 'Heatran', 'Archaludon']).parts.area, -1);
  assert.strictEqual(rank(a, ['Garchomp', 'Heatran', 'Archaludon', 'Incineroar']).parts.area, -0.25);
  // under 80% it is not near certain
  const unsure = run([{ ...SYLVEON, moves: [{ id: 'hypervoice', p: 0.79 }] }, INDEEDEE]);
  assert.deepStrictEqual(unsure.areas, []);
});

test('Helping Hand counts from 30% on and only from a partner', () => {
  const voice = (rivals) => run(rivals).areas[0].hits.find((h) => h.name === 'Latias').max;
  const without = voice([SYLVEON, foe('Dondozo', { wavecrash: 1 })]);
  assert.ok(voice([SYLVEON, INDEEDEE]) > without * 1.4);
  assert.strictEqual(voice([SYLVEON, { ...INDEEDEE, moves: [{ id: 'helpinghand', p: 0.29 }] }]), without);
});

test('Follow Me lowers single target attacks on the partner, not area ones', () => {
  const alone = run([SYLVEON, foe('Dondozo', { wavecrash: 1 })]);
  const led = run([SYLVEON, INDEEDEE]);
  assert.ok(cellOf(led, 'Archaludon', 'Sylveon').score < cellOf(alone, 'Archaludon', 'Sylveon').score);
  assert.strictEqual(cellOf(led, 'Garchomp', 'Sylveon').score, cellOf(alone, 'Garchomp', 'Sylveon').score);
  // the numbers shown are the real damage
  assert.deepStrictEqual(cellOf(led, 'Archaludon', 'Sylveon').best, cellOf(alone, 'Archaludon', 'Sylveon').best);
});

test('a lead whose area attack hits its partner x2 or x4 never comes out', () => {
  const a = run([foe('Glimmora', { powergem: 0.9 }), foe('Manectric', { thunderbolt: 0.9 })], TEAM.slice(0, 4));
  for (const l of a.leads) {
    assert.ok(!(l.names.includes('Garchomp') && (l.names.includes('Heatran') || l.names.includes('Archaludon'))), l.names.join());
  }
  assert.strictEqual(a.four.parts.allyHit, -0.3);
  assert.ok(a.four.warnings.includes('Earthquake de Garchomp golpea a Heatran x4'));
  // Levitate is not hit: that pair stays
  const b = run([foe('Glimmora', { powergem: 0.9 })], [TEAM[0], TEAM[1], me('Latios', ['dracometeor'], { ability: 'levitate' }), me('Corviknight', ['bravebird'])]);
  assert.strictEqual(b.four.parts.allyHit, 0);
  assert.strictEqual(b.leads.length, 2);
});

test('no lead at all when every pair hits itself', () => {
  const quake = (s) => me(s, ['earthquake'], { ability: '' });
  assert.deepStrictEqual(run([SYLVEON], ['Heatran', 'Arcanine', 'Magnezone', 'Toxtricity'].map(quake)).leads, []);
});

test('Psychic Terrain: my priority pays, setup leads pay in front of Fake Out', () => {
  const a = run([SYLVEON, INDEEDEE]);
  assert.strictEqual(a.field[0].effect, 'Psychic');
  assert.strictEqual(rank(a, ['Incineroar', 'Heatran', 'Archaludon', 'Sinistcha']).parts.blocked, -0.2);
  const setup = TEAM.slice(2).map((m) => ({ ...m, moves: [...m.moves, 'swordsdance'] }));
  const leads = (p) => run([foe('Sneasler', { fakeout: p, closecombat: 0.9 })], setup).leads;
  for (const l of leads(0.3)) assert.ok(l.warnings.some((w) => /con setup frente a Fake Out de Sneasler/.test(w)));
  for (const l of leads(0.29)) assert.ok(!l.warnings.some((w) => /con setup/.test(w)));
  assert.deepStrictEqual([leads(0.3)[0].parts.fakeOut, leads(0.29)[0].parts.fakeOut], [-0.4, 0]);
});

test('Commander: who hits Dondozo hard, special first', () => {
  const pair = [foe('Tatsugiri', { dragonpulse: 0.3 }), foe('Dondozo', { wavecrash: 0.5 })];
  const { hits } = run(pair).commander;
  assert.deepStrictEqual(hits.map((h) => `${h.name} ${h.move} x${h.mult} ${h.category}`), ['Archaludon Thunderbolt x2 Special', 'Sinistcha Matcha Gotcha x2 Special']);
  assert.strictEqual(run([pair[0]]).commander, null);
});

test('threats nobody answers, and those with a single answer', () => {
  const wall = foe('Dondozo', { wavecrash: 1 }, { spread: { nature: 'Impish', sp: { hp: 32, def: 32, spd: 2 } } });
  const weak = ['Magikarp', 'Pikachu', 'Eevee', 'Ditto'].map((s) => me(s, ['tackle'], { stats: flat(40, 100) }));
  assert.deepStrictEqual(run([wall], weak).threats.team, ['Dondozo']);
  const a = run([SYLVEON, INDEEDEE, foe('Glimmora', { earthpower: 0.98 })]);
  for (const x of a.threats.single) assert.ok(a.four.names.includes(x.by));
});

test('reasons carry numbers and a rival out of the calculator does not count', () => {
  const a = run([SYLVEON, INDEEDEE, foe('Noexiste', { tackle: 1 })]);
  for (const r of [...a.four.reasons, ...a.leads.flatMap((l) => l.reasons)]) assert.match(r, /\d|actúan antes/);
  assert.strictEqual(a.rivals[2].known, false);
  assert.ok(a.matrix.every((row) => row.cells[2].score === 0));
});

test('the likely set: most used forme, history over usage, STAB inferred and told', () => {
  const u = (name, n, extra) => ({ name, n, items: [{ name: 'x', pct: 100 }], abilities: [{ name: 'intimidate', pct: 100 }], moves: [{ name: 'snarl', pct: 90 }], natures: [], spreads: [], ...extra });
  const mega = VGC.rivalSet({ name: 'Manectric' }, { usage: u('Manectric', 10), megas: [u('Manectric-Mega', 90, { items: [{ name: 'manectite', pct: 100 }] })] });
  assert.deepStrictEqual([mega.forme, mega.item, mega.ability], ['Manectric-Mega', 'manectite', 'intimidate']);
  const stab = VGC.rivalSet({ name: 'Dondozo' }, { usage: null, megas: [], stab: [{ name: 'wavecrash', pct: 54.7 }], history: null });
  assert.deepStrictEqual([stab.inferred, stab.source, stab.moves], [true, 'STAB inferido', [{ id: 'wavecrash', p: 0.547 }]]);
  const ots = VGC.rivalSet({ name: 'Manectric', ots: { item: 'Choice Scarf', moves: ['Thunder'], ability: 'Static', nature: 'Timid' } }, { usage: u('Manectric', 10), megas: [u('Manectric-Mega', 90)] });
  assert.deepStrictEqual([ots.forme, ots.item, ots.moves], ['Manectric', 'Choice Scarf', [{ id: 'thunder', p: 1 }]]);
});

test('my records per Pokémon and lead, and what was followed', () => {
  const game = { mySide: 'p2', result: 'loss', myFour: ['Latias', 'Sinistcha', 'Garchomp', 'Incineroar'], rivalFour: ['Sylveon', 'Indeedee-F'], log: savedLines(5).join('\n') };
  assert.deepStrictEqual(VGC.leadOf(game), ['Latias', 'Sinistcha']);
  const past = VGC.pastRecords([game, { ...game, result: 'win' }]);
  assert.deepStrictEqual(past.mons['latias|sylveon'], { w: 1, l: 1, t: 0, n: 2 });
  assert.deepStrictEqual(past.leads['latias+sinistcha'].n, 2);
  assert.strictEqual(past.leadVs['latias+sinistcha|indeedeef'].n, 2);
  const advice = { four: ['Garchomp', 'Latias', 'Sinistcha', 'Incineroar'], second: null, leads: [['Sinistcha', 'Latias']] };
  const out = VGC.adviceOutcome(advice, game.myFour, VGC.leadOf(game));
  assert.deepStrictEqual([out.followedFour, out.followedLead], ['principal', true]);
  assert.strictEqual(VGC.adviceOutcome({ ...advice, leads: [] }, ['Heatran'], ['Latias', 'Heatran']).followedFour, 'otra');
});

const SURGE = (p) => foe('Rillaboom', { woodhammer: 0.9 }, { ability: 'Grassy Surge', abilities: [{ id: 'grassysurge', p }] });
const TARGET = foe('Heatran', { flashcannon: 0.9 });
const QUAKER = me('Garchomp', ['earthquake'], { ability: 'roughskin' });

test('my Earthquake counts the area reduction and the terrain their team brings', () => {
  const dmg = (rivals, mon = QUAKER) => cellOf(run(rivals, [mon, ...TEAM.slice(2)]), 'Garchomp', 'Heatran').best;
  const gen = calc.Generations.get(9);
  const dry = dmg([SURGE(0.79), TARGET]);
  const wet = dmg([SURGE(0.8), TARGET]);
  assert.ok(Math.abs(wet.max / dry.max - 0.5) < 0.02, `${wet.max} ${dry.max}`);
  // any position of the setter, also next to another terrain setter
  assert.deepStrictEqual(dmg([INDEEDEE, TARGET, SURGE(1)]), wet);
  // the area reduction is in: 100 x 0.75 does what Stomping Tantrum (75) does
  const tantrum = dmg([TARGET], { ...QUAKER, moves: ['stompingtantrum'] });
  assert.ok(Math.abs(dry.max / tantrum.max - 1) < 0.03, `${dry.max} ${tantrum.max}`);
  assert.strictEqual(gen.moves.get('earthquake').target, 'allAdjacent');
  // so under the terrain the single target attack is the best one
  assert.strictEqual(dmg([SURGE(1), TARGET], { ...QUAKER, moves: ['earthquake', 'stompingtantrum'] }).move, 'Stomping Tantrum');
  // their Earthquake and my other attacks stay as they were
  const theirs = (p) => cellOf(run([SURGE(p), foe('Garchomp', { earthquake: 1 })]), 'Archaludon', 'Garchomp');
  assert.deepStrictEqual(theirs(1).worst, theirs(0).worst);
});

test('a rival that floats is not touched by the terrain', () => {
  const flyer = (p) => cellOf(run([SURGE(p), foe('Salamence', { hypervoice: 0.9 })], [me('Garchomp', ['earthquake', 'dragonclaw']), ...TEAM.slice(2)]), 'Garchomp', 'Salamence');
  assert.deepStrictEqual(flyer(1).best, flyer(0).best);
});

const reach = (over = {}) => VGC.reach({
  me: { species: 'Garchomp', stats: flat(120), ability: 'roughskin', item: '', moves: ['earthquake', 'protect'], mega: false, boosts: {}, status: '', ...over.me },
  ally: over.ally ?? true, foes: over.foes || [TARGET, SURGE(1)], weather: null, terrain: over.terrain || null,
}, calc);

test('reach: my best roll on each rival with boosts, burn and field', () => {
  const base = reach();
  assert.deepStrictEqual(base.map((x) => x.name), ['Heatran', 'Rillaboom']);
  const ratio = (over) => reach(over)[0].max / base[0].max;
  assert.ok(Math.abs(ratio({ me: { boosts: { atk: 2 } } }) - 2) < 0.03);
  assert.ok(Math.abs(ratio({ me: { status: 'brn' } }) - 0.5) < 0.03);
  assert.ok(Math.abs(ratio({ terrain: 'grassyterrain' }) - 0.5) < 0.03);
  assert.ok(Math.abs(ratio({ foes: [{ ...TARGET, boosts: { def: 2 } }, SURGE(1)] }) - 0.5) < 0.03);
  // alone on both sides there is no area reduction
  const [one] = reach({ foes: [TARGET], ally: false });
  assert.ok(Math.abs(one.max / base[0].max - 4 / 3) < 0.03);
  assert.ok(Math.abs(reach({ foes: [TARGET] })[0].max / base[0].max - 1) < 0.001);
});

test('reach says nothing when a number is missing', () => {
  assert.strictEqual(reach({ me: { moves: ['protect'] } }), null);
  assert.strictEqual(reach({ me: { moves: ['earthquake', 'grassknot'] } }), null);
  assert.strictEqual(reach({ foes: [foe('Noexiste', {})] }), null);
  assert.strictEqual(reach({ me: { species: 'Noexiste' } }), null);
});

test('reach uses my Mega while I can still mega evolve', () => {
  const stats = VGC.statsOf(calc.Generations.get(9).species.get('latias').baseStats, { atk: 32, spe: 32 }, 'Adamant');
  const latias = (mega) => reach({ me: { species: 'Latias', stats, ability: 'levitate', item: 'latiasite', moves: ['dragonclaw'], mega } })[1].max;
  assert.ok(latias(true) > latias(false));
});

// Rillaboom, slower than my Heatran, takes it down in one hit and is taken down by it.
const base = (n) => calc.Generations.get(9).species.get(n).baseStats;
const HEATRAN = me('Heatran', ['overheat'], { ability: 'flashfire', item: 'choicespecs', stats: VGC.statsOf(base('heatran'), { spa: 32, spe: 10 }, 'Modest') });
const HORSE = (moves, extra) => foe('Rillaboom', { highhorsepower: 0.6, ...moves }, { ability: 'Overgrow', spread: { nature: 'Adamant', sp: { atk: 32 } }, ...extra });
const WIND = (p) => foe('Salamence', { tailwind: p });
const heatranCell = (rivals, mon = HEATRAN) => cellOf(run(rivals, [mon, ...TEAM.slice(3), TEAM[0]]), 'Heatran', 'Rillaboom');

test('falling before acting is strongly negative even if I would take it down too', () => {
  const slow = heatranCell([HORSE()]);
  assert.ok(slow.best.min >= 100 && slow.worst.max >= 100 && slow.order === 1);
  assert.deepStrictEqual([slow.falls, slow.score], [null, 0.15]);
  const wind = heatranCell([HORSE(), WIND(0.3)]);
  assert.deepStrictEqual([wind.falls.move, wind.falls.how, wind.score], ['High Horsepower', 'con Tailwind de Salamence', -1.15]);
  assert.strictEqual(heatranCell([HORSE(), WIND(0.29)]).falls, null);
  // the move itself must be likely
  assert.strictEqual(heatranCell([HORSE({ highhorsepower: 0.29 }), WIND(1)]).falls, null);
});

test('a likely Choice Scarf acts first, with the damage of the Scarf and not of the usual item', () => {
  const scarf = (p, extra) => heatranCell([HORSE({}, { items: [{ id: 'lifeorb', p: 0.6 }, { id: 'choicescarf', p }], item: 'lifeorb', ...extra })]).falls;
  assert.strictEqual(scarf(0.3).how, 'con Choice Scarf');
  assert.strictEqual(scarf(0.29), null);
  const orb = heatranCell([HORSE({}, { item: 'lifeorb' }), WIND(1)]).falls;
  assert.ok(scarf(0.3).max < orb.max * 0.8);
  // faster by itself, no reason needed
  assert.strictEqual(heatranCell([HORSE({}, { spread: { nature: 'Adamant', sp: { atk: 32, spe: 32 } } })]).falls.how, 'por velocidad');
});

test('Sash and Sturdy survive, and priority acts first unless Psychic Terrain stops it', () => {
  assert.strictEqual(heatranCell([HORSE(), WIND(1)], { ...HEATRAN, item: 'focussash' }).falls, null);
  assert.strictEqual(heatranCell([HORSE(), WIND(1)], { ...HEATRAN, ability: 'sturdy' }).falls, null);
  const weak = me('Garchomp', ['earthquake'], { stats: { ...flat(60, 60), spe: 250 } });
  const at = (rivals) => cellOf(run(rivals, [weak, ...TEAM.slice(2)]), 'Garchomp', 'Dragonite').falls;
  const dragonite = foe('Dragonite', { extremespeed: 0.9 }, { spread: { nature: 'Adamant', sp: { atk: 32 } } });
  assert.strictEqual(at([dragonite]).how, 'por prioridad');
  assert.strictEqual(at([dragonite, INDEEDEE]), null);
});

test('a rival known only by inferred STAB counts half, and one from my history counts whole', () => {
  const row = (inferred) => cellOf(run([foe('Glimmora', { earthpower: 0.9 }, { inferred })]), 'Archaludon', 'Glimmora');
  assert.ok(Math.abs(row(true).score - row(false).score / 2) < 0.011);
  assert.deepStrictEqual(row(true).best, row(false).best);
  const stab = [{ name: 'heatwave', pct: 36 }];
  const past = { n: 2, nOts: 0, nItem: 0, nAbility: 0, moves: { flashcannon: 2 }, otsMoves: {}, items: {}, abilities: {}, natures: {} };
  assert.strictEqual(VGC.rivalSet({ name: 'Heatran' }, { usage: null, megas: [], stab, history: null }).inferred, true);
  assert.strictEqual(VGC.rivalSet({ name: 'Heatran' }, { usage: null, megas: [], stab, history: past }).inferred, false);
});

test('a lead that falls to a likely opener pays, and more without Protect', () => {
  const heat = (extra) => run([HORSE({ fakeout: 0.9 }), WIND(0.8)], [{ ...HEATRAN, ...extra }, TEAM[3], TEAM[4], TEAM[0]]);
  const of = (a) => a.leadRanking.find((l) => l.names.includes('Heatran') && l.names.includes('Archaludon')).parts;
  const bare = heat({});
  assert.deepStrictEqual(bare.openers.map((o) => o.why), ['fakeout', 'tailwind']);
  assert.deepStrictEqual([of(bare).falls, of(bare).bare], [-0.5, -0.25]);
  const safe = heat({ item: 'leftovers', moves: ['overheat', 'protect'] });
  assert.deepStrictEqual([of(safe).falls, of(safe).bare], [-0.5, 0]);
  // Protect behind a Choice item or an Assault Vest is no Protect
  for (const item of ['choicespecs', 'assaultvest']) assert.strictEqual(of(heat({ item, moves: ['overheat', 'protect'] })).bare, -0.25, item);
  // it falls the same, but nothing says that this rival opens
  const closed = run([HORSE(), WIND(0.8)], [HEATRAN, TEAM[3], TEAM[4], TEAM[0]]);
  assert.deepStrictEqual([of(closed).falls, of(closed).bare], [0, 0]);
  // half for a guess, as its cell
  const guess = run([HORSE({ fakeout: 0.9 }, { inferred: true }), WIND(0.8)], [HEATRAN, TEAM[3], TEAM[4], TEAM[0]]);
  assert.deepStrictEqual([of(guess).falls, of(guess).bare], [-0.25, -0.12]);
  const warned = [...bare.leads].find((l) => l.names.includes('Heatran'));
  assert.ok(!warned || warned.warnings.some((w) => /^Heatran cae antes de actuar: High Horsepower de Rillaboom .* con Tailwind de Salamence; sin Protect$/.test(w)));
});

test('who opens: my games from n=3 on, else what it carries', () => {
  const why = (seen, rival = HORSE({ fakeout: 0.9 })) => run([rival], TEAM, { history: { mons: {}, leads: {}, openers: { rillaboom: seen } } }).openers.map((o) => o.why);
  assert.deepStrictEqual(why({ led: 1, n: 3 }), []);
  assert.deepStrictEqual(why({ led: 0, n: 2 }), ['fakeout']);
  assert.deepStrictEqual(why({ led: 2, n: 3 }, HORSE()), ['abrió 2 de 3']);
  assert.deepStrictEqual(why({ led: 0, n: 0 }, SURGE(0.3)), ['grassysurge']);
  assert.deepStrictEqual(why({ led: 0, n: 0 }, foe('Farigiraf', { trickroom: 0.3 })), ['trickroom']);
  const game = { mySide: 'p1', result: 'loss', myFour: ['Heatran'], rivalFour: ['Rillaboom', 'Salamence', 'Milotic', 'Heatran'], log: savedLines(7).join('\n') };
  assert.deepStrictEqual(VGC.pastRecords([game]).openers, { rillaboom: { led: 1, n: 1 }, salamence: { led: 1, n: 1 }, milotic: { led: 0, n: 1 }, heatran: { led: 0, n: 1 } });
});
