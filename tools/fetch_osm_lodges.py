#!/usr/bin/env python3
"""Download Freemasonry lodge buildings from OpenStreetMap (Overpass API).

Output: data/raw/osm_lodges.json  (raw Overpass elements, gitignored)
Run:    python3 tools/fetch_osm_lodges.py
"""
import json, subprocess, sys, time, pathlib

ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
QUERY = """[out:json][timeout:600];
(
  nwr["club"="freemasonry"];
  nwr["social_centre:for"="freemasons"];
);
out center tags;"""
OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "raw" / "osm_lodges.json"

def main():
    delay = 20
    for attempt in range(12):
        ep = ENDPOINTS[attempt % len(ENDPOINTS)]
        try:
            out = subprocess.run(
                ["curl", "-sS", "--fail", "-m", "700", "-A", "MasonicPassport-data-build/0.1",
                 "--data-urlencode", "data=" + QUERY, ep],
                capture_output=True, check=True).stdout
            data = json.loads(out)
            els = data.get("elements", [])
            if not els:
                raise RuntimeError("empty result")
            OUT.parent.mkdir(parents=True, exist_ok=True)
            OUT.write_text(json.dumps(data))
            print(f"OK {len(els)} elements from {ep} -> {OUT}")
            return
        except Exception as e:
            print(f"attempt {attempt+1} via {ep} failed: {e}; retry in {delay}s", file=sys.stderr)
            time.sleep(delay); delay = min(delay * 1.5, 120)
    sys.exit("giving up")

if __name__ == "__main__":
    main()
