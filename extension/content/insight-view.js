// Texts of the insights: what goes on a button, in its tooltip and in the banner.
// Plain data in, plain data out; content/move-marks.js paints it.
(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});

  const SOURCE = { usage: 'aprox', ots: 'OTS, SP aprox', none: 'SP sin datos' };
  const STATE = { inside: 'dentro de Dondozo: falla', immune: 'inmune', blocked: 'no recomendado', unknown: 'sin cálculo' };
  const RANGE = 'El rango es el 90% central; la probabilidad de KO y los golpes usan la distribución completa.';
  const BOUNDS = 'SP sin datos: el rango va de máximo a mínimo bulk posible, sin % de KO.';

  const SHOWN = 0.05;

  // "OHKO 31%": the fewest hits with a real chance, and that chance.
  function hitsToKO(ko) {
    const n = ko.findIndex((p) => p >= SHOWN);
    return n < 0 || n === ko.length - 1 ? { n: 4, p: null } : { n: n + 1, p: ko[n] };
  }

  const name3 = (name, others) => {
    const clash = others.some((o) => o !== name && o.slice(0, 3) === name.slice(0, 3));
    return clash ? name.slice(0, 5) : name.slice(0, 3);
  };
  const range = (t) => `${Math.round(t.lo)}-${Math.round(t.hi)}%`;

  function chance(p) {
    if (p === null || p >= 0.995) return '';
    return ` ${Math.min(99, Math.round(p * 100))}%`;
  }
  const named = (n) => (n >= 4 ? '4+' : n === 1 ? 'OHKO' : `${n}HKO`);

  // With bounds only the count is told, from the best case to the worst.
  function hits(t) {
    const { n, p } = hitsToKO(t.ko);
    if (!t.best) return named(n) + (n < 4 ? chance(p) : '');
    const first = hitsToKO(t.best).n;
    return first === n ? named(n) : `${first}-${named(n)}`;
  }

  const precision = (t) => (t.acc < 100 ? ` · prec. ${t.acc}%` : '');

  function fullLine(t) {
    if (t.state) return `${t.name}: ${STATE[t.state]}`;
    const to = t.redirect ? ` (irá a ${t.redirect})` : '';
    return `${t.name} (${SOURCE[t.source]})${to}: ${range(t)} · ${hits(t)}${precision(t)}`;
  }
  const allyLine = (a) => `Aliado ${a.name}: ${range(a)} · ${hits(a)}`;

  // { badges: [type], why, lines: [{ text, kind }], tip: [text], ally }
  // used: { type, reason }; move: one move of VGC.insights, or null.
  function buttonView({ id, used, move }) {
    const out = { badges: used ? VGC.moveTypes(id, used.type) : [], why: [], lines: [], tip: [], ally: false };
    if (used && used.reason) out.why.push(`por ${used.reason}`);
    if (VGC.effectNote(id)) out.why.push(VGC.effectNote(id));
    if (!move) return out;
    const shown = move.targets.filter((t) => !t.state);
    if (move.charge) out.why.push('carga un turno');
    const names = move.targets.map((t) => t.name).concat(move.ally ? [move.ally.name] : []);
    const kind = move.star ? 'best' : move.usable ? '' : 'no';
    const star = move.star ? '★ ' : '';
    const main = move.area ? shown : shown.filter((t) => move.best && t.loc === move.best.loc);
    if (main.length) {
      const acc = Math.min(...main.map((t) => t.acc));
      if (acc < 100) out.why.push(`prec. ${acc}%`);
      out.why.push(main.some((t) => t.source === 'none') ? '?' : '≈');
      const text = move.area && main.length > 1
        ? main.map((t) => `${name3(t.name, names)} ${hits(t)}`).join(' · ')
        : `${name3(main[0].name, names)} ${range(main[0])} ${hits(main[0])}`;
      out.lines.push({ text: star + text, kind });
    }
    if (move.ally) {
      out.ally = true;
      out.lines.push({ text: `${name3(move.ally.name, names)} (aliado) ${range(move.ally)} ${hits(move.ally)}`, kind: 'ally' });
    }
    out.tip = move.targets.map(fullLine);
    if (move.ally) out.tip.push(allyLine(move.ally));
    if (shown.length) out.tip.push(shown.some((t) => t.source === 'none') ? BOUNDS : RANGE);
    return out;
  }

  // What goes on the button of one target.
  function targetView(t) {
    if (!t) return null;
    if (t.state) return { badges: [], why: [], lines: t.state === 'unknown' || t.state === 'blocked' ? [] : [{ text: STATE[t.state], kind: 'no' }], tip: [], ally: false };
    const first = t.redirect ? `irá a ${t.redirect}` : `1er golpe (${SOURCE[t.source]})`;
    return {
      badges: [], why: [], ally: false,
      lines: [{ text: first, kind: t.redirect ? 'no' : 'head' }, { text: `${range(t)} · ${hits(t)}${precision(t)}`, kind: t.redirect ? 'no' : '' }],
      tip: [fullLine(t), t.source === 'none' ? BOUNDS : RANGE],
    };
  }

  // { slot, move, short, full } of a Fake Out warning; move and short only with Protect.
  function fakeOutView(f) {
    if (!f) return null;
    const { threat, falls, protect } = f;
    const why = !threat ? ''
      : threat.ko >= 0.3 ? ` (amenaza KO a ${threat.foe}${chance(threat.ko)})`
        : ` (mayor amenaza: ${threat.name} ${range(threat)} a ${threat.foe})`;
    const waste = protect ? `: ${protect.name} lo desperdicia` : '';
    const also = falls ? `. Además, ${falls.move} de ${falls.foe} lo debilita${chance(falls.p)}` : '';
    return {
      slot: f.slot, move: protect ? protect.id : null,
      short: protect ? `Fake Out probable: ${protect.name} lo desperdicia` : null,
      full: `Fake Out probable sobre ${f.name}${why}${waste}${also}`,
      by: f.by.join(' o '),
    };
  }

  Object.assign(VGC, { hitsToKO, buttonView, targetView, fakeOutView });
})();
