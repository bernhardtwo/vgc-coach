'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { VGC } = require('./helpers.js');
require('../content/insight-view.js');

const t = (extra) => ({ loc: 1, name: 'Rillaboom', acc: 100, source: 'usage', state: null, lo: 108.5, hi: 232.2, exp: 180, ko: [0.968, 1, 1, 1], ...extra });
const move = (extra) => ({ id: 'x', area: false, charge: false, usable: true, star: true, best: { loc: 1 }, targets: [t()], ally: null, ...extra });
const view = (m, id = 'weatherball', used = { type: 'Fire', reason: 'clima' }) => VGC.buttonView({ id, used, move: m });

test('one line with the best target, the rest in the tooltip', () => {
  const out = view(move({ targets: [t(), t({ loc: 2, name: 'Incineroar', lo: 31, hi: 45, ko: [0, 0, 0.917, 1] })] }));
  assert.deepStrictEqual(out.lines, [{ text: '★ Ril 109-232% OHKO 97%', kind: 'best' }]);
  assert.deepStrictEqual([out.badges, out.why], [['Fire'], ['por clima', '≈']]);
  assert.deepStrictEqual(out.tip.slice(0, 2), ['Rillaboom (aprox): 109-232% · OHKO 97%', 'Incineroar (aprox): 31-45% · 3HKO 92%']);
  assert.match(out.tip[2], /90% central.*distribución completa/);
});

test('area attacks give both rivals in one line and the ally in another', () => {
  const out = view(move({ star: false, area: true, best: { loc: null }, targets: [t({ acc: 90 }), t({ loc: 2, name: 'Incineroar', acc: 90, ko: [0, 0, 0, 0.7] })], ally: { name: 'Archaludon', lo: 51.8, hi: 61.9, ko: [0, 1, 1, 1] } }));
  assert.deepStrictEqual(out.lines.map((l) => l.text), ['Ril OHKO 97% · Inc 4+', 'Arc (aliado) 52-62% 2HKO']);
  assert.ok(out.ally && out.why.includes('prec. 90%'));
});

test('bounds, charge, Flying Press and Freeze-Dry', () => {
  const none = view(move({ star: false, usable: false, charge: true, targets: [t({ source: 'none', ko: [0, 1, 1, 1], best: [1, 1, 1, 1] })] }), 'electroshot', { type: 'Electric', reason: null });
  assert.deepStrictEqual([none.why, none.lines], [['carga un turno', '?'], [{ text: 'Ril 109-232% 1-2HKO', kind: 'no' }]]);
  assert.deepStrictEqual(view(null, 'flyingpress', { type: 'Fighting', reason: null }).badges, ['Fighting', 'Flying']);
  assert.deepStrictEqual(view(null, 'freezedry', { type: 'Ice', reason: null }).why, ['x2 contra Agua']);
  assert.deepStrictEqual(view(null, 'protect', null).badges, []);
});

test('target buttons', () => {
  assert.deepStrictEqual(VGC.targetView(t({ source: 'ots', acc: 90 })).lines.map((l) => l.text), ['1er golpe (OTS, SP aprox)', '109-232% · OHKO 97% · prec. 90%']);
  assert.deepStrictEqual(VGC.targetView(t({ state: 'inside' })).lines.map((l) => l.text), ['dentro de Dondozo: falla']);
  assert.strictEqual(VGC.targetView(null), null);
});

test('Fake Out: short on the button, whole in the banner', () => {
  const base = { slot: 0, name: 'Charizard', by: ['Incineroar', 'Rillaboom'], threat: { foe: 'Rillaboom', name: 'Weather Ball', lo: 109, hi: 232, ko: 0.968 }, falls: null, protect: { id: 'protect', name: 'Protect' } };
  const out = VGC.fakeOutView(base);
  assert.deepStrictEqual([out.short, out.full], ['Fake Out probable: Protect lo desperdicia', 'Fake Out probable sobre Charizard (amenaza KO a Rillaboom 97%): Protect lo desperdicia']);
  const bare = VGC.fakeOutView({ ...base, protect: null, threat: { ...base.threat, ko: 0.02, lo: 56, hi: 92, name: 'Draco Meteor' }, falls: { p: 0.58, move: 'Wood Hammer', foe: 'Rillaboom' } });
  assert.strictEqual(bare.move, null);
  assert.strictEqual(bare.full, 'Fake Out probable sobre Charizard (mayor amenaza: Draco Meteor 56-92% a Rillaboom). Además, Wood Hammer de Rillaboom lo debilita 58%');
});
