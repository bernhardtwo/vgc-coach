'use strict';
const test = require('node:test');
const assert = require('node:assert');
require('./helpers.js');

const data = {};
const downloads = [];
let handler;
globalThis.fetch = async () => ({
  ok: true,
  json: async () => ({
    meta: { target: 'gen9championsvgc2026regmd', format: 'gen9championsvgc2026regmc', note: 'puente' },
    species: { rillaboom: { n: 5 } },
  }),
});
globalThis.browser = {
  runtime: { getURL: (p) => p, onMessage: { addListener: (fn) => (handler = fn) } },
  storage: {
    local: {
      get: async (k) => (k === null ? { ...data } : { [k]: data[k] }),
      set: async (o) => void Object.assign(data, o),
      remove: async (k) => void delete data[k],
    },
  },
  downloads: {
    download: async (o) => (downloads.push(o.filename), setImmediate(() => globalThis.changed({ id: 1, state: { current: 'complete' } })), 1),
    onChanged: { addListener: (fn) => (globalThis.changed = fn), removeListener: () => {} },
  },
};
require('../vendor/smogon-calc.js');
require('../lib/advisor.js');
require('../background/background.js');

const record = (id, last) => ({
  id,
  rivalSets: [{ species: 'Heatran', ots: false, moves: ['Heat Wave'], item: null, ability: null }],
  request: { preview: null, last },
});

test('saving twice counts and exports once, and keeps my request', async () => {
  const first = await handler({ type: 'save', record: record('b1', { x: 1 }), filename: 'f1' });
  const again = await handler({ type: 'save', record: record('b1', null), filename: 'f1' });
  assert.deepStrictEqual([first.exported, again.exported], [true, false]);
  assert.deepStrictEqual(downloads, ['f1']);
  assert.strictEqual(data.history.species.heatran.n, 1);
  assert.deepStrictEqual(data['battle:b1'].request.last, { x: 1 });
});

test('the damage of my attacks answers from the background', async () => {
  const flat = { hp: 180, atk: 120, def: 120, spa: 120, spd: 120, spe: 120 };
  const out = await handler({ type: 'reach', me: { species: 'Garchomp', stats: flat, ability: 'roughskin', item: '', moves: ['dragonclaw'] }, foes: [{ name: 'Heatran', forme: 'Heatran' }] });
  assert.ok(out.length === 1 && out[0].max > 0 && out[0].max < 100);
});

test('concurrent saves do not lose history', async () => {
  await Promise.all(['b2', 'b3', 'b4'].map((id) => handler({ type: 'save', record: record(id, null), filename: id })));
  assert.strictEqual(data.history.species.heatran.n, 4);
});

test('export writes everything in one file', async () => {
  const { count } = await handler({ type: 'export-all' });
  assert.strictEqual(count, 4);
  assert.match(downloads.at(-1), /^vgc-coach\/battles\/export_/);
});

test('usage only applies to its own format', async () => {
  const on = await handler({ type: 'lookup', species: ['Rillaboom', 'Heatran'], format: 'gen9championsvgc2026regmdbo3' });
  assert.deepStrictEqual([on.applies, on.usage.rillaboom.n, on.usage.heatran, on.history.heatran.n], [true, 5, null, 4]);
  const off = await handler({ type: 'lookup', species: ['Rillaboom'], format: 'gen9ou' });
  assert.deepStrictEqual([off.applies, off.usage.rillaboom], [false, null]);
});

test('imported history merges by battle and counts nothing twice', async () => {
  const set = { species: 'Heatran', ots: false, moves: ['Magma Storm', 7], item: 'Leftovers', ability: null };
  const data = { kind: 'vgc-coach-history', sightings: { 'battle-x-1': [set], 'bad id': [set], 'battle-x-2': 'no' } };
  const before = (await browser.storage.local.get('history')).history.species.heatran.n;
  assert.deepStrictEqual(await handler({ type: 'import-history', data }), { added: 1, results: 0 });
  assert.deepStrictEqual(await handler({ type: 'import-history', data }), { added: 0, results: 0 });
  const { heatran } = (await browser.storage.local.get('history')).history.species;
  assert.strictEqual(heatran.n, before + 1);
  assert.deepStrictEqual(heatran.moves.magmastorm, 1);
  assert.strictEqual(heatran.items.leftovers, 1);
  await assert.rejects(handler({ type: 'import-history', data: { hello: 1 } }), /no es un historial/);
});

test('the advice is kept with what I chose, even when the room is rejoined', async () => {
  const mon = (species, moves) => ({ species, stats: { hp: 180, atk: 120, def: 120, spa: 120, spd: 120, spe: 120 }, ability: '', item: '', moves });
  const mine = [mon('Latias', ['dragonclaw']), mon('Heatran', ['heatwave']), mon('Archaludon', ['thunderbolt']), mon('Incineroar', ['flareblitz']), mon('Sinistcha', ['shadowball'])];
  const advice = await handler({ type: 'advise', room: 'b9', format: 'gen9championsvgc2026regmd', mine, rivals: [{ name: 'Rillaboom', usageName: 'Rillaboom', ots: null }], historyK: 3, threshold: 0.3 });
  assert.strictEqual(advice.four.names.length, 4);
  assert.deepStrictEqual(data['advice:b9'].four, advice.four.names);
  const [x, y] = advice.leads[0].names;
  const game = () => ({
    ...record('b9', null), mySide: 'p1', result: 'win', myFour: [...advice.four.names].reverse(), rivalFour: ['Rillaboom'],
    log: `|switch|p1a: A|${x}, L50|100/100\n|switch|p1b: B|${y}, L50|100/100\n|turn|1`,
  });
  await handler({ type: 'save', record: game(), filename: 'b9' });
  const saved = data['battle:b9'].advice;
  assert.deepStrictEqual([saved.followedFour, saved.followedLead, saved.chosenLead], ['principal', true, [x, y]]);
  assert.strictEqual(data['advice:b9'], undefined);
  await handler({ type: 'save', record: game(), filename: 'b9' });
  assert.strictEqual(data['battle:b9'].advice.followedFour, 'principal');
});
