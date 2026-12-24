#!/usr/bin/env python3
"""Compare site/catalogue.json with the live shop: every page answers, its title is there and the
kit price is on it; and list live guides and kits the catalogue lacks. --prune drops items whose page is not live yet."""
import concurrent.futures, html, json, re, sys, urllib.error, urllib.request
from collections import Counter

PATH = "site/catalogue.json"


def get(url):
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 linkcheck"})
    return html.unescape(urllib.request.urlopen(request, timeout=30).read().decode("utf-8", "ignore"))


def check(item):
    try:
        page = get(item["url"])
    except urllib.error.HTTPError as error:
        return item["id"], error.code
    price = item.get("price_gbp")
    prices = map(float, re.findall(r"£\s?(\d+(?:\.\d\d)?)", page))
    return item["id"], "ok" if item["title"] in page and (not price or float(price) in prices) else "title or price differs"


data = json.load(open(PATH, encoding="utf-8"))
with concurrent.futures.ThreadPoolExecutor(8) as pool:
    results = dict(pool.map(check, data["items"]))
known = {item["url"] for item in data["items"]}
missing = [u for u in re.findall(r"<loc>(.*?)</loc>", get("https://plainfiles.co.uk/sitemap.xml"))
           if re.search(r"/(guides|kits)/.", u) and u not in known]
bad = {k: v for k, v in results.items() if v != "ok"}
print(f"{len(results)} items; problems: {bad or 'none'}; live but not in the catalogue: {missing or 'none'}")
gone = {k for k, v in bad.items() if v == 404}
if "--prune" in sys.argv and gone:
    data["items"] = [i for i in data["items"] if i["id"] not in gone]
    for item in data["items"]:
        if item.get("kit") in gone:
            item["kit"] = None
        if "guides" in item:
            item["guides"] = [g for g in item["guides"] if g not in gone]
    data["counts"] = dict(Counter(i["type"] for i in data["items"]))
    open(PATH, "w", encoding="utf-8").write(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
    print("dropped, not live yet:", sorted(gone), "->", len(data["items"]))
