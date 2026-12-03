'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { VGC, fixtureLines, rival2Lines, until, battle } = require('./helpers.js');

const banner = (lines, turn) => VGC.banner(battle(until(lines, turn)), 'p2').map((b) => [b.name, b.turns]);

test('terrain and Tailwind turns left', () => {
  const k = rival2Lines();
  assert.deepStrictEqual(banner(k, 3), []);
  // set in T3 by Indeedee, whose item is unknown until T4
  assert.deepStrictEqual(banner(k, 4), [['Psychic Terrain', '4 u 7']]);
  assert.deepStrictEqual(banner(k, 5), [['Psychic Terrain', '3']]);
  // set again between T7 and T8; Tailwind in T8
  assert.deepStrictEqual(banner(k, 9), [['Psychic Terrain', '4'], ['Tailwind rival', '3']]);
  // the rival Tailwind of the first fixture ends at the end of T4
  assert.deepStrictEqual(banner(fixtureLines(), 4), [['Grassy Terrain', '2'], ['Tailwind rival', '1']]);
  assert.deepStrictEqual(banner(fixtureLines(), 5).map(([n]) => n), ['Grassy Terrain']);
});

test('weather, Trick Room and my own Tailwind', () => {
  const b = battle(['|init|battle', '|poke|p1|A, L50|', '|poke|p2|B, L50|', '|switch|p1a: A|A, L50|150/150', '|switch|p2a: B|B, L50|100/100',
    '|-enditem|p2a: B|Damp Rock', '|-weather|RainDance|[from] ability: Drizzle|[of] p2a: B', '|turn|1',
    '|-weather|RainDance|[upkeep]', '|move|p1a: A|Trick Room|p1a: A', '|-fieldstart|move: Trick Room|[of] p1a: A', '|-sidestart|p1: x|move: Tailwind', '|upkeep', '|turn|2']);
  assert.deepStrictEqual(VGC.banner(b, 'p2').map((x) => [x.name, x.turns]), [['Lluvia', '7'], ['Trick Room', '4'], ['Tailwind propio', '3']]);
  b.feed(['|-weather|none', '|-fieldend|move: Trick Room', '|-sideend|p1: x|move: Tailwind']);
  assert.deepStrictEqual(VGC.banner(b, 'p2'), []);
});

test('speed: spreads that matter, or everything the species allows', () => {
  const spreads = [{ nature: 'Bold', sp: { hp: 32 }, pct: 60 }, { nature: 'Relaxed', sp: {}, pct: 35 }, { nature: 'Timid', sp: { spe: 32 }, pct: 2 }];
  assert.deepStrictEqual(VGC.speedRange(85, spreads, null), { min: 94, max: 105, source: 'usage' });
  assert.deepStrictEqual(VGC.speedRange(77, null, null), { min: 87, max: 141, source: 'posible' });
  assert.deepStrictEqual(VGC.speedRange(77, null, 'Timid'), { min: 106, max: 141, source: 'posible' });
});

test('speed modifiers and order, with Trick Room inverted', () => {
  assert.strictEqual(VGC.applySpeed(144, { boost: 1 }), 216);
  assert.strictEqual(VGC.applySpeed(100, { item: 'Choice Scarf', tailwind: true }), 300);
  assert.strictEqual(VGC.applySpeed(101, { status: 'par' }), 50);
  assert.strictEqual(VGC.applySpeed(100, { ability: 'Unburden', itemLost: true }), 200);
  assert.strictEqual(VGC.applySpeed(100, { ability: 'Swift Swim', weather: 'raindance', boost: -1 }), 132);
  const r = { min: 94, max: 106 };
  assert.deepStrictEqual([80, 121, 100].map((m) => VGC.compareSpeed(r, m, false)), ['before', 'after', 'unknown']);
  assert.deepStrictEqual([80, 121].map((m) => VGC.compareSpeed(r, m, true)), ['after', 'before']);
  assert.strictEqual(VGC.compareSpeed({ min: 121, max: 121 }, 121, false), 'tie');
});

const mon = (extra) => ({ species: 'Sneasler', active: false, acted: false, fainted: false, ...extra });
const est = (moves, abilities) => ({ moves: moves.map(([id, p, confirmed]) => ({ id, p, confirmed: Boolean(confirmed) })), abilities: abilities || [] });
const run = (o) => VGC.threats({ mon: mon(), est: est([]), team: [], threshold: 0.3, psychicBlocks: false, ...o });

test('badges need the threshold or a reveal', () => {
  assert.deepStrictEqual(run({ est: est([['trickroom', 0.29]]) }), []);
  assert.strictEqual(run({ est: est([['trickroom', 0.3]]) })[0].id, 'trickroom');
  assert.strictEqual(run({ est: est([['trickroom', 0.3]]), threshold: 0.5 }).length, 0);
  assert.strictEqual(run({ est: est([['tailwind', 1, true]]), threshold: 1 })[0].confirmed, true);
  const redir = run({ est: est([['followme', 0.2], ['ragepowder', 0.2]]) })[0];
  assert.ok(Math.abs(redir.p - 0.36) < 1e-9);
});

test('Fake Out only counts on the first active turn; on the bench it is potential', () => {
  const fake = est([['fakeout', 1, true]]);
  const state = (o) => run({ est: fake, ...o }).map((t) => t.state);
  assert.deepStrictEqual(state({}), ['potential']);
  assert.deepStrictEqual(state({ mon: mon({ active: true }) }), ['now']);
  assert.deepStrictEqual(state({ mon: mon({ active: true, acted: true }) }), []);
  assert.deepStrictEqual(state({ mon: mon({ active: true }), psychicBlocks: true }), ['blocked']);
});

test('acted follows the battle: T1 Fake Out spent, back after a switch', () => {
  const at = (turn) => battle(until(rival2Lines(), turn)).team.p2.find((m) => m.species === 'Sneasler');
  assert.deepStrictEqual([at(1).acted, at(2).acted], [false, true]);
  assert.deepStrictEqual([at(7).active, at(7).acted], [true, false]);
});

test('Commander needs both Pokemon', () => {
  const tatsu = mon({ species: 'Tatsugiri-Droopy' });
  const dozo = mon({ species: 'Dondozo' });
  const e = est([], [{ id: 'commander', p: 1, confirmed: true }]);
  assert.strictEqual(run({ mon: tatsu, est: e, team: [tatsu] }).length, 0);
  assert.strictEqual(run({ mon: tatsu, est: e, team: [tatsu, dozo] })[0].id, 'commander');
  assert.strictEqual(run({ mon: dozo, team: [tatsu, dozo] })[0].id, 'commander');
});

test('Levitate, Flying and Air Balloon are not grounded', () => {
  assert.strictEqual(VGC.grounded({ types: ['Fire'], ability: 'intimidate' }), true);
  assert.strictEqual(VGC.grounded({ types: ['Dragon'], ability: 'levitate' }), false);
  assert.strictEqual(VGC.grounded({ types: ['Flying'] }), false);
  assert.strictEqual(VGC.grounded({ types: ['Steel'], item: 'airballoon' }), false);
});

test('the four a rival brought are known once seen', () => {
  assert.strictEqual(battle(until(rival2Lines(), 3)).broughtKnown('p2'), false);
  assert.strictEqual(battle(until(rival2Lines(), 4)).broughtKnown('p2'), true);
});
