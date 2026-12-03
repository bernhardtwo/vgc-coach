'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { VGC, fixtureLines, battle } = require('./helpers.js');

const HEAD = [
  '|init|battle', '|player|p1|me|1|1000', '|player|p2|foe|1|1000', '|rule|Item Clause: Limit 1 of each item',
  '|poke|p1|Incineroar, L50|', '|poke|p2|Garchomp, L50|', '|poke|p2|Zoroark-Hisui, L50|', '|poke|p2|Urshifu-*, L50|',
  '|start', '|switch|p1a: Incineroar|Incineroar, L50|202/202', '|switch|p2a: Garchomp|Garchomp, L50|100/100',
];
const mon = (b, species, side = 'p2') => b.team[side].find((m) => m.species === species);

test('team preview fills the six rivals', () => {
  const lines = fixtureLines();
  const b = battle(lines.slice(0, lines.findIndex((l) => l.startsWith('|teampreview')) + 1));
  assert.deepStrictEqual(b.team.p2.map((m) => m.species), ['Heatran', 'Rillaboom', 'Latias', 'Sylveon', 'Milotic', 'Terrakion']);
});

test('OTS gives every field of the set', () => {
  const b = battle(fixtureLines());
  const rilla = mon(b, 'Rillaboom');
  assert.deepStrictEqual(rilla.ots, {
    species: 'Rillaboom', item: 'AssaultVest', ability: 'GrassySurge',
    moves: ['WoodHammer', 'GrassyGlide', 'HighHorsepower', 'FakeOut'], nature: 'Adamant',
  });
});

test('reveals come from moves, effects and Mega stones', () => {
  const b = battle(fixtureLines());
  assert.deepStrictEqual(mon(b, 'Rillaboom').moves, ['Fake Out', 'High Horsepower', 'Grassy Glide', 'Wood Hammer']);
  assert.strictEqual(mon(b, 'Rillaboom').ability, 'Grassy Surge');
  assert.strictEqual(mon(b, 'Latias').item, 'Latiasite');
  assert.strictEqual(mon(b, 'Latias').forme, 'Latias-Mega');
  assert.strictEqual(mon(b, 'Sinistcha', 'p1').item, 'Sitrus Berry');
  assert.deepStrictEqual(b.team.p2.filter((m) => m.brought).map((m) => m.species), ['Rillaboom', 'Latias', 'Sylveon', 'Terrakion']);
});

test('[of] decides who owns the item or ability', () => {
  const b = battle([...HEAD, '|-damage|p1a: Incineroar|180/202|[from] ability: Rough Skin|[of] p2a: Garchomp',
    '|-damage|p1a: Incineroar|150/202|[from] item: Rocky Helmet|[of] p2a: Garchomp']);
  assert.strictEqual(mon(b, 'Garchomp').ability, 'Rough Skin');
  assert.strictEqual(mon(b, 'Garchomp').item, 'Rocky Helmet');
  assert.strictEqual(mon(b, 'Incineroar', 'p1').item, null);
});

test('called moves and Tricked items are not part of the set', () => {
  const b = battle([...HEAD, '|move|p2a: Garchomp|Surf|p1a: Incineroar|[from] move: Metronome',
    '|-item|p2a: Garchomp|Choice Scarf|[from] move: Trick', '|-enditem|p2a: Garchomp|Choice Scarf|[from] move: Knock Off']);
  assert.deepStrictEqual(mon(b, 'Garchomp').moves, []);
  assert.strictEqual(mon(b, 'Garchomp').item, null);
});

test('an Illusion gives its reveals to the real Pokemon', () => {
  const b = battle([...HEAD, '|move|p2a: Garchomp|Shadow Ball|p1a: Incineroar', '|-enditem|p2a: Garchomp|Focus Sash',
    '|replace|p2a: Zoroark|Zoroark-Hisui, L50']);
  assert.deepStrictEqual(mon(b, 'Garchomp').moves, []);
  assert.strictEqual(mon(b, 'Garchomp').item, null);
  assert.deepStrictEqual(mon(b, 'Zoroark-Hisui').moves, ['Shadow Ball']);
  assert.strictEqual(mon(b, 'Zoroark-Hisui').item, 'Focus Sash');
});

test('a wildcard preview species is resolved on switch', () => {
  const b = battle([...HEAD, '|switch|p2a: Urshifu|Urshifu-Rapid-Strike, L50|100/100']);
  assert.ok(mon(b, 'Urshifu-Rapid-Strike'));
  assert.strictEqual(b.team.p2.length, 3);
});

test('simultaneous battles do not mix', () => {
  const store = new VGC.BattleStore();
  const a = store.accept({ type: 'battle', room: 'battle-a-1', lines: HEAD });
  const b = store.accept({ type: 'battle', room: 'battle-b-2', lines: HEAD });
  store.accept({ type: 'battle', room: 'battle-a-1', lines: ['|move|p2a: Garchomp|Earthquake|p1a: Incineroar', '|turn|3'] });
  assert.deepStrictEqual(mon(a, 'Garchomp').moves, ['Earthquake']);
  assert.deepStrictEqual(mon(b, 'Garchomp').moves, []);
  assert.deepStrictEqual([a.turn, b.turn], [3, 0]);
});

test('rejoining a room rebuilds it instead of duplicating', () => {
  const store = new VGC.BattleStore();
  store.accept({ type: 'battle', room: 'battle-a-1', lines: HEAD });
  const b = store.accept({ type: 'battle', room: 'battle-a-1', lines: HEAD });
  assert.strictEqual(b.team.p2.length, 3);
  assert.strictEqual(b.lines.length, HEAD.length);
});

test('my side comes from the request or from my account name', () => {
  const byRequest = battle([...HEAD, '|request|{"side":{"id":"p2","pokemon":[]},"teamPreview":true}']);
  assert.strictEqual(byRequest.rivalSide, 'p1');
  assert.ok(!byRequest.lines.some((l) => l.startsWith('|request|')));
  const store = new VGC.BattleStore();
  store.accept({ type: 'user', name: '☆Foe' });
  assert.strictEqual(store.accept({ type: 'battle', room: 'battle-a-1', lines: HEAD }).mySide, 'p2');
  assert.strictEqual(battle(HEAD).mySide, null);
});

test('an Illusion does not count as brought', () => {
  const b = battle([...HEAD, '|replace|p2a: Zoroark|Zoroark-Hisui, L50']);
  assert.deepStrictEqual(b.team.p2.filter((m) => m.brought).map((m) => m.species), ['Zoroark-Hisui']);
});

test('a Mega stone is a sure item, also for what the base forme did before', () => {
  const b = battle(['|init|battle', '|poke|p2|Charizard, L50|', '|start', '|switch|p2a: Lizard|Charizard, L50|100/100', '|turn|1',
    '|-mega|p2a: Lizard|Charizard|Charizardite Y']);
  const mon = b.team.p2[0];
  const usage = { items: [{ name: 'lifeorb', pct: 52 }], moves: [], abilities: [], natures: [], spreads: [] };
  const e = VGC.estimate({ known: { moves: [], item: mon.item, ability: null, ots: null }, usage, history: null, usageLabel: 'x' });
  assert.deepStrictEqual(e.items.map((i) => [i.id, i.p, i.confirmed]), [['charizarditey', 1, true]]);
});
