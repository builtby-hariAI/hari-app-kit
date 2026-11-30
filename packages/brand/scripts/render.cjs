// Rasterise SVG masters to PNG using Electron (headless). Usage: electron scripts/render.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), out = path.join(root, 'out', 'png');
const SIZES = [16, 24, 32, 48, 64, 128, 180, 192, 256, 512, 1024];
const jobs = [];
for (const n of ['pc-manager', 'hariai']) {
  const svg = fs.readFileSync(path.join(root, 'src', n + '.svg'), 'utf8');
  for (const s of SIZES) jobs.push([`${n}-${s}.png`, svg, s]);
  const full = svg.replace(/(id="bg"[^>]*?) rx="\d+"/, '$1'); // iOS applies its own corner mask
  for (const s of [180, 192, 512]) jobs.push([`${n}-ios-${s}.png`, full, s]);
}
for (const n of ['tray-pc-manager', 'tray-hariai']) {
  const svg = fs.readFileSync(path.join(root, 'src', n + '.svg'), 'utf8');
  jobs.push([`${n}Template.png`, svg, 16], [`${n}Template@2x.png`, svg, 32]);
}
const badge = fs.readFileSync(path.join(root, 'src', 'built-by-hari.svg'), 'utf8');
jobs.push(['built-by-hari.png', badge, 220, 56], ['built-by-hari@2x.png', badge, 440, 112]);
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  fs.mkdirSync(out, { recursive: true });
  const win = new BrowserWindow({ width: 1100, height: 1100, show: false, transparent: true, frame: false, useContentSize: true });
  for (const [name, svg, w, h = w] of jobs) {
    const html = `<style>html,body{margin:0;background:transparent;overflow:hidden}svg{display:block;width:${w}px;height:${h}px}</style>${svg}`;
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    await new Promise(r => setTimeout(r, 120));
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h });
    fs.writeFileSync(path.join(out, name), img.toPNG());
  }
  app.quit();
});
