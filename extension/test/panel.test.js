'use strict';
// End to end in a DOM: socket frame -> hook -> state -> panel -> save.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { fixtureLines, rival2Lines, until, RIVAL2_REQUEST, ROOM } = require('./helpers.js');

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json')));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function page(lookup, { dex = true, stored = {} } = {}) {
  const writes = [];
  const dom = new JSDOM('<body></body>', { runScripts: 'outside-only', url: 'https://play.pokemonshowdown.com/' });
  const w = dom.window;
  const sent = [];
  w.eval(`window.WebSocket = class extends EventTarget { constructor(u, p) { super(); this.args = [u, p]; } };
    WebSocket.OPEN = 1;`);
  w.browser = {
    storage: { local: { get: async (k) => (k in stored ? { [k]: stored[k] } : {}), set: async (o) => void writes.push(o) } },
    runtime: {
      sendMessage: async (m) => {
        sent.push(m);
        if (m.type === 'advise') return w.advise ? w.advise(m) : null;
        return m.type === 'lookup' ? lookup : { saved: true, exported: true, count: 0 };
      },
    },
  };
  if (dex) {
    w.eval(`
      const toID = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
      const sp = (name, types, abilities, baseSpecies, forme, spe) => ({ name, types, abilities, baseSpecies: baseSpecies || name, forme: forme || '',
        spriteid: name.toLowerCase(), baseStats: { hp: 91, atk: 90, def: 106, spa: 130, spd: 106, spe: spe || 77 } });
      window.BattlePokedex = { heatran: sp('Heatran', ['Fire', 'Steel'], { 0: 'Flash Fire', H: 'Flame Body' }),
        latios: sp('Latios', ['Dragon', 'Psychic'], { 0: 'Levitate' }, 'Latios', '', 110),
        latiosmega: sp('Latios-Mega', ['Dragon', 'Psychic'], { 0: 'Levitate' }, 'Latios', 'Mega', 110),
        indeedeef: sp('Indeedee-F', ['Psychic', 'Normal'], { 0: 'Own Tempo', 1: 'Synchronize', H: 'Psychic Surge' }, 'Indeedee', 'F', 85),
        sneasler: sp('Sneasler', ['Fighting', 'Poison'], { 0: 'Pressure', 1: 'Unburden', H: 'Poison Touch' }, 'Sneasler', '', 120),
        incineroar: sp('Incineroar', ['Fire', 'Dark'], { 0: 'Blaze', H: 'Intimidate' }, 'Incineroar', '', 60),
        latias: sp('Latias', ['Dragon', 'Psychic'], { 0: 'Levitate' }),
        latiasmega: sp('Latias-Mega', ['Dragon', 'Psychic'], { 0: 'Levitate' }, 'Latias', 'Mega') };
      window.BattleAbilities = { flashfire: { name: 'Flash Fire', shortDesc: 'Immune to Fire.' }, levitate: { name: 'Levitate', shortDesc: 'Immune to Ground.' } };
      window.BattleMovedex = { heatwave: { name: 'Heat Wave', type: 'Fire', shortDesc: '10% burn' } };
      window.BattleItems = { airballoon: { name: 'Air Balloon', shortDesc: 'Floats.' } };
      window.BattleTypeChart = { ground: { damageTaken: { Ground: 0 } }, fire: { damageTaken: { Ground: 1 } }, steel: { damageTaken: { Ground: 1 } } };
      const g = (t) => ({ get: (n) => window[t][toID(n)] });
      window.Dex = { modid: 'gen9', species: g('BattlePokedex'), abilities: g('BattleAbilities'), moves: g('BattleMovedex'), items: g('BattleItems'),
        resourcePrefix: 'https://play.pokemonshowdown.com/',
        getPokemonIcon: (n) => n === 'Sneasler' ? 'background:transparent url(https://evil.example/x.png) no-repeat scroll -40px -30px'
          : 'background:transparent url(https://play.pokemonshowdown.com/sprites/pokemonicons-sheet.png?v22) no-repeat scroll -80px -120px',
        getSpriteData: (n) => ({ url: 'https://play.pokemonshowdown.com/sprites/ani/' + toID(n) + '.gif' }) };
    `);
  }
  for (const group of manifest.content_scripts) {
    for (const f of group.js) w.eval(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));
  }
  const socket = new w.WebSocket('wss://x', 'proto');
  const push = (room, lines) => {
    const ev = new w.Event('message');
    ev.data = 'a' + JSON.stringify([`>${room}\n${lines.join('\n')}`]);
    socket.dispatchEvent(ev);
  };
  const raw = (text) => {
    const ev = new w.Event('message');
    ev.data = 'a' + JSON.stringify([text]);
    socket.dispatchEvent(ev);
  };
  const text = () => {
    const host = w.document.getElementById('vgc-coach-panel');
    return host ? host.shadowRoot.querySelector('.panel').textContent : null;
  };
  const root = () => w.document.getElementById('vgc-coach-panel').shadowRoot;
  const row = (name) => [...root().querySelectorAll('.m')].find((m) => m.querySelector('.name').textContent === name);
  return { w, sent, writes, root, row, socket, push, raw, text };
}

const META = { note: 'Reg M-C (puente, aproximado para M-D)', month: '2026-11', cutoff: 1760 };
const LOOKUP = { meta: META, applies: true, usage: { rillaboom: { n: 671913, moves: [{ name: 'fakeout', pct: 99 }], items: [], abilities: [], natures: [], spreads: [] } }, history: {} };

test('the wrapped WebSocket keeps its arguments and statics', () => {
  const { w, socket } = page(LOOKUP);
  assert.deepStrictEqual([...socket.args], ['wss://x', 'proto']);
  assert.strictEqual(w.WebSocket.OPEN, 1);
  assert.ok(socket instanceof w.WebSocket);
  assert.strictEqual(w.__vgcFrames, undefined);
});

test('team preview paints the rival with sources and no invented data', async () => {
  const p = page(LOOKUP);
  const lines = fixtureLines();
  p.raw('|updateuser| bernhardtwo|1|101|{}');
  p.push(ROOM, lines.slice(0, lines.findIndex((l) => l.startsWith('|teampreview')) + 1));
  await wait(200);
  const t = p.text();
  for (const name of ['Heatran', 'Rillaboom', 'Latias', 'Sylveon', 'Milotic', 'Terrakion']) assert.ok(t.includes(name), name);
  assert.match(t, /rival1/);
  assert.match(p.row('Rillaboom').textContent, /fakeout.*99%/);
  assert.match(p.row('Rillaboom').textContent, /Fuente.*Smogon Reg M-C \(puente.*n=671913/);
  assert.match(p.row('Heatran').textContent, /Sin datos públicos/);
  assert.match(p.row('Heatran').textContent, /x4Tierra/);
  assert.match(p.row('Heatran').textContent, /Flash Fire o Flame Body/);
  assert.match(p.row('Latias').textContent, /✓ Levitate \(única\)/);
  assert.match(p.row('Heatran').querySelector('.alerts').textContent, /^87–141$/);
  assert.ok(!p.row('Heatran').open);
  assert.ok(!/Espectador/.test(t));
});

test('OTS, Mega and the end of the game', async () => {
  const p = page(LOOKUP);
  p.raw('|updateuser| bernhardtwo|1|101|{}');
  p.push(ROOM, fixtureLines());
  await wait(200);
  const t = p.text();
  assert.match(t, /Open Team Sheets/);
  assert.match(p.row('Heatran').textContent, /Heat WaveFuego✓/);
  assert.match(p.row('Rillaboom').textContent, /High Horsepower✓/);
  assert.match(p.row('Latias-Mega').textContent, /KO/);
  assert.ok(p.row('Rillaboom').open);
  const saves = p.sent.filter((m) => m.type === 'save');
  assert.strictEqual(saves.length, 1);
  assert.strictEqual(saves[0].record.me.rating.after, 1040);
});

test('spectating can flip sides and is not saved', async () => {
  const p = page(LOOKUP);
  p.push(ROOM, fixtureLines());
  await wait(200);
  assert.match(p.text(), /Espectador/);
  const root = p.w.document.getElementById('vgc-coach-panel').shadowRoot;
  [...root.querySelectorAll('button')].find((b) => /otro lado/.test(b.textContent)).click();
  await wait(200);
  assert.match(p.text(), /Sinistcha/);
  assert.ok(!p.sent.some((m) => m.type === 'save'));
});

test('without the client dex the panel still works', async () => {
  const p = page(LOOKUP, { dex: false });
  p.push(ROOM, fixtureLines());
  await wait(200);
  assert.match(p.text(), /Esperando el dex/);
  p.w.close();
});

test('leaving a room hides the panel', async () => {
  const p = page(LOOKUP);
  p.push(ROOM, fixtureLines());
  await wait(200);
  p.push(ROOM, ['|deinit|']);
  await wait(200);
  assert.strictEqual(p.text(), null);
});

const RIVAL2 = {
  meta: META,
  applies: true,
  usage: {
    indeedeef: {
      n: 10, items: [], abilities: [], natures: [],
      moves: [['followme', 99.6], ['helpinghand', 87.7], ['psychic', 86.3], ['trickroom', 53.6], ['protect', 48.4]].map(([name, pct]) => ({ name, pct })),
      spreads: [{ nature: 'Bold', sp: { hp: 32 }, pct: 60 }, { nature: 'Relaxed', sp: {}, pct: 35 }],
    },
  },
  history: {},
};

async function rival2(turn, opts) {
  const p = page(RIVAL2, opts);
  p.push(ROOM, [RIVAL2_REQUEST, ...until(rival2Lines(), turn)]);
  await wait(250);
  return p;
}

test('T5: banner, speed against my actives and badges', async () => {
  const p = await rival2(5);
  assert.match(p.root().querySelector('.bn.terrain').textContent, /Psychic Terrain 3 turnos.*Sin prioridad/);
  const alerts = p.row('Indeedee-F').querySelector('.alerts');
  assert.match(alerts.textContent, /^94–105/);
  assert.deepStrictEqual([...alerts.querySelectorAll('.vs')].map((v) => v.title), ['actúa antes que Incineroar (80)', 'actúa después que Heatran (121)']);
  assert.match(alerts.textContent, /Redir\. 100%.*TR 5\d%/);
  const heatran = [...p.row('Heatran').querySelectorAll('.vs')].map((v) => v.className);
  assert.deepStrictEqual(heatran, ['vs before', 'vs unknown']);
  const fake = [...p.row('Sneasler').querySelectorAll('.badge')].find((b) => /Fake Out/.test(b.textContent));
  assert.ok(fake.classList.contains('blocked'));
  assert.match(p.row('Virizion').textContent, /no vino/);
  const order = [...p.root().querySelectorAll('.m .name')].map((n) => n.textContent);
  assert.deepStrictEqual(order, ['Indeedee-F', 'Heatran', 'Latios-Mega', 'Sneasler', 'Virizion', 'Hatterene']);
});

test('T9: Tailwind doubles the rival and the reveal moves the badge to 99%', async () => {
  const p = await rival2(9);
  assert.match(p.root().querySelector('.bn.tailwind-rival').textContent, /3 turnos/);
  assert.match(p.row('Latios-Mega').querySelector('.alerts').textContent, /^234–356.*Tailwind ✓/);
  assert.match(p.row('Latios-Mega').textContent, /✓ Levitate \(única\)/);
  assert.match(p.row('Indeedee-F').querySelector('.alerts').textContent, /Redir\. (99|100)%/);
  assert.ok(!/TR/.test(p.row('Indeedee-F').querySelector('.alerts').textContent));
  assert.match(p.row('Sneasler').textContent, /KO/);
});

test('T2: Sneasler already spent its Fake Out, T1 it had it', async () => {
  assert.ok(!/Fake Out/.test((await rival2(2)).row('Sneasler').querySelector('.alerts').textContent));
  const t1 = page({ ...RIVAL2, usage: { sneasler: { n: 1, moves: [{ name: 'fakeout', pct: 50 }], items: [], abilities: [], natures: [], spreads: [] } } });
  t1.push(ROOM, [RIVAL2_REQUEST, ...until(rival2Lines(), 1)]);
  await wait(250);
  assert.ok(t1.row('Sneasler').querySelector('.badge.now'));
});

test('sprites come from the page host only and the setting is remembered', async () => {
  const p = await rival2(5);
  assert.match(p.row('Indeedee-F').querySelector('img').src, /\/sprites\/ani\/indeedeef\.gif$/);
  assert.match(p.row('Indeedee-F').querySelector('.icon').style.backgroundImage, /pokemonicons-sheet/);
  assert.strictEqual(p.row('Sneasler').querySelector('.icon').style.backgroundImage, '');
  const img = p.row('Indeedee-F').querySelector('img');
  const select = p.root().querySelector('.settings select');
  p.push(ROOM, ['|-message|hola']);
  await wait(150);
  assert.strictEqual(p.row('Indeedee-F').querySelector('img'), img); // same node, gif not restarted
  select.value = 'static';
  select.dispatchEvent(new p.w.Event('change'));
  await wait(150);
  assert.match(p.row('Indeedee-F').querySelector('img').src, /\/sprites\/gen5\/indeedee-f\.png$/);
  assert.ok(p.writes.some((o) => o.settings && o.settings.sprites === 'static'));
});

test('stored threshold hides badges below it', async () => {
  const p = await rival2(5, { stored: { settings: { threshold: 60, sprites: 'static' } } });
  const text = p.row('Indeedee-F').querySelector('.alerts').textContent;
  assert.ok(/Redir/.test(text) && !/TR/.test(text), text);
});

test('the panel follows the dark class of Showdown', async () => {
  const p = await rival2(5);
  const box = p.root().querySelector('.panel');
  assert.ok(!box.classList.contains('dark'));
  p.w.document.documentElement.classList.add('dark');
  await wait(20);
  assert.ok(box.classList.contains('dark'));
});

test('a row closed by hand stays closed after an update', async () => {
  const p = await rival2(5);
  p.row('Heatran').querySelector('summary').click();
  p.push(ROOM, ['|-message|hola']);
  await wait(150);
  assert.ok(!p.row('Heatran').open);
  assert.ok(p.row('Indeedee-F').open);
});

test('history with few games shows its n and prior, and k is remembered', async () => {
  const data = {
    ...RIVAL2,
    stab: { heatran: [{ name: 'flashcannon', pct: 16 }] },
    history: { heatran: { name: 'Heatran', n: 1, nOts: 1, nItem: 0, nAbility: 0, moves: { flashcannon: 1 }, otsMoves: { flashcannon: 1 }, items: {}, abilities: {}, natures: {} } },
  };
  const p = page(data);
  p.push(ROOM, [RIVAL2_REQUEST, ...until(rival2Lines(), 1)]);
  await wait(250);
  assert.match(p.row('Heatran').textContent, /37%/);
  assert.match(p.row('Heatran').textContent, /historial n=1 \+ prior \(STAB inferido\)/);
  const k = [...p.root().querySelectorAll('.settings label')].find((l) => /Peso del prior/.test(l.textContent)).querySelector('input');
  assert.strictEqual(k.value, '3');
  k.value = '0';
  k.dispatchEvent(new p.w.Event('change'));
  await wait(150);
  assert.match(p.row('Heatran').textContent, /100%/);
  assert.ok(p.writes.some((o) => o.settings && o.settings.historyK === 0));
});

test('a move shows the type it has now and what it does to my side', async () => {
  const p = page({ ...RIVAL2, usage: {} });
  p.w.eval(`BattleMovedex.weatherball = { name: 'Weather Ball', type: 'Normal', category: 'Special', basePower: 50, priority: 0, shortDesc: '' };
    BattleTypeChart.fire.damageTaken.Water = 1; BattleTypeChart.steel.damageTaken.Normal = 2;`);
  const lines = until(rival2Lines(), 1);
  p.push(ROOM, [RIVAL2_REQUEST, ...lines, '|switch|p1a: Heatran|Heatran, L50|176/176', '|move|p2b: Latios|Weather Ball|p1a: Heatran']);
  await wait(250);
  const name = [...p.root().querySelectorAll('.m .name')].map((n) => n.textContent).find((n) => /^Latios/.test(n));
  const bar = () => [...p.row(name).querySelectorAll('.mv')].find((m) => /Weather Ball/.test(m.textContent));
  assert.match(bar().title, /^Normal · Special/);
  assert.match(bar().textContent, /x0\.5 Heatran/);
  p.push(ROOM, ['|-weather|RainDance|[from] ability: Drizzle|[of] p2b: Latios']);
  await wait(250);
  assert.match(bar().title, /^Agua \(clima; base Normal\)/);
  assert.match(bar().textContent, /Weather BallAgua.*por clima · x2 Heatran/);
});

test('the panel gives every move its types, its exception and its effect on my side', async () => {
  const p = page({ ...RIVAL2, usage: {} });
  p.w.eval(`BattleMovedex.freezedry = { name: 'Freeze-Dry', type: 'Ice', category: 'Special', basePower: 70, priority: 0, shortDesc: '' };
    BattleMovedex.flyingpress = { name: 'Flying Press', type: 'Fighting', category: 'Physical', basePower: 100, priority: 0, shortDesc: '' };
    BattleMovedex.tailwind = { name: 'Tailwind', type: 'Flying', category: 'Status', basePower: 0, priority: 0, shortDesc: '' };`);
  const moves = ['Freeze-Dry', 'Flying Press', 'Tailwind'].map((m) => `|move|p2b: Latios|${m}|p1a: Heatran`);
  p.push(ROOM, [RIVAL2_REQUEST, ...until(rival2Lines(), 1), '|switch|p1a: Heatran|Heatran, L50|176/176', ...moves]);
  await wait(250);
  const name = [...p.root().querySelectorAll('.m .name')].map((n) => n.textContent).find((n) => /^Latios/.test(n));
  const bar = (move) => [...p.row(name).querySelectorAll('.mv')].find((m) => m.querySelector('.mn').textContent === move);
  const types = (move) => [...bar(move).querySelectorAll('.type')].map((n) => n.textContent);
  assert.deepStrictEqual([types('Freeze-Dry'), types('Flying Press'), types('Tailwind')], [['Hielo'], ['Lucha', 'Volador'], ['Volador']]);
  assert.match(bar('Freeze-Dry').querySelector('.tag').textContent, /^x2 contra Agua · x1 Heatran/);
  assert.ok(!/Heatran/.test(bar('Tailwind').textContent));
});

test('the panel mixes the Megas and, after |-mega|, shows only the one seen', async () => {
  const z = JSON.parse(fs.readFileSync(path.join(__dirname, '../../tests/fixtures/usage-charizard.json'), 'utf8')).species;
  const p = page({ ...LOOKUP, usage: { charizard: z.charizard }, megas: { charizard: [z.charizardmegax, z.charizardmegay] } });
  const game = JSON.parse(fs.readFileSync(path.join(__dirname, '../../tests/fixtures/regmd-bernhardtwo-rival3.json'), 'utf8')).log.split('\n');
  p.raw('|updateuser| bernhardtwo|1|101|{}');
  p.push(ROOM, ['|init|battle', ...until(game, 1)]);
  await wait(250);
  const row = () => [...p.root().querySelectorAll('.m')].find((m) => /^Charizard/.test(m.querySelector('.name').textContent));
  assert.match(row().textContent, /mezcla Charizard 1%, Charizard-Mega-X 7%, Charizard-Mega-Y 92%/);
  p.push(ROOM, game.slice(game.indexOf('|turn|1') + 1, game.findIndex((l) => l.startsWith('|-mega|p2a')) + 1));
  await wait(250);
  assert.match(row().textContent, /weather ?ball.{0,3}97%/i);
  assert.ok(!/mezcla/.test(row().textContent));
});

test('team preview shows the advice once and drops it when the game starts', async () => {
  const p = page(RIVAL2);
  require('../vendor/smogon-calc.js');
  require('../lib/advisor.js');
  const VGC = globalThis.VGC;
  const asked = [];
  p.w.advise = (m) => {
    asked.push(m);
    return VGC.advise({ mine: m.mine, rivals: m.rivals.map((r) => VGC.rivalSet(r, { usage: RIVAL2.usage[VGC.toID(r.usageName)] || null, stab: [{ name: 'dracometeor', pct: 40 }] })) }, globalThis.SmogonCalc);
  };
  const pokemon = ['Latias', 'Sinistcha', 'Incineroar', 'Heatran', 'Archaludon', 'Ceruledge'].map((s, i) => ({
    ident: `p1: ${s}`, details: `${s}, L50`, condition: '180/180', item: '', ability: '', baseAbility: '', moves: [['dragonclaw'], ['matchagotcha'], ['fakeout'], ['heatwave'], ['thunderbolt'], ['bitterblade']][i],
    stats: { atk: 120, def: 120, spa: 120, spd: 120, spe: 100 },
  }));
  const request = `|request|${JSON.stringify({ teamPreview: true, side: { id: 'p1', pokemon } })}`;
  const lines = rival2Lines();
  const start = lines.indexOf('|start');
  p.push(ROOM, [request, ...lines.slice(0, start)]);
  await wait(300);
  assert.strictEqual(asked.length, 1);
  assert.strictEqual(asked[0].mine.length, 6);
  assert.deepStrictEqual(asked[0].mine[0].stats.hp, 180);
  assert.match(p.text(), /Mis 4 recomendados/);
  assert.match(p.text(), /Segunda opción/);
  assert.match(p.text(), /Es una sugerencia: no elige por ti/);
  assert.strictEqual(p.root().querySelectorAll('.adv .four').length, 2);
  assert.strictEqual(p.root().querySelector('.adv details').open, false);
  assert.strictEqual(p.root().querySelectorAll('.adv tr').length, 7);
  // inferred rivals are marked in their column, and a fall before acting in its cell
  const guessed = [...p.root().querySelectorAll('.adv th')].filter((th) => / \?$/.test(th.textContent));
  assert.ok(guessed.length > 0);
  assert.strictEqual(p.root().querySelectorAll('.adv td.guess').length, guessed.length * 6);
  const down = [...p.root().querySelectorAll('.adv td')].filter((td) => / ✕$/.test(td.textContent));
  assert.ok(down.length > 0);
  for (const td of down) assert.match(td.title, /caigo antes de actuar: .+, (por|con) /);
  p.push(ROOM, lines.slice(start, lines.indexOf('|turn|1') + 1));
  await wait(200);
  assert.doesNotMatch(p.text(), /Mis 4 recomendados/);
  assert.strictEqual(asked.length, 1);
});
