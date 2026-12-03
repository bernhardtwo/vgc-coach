'use strict';
// What `coach export-history` writes, imported here, gives the advisor the same
// past as the battles themselves. tests/test_store.py holds the export to the file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const { VGC } = require('./helpers.js');

const ROOT = path.join(__dirname, '../..');
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const FIXTURES = [2, 3, 5, 6, 7].map((n) => read(path.join(ROOT, `tests/fixtures/regmd-bernhardtwo-rival${n}.json`)));
const EXPORT = read(path.join(ROOT, 'tests/fixtures/history-export.json'));
const DB = process.env.COACH_DB || path.join(ROOT, 'data/battles.db');
const COACH = path.join(ROOT, '.venv/bin/coach');
const FORMAT = 'gen9championsvgc2026regmd';

let data = {};
let handler;
const row = (name, moves, abilities) => ({
  name, n: 10, items: [], natures: [], spreads: [], moves: Object.entries(moves).map(([m, pct]) => ({ name: m, pct })), abilities: abilities.map((a) => ({ name: a, pct: 100 })),
});
const STUB = {
  meta: { target: FORMAT, format: FORMAT, note: 'prueba', month: '2026-11' },
  species: { rillaboom: row('Rillaboom', { woodhammer: 90, fakeout: 90, highhorsepower: 35 }, ['grassysurge']), salamence: row('Salamence', { tailwind: 70, dracometeor: 80 }, ['intimidate']) },
  stab: { heatran: [{ name: 'heatwave', pct: 36 }] },
};
globalThis.fetch = async () => ({ ok: true, json: async () => STUB });
globalThis.browser = {
  runtime: { getURL: (p) => p, onMessage: { addListener: (fn) => (handler = fn) } },
  storage: {
    local: {
      get: async (k) => (k === null ? { ...data } : { [k]: data[k] }),
      set: async (o) => void Object.assign(data, structuredClone(o)),
      remove: async (k) => void delete data[k],
    },
  },
};
require('../vendor/smogon-calc.js');
require('../lib/advisor.js');
require('../background/background.js');

const stats = { hp: 180, atk: 130, def: 120, spa: 130, spd: 120, spe: 120 };
const MINE = [
  ['Latias', 'levitate', ['dragonclaw', 'protect']], ['Sinistcha', 'hospitality', ['matchagotcha', 'protect']], ['Incineroar', 'intimidate', ['fakeout', 'darkestlariat']],
  ['Heatran', 'flashfire', ['heatwave', 'overheat']], ['Archaludon', 'stamina', ['dracometeor', 'flashcannon']], ['Garchomp', 'roughskin', ['earthquake', 'dragonclaw']],
].map(([species, ability, moves]) => ({ species, stats, ability, item: '', moves }));
const SIX = ['Rillaboom', 'Salamence', 'Heatran', 'Sneasler', 'Latios', 'Sylveon', 'Indeedee-F'].map((name) => ({ name, usageName: name, ots: null }));
const ask = (room = 'battle-x-new', mine = MINE, rivals = SIX) => handler({ type: 'advise', room, format: FORMAT, mine, rivals, historyK: 3, threshold: 0.3 });

// the state of an extension that recorded those battles itself
function recorded(records) {
  const history = VGC.emptyHistory();
  for (const r of records) VGC.addSightings(history, r.id, r.rivalSets);
  return { history, ...Object.fromEntries(records.map((r) => [`battle:${r.id}`, r])) };
}

async function imported(file) {
  data = {};
  return handler({ type: 'import-history', data: structuredClone(file) });
}

test('an empty extension gets back the same advice, records and openers', async () => {
  data = recorded(FIXTURES);
  const want = await ask();
  assert.deepStrictEqual(await imported(EXPORT), { added: 5, results: 5 });
  assert.deepStrictEqual(await ask(), want);
  // and the past is in it: records against a species and by lead
  assert.ok(want.history.some((h) => h.name === 'Latias' && h.versus.some((v) => v.n >= 2)));
  assert.deepStrictEqual(VGC.pastRecords(Object.values(data.games)), VGC.pastRecords(FIXTURES));
  data = {};
  assert.notDeepStrictEqual(await ask(), want);
});

test('importing twice, or over the battles themselves, counts nothing twice', async () => {
  data = recorded(FIXTURES);
  const want = await ask();
  assert.deepStrictEqual(await handler({ type: 'import-history', data: EXPORT }), { added: 0, results: 0 });
  assert.deepStrictEqual(await ask(), want);
  await imported(EXPORT);
  assert.deepStrictEqual(await handler({ type: 'import-history', data: EXPORT }), { added: 0, results: 0 });
  // the same battle recorded later stands for the imported one
  Object.assign(data, recorded(FIXTURES));
  assert.deepStrictEqual(await ask(), want);
});

test('a file with only sets, imported before, still takes the results later', async () => {
  const { games, ...old } = EXPORT;
  assert.deepStrictEqual(await imported(old), { added: 5, results: 0 });
  assert.deepStrictEqual(await handler({ type: 'import-history', data: EXPORT }), { added: 0, results: 5 });
});

test('the battle being played does not count, imported or not', async () => {
  const [gone, ...rest] = FIXTURES;
  await imported({ ...EXPORT, sightings: {} });
  const a = await ask(gone.id);
  data = { ...recorded(rest), history: VGC.emptyHistory() };
  assert.deepStrictEqual(a, await ask(gone.id));
});

test('broken results are left out', async () => {
  const good = { result: 'win', myFour: ['Latias', 7], myLead: null, rivalFour: ['Heatran'], rivalLead: 'x' };
  await imported({ kind: 'vgc-coach-history', sightings: {}, games: { 'battle-a-1': good, 'bad id': good, 'battle-a-2': { result: 'x' }, 'battle-a-3': null } });
  assert.deepStrictEqual(data.games, { 'battle-a-1': { result: 'win', myFour: ['Latias'], myLead: [], rivalFour: ['Heatran'], rivalLead: [] } });
  assert.strictEqual((await ask()).four.names.length, 4);
});

// On my machine: the real database through the real command.
test('my own database, exported and imported, gives the same advice', { skip: ![DB, COACH].every((p) => fs.existsSync(p)) }, async () => {
  const { DatabaseSync } = require('node:sqlite');
  const all = new DatabaseSync(DB, { readOnly: true }).prepare('SELECT record FROM battles').all().map((r) => JSON.parse(r.record));
  // a replay ingested from HTML has no logger fields: only its columns are exported
  const records = all.filter((r) => r.rivalSix && r.rivalSets && r.myFour);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgc-'));
  try {
    execFileSync(COACH, ['export-history', path.join(dir, 'h.json'), '--db', DB]);
    const file = read(path.join(dir, 'h.json'));
    assert.deepStrictEqual(Object.keys(file.games).sort(), all.map((r) => r.id).sort());
    const mine = (table) => Object.fromEntries(records.filter((r) => table[r.id]).map((r) => [r.id, table[r.id]]));
    await imported({ ...file, sightings: mine(file.sightings), games: mine(file.games) });
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
  const back = data;
  assert.deepStrictEqual(Object.keys(back.games).length, records.length);
  for (const r of records) {
    const rivals = r.rivalSix.map((name) => ({ name, usageName: name, ots: null }));
    data = back;
    const a = await ask('battle-x-new', MINE, rivals);
    data = recorded(records);
    assert.deepStrictEqual(a, await ask('battle-x-new', MINE, rivals), r.id);
  }
});
