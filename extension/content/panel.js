// Floating panel in Shadow DOM. Builds nodes by hand, never HTML. Three levels:
// closed row (alerts), open row (what to expect), "Más detalle" (everything).
(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});
  const { toID } = VGC;

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .panel { --bg:#fff; --fg:#1d2430; --dim:#647084; --ln:#dfe4ea; --hd:#eef2f5; --bar:#4a7fd0; --tr:#e4e9ef; --ok:#17713f;
      --red:#b3261e; --redb:#fde7e5; --grn:#17713f; --amb:#8a5a00; --terrain:#fbe3ee; --weather:#fdf3d8; --room:#ece4fb; --wind:#e0f0fb;
      position: fixed; z-index: 2147483000; width: 380px; max-height: 88vh; display: flex; flex-direction: column; overflow: hidden;
      font: 14px/1.45 system-ui, sans-serif; color: var(--fg); background: var(--bg); border: 1px solid var(--ln); border-radius: 10px;
      box-shadow: 0 8px 28px rgba(0,0,0,.25); }
    .panel.dark { --bg:#1b1f28; --fg:#e9ecf2; --dim:#99a3b5; --ln:#313744; --hd:#252a36; --bar:#6da2f0; --tr:#303644; --ok:#7fe0a5;
      --red:#ff9b93; --redb:#4a2226; --grn:#7fe0a5; --amb:#f2c46d; --terrain:#47253a; --weather:#45391a; --room:#372a55; --wind:#1d3a50; }
    .head { display: flex; gap: 8px; align-items: center; padding: 8px 12px; background: var(--hd); cursor: move; user-select: none; flex: none; }
    .title { font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .turn { color: var(--dim); white-space: nowrap; }
    .grow { flex: 1; }
    button, select, input { font: 12px system-ui, sans-serif; color: inherit; background: transparent; border: 1px solid var(--ln); border-radius: 6px; padding: 2px 8px; }
    select option { color: #1d2430; background: #fff; }
    button { cursor: pointer; } input { width: 56px; } select { max-width: 100%; }
    .body { overflow: auto; }
    .min .body, .min .settings { display: none; }
    .settings { display: none; padding: 8px 12px; gap: 14px; background: var(--hd); border-top: 1px solid var(--ln); flex-wrap: wrap; }
    .settings.open { display: flex; } .min .settings.open { display: none; }
    .info { padding: 6px 12px; color: var(--dim); } .notice { color: var(--amb); }
    .bn { padding: 7px 12px; } .bn small { display: block; }
    small, .dim { color: var(--dim); }
    .terrain { background: var(--terrain); } .weather { background: var(--weather); } .trickroom { background: var(--room); }
    .tailwind-rival, .tailwind-mine { background: var(--wind); }
    .fakeout { background: var(--wind); }
    .m { border-top: 1px solid var(--ln); }
    .active { box-shadow: inset 4px 0 var(--bar); }
    summary { list-style: none; cursor: pointer; } summary::-webkit-details-marker { display: none; }
    .sum { display: flex; gap: 8px; padding: 8px 12px; align-items: center; }
    .icon { width: 40px; height: 30px; flex: none; background-repeat: no-repeat; }
    .col { flex: 1; min-width: 0; }
    .l1 { display: flex; gap: 5px; align-items: center; }
    .name { font-size: 15px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .type { font-size: 11px; color: #fff; border-radius: 4px; padding: 0 5px; margin-right: 3px; }
    .hp { font-weight: 600; white-space: nowrap; }
    .alerts { display: flex; gap: 6px; align-items: center; font-size: 12.5px; white-space: nowrap; overflow: hidden; margin-top: 2px; min-height: 19px; }
    .speed { font-weight: 700; }
    .vs { display: inline-flex; align-items: center; }
    .vs .icon { transform: scale(.75); margin: -6px -5px; }
    .before { color: var(--red); } .after { color: var(--grn); } .unknown, .tie { color: var(--amb); }
    .badge { border-radius: 5px; padding: 0 6px; background: var(--tr); }
    .badge.now { background: var(--redb); color: var(--red); font-weight: 600; }
    .badge.potential { border: 1px dashed var(--red); background: transparent; color: var(--red); }
    .badge.blocked { text-decoration: line-through; color: var(--dim); }
    .fainted { opacity: .5; } .fainted .icon { filter: grayscale(1); } .fainted .sum { padding: 3px 12px; }
    .box { padding: 2px 12px 10px; }
    .top { display: flex; gap: 10px; align-items: center; }
    .sprite { width: 96px; height: 90px; flex: none; display: flex; align-items: center; justify-content: center; }
    .sprite img { max-width: 96px; max-height: 90px; }
    .moves { flex: 1; min-width: 0; }
    .mv .tag { flex-basis: 100%; }
    .mv { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 3px 0; }
    .mn { width: 96px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mv .type { margin: 0 -4px 0 0; } .tag .weak { color: var(--red); font-weight: 700; } .tag .sp { color: var(--grn); }
    .track { flex: 1; min-width: 16px; height: 8px; border-radius: 4px; background: var(--tr); overflow: hidden; }
    .fill { height: 100%; background: var(--bar); }
    .pc { width: 40px; text-align: right; }
    .sure { color: var(--ok); font-weight: 600; } .sure .fill { background: var(--ok); }
    .kv { display: flex; gap: 10px; margin-top: 5px; } .kv > .k { width: 70px; flex: none; color: var(--dim); }
    .wk { margin-top: 4px; } .wk b { display: inline-block; width: 28px; color: var(--red); }
    .more { margin-top: 8px; font-size: 12.5px; } .more > summary { color: var(--dim); } .more > summary::before { content: '▸ '; } .more[open] > summary::before { content: '▾ '; }
  `;

  function el(tag, cls, ...children) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    for (const c of children) if (c !== null && c !== undefined && c !== '') node.append(c);
    return node;
  }

  const pct = (p) => `${Math.round(p * 100)}%`;
  const STATS = [['hp', 'PS'], ['atk', 'Atq'], ['def', 'Def'], ['spa', 'AtE'], ['spd', 'DfE'], ['spe', 'Vel']];
  const ORDER = {
    before: ['▲', 'actúa antes que'],
    after: ['▼', 'actúa después que'],
    unknown: ['≈', 'depende del spread contra'],
    tie: ['=', 'empate de velocidad con'],
  };
  const SOURCE = { unique: 'única', ots: 'OTS' };

  function createPanel({ onSelect, onFlip, onExport, onSettings, onImport }) {
    const host = document.createElement('div');
    host.id = 'vgc-coach-panel';
    const root = host.attachShadow({ mode: 'open' });
    const style = el('style');
    style.textContent = CSS + VGC.ADVICE_CSS;
    const title = el('span', 'title', 'vgc-coach');
    const turn = el('span', 'turn');
    const gear = el('button', '', 'Ajustes');
    const exportBtn = el('button', '', 'Exportar');
    exportBtn.title = 'Exportar todo el historial a Descargas';
    const minBtn = el('button', '', '–');
    minBtn.title = 'Minimizar';
    const head = el('div', 'head', title, turn, el('span', 'grow'), gear, exportBtn, minBtn);
    const threshold = el('input');
    threshold.type = 'number';
    threshold.min = '1';
    threshold.max = '100';
    const historyK = el('input');
    historyK.type = 'number';
    historyK.min = '0';
    historyK.max = '100';
    historyK.title = 'Cuántas partidas pesa el prior frente a mi historial';
    const spriteSelect = el('select');
    for (const [value, text] of [['ani', 'animados'], ['static', 'estáticos']]) {
      const option = el('option', '', text);
      option.value = value;
      spriteSelect.append(option);
    }
    const amber = el('input');
    amber.type = 'checkbox';
    amber.className = 'amber';
    const fileInput = el('input');
    fileInput.type = 'file';
    fileInput.accept = '.json';
    fileInput.style.display = 'none';
    const importBtn = el('button', '', 'Importar historial');
    importBtn.title = 'Archivo de coach export-history';
    const settingsBox = el('div', 'settings', el('label', '', 'Umbral de badges % ', threshold), el('label', '', 'Peso del prior (k) ', historyK), el('label', '', 'Sprites ', spriteSelect), el('label', '', 'Avisos ámbar en mis botones ', amber), importBtn, fileInput);
    const body = el('div', 'body');
    const box = el('div', 'panel', head, settingsBox, body);
    root.append(style, box);
    const open = new Map();
    const images = new Map(); // reused so that a refresh does not restart the gif
    let noticeText = '';
    let lastVm = null;

    // Keys and clicks inside the panel must not reach the client's shortcuts.
    for (const type of ['keydown', 'keyup', 'keypress', 'click', 'mousedown', 'mouseup', 'touchstart']) {
      host.addEventListener(type, (e) => e.stopPropagation());
    }

    // Showdown marks its dark theme with a class on <html>.
    const theme = () => box.classList.toggle('dark', document.documentElement.classList.contains('dark'));
    function watchTheme() {
      theme();
      new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    }
    if (document.documentElement) watchTheme();
    else document.addEventListener('DOMContentLoaded', watchTheme, { once: true });

    place(null);
    browser.storage.local.get('panel').then(({ panel }) => {
      if (!panel) return;
      place(panel);
      if (panel.min) box.classList.add('min');
    });

    function place(pos) {
      const left = pos ? Math.min(Math.max(0, pos.left), Math.max(0, innerWidth - 120)) : Math.max(0, innerWidth - 400);
      const top = pos ? Math.min(Math.max(0, pos.top), Math.max(0, innerHeight - 40)) : 60;
      box.style.left = `${left}px`;
      box.style.top = `${top}px`;
    }

    function persist() {
      browser.storage.local.set({ panel: { left: box.offsetLeft, top: box.offsetTop, min: box.classList.contains('min') } });
    }

    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      const dx = e.clientX - box.offsetLeft;
      const dy = e.clientY - box.offsetTop;
      head.setPointerCapture(e.pointerId);
      const move = (ev) => place({ left: ev.clientX - dx, top: ev.clientY - dy });
      const up = () => {
        head.removeEventListener('pointermove', move);
        head.removeEventListener('pointerup', up);
        head.removeEventListener('pointercancel', up);
        persist();
      };
      head.addEventListener('pointermove', move);
      head.addEventListener('pointerup', up);
      head.addEventListener('pointercancel', up);
    });
    minBtn.addEventListener('click', () => {
      box.classList.toggle('min');
      persist();
    });
    gear.addEventListener('click', () => settingsBox.classList.toggle('open'));
    exportBtn.addEventListener('click', onExport);
    threshold.addEventListener('change', () => {
      const value = Math.min(100, Math.max(1, Math.round(Number(threshold.value)) || 30));
      threshold.value = value;
      onSettings({ threshold: value });
    });
    historyK.addEventListener('change', () => {
      const typed = historyK.value === '' ? 3 : Number(historyK.value);
      const value = Math.min(100, Math.max(0, Math.round(Number.isFinite(typed) ? typed : 3)));
      historyK.value = value;
      onSettings({ historyK: value });
    });
    amber.addEventListener('change', () => onSettings({ amber: amber.checked }));
    importBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      if (fileInput.files[0]) onImport(fileInput.files[0]);
      fileInput.value = '';
    });
    spriteSelect.addEventListener('change', () => onSettings({ sprites: spriteSelect.value }));

    function typePill(name) {
      const node = el('span', 'type', VGC.typeName(name));
      node.style.background = VGC.TYPE_COLORS[name] || '#666';
      return node;
    }

    function icon(sprite) {
      const node = el('span', 'icon');
      if (sprite && sprite.icon) {
        node.style.backgroundImage = `url("${sprite.icon.url}")`;
        node.style.backgroundPosition = `-${sprite.icon.x}px -${sprite.icon.y}px`;
      }
      return node;
    }

    function spriteImage(key, sprite) {
      if (!sprite || !sprite.sprite || !sprite.sprite.url) return null;
      const { url, fallback } = sprite.sprite;
      const cached = images.get(key);
      if (cached && cached.url === url) return cached.img;
      const img = el('img');
      img.alt = '';
      img.addEventListener('error', () => {
        if (fallback && img.src !== fallback) img.src = fallback;
        else img.remove();
      });
      img.src = url;
      images.set(key, { url, img });
      return img;
    }

    const display = (r, table) => (table && table[r.name || r.id] && table[r.name || r.id].name) || VGC.respace(r.name || r.id);

    function tooltip(info, r) {
      if (!info) return '';
      const prio = info.priority ? `prioridad ${info.priority > 0 ? '+' : ''}${info.priority}` : '';
      let type = info.type && VGC.typeName(info.type);
      if (r && r.used) {
        type = r.used.reason ? `${VGC.typeName(r.used.type)} (${r.used.reason}; base ${VGC.typeName(info.type)})` : VGC.typeName(r.used.type);
        for (const o of r.maybe) type += ` o ${VGC.typeName(o.type)} con ${display({ name: o.reason }, null)} ${pct(o.p)}`;
      }
      const versus = r && r.versus ? r.versus.map((v) => `x${v.mult} ${v.name}`).join(', ') : '';
      return [type, info.category, info.basePower ? `${info.basePower} BP` : '', prio, versus, info.shortDesc].filter(Boolean).join(' · ');
    }

    const typesOf = (r, info) => (info && info.type ? VGC.moveTypes(r.id, r.used ? r.used.type : info.type) : []);

    // why the type changed, the exception of the move and what it does to my side
    function moveTag(r) {
      const out = el('small', 'tag');
      const add = (node) => out.append(...(out.childNodes.length ? [' · ', node] : [node]));
      if (r.used && r.used.reason) add(`por ${r.used.reason}`);
      if (VGC.effectNote(r.id)) add(el('b', 'sp', VGC.effectNote(r.id)));
      for (const v of r.versus || []) add(el('span', v.mult >= 2 ? 'weak' : '', `x${v.mult} ${v.name}`));
      return out.childNodes.length ? out : null;
    }

    function moveBar(r, table) {
      const fill = el('div', 'fill');
      fill.style.width = pct(r.p);
      const node = el('div', r.confirmed ? 'mv sure' : 'mv',
        el('span', 'mn', display(r, table)), ...typesOf(r, table && table[r.name || r.id]).map(typePill), el('span', 'track', fill), el('span', 'pc', r.confirmed ? '✓' : pct(r.p)), moveTag(r));
      node.title = [tooltip(table && table[r.name || r.id], r), r.count !== undefined && !r.confirmed ? `visto ${r.count}/${r.n}` : ''].filter(Boolean).join(' · ');
      return node;
    }

    function single(rows, table, limit, empty) {
      const out = el('div');
      if (!rows.length) out.append(el('span', 'dim', empty));
      rows.slice(0, limit).forEach((r, i) => {
        if (i) out.append(' · ');
        const text = r.confirmed ? `✓ ${display(r, table)}` : `${display(r, table)} ${pct(r.p)}`;
        const node = el('span', r.confirmed ? 'sure' : '', text);
        node.title = tooltip(table && table[r.name || r.id]);
        out.append(node);
        if (SOURCE[r.source]) out.append(' ', el('small', '', `(${SOURCE[r.source]})`));
      });
      return out;
    }

    const kv = (k, ...v) => el('div', 'kv', el('span', 'k', k), el('div', '', ...v));

    function alertLine(vm, row) {
      const line = el('div', 'alerts');
      if (row.notBrought) {
        line.append(el('span', 'dim', 'no vino: ya se vieron los que trajo'));
        return line;
      }
      if (row.range) {
        const { min, max, source } = row.range;
        const node = el('span', 'speed', min === max ? `${min}` : `${min}–${max}`);
        node.title = source === 'usage' ? 'Velocidad según los spreads más usados' : 'Mínimo y máximo posibles de la especie, sin Choice Scarf';
        line.append(node);
      }
      for (const v of row.versus) {
        const [mark, text] = ORDER[v.order];
        const node = el('span', `vs ${v.order}`, mark, icon(vm.sprites[v.name]));
        node.title = `${text} ${v.name} (${v.speed})`;
        line.append(node);
      }
      for (const t of row.threats) {
        const value = t.confirmed ? ' ✓' : t.p === null ? '' : ` ${pct(t.p)}`;
        const node = el('span', `badge ${t.state}`, `${t.label}${value}`);
        node.title = t.state === 'blocked' ? `${t.title}: Psychic Terrain lo bloquea` : t.state === 'potential' ? `${t.title}: al entrar al campo` : t.title;
        line.append(node);
      }
      return line;
    }

    function openBox(vm, row, key) {
      const { mon, forme, est } = row;
      const names = vm.names || {};
      const out = el('div', 'box');
      const moves = el('div', 'moves');
      for (const r of est.moves.slice(0, 4)) moves.append(moveBar(r, names.moves));
      if (est.kind === 'none') moves.append(el('div', 'dim', 'Sin datos públicos. Solo lo visto en esta partida.'));
      if (est.lowerBound) moves.append(el('small', '', 'Movimientos: mínimo observado'));
      out.append(el('div', 'top', el('div', 'sprite', spriteImage(key, row.sprite)), moves));
      const items = single(est.items, names.items, 2, 'sin datos');
      if (mon.itemGone) items.append(' ', el('small', '', '(gastado)'));
      out.append(kv('Objeto', items));
      out.append(kv('Habilidad', single(row.abilities, names.abilities, 2, forme ? forme.abilities.join(' o ') : 'sin datos')));
      if (row.types) {
        for (const mult of ['4', '2']) {
          if (row.types[mult]) out.append(el('div', 'wk', el('b', '', `x${mult}`), ...row.types[mult].map(typePill)));
        }
      }
      out.append(details(vm, row, key));
      return out;
    }

    function details(vm, row, key) {
      const { mon, forme, est } = row;
      const names = vm.names || {};
      const more = el('details', 'more');
      const summary = el('summary', '', 'Más detalle');
      summary.addEventListener('click', () => open.set(`${key}:more`, !more.open));
      more.open = Boolean(open.get(`${key}:more`));
      more.append(summary);
      if (forme) {
        const total = Object.values(forme.baseStats).reduce((a, b) => a + b, 0);
        more.append(kv('Base', `${STATS.map(([k, n]) => `${n} ${forme.baseStats[k]}`).join(' · ')} (${total})`));
        for (const name of forme.abilities) {
          const info = names.abilities && names.abilities[name];
          more.append(kv(name, (info && info.shortDesc) || 'sin descripción'));
        }
      } else {
        more.append(el('div', 'dim', vm.dexReady ? 'Especie fuera del dex del cliente' : 'Esperando el dex del cliente…'));
      }
      const boosts = Object.entries(mon.boosts).filter(([, v]) => v).map(([k, v]) => `${v > 0 ? '+' : ''}${v} ${k}`).join(' ');
      if (boosts) more.append(kv('Cambios', boosts));
      if (row.types) {
        const rest = [['0.5', 'x½'], ['0.25', 'x¼'], ['0', 'x0']].filter(([m]) => row.types[m]);
        if (rest.length) more.append(kv('Resiste', rest.map(([m, t]) => `${t} ${row.types[m].map(VGC.typeName).join(', ')}`).join(' · ')));
      }
      if (est.moves.length > 4) more.append(kv('Otros', est.moves.slice(4, 10).map((r) => `${display(r, names.moves)} ${pct(r.p)}`).join(' · ')));
      if (est.items.length > 2) more.append(kv('Objetos', est.items.slice(2, 5).map((r) => `${display(r, names.items)} ${pct(r.p)}`).join(' · ')));
      if (est.nature) more.append(kv('Naturaleza', el('span', 'sure', `✓ ${est.nature}`)));
      const spreads = est.spreads.map((s) => el('div', '', `${s.nature} ${STATS.map(([k]) => s.sp[k] || 0).join('/')} · ${pct(s.p)}`));
      more.append(kv('Spreads', ...(spreads.length ? spreads : ['sin datos públicos'])));
      if (spreads.length) more.append(kv('', el('small', '', `SP en orden ${STATS.map(([, n]) => n).join('/')}. Fuente: ${est.spreadSource}`)));
      more.append(kv('Fuente', `${est.source}${est.n ? ` · n=${est.n} sets` : ''}`));
      return more;
    }

    function renderMon(vm, row) {
      const { mon, forme } = row;
      const key = `${vm.room}:${vm.side}:${toID(mon.species)}:${mon.active}`;
      const l1 = el('div', 'l1', el('span', 'name', mon.forme.replace(/-\*$/, '')));
      const cls = `m${mon.active && !mon.fainted ? ' active' : ''}${mon.fainted ? ' fainted' : ''}`;
      if (mon.fainted) {
        l1.append(el('span', 'grow'), el('span', 'hp', 'KO'));
        return el('div', cls, el('div', 'sum', icon(row.sprite), el('div', 'col', l1)));
      }
      const d = el('details', cls);
      d.open = open.has(key) ? open.get(key) : mon.active;
      for (const t of forme ? forme.types : []) l1.append(typePill(t));
      l1.append(el('span', 'grow'));
      if (mon.status) l1.append(el('span', 'badge', mon.status));
      if (mon.hp) l1.append(el('span', 'hp', mon.hp.text));
      const summary = el('summary', 'sum', icon(row.sprite), el('div', 'col', l1, alertLine(vm, row)));
      summary.addEventListener('click', () => open.set(key, !d.open));
      d.append(summary, openBox(vm, row, key));
      return d;
    }

    const rank = (row) => (row.mon.fainted ? 3 : row.mon.active ? 0 : row.notBrought ? 2 : 1);

    function render(vm) {
      lastVm = vm;
      const player = vm.battle.players[vm.side];
      title.textContent = player ? player.name : vm.side;
      turn.textContent = vm.battle.turn ? `turno ${vm.battle.turn}` : 'team preview';
      if (root.activeElement !== threshold) threshold.value = vm.settings.threshold;
      if (root.activeElement !== historyK) historyK.value = vm.settings.historyK;
      spriteSelect.value = vm.settings.sprites;
      amber.checked = vm.settings.amber;
      const scroll = body.scrollTop;
      const parts = [];
      if (noticeText) parts.push(el('div', 'info notice', noticeText));
      if (vm.rooms.length > 1) {
        const select = el('select');
        for (const r of vm.rooms) {
          const option = el('option', '', r.label);
          option.value = r.room;
          option.selected = r.room === vm.room;
          select.append(option);
        }
        select.addEventListener('change', () => onSelect(select.value));
        parts.push(el('div', 'info', select));
      }
      if (vm.spectator) {
        const flip = el('button', '', 'Ver el otro lado');
        flip.addEventListener('click', onFlip);
        parts.push(el('div', 'info', 'Espectador (no se registra) ', flip));
      }
      if (vm.fakeOut) parts.push(el('div', 'bn fakeout', el('b', '', `Fake Out de ${vm.fakeOut.by}`), el('small', '', vm.fakeOut.full)));
      for (const b of vm.banner) {
        const turns = b.turns ? ` ${b.turns} turno${b.turns === '1' ? '' : 's'}` : '';
        parts.push(el('div', `bn ${b.kind}`, el('b', '', b.name), turns, b.note ? el('small', '', b.note) : null));
      }
      if (vm.ots) parts.push(el('div', 'info', el('span', 'sure', '✓ Open Team Sheets: set confirmado')));
      else if (vm.usageMeta && !vm.usageApplies) parts.push(el('div', 'info', `El usage (${vm.usageMeta.note}) no es de este formato`));
      else if (!vm.usageMeta) parts.push(el('div', 'info', 'Sin usage empaquetado'));
      if (!vm.dexReady) parts.push(el('div', 'info', 'Esperando el dex del cliente…'));
      if (vm.advice) parts.push(...VGC.adviceView(vm.advice, el, open));
      const rows = vm.rows.map((row, i) => ({ row, i })).sort((a, b) => rank(a.row) - rank(b.row) || a.i - b.i);
      for (const { row } of rows) parts.push(renderMon(vm, row));
      body.replaceChildren(...parts);
      body.scrollTop = scroll;
      if (!host.isConnected) (document.body || document.documentElement).append(host);
    }

    function notice(text) {
      noticeText = text;
      if (lastVm) render(lastVm);
      setTimeout(() => {
        if (noticeText !== text) return;
        noticeText = '';
        if (lastVm && host.isConnected) render(lastVm);
      }, 8000);
    }

    function hide() {
      lastVm = null;
      images.clear();
      open.clear();
      host.remove();
    }

    return { render, notice, hide };
  }

  VGC.createPanel = createPanel;
})();
