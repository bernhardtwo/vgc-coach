'use strict';
// Runs on my own machine only: my stats and the usage data are not versioned.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { VGC, savedLines } = require('./helpers.js');
require('../vendor/smogon-calc.js');
require('../lib/advisor.js');

const DB = path.join(__dirname, '../../data/battles.db');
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
