// Masonic Passport: zero-dependency self-hosted server (Node 20+).
//   Single user:  PASSPORT_PIN=1234 node server/server.js
//   Membership:   ADMIN_PIN=<long secret> [BASE_PATH=/passport] node server/server.js   (admin page at /admin.html issues one access code per verified member)
//   Also: PORT=8787  HOST=127.0.0.1  DATA_DIR=./data  COOKIE_SECURE=1
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const wallet = require('./pass');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const USERS_DIR = path.join(DATA_DIR, 'users');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const PIN = process.env.PASSPORT_PIN || '';          // single-user mode: one shared PIN
const ADMIN_PIN = process.env.ADMIN_PIN || '';       // membership mode: admin page + one access code per member
const MULTI = !!ADMIN_PIN;
const BASE = (process.env.BASE_PATH || '').replace(/\/+$/, ''); // e.g. /passport when hosted under a site subpath
const COOKIE_PATH = BASE || '/';
const TRUST_FORWARDED = process.env.TRUST_FORWARDED === '1'; // behind a trusted web-server proxy (e.g. the WordPress site forwarding /passport)

fs.mkdirSync(DATA_DIR, { recursive: true });
if (MULTI) fs.mkdirSync(USERS_DIR, { recursive: true }); else fs.mkdirSync(path.join(DATA_DIR, 'photos'), { recursive: true });

const PHOTO_RE = /^[a-f0-9]{24}\.jpg$/;
const UID_RE = /^u[a-f0-9]{8}$/;

// ---------- storage: one JSON file + photo folder per member (atomic writes) ----------
const EMPTY = () => ({ profile: { name: '', lodge: '', createdAt: new Date().toISOString() }, visits: {}, custom: {} });
class Store {
  constructor(dir, seed) {
    this.dir = dir; this.photoDir = path.join(dir, 'photos'); this.file = path.join(dir, 'passport.json');
    fs.mkdirSync(this.photoDir, { recursive: true });
    this.db = EMPTY();
    try { this.db = { ...EMPTY(), ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; fs.copyFileSync(this.file, this.file + '.bak'); }
    catch (e) { if (e.code !== 'ENOENT') console.error('Could not read', this.file, e.message); else if (seed) Object.assign(this.db.profile, seed); }
    this.saving = Promise.resolve();
    try { this.sweepOrphans(); } catch (e) { console.error('sweep failed', e.message); }
  }
  save() {
    this.saving = this.saving.then(async () => {
      const tmp = this.file + '.tmp';
      await fs.promises.writeFile(tmp, JSON.stringify(this.db, null, 1));
      await fs.promises.rename(tmp, this.file);
    }).catch((e) => console.error('save failed', e));
    return this.saving;
  }
  // drop photos uploaded but never attached to a saved entry (older than a day)
  sweepOrphans() {
    const used = new Set(Object.values(this.db.visits).flatMap((v) => v.photos || []));
    for (const f of fs.readdirSync(this.photoDir)) {
      const fp = path.join(this.photoDir, f);
      if (PHOTO_RE.test(f) && !used.has(f) && Date.now() - fs.statSync(fp).mtimeMs > 864e5) fs.unlinkSync(fp);
    }
  }
}
const stores = new Map();
function storeFor(uid) {
  let s = stores.get(uid);
  if (!s) {
    if (!MULTI) s = new Store(DATA_DIR);
    else { const u = users.users[uid]; s = new Store(path.join(USERS_DIR, uid), u ? { name: u.name, lodge: u.lodge || '' } : null); }
    stores.set(uid, s);
  }
  return s;
}

// ---------- members (membership mode) ----------
let users = { users: {} };
try { users = { users: {}, ...JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')) }; } catch (e) { if (e.code !== 'ENOENT') console.error('Could not read users.json:', e.message); }
let usersSaving = Promise.resolve();
function saveUsers() {
  usersSaving = usersSaving.then(async () => {
    const tmp = USERS_FILE + '.tmp';
    await fs.promises.writeFile(tmp, JSON.stringify(users, null, 1), { mode: 0o600 });
    await fs.promises.rename(tmp, USERS_FILE);
  }).catch((e) => console.error('save users failed', e));
  return usersSaving;
}

// ---------- auth ----------
let secret;
const SECRET_FILE = path.join(DATA_DIR, '.secret');
try { secret = fs.readFileSync(SECRET_FILE); } catch { secret = crypto.randomBytes(32); fs.writeFileSync(SECRET_FILE, secret, { mode: 0o600 }); }
const sign = (v) => crypto.createHmac('sha256', secret).update(v).digest('hex');
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const COOKIE = 'mp_session', ADMIN_COOKIE = 'mp_admin';
const cookieOf = (req, name) => { const m = new RegExp('(?:^|;\\s*)' + name + '=([^;]+)').exec(req.headers.cookie || ''); return m ? m[1] : ''; };

// Member access codes: 10 characters from an alphabet without look-alikes (0/O, 1/I/L), shown once, stored only as an HMAC.
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode() { let c = ''; for (const b of crypto.randomBytes(10)) c += CODE_CHARS[b % CODE_CHARS.length]; return c.slice(0, 5) + '-' + c.slice(5); }
const normCode = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashCode = (v) => sign('code:' + normCode(v));
function findByCode(code) {
  if (normCode(code).length !== 10) return null;
  const h = hashCode(code);
  for (const u of Object.values(users.users)) if (safeEq(u.hash, h)) return u;
  return null;
}

// session token: uid.gen.exp.sig  (gen bumps when a code is reset, which signs the old device out)
function makeToken(uid, gen) { const exp = Date.now() + 90 * 864e5; const body = `${uid}.${gen}.${exp}`; return `${body}.${sign(body)}`; }
function authed(req) { // -> member id, or null
  if (!MULTI && !PIN) return '_';
  const t = cookieOf(req, COOKIE).split('.');
  if (t.length !== 4) return null;
  const [uid, gen, exp, sig] = t;
  if (Number(exp) < Date.now() || !safeEq(sig, sign(`${uid}.${gen}.${exp}`))) return null;
  if (!MULTI) return uid === '_' ? uid : null;
  const u = users.users[uid];
  return u && !u.disabled && String(u.gen) === gen ? uid : null;
}
const makeAdminToken = () => { const exp = Date.now() + 12 * 3600e3; return `${exp}.${sign('admin.' + exp)}`; };
function adminAuthed(req) {
  if (!MULTI) return false;
  const [exp, sig] = cookieOf(req, ADMIN_COOKIE).split('.');
  return !!exp && !!sig && Number(exp) > Date.now() && safeEq(sig, sign('admin.' + exp));
}
function cookie(req, name, val, maxAge) {
  const peerLocal = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '');
  const secure = process.env.COOKIE_SECURE === '1' || (peerLocal && String(req.headers['x-forwarded-proto'] || '').split(',').pop().trim() === 'https');
  return `${name}=${val}; Path=${COOKIE_PATH}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

// Failed-login throttle: 5 wrong guesses per client, then locked for 10 minutes from the first miss.
// Behind a reverse proxy on this machine (Tailscale serve, Caddy, cloudflared) every connection
// comes from 127.0.0.1, so we key on the client identity the proxy reports instead. Forwarded
// headers are trusted ONLY when the TCP peer is loopback; otherwise a remote client could spoof them.
const fails = new Map(); // client -> {n, first}
const WINDOW = 10 * 60e3, MAX_FAILS = 5;
function clientKey(req) {
  const peer = req.socket.remoteAddress || '';
  if (TRUST_FORWARDED) { // first hop is the visitor as seen by the forwarding site; extra hops are added by hosting infrastructure
    const first = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (first) return first;
  }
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
  res.writeHead(code, { ...SEC, ...(isObj ? { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } : {}), ...headers });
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

function cleanVisit(b, existing, photoDir) {
  const people = (Array.isArray(b.people) ? b.people : []).slice(0, 40).map((p) => ({
    name: str(p.name, 100), role: str(p.role, 80), lodge: str(p.lodge, 120),
    email: str(p.email, 120), phone: str(p.phone, 40), notes: str(p.notes, 400),
  })).filter((p) => p.name);
  const own = new Set(existing ? existing.photos : []);
  const photos = (Array.isArray(b.photos) ? b.photos : []).filter((f) => PHOTO_RE.test(f) && fs.existsSync(path.join(photoDir, f))).slice(0, 12);
  return {
    lodgeId: str(b.lodgeId, 64), name: str(b.name, 140), city: str(b.city, 80), cc: str(b.cc, 4), jur: str(b.jur, 12),
    lat: num(b.lat), lon: num(b.lon),
    date: isDate(b.date) ? b.date : new Date().toISOString().slice(0, 10),
    revisits: (Array.isArray(b.revisits) ? b.revisits : []).filter(isDate).slice(0, 100),
    level: VISIT_LEVELS.includes(b.level) ? b.level : 'tour',
    notes: str(b.notes, 4000), occasion: str(b.occasion, 120), wouldReturn: !!b.wouldReturn, home: !!b.home,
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

// ---------- shared lodges: members submit, the admin approves ----------
const COMMUNITY_FILE = path.join(DATA_DIR, 'community.json');
let community = { items: {} };
try { community = { items: {}, ...JSON.parse(fs.readFileSync(COMMUNITY_FILE, 'utf8')) }; } catch (e) { if (e.code !== 'ENOENT') console.error('Could not read community.json:', e.message); }
let communitySaving = Promise.resolve();
function saveCommunity() {
  communitySaving = communitySaving.then(async () => {
    const tmp = COMMUNITY_FILE + '.tmp';
    await fs.promises.writeFile(tmp, JSON.stringify(community, null, 1));
    await fs.promises.rename(tmp, COMMUNITY_FILE);
  }).catch((e) => console.error('save community failed', e));
  return communitySaving;
}
let bundled = null;
function bundledLodges() {
  if (!bundled) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data', 'lodges.json'), 'utf8')); const f = d.fields;
      const ni = f.indexOf('name'), la = f.indexOf('lat'), lo = f.indexOf('lon');
      bundled = d.rows.map((r) => ({ name: r[ni], lat: r[la], lon: r[lo] }));
    } catch { bundled = []; }
  }
  return bundled;
}
function metres(a, b) {
  const R = 6371000, rad = Math.PI / 180, dLa = (b.lat - a.lat) * rad, dLo = (b.lon - a.lon) * rad;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function nearby(it) { // existing lodges within 400 m, so the admin can spot duplicates
  const out = [];
  for (const l of bundledLodges()) if (Math.abs(l.lat - it.lat) < 0.01 && Math.abs(l.lon - it.lon) < 0.01) { const m = metres(l, it); if (m < 400) out.push({ name: l.name, m: Math.round(m) }); }
  for (const o of Object.values(community.items)) if (o.id !== it.id && o.status === 'approved') { const m = metres(o, it); if (m < 400) out.push({ name: o.name + ' (shared)', m: Math.round(m) }); }
  return out.sort((a, b) => a.m - b.m).slice(0, 4);
}
function forgetSubmitter(uid) { // member left: drop their pending submissions, unlink approved ones from them
  for (const [id, it] of Object.entries(community.items)) if (it.by === uid) { if (it.status === 'approved') it.by = ''; else delete community.items[id]; }
  return saveCommunity();
}
const submissionView = (it) => ({ id: it.id, name: it.name, city: it.city, cc: it.cc, jur: it.jur, lat: it.lat, lon: it.lon, status: it.status, at: it.at, by: it.by ? (users.users[it.by]?.name || 'a former member') : '', near: it.status === 'pending' ? nearby(it) : [] });
function stateFor(uid, db) { // members see the review status of lodges they chose to share
  if (!MULTI) return db;
  const status = {}; for (const it of Object.values(community.items)) if (it.by === uid) status[it.srcId] = it.status;
  const custom = Object.fromEntries(Object.entries(db.custom).map(([k, c]) => [k, status[k] ? { ...c, shared: status[k] } : c]));
  return { ...db, custom };
}

// ---------- API ----------
const readJSON = async (req, limit) => JSON.parse((await readBody(req, limit)).toString() || '{}');
const publicUser = (u) => {
  let lodges = 0; try { lodges = Object.keys(storeFor(u.id).db.visits).length; } catch {}
  return { id: u.id, name: u.name, lodge: u.lodge || '', note: u.note || '', createdAt: u.createdAt, lastLogin: u.lastLogin || null, disabled: !!u.disabled, lodges };
};
const rmrf = (d) => fs.promises.rm(d, { recursive: true, force: true });

async function adminApi(req, res, url, ip) {
  const p = url.pathname;
  if (!MULTI) return send(res, 404, { error: 'Membership mode is off. Start the server with ADMIN_PIN set.' });
  if (p === '/api/admin/session' && req.method === 'GET') return send(res, 200, { authed: adminAuthed(req) });
  if (p === '/api/admin/login' && req.method === 'POST') {
    if (throttled(ip)) return send(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
    let b = {}; try { b = await readJSON(req, 2048); } catch {}
    if (safeEq(String(b.pin || ''), ADMIN_PIN)) { fails.delete(ip); return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, ADMIN_COOKIE, makeAdminToken(), 12 * 3600) }); }
    noteFail(ip); return send(res, 401, { error: 'Incorrect admin PIN' });
  }
  if (p === '/api/admin/logout' && req.method === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, ADMIN_COOKIE, '', 0) });
  if (!adminAuthed(req)) return send(res, 401, { error: 'auth' });
  // state-changing admin calls must come from this site (cookie is SameSite=Strict; this is belt and braces)
  if (req.method !== 'GET' && req.headers.origin && new URL(req.headers.origin).host !== ((TRUST_FORWARDED && req.headers['x-forwarded-host']) || req.headers.host)) return send(res, 403, { error: 'Cross-site request refused.' });

  if (p === '/api/admin/users' && req.method === 'GET')
    return send(res, 200, Object.values(users.users).sort((a, b) => a.name.localeCompare(b.name)).map(publicUser));
  if (p === '/api/admin/users' && req.method === 'POST') {
    const b = await readJSON(req, 4096);
    const name = str(b.name, 80);
    if (!name) return send(res, 400, { error: 'A name is required.' });
    const id = 'u' + crypto.randomBytes(4).toString('hex'), code = newCode();
    users.users[id] = { id, name, lodge: str(b.lodge, 120), note: str(b.note, 400), hash: hashCode(code), gen: 1, createdAt: new Date().toISOString(), disabled: false };
    await saveUsers();
    return send(res, 201, { user: publicUser(users.users[id]), code }); // the only time the code is ever visible
  }

  if (p === '/api/admin/submissions' && req.method === 'GET') {
    const all = Object.values(community.items).sort((a, b) => (b.at || '').localeCompare(a.at || ''));
    return send(res, 200, { pending: all.filter((i) => i.status === 'pending').map(submissionView), approved: all.filter((i) => i.status === 'approved').map(submissionView) });
  }
  const sm = /^\/api\/admin\/submissions\/(k[a-f0-9]{10})\/(approve|reject)$/.exec(p);
  if (sm && req.method === 'POST') {
    const it = community.items[sm[1]]; if (!it) return send(res, 404, { error: 'No such submission.' });
    const b = await readJSON(req, 4096);
    if (sm[2] === 'approve') { if (str(b.name, 140)) it.name = str(b.name, 140); if (typeof b.city === 'string') it.city = str(b.city, 80); it.status = 'approved'; it.reviewedAt = new Date().toISOString(); }
    else { it.status = 'rejected'; it.reviewedAt = new Date().toISOString(); }
    await saveCommunity(); return send(res, 200, submissionView(it));
  }
  const cm = /^\/api\/admin\/community\/(k[a-f0-9]{10})$/.exec(p);
  if (cm && req.method === 'DELETE') { delete community.items[cm[1]]; await saveCommunity(); return send(res, 200, { ok: true }); }
  const um = /^\/api\/admin\/users\/(u[a-f0-9]{8})(?:\/(reset|disable|enable))?$/.exec(p);
  if (um) {
    const u = users.users[um[1]];
    if (!u) return send(res, 404, { error: 'No such member.' });
    if (req.method === 'POST' && um[2] === 'reset') { const code = newCode(); u.hash = hashCode(code); u.gen++; await saveUsers(); return send(res, 200, { user: publicUser(u), code }); }
    if (req.method === 'POST' && (um[2] === 'disable' || um[2] === 'enable')) { u.disabled = um[2] === 'disable'; await saveUsers(); return send(res, 200, publicUser(u)); }
    if (req.method === 'PUT' && !um[2]) { const b = await readJSON(req, 4096); if (str(b.name, 80)) u.name = str(b.name, 80); u.lodge = str(b.lodge, 120); u.note = str(b.note, 400); await saveUsers(); return send(res, 200, publicUser(u)); }
    if (req.method === 'DELETE' && !um[2]) { // removes the member AND all of their passport data and photos
      delete users.users[u.id]; stores.delete(u.id); await saveUsers(); await forgetSubmitter(u.id); await rmrf(path.join(USERS_DIR, u.id));
      return send(res, 200, { ok: true });
    }
  }
  return send(res, 404, { error: 'not found' });
}

async function api(req, res, url) {
  const ip = clientKey(req);
  if (url.pathname.startsWith('/api/admin/')) return adminApi(req, res, url, ip);
  if (url.pathname === '/api/session' && req.method === 'GET') return send(res, 200, { pinRequired: MULTI || !!PIN, multi: MULTI, authed: !!authed(req) });
  if (url.pathname === '/api/login' && req.method === 'POST') {
    if (throttled(ip)) return send(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
    let b = {}; try { b = await readJSON(req, 2048); } catch {}
    if (MULTI) {
      const u = findByCode(b.pin);
      if (u && !u.disabled) { fails.delete(ip); u.lastLogin = new Date().toISOString(); saveUsers(); return send(res, 200, { ok: true, name: u.name }, { 'Set-Cookie': cookie(req, COOKIE, makeToken(u.id, u.gen), 90 * 86400) }); }
      noteFail(ip); return send(res, 401, { error: 'That access code isn’t valid, or has been turned off.' });
    }
    if (PIN && safeEq(String(b.pin || ''), PIN)) { fails.delete(ip); return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, COOKIE, makeToken('_', 0), 90 * 86400) }); }
    noteFail(ip); return send(res, 401, { error: 'Incorrect PIN' });
  }
  if (url.pathname === '/api/logout' && req.method === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, COOKIE, '', 0) });
  const uid = authed(req);
  if (!uid) return send(res, 401, { error: 'auth' });
  const S = storeFor(uid), db = S.db;

  if (url.pathname === '/api/account' && req.method === 'DELETE') { // a member erasing their own passport
    if (!MULTI) return send(res, 400, { error: 'Not available in single-user mode.' });
    delete users.users[uid]; stores.delete(uid); await saveUsers(); await forgetSubmitter(uid); await rmrf(path.join(USERS_DIR, uid));
    return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, COOKIE, '', 0) });
  }
  if (url.pathname === '/api/pass/status' && req.method === 'GET') { const c = wallet.config(DATA_DIR); return send(res, 200, { configured: c.ok, missing: c.missing }); }
  if (url.pathname === '/api/pass' && req.method === 'GET') {
    const c = wallet.config(DATA_DIR);
    if (!c.ok) return send(res, 501, { error: 'Wallet signing is not set up. Missing: ' + c.missing.join(', ') });
    if (!db.profile.name) return send(res, 400, { error: 'Add your name under “About you” first.' });
    const vs = Object.values(db.visits).filter((v) => !v.home), n = vs.length; // home-lodge records are not travel
    const lvl = [[0, 'Newly Passported'], [1, 'Wayfarer'], [5, 'Sojourner'], [10, 'Traveller'], [25, 'Wide Traveller'], [50, 'Far Traveller'], [100, 'Citizen of the World']].filter(([t]) => n >= t).pop()[1];
    const stats = { level: lvl, lodges: n, countries: new Set(vs.map((v) => v.cc).filter(Boolean)).size, jurisdictions: new Set(vs.map((v) => v.jur || (v.cc ? 'C-' + v.cc : '')).filter(Boolean)).size };
    return send(res, 200, wallet.build(db.profile, stats, c), { 'Content-Type': 'application/vnd.apple.pkpass', 'Content-Disposition': 'attachment; filename="masonic-passport.pkpass"' });
  }
  if (url.pathname === '/api/geocode' && req.method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 150);
    if (q.length < 3) return send(res, 400, { error: 'Type at least 3 characters.' });
    return send(res, 200, await geocode(q));
  }

  if (url.pathname === '/api/state' && req.method === 'GET') return send(res, 200, stateFor(uid, db));
  if (url.pathname === '/api/community' && req.method === 'GET') { // approved shared lodges from other members (your own are already in your list)
    if (!MULTI) return send(res, 200, []);
    return send(res, 200, Object.values(community.items).filter((i) => i.status === 'approved' && i.by !== uid).map(({ id, name, city, cc, jur, lat, lon }) => ({ id, name, city, cc, jur, lat, lon })));
  }
  if (url.pathname === '/api/export' && req.method === 'GET')
    return send(res, 200, db, { 'Content-Disposition': 'attachment; filename="masonic-passport-backup.json"' });

  if (url.pathname === '/api/profile' && req.method === 'PUT') {
    const b = await readJSON(req, 4096);
    db.profile = { ...db.profile, name: str(b.name, 80), lodge: str(b.lodge, 120), grandLodge: str(b.grandLodge, 120), email: str(b.email, 120), phone: str(b.phone, 40),
      resume: str(b.resume, 2000), pastMaster: !!b.pastMaster, pmYear: /^\d{4}$/.test(String(b.pmYear || '')) ? String(b.pmYear) : '', shareEmail: !!b.shareEmail, sharePhone: !!b.sharePhone };
    await S.save(); return send(res, 200, db.profile);
  }
  if (url.pathname === '/api/lodge' && req.method === 'POST') {
    const b = await readJSON(req, 8192);
    const lat = num(b.lat), lon = num(b.lon);
    if (!str(b.name, 140) || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return send(res, 400, { error: 'Name and a location on the map are required.' });
    const id = 'c' + crypto.randomBytes(5).toString('hex');
    db.custom[id] = { id, name: str(b.name, 140), city: str(b.city, 80), cc: str(b.cc, 4).toUpperCase(), jur: str(b.jur, 12), lat, lon, street: '', web: '' };
    let shared;
    if (MULTI && b.share === true) {
      const mine = Object.values(community.items).filter((i) => i.by === uid && i.status === 'pending');
      if (mine.length >= 10) return send(res, 429, { error: 'You have 10 lodges waiting for review. Please wait for those first.' });
      const kid = 'k' + crypto.randomBytes(5).toString('hex');
      community.items[kid] = { id: kid, srcId: id, name: db.custom[id].name, city: db.custom[id].city, cc: db.custom[id].cc, jur: db.custom[id].jur, lat, lon, status: 'pending', by: uid, at: new Date().toISOString() };
      await saveCommunity(); shared = 'pending';
    }
    await S.save(); return send(res, 201, shared ? { ...db.custom[id], shared } : db.custom[id]);
  }
  const rmPhoto = (f) => fs.promises.unlink(path.join(S.photoDir, f)).catch(() => {});
  const lm = /^\/api\/lodge\/(c[a-f0-9]{10})$/.exec(url.pathname);
  if (lm && req.method === 'DELETE') {
    const id = lm[1];
    const v = db.visits[id];
    if (v) { for (const f of v.photos || []) rmPhoto(f); delete db.visits[id]; }
    delete db.custom[id];
    if (MULTI) { let changed = false; for (const [k, it] of Object.entries(community.items)) if (it.by === uid && it.srcId === id && it.status !== 'approved') { delete community.items[k]; changed = true; } if (changed) await saveCommunity(); }
    await S.save(); return send(res, 200, { ok: true });
  }
  let m = /^\/api\/visit\/([^/]+)$/.exec(url.pathname);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (!ID_RE.test(id)) return send(res, 400, { error: 'bad id' });
    if (req.method === 'PUT') {
      const b = await readJSON(req, 512 * 1024);
      const v = cleanVisit({ ...b, lodgeId: id }, db.visits[id], S.photoDir);
      if (v.lat === null || v.lon === null || !v.name) return send(res, 400, { error: 'Lodge name and location are required.' });
      const removed = v._removed; delete v._removed;
      v.createdAt = db.visits[id]?.createdAt || v.updatedAt;
      db.visits[id] = v;
      for (const f of removed) rmPhoto(f);
      await S.save(); return send(res, 200, v);
    }
    if (req.method === 'DELETE') {
      const old = db.visits[id];
      if (old) { for (const f of old.photos) rmPhoto(f); delete db.visits[id]; await S.save(); }
      return send(res, 200, { ok: true });
    }
  }
  if (url.pathname === '/api/photo' && req.method === 'POST') {
    const buf = await readBody(req, 12 * 1024 * 1024);
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return send(res, 415, { error: 'JPEG only (the app converts photos automatically).' });
    const name = crypto.randomBytes(12).toString('hex') + '.jpg';
    await fs.promises.writeFile(path.join(S.photoDir, name), buf);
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
    // Hosted under a subpath (BASE_PATH=/passport): accept the prefix whether or not the proxy strips it.
    if (BASE) {
      if (url.pathname === BASE) return send(res, 302, '', { Location: BASE + '/' + url.search });
      if (url.pathname.startsWith(BASE + '/')) url.pathname = url.pathname.slice(BASE.length);
    }
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let m = /^\/photos\/([a-f0-9]{24}\.jpg)$/.exec(url.pathname);
    if (m) {
      const uid = authed(req);
      if (!uid) return send(res, 401, 'auth', { 'Content-Type': 'text/plain' });
      return serveFile(req, res, path.join(storeFor(uid).photoDir, m[1]), { 'Cache-Control': 'private, max-age=31536000, immutable' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { 'Content-Type': 'text/plain' });
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    if (rel === '/admin') rel = '/admin.html';
    if (rel.startsWith('/admin') && !MULTI) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    const file = path.join(PUBLIC, rel);
    if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden', { 'Content-Type': 'text/plain' });
    const noCache = !rel.startsWith('/vendor/') && !rel.startsWith('/icons/'); // app files revalidate; vendored libs cache
    return serveFile(req, res, file, { 'Cache-Control': noCache ? 'no-cache' : 'public, max-age=3600', ...(rel === '/admin.html' ? { 'X-Robots-Tag': 'noindex' } : {}) });
  } catch (e) {
    if (e.code === 413) return send(res, 413, { error: 'Upload too large' });
    if (e.code === 502 || e.name === 'TimeoutError') return send(res, 502, { error: 'Place search is unavailable right now.' });
    console.error(e);
    return send(res, e instanceof SyntaxError ? 400 : 500, { error: e instanceof SyntaxError ? 'Bad JSON' : 'Server error' });
  }
});
server.listen(PORT, HOST, () => {
  const mode = MULTI ? `membership (${Object.keys(users.users).length} members; admin at ${BASE}/admin.html)` : PIN ? 'single user, PIN enabled' : 'single user, NO PIN - set PASSPORT_PIN';
  console.log(`Masonic Passport on http://${HOST}:${PORT}${BASE}/  [${mode}]  data: ${DATA_DIR}`);
});
