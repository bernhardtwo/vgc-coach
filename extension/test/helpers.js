'use strict';
const fs = require('node:fs');
const path = require('node:path');
for (const f of ['ids', 'battle', 'probs', 'types', 'speed', 'alerts', 'warnings', 'logger', 'history', 'damage', 'insights']) require(`../lib/${f}.js`);

const FIXTURE = path.join(__dirname, '../../tests/fixtures/regmd-bernhardtwo-rival1.html');
const ROOM = 'battle-gen9championsvgc2026regmd-1';

function fixtureLines() {
  const html = fs.readFileSync(FIXTURE, 'utf8');
  const log = /class="battle-log-data">([\s\S]*?)<\/script>/.exec(html)[1].replace(/\\\//g, '/');
  return ['|init|battle', ...log.trim().split('\n')];
}

const FIXTURE2 = path.join(__dirname, '../../tests/fixtures/regmd-bernhardtwo-rival2.json');
const rival2Lines = () => JSON.parse(fs.readFileSync(FIXTURE2, 'utf8')).log.split('\n');
const savedLines = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, `../../tests/fixtures/regmd-bernhardtwo-rival${n}.json`), 'utf8')).log.split('\n');
const until = (lines, turn) => lines.slice(0, lines.indexOf(`|turn|${turn}`) + 1);

// my real stats of that game, copied by hand: requests are not in the fixture
const entry = (species, spe, item, ability) => ({ ident: `p1: ${species}`, details: `${species}, L50`, stats: { spe }, item, ability, baseAbility: ability, moves: [] });
const RIVAL2_REQUEST = `|request|${JSON.stringify({
  side: {
    id: 'p1',
    pokemon: [
      entry('Incineroar', 80, 'leftovers', 'intimidate'),
      entry('Heatran', 121, 'choicespecs', 'flashfire'),
      entry('Latias', 144, 'latiasite', 'levitate'),
      entry('Sinistcha', 90, '', 'hospitality'),
    ],
  },
})}`;

function battle(lines, room = ROOM) {
  const store = new VGC.BattleStore();
  return store.accept({ type: 'battle', room, lines });
}

module.exports = { VGC: globalThis.VGC, fixtureLines, battle, ROOM, rival2Lines, savedLines, until, RIVAL2_REQUEST };
