// Membership admin: verify someone, issue their access code (shown once), reset / turn off / remove.
(() => {
'use strict';
const root = document.getElementById('root');
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'on') for (const [e, f] of Object.entries(v)) n.addEventListener(e, f);
    else if (k === 'text') n.textContent = v;
    else if (k in n) n[k] = v; else n.setAttribute(k, v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(k));
  return n;
};
const call = async (method, url, body) => {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== 'api/admin/login') { login(); throw new Error('auth'); }
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
};
const fmt = (d) => (d ? new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'never');

function login(msg) {
  const pin = el('input', { type: 'password', placeholder: 'Admin PIN', autocomplete: 'current-password' });
  const err = el('p', { class: 'err', text: msg || '' });
  const subRow = (s, pending) => {
    const nm = el('input', { value: s.name, maxLength: 140 });
    return el('div', { class: 'card' },
      pending ? nm : el('b', { text: s.name }),
      el('div', { class: 'muted', text: [s.city, s.cc, `${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}`, s.by && 'from ' + s.by, fmt(s.at)].filter(Boolean).join(' · ') }),
      el('a', { href: `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lon}`, target: '_blank', rel: 'noopener noreferrer', text: 'Check on Google Maps ↗' }),
      pending && s.near.length > 0 && el('div', { class: 'warn', text: 'Possible duplicate: ' + s.near.map((n) => `${n.name} (${n.m} m)`).join('; ') }),
      el('div', { class: 'row', style: 'margin-top:8px' }, pending
        ? [el('button', { text: 'Approve', on: { click: async () => { await call('POST', `api/admin/submissions/${s.id}/approve`, { name: nm.value }); main(); } } }),
           el('button', { class: 'ghost', text: 'Reject', on: { click: async () => { await call('POST', `api/admin/submissions/${s.id}/reject`, {}); main(); } } })]
        : el('button', { class: 'danger', text: 'Unpublish', on: { click: async () => { if (!confirm(`Remove “${s.name}” from the shared list? Members who stamped it keep their stamp.`)) return; await call('DELETE', `api/admin/community/${s.id}`); main(); } } })));
  };
  root.replaceChildren(...[el('h1', { text: 'Passport admin' }), el('form', { on: { submit: async (e) => {
    e.preventDefault();
    try { await call('POST', 'api/admin/login', { pin: pin.value }); main(); } catch (x) { err.textContent = x.message; }
  } } }, pin, el('button', { type: 'submit', text: 'Sign in' }), err)]);
  pin.focus();
}

let revealed = null; // {title, code} - lives only in memory, never stored
async function main() {
  let list, subs = { pending: [], approved: [] };
  try { list = await call('GET', 'api/admin/users'); subs = await call('GET', 'api/admin/submissions'); } catch (e) { if (e.message !== 'auth') root.textContent = e.message; return; }
  const name = el('input', { placeholder: 'Full name (as on their dues card)', maxLength: 80 });
  const lodge = el('input', { placeholder: 'Lodge and number (optional)', maxLength: 120 });
  const note = el('textarea', { rows: 2, placeholder: 'How you verified them, e.g. “Dues card seen 6 Dec, Lodge #123”. Only you see this.', maxLength: 400 });
  const err = el('p', { class: 'err' });
  const add = el('form', { class: 'card', on: { submit: async (e) => {
    e.preventDefault(); err.textContent = '';
    try { const r = await call('POST', 'api/admin/users', { name: name.value, lodge: lodge.value, note: note.value }); revealed = { title: `Access code for ${r.user.name}`, code: r.code }; main(); }
    catch (x) { err.textContent = x.message; }
  } } }, el('h2', { text: 'Add a verified member', style: 'margin-top:0' }), name, lodge, note, el('button', { type: 'submit', text: 'Create access code' }), err);

  const banner = revealed && el('div', { class: 'card' },
    el('h2', { text: revealed.title, style: 'margin-top:0' }),
    el('div', { class: 'code', text: revealed.code }),
    el('div', { class: 'warn', text: 'This is the only time the code is shown. It is stored only as a one-way hash, so it cannot be looked up later (use Reset to issue a new one). Send it to the member privately.' }),
    el('div', { class: 'row' },
      el('button', { text: 'Copy', on: { click: () => navigator.clipboard?.writeText(revealed.code) } }),
      el('button', { class: 'ghost', text: 'Done, hide it', on: { click: () => { revealed = null; main(); } } })));

  const rows = list.map((u) => el('div', { class: 'card' + (u.disabled ? ' off' : '') },
    el('div', { class: 'row' }, el('b', { class: 'grow', text: u.name + (u.lodge ? ' · ' + u.lodge : '') }), el('span', { class: 'muted', text: u.disabled ? 'Turned off' : 'Active' })),
    u.note && el('div', { class: 'muted', text: u.note }),
    el('div', { class: 'muted', text: `Added ${fmt(u.createdAt)} · last sign-in ${fmt(u.lastLogin)} · ${u.lodges} ${u.lodges === 1 ? 'lodge' : 'lodges'} stamped` }),
    el('div', { class: 'row', style: 'margin-top:8px' },
      el('button', { class: 'ghost', text: 'Reset code', on: { click: async () => { if (!confirm(`Issue ${u.name} a new code? Their current code stops working and any signed-in device is signed out.`)) return; const r = await call('POST', `api/admin/users/${u.id}/reset`); revealed = { title: `New access code for ${u.name}`, code: r.code }; main(); } } }),
      el('button', { class: 'ghost', text: u.disabled ? 'Turn back on' : 'Turn off', on: { click: async () => { await call('POST', `api/admin/users/${u.id}/${u.disabled ? 'enable' : 'disable'}`); main(); } } }),
      el('button', { class: 'danger', text: 'Delete member and all their data', on: { click: async () => { if (!confirm(`Permanently delete ${u.name} and every visit, note, contact and photo they stored? This cannot be undone.`)) return; await call('DELETE', `api/admin/users/${u.id}`); main(); } } }))));

  root.replaceChildren(...[
    el('div', { class: 'row' }, el('h1', { class: 'grow', text: 'Passport admin' }), el('button', { class: 'ghost', text: 'Sign out', on: { click: async () => { await call('POST', 'api/admin/logout'); login(); } } })),
    el('p', { class: 'muted', text: 'Verify a brother the way you normally would, then create his code here. You see who is a member and how many lodges he has stamped; you never see his notes, contacts or photos.' }),
    banner, add,
    el('h2', { text: `Lodge suggestions (${subs.pending.length})` }), subs.pending.length ? subs.pending.map((s) => subRow(s, true)) : el('p', { class: 'muted', text: 'Nothing waiting for review.' }),
    subs.approved.length > 0 && [el('h2', { text: `Shared lodges (${subs.approved.length})` }), subs.approved.map((s) => subRow(s, false))],
    el('h2', { text: `Members (${list.length})` }), rows.length ? rows : el('p', { class: 'muted', text: 'No members yet.' })].flat().filter(Boolean));
}

fetch('api/admin/session', { credentials: 'same-origin' }).then((r) => r.json()).then((s) => (s.authed ? main() : login()))
  .catch(() => { root.textContent = 'Membership mode is not enabled on this server.'; });
})();
