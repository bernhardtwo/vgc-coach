// Packs the pinned @smogon/calc of the sidecar into one file for the background
// page. The browser bundle it publishes keeps a require() call and does not load.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const VERSION = '0.11.0';
const root = path.join(import.meta.dirname, '../../node/node_modules/@smogon/calc');
const { version, license } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (version !== VERSION) throw new Error(`@smogon/calc ${version}, expected ${VERSION}`);

const ids = new Map();
const modules = [];
function add(file) {
  if (ids.has(file)) return ids.get(file);
  const id = modules.length;
  ids.set(file, id);
  modules.push('');
  const resolve = createRequire(file).resolve;
  const code = fs
    .readFileSync(file, 'utf8')
    .replace(/^\/\/# sourceMappingURL=.*$/m, '')
    .replace(/require\((["'])(\.[^"']*)\1\)/g, (_, q, name) => `require(${add(resolve(name))})`);
  modules[id] = `function (module, exports, require) {\n${code.trim()}\n}`;
  return id;
}
const entry = add(path.join(root, 'dist/index.js'));
const out = `// @smogon/calc ${version} (${license}), https://github.com/smogon/damage-calc
// Packed by scripts/vendor-calc.mjs. Do not edit.
globalThis.SmogonCalc = (function (modules) {
  const cache = [];
  function load(id) {
    if (!cache[id]) modules[id]((cache[id] = { exports: {} }), cache[id].exports, load);
    return cache[id].exports;
  }
  return load(${entry});
})([
${modules.join(',\n')}
]);
`;
fs.writeFileSync(path.join(import.meta.dirname, '../vendor/smogon-calc.js'), out);
console.log(`${modules.length} modules, ${out.length} bytes`);
