'use strict';
// Runs on my own machine only: my stats and the usage data are not versioned.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { VGC, savedLines } = require('./helpers.js');
require('../vendor/smogon-calc.js');
require('../lib/advisor.js');

const DB = process.env.COACH_DB || path.join(__dirname, '../../data/battles.db');
const USAGE = path.join(__dirname, '../data/usage.json');
const skip = !fs.existsSync(DB) || !fs.existsSync(USAGE);

function records() {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(DB, { readOnly: true });
  return db.prepare('SELECT record FROM battles ORDER BY date').all().map((r) => JSON.parse(r.record));
}

function advise(record, past) {
  const data = JSON.parse(fs.readFileSync(USAGE, 'utf8'));
  const req = record.request.preview || record.request.last;
  const mine = req.side.pokemon.map((p) => ({
    species: p.details.split(',')[0].replace(/-Mega.*$/, ''), stats: { hp: Number((/\/(\d+)/.exec(p.condition) || [])[1]), ...p.stats },
    ability: p.baseAbility, item: p.item, moves: p.moves,
  })).filter((m) => m.stats.hp);
  const rivals = record.rivalSix.map((name) => {
    const id = VGC.toID(name);
    const mega = new RegExp(`^${id}mega[xyz]?$`);
    return VGC.rivalSet({ name }, {
      usage: data.species[id] || null, megas: Object.keys(data.species).filter((k) => mega.test(k)).map((k) => data.species[k]), stab: data.stab[id], history: null,
    }, { historyK: 3 });
  });
  return VGC.advise({ mine, rivals, history: VGC.pastRecords(past) }, globalThis.SmogonCalc);
}

const sixOf = (lines) => lines.filter((l) => l.startsWith('|poke|p1|')).map((l) => l.split('|')[3].split(',')[0]).join();
const isRival5 = (r) => (r.rivalSix || []).join() === sixOf(savedLines(5));
const rivalSixOf = (n) => savedLines(n).filter((l) => l.startsWith('|poke|p2|')).map((l) => l.split('|')[3].split(',')[0]).join();
const saved = (n) => (skip ? null : records().findLast((r) => r.advice && (r.rivalSix || []).join() === rivalSixOf(n)));

test('every saved game with my preview gets a four, its reasons and safe leads', { skip }, () => {
  const all = records().filter((r) => r.request && r.request.preview);
  assert.ok(all.length > 0);
  for (const [i, r] of all.entries()) {
    const a = advise(r, all.slice(0, i));
    assert.strictEqual(new Set(a.four.names).size, 4);
    assert.ok(a.four.reasons.length >= 2, a.four.names.join());
    assert.ok(a.leads.length >= 1);
    for (const l of a.leads) {
      assert.ok(l.names.every((n) => a.four.names.includes(n)));
      const quake = r.request.preview.side.pokemon.filter((p) => p.moves.includes('earthquake')).map((p) => p.details.split(',')[0]);
      if (quake.some((q) => l.names.includes(q))) assert.ok(!l.names.some((n) => ['Heatran', 'Archaludon', 'Incineroar'].includes(n)), l.names.join());
    }
  }
});

test('rival5: Commander names the special attacks on Dondozo', { skip }, () => {
  const all = records();
  const a = advise(all.find(isRival5), []);
  assert.deepStrictEqual([...new Set(a.commander.hits.map((h) => h.name))].sort(), ['Archaludon', 'Sinistcha']);
});

// Strict criterion. Not met today: Hyper Voice with Helping Hand stays under 100%
// on Sinistcha with the most used Sylveon, so it is not taken down.
test('rival5: the main four leaves out two of Latias, Garchomp and Sinistcha', { skip, todo: 'Sinistcha no llega a caer' }, () => {
  const all = records();
  const { names } = advise(all.find(isRival5), []).four;
  const out = ['Latias', 'Garchomp', 'Sinistcha'].filter((n) => !names.includes(n));
  assert.ok(out.length >= 2, names.join());
});

// What comes out today without history of mine, as a record of the model: not a goal.
test('rival5, rival6 and rival7: the four, the leads and the number behind each', { skip: !saved(6) || !saved(7) }, () => {
  const top2 = (a) => a.leads.map((l) => [l.names.join('+'), l.parts.falls, l.parts.bare]);
  const r5 = advise(records().find(isRival5), []);
  assert.deepStrictEqual(r5.four.names, ['Sinistcha', 'Heatran', 'Archaludon', 'Garchomp']);
  assert.deepStrictEqual(top2(r5), [['Heatran+Archaludon', 0, 0], ['Sinistcha+Archaludon', 0, 0]]);
  // Tatsugiri and Dondozo have no data: half
  assert.deepStrictEqual(r5.rivals.filter((r) => r.inferred).map((r) => r.name), ['Tatsugiri', 'Dondozo']);
  const r6 = advise(saved(6), []);
  assert.deepStrictEqual(r6.four.names, ['Latias', 'Incineroar', 'Heatran', 'Archaludon']);
  assert.deepStrictEqual(top2(r6), [['Heatran+Archaludon', 0, 0], ['Latias+Archaludon', 0, 0]]);
  const r7 = advise(saved(7), []);
  assert.deepStrictEqual(r7.four.names, ['Latias', 'Sinistcha', 'Archaludon', 'Garchomp']);
  assert.deepStrictEqual(top2(r7), [['Sinistcha+Archaludon', -0.5, -0.25], ['Sinistcha+Garchomp', -0.5, -0.25]]);
  const heatran = r7.matrix.find((m) => m.name === 'Heatran').cells;
  assert.deepStrictEqual([heatran[0].falls.move, heatran[0].falls.how, heatran[0].score], ['High Horsepower', 'con Tailwind de Salamence', -1.15]);
  assert.deepStrictEqual([r7.rivals[5].inferred, heatran[5].score], [true, 0.57]);
});

// my Latias of T2 in front of Rillaboom and Heatran, with their most used sets
function latiasT2() {
  const r = saved(7);
  const data = JSON.parse(fs.readFileSync(USAGE, 'utf8'));
  const p = r.request.preview.side.pokemon.find((x) => x.details.startsWith('Latias'));
  const set = (name) => VGC.rivalSet({ name }, { usage: data.species[VGC.toID(name)] || null, megas: [], stab: data.stab[VGC.toID(name)], history: null }, { historyK: 3 });
  return VGC.reach({
    me: { species: 'Latias', stats: { hp: 175, ...p.stats }, ability: 'levitate', item: p.item, moves: p.moves, mega: true, boosts: {}, status: '' },
    ally: true, foes: ['Rillaboom', 'Heatran'].map(set), weather: null, terrain: 'grassyterrain',
  }, globalThis.SmogonCalc);
}

test('rival7 T2: what Latias does to each rival', { skip: !saved(7) }, () => {
  const [rillaboom, heatran] = latiasT2();
  assert.ok(heatran.max < 25, String(heatran.max));
  assert.ok(rillaboom.max > 25, String(rillaboom.max));
});

test('rival7 T2: Dragon Dance is marked, naming Heatran', { skip: !saved(7) }, () => {
  const out = VGC.moveWarnings({
    me: { types: [], ability: 'Levitate', item: '', status: '', acted: false, lastMove: null, protectedTurn: null }, ally: null,
    foes: ['Rillaboom', 'Heatran'].map((name, i) => ({ loc: i + 1, name, types: [], abilities: [], moves: [] })),
    move: { id: 'dragondance', type: 'Dragon', category: 'Status', target: 'self' }, field: {}, chart: {}, reach: latiasT2(), turn: 2, threshold: 0.3,
  });
  assert.deepStrictEqual(out.move, { level: 'amber', notes: ['Tu mejor ataque hace como máximo 18% a Heatran'] });
});
