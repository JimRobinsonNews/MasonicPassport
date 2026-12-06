#!/usr/bin/env python3
"""Import a Grand Lodge's mailing-label PDF into data/imports/lodges_<code>.json (merged into public/data/lodges.json by tools/build_lodges.py).

  python3 tools/import_lodge_labels.py data/private/Lodge_Mailing_Labels.pdf GA

PRIVACY: mailing labels often carry a secretary's home address or a P.O. box. Only
lodge name, number, town and a TOWN-LEVEL location are written to the (committed)
output. Street addresses and P.O. boxes are never stored. The source PDF lives in
data/private/ (gitignored). Pins are placed at the town centre and spread slightly
so lodges in one town do not sit on top of each other: they are not hall locations.
Geocoding uses OpenStreetMap Nominatim (1 request/sec); results are cached in
data/private/geocache.json.
"""
import json, math, pathlib, re, subprocess, sys, time, urllib.parse
ROOT = pathlib.Path(__file__).resolve().parent.parent
STATES = {"GA": "Georgia"}

def parse(pdf):
    txt = subprocess.run(["pdftotext", "-raw", str(pdf), "-"], capture_output=True, text=True, check=True).stdout
    blocks, cur = [], None
    for line in (l.strip() for l in txt.splitlines()):
        if not line: continue
        m = re.match(r"^(.+?)\s+#\s*(\d+)\s*$", line)
        if m and not re.search(r"\bbox\b", line, re.I):
            if cur is not None and not cur["lines"] and cur["num"] == int(m.group(2)): blocks.pop()  # duplicate title line
            cur = {"name": re.sub(r"\s+", " ", m.group(1)).strip(), "num": int(m.group(2)), "lines": []}; blocks.append(cur)
        elif cur: cur["lines"].append(line)
    out = []
    for b in blocks:
        last = next((l for l in reversed(b["lines"]) if re.search(r"\b\d{5}(-\d{4})?\s*$", l)), None)
        if not last: print("no city line:", b["name"], b["num"], file=sys.stderr); continue
        m = re.match(r"^(.*?)[\s,]+([A-Za-z]{2}|Georgia)\.?\s+(\d{5})(?:-\d{4})?$", last)
        if not m: print("unparsed:", last, file=sys.stderr); continue
        st = "GA" if m.group(2).lower() == "georgia" else m.group(2).upper()
        if b["name"].lower().startswith("gl of"): continue  # the Grand Lodge itself
        out.append({"name": b["name"], "num": b["num"], "city": re.sub(r"\s+", " ", m.group(1)).strip(" ,"), "st": st})
    return out

ALIASES = {"talbolton": "Talbotton"}  # typos seen in source lists

def geocode(city, st, cache, cf):
    city = ALIASES.get(city.lower(), re.sub(r"\bMc\s+(?=[A-Z])", "Mc", city))  # "Mc Donough" -> "McDonough"
    key = f"{city.lower()}|{st}"
    if key in cache: return cache[key]
    q = urllib.parse.urlencode({"city": city, "state": st, "country": "us", "format": "jsonv2", "limit": 1})
    time.sleep(1.2)
    r = subprocess.run(["curl", "-sS", "-m", "30", "-A", "MasonicPassport-data-build/0.1", "https://nominatim.openstreetmap.org/search?" + q], capture_output=True, text=True)
    try: j = json.loads(r.stdout)
    except Exception: return None
    cache[key] = [float(j[0]["lat"]), float(j[0]["lon"])] if j else None
    cf.write_text(json.dumps(cache))
    return cache[key]

def main(pdf, code):
    code = code.upper(); state_name = STATES.get(code, code)
    cf = ROOT / "data" / "private" / "geocache.json"; cf.parent.mkdir(parents=True, exist_ok=True)
    cache = json.loads(cf.read_text()) if cf.exists() else {}
    lodges = parse(pdf); print(len(lodges), "lodges parsed", flush=True)
    by_town = {}
    for l in lodges: by_town.setdefault((l["city"].lower(), l["st"]), []).append(l)
    rows, missing = [], []
    for (c, st), group in by_town.items():
        pt = geocode(group[0]["city"], st, cache, cf)
        if not pt: missing += [f'{g["name"]} #{g["num"]} ({g["city"]}, {st})' for g in group]; continue
        for k, l in enumerate(group):
            n = len(group); ang = 2 * math.pi * k / n; rad = 0 if n == 1 else 0.004 + 0.0015 * (n > 6)
            lat = pt[0] + rad * math.sin(ang); lon = pt[1] + rad * math.cos(ang) / max(0.2, math.cos(math.radians(pt[0])))
            slug = re.sub(r"[^a-z0-9]+", "-", l["name"].lower()).strip("-")
            rows.append([f"{code.lower()}-{l['num']}-{slug}"[:60], (l["name"] if l["name"].lower().endswith("lodge") else l["name"] + " Lodge") + f" No. {l['num']}", round(lat, 5), round(lon, 5), "US", f"US-{l['st']}", l["city"].title() if l["city"].isupper() else l["city"], "", ""])
    rows.sort(key=lambda r: r[1])
    dst = ROOT / "data" / "imports" / f"lodges_{code.lower()}.json"; dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(json.dumps({"built": time.strftime("%Y-%m-%d"), "source": f"Grand Lodge of {state_name} mailing list (town-level locations)",
                               "fields": ["id", "name", "lat", "lon", "cc", "jur", "city", "street", "web"], "rows": rows}, separators=(",", ":"), ensure_ascii=False))
    print(f"{len(rows)} placed -> {dst}"); 
    if missing: print("NOT placed:", *missing, sep="\n  ")

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "GA")
