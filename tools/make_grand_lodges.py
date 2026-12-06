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
for g in out:
    g["cc"] = {"MX-YORK": "MX", "DE-ACGL": "DE"}.get(g["id"], g["id"][:2]); g["cogmna"] = True

# Other well-known Grand Lodges (NOT COGMNA members). Seat cities are approximate;
# recognition is decided by each Grand Lodge, so these are listed for travel interest only.
EXTRA = [
 ("GB-UGLE","United Grand Lodge of England","London (Freemasons' Hall)",51.5159,-0.1209,"GB"),
 ("GB-SCT","Grand Lodge of Scotland","Edinburgh",55.9556,-3.1966,"GB"),
 ("IE-GLI","Grand Lodge of Ireland","Dublin",53.3405,-6.2566,"IE"),
 ("AU-NSW","United Grand Lodge of New South Wales and the Australian Capital Territory","Sydney",-33.8764,151.2075,"AU"),
 ("AU-VIC","United Grand Lodge of Victoria","Melbourne",-37.8116,144.9840,"AU"),
 ("AU-QLD","United Grand Lodge of Queensland","Brisbane",-27.4698,153.0251,"AU"),
 ("AU-SA","Grand Lodge of South Australia and the Northern Territory","Adelaide",-34.9285,138.5999,"AU"),
 ("AU-WA","Grand Lodge of Western Australia","Perth",-31.9505,115.8605,"AU"),
 ("AU-TAS","Grand Lodge of Tasmania","Hobart",-42.8821,147.3272,"AU"),
 ("NZ-GLNZ","Grand Lodge of New Zealand","Wellington",-41.2866,174.7756,"NZ"),
 ("ZA-GLSA","Grand Lodge of South Africa","Cape Town",-33.9249,18.4241,"ZA"),
 ("FR-GLNF","Grande Loge Nationale Française","Paris",48.8566,2.3522,"FR"),
 ("CH-ALPINA","Grand Lodge Alpina (Switzerland)","Switzerland (approx., Bern)",46.9480,7.4474,"CH"),
 ("DE-VGLVD","United Grand Lodges of Germany","Berlin",52.5200,13.4050,"DE"),
 ("NL-GON","Grand Orient of the Netherlands","The Hague",52.0705,4.3007,"NL"),
 ("DK-DOF","Danish Order of Freemasons","Copenhagen",55.6761,12.5683,"DK"),
 ("SE-SFMO","Swedish Order of Freemasons","Stockholm",59.3293,18.0686,"SE"),
 ("NO-NOF","Norwegian Order of Freemasons","Oslo",59.9139,10.7522,"NO"),
 ("FI-GLF","Grand Lodge of Finland","Helsinki",60.1699,24.9384,"FI"),
 ("IS-IOF","Icelandic Order of Freemasons","Reykjavik",64.1466,-21.9426,"IS"),
 ("IT-GOI","Grande Oriente d'Italia","Rome",41.9028,12.4964,"IT"),
 ("ES-GLE","Gran Logia de España","Madrid",40.4168,-3.7038,"ES"),
 ("PT-GLLP","Grande Loja Legal de Portugal","Lisbon",38.7223,-9.1393,"PT"),
 ("AT-GLA","Grand Lodge of Austria","Vienna",48.2082,16.3738,"AT"),
 ("GR-GLG","Grand Lodge of Greece","Athens",37.9838,23.7275,"GR"),
 ("IL-GLI","Grand Lodge of the State of Israel","Jerusalem",31.7683,35.2137,"IL"),
 ("IN-GLI","Grand Lodge of India","New Delhi",28.6139,77.2090,"IN"),
 ("PH-GLP","Grand Lodge of Free and Accepted Masons of the Philippines","Manila",14.5995,120.9842,"PH"),
 ("JP-GLJ","Grand Lodge of Japan","Tokyo",35.6762,139.6503,"JP"),
 ("CL-GLC","Gran Logia de Chile","Santiago",-33.4489,-70.6693,"CL"),
 ("AR-GLA","Gran Logia de la Argentina de Libres y Aceptados Masones","Buenos Aires",-34.6037,-58.3816,"AR"),
 ("CU-GLC","Gran Logia de la Isla de Cuba","Havana",23.1136,-82.3666,"CU"),
 ("GH-GLG","Grand Lodge of Ghana","Accra",5.6037,-0.1870,"GH"),
 ("NG-GLN","Grand Lodge of Nigeria","Lagos",6.5244,3.3792,"NG"),
]
for i, n, seat, a, o, c in EXTRA:
    out.append({"id": i, "name": n, "seat": seat, "lat": a, "lon": o, "region": "other", "cc": c, "cogmna": False})

p = pathlib.Path(__file__).resolve().parent.parent/"public"/"data"/"grand_lodges.json"
p.parent.mkdir(parents=True, exist_ok=True); p.write_text(json.dumps(out, indent=1, ensure_ascii=False)); print(len(out),"grand lodges ->",p)
