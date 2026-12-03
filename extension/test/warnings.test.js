'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { VGC } = require('./helpers.js');

// damageTaken codes: 1 weak, 2 resists, 3 immune
const CHART = {
  normal: { Fighting: 1, Ghost: 3 }, fire: { Ground: 1, Fire: 2, Grass: 2, Steel: 2, Fairy: 2 }, water: { Grass: 1, Electric: 1, Fire: 2, Steel: 2 },
  grass: { Fire: 1, Ground: 2, Grass: 2, Electric: 2, Water: 2 }, ghost: { Normal: 3, Fighting: 3, Ghost: 1 }, steel: { Fire: 1, Ground: 1, Fighting: 1, Poison: 3, Steel: 2, Dragon: 2, Normal: 2 },
  flying: { Ground: 3 }, fairy: { Dragon: 3, Steel: 1 }, dark: { Psychic: 3, Fighting: 1 }, ground: { Electric: 3 }, psychic: { Psychic: 2, Fighting: 2 },
  dragon: { Fire: 2, Dragon: 1, Grass: 2 }, poison: { Ground: 1, Grass: 2 }, fighting: {}, electric: { Ground: 1 },
};
const MOVES = {
  fakeout: ['Normal', 'Physical', 'normal', 3, 40], earthpower: ['Ground', 'Special', 'normal'], earthquake: ['Ground', 'Physical', 'allAdjacent', 0, 100],
  heatwave: ['Fire', 'Special', 'allAdjacentFoes'], overheat: ['Fire', 'Special', 'normal'], dragonclaw: ['Dragon', 'Physical', 'normal'], dragondance: ['Dragon', 'Status', 'self'],
  nastyplot: ['Dark', 'Status', 'self'], willowisp: ['Fire', 'Status', 'normal'], ragepowder: ['Bug', 'Status', 'self', 2], protect: ['Normal', 'Status', 'self', 4],
  thunderbolt: ['Electric', 'Special', 'normal'], flashcannon: ['Steel', 'Special', 'normal'], psychic: ['Psychic', 'Special', 'normal'], sludgebomb: ['Poison', 'Special', 'normal'],
  closecombat: ['Fighting', 'Physical', 'normal'], surf: ['Water', 'Special', 'allAdjacent'], energyball: ['Grass', 'Special', 'normal'],
};
const move = (id, extra) => {
  const [type, category, target, priority = 0, basePower = 80] = MOVES[id];
  return { id, name: id, type, category, target, priority, basePower, disabled: false, ...extra };
};
const sure = (name) => [{ id: VGC.toID(name), name, p: 1, confirmed: true }];
const maybe = (name, p) => [{ id: VGC.toID(name), name, p, confirmed: false }];
const foe = (name, types, extra) => ({ name, types, abilities: [], item: null, status: '', moves: [], ...extra });
const warn = (id, foes, { me, ally, terrain, weather, moveExtra, ...extra } = {}) =>
  VGC.moveWarnings({
    me: { types: ['Fire'], ability: 'Intimidate', item: '', status: '', hpPct: 100, acted: false, lastMove: null, protectedTurn: null, ...me },
    ally: ally || null,
    foes: foes.map((f, i) => ({ ...f, loc: i + 1 })),
    move: move(id, moveExtra),
    field: { terrain, weather },
    chart: CHART,
    turn: 5,
    threshold: 0.3,
    showAmber: true,
    ...extra,
  });
const level = (w) => w && w.level;
const INDEEDEE = foe('Indeedee-F', ['Psychic', 'Normal']);
const SNEASLER = foe('Sneasler', ['Fighting', 'Poison']);
const LATIOS = foe('Latios', ['Dragon', 'Psychic'], { abilities: sure('Levitate') });
const PT = 'Psychic Terrain: la prioridad falla contra objetivos en el suelo';

test('priority under Psychic Terrain fails only against the ones on the ground', () => {
  const both = warn('fakeout', [INDEEDEE, SNEASLER], { terrain: 'psychicterrain' });
  assert.deepStrictEqual(both.move, { level: 'red', notes: [PT] });
  assert.deepStrictEqual(both.targets[2], { level: 'red', notes: [PT] });
  const one = warn('fakeout', [INDEEDEE, LATIOS], { terrain: 'psychicterrain' });
  assert.strictEqual(level(one.move), 'partial');
  assert.match(one.move.notes[0], /^Contra Indeedee-F: Psychic Terrain/);
  assert.strictEqual(one.targets[2], null);
  assert.strictEqual(warn('fakeout', [INDEEDEE, SNEASLER]).move, null);
  assert.strictEqual(warn('heatwave', [INDEEDEE, SNEASLER], { terrain: 'psychicterrain' }).move, null);
  for (const f of [foe('X', ['Flying']), foe('X', ['Normal'], { item: 'Air Balloon' })]) {
    assert.strictEqual(warn('fakeout', [f], { terrain: 'psychicterrain' }).move, null);
  }
  assert.strictEqual(level(warn('willowisp', [INDEEDEE], { terrain: 'psychicterrain', me: { ability: 'Prankster' } }).move), 'red');
  // my own moves on myself are not blocked
  assert.strictEqual(warn('protect', [INDEEDEE], { terrain: 'psychicterrain' }).move, null);
});

test('priority against a Levitate that is only possible', () => {
  const at = (p) => level(warn('fakeout', [foe('X', ['Normal'], { abilities: maybe('Levitate', p) })], { terrain: 'psychicterrain' }).move);
  assert.strictEqual(at(0.1), 'amber');
  assert.strictEqual(at(0.5), null);
});

test('Fake Out after its first turn and against Ghost', () => {
  const late = warn('fakeout', [INDEEDEE], { me: { acted: true } });
  assert.strictEqual(level(late.move), 'red');
  assert.strictEqual(level(late.targets[1]), 'red');
  assert.deepStrictEqual(warn('fakeout', [foe('G', ['Ghost'])]).move, { level: 'red', notes: ['Fantasma: inmune a Normal'] });
  assert.strictEqual(warn('fakeout', [foe('G', ['Ghost'])], { me: { ability: 'Scrappy' } }).move, null);
});

test('immunity by type', () => {
  for (const [id, type] of [
    ['earthpower', 'Flying'], ['fakeout', 'Ghost'], ['closecombat', 'Ghost'], ['dragonclaw', 'Fairy'],
    ['psychic', 'Dark'], ['sludgebomb', 'Steel'], ['thunderbolt', 'Ground'],
  ]) assert.strictEqual(level(warn(id, [foe('T', [type])]).move), 'red', id);
  assert.strictEqual(warn('earthpower', [foe('T', ['Flying'], { item: 'Iron Ball' })]).move, null);
  // the type is the effective one: a Normal move turned Fairy hits a Ghost
  assert.strictEqual(warn('fakeout', [foe('G', ['Ghost'])], { moveExtra: { type: 'Fairy' } }).move, null);
  // status moves are not stopped by the type chart
  assert.strictEqual(warn('willowisp', [foe('W', ['Water'])]).move, null);
});

test('immunity by ability: red when certain, amber from 80%, nothing below', () => {
  const ep = warn('earthpower', [LATIOS, SNEASLER]);
  assert.deepStrictEqual(ep.move, { level: 'partial', notes: ['Contra Latios: Levitate, inmune a Tierra'] });
  assert.deepStrictEqual(ep.targets, { 1: { level: 'red', notes: ['Levitate: inmune a Tierra'] }, 2: null });
  const heat = (abilities) => warn('overheat', [foe('Heatran', ['Steel'], { abilities })]).move;
  assert.strictEqual(level(heat(sure('Flash Fire'))), 'red');
  assert.deepStrictEqual(heat(maybe('Flash Fire', 0.92)), { level: 'amber', notes: ['Flash Fire 92%: inmune a Fuego'] });
  assert.strictEqual(heat(maybe('Flash Fire', 0.79)), null);
  for (const [id, ability] of [
    ['thunderbolt', 'Lightning Rod'], ['thunderbolt', 'Volt Absorb'], ['surf', 'Storm Drain'], ['surf', 'Water Absorb'], ['energyball', 'Sap Sipper'],
  ]) assert.strictEqual(level(warn(id, [foe('A', ['Normal'], { abilities: sure(ability) })]).move), 'red', ability);
  assert.strictEqual(warn('earthpower', [LATIOS], { me: { ability: 'Mold Breaker' } }).move, null);
});

test('a Lightning Rod draws in the attack aimed at its partner', () => {
  const w = warn('thunderbolt', [foe('A', ['Water']), foe('Rod', ['Normal'], { abilities: sure('Lightning Rod') })]);
  assert.deepStrictEqual(w.targets[1].notes, ['Lightning Rod de Rod: absorbe el ataque']);
  assert.strictEqual(level(w.move), 'red');
});

test('Rage Powder against Grass, Overcoat and goggles', () => {
  const grass = foe('G', ['Grass']);
  assert.strictEqual(level(warn('ragepowder', [grass, SNEASLER]).move), 'partial');
  assert.strictEqual(level(warn('ragepowder', [grass, foe('O', ['Steel'], { abilities: sure('Overcoat') })]).move), 'red');
  assert.deepStrictEqual(warn('ragepowder', [foe('O', ['Steel'], { abilities: maybe('Overcoat', 0.9) })]).move.level, 'amber');
  assert.strictEqual(warn('ragepowder', [SNEASLER]).move, null);
});

test('Rage Powder with an area attack likely on a rival, from the panel threshold', () => {
  const sylveon = (p, confirmed) => foe('Sylveon', ['Fairy'], { moves: [{ id: 'hypervoice', name: 'Hyper Voice', p, confirmed, target: 'allAdjacentFoes', category: 'Special' }] });
  assert.deepStrictEqual(warn('ragepowder', [sylveon(0.3, false)]).move, { level: 'amber', notes: ['Área de Sylveon: Hyper Voice probable (30%)'] });
  assert.deepStrictEqual(warn('ragepowder', [sylveon(1, true)]).move.notes, ['Área de Sylveon: Hyper Voice']);
  assert.strictEqual(warn('ragepowder', [sylveon(0.29, false)]).move, null);
});

test('Will-O-Wisp against Fire, Flash Fire or a Pokémon with a status', () => {
  assert.deepStrictEqual(warn('willowisp', [foe('F', ['Fire'])]).move.notes, ['Fuego: no se quema']);
  assert.deepStrictEqual(warn('willowisp', [foe('S', ['Water'], { status: 'par' })]).move.notes, ['Ya tiene estado (PAR)']);
  assert.strictEqual(level(warn('willowisp', [foe('S', ['Steel'], { abilities: sure('Flash Fire') })]).move), 'red');
});

test('Choice lock names the move it is locked in', () => {
  const me = { item: 'choicespecs', lastMove: 'Heat Wave' };
  assert.deepStrictEqual(warn('earthpower', [SNEASLER], { me, moveExtra: { disabled: true } }).move, { level: 'red', notes: ['Choice: bloqueado en Heat Wave'] });
  assert.strictEqual(warn('heatwave', [SNEASLER], { me }).move, null);
  assert.strictEqual(warn('earthpower', [SNEASLER], { me: { ...me, item: 'leftovers' }, moveExtra: { disabled: true } }).move, null);
});

test('setup while burned and in front of Unaware', () => {
  assert.deepStrictEqual(warn('dragondance', [SNEASLER], { me: { status: 'brn' } }).move, { level: 'amber', notes: ['Quemadura: tus ataques físicos hacen la mitad de daño'] });
  assert.strictEqual(warn('nastyplot', [SNEASLER], { me: { status: 'brn' } }).move, null);
  assert.strictEqual(warn('dragondance', [SNEASLER], { me: { status: 'brn', ability: 'Guts' } }).move, null);
  const clefable = (abilities) => warn('nastyplot', [foe('Clefable', ['Fairy'], { abilities })]).move;
  assert.deepStrictEqual(clefable(sure('Unaware')), { level: 'amber', notes: ['Unaware: Clefable ignora tus mejoras'] });
  assert.deepStrictEqual(clefable(maybe('Unaware', 0.8)).notes, ['Unaware 80%: Clefable ignora tus mejoras']);
  assert.strictEqual(clefable(maybe('Unaware', 0.7)), null);
});

test('an attack both rivals resist', () => {
  const heatran = foe('Heatran', ['Steel']);
  assert.deepStrictEqual(warn('flashcannon', [heatran, foe('W', ['Water', 'Steel'])]).move, { level: 'amber', notes: ['Resistido por los dos rivales'] });
  assert.strictEqual(level(warn('flashcannon', [heatran, heatran]).move), 'amber');
  assert.strictEqual(warn('flashcannon', [heatran, SNEASLER]).move, null);
  assert.strictEqual(warn('flashcannon', [heatran]).move, null);
});

test('an area attack that hits my weak ally', () => {
  const heatran = { name: 'Heatran', types: ['Fire', 'Steel'], ability: 'flashfire', item: '' };
  assert.deepStrictEqual(warn('earthquake', [SNEASLER], { ally: heatran }).move, { level: 'amber', notes: ['Golpea a Heatran x4'] });
  assert.strictEqual(warn('heatwave', [SNEASLER], { ally: { name: 'G', types: ['Grass'], ability: '', item: '' } }).move, null);
  for (const safe of [{ ability: 'telepathy' }, { item: 'airballoon' }]) {
    assert.strictEqual(warn('earthquake', [SNEASLER], { ally: { ...heatran, ...safe } }).move, null);
  }
});

test('Protect right after one that worked', () => {
  assert.strictEqual(level(warn('protect', [SNEASLER], { me: { protectedTurn: 4 } }).move), 'amber');
  assert.strictEqual(warn('protect', [SNEASLER], { me: { protectedTurn: 3 } }).move, null);
  assert.strictEqual(warn('protect', [SNEASLER]).move, null);
});

test('a likely redirector marks single target attacks on its partner', () => {
  const fm = (p, confirmed, id = 'followme') => foe('Indeedee-F', ['Psychic', 'Normal'], { moves: [{ id, name: id, p, confirmed, target: 'self', category: 'Status' }] });
  const syl = foe('Sylveon', ['Fairy']);
  const w = warn('flashcannon', [syl, fm(0.99, false)]);
  assert.deepStrictEqual(w.targets, { 1: { level: 'amber', notes: ['Follow Me probable (99%): el ataque irá a Indeedee-F'] }, 2: null });
  assert.deepStrictEqual(warn('flashcannon', [syl, fm(1, true)]).targets[1].notes, ['Follow Me: el ataque irá a Indeedee-F']);
  assert.strictEqual(warn('flashcannon', [syl, fm(0.29, false)]).move, null);
  assert.strictEqual(warn('heatwave', [syl, fm(1, true)]).move, null);
  assert.strictEqual(warn('earthquake', [syl, fm(1, true)]).move, null);
  // Rage Powder does not move a Grass attacker, Follow Me does
  assert.strictEqual(warn('flashcannon', [syl, fm(1, true, 'ragepowder')], { me: { types: ['Grass'] } }).move, null);
  assert.strictEqual(level(warn('flashcannon', [syl, fm(1, true)], { me: { types: ['Grass'] } }).move), 'amber');
});

test('amber marks can be turned off, red ones stay', () => {
  assert.strictEqual(warn('dragondance', [SNEASLER], { me: { status: 'brn' }, showAmber: false }).move, null);
  assert.strictEqual(level(warn('earthpower', [LATIOS, SNEASLER], { showAmber: false }).move), 'partial');
});

const EQ = { name: 'Earthquake' };
const TANTRUM = { id: 'stompingtantrum', name: 'Stomping Tantrum', type: 'Ground', category: 'Physical', target: 'normal', basePower: 75, disabled: false };
const quake = (foes, extra = {}) => warn('earthquake', foes, { terrain: 'grassyterrain', moveExtra: EQ, ...extra, me: { moves: [TANTRUM], ...extra.me } });

test('Earthquake under Grassy Terrain names the attack that does more', () => {
  const both = quake([SNEASLER, foe('Heatran', ['Steel'])]);
  const text = 'Grassy Terrain reduce a la mitad Earthquake; Stomping Tantrum hace más';
  assert.deepStrictEqual(both.move, { level: 'amber', notes: [text] });
  assert.deepStrictEqual(both.targets[2], { level: 'amber', notes: [text] });
  const only = ['Grassy Terrain reduce a la mitad Earthquake'];
  // not mine, or locked out by Choice: it is not suggested
  assert.deepStrictEqual(quake([SNEASLER], { me: { moves: [] } }).move.notes, only);
  assert.deepStrictEqual(quake([SNEASLER], { me: { moves: [{ ...TANTRUM, disabled: true }] } }).move.notes, only);
  // against a single target without partner 100 halved is 50; a weaker attack does not do more
  assert.deepStrictEqual(quake([SNEASLER], { me: { moves: [{ ...TANTRUM, basePower: 45 }] } }).move.notes, only);
  assert.match(quake([SNEASLER, INDEEDEE], { me: { moves: [{ ...TANTRUM, basePower: 45 }] } }).move.notes[0], /hace más$/);
  assert.match(warn('earthquake', [SNEASLER], { terrain: 'grassyterrain', moveExtra: { id: 'bulldoze', name: 'Bulldoze', basePower: 60 } }).move.notes[0], /a la mitad Bulldoze$/);
});

test('Grassy Terrain only halves it on the ground', () => {
  assert.strictEqual(warn('earthquake', [SNEASLER], { terrain: 'psychicterrain' }).move, null);
  assert.strictEqual(quake([SNEASLER], { showAmber: false }).move, null);
  assert.strictEqual(warn('earthpower', [SNEASLER], { terrain: 'grassyterrain' }).move, null);
  const w = quake([SNEASLER, LATIOS]);
  assert.strictEqual(w.targets[2].level, 'red');
  assert.ok(w.move.notes.includes('Contra Sneasler: Grassy Terrain reduce a la mitad Earthquake; Stomping Tantrum hace más'));
  assert.deepStrictEqual(quake([foe('B', ['Normal'], { item: 'Air Balloon' })], { me: { moves: [] } }).move, null);
  assert.match(quake([foe('X', ['Normal'], { abilities: maybe('Levitate', 0.1) })]).move.notes[0], /\(en el suelo 90%\)$/);
  assert.strictEqual(quake([foe('X', ['Normal'], { abilities: maybe('Levitate', 0.5) })]).move, null);
});

test('Fire in the rain and Water in the sun', () => {
  const notes = (id, weather, extra) => (warn(id, [SNEASLER], { weather, ...extra }).move || { notes: [] }).notes;
  assert.deepStrictEqual(notes('heatwave', 'raindance'), ['La lluvia reduce a la mitad el Fuego']);
  assert.deepStrictEqual(notes('surf', 'sunnyday'), ['El sol reduce a la mitad el Agua']);
  for (const [id, w] of [['heatwave', 'sunnyday'], ['surf', 'raindance'], ['heatwave', null], ['willowisp', 'raindance'], ['earthpower', 'raindance']]) assert.deepStrictEqual(notes(id, w), [], id + w);
  // Hydro Steam is Water and the sun helps it; the type is the effective one
  assert.deepStrictEqual(notes('surf', 'sunnyday', { moveExtra: { id: 'hydrosteam' } }), []);
  assert.deepStrictEqual(notes('energyball', 'sunnyday', { moveExtra: { type: 'Water' } }), ['El sol reduce a la mitad el Agua']);
  assert.deepStrictEqual(notes('heatwave', 'raindance', { me: { ability: 'megasol' } }), []);
  assert.deepStrictEqual(notes('heatwave', 'raindance', { showAmber: false }), []);
  const w = warn('heatwave', [SNEASLER, foe('U', ['Normal'], { item: 'Utility Umbrella' })], { weather: 'raindance' });
  assert.deepStrictEqual(w.move.notes, ['Contra Sneasler: La lluvia reduce a la mitad el Fuego']);
  assert.strictEqual(w.targets[2], null);
});

test('setup when some rival takes 25% or less of my best attack', () => {
  const heatran = foe('Heatran', ['Steel']);
  const at = (max, id = 'dragondance', extra = {}) => warn(id, [SNEASLER, heatran], { reach: [{ name: 'Sneasler', max }, { name: 'Heatran', max: 18.2 }], ...extra }).move;
  assert.deepStrictEqual(at(25), { level: 'amber', notes: ['Tu mejor ataque hace como máximo 25% a Sneasler y 18% a Heatran'] });
  assert.deepStrictEqual(at(25.1).notes, ['Tu mejor ataque hace como máximo 18% a Heatran']);
  assert.strictEqual(at(90, 'dragondance', { reach: [{ name: 'Sneasler', max: 90 }, { name: 'Heatran', max: 25.1 }] }), null);
  assert.match(at(10, 'nastyplot').notes[0], /10% a Sneasler y 18% a Heatran$/);
  assert.strictEqual(at(10, 'protect'), null);
  assert.strictEqual(at(10, 'dragonclaw'), null);
  assert.strictEqual(at(10, 'dragondance', { showAmber: false }), null);
  // defensive setup is not judged by damage, and a missing number says nothing
  assert.strictEqual(at(10, 'dragondance', { moveExtra: { id: 'irondefense' } }), null);
  assert.strictEqual(at(10, 'dragondance', { reach: null }), null);
  assert.strictEqual(at(10, 'dragondance', { reach: [{ name: 'Sneasler', max: 1 }] }), null);
});
