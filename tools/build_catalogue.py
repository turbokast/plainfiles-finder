#!/usr/bin/env python3
"""Build site/catalogue.json from a BUILT copy of the Plainfiles public site.

Only public catalogue facts are read: titles, prices, URLs and short descriptions that
are already on plainfiles.co.uk. No customer, order or email data is touched, and the
paid kit files are never read.

Usage:
    python3 tools/build_catalogue.py --site-repo SRC_TREE --dist SRC_TREE/dist --commit abc1234

SRC_TREE is a clean checkout of the Plainfiles site repo (git archive HEAD), and
SRC_TREE/dist is the output of its `python3 build.py`. A kit or guide is listed only if the
build published a page for it, so drafts and review-only pages are left out.

Standard library only.
"""
import argparse
import datetime
import html
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

SITE = "https://plainfiles.co.uk"
MAX_INCLUDES = 14
MAX_TEXT = 320


class Head(HTMLParser):
    """Collect the <title>, meta description and canonical link from a built page."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.title = ""
        self.description = ""
        self.canonical = ""
        self._in_title = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "title":
            self._in_title = True
        elif tag == "meta" and a.get("name") == "description":
            self.description = a.get("content", "")
        elif tag == "link" and a.get("rel") == "canonical":
            self.canonical = a.get("href", "")

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._in_title:
            self.title += data


def head(path):
    parser = Head()
    parser.feed(path.read_text(encoding="utf-8"))
    return parser


def plain(text):
    """Strip Markdown links and emphasis so a short description reads as plain text."""
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", str(text))
    text = re.sub(r"[*_`]", "", text)
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def clip(text, limit=MAX_TEXT):
    text = plain(text)
    if len(text) <= limit:
        return text
    # End on a whole sentence where one fits, so a limit or disclaimer never stops half-way.
    sentence = max(text[:limit].rfind(mark) for mark in (". ", "! ", "? "))
    if sentence >= limit // 3:
        return text[:sentence + 1]
    cut = text[:limit].rsplit(" ", 1)[0].rstrip(",;:")
    return cut + "..."


def front_matter(path):
    """Read the simple `key: value` front matter of a guide."""
    text = path.read_text(encoding="utf-8")
    if not text.startswith("---"):
        return {}
    block = text.split("---", 2)[1]
    out = {}
    for line in block.splitlines():
        if ":" in line and not line.startswith(" "):
            key, value = line.split(":", 1)
            value = value.strip()
            if len(value) > 1 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            out[key.strip()] = value
    return out


def kit_records(repo, dist):
    kits = json.loads((repo / "data/kits.json").read_text(encoding="utf-8"))
    records = []
    for kit in kits:
        page = dist / "kits" / kit["slug"] / "index.html"
        if not page.exists():
            continue
        includes = []
        for entry in kit.get("includes", [])[:MAX_INCLUDES]:
            includes.append(clip(entry[0] if isinstance(entry, list) else entry, 140))
        records.append({
            "id": "kit:" + kit["slug"],
            "type": "kit",
            "title": plain(kit["name"]),
            "url": f"{SITE}/kits/{kit['slug']}/",
            "price_gbp": float(kit["price"]),
            "summary": clip(kit.get("tagline") or kit.get("meta_description", "")),
            "description": clip(kit.get("meta_description", ""), 420),
            "formats": clip(kit.get("formats", ""), 200),
            "includes": includes,
            "not": [clip(n, 600) for n in kit.get("not", [])[:3]],
            "free_guide": kit.get("guide") or None,
            "more_guides": [g for g in (kit.get("also_guides") or kit.get("more_guides") or [])],
            "bundle_of": kit.get("bundle_of") or [],
            "checked": kit.get("checked_iso") or "",
        })
    return records


def guide_records(repo, dist, kit_ids):
    records = []
    for md in sorted((repo / "content/guides").glob("*.md")):
        meta = front_matter(md)
        if str(meta.get("draft", "")).lower() == "true":  # front matter is text: "false" is not a draft
            continue
        slug = meta.get("slug") or md.stem
        page = dist / "guides" / slug / "index.html"
        if not page.exists():
            continue
        kit = meta.get("kit", "")
        records.append({
            "id": "guide:" + slug,
            "type": "guide",
            "title": plain(meta.get("title", slug)),
            "url": f"{SITE}/guides/{slug}/",
            "price_gbp": 0.0,
            "summary": clip(meta.get("lede") or meta.get("description", "")),
            "description": clip(meta.get("description", ""), 420),
            "topic": meta.get("topic", ""),
            "kit": ("kit:" + kit) if ("kit:" + kit) in kit_ids else None,
            "updated": meta.get("updated", ""),
            "checked": meta.get("checked", ""),
        })
    return records


def tool_records(dist):
    """Free tools and checkers: the pages linked from /tools/ in the built site."""
    index = (dist / "tools" / "index.html").read_text(encoding="utf-8")
    seen = []
    for match in re.finditer(r'<h2><a href="(/[^"]+/)">', index):
        path = match.group(1)
        if path not in seen:
            seen.append(path)
    records = []
    for path in seen:
        page = dist / path.strip("/") / "index.html"
        if not page.exists():
            continue
        info = head(page)
        title = re.sub(r"\s*\|\s*Plainfiles\s*$", "", info.title).strip()
        records.append({
            "id": "tool:" + path.strip("/").split("/")[-1],
            "type": "free_tool",
            "title": plain(title),
            "url": SITE + path,
            "price_gbp": 0.0,
            "summary": clip(info.description),
            "description": clip(info.description, 420),
        })
    return records


def logbook_records(repo):
    books = json.loads((repo / "data/logbooks.json").read_text(encoding="utf-8"))
    records = []
    for book in books:
        if not book.get("amazon"):
            continue
        records.append({
            "id": "book:" + book["slug"],
            "type": "paperback_logbook",
            "title": plain(book["title"]),
            "url": book["amazon"],
            "price_gbp": None,
            "summary": clip(book.get("subtitle", "")),
            "description": clip(book.get("blurb", ""), 420),
            "audience": plain(book.get("audience", "")),
            "includes": [clip(x, 140) for x in book.get("inside", [])[:8]],
            "not": [clip(book["note"], 600)] if book.get("note") else [],
        })
    return records


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--site-repo", required=True, type=Path)
    ap.add_argument("--dist", required=True, type=Path)
    ap.add_argument("--commit", required=True)
    ap.add_argument("--out", type=Path, default=Path(__file__).resolve().parent.parent / "site" / "catalogue.json")
    ap.add_argument("--fetched-at", default=datetime.date.today().isoformat())
    args = ap.parse_args()

    kits = kit_records(args.site_repo, args.dist)
    kit_ids = {k["id"] for k in kits}
    guides = guide_records(args.site_repo, args.dist, kit_ids)
    tools = tool_records(args.dist)
    books = logbook_records(args.site_repo)

    # Link kits to the free guides that lead to them, so the agent can offer both.
    guide_ids = {g["id"] for g in guides}
    by_kit = {}
    for g in guides:
        if g["kit"]:
            by_kit.setdefault(g["kit"], []).append(g["id"])
    for k in kits:
        k["guides"] = by_kit.get(k["id"], [])
        k.pop("free_guide")
        k["more_guides"] = ["guide:" + s for s in k["more_guides"] if "guide:" + s in guide_ids]
        k["bundle_of"] = [x if x.startswith("kit:") else "kit:" + x for x in k["bundle_of"] if "kit:" + x in kit_ids]

    items = kits + guides + tools + books
    out = {
        "source": SITE + "/",
        "fetchedAt": args.fetched_at,
        "sourceCommit": args.commit,
        "note": "Public catalogue facts only (titles, prices in GBP, URLs, short descriptions) from the built plainfiles.co.uk site. Prices and availability may have changed since fetchedAt.",
        "counts": {"kit": len(kits), "guide": len(guides), "free_tool": len(tools), "paperback_logbook": len(books)},
        "items": items,
    }
    args.out.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {args.out}: {out['counts']}, {args.out.stat().st_size // 1024} KB")


if __name__ == "__main__":
    sys.exit(main())
