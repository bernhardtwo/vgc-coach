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
    },
  },
  downloads: {
    download: async (o) => (downloads.push(o.filename), setImmediate(() => globalThis.changed({ id: 1, state: { current: 'complete' } })), 1),
    onChanged: { addListener: (fn) => (globalThis.changed = fn), removeListener: () => {} },
  },
};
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
  assert.deepStrictEqual(await handler({ type: 'import-history', data }), { added: 1 });
  assert.deepStrictEqual(await handler({ type: 'import-history', data }), { added: 0 });
  const { heatran } = (await browser.storage.local.get('history')).history.species;
  assert.strictEqual(heatran.n, before + 1);
  assert.deepStrictEqual(heatran.moves.magmastorm, 1);
  assert.strictEqual(heatran.items.leftovers, 1);
  await assert.rejects(handler({ type: 'import-history', data: { hello: 1 } }), /no es un historial/);
});
