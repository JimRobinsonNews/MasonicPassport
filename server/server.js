// Masonic Passport: zero-dependency self-hosted server (Node 20+).
//   PORT=8787  HOST=127.0.0.1  PASSPORT_PIN=1234  DATA_DIR=./data  node server/server.js
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const wallet = require('./pass');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const PHOTO_DIR = path.join(DATA_DIR, 'photos');
const DB_FILE = path.join(DATA_DIR, 'passport.json');
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const PIN = process.env.PASSPORT_PIN || '';

fs.mkdirSync(PHOTO_DIR, { recursive: true });

// ---------- storage (single JSON file, atomic writes) ----------
const EMPTY = () => ({ profile: { name: '', lodge: '', createdAt: new Date().toISOString() }, visits: {}, custom: {} });
let db = EMPTY();
try {
  db = { ...EMPTY(), ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) };
  fs.copyFileSync(DB_FILE, DB_FILE + '.bak');
} catch (e) {
  if (e.code !== 'ENOENT') console.error('Could not read passport.json:', e.message);
}
let saving = Promise.resolve();
function save() {
  saving = saving.then(async () => {
    const tmp = DB_FILE + '.tmp';
    await fs.promises.writeFile(tmp, JSON.stringify(db, null, 1));
    await fs.promises.rename(tmp, DB_FILE);
  }).catch((e) => console.error('save failed', e));
  return saving;
}

// drop photos uploaded but never attached to a saved entry (older than a day)
function sweepOrphans() {
  const used = new Set(Object.values(db.visits).flatMap((v) => v.photos || []));
  for (const f of fs.readdirSync(PHOTO_DIR)) {
    const fp = path.join(PHOTO_DIR, f);
    if (PHOTO_RE.test(f) && !used.has(f) && Date.now() - fs.statSync(fp).mtimeMs > 864e5) fs.unlinkSync(fp);
  }
}

// ---------- auth (optional PIN -> signed cookie) ----------
let secret;
const SECRET_FILE = path.join(DATA_DIR, '.secret');
try { secret = fs.readFileSync(SECRET_FILE); } catch { secret = crypto.randomBytes(32); fs.writeFileSync(SECRET_FILE, secret, { mode: 0o600 }); }
const sign = (v) => crypto.createHmac('sha256', secret).update(v).digest('hex');
const COOKIE = 'mp_session';
function makeToken() { const exp = Date.now() + 90 * 864e5; return `${exp}.${sign(String(exp))}`; }
function authed(req) {
  if (!PIN) return true;
  const m = /(?:^|;\s*)mp_session=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = Buffer.from(sign(exp)); const got = Buffer.from(sig);
  return good.length === got.length && crypto.timingSafeEqual(good, got);
}
// Failed-PIN throttle: 5 wrong guesses per client, then locked for 10 minutes from the first miss.
// Behind a reverse proxy on this machine (Tailscale serve, Caddy, cloudflared) every connection
// comes from 127.0.0.1, so we key on the client identity the proxy reports instead. Forwarded
// headers are trusted ONLY when the TCP peer is loopback; otherwise a remote client could spoof them.
const fails = new Map(); // client -> {n, first}
const WINDOW = 10 * 60e3, MAX_FAILS = 5;
function clientKey(req) {
  const peer = req.socket.remoteAddress || '';
  if (peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1') {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim(); // last hop = added by our proxy
    return xff || String(req.headers['cf-connecting-ip'] || '') || String(req.headers['tailscale-user-login'] || '') || peer;
  }
  return peer;
}
function live(ip) { const f = fails.get(ip); if (f && Date.now() - f.first > WINDOW) { fails.delete(ip); return null; } return f || null; }
function throttled(ip) { const f = live(ip); return !!f && f.n >= MAX_FAILS; }
function noteFail(ip) { const f = live(ip) || { n: 0, first: Date.now() }; f.n++; fails.set(ip, f); if (fails.size > 1000) for (const k of fails.keys()) { live(k); } }

// ---------- helpers ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon' };
const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY' };
function send(res, code, body, headers = {}) {
  const isObj = body !== null && typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(code, { ...SEC, ...(isObj ? { 'Content-Type': 'application/json; charset=utf-8' } : {}), ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(Object.assign(new Error('too large'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const VISIT_LEVELS = ['flyby', 'tour', 'tyled', 'degree'];
const PHOTO_RE = /^[a-f0-9]{24}\.jpg$/;

function cleanVisit(b, existing) {
  const people = (Array.isArray(b.people) ? b.people : []).slice(0, 40).map((p) => ({
    name: str(p.name, 100), role: str(p.role, 80), lodge: str(p.lodge, 120),
    email: str(p.email, 120), phone: str(p.phone, 40), notes: str(p.notes, 400),
  })).filter((p) => p.name);
  const own = new Set(existing ? existing.photos : []);
  const photos = (Array.isArray(b.photos) ? b.photos : []).filter((f) => PHOTO_RE.test(f) && fs.existsSync(path.join(PHOTO_DIR, f))).slice(0, 12);
  return {
    lodgeId: str(b.lodgeId, 64), name: str(b.name, 140), city: str(b.city, 80), cc: str(b.cc, 4), jur: str(b.jur, 12),
    lat: num(b.lat), lon: num(b.lon),
    date: isDate(b.date) ? b.date : new Date().toISOString().slice(0, 10),
    revisits: (Array.isArray(b.revisits) ? b.revisits : []).filter(isDate).slice(0, 100),
    level: VISIT_LEVELS.includes(b.level) ? b.level : 'tour',
    notes: str(b.notes, 4000), occasion: str(b.occasion, 120), wouldReturn: !!b.wouldReturn,
    people, photos, _removed: [...own].filter((f) => !photos.includes(f)),
    updatedAt: new Date().toISOString(),
  };
}

// ---------- place search (proxied to OpenStreetMap Nominatim: 1 req/sec, cached) ----------
const geoCache = new Map(); let geoNext = 0;
async function geocode(q) {
  const key = q.toLowerCase();
  if (geoCache.has(key)) return geoCache.get(key);
  const wait = geoNext - Date.now(); geoNext = Math.max(Date.now(), geoNext) + 1100;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const r = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q, format: 'jsonv2', addressdetails: '1', limit: '6', 'accept-language': 'en' }),
    { headers: { 'User-Agent': 'MasonicPassport/0.1 (self-hosted personal app)' }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw Object.assign(new Error('Place search is unavailable right now.'), { code: 502 });
  const out = (await r.json()).map((x) => {
    const a = x.address || {};
    return { label: x.display_name.slice(0, 160), lat: Number(x.lat), lon: Number(x.lon), name: x.category === 'amenity' || x.category === 'building' || x.category === 'office' ? (x.name || '') : '',
      city: a.city || a.town || a.village || a.municipality || a.hamlet || a.county || '', cc: (a.country_code || '').toUpperCase(), jur: ['US', 'CA'].includes((a.country_code || '').toUpperCase()) ? a['ISO3166-2-lvl4'] || '' : '' }; // jurisdictions = states/provinces for US/CA only, like the bundled data
  });
  geoCache.set(key, out); if (geoCache.size > 500) geoCache.delete(geoCache.keys().next().value);
  return out;
}

// ---------- API ----------
async function api(req, res, url) {
  const ip = clientKey(req);
  if (url.pathname === '/api/session' && req.method === 'GET') return send(res, 200, { pinRequired: !!PIN, authed: authed(req) });
  if (url.pathname === '/api/login' && req.method === 'POST') {
    if (throttled(ip)) return send(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
    let b = {}; try { b = JSON.parse((await readBody(req, 2048)).toString()); } catch {}
    const a = Buffer.from(String(b.pin || '')); const p = Buffer.from(PIN);
    if (PIN && a.length === p.length && crypto.timingSafeEqual(a, p)) {
      fails.delete(ip);
      return send(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=${makeToken()}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${90 * 86400}` });
    }
    noteFail(ip); return send(res, 401, { error: 'Incorrect PIN' });
  }
  if (url.pathname === '/api/logout' && req.method === 'POST')
    return send(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0` });
  if (!authed(req)) return send(res, 401, { error: 'auth' });

  if (url.pathname === '/api/pass/status' && req.method === 'GET') { const c = wallet.config(DATA_DIR); return send(res, 200, { configured: c.ok, missing: c.missing }); }
  if (url.pathname === '/api/pass' && req.method === 'GET') {
    const c = wallet.config(DATA_DIR);
    if (!c.ok) return send(res, 501, { error: 'Wallet signing is not set up. Missing: ' + c.missing.join(', ') });
    if (!db.profile.name) return send(res, 400, { error: 'Add your name under \u201cAbout you\u201d first.' });
    const vs = Object.values(db.visits), n = vs.length;
    const lvl = [[0, 'Newly Passported'], [1, 'Wayfarer'], [5, 'Sojourner'], [10, 'Traveller'], [25, 'Wide Traveller'], [50, 'Far Traveller'], [100, 'Citizen of the World']].filter(([t]) => n >= t).pop()[1];
    const stats = { level: lvl, lodges: n, countries: new Set(vs.map((v) => v.cc).filter(Boolean)).size, jurisdictions: new Set(vs.map((v) => v.jur || (v.cc ? 'C-' + v.cc : '')).filter(Boolean)).size };
    return send(res, 200, wallet.build(db.profile, stats, c), { 'Content-Type': 'application/vnd.apple.pkpass', 'Content-Disposition': 'attachment; filename="masonic-passport.pkpass"' });
  }
  if (url.pathname === '/api/geocode' && req.method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 150);
    if (q.length < 3) return send(res, 400, { error: 'Type at least 3 characters.' });
    return send(res, 200, await geocode(q));
  }

  if (url.pathname === '/api/state' && req.method === 'GET') return send(res, 200, db);
  if (url.pathname === '/api/export' && req.method === 'GET')
    return send(res, 200, db, { 'Content-Disposition': 'attachment; filename="masonic-passport-backup.json"' });

  if (url.pathname === '/api/profile' && req.method === 'PUT') {
    const b = JSON.parse((await readBody(req, 4096)).toString());
    db.profile = { ...db.profile, name: str(b.name, 80), lodge: str(b.lodge, 120), grandLodge: str(b.grandLodge, 120), email: str(b.email, 120), phone: str(b.phone, 40),
      resume: str(b.resume, 2000), shareEmail: !!b.shareEmail, sharePhone: !!b.sharePhone };
    await save(); return send(res, 200, db.profile);
  }
  if (url.pathname === '/api/lodge' && req.method === 'POST') {
    const b = JSON.parse((await readBody(req, 8192)).toString());
    const lat = num(b.lat), lon = num(b.lon);
    if (!str(b.name, 140) || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return send(res, 400, { error: 'Name and a location on the map are required.' });
    const id = 'c' + crypto.randomBytes(5).toString('hex');
    db.custom[id] = { id, name: str(b.name, 140), city: str(b.city, 80), cc: str(b.cc, 4).toUpperCase(), jur: str(b.jur, 12), lat, lon, street: '', web: '' };
    await save(); return send(res, 201, db.custom[id]);
  }
  const lm = /^\/api\/lodge\/(c[a-f0-9]{10})$/.exec(url.pathname);
  if (lm && req.method === 'DELETE') {
    const id = lm[1];
    const v = db.visits[id];
    if (v) { for (const f of v.photos || []) fs.promises.unlink(path.join(PHOTO_DIR, f)).catch(() => {}); delete db.visits[id]; }
    delete db.custom[id];
    await save(); return send(res, 200, { ok: true });
  }
  let m = /^\/api\/visit\/([^/]+)$/.exec(url.pathname);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (!ID_RE.test(id)) return send(res, 400, { error: 'bad id' });
    if (req.method === 'PUT') {
      const b = JSON.parse((await readBody(req, 512 * 1024)).toString());
      const v = cleanVisit({ ...b, lodgeId: id }, db.visits[id]);
      if (v.lat === null || v.lon === null || !v.name) return send(res, 400, { error: 'Lodge name and location are required.' });
      const removed = v._removed; delete v._removed;
      v.createdAt = db.visits[id]?.createdAt || v.updatedAt;
      db.visits[id] = v;
      for (const f of removed) fs.promises.unlink(path.join(PHOTO_DIR, f)).catch(() => {});
      await save(); return send(res, 200, v);
    }
    if (req.method === 'DELETE') {
      const old = db.visits[id];
      if (old) { for (const f of old.photos) fs.promises.unlink(path.join(PHOTO_DIR, f)).catch(() => {}); delete db.visits[id]; await save(); }
      return send(res, 200, { ok: true });
    }
  }
  if (url.pathname === '/api/photo' && req.method === 'POST') {
    const buf = await readBody(req, 12 * 1024 * 1024);
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return send(res, 415, { error: 'JPEG only (the app converts photos automatically).' });
    const name = crypto.randomBytes(12).toString('hex') + '.jpg';
    await fs.promises.writeFile(path.join(PHOTO_DIR, name), buf);
    return send(res, 201, { file: name });
  }
  return send(res, 404, { error: 'not found' });
}

// ---------- static ----------
function serveFile(req, res, file, extra = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    const ext = path.extname(file).toLowerCase();
    send(res, 200, fs.readFileSync(file), { 'Content-Type': MIME[ext] || 'application/octet-stream', ...extra });
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let m = /^\/photos\/([a-f0-9]{24}\.jpg)$/.exec(url.pathname);
    if (m) {
      if (!authed(req)) return send(res, 401, 'auth', { 'Content-Type': 'text/plain' });
      return serveFile(req, res, path.join(PHOTO_DIR, m[1]), { 'Cache-Control': 'private, max-age=31536000, immutable' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { 'Content-Type': 'text/plain' });
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.join(PUBLIC, rel);
    if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden', { 'Content-Type': 'text/plain' });
    const noCache = !rel.startsWith('/vendor/') && !rel.startsWith('/icons/'); // app files revalidate; vendored libs cache
    return serveFile(req, res, file, { 'Cache-Control': noCache ? 'no-cache' : 'public, max-age=3600' });
  } catch (e) {
    if (e.code === 413) return send(res, 413, { error: 'Upload too large' });
    if (e.code === 502 || e.name === 'TimeoutError') return send(res, 502, { error: 'Place search is unavailable right now.' });
    console.error(e);
    return send(res, e instanceof SyntaxError ? 400 : 500, { error: e instanceof SyntaxError ? 'Bad JSON' : 'Server error' });
  }
});
try { sweepOrphans(); } catch (e) { console.error('sweep failed', e.message); }
server.listen(PORT, HOST, () => {
  console.log(`Masonic Passport on http://${HOST}:${PORT}  (PIN ${PIN ? 'enabled' : 'DISABLED - set PASSPORT_PIN'})  data: ${DATA_DIR}`);
});
