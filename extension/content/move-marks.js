// The ONLY module that touches the Showdown battle controls. It reads which
// buttons are on screen and adds a note under them; it never blocks a click.
(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});

  const CSS = `
    .battle-controls .movebutton.vgc-mark { height: auto; min-height: 40px; }
    .battle-controls .switchmenu button.vgc-mark { width: 155px; white-space: normal; }
    .vgc-mark { outline: 2px solid #c22b20 !important; outline-offset: -1px; }
    .vgc-mark.vgc-partial { outline-style: dashed !important; }
    .vgc-mark.vgc-amber { outline-color: #c98a00 !important; }
    .vgc-note { display: block; clear: both; margin: 4px -4px 0; padding: 3px 5px 4px; font: 11px/1.25 system-ui, sans-serif; text-align: left;
      text-shadow: none; white-space: normal; border-radius: 0 0 4px 4px; background: #fbdcd9; color: #8c1710; pointer-events: none; }
    .vgc-amber .vgc-note { background: #fdeec8; color: #6b4700; }
    .battle-controls .movebutton.vgc-ins { height: auto; min-height: 40px; }
    .battle-controls .switchmenu button.vgc-ins { width: 155px; white-space: normal; height: auto; }
    .vgc-types, .vgc-line, .vgc-tip { display: block; clear: both; text-align: left; text-shadow: none; pointer-events: none; overflow: hidden; }
    .vgc-types { padding: 4px 1px 3px; white-space: nowrap; font: 9.5px/15px system-ui, sans-serif; letter-spacing: -.2px; color: #334; }
    .vgc-type { display: inline-block; margin-right: 3px; padding: 0 5px; border-radius: 4px; color: #fff; font: bold 10px/15px system-ui, sans-serif; }
    .vgc-line { margin: 0 -2px 3px; padding: 2px 3px; border-radius: 3px; background: #ffffffd9; color: #222; white-space: nowrap; font: 10.5px/1.35 system-ui, sans-serif; letter-spacing: -.2px; }
    .vgc-line.best { background: #d9f0e0; color: #0d4f2a; box-shadow: inset 3px 0 #17713f; padding-left: 5px; }
    .vgc-line.no { color: #595959; } .vgc-line.ally { background: #fde7e5; color: #8c1710; }
    .switchmenu .vgc-line { margin: 4px 0 0 5px; white-space: normal; }
    .vgc-tip { margin: 4px -4px 0; padding: 3px 5px 4px; font: 11px/1.25 system-ui, sans-serif; border-radius: 0 0 4px 4px; background: #dce9fb; color: #173f7a; }
    .vgc-guard:not(.vgc-mark) { outline: 2px solid #2a63b8 !important; outline-offset: -1px; }
    .dark .vgc-mark { outline-color: #ff7b6e !important; } .dark .vgc-mark.vgc-amber { outline-color: #f0b429 !important; }
    .dark .vgc-guard:not(.vgc-mark) { outline-color: #6da2f0 !important; }
    .switchmenu .vgc-note { margin: 7px 0 3px 5px; }`;
  const LEVELS = ['vgc-mark', 'vgc-red', 'vgc-partial', 'vgc-amber', 'vgc-ins', 'vgc-guard'];
  const MOVES = 'button.movebutton[data-tooltip^="move|"]';
  const TARGETS = 'button[name="chooseMoveTarget"]';

  function createMoveMarks({ onControls }) {
    const picked = new Map(); // room -> { slot, move }, for the target menu
    const megas = new Map(); // room -> { slot: marked }, the last seen in each menu
    let styled = false;

    const controlsOf = (room) => {
      const el = document.getElementById(`room-${room}`);
      return el && el.querySelector('.battle-controls');
    };

    function moveOf(button) {
      const [, move, slot] = (button.getAttribute('data-tooltip') || '').split('|');
      return { move, slot: Number(slot) };
    }

    // What is on screen: { moves: [{ slot, move }], target: { slot, move, locs } }
    function read(room) {
      const box = controlsOf(room);
      if (!box) return null;
      const buttons = [...box.querySelectorAll(MOVES)];
      if (buttons.length) {
        const slot = moveOf(buttons[0]).slot;
        megas.set(room, { ...megas.get(room), [slot]: Boolean(box.querySelector('input[name^="megaevo"]:checked')) });
      }
      const targets = [...box.querySelectorAll(TARGETS)];
      const target = targets.length && picked.has(room) ? { ...picked.get(room), locs: targets.map((b) => Number(b.value)) } : null;
      return { moves: buttons.map(moveOf), target, mega: megas.get(room) || {} };
    }

    // mark: a warning; view: types and damage; guard: { short, full } of a Fake Out
    function paint(button, mark, view, guard) {
      const key = mark || view || guard ? JSON.stringify([mark, view, guard]) : '';
      if (button.getAttribute('data-vgc') === key) return;
      for (const old of button.querySelectorAll('.vgc-note, .vgc-types, .vgc-line, .vgc-tip')) old.remove();
      button.classList.remove(...LEVELS);
      if (button.hasAttribute('data-vgc-title')) {
        button.removeAttribute('title');
        button.removeAttribute('data-vgc-title');
      }
      button.setAttribute('data-vgc', key);
      if (!key) return;
      const add = (cls, text, parent = button) => {
        const node = document.createElement('span');
        node.className = cls;
        node.textContent = text;
        parent.append(node);
        return node;
      };
      if (view && (view.badges.length || view.lines.length)) {
        button.classList.add('vgc-ins');
        if (view.badges.length) {
          const row = add('vgc-types', '');
          for (const t of view.badges) add('vgc-type', VGC.typeName(t), row).style.background = VGC.TYPE_COLORS[t] || '#666';
          row.append(view.why.join(' · '));
        }
        for (const line of view.lines) add(`vgc-line ${line.kind}`.trim(), line.text);
      }
      if (guard) {
        button.classList.add('vgc-ins', 'vgc-guard');
        add('vgc-tip', `🛡 ${guard.short}`);
      }
      if (mark) {
        button.classList.add('vgc-mark', `vgc-${mark.level}`);
        // the damage line of my ally already says it
        const told = (text) => view && view.ally && /^Golpea a /.test(text);
        for (const text of mark.notes) if (!told(text)) add('vgc-note', `${mark.level === 'amber' ? '!' : '✕'} ${text}`);
      }
      const title = [...(mark ? mark.notes : []), ...(guard ? [guard.full] : []), ...(view ? view.tip : [])];
      if (!title.length) return;
      button.title = title.join('\n');
      button.setAttribute('data-vgc-title', '');
    }

    // marks: { moves: (slot, move) => mark, targets: { loc: mark }, view, guard, targetViews }
    function apply(room, marks) {
      const box = controlsOf(room);
      if (!box) return;
      if (!styled && document.head) {
        const style = document.createElement('style');
        style.id = 'vgc-coach-marks';
        style.textContent = CSS;
        document.head.append(style);
        styled = true;
      }
      for (const b of box.querySelectorAll(MOVES)) {
        const { slot, move } = moveOf(b);
        paint(b, marks.moves(slot, move) || null, marks.view ? marks.view(slot, move) : null, marks.guard ? marks.guard(slot, move) : null);
      }
      for (const b of box.querySelectorAll(TARGETS)) paint(b, (marks.targets && marks.targets[Number(b.value)]) || null, (marks.targetViews && marks.targetViews[Number(b.value)]) || null, null);
    }

    // remembers the move of the target menu, which the menu itself does not say
    document.addEventListener('click', (event) => {
      const button = event.target.closest && event.target.closest(MOVES);
      const host = button && button.closest('[id^="room-battle-"]');
      if (host) picked.set(host.id.slice('room-'.length), moveOf(button));
    }, true);

    // marking the Mega changes types and damage
    document.addEventListener('change', (event) => {
      if (event.target.matches && event.target.matches('input[name^="megaevo"]')) onControls();
    }, true);

    // the client rewrites the controls whole: new buttons come without the mark
    const pending = `${MOVES}:not([data-vgc]), ${TARGETS}:not([data-vgc])`;
    new MutationObserver((list) => {
      const fresh = list.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1 && (n.matches(pending) || n.querySelector(pending))));
      if (fresh) onControls();
    }).observe(document, { childList: true, subtree: true });

    return { read, apply };
  }

  VGC.createMoveMarks = createMoveMarks;
})();
