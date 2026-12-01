// Built by Hari - MIT License
// PC Manager click-through: opens, live CPU tile, Settings, theme toggle, RAM after 60 s.
'use strict';
const path = require('path');
const theme = async (page) => page.evaluate(() => document.documentElement.getAttribute('data-theme'));
module.exports = {
  name: 'pcm',
  appDir: process.env.PCM_DIR || 'G:/Developer/Projects/_wt/pcm-features',
  env: (ctx) => ({ PCM_USER_DATA: ctx.userData, PCM_SKIP_FIRSTRUN: '1' }),   // temp profile, no first-run/migrate prompts
  steps: [
    { expect: { role: 'button', name: 'Theme' }, label: 'home window rendered' },
    { expectNumber: { css: '#cpu-n' }, label: 'live CPU tile shows a number' },
    { screenshot: 'home' },
    { click: { css: '#prefs summary' }, label: 'open Settings' },
    { expect: { label: 'Tell me when temperatures are high' }, label: 'Settings fields visible' },
    { screenshot: 'settings' },
    { label: 'theme toggles', fn: async (ctx, page) => {
        const before = await theme(page);
        await page.locator('#theme').click(); await page.waitForTimeout(500);
        const mid = await theme(page);
        if (before === mid) throw new Error(`theme stayed ${before}`);
        ctx.extra.mid = mid;
      } },
    { screenshot: 'theme-flipped' },
    { label: 'theme toggles back', fn: async (ctx, page) => {
        await page.locator('#theme').click(); await page.waitForTimeout(500);
        if (await theme(page) === ctx.extra.mid) throw new Error('did not flip back');
      } },
    { ram: 60 },
    { screenshot: 'after-60s' },
  ],
};
