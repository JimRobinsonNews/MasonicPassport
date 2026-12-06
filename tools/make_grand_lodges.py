#!/usr/bin/env python3
"""Generate public/data/grand_lodges.json: the Grand Lodges that are members of the
Conference of Grand Masters of Masons in North America (cogmna.info).

Coordinates are the (approximate) city of each Grand Lodge's seat -- verify and
edit as needed. `id` is an ISO-3166-2 code where the Grand Lodge governs a
single state/province, which lets lodges be matched to it by location.
"""
import json, pathlib
R = [
 # id, name, seat city, lat, lon
 ("US-AL","Alabama","Montgomery",32.377,-86.300),("US-AK","Alaska","Anchorage",61.218,-149.900),
 ("US-AZ","Arizona","Phoenix",33.448,-112.074),("US-AR","Arkansas","Little Rock",34.746,-92.290),
 ("US-CA","California","San Francisco",37.775,-122.419),("US-CO","Colorado","Highlands Ranch",39.554,-104.969),
 ("US-CT","Connecticut","Wallingford",41.457,-72.823),("US-DE","Delaware","Wilmington",39.739,-75.540),
 ("US-DC","District of Columbia","Washington",38.907,-77.037),("US-FL","Florida","Jacksonville",30.332,-81.656),
 ("US-GA","Georgia","Macon",32.841,-83.632),("US-HI","Hawaii","Honolulu",21.307,-157.858),
 ("US-ID","Idaho","Boise",43.615,-116.202),("US-IL","Illinois","Springfield",39.782,-89.650),
 ("US-IN","Indiana","Indianapolis",39.768,-86.158),("US-IA","Iowa","Cedar Rapids",41.977,-91.666),
 ("US-KS","Kansas","Topeka",39.048,-95.678),("US-KY","Kentucky","Louisville",38.253,-85.759),
 ("US-LA","Louisiana","Alexandria",31.311,-92.445),("US-ME","Maine","Portland",43.661,-70.255),
 ("US-MD","Maryland","Cockeysville",39.481,-76.644),("US-MA","Massachusetts","Boston",42.360,-71.058),
 ("US-MI","Michigan","Lansing",42.733,-84.555),("US-MN","Minnesota","Chanhassen",44.862,-93.531),
 ("US-MS","Mississippi","Jackson",32.299,-90.185),("US-MO","Missouri","Columbia",38.952,-92.334),
 ("US-MT","Montana","Helena",46.589,-112.039),("US-NE","Nebraska","Lincoln",40.814,-96.703),
 ("US-NV","Nevada","Reno",39.530,-119.814),("US-NH","New Hampshire","Concord",43.208,-71.538),
 ("US-NJ","New Jersey","Trenton",40.217,-74.743),("US-NM","New Mexico","Albuquerque",35.084,-106.651),
 ("US-NY","New York","New York",40.713,-74.006),("US-NC","North Carolina","Raleigh",35.780,-78.639),
 ("US-ND","North Dakota","Fargo",46.877,-96.790),("US-OH","Ohio","Columbus",39.961,-82.999),
 ("US-OK","Oklahoma","Guthrie",35.879,-97.425),("US-OR","Oregon","Tigard",45.431,-122.771),
 ("US-PA","Pennsylvania","Philadelphia",39.952,-75.165),("US-RI","Rhode Island","Providence",41.824,-71.413),
 ("US-SC","South Carolina","Columbia",34.000,-81.035),("US-SD","South Dakota","Sioux Falls",43.545,-96.731),
 ("US-TN","Tennessee","Nashville",36.163,-86.782),("US-TX","Texas","Waco",31.549,-97.147),
 ("US-UT","Utah","Salt Lake City",40.761,-111.891),("US-VT","Vermont","South Burlington",44.467,-73.171),
 ("US-VA","Virginia","Richmond",37.541,-77.436),("US-WA","Washington","Tumwater",47.007,-122.909),
 ("US-WV","West Virginia","Charleston",38.350,-81.633),("US-WI","Wisconsin","Waukesha",43.012,-88.231),
 ("US-WY","Wyoming","Casper",42.867,-106.313),("US-PR","Puerto Rico","San Juan",18.466,-66.106),
 ("CA-AB","Alberta","Calgary",51.045,-114.057),("CA-BC","British Columbia and Yukon","Richmond",49.166,-123.134),
 ("CA-MB","Manitoba","Winnipeg",49.895,-97.138),("CA-NB","New Brunswick","Fredericton",45.964,-66.643),
 ("CA-NL","Newfoundland and Labrador","St. John's",47.561,-52.713),("CA-NS","Nova Scotia","Truro",45.365,-63.280),
 ("CA-ON","Ontario","Hamilton",43.256,-79.869),("CA-PE","Prince Edward Island","Charlottetown",46.238,-63.131),
 ("CA-QC","Quebec","Montreal",45.502,-73.567),("CA-SK","Saskatchewan","Regina",50.445,-104.619),
 ("MX-YORK","State of York, Mexico","Mexico City",19.433,-99.133),
 ("DE-ACGL","American-Canadian Grand Lodge of Germany","Germany",50.110,8.682),
]
out = [{"id":i,"name":f"Grand Lodge of {n}" if not n.startswith(("State","American")) else f"Grand Lodge of the {n}" if n.startswith("State") else f"{n}",
        "seat":s,"lat":a,"lon":o} for i,n,s,a,o in R]
# Fix naming for special ones
for g in out:
    if g["id"]=="US-DC": g["name"]="Grand Lodge of the District of Columbia"
    if g["id"]=="US-MA": g["name"]="Grand Lodge of Masons in Massachusetts"
    if g["id"]=="CA-BC": g["name"]="Grand Lodge of British Columbia and Yukon"
    if g["id"]=="CA-AB": g["name"]="Grand Lodge of Alberta"
    if g["id"]=="MX-YORK": g["name"]="Grand Lodge of the State of York, Mexico"
    g["region"]="us" if g["id"].startswith("US") else "ca" if g["id"].startswith("CA") else "other"
p = pathlib.Path(__file__).resolve().parent.parent/"public"/"data"/"grand_lodges.json"
p.parent.mkdir(parents=True, exist_ok=True); p.write_text(json.dumps(out, indent=1, ensure_ascii=False)); print(len(out),"grand lodges ->",p)
