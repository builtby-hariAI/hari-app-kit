// Built by Hari - MIT License
'use strict';
const fs = require('node:fs');

const DEFAULTS = { showBuiltByHari: true, beta: false };

/** Tiny JSON settings store. Unknown keys are dropped, bad files fall back to defaults. */
function createSettings(file) {
  let data = { ...DEFAULTS };
  try { data = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* first run */ }
  return {
    get: () => ({ ...data }),
    set(key, value) {
      if (!(key in DEFAULTS) || typeof value !== typeof DEFAULTS[key]) return false;
      data[key] = value;
      try { fs.writeFileSync(file, JSON.stringify(data, null, 2)); } catch { /* read-only profile */ }
      return true;
    },
  };
}

module.exports = { createSettings, DEFAULTS };
