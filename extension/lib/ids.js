(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});
  VGC.toID = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  VGC.respace = (s) => String(s || '').replace(/([a-z0-9])(?=[A-Z])|([A-Z])(?=[A-Z][a-z])/g, '$1$2 ');
})();
