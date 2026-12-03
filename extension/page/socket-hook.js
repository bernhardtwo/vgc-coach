// Wraps WebSocket before the client (or its SockJS) captures it. Read only: it
// never sends nor alters a message. The SockJS XHR fallback is not captured.
(function () {
  'use strict';
  const frames = globalThis.__vgcFrames;
  delete globalThis.__vgcFrames;
  const Native = window.WebSocket;
  if (!frames || !Native) return;

  function onMessage(event) {
    try {
      const items = frames.extract(event.data);
      if (items.length) {
        document.dispatchEvent(new CustomEvent('vgc-coach:socket', { detail: JSON.stringify(items) }));
      }
    } catch (err) {
      console.error('[vgc-coach]', err);
    }
  }

  window.WebSocket = new Proxy(Native, {
    construct(target, args, newTarget) {
      const socket = Reflect.construct(target, args, newTarget);
      socket.addEventListener('message', onMessage);
      return socket;
    },
  });
})();
