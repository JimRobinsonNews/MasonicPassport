#!/usr/bin/env python3
"""Post-deploy check. Usage: smoke_test.py https://gascottishrite.org/passport  [ADMIN_PIN]
Without the PIN it only checks public behaviour (nothing is created)."""
import sys, json, os, ssl, urllib.request, urllib.error
CTX = ssl.create_default_context(cafile='/etc/ssl/cert.pem' if os.path.exists('/etc/ssl/cert.pem') else None)  # macOS python often lacks CA certs
base = sys.argv[1].rstrip('/'); pin = sys.argv[2] if len(sys.argv) > 2 else None
ok = True
def call(m, p, body=None, cookie=None):
    h = {'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 passport-smoke-test'}
    if cookie: h['Cookie'] = cookie
    rq = urllib.request.Request(base + p, json.dumps(body).encode() if body is not None else None, h, method=m)
    try: r = urllib.request.urlopen(rq, timeout=15, context=CTX)
    except urllib.error.HTTPError as e: r = e
    return r.status, r.read(), r.headers.get('Set-Cookie')
def check(name, cond, extra=''):
    global ok; ok &= bool(cond); print(('PASS ' if cond else 'FAIL ') + name, extra)
s, b, _ = call('GET', '/'); check('app page loads', s == 200 and b'Masonic Passport' in b)
s, b, _ = call('GET', '/api/session'); j = json.loads(b); check('membership mode on', j.get('multi') is True and j.get('authed') is False, j)
check('state requires sign-in', call('GET', '/api/state')[0] == 401)
check('photos require sign-in', call('GET', '/photos/' + 'a' * 24 + '.jpg')[0] == 401)
check('admin requires sign-in', call('GET', '/api/admin/users')[0] == 401)
check('lodge data served', call('GET', '/data/lodges.json')[0] == 200)
check('.secret / users.json not exposed', all(call('GET', p)[0] in (403, 404) for p in ('/.secret', '/users.json', '/../data/users.json')))
if pin:
    s, _, ck = call('POST', '/api/admin/login', {'pin': pin}); check('admin login', s == 200 and ck and 'Secure' in ck and 'HttpOnly' in ck, '(cookie flags: ' + (ck or '').split(';', 1)[-1].strip() + ')')
    c = ck.split(';')[0]
    s, b, _ = call('POST', '/api/admin/users', {'name': 'Smoke Test'}, c); u = json.loads(b); check('create member', s == 201)
    s, b, ck2 = call('POST', '/api/login', {'pin': u['code']}); check('member login', s == 200)
    check('member state', call('GET', '/api/state', cookie=ck2.split(';')[0])[0] == 200)
    check('member cannot use admin', call('GET', '/api/admin/users', cookie=ck2.split(';')[0])[0] == 401)
    check('cleanup (delete test member)', call('DELETE', '/api/admin/users/' + u['user']['id'], None, c)[0] == 200)
print('\nALL PASSED' if ok else '\nSOME CHECKS FAILED'); sys.exit(0 if ok else 1)
