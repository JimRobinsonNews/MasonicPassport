#!/usr/bin/env python3
"""Turn raw OSM lodge data into public/data/lodges.json (compact rows), tagging
each lodge with its country and (US/Canada) state/province -> Grand Lodge id.

Needs: data/raw/osm_lodges.json (tools/fetch_osm_lodges.py).
Natural Earth boundaries are downloaded once into data/raw/.
"""
import json, subprocess, pathlib, datetime, re
ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT/"data"/"raw"
NE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"

def fetch(name):
    f = RAW/name
    if not f.exists() or f.stat().st_size < 1000:
        subprocess.run(["curl","-sSL","--fail","-o",str(f),NE+name],check=True)
    return json.loads(f.read_text())

def prep(fc, keyf):
    out = []
    for ft in fc["features"]:
        g = ft["geometry"]
        polys = g["coordinates"] if g["type"]=="MultiPolygon" else [g["coordinates"]]
        for poly in polys:
            xs=[p[0] for p in poly[0]]; ys=[p[1] for p in poly[0]]
            out.append((min(xs),min(ys),max(xs),max(ys),poly,keyf(ft["properties"])))
    return out

def inring(x,y,ring):
    c=False; j=len(ring)-1
    for i in range(len(ring)):
        xi,yi=ring[i]; xj,yj=ring[j]
        if (yi>y)!=(yj>y) and x < (xj-xi)*(y-yi)/(yj-yi)+xi: c=not c
        j=i
    return c

def find(x,y,polys):
    for x0,y0,x1,y1,poly,val in polys:
        if x0<=x<=x1 and y0<=y<=y1 and inring(x,y,poly[0]) and not any(inring(x,y,h) for h in poly[1:]):
            return val
    return None

def nearest_country(x,y,polys):
    # for coastal points just outside a coarse polygon: nearest bbox centre within ~0.5deg
    best=None;bd=0.6
    for x0,y0,x1,y1,poly,val in polys:
        if x0-bd<=x<=x1+bd and y0-bd<=y<=y1+bd:
            for px,py in poly[0][::3]:
                d=((px-x)**2+(py-y)**2)**.5
                if d<bd: bd=d;best=val
    return best

def lodge_no(name):
    m = re.search(r"(?:\bno\.?|#|\blodge)\s*(\d{1,4})\b", name, re.I)
    return int(m.group(1)) if m else None

def merge_imports(rows):
    """Add rows from data/imports/*.json (e.g. a Grand Lodge's list). A lodge already
    present from OpenStreetMap (same jurisdiction + lodge number + a shared name word or
    town) keeps its more precise OSM location and gets the list's canonical name."""
    merged = 0
    for f in sorted((ROOT/"data"/"imports").glob("lodges_*.json")):
        imp = json.loads(f.read_text()); fl = imp["fields"]
        for r in imp["rows"]:
            row = dict(zip(fl, r)); n = lodge_no(row["name"])
            words = {w for w in re.findall(r"[a-z]{3,}", row["name"].lower()) if w not in ("lodge",)}
            hit = None
            if n is not None:
                for o in rows:
                    if o[5] == row["jur"] and lodge_no(o[1]) == n and not o[0].startswith("imp-"):
                        ow = set(re.findall(r"[a-z]{3,}", o[1].lower()))
                        if words & ow or (row["city"] and o[6].lower() == row["city"].lower()): hit = o; break
            if not hit:  # OSM entries without a number: match on the lodge's own name
                base = lambda t: re.sub(r"\b(lodge|no\.?|f\s*&\s*a\s*m)\b|\d+|[^a-z ]", "", t.lower()).split()
                for o in rows:
                    if o[5] == row["jur"] and lodge_no(o[1]) is None and base(o[1]) and base(o[1]) == base(row["name"]): hit = o; break
            if hit:
                hit[1] = row["name"]; hit[6] = hit[6] or row["city"]; hit[0] = hit[0]; merged += 1
            else:
                rows.append([row["id"], row["name"], row["lat"], row["lon"], row["cc"], row["jur"], row["city"], row["street"], row["web"]])
    return merged

def main():
    raw = json.loads((RAW/"osm_lodges.json").read_text())
    countries = prep(fetch("ne_50m_admin_0_countries.geojson"), lambda p:p.get("ISO_A2_EH") if p.get("ISO_A2_EH") not in (None,"-99") else p.get("ISO_A2"))
    admin1 = prep(fetch("ne_50m_admin_1_states_provinces.geojson"), lambda p:p.get("iso_3166_2"))
    rows=[]; seen=set(); dropped=0
    for e in raw["elements"]:
        t=e.get("tags",{})
        lat=e.get("lat") or (e.get("center") or {}).get("lat"); lon=e.get("lon") or (e.get("center") or {}).get("lon")
        if lat is None: continue
        tagged = t.get("club")=="freemasonry" or t.get("social_centre:for")=="freemasons"
        if not tagged:
            nm=(t.get("name") or "").lower()
            if t.get("amenity") in ("pub","bar","restaurant","cafe","fast_food","hotel","biergarten","nightclub") or t.get("shop") or t.get("tourism"): continue
            if " arms" in nm or not re.search(r"masonic (hall|temple|lodge|cent|rooms|building|club)|freemasons.{0,2} hall|logenhaus|freimaurer", nm): continue
        name=(t.get("name") or t.get("official_name") or t.get("name:en") or "").strip()
        key=(round(lat,4),round(lon,4),name.lower())
        if key in seen: continue
        seen.add(key)
        cc=find(lon,lat,countries) or nearest_country(lon,lat,countries) or ""
        if not cc: dropped += 1; continue  # open sea / bad coordinates in OSM
        jur=""
        if cc in ("US","CA"):
            jur=find(lon,lat,admin1) or ""
            if jur and not jur.startswith(cc+"-"): jur=""
        city=t.get("addr:city") or t.get("addr:suburb") or ""
        street=" ".join(x for x in (t.get("addr:housenumber"),t.get("addr:street")) if x)
        web=t.get("website") or t.get("contact:website") or ""
        if web and not re.match(r"^https?://",web): web="http://"+web
        if not name:
            name="Masonic building"+(f" ({city})" if city else "")
        rows.append([f"{e['type'][0]}{e['id']}",name[:120],round(lat,5),round(lon,5),cc,jur,city[:60],street[:80],web[:200]])
    merged = merge_imports(rows)
    rows.sort(key=lambda r:(r[4],r[5],r[1]))
    out={"built":datetime.date.today().isoformat(),
         "source":"OpenStreetMap contributors (ODbL), tags club=freemasonry / social_centre:for=freemasons",
         "fields":["id","name","lat","lon","cc","jur","city","street","web"],"rows":rows}
    dst=ROOT/"public"/"data"/"lodges.json"; dst.parent.mkdir(parents=True,exist_ok=True)
    dst.write_text(json.dumps(out,separators=(",",":"),ensure_ascii=False))
    print(f"dropped {dropped} with no land location; merged {merged} imported lodges into existing OSM entries"); print(len(rows),"lodges ->",dst,f"{dst.stat().st_size/1e6:.1f} MB")
    from collections import Counter
    print(Counter(r[4] for r in rows).most_common(12))
if __name__=="__main__": main()
