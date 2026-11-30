// Built by Hari - MIT License
'use strict';
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

module.exports = {
  id: 'S09', title: 'Nearby file send between PC and Mac with a PIN (LocalSend protocol over HTTPS on loopback)',
  covers: ['PIN required', 'wrong PIN', 'both directions', 'integrity', 'hostile file names', 'declined transfer', 'trusted device skips PIN', 'no overwrite'],
  async run(ctx) {
    const mac = await ctx.device('mac-hub', 'mac');
    const pc = await ctx.device('pc', 'pc');
    const stranger = await ctx.device('stranger', 'pc');
    const m = await mac.rpc('nearbyStart', { pin: '482915' });
    const p = await pc.rpc('nearbyStart', { pin: '730164' });
    await stranger.rpc('nearbyStart', { pin: false });
    ctx.check('both receivers show a 6-digit PIN to their owner', /^\d{6}$/.test(m.pin) && /^\d{6}$/.test(p.pin));

    const hello = { name: 'hello.txt', b64: Buffer.from('hello from the PC').toString('base64') };
    const wrong = await pc.rpc('nearbySend', { host: '127.0.0.1', port: m.port, files: [hello], pin: '111111' });
    ctx.check('wrong PIN: refused with pin_required_or_invalid', wrong.ok === false && wrong.code === 'pin_required_or_invalid', JSON.stringify(wrong));
    const none = await pc.rpc('nearbySend', { host: '127.0.0.1', port: m.port, files: [hello] });
    ctx.check('no PIN: refused', none.ok === false && none.code === 'pin_required_or_invalid', JSON.stringify(none));
    ctx.check('nothing arrived on the Mac yet', Object.keys((await mac.rpc('nearbyInbox')).files).length === 0);

    const ok = await pc.rpc('nearbySend', { host: '127.0.0.1', port: m.port, files: [hello], pin: m.pin });
    ctx.check('right PIN: the file is sent', ok.ok === true && ok.sent.includes('hello.txt'), JSON.stringify(ok));
    let inbox = await mac.rpc('nearbyInbox');
    ctx.check('the Mac received it byte for byte and its owner was asked (onIncoming saw the PC and the file name)', inbox.files['hello.txt'] === sha(Buffer.from('hello from the PC')) && inbox.incoming[0].from === 'pc' && inbox.incoming[0].files[0] === 'hello.txt', JSON.stringify(inbox));

    // a 3 MB random file, integrity by hash
    const big = crypto.randomBytes(3 * 1024 * 1024);
    const bigSend = await pc.rpc('nearbySend', { host: '127.0.0.1', port: m.port, files: [{ name: 'big.bin', b64: big.toString('base64') }], pin: m.pin });
    inbox = await mac.rpc('nearbyInbox');
    ctx.check('3 MB random file arrives with the same SHA-256 and no .part file left', bigSend.ok && inbox.files['big.bin'] === sha(big) && !Object.keys(inbox.files).some((f) => f.endsWith('.part')));

    // same name again is not overwritten
    await pc.rpc('nearbySend', { host: '127.0.0.1', port: m.port, files: [{ name: 'hello.txt', b64: Buffer.from('second').toString('base64') }], pin: m.pin });
    inbox = await mac.rpc('nearbyInbox');
    ctx.check('a second file with the same name is kept separately, the first is not overwritten', inbox.files['hello.txt'] === sha(Buffer.from('hello from the PC')) && Object.keys(inbox.files).some((f) => /^hello \(1\)\.txt$/.test(f)), Object.keys(inbox.files).join(','));

    // hostile names
    await pc.rpc('nearbySend', { host: '127.0.0.1', port: m.port, files: [
      { name: '../../escape.txt', b64: Buffer.from('x').toString('base64') },
      { name: 'C:\\Windows\\System32\\evil.dll', b64: Buffer.from('y').toString('base64') },
      { name: 'CON', b64: Buffer.from('z').toString('base64') },
    ], pin: m.pin });
    const macFiles = Object.keys(await mac.rpc('dirSnapshot'));
    const outside = macFiles.filter((f) => !f.startsWith('Nearby-in/') && !f.startsWith('nearby-id/') && /escape|evil|CON/i.test(f));
    ctx.check('hostile file names never land outside the Nearby inbox', outside.length === 0, outside.join(','));
    ctx.check('hostile names were stored under harmless names inside the inbox', macFiles.some((f) => f.startsWith('Nearby-in/') && /escape/.test(f)) && !macFiles.some((f) => /\.\./.test(f)));

    // other direction, Mac -> PC, with the PC PIN
    const back = await mac.rpc('nearbySend', { host: '127.0.0.1', port: p.port, files: [{ name: 'from-mac.txt', b64: Buffer.from('hi PC').toString('base64') }], pin: p.pin });
    ctx.check('Mac -> PC works with the PC PIN', back.ok === true && (await pc.rpc('nearbyInbox')).files['from-mac.txt'] === sha(Buffer.from('hi PC')), JSON.stringify(back));

    // a person declines
    await pc.rpc('nearbyStop'); const pDeclines = await pc.rpc('nearbyStart', { pin: false, accept: false });
    const declined = await mac.rpc('nearbySend', { host: '127.0.0.1', port: pDeclines.port, files: [{ name: 'nope.txt', b64: Buffer.from('n').toString('base64') }] });
    ctx.check('a declined transfer is reported as rejected and writes nothing', declined.ok === false && declined.code === 'rejected' && !('nope.txt' in (await pc.rpc('nearbyInbox')).files), JSON.stringify(declined));

    // a device the owner trusts (own paired device) skips the PIN; a stranger still cannot
    await mac.rpc('nearbyStop'); const m2 = await mac.rpc('nearbyStart', { pin: '482915', trustedFingerprints: [pDeclines.fingerprint] });
    const trusted = await pc.rpc('nearbySend', { host: '127.0.0.1', port: m2.port, files: [{ name: 'trusted.txt', b64: Buffer.from('t').toString('base64') }] });
    ctx.check('a trusted (paired) device sends without typing the PIN', trusted.ok === true, JSON.stringify(trusted));
    const strangerTry = await stranger.rpc('nearbySend', { host: '127.0.0.1', port: m2.port, files: [{ name: 'stranger.txt', b64: Buffer.from('s').toString('base64') }] });
    ctx.check('a stranger still needs the PIN', strangerTry.ok === false && strangerTry.code === 'pin_required_or_invalid', JSON.stringify(strangerTry));
    ctx.check('only the trusted file arrived', Object.keys((await mac.rpc('nearbyInbox')).files).includes('trusted.txt') && !Object.keys((await mac.rpc('nearbyInbox')).files).includes('stranger.txt'));
    void path; void fs;
  },
};
