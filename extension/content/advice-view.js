// Team preview card of the panel: what lib/advisor.js computed, nothing else.
(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});

  VGC.ADVICE_CSS = `
    .adv { padding: 8px 12px; border-top: 1px solid var(--ln); font-size: 13px; }
    .adv h4 { margin: 0 0 5px; font-size: 12px; color: var(--dim); font-weight: 600; }
    .adv ul { margin: 5px 0 0; padding-left: 16px; } .adv .warnline, .adv .cmd { color: var(--amb); }
    .adv .four { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px; }
    .adv .four span { border: 1px solid var(--ln); border-radius: 6px; text-align: center; padding: 4px 1px; font-weight: 600; font-size: 12px; overflow: hidden; text-overflow: ellipsis; }
    .adv .lead { margin-top: 6px; } .adv .none { color: var(--red); font-weight: 600; } .adv .cmd { border: 1px solid var(--amb); border-radius: 6px; padding: 5px 8px; font-weight: 600; }
    .adv table { border-collapse: collapse; width: 100%; table-layout: fixed; font-size: 10.5px; margin-top: 6px; }
    .adv th { text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 1px; font-size: 10px; }
    .adv td { border: 1px solid var(--ln); text-align: center; padding: 1px; } .adv td small { display: block; }
    .adv td.good { background: var(--tr); box-shadow: inset 0 0 0 1px var(--grn); } .adv td.bad { background: var(--redb); } .adv td.guess { border-style: dashed; opacity: .75; }
    .adv details > summary { color: var(--dim); } .adv details > summary::before { content: '▸ '; } .adv details[open] > summary::before { content: '▾ '; }`;

  VGC.adviceView = function adviceView(advice, el, open) {
    const list = (items, cls) => (items.length ? el('ul', cls, ...items.map((t) => el('li', '', t))) : null);
    const box = (title, ...rest) => el('section', 'adv', title ? el('h4', '', title) : null, ...rest);
    const four = (f) => [el('div', 'four', ...f.names.map((n) => el('span', '', n))), list(f.reasons, ''), list(f.warnings, 'warnline')];
    const tally = (r) => {
      const score = `${r.w}-${r.l}${r.t ? `-${r.t}` : ''}`;
      return r.n < 3 ? `${score}, n=${r.n}` : `${score}, ${Math.round((100 * r.w) / r.n)}%, n=${r.n}`;
    };
    const versus = (rows) => rows.map((x) => `${x.rival} ${tally(x)}`).join('; ');
    const parts = [];

    if (advice.commander) {
      const hits = advice.commander.hits.map((h) => `${h.name} (${h.move}, x${h.mult}, ${h.category === 'Special' ? 'especial' : 'físico'})`);
      parts.push(box('', el('div', 'cmd', `Commander: Tatsugiri y Dondozo en el preview. Súper efectivo a Dondozo: ${hits.join(', ') || 'nadie'}`)));
    }
    parts.push(box('Mis 4 recomendados', ...four(advice.four)));
    if (advice.second) parts.push(box(`Segunda opción (${advice.four.score.toFixed(2)} contra ${advice.second.score.toFixed(2)})`, ...four(advice.second)));
    parts.push(box('Leads', ...(advice.leads.length
      ? advice.leads.map((l, i) => el('div', 'lead', el('b', '', `${i + 1}. ${l.names.join(' + ')}`), el('small', '', ` historial: ${l.record.n ? tally(l.record) : 'n=0'}${l.versus.length ? `; contra ${versus(l.versus)}` : ''}`), list(l.reasons, ''), list(l.warnings, 'warnline')))
      : [el('div', 'none', 'Todas las parejas de estos 4 se golpean entre sí')])));

    const t = advice.threats;
    const threat = [];
    threat.push(el('div', t.team.length ? 'none' : '', `Sin respuesta en mis 6: ${t.team.join(', ') || 'ninguna'}`));
    threat.push(el('div', t.four.length ? 'none' : '', `Sin respuesta en los 4: ${t.four.join(', ') || 'ninguna'}`));
    if (t.single.length) threat.push(el('div', '', `Una sola respuesta: ${t.single.map((x) => `${x.rival} (${x.by})`).join(', ')}`));
    for (const f of advice.field) threat.push(el('div', '', `${f.name}: ${f.effect}`));
    const inferred = advice.rivals.filter((r) => r.inferred && r.known).map((r) => r.name);
    const unknown = advice.rivals.filter((r) => !r.known).map((r) => r.name);
    if (inferred.length) threat.push(el('small', '', `STAB inferido, sin datos públicos: ${inferred.join(', ')}. `));
    if (unknown.length) threat.push(el('small', '', `Fuera del calc, no cuentan: ${unknown.join(', ')}. `));
    if (advice.approximate.length) threat.push(el('small', '', `Aproximado, habilidad no modelada: ${advice.approximate.join(', ')}`));
    parts.push(box('Amenazas', ...threat));

    parts.push(box('Mi historial contra estas especies', ...(advice.history.length
      ? advice.history.map((h) => el('div', '', `${h.name}: ${versus(h.versus)}`))
      : [el('small', '', 'Sin partidas')])));

    const more = el('details', '');
    more.open = Boolean(open.get('advice:matrix'));
    const summary = el('summary', '', 'Matriz');
    summary.addEventListener('click', () => open.set('advice:matrix', !more.open));
    const range = (x) => (x ? `${Math.round(x.min)}-${Math.round(x.max)}${x.counted ? '' : '*'}` : '?');
    const table = el('table', '', el('tr', '', el('th'), ...advice.rivals.map((r) => el('th', '', `${r.name}${r.inferred ? ' ?' : ''}`))));
    for (const row of advice.matrix) {
      table.append(el('tr', '', el('th', '', row.name), ...row.cells.map((c, j) => {
        const guess = advice.rivals[j].inferred;
        const bad = c.falls || (c.worst && c.worst.max >= 100);
        const good = !bad && c.best && c.worst && c.best.min >= 50 && c.worst.max < 50;
        const td = el('td', `${bad ? 'bad' : good ? 'good' : ''}${guess ? ' guess' : ''}`.trim(), el('b', '', range(c.best)), el('small', '', range(c.worst)), el('small', '', `${c.order > 0 ? '▲' : c.order < 0 ? '▼' : '='}${c.falls ? ' ✕' : ''}`));
        td.title = `${c.best ? c.best.move : 'sin daño'} / ${c.worst ? c.worst.move : 'sin datos'}${c.falls ? `; caigo antes de actuar: ${c.falls.move}, ${c.falls.how}` : ''}${guess ? '; STAB inferido, pesa la mitad' : ''}`;
        return td;
      })));
    }
    more.append(summary, table, el('small', '', 'Arriba mi mejor daño %, abajo el peor que recibo. ▲ actúo antes, ▼ después. ✕ caigo de un golpe antes de actuar. ? STAB inferido: pesa la mitad. * obliga a recargar: no cuenta en la puntuación.'));
    parts.push(box('', more, el('small', '', 'Es una sugerencia: no elige por ti.')));
    return parts;
  };
})();
