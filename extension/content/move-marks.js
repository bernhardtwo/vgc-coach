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
    .switchmenu .vgc-note { margin: 7px 0 3px 5px; }`;
  const LEVELS = ['vgc-mark', 'vgc-red', 'vgc-partial', 'vgc-amber'];
  const MOVES = 'button.movebutton[data-tooltip^="move|"]';
  const TARGETS = 'button[name="chooseMoveTarget"]';

  function createMoveMarks({ onControls }) {
    const picked = new Map(); // room -> { slot, move }, for the target menu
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
      const targets = [...box.querySelectorAll(TARGETS)];
      const target = targets.length && picked.has(room) ? { ...picked.get(room), locs: targets.map((b) => Number(b.value)) } : null;
      return { moves: buttons.map(moveOf), target };
    }

    function paint(button, mark) {
      const key = mark ? `${mark.level}|${mark.notes.join('|')}` : '';
      if (button.getAttribute('data-vgc') === key) return;
      for (const old of button.querySelectorAll('.vgc-note')) old.remove();
      button.classList.remove(...LEVELS);
      if (button.hasAttribute('data-vgc-title')) {
        button.removeAttribute('title');
        button.removeAttribute('data-vgc-title');
      }
      button.setAttribute('data-vgc', key);
      if (!mark) return;
      button.classList.add('vgc-mark', `vgc-${mark.level}`);
      for (const text of mark.notes) {
        const note = document.createElement('span');
        note.className = 'vgc-note';
        note.textContent = `${mark.level === 'amber' ? '!' : '✕'} ${text}`;
        button.append(note);
      }
      button.title = mark.notes.join('\n');
      button.setAttribute('data-vgc-title', '');
    }

    // marks: { moves: (slot, move) => mark, targets: { loc: mark } }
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
        paint(b, marks.moves(slot, move) || null);
      }
      for (const b of box.querySelectorAll(TARGETS)) paint(b, (marks.targets && marks.targets[Number(b.value)]) || null);
    }

    // remembers the move of the target menu, which the menu itself does not say
    document.addEventListener('click', (event) => {
      const button = event.target.closest && event.target.closest(MOVES);
      const host = button && button.closest('[id^="room-battle-"]');
      if (host) picked.set(host.id.slice('room-'.length), moveOf(button));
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
