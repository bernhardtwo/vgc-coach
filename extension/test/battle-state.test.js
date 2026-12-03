'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { battle } = require('./helpers.js');

const START = [
  '|init|battle', '|poke|p1|Archaludon, L50|', '|poke|p1|Ninetales-Alola, L50|', '|poke|p2|Dondozo, L50|', '|poke|p2|Tatsugiri, L50|', '|poke|p2|Sneasler, L50|',
  '|switch|p1a: Archaludon|Archaludon, L50|100/100', '|switch|p1b: Ninetales|Ninetales-Alola, L50|100/100',
  '|switch|p2a: Dondozo|Dondozo, L50|100/100', '|switch|p2b: Tatsugiri|Tatsugiri, L50|100/100', '|turn|1',
];
const after = (...lines) => battle([...START, ...lines]);

test('Commander hides Tatsugiri until Dondozo faints', () => {
  const lines = ['|-activate|p2b: Tatsugiri|ability: Commander|[of] p2a: Dondozo', '|-boost|p2a: Dondozo|def|2'];
  const b = after(...lines);
  assert.strictEqual(b.active.p2b.commanding, b.active.p2a);
  assert.strictEqual(b.active.p2a.boosts.def, 2);
  assert.strictEqual(after(...lines, '|faint|p2a: Dondozo').active.p2b.commanding, null);
});

test('a charge is pending until it is released, in the rain at once', () => {
  const charge = ['|move|p1a: Archaludon|Electro Shot||[still]', '|-prepare|p1a: Archaludon|Electro Shot', '|-boost|p1a: Archaludon|spa|1'];
  assert.strictEqual(after(...charge).active.p1a.preparing, 'electroshot');
  assert.strictEqual(after(...charge, '|-anim|p1a: Archaludon|Electro Shot|p2a: Dondozo').active.p1a.preparing, null);
  assert.strictEqual(after(...charge, '|move|p1a: Archaludon|Electro Shot|p2a: Dondozo|[from]lockedmove').active.p1a.preparing, null);
  assert.strictEqual(after(...charge, '|cant|p1a: Archaludon|par').active.p1a.preparing, null);
});

test('screens by side, and Court Change', () => {
  const on = ['|-sidestart|p2: x|Reflect', '|-sidestart|p2: x|move: Light Screen', '|-sidestart|p1: y|move: Aurora Veil'];
  assert.deepStrictEqual(after(...on).field.screens, { p1: { auroraveil: true }, p2: { reflect: true, lightscreen: true } });
  assert.deepStrictEqual(after(...on, '|-sideend|p2: x|Reflect').field.screens.p2, { lightscreen: true });
  assert.deepStrictEqual(after(...on, '|-swapsideconditions').field.screens.p2, { auroraveil: true });
});

test('White Herb and the moves that copy, swap or invert stages', () => {
  const down = ['|-boost|p2a: Dondozo|atk|2', '|-unboost|p2a: Dondozo|spd|1'];
  assert.deepStrictEqual(after(...down, '|-clearnegativeboost|p2a: Dondozo').active.p2a.boosts, { atk: 2 });
  assert.deepStrictEqual(after(...down, '|-clearpositiveboost|p2a: Dondozo|p1a: Archaludon|move: Spectral Thief').active.p2a.boosts, { spd: -1 });
  assert.deepStrictEqual(after(...down, '|-invertboost|p2a: Dondozo').active.p2a.boosts, { atk: -2, spd: 1 });
  assert.deepStrictEqual(after(...down, '|-copyboost|p1a: Archaludon|p2a: Dondozo').active.p1a.boosts, { atk: 2, spd: -1 });
  const swapped = after(...down, '|-swapboost|p1a: Archaludon|p2a: Dondozo|atk, spa');
  assert.strictEqual(swapped.active.p1a.boosts.atk, 2);
  assert.strictEqual(swapped.active.p2a.boosts.atk, 0);
});

test('volatile effects last while the Pokémon stays', () => {
  const lines = ['|-start|p2a: Dondozo|ability: Flash Fire', '|-start|p2a: Dondozo|typechange|Grass/Fire|[from] move: x'];
  const b = after(...lines);
  assert.ok(b.active.p2a.volatiles.has('flashfire'));
  assert.deepStrictEqual(b.active.p2a.typeOverride, ['Grass', 'Fire']);
  const gone = after(...lines, '|switch|p2a: Sneasler|Sneasler, L50|100/100');
  const dondozo = gone.team.p2.find((m) => m.species === 'Dondozo');
  assert.deepStrictEqual([dondozo.volatiles.size, dondozo.typeOverride], [0, null]);
});

test('Ally Switch moves who stands where', () => {
  const b = after('|swap|p1a: Archaludon|1|[from] move: Ally Switch');
  assert.deepStrictEqual([b.active.p1a.species, b.active.p1b.species], ['Ninetales-Alola', 'Archaludon']);
});
