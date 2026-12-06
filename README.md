# Masonic Passport

A private, self-hosted travel passport for the lodges you have visited. A world map of lodges, a stamp for every visit, a place for photos, notes and the brethren you met, and quiet milestones that show where Freemasonry has taken you.

No accounts, no cloud, no tracking. One tiny Node server holds your data in a single JSON file and a `photos/` folder. Open it in a browser and use **Add to Home Screen / Install** to get an app icon.

## Run it

Requires Node 20+. No `npm install` needed (zero dependencies; Leaflet is vendored).

```bash
PASSPORT_PIN=1234 npm start
# -> http://127.0.0.1:8787
```

| Variable | Default | Meaning |
|---|---|---|
| `PASSPORT_PIN` | *(none)* | Gate the app and your data behind a PIN. **Set this** before exposing it beyond your own machine. |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | Use `HOST=0.0.0.0` to reach it from your phone on your LAN. |
| `DATA_DIR` | `./data` | Where `passport.json` and `photos/` live. **Back this folder up.** |

### Installing as an app

- **iPhone/iPad:** Safari → Share → *Add to Home Screen*.
- **Android/Chrome/Edge (desktop too):** menu → *Install app*.

Installing requires HTTPS (or `localhost`). For use away from home, put it behind a private tunnel such as Tailscale (`tailscale serve`) or Cloudflare Tunnel, keep the PIN on, and don't publish it openly. Your passport is personal.

## Deploy on a Raspberry Pi (private, only you)

The Pi runs the app. Tailscale makes it reachable only from your own signed-in devices, with HTTPS, and you open no router ports.

**1. Prepare the Pi.** Flash *Raspberry Pi OS Lite (64-bit)* with Raspberry Pi Imager (set a hostname, a user and SSH in the Imager's settings). A USB SSD is far more reliable than an SD card for data you care about. SSH in and update:

```bash
sudo apt update && sudo apt full-upgrade -y
```

**2. Install Node 22 and git.** The Pi's default Node is too old.

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs git openssl
node -v    # v22.x
```

**3. Get the app.**

```bash
git clone https://github.com/JimRobinsonNews/MasonicPassport.git ~/MasonicPassport
```

**4. Set your PIN in a private file** (pick something long, not 1234):

```bash
sudo install -m 600 /dev/null /etc/masonic-passport.env
echo 'PASSPORT_PIN=your-long-pin-here' | sudo tee /etc/masonic-passport.env
```

**5. Run it as a service.** Create `/etc/systemd/system/masonic-passport.service` (replace `pi` with your username):

```ini
[Unit]
Description=Masonic Passport
After=network-online.target
Wants=network-online.target

[Service]
User=pi
WorkingDirectory=/home/pi/MasonicPassport
EnvironmentFile=/etc/masonic-passport.env
Environment=PORT=8787
ExecStart=/usr/bin/node server/server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now masonic-passport
systemctl status masonic-passport     # should say "active (running)"
```

It listens on `127.0.0.1:8787` only, so nothing can reach it yet.

**6. Add Tailscale** (free for personal use). On the Pi:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
sudo tailscale serve --bg 8787
```

`tailscale up` prints a link to sign in. Then install Tailscale on your phone and laptop and sign in with the **same account**. In the Tailscale admin console, enable *MagicDNS* and *HTTPS Certificates* (DNS tab) if `serve` asks. It prints your private address, like `https://pi.your-tailnet.ts.net`.

Open that address on your phone: sign in with your PIN, then Share → *Add to Home Screen* (iPhone) or menu → *Install app* (Android).

**7. Back up nightly.** Everything that matters is in `data/` (`passport.json` and `photos/`). Create `~/backup-passport.sh`:

```bash
#!/bin/sh
set -e
DEST="$HOME/passport-backups"
mkdir -p "$DEST"
tar czf "$DEST/passport-$(date +%F).tar.gz" -C "$HOME/MasonicPassport" data --exclude=data/raw
ls -1t "$DEST"/passport-*.tar.gz | tail -n +15 | xargs -r rm --   # keep the last 14
```

```bash
chmod +x ~/backup-passport.sh
(crontab -l 2>/dev/null; echo '30 3 * * * /home/pi/backup-passport.sh') | crontab -
```

Backups on the same Pi won't survive a dead card or drive, so also copy them elsewhere now and then: to your laptop (`scp pi@pi.your-tailnet.ts.net:passport-backups/*.tar.gz .`) or a USB stick. To restore, stop the service, untar into `~/MasonicPassport`, and start it again.

**Updating the app later:**

```bash
cd ~/MasonicPassport && git pull && sudo systemctl restart masonic-passport
```

Checking it's private: from a device that is *not* on your Tailscale account (phone off Wi-Fi with Tailscale switched off), the address should not load. If you later enable Tailscale *Funnel*, you would be exposing it publicly: don't.

## Membership mode (many members, you issue the codes)

For hosting it for a group (for example at `https://yoursite.org/passport`): start the server with an admin PIN instead of a single shared PIN.

```bash
ADMIN_PIN='a-long-secret-only-you-know' BASE_PATH=/passport COOKIE_SECURE=1 node server/server.js
```

1. Open `/passport/admin.html` and sign in with the admin PIN.
2. After you have verified a brother your usual way, add his name (and lodge, and a private note of how you verified him). The page shows his **access code** (like `4MV2G-ZF26V`) once. Send it to him privately.
3. He opens `/passport/`, types the code, and gets his own passport. Everyone's visits, notes, contacts and photos are stored separately (`data/users/<id>/`).

From the admin page you can **reset** a code (the old one stops working and signed-in devices are signed out), **turn a member off** (reversible), or **delete** a member together with all of his data. Members can also delete their own passport from the Journey tab.

Notes:
- Codes are random (about 49 bits), stored only as an HMAC, and can never be displayed again. Wrong guesses are throttled to 5 per client per 10 minutes.
- Admins see name, lodge, your note, last sign-in and how many lodges a member has stamped. They do not see his notes, contacts or photos through the app. Anyone with shell access to the server's disk can, so keep the host locked down and tell members who can reach it.
- `BASE_PATH` makes the app live under a subpath; the proxy can pass the full path through or strip it. Set `COOKIE_SECURE=1` when serving over HTTPS (it is also set automatically when the proxy sends `X-Forwarded-Proto: https`).
- Back up the whole `data/` folder (it contains `users.json`, `.secret` and every member's data). Losing `.secret` invalidates all codes.
- Without `ADMIN_PIN` the app runs in single-user mode (`PASSPORT_PIN`) exactly as before.

## What it does

- **Map**: lodges worldwide, clustered, plus a diamond marker for each Grand Lodge in the Conference of Grand Masters of Masons in North America. Search by lodge, city or Grand Lodge. Tap one to stamp it.
- **Passport**: every visit becomes a hand-stamped seal with the lodge, place and date.
- **Each visit**: date, occasion, notes, photos (resized on the device), return visits, and the brethren you met with role, lodge, email and phone.
- **Brethren**: everyone you've met in one place, filterable by country, so you know whom to call before your next trip.
- **Journey**: a traveller level, stats (lodges, jurisdictions, countries, kilometres) and 22 milestones. No leaderboards, and no titles that echo Masonic degrees. The entry form reminds you to record fellowship only, never ritual.
- **Add a lodge** with the **+** button if one isn't listed.

## Apple Wallet card (optional, set up later)

The Journey tab can produce a card for your iPhone with your name, home lodge, contact details, a free-text Masonic resume and a QR code that saves your contact. It is labelled as a self-reported travel passport, not proof of membership.

Apple only accepts passes signed with a certificate from a paid Apple Developer account:

1. In the Apple Developer portal, create a **Pass Type ID** (for example `pass.com.yourname.masonicpassport`) and a certificate for it. Export the certificate and private key as PEM.
2. Download Apple's **WWDR** intermediate certificate (PEM).
3. Put `pass.pem`, `pass.key` and `wwdr.pem` in `data/pass/` (gitignored; never commit them).
4. Start the server with `PASS_TYPE_ID=pass.com.yourname.masonicpassport APPLE_TEAM_ID=YOURTEAMID` (plus `PASS_KEY_PASSPHRASE` if the key is encrypted). `openssl` must be installed.

The pass does not update itself: re-add it after you change your details or stamp new lodges.

## About the lodge data (please read)

cogmna.info is the site of the *Conference of Grand Masters of Masons in North America*. It does **not** publish a list of lodges, and recognition is decided by each Grand Lodge, not by a central list. Its Commission on Information for Recognition ([masonicrecognition.org](https://masonicrecognition.org)) publishes research reports on Grand Lodges, but explicitly makes no recognition recommendations.

So this app combines:

1. **Grand Lodges**: the Conference's member Grand Lodges (US states, DC, Puerto Rico, Canadian provinces, State of York Mexico, American-Canadian Grand Lodge of Germany), in [`public/data/grand_lodges.json`](public/data/grand_lodges.json). Pins mark each seat city (approximate). Please check and correct against the current COGMNA roster.
   Also listed, in a lighter style, are about 35 other well-known Grand Lodges (UGLE, Scotland, Ireland, the Australian states, France, Switzerland's Alpina and others). They are not COGMNA members and are there for travel interest. Check recognition with your own Grand Lodge.
2. **Lodge buildings**: from OpenStreetMap (tagged `club=freemasonry` / `social_centre:for=freemasons`, plus buildings *named* Masonic Hall, Temple, Freemasons' Hall and so on, searched country by country). UGLE and most other Grand Lodges publish no open lodge directory, so coverage is partial, and many real lodges are missing: add them with **+** and **not verified as regular**. The app says so, and you should confirm recognition with your own Grand Lodge before visiting anywhere.

Refresh the lodge list any time:

```bash
npm run data      # fetches from OpenStreetMap's Overpass API (can take a few retries)
```

Map tiles come from OpenStreetMap's public tile server, which is fine for personal use. For heavier use, change `TILE_URL` at the top of `public/app.js` to a provider you have a key for.

## Layout

```
server/server.js     API, PIN/cookie auth, uploads, static files (no deps)
public/              the app (index.html, app.js, style.css, service worker, manifest)
public/data/         grand_lodges.json, lodges.json (generated)
tools/               data builders (Python 3, standard library only)
data/                YOUR passport (gitignored): passport.json, photos/
```

## Privacy and safety notes

- Your data never leaves your server. Only map tiles are fetched from OpenStreetMap.
- Photos and `/api` require the PIN cookie, and the PIN check is rate-limited and constant-time. If you run it without a PIN, anyone who can reach the port can read and edit your passport.
- Contact details of other brethren are stored. Be considerate: keep to what they've shared with you.

Lodge data © OpenStreetMap contributors (ODbL). Map library: Leaflet and Leaflet.markercluster (BSD-2 / MIT).
