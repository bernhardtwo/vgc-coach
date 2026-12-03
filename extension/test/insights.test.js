'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { VGC } = require('./helpers.js');
require('../vendor/smogon-calc.js');
require('../content/insight-view.js');

const calc = globalThis.SmogonCalc;
const e = VGC.engine(calc);
const USAGE = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/usage.json'), 'utf8')).species;
const TARGET = { electroshot: 'normal', heatwave: 'allAdjacentFoes', earthquake: 'allAdjacent', rockslide: 'allAdjacentFoes', protect: 'self', tailwind: 'allySide' };
const ACC = { heatwave: 90, hurricane: 70, dracometeor: 90, rockslide: 90, protect: true };
const mv = (id, extra) => ({ id, name: id, target: TARGET[id] || 'normal', accuracy: ACC[id] || 100, disabled: false, ...extra });

function mine(species, item, ability, nature, sp, moves, extra) {
  const base = e.speciesOf(species);
  const stats = VGC.statsOf(base.baseStats, sp, nature);
  return { slot: 0, name: species, species, types: [...base.types], item, ability, stats, hp: stats.hp, boosts: {}, status: '', moves: moves.map((m) => (typeof m === 'string' ? mv(m) : m)), ...extra };
}
const TEAM = {
  charizard: (x) => mine('Charizard', 'charizarditey', 'blaze', 'Timid', { hp: 2, spa: 32, spe: 32 }, ['heatwave', 'weatherball', 'hurricane', 'protect'], x),
  pelipper: (x) => mine('Pelipper', 'focussash', 'drizzle', 'Modest', { hp: 32, spa: 32, spe: 2 }, ['weatherball', 'hurricane', 'tailwind'], x),
  tyranitar: (x) => mine('Tyranitar', 'sitrusberry', 'sandstream', 'Adamant', { hp: 32, atk: 32, spd: 2 }, ['rockslide', 'crunch', 'lowkick', 'protect'], x),
  garchomp: (x) => mine('Garchomp', 'choicescarf', 'roughskin', 'Jolly', { hp: 2, atk: 32, spe: 32 }, ['earthquake', 'stompingtantrum', 'dragonclaw', 'rockslide'], x),
  archaludon: (x) => mine('Archaludon', 'assaultvest', 'stamina', 'Modest', { hp: 32, spa: 32, spd: 2 }, ['electroshot', 'thunderbolt', 'dracometeor', 'flashcannon'], x),
  incineroar: (x) => mine('Incineroar', 'leftovers', 'intimidate', 'Careful', { hp: 32, def: 16, spd: 18 }, ['fakeout', 'darkestlariat'], x),
};

// one exact spread unless told otherwise
function foe(name, extra) {
  return {
    loc: 1, name, forme: name, hpPct: 100, boosts: {}, status: '', abilities: [], items: [], spreads: [{ nature: 'Serious', sp: { hp: 32 }, p: 1 }], moves: [],
    source: 'usage', acted: true, inside: false, fakeout: 0, ...extra,
  };
}
function usageFoe(name, extra) {
  const u = USAGE[VGC.toID(name)];
  const rows = (list) => list.map((r) => ({ id: r.name, p: r.pct / 100 }));
  const moves = rows(u.moves);
  return foe(name, {
    items: rows(u.items), abilities: rows(u.abilities), spreads: u.spreads.map((s) => ({ nature: s.nature, sp: s.sp, p: s.pct / 100 })), moves,
    fakeout: (moves.find((m) => m.id === 'fakeout') || { p: 0 }).p, acted: false, ...extra,
  });
}
const run = (my, foes, extra) => VGC.insights({ mine: my, foes, weather: '', terrain: '', terrainTurns: 0, screens: { mine: {}, foe: {} }, threshold: 0.3, turn: 1, ...extra }, calc);
const moveOf = (out, id, n = 0) => out.slots[n].moves.find((m) => m.id === id);
const only = (my, f, id, extra) => moveOf(run([my], [f], extra), id).targets[0];
const near = (a, b, by = 0.6) => assert.ok(Math.abs(a - b) <= by, `${a} vs ${b}`);

test('Weather Ball: Fire in sun, Water in rain, Rock in sand, Normal without weather', () => {
  const cases = { sunnyday: 'Fire', raindance: 'Water', sandstorm: 'Rock', '': 'Normal' };
  for (const [weather, type] of Object.entries(cases)) assert.strictEqual(VGC.moveType('weatherball', 'Normal', { weather }).type, type);
  // the damage follows: Incineroar resists Fire, is weak to Water and Rock
  const hit = (weather) => only(TEAM.pelipper(), foe('Incineroar'), 'weatherball', { weather }).exp;
  assert.ok(hit('raindance') > hit('sandstorm') && hit('sandstorm') > hit('sunnyday'));
});

test('a marked Mega brings its weather and its types', () => {
  const f = foe('Rillaboom');
  const plain = only(TEAM.charizard(), f, 'weatherball').exp;
  const mega = only(TEAM.charizard({ mega: true }), f, 'weatherball').exp;
  assert.ok(mega > plain * 3, `${plain} ${mega}`);
});

test('Flying Press on a Grass and Fighting, Freeze-Dry on Pelipper x4', () => {
  const e2 = VGC.engine(calc);
  const press = VGC.effectiveness('flyingpress', 'Fighting', ['Grass', 'Fighting'], { grass: { Flying: 1 }, fighting: { Flying: 1 } });
  assert.strictEqual(press, 4);
  assert.deepStrictEqual(VGC.moveTypes('flyingpress', 'Fighting'), ['Fighting', 'Flying']);
  const hawlucha = mine('Hawlucha', '', 'limber', 'Adamant', { atk: 32 }, ['flyingpress', 'closecombat']);
  const breloom = foe('Breloom');
  assert.ok(only(hawlucha, breloom, 'flyingpress').exp > 2.5 * only(hawlucha, breloom, 'closecombat').exp);
  const tales = mine('Ninetales-Alola', '', 'snowwarning', 'Timid', { spa: 32 }, ['freezedry']);
  const pelipper = { ...TEAM.pelipper(), forme: 'Pelipper' };
  const dry = e2.rolls({ ...tales, forme: 'Ninetales-Alola' }, pelipper, 'freezedry');
  const neutral = e2.rolls({ ...tales, forme: 'Ninetales-Alola' }, { ...pelipper, types: ['Normal'] }, 'freezedry');
  near(dry[0] / neutral[0], 4, 0.1);
  assert.strictEqual(VGC.effectNote('Freeze-Dry'), 'x2 contra Agua');
});

test('area reduction with two targets and not with one', () => {
  const two = run([TEAM.charizard()], [foe('Rillaboom'), foe('Incineroar', { loc: 2 })]);
  const one = run([TEAM.charizard()], [foe('Rillaboom')]);
  near(moveOf(two, 'heatwave').targets[0].exp / moveOf(one, 'heatwave').targets[0].exp, 0.75, 0.02);
  // my ally counts for Earthquake
  const withAlly = run([TEAM.garchomp(), TEAM.archaludon({ slot: 1 })], [foe('Incineroar')]);
  const alone = run([TEAM.garchomp()], [foe('Incineroar')]);
  near(moveOf(withAlly, 'earthquake').targets[0].exp / moveOf(alone, 'earthquake').targets[0].exp, 0.75, 0.02);
});

test('stages: Commander +2 on the rival and Intimidate -1 on mine', () => {
  const thunder = (boosts) => only(TEAM.archaludon(), foe('Dondozo', { boosts }), 'thunderbolt');
  near(thunder({ spd: 2 }).exp / thunder({}).exp, 0.5, 0.02);
  const n = (t) => VGC.hitsToKO(t.ko).n;
  assert.ok(n(thunder({ spd: 2 })) > n(thunder({})));
  const tantrum = (boosts) => only(TEAM.garchomp({ boosts }), usageFoe('Incineroar'), 'stompingtantrum');
  near(tantrum({ atk: -1 }).exp / tantrum({}).exp, 0.667, 0.02);
  assert.ok(tantrum({}).ko[1] > 0.95 && tantrum({ atk: -1 }).ko[1] < 0.5);
});

test('the KO chance is the share of rolls, over every weighted spread', () => {
  const at = (spreads) => only(TEAM.archaludon(), foe('Sneasler', { spreads }), 'dracometeor').ko[0];
  const frail = { nature: 'Serious', sp: {}, p: 1 };
  const bulky = { nature: 'Calm', sp: { hp: 32, spd: 32 }, p: 1 };
  const [a, b] = [at([frail]), at([bulky])];
  assert.ok(a > b);
  near(at([{ ...frail, p: 0.75 }, { ...bulky, p: 0.25 }]), 0.75 * a + 0.25 * b, 1e-9);
  const rows = e.rolls({ ...TEAM.archaludon(), forme: 'Archaludon' }, { forme: 'Sneasler', types: ['Fighting', 'Poison'], stats: VGC.statsOf(e.speciesOf('Sneasler').baseStats, {}, 'Serious') }, 'dracometeor', { hp: 155 });
  near(a, rows.filter((d) => d >= 155).length / 16, 1e-9);
});

test('the current HP is the one that counts', () => {
  const at = (hpPct) => only(TEAM.archaludon(), foe('Incineroar', { hpPct }), 'dracometeor');
  near(at(50).exp / at(100).exp, 2, 0.05);
  assert.strictEqual(VGC.hitsToKO(at(30).ko).n, 1);
});

test('my own drops count from the second hit', () => {
  const t = only(TEAM.archaludon(), usageFoe('Incineroar', { items: [] }), 'dracometeor');
  assert.ok(t.ko[1] < 0.3, `${t.ko}`); // twice the first hit would be a 2HKO in 98%
  assert.ok(2 * t.lo > 100 && t.ko[2] > 0.8);
});

test('Electro Shot: charges out of rain, does not in it, and is not counted twice on release', () => {
  const dry = run([TEAM.archaludon()], [foe('Incineroar')]);
  assert.deepStrictEqual([moveOf(dry, 'electroshot').charge, moveOf(dry, 'electroshot').usable, moveOf(dry, 'electroshot').rank], [true, false, undefined]);
  const wet = moveOf(run([TEAM.archaludon()], [foe('Incineroar')], { weather: 'raindance' }), 'electroshot');
  assert.strictEqual(wet.usable, true);
  const release = moveOf(run([TEAM.archaludon({ preparing: 'electroshot', boosts: { spa: 1 } })], [foe('Incineroar')]), 'electroshot');
  assert.strictEqual(release.usable, true);
  near(release.targets[0].exp, wet.targets[0].exp, 1e-9);
  assert.strictEqual(moveOf(run([TEAM.archaludon({ item: 'powerherb' })], [foe('Incineroar')]), 'electroshot').charge, false);
});

test('screens, burn and Friend Guard', () => {
  const tantrum = (my, f, extra) => only(TEAM.garchomp(my), f, 'stompingtantrum', extra).exp;
  const plain = tantrum({}, foe('Incineroar'));
  near(tantrum({}, foe('Incineroar'), { screens: { mine: {}, foe: { reflect: true } } }) / plain, 0.667, 0.02);
  near(tantrum({}, foe('Incineroar'), { screens: { mine: {}, foe: { lightscreen: true } } }) / plain, 1, 0.001);
  near(tantrum({ status: 'brn' }, foe('Incineroar')) / plain, 0.5, 0.02);
  const guarded = run([TEAM.garchomp()], [foe('Incineroar'), foe('Indeedee-F', { loc: 2, friendGuard: true })]);
  near(moveOf(guarded, 'stompingtantrum').targets[0].exp / plain, 0.75, 0.02);
});

test('Follow Me moves the recommendation to the redirector', () => {
  const pair = (followme) => [foe('Sylveon', { loc: 1 }), foe('Indeedee-F', { loc: 2, followme })];
  const sure = run([TEAM.archaludon()], pair(1));
  const flash = moveOf(sure, 'flashcannon');
  assert.strictEqual(flash.targets[0].redirect, 'Indeedee-F');
  assert.deepStrictEqual(flash.options.map((o) => o.loc), [2]);
  assert.strictEqual(moveOf(run([TEAM.archaludon()], pair(0.5)), 'flashcannon').best.loc, 1);
  // area attacks are not redirected
  assert.ok(moveOf(run([TEAM.garchomp()], pair(1)), 'rockslide').targets.every((t) => !t.redirect));
  // powder does not move a Grass type
  const grass = mine('Rillaboom', '', 'overgrow', 'Adamant', { atk: 32 }, ['woodhammer']);
  assert.ok(moveOf(run([grass], [foe('Sylveon'), foe('Sinistcha', { loc: 2, ragepowder: 1 })]), 'woodhammer').targets.every((t) => !t.redirect));
});

test('immune, disabled, blocked and hidden targets are not recommended', () => {
  const out = run([TEAM.archaludon()], [foe('Sylveon'), foe('Incineroar', { loc: 2 })]);
  const draco = moveOf(out, 'dracometeor');
  assert.strictEqual(draco.targets[0].state, 'immune');
  assert.strictEqual(draco.best.loc, 2);
  const choice = run([TEAM.garchomp({ moves: [mv('dragonclaw'), mv('stompingtantrum', { disabled: true })] })], [foe('Incineroar')]);
  assert.deepStrictEqual([moveOf(choice, 'stompingtantrum').rank, moveOf(choice, 'dragonclaw').star], [undefined, true]);
  const blocked = run([TEAM.garchomp({ moves: [mv('dragonclaw', { blocked: [1] })] })], [foe('Incineroar')]);
  assert.deepStrictEqual([moveOf(blocked, 'dragonclaw').targets[0].state, moveOf(blocked, 'dragonclaw').best], ['blocked', null]);
  const commander = run([TEAM.archaludon()], [foe('Dondozo'), foe('Tatsugiri', { loc: 2, inside: true })]);
  assert.strictEqual(moveOf(commander, 'dracometeor').targets[1].state, 'inside');
  assert.ok(!moveOf(run([TEAM.charizard()], [foe('Rillaboom')]), 'protect'));
});

test('an area attack pays for what it does to my ally', () => {
  const foes = [foe('Incineroar'), foe('Rillaboom', { loc: 2 })];
  const next = run([TEAM.garchomp(), TEAM.archaludon({ slot: 1 })], foes);
  const flying = run([TEAM.garchomp(), TEAM.charizard({ slot: 1 })], foes);
  const [hit, safe] = [moveOf(next, 'earthquake'), moveOf(flying, 'earthquake')];
  assert.strictEqual(safe.ally, null);
  assert.strictEqual(hit.ally.name, 'Archaludon');
  near(safe.best.d - hit.best.d, hit.ally.exp, 0.01);
});

test('order: KO chance times accuracy, then damage', () => {
  const out = run([TEAM.charizard({ mega: true })], [usageFoe('Incineroar'), usageFoe('Rillaboom', { loc: 2 })], { weather: 'sunnyday' });
  assert.strictEqual(moveOf(out, 'weatherball').star, true);
  assert.strictEqual(moveOf(out, 'weatherball').best.loc, 2);
  const hurricane = moveOf(out, 'hurricane');
  assert.strictEqual(hurricane.targets[1].acc, 50);
  assert.ok(hurricane.targets[1].ko[0] > 0.9 && hurricane.rank === 3);
  assert.strictEqual(VGC.accuracyOf(mv('hurricane'), {}, {}, 'Rain'), 100);
});

test('without public spreads the range goes from the bulkiest to the frailest', () => {
  const none = (extra) => only(TEAM.archaludon(), foe('Tatsugiri', { spreads: [], abilities: [{ id: 'commander', p: 1 }], ...extra }), 'dracometeor');
  const t = none();
  assert.ok(t.lo > 100 && t.hi > 2 * t.lo && t.ko[0] === 1 && t.best[0] === 1);
  const d = only(TEAM.archaludon(), foe('Dondozo', { spreads: [], abilities: [{ id: 'unaware', p: 0.4 }, { id: 'oblivious', p: 0.6 }] }), 'electroshot', { weather: 'raindance' });
  assert.deepStrictEqual([d.ko[0], d.best[0]], [0, 1]);
});

test('Focus Sash and Sturdy hold one hit at full HP only', () => {
  const at = (extra) => only(TEAM.archaludon(), foe('Tatsugiri', extra), 'dracometeor').ko;
  assert.strictEqual(at({})[0], 1);
  assert.deepStrictEqual(at({ items: [{ id: 'focussash', p: 1 }] }).slice(0, 2), [0, 1]);
  assert.strictEqual(at({ items: [{ id: 'focussash', p: 1 }], hpPct: 99 })[0], 1);
});

test('Leftovers between hits: Dondozo lives longer only when the item is certain or very likely', () => {
  const bulky = [{ nature: 'Calm', sp: { hp: 32, spd: 32 }, p: 1 }];
  const at = (p) => only(TEAM.archaludon(), foe('Dondozo', { spreads: bulky, boosts: { spd: 1 }, items: p ? [{ id: 'leftovers', p }, { id: 'lumberry', p: 1 - p }] : [] }), 'thunderbolt').ko;
  const [plain, sure, likely, unsure] = [at(0), at(1), at(0.8), at(0.6)];
  assert.ok(plain[3] > sure[3] && plain[3] > likely[3], `${plain} ${sure}`);
  near(likely[3], 0.8 * sure[3] + 0.2 * plain[3], 1e-9);
  unsure.forEach((k, n) => near(k, plain[n], 1e-9));
  const hits = (heal) => VGC.koChances(257, Array(4).fill(Array(16).fill(86)), { heal: { max: 257, ...heal } });
  assert.deepStrictEqual(hits({}), [0, 0, 1, 1]);
  assert.deepStrictEqual(hits({ leftovers: true }), [0, 0, 0, 1]);
});

test('Sitrus Berry heals once below half; Grassy Terrain while it lasts', () => {
  const hits = (d, heal) => VGC.koChances(200, Array(4).fill(Array(16).fill(d)), { heal: { max: 200, ...heal } });
  assert.deepStrictEqual(hits(100, {}), [0, 1, 1, 1]);
  assert.deepStrictEqual(hits(100, { sitrus: true }), [0, 0, 1, 1]);
  assert.deepStrictEqual(hits(90, { sitrus: true }), [0, 0, 1, 1]);
  // 12 a turn: 100 -> 112 -> 12 + 12 -> down on the third
  assert.deepStrictEqual(hits(100, { grassy: 5 }), [0, 0, 1, 1]);
  assert.deepStrictEqual(hits(70, { grassy: 1 }), [0, 0, 0, 1]);
  const f = { items: [], hpPct: 100 };
  const on = (name, terrainTurns) => only(TEAM.archaludon(), foe(name, f), 'thunderbolt', { terrain: 'grassyterrain', terrainTurns }).ko;
  assert.notDeepStrictEqual(on('Incineroar', 5), on('Incineroar', 0));
  assert.deepStrictEqual(on('Pelipper', 5), on('Pelipper', 0)); // not on the ground
});

const FO = { acted: false };
const pair = (extra = {}) => [usageFoe('Incineroar', { ...FO, ...extra }), usageFoe('Rillaboom', { loc: 2, ...FO, ...extra })];
const two = (a = 'charizard', b = 'garchomp', x = {}, y = {}) => [TEAM[a](x), TEAM[b]({ slot: 1, ...y })];
const flinch = (my, foes, extra) => run(my, foes, extra).fakeOut;

test('Fake Out on T1 goes for my biggest threat, with the reason', () => {
  const fo = flinch(two('charizard', 'garchomp', { mega: true }), pair(), { weather: 'sunnyday' });
  assert.deepStrictEqual([fo.name, fo.threat.foe, fo.protect.id], ['Charizard', 'Rillaboom', 'protect']);
  assert.ok(fo.threat.ko > 0.9);
  const grassy = flinch(two('tyranitar', 'incineroar', { boosts: { atk: -1 } }), pair({ boosts: { atk: -1 } }), { terrain: 'grassyterrain', terrainTurns: 4 });
  assert.deepStrictEqual([grassy.name, grassy.falls.move, grassy.falls.foe], ['Tyranitar', 'Wood Hammer', 'Rillaboom']);
  near(grassy.falls.p, 0.58, 0.03);
});

test('Fake Out again after coming back, never after another move', () => {
  assert.ok(flinch(two(), pair({ acted: false })));
  assert.strictEqual(flinch(two(), pair({ acted: true })), null);
  assert.strictEqual(flinch(two(), [foe('Sylveon', { acted: false })]), null);
  assert.strictEqual(flinch(two(), [usageFoe('Grimmsnarl', { acted: false })]), null); // 4.7%, below the threshold
});

test('Fake Out does not count on Ghost, Inner Focus, Covert Cloak or under Psychic Terrain', () => {
  const one = (x, foes = pair(), extra) => flinch([TEAM.garchomp(x)], foes, extra);
  assert.ok(one({}));
  assert.strictEqual(one({ types: ['Ghost'] }), null);
  assert.strictEqual(one({ ability: 'innerfocus' }), null);
  assert.strictEqual(one({ ability: 'shielddust' }), null);
  assert.strictEqual(one({ item: 'covertcloak' }), null);
  assert.strictEqual(one({}, pair(), { terrain: 'psychicterrain' }), null);
  assert.ok(flinch([TEAM.charizard()], pair(), { terrain: 'psychicterrain' })); // not on the ground
  assert.strictEqual(flinch(two('charizard', 'garchomp', {}, { ability: 'armortail' }), pair()), null);
  const scrappy = [foe('Kangaskhan-Mega', { acted: false, fakeout: 1, abilities: [{ id: 'scrappy', p: 1 }] })];
  assert.ok(one({ types: ['Ghost'] }, scrappy));
});

test('Fake Out on one without Protect suggests no move', () => {
  const fo = flinch(two('archaludon', 'garchomp', {}, { boosts: { atk: -1 } }), pair());
  assert.deepStrictEqual([fo.name, fo.protect], ['Archaludon', null]);
});
