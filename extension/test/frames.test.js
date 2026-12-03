'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { decode, splitRooms, extract } = require('../page/frames.js');

const frame = (...messages) => 'a' + JSON.stringify(messages);

test('control frames carry nothing', () => {
  for (const f of ['o', 'h', 'c[3000,"Go away!"]', '', null]) assert.deepStrictEqual(decode(f), []);
});

test('a raw WebSocket message is taken as is', () => {
  assert.deepStrictEqual(decode('>battle-x-1\n|turn|1'), ['>battle-x-1\n|turn|1']);
});

test('multi-line battle block keeps every line', () => {
  const out = extract(frame('>battle-gen9vgc-1\n|move|p1a: A|Protect|p1a: A\n|\n|turn|2'));
  assert.deepStrictEqual(out, [
    { type: 'battle', room: 'battle-gen9vgc-1', lines: ['|move|p1a: A|Protect|p1a: A', '|', '|turn|2'] },
  ]);
});

test('several battles in one frame and in one message stay apart', () => {
  const out = extract(frame('>battle-a-1\n|turn|1', '>battle-b-2\n|turn|5\n>battle-a-1\n|turn|2'));
  assert.deepStrictEqual(out.map((b) => [b.room, b.lines[0]]), [
    ['battle-a-1', '|turn|1'],
    ['battle-b-2', '|turn|5'],
    ['battle-a-1', '|turn|2'],
  ]);
});

test('lobby, chat rooms and private messages are dropped', () => {
  assert.deepStrictEqual(extract(frame('|pm| a| b|>battle-x-1', '>lobby\n|c|x|hola', '>help\n|c|x|y')), []);
});

test('a chat line that mentions a room is not a room header', () => {
  const [block] = splitRooms('>battle-a-1\n|c|x|>battle-b-2\n|turn|1');
  assert.strictEqual(block.lines.length, 2);
});

test('updateuser tells who I am', () => {
  assert.deepStrictEqual(extract(frame('|updateuser| bernhardtwo|1|101|{}')), [{ type: 'user', name: 'bernhardtwo' }]);
});

test('broken JSON does not throw', () => {
  assert.doesNotThrow(() => extract('a["roto'));
});
