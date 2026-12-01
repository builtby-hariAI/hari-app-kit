// Built by Hari - MIT License
'use strict';
// Update trust. The public key is NOT secret: paste the one printed by `node scripts/gen-update-key.js <private folder>`.
// Releases are signed with the matching private key (scripts/sign-update.js). Empty key = updates stay off.
module.exports = {
  owner: 'builtby-hariAI',
  repo: 'hari-app-template',
  publicKey: '', // base64, 32 bytes (Ed25519)
};
