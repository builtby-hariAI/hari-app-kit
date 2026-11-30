// Packs rendered PNGs into .ico / .icns and the favicon + iOS + tray sets. Run after render.cjs.
import fs from 'node:fs';
import path from 'node:path';
const root = path.join(import.meta.dirname, '..'), png = path.join(root, 'out', 'png');
const rd = (f) => fs.readFileSync(path.join(png, f));
const cp = (a, b) => fs.copyFileSync(a, b);

function ico(name, sizes, file) {
  const imgs = sizes.map((s) => rd(`${name}-${s}.png`));
  const h = Buffer.alloc(6 + 16 * sizes.length);
  h.writeUInt16LE(1, 2);
  h.writeUInt16LE(sizes.length, 4);
  let off = h.length;
  sizes.forEach((s, i) => {
    const o = 6 + 16 * i;
    h[o] = h[o + 1] = s >= 256 ? 0 : s;
    h.writeUInt16LE(1, o + 4);
    h.writeUInt16LE(32, o + 6);
    h.writeUInt32LE(imgs[i].length, o + 8);
    h.writeUInt32LE(off, o + 12);
    off += imgs[i].length;
  });
  fs.writeFileSync(file, Buffer.concat([h, ...imgs]));
}

function icns(name, file) {
  // ic11-ic14 are the retina (@2x) slots of 16/32/128/256
  const types = [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024],
    ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512]];
  const parts = types.map(([t, s]) => {
    const d = rd(`${name}-${s}.png`), h = Buffer.alloc(8);
    h.write(t, 0, 'ascii');
    h.writeUInt32BE(d.length + 8, 4);
    return Buffer.concat([h, d]);
  });
  const body = Buffer.concat(parts), h = Buffer.alloc(8);
  h.write('icns', 0, 'ascii');
  h.writeUInt32BE(body.length + 8, 4);
  fs.writeFileSync(file, Buffer.concat([h, body]));
}

for (const n of ['pc-manager', 'hariai']) {
  const d = path.join(root, 'out', n);
  for (const sub of ['favicon', 'ios', 'tray']) fs.mkdirSync(path.join(d, sub), { recursive: true });
  ico(n, [16, 24, 32, 48, 64, 128, 256], path.join(d, 'icon.ico'));
  icns(n, path.join(d, 'icon.icns'));
  for (const s of [16, 32, 48, 64, 128, 180, 192, 256, 512, 1024]) cp(path.join(png, `${n}-${s}.png`), path.join(d, `icon-${s}.png`));
  ico(n, [16, 32, 48], path.join(d, 'favicon', 'favicon.ico'));
  cp(path.join(root, 'src', n + '.svg'), path.join(d, 'favicon', 'favicon.svg'));
  for (const s of [16, 32, 48, 192, 512]) cp(path.join(png, `${n}-${s}.png`), path.join(d, 'favicon', `favicon-${s}.png`));
  for (const s of [180, 192, 512]) cp(path.join(png, `${n}-ios-${s}.png`), path.join(d, 'ios', `icon-ios-${s}.png`));
  cp(path.join(png, `${n}-ios-180.png`), path.join(d, 'favicon', 'apple-touch-icon.png'));
  for (const sfx of ['Template', 'Template@2x']) cp(path.join(png, `tray-${n}${sfx}.png`), path.join(d, 'tray', `trayIcon${sfx}.png`));
  fs.writeFileSync(path.join(d, 'favicon', 'head.html'),
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml">\n<link rel="icon" href="/favicon.ico" sizes="48x48">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n');
}
console.log('built');
