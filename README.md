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
