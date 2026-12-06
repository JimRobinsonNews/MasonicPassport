// Apple Wallet pass (.pkpass) generator: zero dependencies, signs with the system `openssl`.
// Needs (in DATA_DIR/pass/): pass.pem (Pass Type ID certificate), pass.key (its private key),
// wwdr.pem (Apple WWDR intermediate certificate); and env PASS_TYPE_ID, APPLE_TEAM_ID
// (and PASS_KEY_PASSPHRASE if the key is encrypted). See README.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ASSETS = path.join(__dirname, 'pass-assets');

function config(dataDir) {
  const dir = path.join(dataDir, 'pass');
  const files = { cert: path.join(dir, 'pass.pem'), key: path.join(dir, 'pass.key'), wwdr: path.join(dir, 'wwdr.pem') };
  const missing = Object.entries(files).filter(([, f]) => !fs.existsSync(f)).map(([k]) => k);
  if (!process.env.PASS_TYPE_ID) missing.push('PASS_TYPE_ID');
  if (!process.env.APPLE_TEAM_ID) missing.push('APPLE_TEAM_ID');
  return { ok: missing.length === 0, missing, files, dir };
}

// ---- minimal zip writer (stored, no compression) ----
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(entries) {
  const locals = [], centrals = []; let offset = 0;
  for (const [name, data] of entries) {
    const nm = Buffer.from(name), crc = crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt32LE(0x00210000, 10); // 1980-01-01
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt32LE(0x00210000, 12);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, nm, data); centrals.push(ch, nm); offset += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function sign(manifest, cfg) {
  const args = ['smime', '-binary', '-sign', '-md', 'sha256', '-signer', cfg.files.cert, '-inkey', cfg.files.key, '-certfile', cfg.files.wwdr, '-outform', 'DER', '-passin', 'env:PASS_KEY_PASSPHRASE'];
  const r = spawnSync('openssl', args, { input: manifest, env: { ...process.env, PASS_KEY_PASSPHRASE: process.env.PASS_KEY_PASSPHRASE || '' }, maxBuffer: 1 << 20 });
  if (r.status !== 0) throw new Error('Signing failed: ' + String(r.stderr).slice(0, 200));
  return r.stdout;
}

const vcard = (p) => ['BEGIN:VCARD', 'VERSION:3.0', `FN:${p.name}`, p.lodge && `ORG:${p.lodge}`, p.pastMaster && 'TITLE:Past Master', p.shareEmail && p.email && `EMAIL:${p.email}`, p.sharePhone && p.phone && `TEL:${p.phone}`, 'END:VCARD']
  .filter(Boolean).join('\r\n');

function build(profile, stats, cfg) {
  const p = profile;
  const back = [];
  if (p.shareEmail && p.email) back.push({ key: 'email', label: 'Email', value: p.email, dataDetectorTypes: ['PKDataDetectorTypeLink'] });
  if (p.sharePhone && p.phone) back.push({ key: 'phone', label: 'Phone', value: p.phone, dataDetectorTypes: ['PKDataDetectorTypePhoneNumber'] });
  if (p.grandLodge) back.push({ key: 'gl', label: 'Grand Lodge', value: p.grandLodge });
  if (p.resume) back.push({ key: 'resume', label: 'Masonic resume', value: p.resume });
  back.push({ key: 'about', label: 'About this card', value: 'A personal travel passport. It is self-reported and is not a dues card, a certificate or proof of membership. Always follow the visiting procedures of the lodge you attend.' });
  const pass = {
    formatVersion: 1, passTypeIdentifier: process.env.PASS_TYPE_ID, teamIdentifier: process.env.APPLE_TEAM_ID,
    serialNumber: 'passport-' + crypto.createHash('sha256').update(p.name + (p.email || '') + 'v1').digest('hex').slice(0, 16),
    organizationName: 'Masonic Passport', description: 'Masonic travel passport', logoText: 'Masonic Passport',
    foregroundColor: 'rgb(244,236,216)', backgroundColor: 'rgb(11,23,48)', labelColor: 'rgb(201,162,74)',
    generic: {
      primaryFields: [{ key: 'name', label: 'NAME', value: p.name + (p.pastMaster ? ', PM' : '') }],
      secondaryFields: [{ key: 'lodge', label: p.pastMaster ? 'HOME LODGE \u00b7 PAST MASTER' + (p.pmYear ? ' ' + p.pmYear : '') : 'HOME LODGE', value: p.lodge || '-' }, { key: 'level', label: 'TRAVELLER', value: stats.level }],
      auxiliaryFields: [{ key: 'lodges', label: 'LODGES', value: stats.lodges }, { key: 'juris', label: 'JURISDICTIONS', value: stats.jurisdictions }, { key: 'countries', label: 'COUNTRIES', value: stats.countries }],
      backFields: back,
    },
    barcodes: [{ format: 'PKBarcodeFormatQR', message: vcard(p), messageEncoding: 'utf-8', altText: 'Scan to save contact' }],
  };
  const files = new Map([['pass.json', Buffer.from(JSON.stringify(pass))]]);
  for (const f of fs.readdirSync(ASSETS)) files.set(f, fs.readFileSync(path.join(ASSETS, f)));
  const manifest = {}; for (const [n, d] of files) manifest[n] = crypto.createHash('sha1').update(d).digest('hex');
  const mbuf = Buffer.from(JSON.stringify(manifest));
  files.set('manifest.json', mbuf); files.set('signature', sign(mbuf, cfg));
  return zip([...files]);
}
module.exports = { config, build };
