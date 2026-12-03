'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { VGC } = require('./helpers.js');

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const USAGE = {
  n: 1000,
  moves: [{ name: 'fakeout', pct: 100 }, { name: 'protect', pct: 80 }, { name: 'uturn', pct: 60 }, { name: 'woodhammer', pct: 60 }, { name: 'highhorsepower', pct: 20 }],
  items: [{ name: 'assaultvest', pct: 50 }, { name: 'miracleseed', pct: 30 }, { name: 'leftovers', pct: 20 }],
  abilities: [{ name: 'grassysurge', pct: 90 }, { name: 'overgrow', pct: 10 }],
  natures: [{ name: 'Adamant', pct: 60 }, { name: 'Jolly', pct: 40 }],
  spreads: [{ nature: 'Adamant', sp: { atk: 32 }, pct: 30 }, { nature: 'Jolly', sp: { spe: 32 }, pct: 25 }, { nature: 'Adamant', sp: { hp: 32 }, pct: 15 }],
};
const known = (extra) => ({ moves: [], item: null, ability: null, ots: null, ...extra });
const run = (extra, rest) => VGC.estimate({ known: known(extra), usage: USAGE, history: null, usageLabel: 'Smogon X', ...rest });
const p = (rows, id) => (rows.find((r) => r.id === id) || { p: 0 }).p;

test('without reveals the usage goes through untouched', () => {
  const e = run();
  assert.strictEqual(e.source, 'Smogon X');
  assert.strictEqual(e.n, 1000);
  near(p(e.moves, 'protect'), 0.8);
});

test('moves are conditioned on a set of four', () => {
  const e = run({ moves: ['High Horsepower'] });
  near(p(e.moves, 'highhorsepower'), 1);
  const listed = e.moves.reduce((s, m) => s + m.p, 0);
  assert.ok(listed > 3.5 && listed < 4, `${listed}`); // the rest are unlisted moves
  assert.ok(e.moves.every((m) => m.p <= 1));
  assert.ok(p(e.moves, 'protect') > p(e.moves, 'uturn'));
});

test('a near-certain move survives three other reveals', () => {
  const indeedee = [['followme', 0.996], ['helpinghand', 0.877], ['psychic', 0.863], ['trickroom', 0.536], ['protect', 0.484], ['imprison', 0.046]]
    .map(([id, q]) => ({ id, p: q }));
  const out = VGC.conditionMoves(indeedee, ['Helping Hand', 'Protect', 'Psychic']);
  assert.ok(p(out, 'followme') > 0.98);
  assert.ok(p(out, 'trickroom') < 0.01);
  near(out.filter((m) => m.confirmed).length, 3);
});

test('fewer listed moves than slots are all certain', () => {
  const out = VGC.conditionMoves([{ id: 'a', p: 1 }, { id: 'b', p: 1 }, { id: 'c', p: 1 }, { id: 'd', p: 1 }], ['A']);
  assert.ok(out.every((m) => m.p > 0.99));
});

test('a single legal ability is certain with its own source', () => {
  const only = run({}, { possibleAbilities: ['Levitate'] }).abilities;
  assert.deepStrictEqual(only, [{ id: 'levitate', name: 'Levitate', p: 1, confirmed: true, source: 'unique' }]);
  const seen = run({ ability: 'Levitate' }, { possibleAbilities: ['Levitate'] }).abilities;
  assert.strictEqual(seen[0].source, 'revealed');
  assert.ok(!run({}, { possibleAbilities: ['Flash Fire', 'Flame Body'] }).abilities.some((a) => a.confirmed));
});

test('base forme and Mega are judged apart', () => {
  assert.strictEqual(VGC.formeAbility(['Huge Power'], null)[0].source, 'unique');
  assert.deepStrictEqual(VGC.formeAbility(['A', 'B'], null), []);
  assert.strictEqual(VGC.formeAbility(['A', 'B'], 'B')[0].source, 'revealed');
});

test('four revealed moves leave nothing to guess', () => {
  const e = run({ moves: ['A', 'B', 'C', 'D'] });
  assert.deepStrictEqual(e.moves.map((m) => m.p), [1, 1, 1, 1]);
});

test('a revealed item or ability is the only one left', () => {
  const e = run({ item: 'Life Orb', ability: 'Overgrow' });
  assert.deepStrictEqual(e.items.map((i) => [i.id, i.p, i.confirmed]), [['lifeorb', 1, true]]);
  assert.deepStrictEqual(e.abilities.map((i) => i.id), ['overgrow']);
});

test('Item Clause removes items seen on a teammate', () => {
  const e = run({}, { excludedItems: new Set(['assaultvest']) });
  near(p(e.items, 'miracleseed'), 0.6);
  assert.strictEqual(p(e.items, 'assaultvest'), 0);
});

test('OTS is certain and only filters the spread by nature', () => {
  const ots = { moves: ['FakeOut', 'GrassyGlide', 'HighHorsepower', 'WoodHammer'], item: 'AssaultVest', ability: 'GrassySurge', nature: 'Adamant' };
  const e = run({ ots, moves: ['Fake Out'] });
  assert.strictEqual(e.kind, 'ots');
  assert.ok([...e.moves, ...e.items, ...e.abilities].every((r) => r.p === 1 && r.confirmed));
  assert.strictEqual(e.moves.length, 4);
  assert.deepStrictEqual(e.spreads.map((s) => [s.nature, s.p]), [['Adamant', 0.5], ['Adamant', 0.25]]);
  assert.match(e.spreadSource, /filtrado por Adamant/);
});

test('species without public data: nothing is made up', () => {
  const e = VGC.estimate({ known: known({ moves: ['Wave Crash'] }), usage: null, history: null, possibleAbilities: ['Unaware', 'Oblivious'] });
  assert.strictEqual(e.source, 'sin datos públicos');
  assert.deepStrictEqual(e.moves.map((m) => m.id), ['wavecrash']);
  assert.deepStrictEqual([e.items, e.abilities, e.spreads], [[], [], []]);
});

test('own history is used when there is no public data, with its n', () => {
  const h = VGC.emptyHistory();
  const s = (item, moves, ots) => ({ species: 'Heatran', ots, moves, item, ability: 'Flash Fire', nature: null });
  VGC.addSightings(h, 'b1', [s('Air Balloon', ['Heat Wave'], false)]);
  VGC.addSightings(h, 'b2', [s('Air Balloon', ['Heat Wave', 'Protect'], false)]);
  VGC.addSightings(h, 'b3', [s(null, ['Earth Power'], false)]);
  assert.strictEqual(VGC.addSightings(h, 'b3', [s(null, [], false)]), false);
  const e = VGC.estimate({ known: known(), usage: null, history: h.species.heatran });
  assert.deepStrictEqual([e.source, e.n, e.lowerBound], ['historial n=3, sin prior', null, true]);
  near(p(e.moves, 'heatwave'), 2 / 6);
  near(p(e.items, 'airballoon'), 2 / 5);
});

test('matchups multiply both types and honour a sure ability', () => {
  const chart = { ground: { Ground: 0 }, fire: { Ground: 1, Fire: 2 }, steel: { Ground: 1, Fire: 1 } };
  assert.deepStrictEqual(VGC.matchups(['Fire', 'Steel'], chart, null), { 4: ['Ground'] });
  assert.deepStrictEqual(VGC.matchups(['Fire', 'Steel'], chart, 'Levitate'), { 0: ['Ground'] });
});

test('own history without sheets stays a lower bound, not renormalized', () => {
  const h = VGC.emptyHistory();
  VGC.addSightings(h, 'b1', [{ species: 'X', ots: false, moves: ['A', 'B'] }]);
  VGC.addSightings(h, 'b2', [{ species: 'X', ots: false, moves: ['A'] }]);
  const e = VGC.estimate({ known: known({ moves: ['C'] }), usage: null, history: h.species.x });
  assert.strictEqual(e.lowerBound, true);
  near(p(e.moves, 'b'), 1 / 5);
});

const HEATRAN_STAB = [{ name: 'heatwave', pct: 36 }, { name: 'flashcannon', pct: 16 }, { name: 'overheat', pct: 12 }];
const historyOf = (...sightings) => {
  const h = VGC.emptyHistory();
  sightings.forEach((s, i) => VGC.addSightings(h, `b${i}`, [{ species: 'Heatran', item: null, ability: null, nature: null, ...s }]));
  return h.species.heatran;
};
const heatran = (history, rest) => VGC.estimate({ known: known(), usage: null, history, stab: HEATRAN_STAB, ...rest });

test('history is smoothed with the inferred STAB: 1 of 1 with a 16% prior is 37%', () => {
  const e = heatran(historyOf({ ots: true, moves: ['Heat Wave', 'Flash Cannon', 'Earth Power', 'Protect'] }));
  near(p(e.moves, 'flashcannon'), (1 + 3 * 0.16) / 4);
  near(p(e.moves, 'earthpower'), 1 / 4);
  near(p(e.moves, 'overheat'), (3 * 0.12) / 4); // not on the sheet: evidence against it
  assert.deepStrictEqual([e.source, e.lowerBound], ['historial n=1 + prior (STAB inferido)', false]);
});

test('without a sheet, seen moves only raise and the rest keep their prior', () => {
  const e = heatran(historyOf({ ots: false, moves: ['Flash Cannon'] }));
  near(p(e.moves, 'flashcannon'), (1 + 3 * 0.16) / 4);
  near(p(e.moves, 'overheat'), 0.12);
  assert.strictEqual(e.lowerBound, true);
  const often = heatran(historyOf(...Array(9).fill({ ots: false, moves: [] }), { ots: false, moves: ['Heat Wave'] }));
  near(p(often.moves, 'heatwave'), 0.36); // 1 of 10 seen would lower it
});

test('sheets and seen moves together', () => {
  const h = historyOf({ ots: true, moves: ['Overheat'] }, { ots: false, moves: ['Flash Cannon'] });
  const rows = VGC.smoothMoves([{ id: 'flashcannon', p: 0.16 }], h, 3);
  near(p(rows, 'flashcannon'), (1 + 4 * ((3 * 0.16) / 4)) / 5);
  near(p(rows, 'overheat'), 1 / 4);
});

test('k is configurable and 0 leaves the plain counts', () => {
  const h = historyOf({ ots: true, moves: ['Flash Cannon'] });
  near(p(heatran(h, { historyK: 0 }).moves, 'flashcannon'), 1);
  near(p(heatran(h, { historyK: 9 }).moves, 'flashcannon'), (1 + 9 * 0.16) / 10);
});

test('with usage, history moves it and the label keeps both', () => {
  const h = VGC.emptyHistory();
  VGC.addSightings(h, 'b1', [{ species: 'R', ots: true, moves: ['New Move'], item: 'Odd Item', ability: null, nature: null }]);
  const before = run();
  const after = run({}, { history: h.species.r });
  near(p(after.moves, 'newmove'), 1 / 4);
  near(p(after.moves, before.moves[0].id), (3 * before.moves[0].p) / 4);
  near(p(after.items, 'odditem'), 1 / 4);
  near(after.items.reduce((s, i) => s + i.p, 0), 0.25 + 0.75 * before.items.reduce((s, i) => s + i.p, 0));
  assert.strictEqual(after.source, 'historial n=1 + prior (Smogon X)');
});

test('inferred STAB is only a prior: without history nothing is shown', () => {
  const e = heatran(null);
  assert.deepStrictEqual([e.kind, e.moves], ['none', []]);
});

const ZARD = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '../../tests/fixtures/usage-charizard.json'), 'utf8')).species;
const zard = (known) => VGC.usageFor({ base: ZARD.charizard, megas: [ZARD.charizardmegax, ZARD.charizardmegay], forme: 'Charizard', ...known });
const pctOf = (u, name) => (u.moves.find((m) => m.name === name) || { pct: 0 }).pct;

test('before the Mega, base and Megas are mixed by their number of sets', () => {
  const all = Object.values(ZARD);
  const total = all.reduce((s, e) => s + e.n, 0);
  const u = zard();
  near(pctOf(u, 'weatherball'), all.reduce((s, e) => s + pctOf(e, 'weatherball') * e.n, 0) / total);
  assert.deepStrictEqual([u.n, u.items[0].name, u.abilities[0].name], [total, 'charizarditey', 'solarpower']);
  assert.deepStrictEqual(u.mix.map((m) => m.name), ['Charizard', 'Charizard-Mega-X', 'Charizard-Mega-Y']);
});

test('a seen Mega or its stone leaves only that one, another item only the base', () => {
  near(pctOf(zard({ forme: 'Charizard-Mega-Y' }), 'weatherball'), 96.8);
  near(pctOf(zard({ item: 'Charizardite Y' }), 'weatherball'), 96.8);
  near(pctOf(zard({ item: 'Life Orb' }), 'weatherball'), 53.4);
  assert.strictEqual(VGC.usageFor({ base: null, megas: [] }), null);
});
