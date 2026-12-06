/* Masonic Passport: client app (no build step). */
(() => {
'use strict';

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

// ---------- tiny helpers ----------
const $ = (s, r = document) => r.querySelector(s);
function el(tag, props, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
    else if (k === 'text') n.textContent = v;
    else if (k in n && k !== 'list') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(k));
  return n;
}
const api = async (method, url, body, raw) => {
  const r = await fetch(url, { method, headers: body && !raw ? { 'Content-Type': 'application/json' } : undefined, body: raw ? body : body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  if (r.status === 401 && url !== 'api/login') { showLogin(); throw new Error('auth'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
};
let toastT, MULTI = false;
function toast(msg, ms = 3500) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), ms);
}
const regionNames = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; } })();
const countryName = (cc) => { try { return (cc && regionNames?.of(cc)) || cc || 'Unknown'; } catch { return cc; } };
const flag = (cc) => (cc && /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 127397 + c.charCodeAt())) : '\u{1F3F3}️');
const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = (d) => { try { return new Date(d + 'T12:00:00').toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return d; } };
function km(a, b) {
  const R = 6371, rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const hash = (s) => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(); h = Math.imul(h, 16777619); } return h >>> 0; };
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');

// ---------- state ----------
const S = { visits: {}, custom: {}, profile: {}, lodges: [], byId: new Map(), gls: [], glById: new Map(), searchIdx: [] };
let map, cluster, visitedLayer, glLayer, markers = new Map(), layersOn = { lodges: true, gl: true, visited: true };

const glKey = (id) => 'gl:' + id;
function lodgeById(id) { return S.byId.get(id) || null; }
const jurName = (jur, cc) => S.glById.get(jur)?.name?.replace(/^Grand Lodge of (the )?/, '') || (jur ? jur.replace(/^[A-Z]{2}-/, '') : countryName(cc));

// ---------- login ----------
function showLogin() { $('#boot').hidden = true; $('#app').hidden = true; $('#login').hidden = false; $('#pin').focus(); }
$('#loginform').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await api('POST', 'api/login', { pin: $('#pin').value }); $('#login').hidden = true; $('#pin').value = ''; $('#loginerr').textContent = ''; start(); }
  catch (err) { $('#loginerr').textContent = err.message === 'auth' ? 'Incorrect code' : err.message; }
});

// ---------- data load ----------
async function loadAll() {
  const [state, gl, lod, shared] = await Promise.all([
    api('GET', 'api/state'),
    fetch('data/grand_lodges.json').then((r) => r.json()),
    fetch('data/lodges.json').then((r) => (r.ok ? r.json() : { rows: [] })).catch(() => ({ rows: [] })),
    MULTI ? api('GET', 'api/community').catch(() => []) : [],
  ]);
  S.visits = state.visits || {}; S.custom = state.custom || {}; S.profile = state.profile || {};
  S.gls = gl; S.glById = new Map(gl.map((g) => [g.id, g]));
  const f = lod.fields || [];
  S.lodges = (lod.rows || []).map((r) => Object.fromEntries(f.map((k, i) => [k, r[i]])));
  S.lodgeSource = lod.source; S.lodgeBuilt = lod.built;
  for (const c of Object.values(S.custom)) S.lodges.push({ ...c });
  for (const c of shared) if (!S.lodges.some((l) => l.id === c.id)) S.lodges.push({ ...c, community: true });
  S.byId = new Map(S.lodges.map((l) => [l.id, l]));
  buildSearchIndex();
}
function buildSearchIndex() {
  S.searchIdx = S.lodges.map((l) => [(l.name + ' ' + (l.city || '') + ' ' + countryName(l.cc) + ' ' + jurName(l.jur, l.cc)).toLowerCase(), l]);
}

// ---------- derived stats ----------
function visitList() { return Object.values(S.visits).sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || '').localeCompare(b.createdAt || '')); }
function stats() {
  const all = visitList(); const vs = all.filter((v) => !v.home); // a home-lodge visit is a record, not travel
 const juris = new Set(), countries = new Set(); let tyled = 0, degree = 0, dist = 0, people = new Set(), photos = 0, notes = 0, returns = 0, north = 0, south = 0, glv = 0;
  vs.forEach((v, i) => {
    if (v.cc) countries.add(v.cc);
    const jk = v.jur || (v.cc ? 'C-' + v.cc : ''); if (jk) juris.add(jk);
    if (i) dist += km(vs[i - 1], v);
    returns += (v.revisits || []).length;
    if (v.level === 'tyled' || v.level === 'degree') tyled++; if (v.level === 'degree') degree++;
    v.lat >= 0 ? north++ : south++; if (v.lodgeId.startsWith('gl:')) glv++;
  });
  all.forEach((v) => { (v.people || []).forEach((p) => people.add((p.name + '|' + (p.email || '')).toLowerCase())); photos += (v.photos || []).length; if ((v.notes || '').length > 20) notes++; });
  return { lodges: vs.length, jurisdictions: juris.size, countries: countries.size, km: Math.round(dist), people: people.size, photos, notes, returns, bothHemis: north > 0 && south > 0, glv, tyled, degree };
}
const LEVELS = [
  [0, 'Newly Passported', '\u{1F9ED}'], [1, 'Wayfarer', '\u{1F45E}'], [5, 'Sojourner', '\u{1F392}'], [10, 'Traveller', '\u{1F9F3}'],
  [25, 'Wide Traveller', '\u{1F5FA}️'], [50, 'Far Traveller', '\u{26F5}'], [100, 'Citizen of the World', '\u{1F30D}'],
];
const MILESTONES = [
  ['first', '\u{1F44B}', 'First Steps', 'Stamp your first lodge', (s) => s.lodges, 1],
  ['l5', '\u{1F3E0}', 'Five Doors Opened', 'Visit 5 lodges', (s) => s.lodges, 5],
  ['l10', '\u{1F6AA}', 'Ten Doors Opened', 'Visit 10 lodges', (s) => s.lodges, 10],
  ['l25', '\u{1F4D6}', 'A Full Passport', 'Visit 25 lodges', (s) => s.lodges, 25],
  ['l50', '\u{1F3DB}️', 'Fifty Lodges', 'Visit 50 lodges', (s) => s.lodges, 50],
  ['l100', '\u{1F451}', 'Centurion of Fellowship', 'Visit 100 lodges', (s) => s.lodges, 100],
  ['ty1', '\u{1F6AA}', 'Behind the Tyled Door', 'Attend a tyled meeting', (s) => s.tyled, 1],
  ['ty10', '\u{1F91D}', 'A Regular Visitor', 'Attend 10 tyled meetings', (s) => s.tyled, 10],
  ['dg1', '\u{1F319}', 'Degree Night Guest', 'Attend a tyled meeting and degree night', (s) => s.degree, 1],
  ['j3', '\u{1F9ED}', 'Beyond the Home Jurisdiction', 'Visit lodges in 3 jurisdictions', (s) => s.jurisdictions, 3],
  ['j10', '\u{1F4CD}', 'Ten Jurisdictions', '10 states, provinces or countries', (s) => s.jurisdictions, 10],
  ['j25', '\u{1F5FA}️', 'Twenty-Five Jurisdictions', '25 states, provinces or countries', (s) => s.jurisdictions, 25],
  ['c2', '\u{1F6C2}', 'Across the Border', 'Visit lodges in 2 countries', (s) => s.countries, 2],
  ['c5', '\u{2708}️', 'Five Countries', 'Visit lodges in 5 countries', (s) => s.countries, 5],
  ['c10', '\u{1F30E}', 'Ten Countries', 'Visit lodges in 10 countries', (s) => s.countries, 10],
  ['hemi', '\u{1F310}', 'Both Hemispheres', 'Visit north and south of the equator', (s) => (s.bothHemis ? 1 : 0), 1],
  ['gl', '\u{1F3DB}️', 'Grand Visit', 'Stamp a Grand Lodge seat', (s) => s.glv, 1],
  ['p5', '\u{1F91D}', 'Brethren Met', 'Record 5 brethren', (s) => s.people, 5],
  ['p25', '\u{1F46B}', 'A Wide Circle', 'Record 25 brethren', (s) => s.people, 25],
  ['ret', '\u{1F501}', 'Welcome Back', 'Record a return visit', (s) => s.returns, 1],
  ['ph', '\u{1F4F7}', 'Memory Keeper', 'Keep 10 photographs', (s) => s.photos, 10],
  ['nt', '\u{1F4DD}', 'Chronicler', 'Write notes for 5 visits', (s) => s.notes, 5],
  ['k1', '\u{1F698}', 'On the Road', 'Travel 1,000 km between lodges', (s) => s.km, 1000],
  ['k10', '\u{1F6EB}', 'Long Haul', 'Travel 10,000 km between lodges', (s) => s.km, 10000],
  ['k40', '\u{1F30D}', 'Around the World', 'Travel 40,075 km: the Earth’s circumference', (s) => s.km, 40075],
];
const earned = (s) => new Set(MILESTONES.filter((m) => m[4](s) >= m[5]).map((m) => m[0]));
const level = (n) => [...LEVELS].reverse().find((l) => n >= l[0]);

function renderChips() {
  const s = stats();
  $('#chips').replaceChildren(
    el('span', {}, el('b', { text: s.lodges }), ' lodges'),
    el('span', {}, el('b', { text: s.jurisdictions }), ' jurisdictions'),
    el('span', {}, el('b', { text: s.countries }), ' countries'),
    el('span', {}, el('b', { text: s.km.toLocaleString() }), ' km'),
  );
}

// ---------- visit levels ----------
const VLEVELS = [
  ['flyby', 'Flyby', 'SIGHTED', 'Just saw the building, spotted it, and maybe took a picture'],
  ['tour', 'Quick tour', 'TOURED', 'Had a quick tour on a non-meeting or special night'],
  ['tyled', 'Tyled meeting', 'TYLED MEETING', 'Attended a tyled meeting'],
  ['degree', 'Tyled meeting + degree night', 'DEGREE NIGHT', 'Attended a tyled meeting and a degree night'],
];
const vlevel = (v) => VLEVELS.find((l) => l[0] === v.level) || VLEVELS[1];

// ---------- stamp art ----------
const INKS = ['#1d3a73', '#8e2f3a', '#2d6a4f', '#5b3a8a', '#7a4a12'];
function stampSVG(v, opts = {}) {
  const h = hash(v.lodgeId || v.name), ink = INKS[h % INKS.length], rot = ((h >> 3) % 15) - 7, uid = 's' + h.toString(36) + (opts.u || '');
  const name = (v.name || '').toUpperCase().slice(0, 34);
  const place = ((v.city ? v.city + ', ' : '') + (v.jur ? jurName(v.jur, v.cc) : countryName(v.cc))).toUpperCase().slice(0, 30);
  const svg = `<svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Stamp: ${name.replace(/[<>&"]/g, '')}">
  <defs><path id="t${uid}" d="M 30 100 A 70 70 0 0 1 170 100"/><path id="b${uid}" d="M 24 100 A 76 76 0 0 0 176 100"/>
  <filter id="r${uid}"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="${h % 50}" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.6 1.5" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in"/></filter></defs>
  <g transform="rotate(${rot} 100 100)" fill="none" stroke="${ink}" filter="url(#r${uid})" opacity=".92">
    <circle cx="100" cy="100" r="94" stroke-width="4"${v.level === 'flyby' ? ' stroke-dasharray="9 5"' : ''}/>${v.level === 'degree' ? '<circle cx="100" cy="100" r="90" stroke-width="1"/>' : ''}<circle cx="100" cy="100" r="86" stroke-width="1.5"/><circle cx="100" cy="100" r="58" stroke-width="1.5"/>
    <text fill="${ink}" stroke="none" font-family="Georgia,serif" font-weight="700" font-size="${name.length > 24 ? 10 : 12}" letter-spacing="1.2"><textPath href="#t${uid}" startOffset="50%" text-anchor="middle">${name.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</textPath></text>
    <text fill="${ink}" stroke="none" font-family="Georgia,serif" font-weight="700" font-size="9.5" letter-spacing="1.5"><textPath href="#b${uid}" startOffset="50%" text-anchor="middle">${place.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</textPath></text>
    <g stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M100 70 L78 118 M100 70 L122 118"/><path d="M100 128 L76 104 M100 128 L124 104"/></g>
    <text x="100" y="105" text-anchor="middle" fill="${ink}" stroke="none" font-family="Georgia,serif" font-weight="700" font-size="20">G</text>
    <text x="100" y="137" text-anchor="middle" fill="${ink}" stroke="none" font-family="Georgia,serif" font-weight="700" font-size="7.5" letter-spacing="1.2">${vlevel(v)[2]}</text>
    <text x="100" y="151" text-anchor="middle" fill="${ink}" stroke="none" font-family="Georgia,serif" font-weight="700" font-size="10" letter-spacing="1">${v.date ? fmtDate(v.date).toUpperCase() : ''}</text>
  </g></svg>`;
  return svg;
}
function sealSVG(g) {
  const h = hash(g.id), ink = INKS[h % INKS.length], uid = 'z' + h.toString(36);
  const code = g.id.includes('-') ? g.id.split('-')[1] : g.id;
  const nm = g.name.replace(/^Grand Lodge of (the )?/, '').toUpperCase().slice(0, 32).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Seal of the ${nm.toLowerCase()} Grand Lodge">
  <defs><path id="t${uid}" d="M 30 100 A 70 70 0 0 1 170 100"/><path id="b${uid}" d="M 24 100 A 76 76 0 0 0 176 100"/></defs>
  <g stroke="${ink}" fill="none"><circle cx="100" cy="100" r="95" fill="${ink}" fill-opacity=".08" stroke-width="5"/><circle cx="100" cy="100" r="87" stroke-width="1.5"/><circle cx="100" cy="100" r="57" stroke-width="1.5"/>
  <text fill="${ink}" stroke="none" font-family="Georgia,serif" font-weight="700" font-size="11" letter-spacing="2"><textPath href="#t${uid}" startOffset="50%" text-anchor="middle">GRAND LODGE OF</textPath></text>
  <text fill="${ink}" stroke="none" font-family="Georgia,serif" font-weight="700" font-size="${nm.length > 22 ? 9 : 11.5}" letter-spacing="1.5"><textPath href="#b${uid}" startOffset="50%" text-anchor="middle">${nm}</textPath></text>
  <g stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M100 62 L76 114 M100 62 L124 114"/><path d="M100 126 L74 100 M100 126 L126 100"/></g>
  <text x="100" y="101" text-anchor="middle" fill="${ink}" stroke="none" font-family="Georgia,serif" font-weight="700" font-size="22">G</text>
  <text x="100" y="146" text-anchor="middle" fill="${ink}" stroke="none" font-family="Georgia,serif" font-weight="700" font-size="15" letter-spacing="3">${code}</text></g></svg>`;
}
function blankStamp() {
  return '<svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg"><circle cx="100" cy="100" r="90" fill="none" stroke="#7a6a45" stroke-width="3" stroke-dasharray="6 7"/></svg>';
}

// ---------- map ----------
function initMap() {
  map = L.map('map', { worldCopyJump: true, preferCanvas: true, zoomControl: false, minZoom: 2, maxBounds: [[-85, -540], [85, 540]] }).setView([30, -20], 3);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.tileLayer(TILE_URL, { attribution: TILE_ATTR, maxZoom: 18, crossOrigin: true }).addTo(map);
  cluster = L.markerClusterGroup({ chunkedLoading: true, maxClusterRadius: 50, disableClusteringAtZoom: 15, spiderfyOnMaxZoom: true, showCoverageOnHover: false });
  visitedLayer = L.layerGroup().addTo(map); glLayer = L.layerGroup().addTo(map);
  map.addLayer(cluster);
  map.on('click', onMapClick);
  buildMarkers();
}
function lodgeMarker(l) {
  const m = L.circleMarker([l.lat, l.lon], { radius: 5, weight: 1, color: '#0b1730', fillColor: '#5b8bd6', fillOpacity: 0.9 });
  m.on('click', (e) => { L.DomEvent.stopPropagation(e); openLodge(l.id); });
  m.bindTooltip(l.name, { direction: 'top', offset: [0, -4] });
  return m;
}
function visitedMarker(v) {
  const icon = L.divIcon({ className: '', html: '<div class="stamp-pin">&#10003;</div>', iconSize: [28, 28], iconAnchor: [14, 14] });
  const m = L.marker([v.lat, v.lon], { icon, zIndexOffset: 1000 });
  m.on('click', (e) => { L.DomEvent.stopPropagation(e); openLodge(v.lodgeId); });
  m.bindTooltip(v.name, { direction: 'top', offset: [0, -14] });
  return m;
}
function glMarker(g) {
  const done = !!S.visits[glKey(g.id)];
  const m = L.marker([g.lat, g.lon], { icon: L.divIcon({ className: '', html: `<div class="gl-icon ${done ? 'done' : ''} ${g.cogmna ? '' : 'other'}"><span>GL</span></div>`, iconSize: [26, 26], iconAnchor: [13, 13] }), zIndexOffset: 500 });
  m.on('click', (e) => { L.DomEvent.stopPropagation(e); openLodge(glKey(g.id)); });
  m.bindTooltip(g.name + ' (seat: ' + g.seat + ')', { direction: 'top', offset: [0, -12] });
  return m;
}
function buildMarkers() {
  cluster.clearLayers(); visitedLayer.clearLayers(); glLayer.clearLayers(); markers.clear();
  const batch = [];
  for (const l of S.lodges) {
    if (S.visits[l.id]) continue;
    const m = lodgeMarker(l); markers.set(l.id, m); batch.push(m);
  }
  cluster.addLayers(batch);
  for (const g of S.gls) glLayer.addLayer(glMarker(g));
  for (const v of Object.values(S.visits)) if (!v.lodgeId.startsWith('gl:')) visitedLayer.addLayer(visitedMarker(v));
  applyLayers();
  $('#loadnote').hidden = S.lodges.length > 0;
  if (!S.lodges.length) { $('#loadnote').textContent = 'No lodge list found yet. Run tools/fetch_osm_lodges.py, or add lodges with +'; }
}
function applyLayers() {
  const set = (layer, on) => (on ? map.addLayer(layer) : map.removeLayer(layer));
  set(cluster, layersOn.lodges); set(glLayer, layersOn.gl); set(visitedLayer, layersOn.visited);
}
$('#filters').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const k = b.dataset.layer; layersOn[k] = !layersOn[k]; b.classList.toggle('on', layersOn[k]); b.setAttribute('aria-pressed', layersOn[k]); applyLayers();
});
$('#btn-locate').addEventListener('click', () => {
  if (!navigator.geolocation) return toast('Location is not available on this device.');
  navigator.geolocation.getCurrentPosition((p) => map.flyTo([p.coords.latitude, p.coords.longitude], 11), () => toast('Could not get your location.'), { timeout: 10000 });
});

// search
const results = $('#results');
$('#search').addEventListener('input', (e) => {
  const q = e.target.value.trim().toLowerCase();
  if (q.length < 2) { results.hidden = true; return; }
  const words = q.split(/\s+/); const out = [];
  for (const g of S.gls) if (words.every((w) => (g.name + ' ' + g.seat).toLowerCase().includes(w))) out.push({ id: glKey(g.id), name: g.name, sub: 'Grand Lodge · seat ' + g.seat, lat: g.lat, lon: g.lon });
  for (const [t, l] of S.searchIdx) {
    if (out.length >= 12) break;
    if (words.every((w) => t.includes(w))) out.push({ id: l.id, name: l.name, sub: [l.city, jurName(l.jur, l.cc)].filter(Boolean).join(', ') + (S.visits[l.id] ? ' · visited' : ''), lat: l.lat, lon: l.lon });
  }
  const raw = $('#search').value.trim();
  const addRow = el('li', { class: 'addrow', tabIndex: 0, on: { click: () => startAddFromSearch(raw), keydown: (ev) => ev.key === 'Enter' && startAddFromSearch(raw) } }, '\uff0b Can\u2019t find it? Add \u201c' + raw.slice(0, 60) + '\u201d as a new lodge', el('small', { text: 'Looks the place up on the map for you' }));
  results.replaceChildren(...[...out.map((r) => el('li', { tabIndex: 0, on: { click: () => pick(r), keydown: (ev) => ev.key === 'Enter' && pick(r) } }, r.name, el('small', { text: r.sub }))), raw.length >= 3 && addRow].filter(Boolean));
  results.hidden = false;
});
function startAddFromSearch(term) { results.hidden = true; $('#search').value = ''; addDraft = {}; openAddLodge({ query: term, autoSearch: true }); }
function pick(r) { results.hidden = true; $('#search').value = ''; map.flyTo([r.lat, r.lon], Math.max(map.getZoom(), 13), { duration: 0.8 }); openLodge(r.id); }
document.addEventListener('click', (e) => { if (!e.target.closest('#searchwrap')) results.hidden = true; });

// add a lodge that isn't listed: search a place, or pick the spot on the map
const ALL_CC = 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' ');
let adding = false, addDraft = {};
$('#btn-add').addEventListener('click', () => { addDraft = {}; openAddLodge(); });
function onMapClick(e) {
  if (!adding) return;
  adding = false; document.body.classList.remove('adding'); $('#btn-add').classList.remove('active');
  const n = nearestInfo(e.latlng.lat, e.latlng.lng);
  openAddLodge({ lat: e.latlng.lat, lon: e.latlng.lng, cc: n.cc, jur: n.jur });
}
function nearestInfo(lat, lon) {
  let best = null, bd = 400;
  for (const l of S.lodges) { if (!l.cc) continue; const d = km({ lat, lon }, l); if (d < bd) { bd = d; best = l; } }
  return best ? { cc: best.cc, jur: best.jur } : { cc: '', jur: '' };
}
function openAddLodge(init = {}) {
  const d = Object.assign(addDraft, init);
  const name = el('input', { value: d.name || '', placeholder: 'e.g. Concordia Lodge No. 12', maxLength: 140, on: { input: (e) => (d.name = e.target.value) } });
  const q = el('input', { type: 'search', value: d.query || '', placeholder: 'e.g. St. Gallen, Switzerland, or a street address', on: { input: (e) => (d.query = e.target.value), keydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } } } });
  const status = el('div', { class: 'sub' }); const list = el('div');
  async function doSearch() {
    const term = q.value.trim(); if (term.length < 3) return;
    status.textContent = 'Searching…'; list.replaceChildren();
    try {
      const r = await api('GET', 'api/geocode?q=' + encodeURIComponent(term));
      status.textContent = r.length ? 'Choose the right place:' : 'No matches. Try a nearby town, or pick the spot on the map.';
      list.replaceChildren(...r.map((p) => el('button', { class: 'btn ghost block', type: 'button', style: 'text-align:left;font-weight:400;margin-top:6px', text: p.label, on: { click: () => {
        Object.assign(d, { lat: p.lat, lon: p.lon, city: p.city || d.city || '', cc: p.cc || d.cc || '', jur: p.jur || '' }); if (!d.name && p.name) d.name = p.name;
        showView('map'); map.flyTo([p.lat, p.lon], 15, { duration: 0.6 }); openAddLodge();
      } } })));
    } catch (err) { status.textContent = err.message; }
  }
  const city = el('input', { value: d.city || '', placeholder: 'City / town', maxLength: 80, on: { input: (e) => (d.city = e.target.value) } });
  const codes = [...new Set([...ALL_CC, d.cc].filter(Boolean))].sort((a, b) => countryName(a).localeCompare(countryName(b)));
  const cc = el('select', { on: { change: (e) => { d.cc = e.target.value; d.jur = ''; } } }, el('option', { value: '', text: 'Country…' }), codes.map((c) => el('option', { value: c, text: flag(c) + ' ' + countryName(c), selected: c === d.cc })));
  const pinned = d.lat != null;
  const share = el('input', { type: 'checkbox', checked: d.share !== false, on: { change: (e) => (d.share = e.target.checked) } });
  openSheet(el('div', {},
    el('h2', { text: 'Add a lodge' }), el('div', { class: 'sub', text: 'Find the place, then name the lodge.' }),
    el('label', { text: 'Find the place' }), el('div', { class: 'row' }, q, el('button', { class: 'btn', type: 'button', text: 'Search', style: 'flex:0 0 auto', on: { click: doSearch } })),
    status, list,
    el('button', { class: 'btn ghost small', type: 'button', style: 'margin-top:8px', text: 'Or pick the spot on the map', on: { click: () => { adding = true; document.body.classList.add('adding'); $('#btn-add').classList.add('active'); closeSheet(); showView('map'); toast('Tap the map where the lodge is.', 5000); } } }),
    el('div', { class: 'note', text: pinned ? `\u{1F4CD} Pinned at ${d.lat.toFixed(4)}, ${d.lon.toFixed(4)}` : 'No location chosen yet.' }),
    el('label', { text: 'Lodge name' }), name, el('label', { text: 'City' }), city, el('label', { text: 'Country' }), cc,
    MULTI && el('label', { class: 'homerow' }, share, ' Suggest this lodge to all members (reviewed by the administrator first)'),
    el('div', { class: 'actions' },
      el('button', { class: 'btn gold', text: 'Add to map', on: { click: async () => {
        if (!pinned) return toast('Search for the place or pick the spot on the map first.');
        try {
          const c = await api('POST', 'api/lodge', { name: d.name, city: d.city, cc: d.cc, jur: d.jur, lat: d.lat, lon: d.lon, share: MULTI && share.checked });
          S.custom[c.id] = c; S.lodges.push({ ...c }); S.byId.set(c.id, S.lodges.at(-1)); buildSearchIndex(); buildMarkers(); addDraft = {}; openLodge(c.id);
        } catch (err) { toast(err.message); }
      } } }),
      el('button', { class: 'btn ghost', text: 'Cancel', on: { click: () => { addDraft = {}; closeSheet(); } } }))));
  if (d.autoSearch) { delete d.autoSearch; doSearch(); }
}

// ---------- sheet ----------
const sheet = $('#sheet');
function openSheet(node) { $('#sheet-body').replaceChildren(node); sheet.hidden = false; sheet.scrollTop = 0; }
function closeSheet() { sheet.hidden = true; $('#sheet-body').replaceChildren(); }
$('#sheet-close').addEventListener('click', closeSheet);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) closeSheet(); });

function lodgeFromId(id) {
  if (id.startsWith('gl:')) {
    const g = S.glById.get(id.slice(3)); if (!g) return null;
    return { id, name: g.name, city: g.seat, cc: g.cc, jur: g.id, lat: g.lat, lon: g.lon, isGL: true };
  }
  return lodgeById(id) || (S.visits[id] ? { id, name: S.visits[id].name, city: S.visits[id].city, cc: S.visits[id].cc, jur: S.visits[id].jur, lat: S.visits[id].lat, lon: S.visits[id].lon } : null);
}
function openLodge(id) {
  const l = lodgeFromId(id); if (!l) return;
  const v = S.visits[id];
  const where = [l.street, l.city, jurName(l.jur, l.cc)].filter(Boolean).join(', ');
  const head = [
    el('h2', { text: l.name }),
    el('div', { class: 'sub' }, el('span', { class: 'tag', text: l.isGL ? 'Grand Lodge seat' : l.community ? 'Shared by a member' : id.startsWith('c') && !id.startsWith('gl:') ? 'Added by you' : 'Lodge' }), `${flag(l.cc)} ${where}`),
  ];
  if (!v) {
    const note = l.isGL ? (S.glById.get(l.jur)?.cogmna ? 'A member Grand Lodge of the Conference of Grand Masters of Masons in North America (cogmna.info). The pin marks the seat city, not an exact address.' : 'A Grand Lodge outside the Conference\u2019s North American membership, listed for travel interest. The pin marks the seat city. Recognition is decided by each Grand Lodge: check with your own before visiting.')
      : l.community ? 'Suggested by a member and approved by the administrator. Confirm recognition with your own Grand Lodge before visiting.' : id.startsWith('c') ? 'You added this lodge yourself.' + ({ pending: ' Suggested to all members: waiting for the administrator to review it.', approved: ' Shared with all members.', rejected: ' Not shared with other members.' }[l.shared] || '') : 'Listed from OpenStreetMap. Listing a lodge here does not confirm it is regular: always confirm recognition with your own Grand Lodge before visiting.';
    openSheet(el('div', {}, head, l.isGL && glExtras(l), el('div', { class: 'note', text: note }),
      safeUrl(l.web) && el('p', {}, el('a', { href: safeUrl(l.web), target: '_blank', rel: 'noopener noreferrer', text: 'Website ↗' })),
      el('div', { class: 'actions' },
        el('button', { class: 'btn gold block', text: 'Stamp my passport', on: { click: () => openVisitForm(l, null, true) } }),
        el('a', { class: 'btn ghost block', href: `https://www.google.com/maps/dir/?api=1&destination=${l.lat},${l.lon}`, target: '_blank', rel: 'noopener noreferrer', text: 'Directions' }),
        isCustom(id) && el('button', { class: 'btn danger block', text: 'Remove this lodge', on: { click: () => removeCustomLodge(l) } }))));
    return;
  }
  const people = (v.people || []).map(personCard);
  openSheet(el('div', {}, head,
    l.isGL && glExtras(l),
    el('div', { class: 'stamp-hero', innerHTML: stampSVG(v, { u: 'sh' }) }),
    el('dl', { class: 'kv' }, el('dt', { text: 'Visited' }), el('dd', { text: fmtDate(v.date) }), el('dt', { text: 'How' }), el('dd', { text: vlevel(v)[1] }),
      v.occasion && [el('dt', { text: 'Occasion' }), el('dd', { text: v.occasion })],
      (v.revisits || []).length > 0 && [el('dt', { text: 'Returned' }), el('dd', { text: v.revisits.map(fmtDate).join(' · ') })],
      v.home && [el('dt', { text: 'Home lodge' }), el('dd', { text: 'Not counted as travel' })],
      v.wouldReturn && [el('dt', { text: 'Verdict' }), el('dd', { text: 'Would gladly return' })]),
    v.notes && [el('h3', { class: 'sec', text: 'Notes' }), el('div', { class: 'notes-text', text: v.notes })],
    people.length > 0 && [el('h3', { class: 'sec', text: 'Brethren met' }), people],
    (v.photos || []).length > 0 && [el('h3', { class: 'sec', text: 'Photographs' }), el('div', { class: 'thumbs' }, v.photos.map((f) => el('div', {}, el('img', { src: 'photos/' + f, alt: 'Photo from ' + v.name, loading: 'lazy', on: { click: () => lightbox('photos/' + f) } }))))],
    el('div', { class: 'actions' },
      el('button', { class: 'btn', text: 'Edit entry', on: { click: () => openVisitForm(l, v, false) } }),
      el('button', { class: 'btn ghost', text: 'I returned today', on: { click: async () => { await saveVisit(l.id, { ...v, revisits: [...(v.revisits || []), today()] }); openLodge(l.id); toast('Return visit recorded.'); } } }),
      el('a', { class: 'btn ghost', href: `https://www.google.com/maps/dir/?api=1&destination=${l.lat},${l.lon}`, target: '_blank', rel: 'noopener noreferrer', text: 'Directions' }),
      isCustom(id) && el('button', { class: 'btn danger', text: 'Remove this lodge', on: { click: () => removeCustomLodge(l) } }))));
}
const isCustom = (id) => /^c[a-f0-9]{10}$/.test(id);
async function removeCustomLodge(l) {
  const has = !!S.visits[l.id];
  if (!confirm(`Remove \u201c${l.name}\u201d from the map?` + (has ? ' Its stamp, notes and photos will be deleted too.' : '') + ' This cannot be undone.')) return;
  await api('DELETE', 'api/lodge/' + l.id);
  const m = markers.get(l.id); if (m) cluster.removeLayer(m); markers.delete(l.id);
  delete S.custom[l.id]; delete S.visits[l.id]; S.lodges = S.lodges.filter((x) => x.id !== l.id); S.byId.delete(l.id);
  buildSearchIndex(); rebuildVisitedMarkers(); renderChips(); closeSheet(); refreshView(); toast('Lodge removed.');
}
function glExtras(l) {
  const g = S.glById.get(l.jur);
  const mine = visitList().filter((v) => !v.lodgeId.startsWith('gl:') && (g?.cogmna ? v.jur === l.jur : v.cc === g?.cc));
  return [
    el('div', { class: 'stamp-hero seal', innerHTML: g ? sealSVG(g) : '' }),
    el('h3', { class: 'sec', text: `Your stamps in ${g?.cogmna ? 'this jurisdiction' : countryName(g?.cc)} \u00b7 ${mine.length}` }),
    mine.length ? el('div', { class: 'minis' }, mine.map((v) => el('button', { class: 'stampcell', title: v.name, innerHTML: stampSVG(v, { u: 'm' }), on: { click: () => { map.flyTo([v.lat, v.lon], 13); openLodge(v.lodgeId); } } })))
      : el('div', { class: 'sub', text: 'None yet. Lodges you stamp in this jurisdiction will gather here.' }),
  ];
}
function personCard(p) {
  return el('div', { class: 'person' }, el('b', { text: p.name }), p.role && ` · ${p.role}`, p.lodge && el('div', { text: p.lodge }),
    (p.email || p.phone) && el('div', {}, p.email && el('a', { href: 'mailto:' + p.email, text: p.email }), p.email && p.phone && ' · ', p.phone && el('a', { href: 'tel:' + p.phone.replace(/[^\d+]/g, ''), text: p.phone })),
    p.notes && el('div', { class: 'sub', text: p.notes }));
}
function lightbox(src) { const b = el('div', { class: 'lightbox', on: { click: () => b.remove() } }, el('img', { src, alt: '' })); document.body.append(b); }

async function saveVisit(id, v) {
  const before = earned(stats());
  const l = lodgeFromId(id);
  const saved = await api('PUT', 'api/visit/' + encodeURIComponent(id), { ...v, name: v.name || l.name, city: v.city ?? l.city, cc: v.cc || l.cc, jur: v.jur || l.jur, lat: v.lat ?? l.lat, lon: v.lon ?? l.lon });
  S.visits[id] = saved;
  const m = markers.get(id); if (m) { cluster.removeLayer(m); markers.delete(id); }
  rebuildVisitedMarkers(); renderChips();
  const after = earned(stats()); const fresh = MILESTONES.filter((m2) => after.has(m2[0]) && !before.has(m2[0]));
  if (fresh.length) setTimeout(() => toast(`✨ Milestone: ${fresh[0][2]}`, 5000), 900);
  return saved;
}
function rebuildVisitedMarkers() {
  visitedLayer.clearLayers(); for (const v of Object.values(S.visits)) if (!v.lodgeId.startsWith('gl:')) visitedLayer.addLayer(visitedMarker(v));
  glLayer.clearLayers();
  for (const g of S.gls) glLayer.addLayer(glMarker(g));
}

// ---------- visit form ----------
function openVisitForm(l, existing, isNew) {
  const v = existing || { date: today(), notes: '', occasion: '', people: [], photos: [], revisits: [], wouldReturn: false };
  const date = el('input', { type: 'date', value: v.date, max: today() });
  const occasion = el('input', { value: v.occasion || '', placeholder: 'Stated meeting, degree night, festive board…', maxLength: 120, list: 'occ' });
  const dl = el('datalist', { id: 'occ' }, ['Stated meeting', 'Degree work', 'Festive board', 'Installation', 'Lodge of instruction', 'Open house', 'Visit to the Grand Lodge'].map((o) => el('option', { value: o })));
  const notes = el('textarea', { value: v.notes || '', placeholder: 'Who welcomed you, what you will remember…', maxLength: 4000 });
  let level = v.level || (isNew ? 'tyled' : 'tour');
  const wr = el('input', { type: 'checkbox', checked: !!v.wouldReturn });
  const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const suggestHome = isNew && S.profile.lodge && (norm(S.profile.lodge).includes(norm(l.name)) || norm(l.name).includes(norm(S.profile.lodge)));
  const home = el('input', { type: 'checkbox', checked: v.home === undefined ? !!suggestHome : !!v.home });
  let people = (v.people || []).map((p) => ({ ...p })); let photos = [...(v.photos || [])]; let revisits = [...(v.revisits || [])];
  const peopleBox = el('div'); const thumbs = el('div', { class: 'thumbs' }); const revBox = el('div');
  const drawPeople = () => peopleBox.replaceChildren(...people.map((p, i) => el('div', { class: 'person' },
    el('button', { class: 'rm', type: 'button', 'aria-label': 'Remove', text: '×', on: { click: () => { people.splice(i, 1); drawPeople(); } } }),
    ...[['name', 'Name', 'text'], ['role', 'Role or office (optional)', 'text'], ['lodge', 'Lodge (optional)', 'text'], ['email', 'Email (optional)', 'email'], ['phone', 'Phone (optional)', 'tel'], ['notes', 'Remember (optional)', 'text']]
      .map(([k, ph, type]) => el('input', { type, placeholder: ph, value: p[k] || '', maxLength: 120, on: { input: (e) => (p[k] = e.target.value) } })))));
  const drawThumbs = () => thumbs.replaceChildren(...photos.map((f, i) => el('div', {}, el('img', { src: 'photos/' + f, alt: '', on: { click: () => lightbox('photos/' + f) } }), el('button', { type: 'button', 'aria-label': 'Remove photo', text: '×', on: { click: () => { photos.splice(i, 1); drawThumbs(); } } }))));
  const drawRev = () => revBox.replaceChildren(...revisits.map((d, i) => el('div', { class: 'row', style: 'margin-top:6px' }, el('input', { type: 'date', value: d, max: today(), on: { input: (e) => (revisits[i] = e.target.value) } }), el('button', { class: 'btn ghost small', type: 'button', text: 'Remove', style: 'flex:0 0 auto', on: { click: () => { revisits.splice(i, 1); drawRev(); } } }))));
  drawPeople(); drawThumbs(); drawRev();
  const file = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, on: { change: async (e) => {
    for (const f of e.target.files) { try { toast('Uploading photo…', 8000); const j = await uploadPhoto(f); photos.push(j.file); drawThumbs(); } catch (err) { toast('Photo failed: ' + err.message); } }
    e.target.value = ''; $('#toast').hidden = true;
  } } });
  const save = el('button', { class: 'btn gold', type: 'submit', text: isNew ? 'Stamp it' : 'Save changes' });
  const form = el('form', { on: { submit: async (e) => {
    e.preventDefault(); save.disabled = true;
    try {
      const saved = await saveVisit(l.id, { date: date.value, level, occasion: occasion.value, notes: notes.value, wouldReturn: wr.checked, home: home.checked, people: people.filter((p) => p.name.trim()), photos, revisits: revisits.filter(Boolean), name: l.name, city: l.city, cc: l.cc, jur: l.jur, lat: l.lat, lon: l.lon });
      openLodge(l.id); if (isNew) $('#sheet .stamp-hero')?.classList.add('stamp-new'); toast(isNew ? 'Passport stamped.' : 'Saved.');
      void saved;
    } catch (err) { toast(err.message); save.disabled = false; }
  } } },
    el('h2', { text: isNew ? 'Stamp your passport' : 'Edit entry' }), el('div', { class: 'sub', text: l.name }),
    el('div', { class: 'note', text: 'Keep it fraternal: record fellowship and friendship only. Nothing ritual, and nothing you would not say in front of the Tyler.' }),
    el('label', { text: 'How did you visit?' }),
    el('div', { class: 'levels', role: 'radiogroup' }, VLEVELS.map(([k, name, , desc]) => el('label', { class: 'lvl' }, el('input', { type: 'radio', name: 'lvl', value: k, checked: k === level, on: { change: () => (level = k) } }), el('span', {}, el('b', { text: name }), el('small', { text: desc }))))),
    el('label', { class: 'homerow' }, home, el('span', {}, el('b', { text: ' This is my home lodge' }), el('small', { text: 'Kept as a record (degrees, nights, brethren) but not counted as travel: no lodge, country, distance or level credit.' }))),
    el('label', { text: 'Date of visit' }), date, el('label', { text: 'Occasion' }), occasion, dl,
    el('label', { text: 'Notes' }), notes,
    el('label', { text: 'Brethren I met' }), peopleBox,
    el('button', { class: 'btn ghost small', type: 'button', style: 'margin-top:8px', text: '+ Add a brother', on: { click: () => { people.push({ name: '', role: '', lodge: '', email: '', phone: '', notes: '' }); drawPeople(); peopleBox.querySelector('.person:last-child input')?.focus(); } } }),
    el('label', { text: 'Photographs' }), thumbs, file,
    el('button', { class: 'btn ghost small', type: 'button', style: 'margin-top:8px', text: '+ Add photo', on: { click: () => file.click() } }),
    !isNew && [el('label', { text: 'Return visits' }), revBox, el('button', { class: 'btn ghost small', type: 'button', style: 'margin-top:8px', text: '+ Add a return visit', on: { click: () => { revisits.push(today()); drawRev(); } } })],
    el('label', { class: 'checkrow' }, wr, 'I would gladly visit again'),
    el('div', { class: 'actions' }, save, el('button', { class: 'btn ghost', type: 'button', text: 'Cancel', on: { click: () => (isNew ? openLodge(l.id) : openLodge(l.id)) } }),
      !isNew && el('button', { class: 'btn danger', type: 'button', text: 'Remove stamp', on: { click: async () => {
        if (!confirm('Remove this stamp, its notes and its photos? This cannot be undone.')) return;
        await api('DELETE', 'api/visit/' + encodeURIComponent(l.id)); delete S.visits[l.id];
        if (!l.isGL && S.byId.has(l.id)) { const m = lodgeMarker(S.byId.get(l.id)); markers.set(l.id, m); cluster.addLayer(m); }
        rebuildVisitedMarkers(); renderChips(); closeSheet(); toast('Stamp removed.'); refreshView();
      } } })));
  openSheet(form);
}
async function uploadPhoto(f) {
  const bmp = await createImageBitmap(f).catch(() => null);
  if (!bmp) throw new Error('unsupported image');
  const max = 1600, sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
  return api('POST', 'api/photo', blob, true);
}

// ---------- views ----------
const TABS = ['map', 'passport', 'brethren', 'me'];
function showView(name) {
  if (!TABS.includes(name)) name = 'map';
  for (const t of TABS) $('#view-' + t).hidden = t !== name;
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === name));
  if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
  if (name === 'map') setTimeout(() => map && map.invalidateSize(), 50);
  refreshView(name);
}
const curView = () => TABS.find((t) => !$('#view-' + t).hidden) || 'map';
function refreshView(name = curView()) { ({ passport: renderPassport, brethren: renderBrethren, me: renderMe })[name]?.(); }
window.addEventListener('hashchange', () => showView(location.hash.slice(1)));

function renderPassport() {
  const root = $('#view-passport'); const vs = visitList().reverse();
  const q = el('input', { type: 'search', placeholder: 'Filter stamps…', 'aria-label': 'Filter stamps' });
  const sort = el('select', { 'aria-label': 'Sort' }, el('option', { value: 'new', text: 'Newest first' }), el('option', { value: 'old', text: 'Oldest first' }), el('option', { value: 'name', text: 'By lodge' }));
  const grid = el('div', { class: 'stamps' });
  const draw = () => {
    const f = q.value.toLowerCase(); let list = vs.filter((v) => !f || (v.name + v.city + countryName(v.cc)).toLowerCase().includes(f));
    if (sort.value === 'old') list = [...list].reverse(); if (sort.value === 'name') list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    grid.replaceChildren(...list.map((v) => el('button', { class: 'stampcell', title: v.name, innerHTML: stampSVG(v, { u: 'g' }), on: { click: () => { showView('map'); map.flyTo([v.lat, v.lon], 13); openLodge(v.lodgeId); } } })));
    if (!vs.length) grid.replaceChildren(el('div', { class: 'empty-msg' }, 'Your passport is waiting for its first stamp.', el('br'), 'Find a lodge on the map and choose “Stamp my passport”.'));
    else if (!list.length) grid.replaceChildren(el('div', { class: 'empty-msg', text: 'No stamps match.' }));
  };
  q.addEventListener('input', draw); sort.addEventListener('change', draw); draw();
  const who = S.profile.name ? `Passport of ${S.profile.name}` : 'Passport';
  root.replaceChildren(el('div', { class: 'page' }, el('div', { class: 'paper' }, el('div', { class: 'whohead' }, S.profile.pastMaster && el('span', { class: 'pmemblem', innerHTML: pmEmblemSVG(44), title: 'Past Master' }), el('div', {}, el('h2', { text: who + (S.profile.pastMaster ? ', PM' : '') }), el('p', { class: 'sub', text: S.profile.lodge ? `Home lodge: ${S.profile.lodge}` : 'Every lodge that has welcomed you.' }))), el('div', { class: 'toolbar' }, q, sort), grid)));
}

function allPeople() {
  const m = new Map();
  for (const v of visitList()) for (const p of v.people || []) {
    const k = (p.name + '|' + (p.email || '')).toLowerCase(); const cur = m.get(k) || { ...p, meets: [] };
    for (const f of ['role', 'lodge', 'email', 'phone', 'notes']) if (p[f]) cur[f] = p[f];
    cur.meets.push(v); m.set(k, cur);
  }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}
function renderBrethren() {
  const root = $('#view-brethren'); const ppl = allPeople();
  const regions = [...new Set(ppl.flatMap((p) => p.meets.map((v) => v.cc)).filter(Boolean))].sort((a, b) => countryName(a).localeCompare(countryName(b)));
  const q = el('input', { type: 'search', placeholder: 'Search by name, lodge or place…', 'aria-label': 'Search brethren' });
  const reg = el('select', { 'aria-label': 'Country' }, el('option', { value: '', text: 'Anywhere' }), regions.map((c) => el('option', { value: c, text: flag(c) + ' ' + countryName(c) })));
  const list = el('div', { class: 'cards' });
  const draw = () => {
    const f = q.value.toLowerCase();
    const out = ppl.filter((p) => (!reg.value || p.meets.some((v) => v.cc === reg.value)) && (!f || (p.name + p.lodge + p.role + p.meets.map((v) => v.name + v.city).join(' ')).toLowerCase().includes(f)));
    list.replaceChildren(...out.map((p) => { const last = p.meets.at(-1); return el('div', { class: 'card' },
      el('h4', { text: p.name }), el('div', { class: 'meta', text: [p.role, p.lodge].filter(Boolean).join(' · ') }),
      el('div', {}, `Met at `, el('a', { href: '#map', text: last.name, on: { click: (e) => { e.preventDefault(); showView('map'); map.flyTo([last.lat, last.lon], 13); openLodge(last.lodgeId); } } }), `, ${fmtDate(last.date)}`),
      el('div', { class: 'meta', text: [last.city, jurName(last.jur, last.cc)].filter(Boolean).join(', ') + (p.meets.length > 1 ? ` · ${p.meets.length} meetings` : '') }),
      p.notes && el('p', { text: p.notes }),
      (p.email || p.phone) && el('div', { class: 'contact' }, p.email && el('a', { class: 'btn small ghost', href: 'mailto:' + p.email, text: 'Email' }), p.phone && el('a', { class: 'btn small ghost', href: 'tel:' + p.phone.replace(/[^\d+]/g, ''), text: 'Call' }))); }));
    if (!out.length) list.replaceChildren(el('div', { class: 'empty-msg' }, ppl.length ? 'Nobody matches.' : 'The brethren you meet will be kept here, so you know whom to call when you next travel.'));
  };
  q.addEventListener('input', draw); reg.addEventListener('change', draw); draw();
  root.replaceChildren(el('div', { class: 'page' }, el('div', { class: 'paper' }, el('h2', { text: 'Brethren on the road' }), el('p', { class: 'sub', text: 'Planning a trip? Filter by country to see who you know there.' }), el('div', { class: 'toolbar' }, q, reg), list)));
}


// Past Master's jewel: the square with a quadrant arc and the sun's rays (drawn here; decorative, self-reported).
function pmEmblemSVG(size = 56) {
  const rays = Array.from({ length: 7 }, (_, i) => { const t = (-90 + (i * 90) / 6) * Math.PI / 180; return `<line x1="${(34 + 24 * Math.cos(t)).toFixed(1)}" y1="${(56 + 24 * Math.sin(t)).toFixed(1)}" x2="${(34 + 34 * Math.cos(t)).toFixed(1)}" y2="${(56 + 34 * Math.sin(t)).toFixed(1)}"/>`; }).join('');
  return `<svg viewBox="0 0 100 100" width="${size}" height="${size}" role="img" aria-label="Past Master emblem"><defs><linearGradient id="pmg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f0d58c"/><stop offset=".6" stop-color="#c9a24a"/><stop offset="1" stop-color="#8a6a22"/></linearGradient></defs>
  <circle cx="50" cy="50" r="47" fill="#0b1730" stroke="url(#pmg)" stroke-width="3"/>
  <g transform="translate(12 6) scale(.78)"><path d="M12 6 L12 76 L84 76 L84 62 L26 62 L26 6 Z" fill="url(#pmg)"/>
  <path d="M34 56 m0 -24 a24 24 0 0 1 24 24" fill="none" stroke="url(#pmg)" stroke-width="5" stroke-linecap="round"/>
  <g stroke="url(#pmg)" stroke-width="3" stroke-linecap="round">${rays}</g></g></svg>`;
}
function resumeCard() {
  const P = S.profile; if (!P.name && !P.lodge && !P.resume) return null;
  const lines = (P.resume || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return el('div', { class: 'resumecard' },
    P.pastMaster && el('div', { class: 'pmemblem', innerHTML: pmEmblemSVG(64), title: 'Past Master' + (P.pmYear ? ' ' + P.pmYear : '') }),
    el('div', { class: 'rbody' },
      el('h3', { text: (P.name || 'Brother') + (P.pastMaster ? ', PM' : '') }),
      P.lodge && el('div', { class: 'rlodge', text: 'Home lodge: ' + P.lodge }),
      P.pastMaster && el('div', { class: 'rpm', text: 'Past Master' + (P.pmYear ? ' \u00b7 ' + P.pmYear : '') }),
      P.grandLodge && el('div', { class: 'rgl', text: P.grandLodge }),
      lines.length > 0 && el('ul', { class: 'rlist' }, lines.map((l) => el('li', { text: l })))));
}
function profileForm() {
  const P = S.profile;
  const f = (label, node) => el('label', { class: 'pf' }, el('span', { text: label }), node);
  const inp = (k, ph, type = 'text', max = 120) => el('input', { type, value: P[k] || '', placeholder: ph, maxLength: max });
  const name = inp('name', 'Your name', 'text', 80), lodge = inp('lodge', 'Your home lodge, e.g. Harmony Lodge No. 12'), gl = inp('grandLodge', 'Your Grand Lodge'),
    email = inp('email', 'you@example.com', 'email'), phone = inp('phone', '+1 555 010 0100', 'tel', 40);
  const pm = el('input', { type: 'checkbox', checked: !!P.pastMaster }), pmYear = el('input', { type: 'text', inputMode: 'numeric', maxLength: 4, placeholder: 'Year, e.g. 2022', value: P.pmYear || '' });
  const syncPm = () => { const w = pmYear.closest('label'); if (w) w.hidden = !pm.checked; }; pm.addEventListener('change', syncPm);
  const resume = el('textarea', { placeholder: 'Raised 2015, Harmony No. 12\nWorshipful Master 2022\nScottish Rite, York Rite, Shrine\u2026', maxLength: 2000, rows: 6 }); resume.value = P.resume || '';
  const se = el('input', { type: 'checkbox', checked: P.shareEmail !== false }), sp = el('input', { type: 'checkbox', checked: P.sharePhone !== false });
  const save = async () => { S.profile = await api('PUT', 'api/profile', { name: name.value, lodge: lodge.value, grandLodge: gl.value, email: email.value, phone: phone.value, resume: resume.value, pastMaster: pm.checked, pmYear: pmYear.value, shareEmail: se.checked, sharePhone: sp.checked }); toast('Saved.'); };
  const wallet = el('div', { class: 'sub', text: 'Checking Wallet setup\u2026' });
  api('GET', 'api/pass/status').then((st) => wallet.replaceChildren(st.configured
    ? el('div', {}, el('p', { class: 'sub', text: 'A card for your phone with your name, contact details, resume and a QR code others can scan to save your contact. Save your details first, then re-add the card whenever they change.' }),
        el('a', { class: 'btn gold', href: 'api/pass', text: 'Add to Apple Wallet' }))
    : el('p', { class: 'sub', text: 'Not set up yet. It needs an Apple Developer Pass Type ID certificate on the server (missing: ' + st.missing.join(', ') + '). See the README.' }))).catch(() => {});
  const node = el('div', { class: 'pform' }, f('Name', name), f('Home lodge', lodge), el('div', { class: 'checkrow' }, el('label', {}, pm, ' I am a Past Master of my home lodge')), (() => { const w = f('Year installed (optional)', pmYear); w.hidden = !P.pastMaster; return w; })(), f('Grand Lodge', gl), f('Email', email), f('Phone', phone), f('Masonic resume', resume),
    el('div', { class: 'checkrow' }, el('label', {}, se, ' Put my email on the card and QR code'), ),
    el('div', { class: 'checkrow' }, el('label', {}, sp, ' Put my phone on the card and QR code')),
    el('div', { class: 'actions' }, el('button', { class: 'btn', text: 'Save', on: { click: save } })));
  return { node, wallet };
}
function renderMe() {
  const root = $('#view-me'); const s = stats(); const got = earned(s); const lv = level(s.lodges); const next = LEVELS.find((l) => l[0] > s.lodges);
  const pct = next ? Math.round(((s.lodges - lv[0]) / (next[0] - lv[0])) * 100) : 100;
  const profile = profileForm();
  const stat = (n, label) => el('div', { class: 'stat' }, el('b', { text: n }), el('span', { text: label }));
  root.replaceChildren(el('div', { class: 'page' }, el('div', { class: 'paper' },
    el('h2', { text: 'Your journey' }),
    el('div', { class: 'level' }, el('div', { class: 'badge', text: lv[2] }), el('div', { style: 'flex:1' }, el('h3', { text: lv[1] }), el('div', { class: 'sub', text: next ? `${next[0] - s.lodges} more ${next[0] - s.lodges === 1 ? 'lodge' : 'lodges'} to reach ${next[1]}` : 'You have travelled far and wide.' }), el('div', { class: 'bar' }, el('i', { style: `width:${pct}%` })))),
    el('div', { class: 'statgrid' }, stat(s.lodges, 'Lodges'), stat(s.jurisdictions, 'Jurisdictions'), stat(s.countries, 'Countries'), stat(s.km.toLocaleString(), 'Kilometres'), stat(Math.round(s.km * 0.621371).toLocaleString(), 'Miles'), stat(s.people, 'Brethren met'), stat(s.photos, 'Photographs')),
    el('h3', { class: 'sec', text: `Milestones · ${got.size} of ${MILESTONES.length}` }),
    el('div', { class: 'miles' }, MILESTONES.map(([id, ico, name, desc, fn, target]) => { const cur = Math.min(fn(s), target); const on = got.has(id);
      return el('div', { class: 'mile ' + (on ? 'got' : 'locked') }, el('div', { class: 'ico', text: ico }), el('div', { style: 'flex:1;min-width:0' }, el('b', { text: name }), el('small', { text: desc }), !on && el('div', { class: 'bar' }, el('i', { style: `width:${Math.round((cur / target) * 100)}%` })))); })),
    resumeCard(),
    el('h3', { class: 'sec', text: 'About you' }), profile.node,
    el('h3', { class: 'sec', text: 'Apple Wallet' }), profile.wallet,
    el('h3', { class: 'sec', text: 'Your data' }),
    el('p', { class: 'sub' }, 'Everything lives on your own server. ', el('a', { href: 'api/export', download: 'masonic-passport-backup.json', text: 'Download a backup' }), ' (photos are kept on the server).'),
    el('p', { class: 'sub' }, `Lodge listings: ${S.lodges.filter((l) => !String(l.id).startsWith('c')).length.toLocaleString()} from OpenStreetMap contributors (ODbL)${S.lodgeBuilt ? ', built ' + S.lodgeBuilt : ''}. Grand Lodges: members of the `, el('a', { href: 'https://www.cogmna.info/', target: '_blank', rel: 'noopener noreferrer', text: 'Conference of Grand Masters of Masons in North America' }), '.'),
    MULTI && el('p', { class: 'sub' }, 'Your passport is private to you. The people who run this site can see that you are a member, but not your visits, notes, contacts or photos.'),
    MULTI && el('button', { class: 'btn ghost small', text: 'Delete my passport', on: { click: async () => { if (!confirm('Permanently delete your account, every visit, note, contact and photo? This cannot be undone. Download a backup first if you want one.')) return; await api('DELETE', 'api/account'); location.reload(); } } }),
    el('button', { class: 'btn ghost small', text: 'Sign out', on: { click: async () => { await api('POST', 'api/logout'); location.reload(); } } }))));
}

// ---------- boot ----------
let started = false;
async function start() {
  if (started) return; started = true;
  try { await loadAll(); } catch (e) { started = false; if (e.message !== 'auth') $('#boot').textContent = 'Could not load: ' + e.message; return; }
  $('#login').hidden = true; $('#boot').hidden = true; $('#app').hidden = false;
  initMap(); renderChips(); showView(location.hash.slice(1) || 'map');
}
(async () => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  try {
    const s = await fetch('api/session', { credentials: 'same-origin' }).then((r) => r.json());
    if (s.pinRequired && !s.authed) { MULTI = !!s.multi; showLogin(); } else start();
  } catch { $('#boot').textContent = 'Cannot reach the passport server.'; }
})();
})();
