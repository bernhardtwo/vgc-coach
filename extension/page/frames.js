// Decodes SockJS frames and splits them into per-room blocks. No DOM, no client
// internals: everything here works on the text of incoming socket messages.
(function () {
  'use strict';

  function decode(data) {
    if (typeof data !== 'string' || !data) return [];
    const kind = data[0];
    if (kind === 'a' || kind === 'm') {
      try {
        const payload = JSON.parse(data.slice(1));
        const list = Array.isArray(payload) ? payload : [payload];
        return list.filter((m) => typeof m === 'string');
      } catch {
        return [data];
      }
    }
    if (data === 'o' || data === 'h' || /^c\[/.test(data)) return [];
    return [data];
  }

  function splitRooms(message) {
    const blocks = [];
    let current = { room: '', lines: [] };
    for (const line of message.split('\n')) {
      if (/^>[a-z0-9-]*$/.test(line)) {
        if (current.lines.length) blocks.push(current);
        current = { room: line.slice(1), lines: [] };
      } else {
        current.lines.push(line);
      }
    }
    if (current.lines.length) blocks.push(current);
    return blocks;
  }

  // Battle blocks, plus the |updateuser| line that says which account is mine.
  function extract(data) {
    const out = [];
    for (const message of decode(data)) {
      for (const block of splitRooms(message)) {
        if (block.room.startsWith('battle-')) {
          out.push({ type: 'battle', room: block.room, lines: block.lines });
        } else if (block.room === '' || block.room === 'lobby') {
          for (const line of block.lines) {
            if (line.startsWith('|updateuser|')) {
              out.push({ type: 'user', name: line.split('|')[2].trim() });
            }
          }
        }
      }
    }
    return out;
  }

  const api = { decode, splitRooms, extract };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.defineProperty(globalThis, '__vgcFrames', { value: api, configurable: true });
})();
