'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { VGC, fixtureLines, rival2Lines, ROOM } = require('./helpers.js');

function played(me = 'bernhardtwo') {
  const store = new VGC.BattleStore();
  store.accept({ type: 'user', name: me });
  return store.accept({ type: 'battle', room: ROOM, lines: fixtureLines() });
}

test('record of a won rated game with OTS', () => {
  const r = VGC.buildRecord(played());
  assert.strictEqual(r.result, 'win');
  assert.strictEqual(r.forfeit, true);
  assert.strictEqual(r.format, 'gen9championsvgc2026regmd');
  assert.deepStrictEqual(r.me, { name: 'bernhardtwo', rating: { before: 1000, after: 1040 } });
  assert.deepStrictEqual(r.rival, { name: 'rival1', rating: { before: 1300, after: 1300 } });
  assert.deepStrictEqual(r.myFour, ['Latias', 'Sinistcha', 'Incineroar', 'Heatran']);
  assert.deepStrictEqual(r.rivalFour, ['Rillaboom', 'Latias', 'Sylveon', 'Terrakion']);
  assert.strictEqual(r.ots, true);
  assert.strictEqual(r.myTeam.source, 'showteam');
  assert.strictEqual(r.rivalSets.length, 6);
  assert.strictEqual(r.log, fixtureLines().join('\n'));
});

test('the same game from the other side is a loss', () => {
  const r = VGC.buildRecord(played('rival1'));
  assert.strictEqual(r.result, 'loss');
  assert.strictEqual(r.rival.name, 'bernhardtwo');
});

test('rated games wait for the rating lines that follow |win|', () => {
  const store = new VGC.BattleStore();
  const lines = fixtureLines();
  const cut = lines.findIndex((l) => l.startsWith('|win|')) + 1;
  const b = store.accept({ type: 'battle', room: ROOM, lines: lines.slice(0, cut) });
  assert.strictEqual(b.ended, true);
  assert.strictEqual(VGC.ratingsPending(b), true);
  store.accept({ type: 'battle', room: ROOM, lines: lines.slice(cut) });
  assert.strictEqual(VGC.ratingsPending(b), false);
});

test('spectated and unfinished battles are not recorded', () => {
  const store = new VGC.BattleStore();
  assert.strictEqual(VGC.buildRecord(store.accept({ type: 'battle', room: ROOM, lines: fixtureLines() })), null);
  const lines = fixtureLines();
  const open = new VGC.BattleStore();
  open.accept({ type: 'user', name: 'bernhardtwo' });
  assert.strictEqual(VGC.buildRecord(open.accept({ type: 'battle', room: ROOM, lines: lines.slice(0, 40) })), null);
});

test('my request is kept and gives the exact team without OTS', () => {
  const store = new VGC.BattleStore();
  const req = { teamPreview: true, side: { id: 'p1', pokemon: [{ details: 'Latias, L50, F', item: 'latiasite', baseAbility: 'levitate', moves: ['dragondance'], stats: { atk: 145 } }] } };
  const b = store.accept({ type: 'battle', room: ROOM, lines: [...fixtureLines().filter((l) => !l.startsWith('|showteam|')), `|request|${JSON.stringify(req)}`] });
  const r = VGC.buildRecord(b);
  assert.strictEqual(r.ots, false);
  assert.strictEqual(r.myTeam.source, 'request');
  assert.strictEqual(r.myTeam.sets[0].stats.atk, 145);
  assert.deepStrictEqual(r.request.preview, req);
  assert.ok(!r.log.includes('|request|'));
});

test('file name is date plus battle id', () => {
  assert.match(VGC.fileName(VGC.buildRecord(played())), /^vgc-coach\/battles\/2026-12-0\d_battle-gen9championsvgc2026regmd-1\.json$/);
});

test('ties', () => {
  const store = new VGC.BattleStore();
  store.accept({ type: 'user', name: 'bernhardtwo' });
  const lines = fixtureLines().map((l) => (l.startsWith('|win|') ? '|tie|' : l));
  assert.strictEqual(VGC.buildRecord(store.accept({ type: 'battle', room: ROOM, lines })).result, 'tie');
});

test('a single legal ability is recorded per forme with source "unique"', () => {
  const store = new VGC.BattleStore();
  store.accept({ type: 'user', name: 'bernhardtwo' });
  const b = store.accept({ type: 'battle', room: ROOM, lines: rival2Lines() });
  const dex = { Latios: ['Levitate'], 'Latios-Mega': ['Other Ability'], Heatran: ['Flash Fire', 'Flame Body'], Sneasler: ['Pressure', 'Unburden'] };
  const sets = Object.fromEntries(VGC.buildRecord(b, (s) => dex[s] || null).rivalSets.map((s) => [s.species, s]));
  assert.deepStrictEqual([sets.Latios.ability, sets.Latios.abilitySource], ['Levitate', 'unique']);
  assert.deepStrictEqual(sets.Latios.formes, [{ forme: 'Latios-Mega', ability: 'Other Ability', abilitySource: 'unique' }]);
  assert.deepStrictEqual([sets.Heatran.ability, sets.Heatran.abilitySource], [null, null]);
  assert.deepStrictEqual([sets['Indeedee-F'].ability, sets['Indeedee-F'].abilitySource], ['Psychic Surge', 'revealed']);
  const noDex = VGC.buildRecord(b).rivalSets.find((s) => s.species === 'Latios');
  assert.strictEqual(noDex.ability, null);
});

test('an ability seen on a Mega is not given to the base forme', () => {
  const store = new VGC.BattleStore();
  store.accept({ type: 'user', name: 'me' });
  const b = store.accept({ type: 'battle', room: ROOM, lines: ['|init|battle', '|player|p1|me|1|', '|player|p2|foe|1|', '|poke|p2|Mawile, L50|',
    '|switch|p2a: Mawile|Mawile, L50|100/100', '|-ability|p2a: Mawile|Intimidate|boost', '|detailschange|p2a: Mawile|Mawile-Mega, L50',
    '|-ability|p2a: Mawile|Huge Power', '|win|me'] });
  const [mawile] = VGC.buildRecord(b, (s) => (s === 'Mawile-Mega' ? ['Huge Power'] : null)).rivalSets;
  assert.strictEqual(mawile.ability, 'Intimidate');
  assert.deepStrictEqual(mawile.formes, [{ forme: 'Mawile-Mega', ability: 'Huge Power', abilitySource: 'revealed' }]);
});
