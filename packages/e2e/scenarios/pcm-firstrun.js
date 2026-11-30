// Built by Hari - MIT License
// PC Manager first-run welcome: name, theme, the 4-step tour, done, then the compact home; it never shows again.
// Uses a temp profile and PCM_SKIP_FIRSTRUN=0 (welcome on). No old Hari's Gift install is present in a temp profile, so no migration screen.
'use strict';
const click = (name) => ({ click: { role: 'button', name }, label: `click ${name}` });
module.exports = {
  name: 'pcm-firstrun',
  appDir: process.env.PCM_DIR || 'G:/Developer/Projects/_wt/pcm-shell',
  env: (ctx) => ({ PCM_USER_DATA: ctx.userData, PCM_SKIP_FIRSTRUN: '0' }),
  steps: [
    { expect: { role: 'heading', name: 'Welcome to PC Manager' }, label: 'welcome opens first' },
    { type: { label: 'Your name', text: 'Sam' }, label: 'type a name' },
    { screenshot: 'name' },
    click('Next'),
    { click: { label: 'Dark' }, label: 'pick Dark' },
    { fn: async (ctx, page) => { if (await page.evaluate(() => document.documentElement.dataset.theme) !== 'dark') throw new Error('theme did not apply'); }, label: 'theme applied live' },
    { screenshot: 'theme' },
    click('Next'),
    { expect: { role: 'heading', name: 'Live tiles' }, label: 'tour 1: Live tiles' }, click('Next'),
    { expect: { role: 'heading', name: 'Game Mode' }, label: 'tour 2: Game Mode' }, click('Next'),
    { expect: { role: 'heading', name: 'Cleanup' }, label: 'tour 3: Cleanup' }, click('Next'),
    { expect: { role: 'heading', name: 'Health' }, label: 'tour 4: Health' }, click('Next'),
    { expect: { role: 'heading', name: 'You are all set' }, label: 'done card' },
    { expect: { role: 'link', name: 'Get HariAI' }, label: 'optional Get HariAI link' },
    { screenshot: 'done' },
    click('Done'),
    { expect: { css: '#cpu-n' }, label: 'compact home opens after the welcome', timeout: 20000 },
    { label: 'name, theme and firstRunDone were saved', fn: async (ctx, page) => {
        const s = await page.evaluate(async () => { const t = document.querySelector('meta[name="hg-token"]').content; return (await (await fetch('/api/settings', { headers: { 'X-HG-Token': t } })).json()).settings; });
        if (s.ui['ui.name'] !== 'Sam' || s.theme !== 'dark' || s.ui['ui.firstRunDone'] !== true) throw new Error(JSON.stringify({ name: s.ui['ui.name'], theme: s.theme, done: s.ui['ui.firstRunDone'] }));
      } },
    { screenshot: 'home' },
    { label: 'Show the tour again reopens it', fn: async (ctx, page) => {
        await page.locator('#prefs summary').click();
        await page.locator('#p-tour').click();
        await page.getByRole('heading', { name: 'Welcome to PC Manager' }).first().waitFor({ timeout: 15000 });
      } },
    { screenshot: 'tour-again' },
  ],
};
