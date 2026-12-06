#!/usr/bin/env python3
"""Download Freemasonry lodge buildings from OpenStreetMap (Overpass API).

1. Everything tagged club=freemasonry / social_centre:for=freemasons (worldwide).
2. Per country, buildings *named* like a Masonic Hall / Temple / Freemasons' Hall
   (many are untagged). Done country by country because a worldwide name search
   times out on the public servers. Failed countries are skipped; re-run to retry.

Output: data/raw/osm_lodges.json (raw elements, gitignored)
Run:    python3 tools/fetch_osm_lodges.py [--no-eu]
"""
import json, subprocess, sys, time, pathlib

ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter",
             "https://overpass.kumi.systems/api/interpreter"]
OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "raw" / "osm_lodges.json"
TAGGED = 'nwr["club"="freemasonry"];\n  nwr["social_centre:for"="freemasons"];'
NAME_RE = "Masonic|Freemason|Freimaurer|Logenhaus|Loge "
REGIONS = ["IM", "JE", "GG", "IE", "GB", "NZ", "ZA", "CH", "AT", "NL", "BE", "DK", "SE", "NO", "FI", "IS", "IT", "ES", "PT", "GR",
           "TR", "IL", "IN", "PH", "JP", "SG", "MY", "HK", "KE", "GH", "NG", "JM", "TT", "BB", "BS", "BM", "MT", "CY", "AU", "DE", "FR", "CA", "BR", "US"]

EU = {"IE", "AT", "NL", "BE", "DK", "SE", "FI", "IT", "ES", "PT", "GR", "MT", "CY", "DE", "FR"}  # EU members in REGIONS

def run(body, attempts=5):
    delay = 15
    for i in range(attempts):
        ep = ENDPOINTS[i % len(ENDPOINTS)]
        try:
            out = subprocess.run(["curl", "-sS", "--fail", "-m", "400", "-A", "MasonicPassport-data-build/0.1",
                                  "--data-urlencode", "data=" + body, ep], capture_output=True, check=True).stdout
            return json.loads(out)["elements"]
        except Exception as e:
            print(f"  attempt {i+1} failed ({type(e).__name__}); retry in {delay}s", file=sys.stderr, flush=True)
            time.sleep(delay); delay = min(delay * 1.6, 90)
    return None

def main():
    got = {}
    def add(els):
        for e in els or []: got[(e["type"], e["id"])] = e
    def save():
        OUT.parent.mkdir(parents=True, exist_ok=True)
        OUT.write_text(json.dumps({"elements": list(got.values())}))
    els = run(f'[out:json][timeout:300];\n(\n  {TAGGED}\n);\nout center tags;')
    if els is None: sys.exit("tagged query failed; try again later")
    add(els); save(); print(f"tagged: {len(got)}", flush=True)
    for cc in REGIONS:
        if "--no-eu" in sys.argv and cc in EU: continue
        q = (f'[out:json][timeout:300];\narea["ISO3166-1"="{cc}"][admin_level=2]->.a;\n'
             f'nwr(area.a)["name"~"{NAME_RE}",i]["club"!="freemasonry"]["social_centre:for"!="freemasons"];\nout center tags;')
        els = run(q, attempts=3)
        if els is None: print(f"{cc}: skipped (servers busy)", flush=True); continue
        add(els); save(); print(f"{cc}: +{len(els)} candidates (total {len(got)})", flush=True)
        time.sleep(3)
    print("done", len(got), "->", OUT)

if __name__ == "__main__":
    main()
