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
  for (const l of leads(0.3)) assert.match(l.warnings[0], /con setup frente a Fake Out de Sneasler/);
  for (const l of leads(0.29)) assert.deepStrictEqual(l.warnings, []);
  const [a1, a2] = [leads(0.3)[0], leads(0.29)[0]];
  assert.strictEqual(Math.round((a2.score - a1.score) * 100) / 100, 0.4);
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
