'use strict';
// The marks on the battle controls, with the markup the client draws.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { VGC, savedLines, until } = require('./helpers.js');
require('../vendor/smogon-calc.js');

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json')));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ROOM = 'battle-gen9championsvgc2026regmd-1000000005';
const USAGE = {
  meta: { note: 'prueba', month: '2026-11' }, applies: true, history: {},
  usage: {
    indeedeef: { n: 10, items: [], natures: [], spreads: [], abilities: [{ name: 'psychicsurge', pct: 99 }], moves: [['followme', 99.6], ['helpinghand', 87.7], ['psychic', 86.3], ['protect', 60]].map(([name, pct]) => ({ name, pct })) },
    sylveon: { n: 10, items: [], natures: [], spreads: [], abilities: [{ name: 'pixilate', pct: 100 }], moves: [['hypervoice', 98], ['protect', 90]].map(([name, pct]) => ({ name, pct })) },
  },
};
const MY = [
  ['Latias', 'latiasite', 'levitate', ['Dragon Dance', 'Dragon Claw', 'Steel Wing', 'Protect']],
  ['Garchomp', 'choicescarf', 'roughskin', ['Earthquake', 'Stomping Tantrum', 'Dragon Claw', 'Rock Slide']],
  ['Heatran', 'choicespecs', 'flashfire', ['Heat Wave', 'Earth Power', 'Flash Cannon', 'Overheat']],
  ['Incineroar', 'leftovers', 'intimidate', ['Fake Out', 'Darkest Lariat', 'Will-O-Wisp', 'Parting Shot']],
];
const TYPES = {
  'Latias': ['Dragon', 'Psychic'], 'Latias-Mega': ['Dragon', 'Psychic'], Garchomp: ['Dragon', 'Ground'], Incineroar: ['Fire', 'Dark'], Sinistcha: ['Grass', 'Ghost'],
  Heatran: ['Fire', 'Steel'], Archaludon: ['Steel', 'Dragon'], Sylveon: ['Fairy'], 'Indeedee-F': ['Psychic', 'Normal'],
  Rillaboom: ['Grass'], Salamence: ['Dragon', 'Flying'], Grimmsnarl: ['Dark', 'Fairy'], Charizard: ['Fire', 'Flying'], 'Charizard-Mega-Y': ['Fire', 'Flying'], Pelipper: ['Water', 'Flying'],
};
const ABILITIES = { Rillaboom: ['Overgrow', 'Grassy Surge'], Heatran: ['Flash Fire', 'Flame Body'], Archaludon: ['Stamina', 'Sturdy'], Grimmsnarl: ['Prankster', 'Frisk'], 'Charizard-Mega-Y': ['Drought'], Pelipper: ['Drizzle', 'Keen Eye'], Sylveon: ['Cute Charm', 'Pixilate'], 'Indeedee-F': ['Own Tempo', 'Psychic Surge'] };
const MOVES = {
  'Dragon Dance': ['Dragon', 'Status', 0, 'self'], 'Dragon Claw': ['Dragon', 'Physical', 0, 'normal'], 'Steel Wing': ['Steel', 'Physical', 0, 'normal'], Protect: ['Normal', 'Status', 4, 'self'],
  Earthquake: ['Ground', 'Physical', 0, 'allAdjacent'], 'Stomping Tantrum': ['Ground', 'Physical', 0, 'normal'], 'Rock Slide': ['Rock', 'Physical', 0, 'allAdjacentFoes'],
  'Fake Out': ['Normal', 'Physical', 3, 'normal'], 'Darkest Lariat': ['Dark', 'Physical', 0, 'normal'], 'Will-O-Wisp': ['Fire', 'Status', 0, 'normal'], 'Parting Shot': ['Dark', 'Status', 0, 'normal'],
  'Heat Wave': ['Fire', 'Special', 0, 'allAdjacentFoes'], 'Earth Power': ['Ground', 'Special', 0, 'normal'], 'Flash Cannon': ['Steel', 'Special', 0, 'normal'], Overheat: ['Fire', 'Special', 0, 'normal'],
  'Follow Me': ['Normal', 'Status', 2, 'self'], 'Hyper Voice': ['Normal', 'Special', 0, 'allAdjacentFoes'],
};

function request(active, side) {
  const pokemon = MY.map(([species, item, ability]) => ({ ident: `${side}: ${species}`, details: `${species}, L50`, condition: '180/180', stats: { atk: 150, def: 120, spa: 150, spd: 120, spe: 100 }, item, ability, baseAbility: ability, moves: [] }));
  const moves = active.map((name) => name && { canMegaEvo: name === 'Latias', moves: MY.find((m) => m[0] === name)[3].map((move) => ({ move, id: VGC.toID(move), target: MOVES[move][3], disabled: false })) });
  return `|request|${JSON.stringify({ active: moves, side: { id: side, pokemon } })}`;
}

function moveMenu(species, slot, disabled = []) {
  const buttons = MY.find((m) => m[0] === species)[3].map((m, i) => disabled.includes(m)
    ? `<button disabled class="movebutton has-tooltip" data-tooltip="move|${m}|${slot}">${m}</button>`
    : `<button class="movebutton has-tooltip" name="chooseMove" value="${i + 1}" data-move="${m}" data-tooltip="move|${m}|${slot}">${m}<br /><small class="type">x</small></button>`);
  return `<div class="controls"><div class="movecontrols"><div class="movemenu">${buttons.join('')}</div></div></div>`;
}
const targetMenu = '<div class="controls"><div class="switchmenu">'
  + '<button name="chooseMoveTarget" value="2" class="has-tooltip">Indeedee</button><button name="chooseMoveTarget" value="1" class="has-tooltip">Sylveon</button></div>'
  + '<div class="switchmenu"><button name="chooseMoveTarget" value="-2" class="has-tooltip">Garchomp</button></div></div>';

async function open(turn, active, { stored = {}, game = 5, reach = null, calc = false, extra = [], fakeOut = null } = {}) {
  const dom = new JSDOM(`<head></head><body><div id="room-${ROOM}"><div class="battle-controls"></div></div></body>`, { runScripts: 'outside-only', url: 'https://play.pokemonshowdown.com/' });
  const w = dom.window;
  const writes = [];
  const asks = [];
  const insights = [];
  const side = game === 5 ? 'p2' : 'p1';
  w.eval('window.WebSocket = class extends EventTarget {}; WebSocket.OPEN = 1;');
  w.browser = {
    storage: { local: { get: async (k) => (k in stored ? { [k]: stored[k] } : {}), set: async (o) => void writes.push(o) } },
    runtime: { sendMessage: async (m) => (m.type === 'lookup' ? (fakeOut ? { ...USAGE, usage: { ...USAGE.usage, [fakeOut]: { n: 10, items: [], natures: [], spreads: [{ nature: 'Adamant', sp: { hp: 32, atk: 32 }, pct: 50 }], abilities: [], moves: [{ name: 'fakeout', pct: 99 }] } } } : USAGE) : m.type === 'reach' ? (asks.push(m), reach) : m.type === 'insights' ? (insights.push(m), calc ? VGC.insights(JSON.parse(JSON.stringify(m)), globalThis.SmogonCalc) : {}) : {}) },
  };
  const table = (entries) => Object.fromEntries(entries.map((e) => [VGC.toID(e.name), e]));
  const taken = { fairy: { Dragon: 3, Steel: 1 }, psychic: { Psychic: 2, Dark: 1 }, normal: { Ghost: 3 }, dragon: {}, ground: {}, fire: { Ground: 1 }, dark: {}, steel: { Ground: 1 } };
  Object.assign(w, {
    BattlePokedex: table(Object.entries(TYPES).map(([name, types]) => ({
      name, types, abilities: ABILITIES[name] || ['Levitate'], baseSpecies: name.startsWith('Latias') ? 'Latias' : name, forme: '', baseStats: { spe: 80 }, spriteid: 'x',
    }))),
    BattleMovedex: table(Object.entries(MOVES).map(([name, [type, category, priority, target]]) => ({ name, type, category, priority, target, basePower: category === 'Status' ? 0 : 80 }))),
    BattleAbilities: table(['Pixilate', 'Levitate', 'Psychic Surge'].map((name) => ({ name }))),
    BattleItems: {},
    BattleTypeChart: Object.fromEntries(Object.entries(taken).map(([k, damageTaken]) => [k, { damageTaken }])),
  });
  w.eval(`{ const id = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, ''); const g = (t) => ({ get: (n) => window[t][id(n)] });
    window.Dex = { modid: 'gen9', species: g('BattlePokedex'), abilities: g('BattleAbilities'), moves: g('BattleMovedex'), items: g('BattleItems'),
      resourcePrefix: 'https://play.pokemonshowdown.com/', getPokemonIcon: () => '', getSpriteData: () => null }; }`);
  for (const group of manifest.content_scripts) for (const f of group.js) w.eval(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));
  const ev = new w.Event('message');
  ev.data = `a${JSON.stringify([`>${ROOM}\n${[request(active, side), ...until(savedLines(game), turn), ...extra].join('\n')}`])}`;
  new w.WebSocket('wss://x').dispatchEvent(ev);
  await wait(200);
  const box = w.document.querySelector('.battle-controls');
  const draw = async (html) => {
    box.innerHTML = html;
    await wait(150);
  };
  const button = (name) => [...box.querySelectorAll('button')].find((b) => b.firstChild.textContent === name);
  const notes = (name) => [...button(name).querySelectorAll('.vgc-note')].map((n) => n.textContent);
  const lines = (name) => [...button(name).querySelectorAll('.vgc-line')].map((n) => n.textContent);
  const badges = (name) => [...button(name).querySelectorAll('.vgc-type')].map((n) => n.textContent);
  return { w, box, draw, button, notes, lines, badges, writes, asks, insights };
}

const FOLLOW = /^! Follow Me probable \(\d+%\): el ataque irá a Indeedee-F$/;

test('T2 against rival5: the attack on Sylveon will go to Indeedee', async () => {
  const p = await open(2, ['Latias', 'Garchomp']);
  await p.draw(moveMenu('Latias', 0));
  assert.match(p.notes('Steel Wing')[0], /^! Contra Sylveon: Follow Me probable \(\d+%\), el ataque irá a Indeedee-F$/);
  assert.ok(p.button('Dragon Claw').classList.contains('vgc-partial'));
  assert.deepStrictEqual(p.notes('Dragon Claw'), ['✕ Contra Sylveon: Hada, inmune a Dragón']);
  assert.deepStrictEqual(p.notes('Protect'), ['! Protect funcionó el turno anterior: ahora puede fallar']);
  assert.deepStrictEqual(p.notes('Dragon Dance'), []);

  let clicks = 0;
  p.box.addEventListener('click', (e) => void (e.defaultPrevented || (clicks += 1)));
  p.button('Steel Wing').querySelector('.vgc-note').click();
  assert.strictEqual(clicks, 1);
  await p.draw(targetMenu);
  assert.match(p.notes('Sylveon')[0], FOLLOW);
  assert.match(p.button('Sylveon').title, /^Follow Me probable/);
  assert.deepStrictEqual(p.notes('Indeedee'), []);
  assert.deepStrictEqual(p.notes('Garchomp'), []);
});

test('T2 against rival5: area attacks are not marked as redirected', async () => {
  const p = await open(2, ['Latias', 'Garchomp']);
  await p.draw(moveMenu('Garchomp', 1));
  assert.deepStrictEqual(p.notes('Earthquake'), []);
  assert.deepStrictEqual(p.notes('Rock Slide'), []);
  assert.match(p.notes('Stomping Tantrum')[0], /Follow Me probable/);
});

test('T3 against rival5: Fake Out under Psychic Terrain, Follow Me already seen', async () => {
  const p = await open(3, [null, 'Incineroar']);
  await p.draw(moveMenu('Incineroar', 1));
  assert.ok(p.button('Fake Out').classList.contains('vgc-red'));
  assert.deepStrictEqual(p.notes('Fake Out')[0], '✕ Psychic Terrain: la prioridad falla contra objetivos en el suelo');
  assert.deepStrictEqual(p.notes('Darkest Lariat'), ['! Contra Sylveon: Follow Me, el ataque irá a Indeedee-F']);
  for (const b of p.box.querySelectorAll('button')) assert.strictEqual(b.disabled, false);
});

test('T4 against rival5: the disabled Fake Out still says why', async () => {
  const p = await open(4, [null, 'Incineroar']);
  await p.draw(moveMenu('Incineroar', 1, ['Fake Out']));
  assert.ok(p.notes('Fake Out').includes('✕ Fake Out: solo en el primer turno en campo'));
});

test('a redraw is marked again, and the amber setting removes only amber', async () => {
  const p = await open(2, ['Latias', 'Garchomp']);
  await p.draw(moveMenu('Latias', 0));
  await p.draw(moveMenu('Latias', 0));
  assert.strictEqual(p.notes('Steel Wing').length, 1);
  const root = p.w.document.getElementById('vgc-coach-panel').shadowRoot;
  const check = root.querySelector('input.amber');
  assert.strictEqual(check.checked, true);
  check.checked = false;
  check.dispatchEvent(new p.w.Event('change'));
  await wait(150);
  assert.strictEqual(p.writes.at(-1).settings.amber, false);
  assert.deepStrictEqual(p.notes('Steel Wing'), []);
  assert.strictEqual(p.notes('Dragon Claw').length, 1);
});

test('T3 against rival7: Earthquake under Grassy Terrain', async () => {
  const p = await open(3, ['Latias', 'Garchomp'], { game: 7 });
  await p.draw(moveMenu('Garchomp', 1));
  assert.deepStrictEqual(p.notes('Earthquake'), ['! Grassy Terrain reduce a la mitad Earthquake; Stomping Tantrum hace más']);
  assert.ok(p.button('Earthquake').classList.contains('vgc-amber'));
  assert.deepStrictEqual(p.notes('Stomping Tantrum'), []);
});

test('T6 against rival6: Fire in the rain, not in the sun before', async () => {
  const rain = await open(6, ['Heatran', null], { game: 6 });
  await rain.draw(moveMenu('Heatran', 0));
  for (const m of ['Heat Wave', 'Overheat']) assert.ok(rain.notes(m).includes('! La lluvia reduce a la mitad el Fuego'), m);
  assert.deepStrictEqual(rain.notes('Earth Power').filter((n) => /lluvia/.test(n)), []);
  const sun = await open(3, [null, 'Heatran'], { game: 6 });
  await sun.draw(moveMenu('Heatran', 1));
  assert.deepStrictEqual(sun.notes('Heat Wave').filter((n) => /lluvia/.test(n)), []);
});

test('T2 against rival7: setup asks for my damage and names the rival it barely touches', async () => {
  const weak = await open(2, ['Latias', 'Archaludon'].map((n) => (n === 'Latias' ? n : null)), { game: 7, reach: [{ name: 'Rillaboom', max: 41.2 }, { name: 'Heatran', max: 18.2 }] });
  await weak.draw(moveMenu('Latias', 0));
  await wait(200);
  assert.deepStrictEqual(weak.notes('Dragon Dance'), ['! Tu mejor ataque hace como máximo 18% a Heatran']);
  // one question only: the answer that redraws does not ask again
  assert.strictEqual(weak.asks.map((a) => [a.me.species, ...[...a.foes].map((f) => f.name).sort(), a.terrain].join()).join(' '), 'Latias,Heatran,Rillaboom,grassyterrain');
  const fine = await open(2, ['Latias', null], { game: 7, reach: [{ name: 'Rillaboom', max: 41 }, { name: 'Heatran', max: 26 }] });
  await fine.draw(moveMenu('Latias', 0));
  await wait(200);
  assert.deepStrictEqual(fine.notes('Dragon Dance'), []);
});

test('badges and damage live with the warnings, asked once per state', async () => {
  const p = await open(2, ['Latias', 'Garchomp'], { calc: true });
  await p.draw(moveMenu('Latias', 0));
  assert.deepStrictEqual([p.badges('Dragon Claw'), p.badges('Protect')], [['Dragón'], ['Normal']]);
  assert.deepStrictEqual(p.notes('Dragon Claw'), ['✕ Contra Sylveon: Hada, inmune a Dragón']);
  assert.match(p.lines('Dragon Claw')[0], /^(★ )?Ind \d+-\d+% /);
  assert.deepStrictEqual(p.lines('Protect'), []);
  assert.match(p.button('Dragon Claw').title, /^Contra Sylveon.*\nSylveon: no recomendado|\nIndeedee-F \(SP sin datos\)/s);
  assert.match(p.button('Dragon Claw').title, /mínimo bulk posible/);
  const asked = p.insights.length;
  await p.draw(moveMenu('Latias', 0));
  await p.draw(moveMenu('Latias', 0));
  assert.strictEqual(p.insights.length, asked);
  assert.strictEqual(p.lines('Dragon Claw').length, 1);
  for (const b of p.box.querySelectorAll('button')) assert.strictEqual(b.disabled, false);

  p.button('Steel Wing').click();
  await p.draw(targetMenu);
  assert.match(p.lines('Indeedee')[0], /^1er golpe \(SP sin datos\)$/);
  assert.match(p.lines('Indeedee')[1], /^\d+-\d+% · (OHKO|\dHKO|4\+|\d-)/);
  assert.match(p.lines('Sylveon')[0], /^irá a Indeedee-F$/);
  assert.deepStrictEqual(p.lines('Garchomp'), []);
});

test('the line of my ally leaves the warning about it to the tooltip', async () => {
  const on = async (calc) => {
    const p = await open(2, ['Heatran', 'Garchomp'], { game: 6, calc, extra: ['|switch|p1a: Heatran|Heatran, L50|180/180', '|switch|p1b: Garchomp|Garchomp, L50|180/180'] });
    await p.draw(moveMenu('Garchomp', 1));
    return p;
  };
  const shown = await on(true);
  assert.ok(shown.lines('Earthquake').some((t) => /^Hea \(aliado\) \d+-\d+% /.test(t)), shown.lines('Earthquake').join('|'));
  assert.deepStrictEqual(shown.notes('Earthquake').filter((t) => /Golpea a/.test(t)), []);
  assert.match(shown.button('Earthquake').title, /Golpea a Heatran x4/);
  const plain = await on(false);
  assert.deepStrictEqual(plain.notes('Earthquake').filter((t) => /Golpea a/.test(t)), ['! Golpea a Heatran x4']);
});

test('marking the Mega asks again with it, and the target menu keeps it', async () => {
  const p = await open(2, ['Latias', 'Garchomp'], { extra: ['|-weather|SunnyDay'] });
  await p.draw(`${moveMenu('Latias', 0)}<label><input type="checkbox" name="megaevo" /></label>`);
  const last = () => p.insights.at(-1).mine.find((m) => m.slot === 0).mega;
  assert.deepStrictEqual([last(), p.insights.at(-1).weather], [false, 'sunnyday']);
  const box = p.box.querySelector('input');
  box.checked = true;
  box.dispatchEvent(new p.w.Event('change', { bubbles: true }));
  await wait(150);
  assert.strictEqual(last(), true);
  p.button('Steel Wing').click();
  await p.draw(targetMenu);
  assert.strictEqual(last(), true);
});

test('Fake Out on T1: the button of Protect and the banner of the panel', async () => {
  const p = await open(1, ['Latias', 'Garchomp'], { game: 7, calc: true });
  const usage = p.insights.at(-1);
  assert.ok(usage.foes.length === 2);
  await p.draw(moveMenu('Latias', 0));
  const banner = () => p.w.document.getElementById('vgc-coach-panel').shadowRoot.querySelector('.bn.fakeout');
  assert.strictEqual(banner(), null); // no data says any of them carries it
  const q = await open(1, ['Latias', null], { game: 7, calc: true, fakeOut: 'rillaboom', extra: ['|switch|p1a: Latias|Latias, L50|180/180'] });
  await q.draw(moveMenu('Latias', 0));
  const shown = q.w.document.getElementById('vgc-coach-panel').shadowRoot.querySelector('.bn.fakeout');
  assert.match(shown.textContent, /^Fake Out de RillaboomFake Out probable sobre Latias/);
  assert.strictEqual(q.button('Protect').querySelector('.vgc-tip').textContent, '🛡 Fake Out probable: Protect lo desperdicia');
  assert.match(q.button('Protect').title, /Fake Out probable sobre Latias.*: Protect lo desperdicia/);
  assert.deepStrictEqual(q.notes('Protect'), []);
});
