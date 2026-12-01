// Built by Hari - MIT License
'use strict';
// The window loads the kit's browser modules (ui, face) as plain files. This copies them into src/vendor/
// so the packaged app has them. Run by `npm start` and `npm run dist`. src/vendor is not committed.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
function pkgDir(name) {
  for (const base of [path.join(root, 'node_modules'), path.join(root, '..', 'node_modules'), path.join(root, '..', 'packages')]) {
    const p = path.join(base, ...name.split('/'));
    if (fs.existsSync(path.join(p, 'package.json'))) return fs.realpathSync(p);
  }
  throw new Error('cannot find ' + name + ': run npm install');
}
const SKIP = new Set(['test', 'examples', 'node_modules', 'demo.html', 'demo.js', 'demo-api.js', 'SWIFT-PORT.md', 'API.md']);
function copy(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    if (e.isDirectory()) copy(path.join(src, e.name), path.join(dst, e.name));
    else fs.copyFileSync(path.join(src, e.name), path.join(dst, e.name));
  }
}
const out = path.join(root, 'src', 'vendor');
fs.rmSync(out, { recursive: true, force: true });
copy(pkgDir('@builtbyhari/ui'), path.join(out, 'ui'));
copy(pkgDir('@builtbyhari/face'), path.join(out, 'face'));
// the UI package reads its strings from the kit's locales/en.json
const kitLocale = path.join(pkgDir('@builtbyhari/ui'), '..', '..', 'locales', 'en.json');
if (fs.existsSync(kitLocale)) { fs.mkdirSync(path.join(out, 'locales'), { recursive: true }); fs.copyFileSync(kitLocale, path.join(out, 'locales', 'en.json')); }
console.log('vendored ui + face into src/vendor');
