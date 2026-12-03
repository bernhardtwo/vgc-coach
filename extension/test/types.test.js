'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { VGC } = require('./helpers.js');

const CASES = JSON.parse(fs.readFileSync(path.join(__dirname, '../../tests/fixtures/move-types.json'), 'utf8'));

test('move types match the shared cases of the Python side', () => {
  for (const { move, base, type, reason, ...given } of CASES) {
    assert.deepStrictEqual(VGC.moveType(move, base, given), { type, reason: reason || null }, JSON.stringify({ move, ...given }));
  }
});

test('Freeze-Dry, Flying Press and sure abilities', () => {
  const chart = { water: { Ice: 2 }, ground: { Ice: 1 }, grass: { Flying: 1, Fighting: 0 }, steel: { Fire: 1 } };
  assert.strictEqual(VGC.effectiveness('freezedry', 'Ice', ['Water', 'Ground'], chart), 4);
  assert.strictEqual(VGC.effectiveness('icebeam', 'Ice', ['Water'], chart), 0.5);
  assert.strictEqual(VGC.effectiveness('flyingpress', 'Fighting', ['Grass'], chart), 2);
  assert.strictEqual(VGC.effectiveness('heatwave', 'Fire', ['Steel'], chart, 'flashfire'), 0);
});
