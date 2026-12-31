"""Writes config/hotels.json: every lodging place near each mountain in config/mountains.json.

Run it after adding a mountain:  pip install pyarrow && python3 scripts/build-hotels.py
Data: Overture Maps places, https://overturemaps.org (CDLA-Permissive-2.0).
"""
import json
import math
import os
import re
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pyarrow.parquet as pq
from pyarrow import fs

ROOT = Path(__file__).resolve().parent.parent
BUCKET = "overturemaps-us-west-2"
RADIUS_MI = 45
LODGING = {"hotel", "motel", "resort", "inn", "lodge", "accommodation", "bed_and_breakfast"}


def newest_release():
    url = f"https://{BUCKET}.s3.us-west-2.amazonaws.com/?list-type=2&prefix=release/&delimiter=/"
    names = re.findall(r"release/(\d{4}-\d\d-\d\d\.\d+)/", urllib.request.urlopen(url).read().decode())
    return max(names)


def s3():
    proxy = os.environ.get("HTTPS_PROXY")
    opts = {}
    if proxy:
        p = urllib.parse.urlparse(proxy)
        opts["proxy_options"] = {"scheme": p.scheme, "host": p.hostname, "port": p.port,
                                 **({"username": p.username, "password": p.password} if p.username else {})}
        ca = os.environ.get("SSL_CERT_FILE")
        if ca:
            opts["tls_ca_file_path"] = ca
    return fs.S3FileSystem(anonymous=True, region="us-west-2", **opts)


def miles(a, b, c, d):
    a, b, c, d = map(math.radians, (a, b, c, d))
    h = math.sin((c - a) / 2) ** 2 + math.cos(a) * math.cos(c) * math.sin((d - b) / 2) ** 2
    return 3958.8 * 2 * math.asin(math.sqrt(h))


def main():
    mountains = json.loads((ROOT / "config/mountains.json").read_text())
    release = newest_release()
    store = s3()
    folder = f"{BUCKET}/release/{release}/theme=places/type=place"
    files = [f.path for f in store.get_file_info(fs.FileSelector(folder)) if f.path.endswith(".parquet")]

    def near(lon0, lon1, lat0, lat1):
        """Mountains whose search box touches this box."""
        for m in mountains:
            dy = RADIUS_MI / 69
            dx = dy / math.cos(math.radians(m["lat"]))
            if lon0 <= m["lon"] + dx and lon1 >= m["lon"] - dx and lat0 <= m["lat"] + dy and lat1 >= m["lat"] - dy:
                return True
        return False

    def scan(path):
        f = pq.ParquetFile(store.open_input_file(path))
        cols = {f.metadata.schema.column(i).path: i for i in range(f.metadata.num_columns)}
        groups = []
        for g in range(f.metadata.num_row_groups):
            rg = f.metadata.row_group(g)
            s = lambda c: rg.column(cols[c]).statistics
            if near(s("bbox.xmin").min, s("bbox.xmax").max, s("bbox.ymin").min, s("bbox.ymax").max):
                groups.append(g)
        if not groups:
            return []
        have = set(f.schema_arrow.names)
        want = [c for c in ("names", "brand", "categories", "basic_category", "confidence", "operating_status", "bbox") if c in have]
        out = []
        for row in f.read_row_groups(groups, columns=want).to_pylist():
            cat = (row.get("categories") or {}).get("primary") or row.get("basic_category")
            if cat in LODGING and row.get("operating_status") in (None, "open"):
                out.append(row)
        return out

    with ThreadPoolExecutor(8) as pool:
        rows = [r for part in pool.map(scan, files) for r in part]

    result = {"source": f"Overture Maps {release}", "mountains": {}}
    for m in mountains:
        hotels = []
        for r in rows:
            lat, lon = r["bbox"]["ymin"], r["bbox"]["xmin"]
            if miles(m["lat"], m["lon"], lat, lon) <= RADIUS_MI:
                brand = ((r.get("brand") or {}).get("names") or {}).get("primary")
                hotels.append({"name": r["names"]["primary"], **({"brand": brand} if brand else {}),
                               "lat": round(lat, 5), "lon": round(lon, 5), "confidence": round(r["confidence"] or 0, 2)})
        result["mountains"][m["id"]] = sorted(hotels, key=lambda h: h["name"])
        print(m["id"], len(hotels), "lodging places", file=sys.stderr)
    (ROOT / "config/hotels.json").write_text(re.sub(r"\n {4,}|\n {3}(?=\})", " ", json.dumps(result, indent=1, ensure_ascii=False)) + "\n")


if __name__ == "__main__":
    main()
