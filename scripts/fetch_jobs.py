#!/usr/bin/env python3
"""Aggregate job listings from open-source GitHub job repos and companies'
public job boards into one normalized file the dashboard reads:
docs/data/jobs.json.

Standard library only. Usage:
    python3 scripts/fetch_jobs.py                     # sources.json + profile.json
    python3 scripts/fetch_jobs.py --only ats-boards   # just some sources
    python3 scripts/fetch_jobs.py --no-profile        # keep every level / country

A source that fails (network, format change) is logged and skipped; the rest
still publish.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import html
import io
import json
import re
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ats  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "scripts" / "sources.json"
PROFILE = ROOT / "scripts" / "profile.json"
OUT_DIR = ROOT / "docs" / "data"
UA = "job-hunt-dashboard/1.0 (+open-source aggregator)"
NOW = int(time.time())
DAY = 86400


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# --------------------------------------------------------------------------- helpers

def http_get(url: str, timeout: int = 60) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def raw_url(src: dict, path: str | None = None) -> str:
    return f"https://raw.githubusercontent.com/{src['repo']}/{src['branch']}/{path or src['path']}"


def repo_url(src: dict) -> str:
    return f"https://github.com/{src['repo']}" if "repo" in src else src.get("url", "")


def strip_tags(s: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", s or "")).strip()


COMPANY_SUFFIX = re.compile(
    r"\b(inc|incorporated|llc|l\.l\.c|corp|corporation|co|company|ltd|limited|lp|llp|plc|pbc|gmbh|"
    r"platforms|technologies|technology|services|holdings|group|usa|us|the)\b\.?",
    re.I,
)


def norm_company(name: str) -> str:
    s = (name or "").lower().replace(".com", " ").replace("&", " and ")
    s = re.sub(r"[^a-z0-9 ]+", " ", s)
    s = COMPANY_SUFFIX.sub(" ", s)
    return re.sub(r"\s+", " ", s).strip()


REMOTE_RE = re.compile(r"\bremote\b", re.I)


def guess_category(title: str, dept: str | None = None) -> str:
    t = title.lower()
    rules = [
        ("Other", r"\b(research scientist|scientist|account executive|sales|recruit|marketing|counsel|attorney|legal|finance|accountant|payroll|"
                  r"customer success|support specialist|hr\b|people partner|office|executive assistant|copywriter)"),
        ("AI/ML/Data", r"machine learning|\bml\b|\bai\b|data scien|data engineer|analytics|\bnlp\b|computer vision|deep learning|llm|research scien|applied scien|data platform|data infra"),
        ("Quant", r"\bquant(?:itative)? (?:developer|trader|research(?:er)?|analyst|engineer|dev)|\btrading\b|\btrader\b"),
        ("Hardware", r"hardware|fpga|asic|embedded|firmware|silicon|verification|chip|gpu kernel"),
        ("DevOps/Infra", r"devops|\bsre\b|site reliab|infrastructure|cloud|platform engineer|security|network engineer|reliability"),
        ("QA/Test", r"\bqa\b|quality (assurance|engineer)|\btest|sdet"),
        ("Product", r"product manag|program manag|technical program"),
        ("Design", r"designer|\bux\b|ui/ux|user research"),
        ("Software", r"software|developer|front.?end|back.?end|full.?stack|\bswe\b|technical staff|programmer"),
        ("Other engineering", r"manufactur|mechanical|civil|structural|process engineer|propulsion|chemical|materials|"
                              r"industrial|construction|environmental|geotech|transportation|water|controls engineer|production|"
                              r"avionics|\bgnc\b|guidance|thermal|optical|\brf\b|power|nuclear|aerospace|launch|vehicle|welding|"
                              r"tooling|facilities|field engineer|sales engineer|solutions? engineer|solutions? architect|support engineer|customer engineer|pre-?sales|"
                              r"design engineer|integration (?:and|&) test|reliability engineer(?!.*site)|supplier|commissioning|"
                              r"mission|spacecraft|satellite|flight|structures|electrical|technician|plant|energy|battery|fusion|reactor"),
        ("Software", r"software|developer|engineer|frontend|front-end|backend|back-end|full.?stack|mobile|\bios\b|android|\bweb\b|architect|\bswe\b|technical staff|programmer"),
    ]
    for name, pat in rules:
        if re.search(pat, t):
            return name
    return "Other"


CATEGORY_ALIASES = {
    "software engineering": "Software", "software": "Software",
    "data science, ai & machine learning": "AI/ML/Data", "ai/ml/data": "AI/ML/Data",
    "quantitative finance": "Quant", "quant": "Quant",
    "hardware engineering": "Hardware", "hardware": "Hardware",
    "product management": "Product", "product": "Product",
}


def norm_category(cat: str | None, title: str) -> str:
    if not cat:
        return guess_category(title)
    return CATEGORY_ALIASES.get(cat.strip().lower(), cat.strip())


def guess_level(title: str, default: str | None) -> str:
    t = title.lower()
    if re.search(r"\bintern(ship)?\b|\bco-?op\b", t):
        return "Internship"
    if re.search(r"\bnew grad|\bgraduate\b|\bjunior\b|\bentry[- ]level|\bearly career|\buniversity\b", t):
        return "New Grad"
    if default in ("Internship", "New Grad"):
        return default
    if re.search(r"\b(manager|director|head of|vp\b|vice president|chief)\b", t) and not re.search(r"\bproduct manager\b", t):
        return "Manager"
    if re.search(r"\b(staff|principal|distinguished|fellow|architect)\b", t):
        return "Staff+"
    if re.search(r"\b(senior|sr\.?|lead|iii|iv|l5|level 5|engineer 3)\b", t):
        return "Senior"
    return "Mid"


def make_job(src: dict, *, company: str, title: str, url: str, locations: list[str],
             posted: int | None, category: str | None = None, level: str | None = None,
             sponsorship: str | None = None, salary: str | None = None,
             salary_range: tuple[int, int] | None = None, yoe: int | None = None,
             skills: list[str] | None = None, tags: list[str] | None = None,
             country: str | None = None, department: str | None = None, **_ignored) -> dict:
    company = (company or "").strip() or "Unknown"
    title = WS(title)
    locs = [WS(l) for l in locations if l and l.strip()]
    remote = any(REMOTE_RE.search(l) for l in locs) or bool(REMOTE_RE.search(title))
    key = f"{company.lower()}|{title.lower()}|{url.split('?')[0].lower()}"
    job = {
        "id": hashlib.sha1(key.encode()).hexdigest()[:12],
        "c": company,
        "t": title,
        "u": url,
        "l": locs[:6],
        "p": posted or NOW,
        "cat": norm_category(category or src.get("category"), title),
        "lvl": guess_level(title, level or src.get("level")),
        "r": 1 if remote else 0,
        "s": [src["id"]],
        "_us": ats.us_status(locs, country),
    }
    if sponsorship:
        job["sp"] = sponsorship
    if salary_range:
        job["sal"] = list(salary_range)
        if not salary:
            salary = f"${salary_range[0] // 1000}k–${salary_range[1] // 1000}k"
    if salary:
        job["$"] = salary
    if yoe:
        job["y"] = yoe
    if skills:
        job["sk"] = skills
    if tags:
        job["tg"] = [t for t in tags if isinstance(t, str)][:8]
    if src.get("region"):
        job["rg"] = src["region"]
    return job


def WS(s: str) -> str:
    return re.sub(r"\s+", " ", s or "").strip()


# --------------------------------------------------------------------------- parsers

def parse_simplify_json(src: dict, ctx: dict) -> list[dict]:
    """SimplifyJobs-format listings.json (also used by many forks)."""
    data = json.loads(http_get(raw_url(src)))
    jobs = []
    for x in data:
        if not x.get("active", True) or not x.get("is_visible", True) or not x.get("url"):
            continue
        jobs.append(make_job(
            src, company=x.get("company_name", ""), title=x.get("title", ""), url=x["url"],
            locations=x.get("locations") or [], posted=x.get("date_posted") or x.get("date_updated"),
            category=x.get("category"), sponsorship=x.get("sponsorship"),
            tags=(x.get("terms") or []) + (x.get("degrees") or []),
        ))
    return jobs


AGE_RE = re.compile(r"(\d+)\s*([dhwmo]+)", re.I)


def age_to_ts(age: str) -> int:
    m = AGE_RE.search(age or "")
    if not m:
        return NOW
    n, unit = int(m.group(1)), m.group(2).lower()
    return NOW - n * {"h": 3600, "d": DAY, "w": 7 * DAY, "mo": 30 * DAY, "m": 30 * DAY}.get(unit, DAY)


def md_rows(text: str):
    """Yield dicts for markdown tables: header row is any row whose first cell is 'Company'."""
    header: list[str] = []
    for line in text.splitlines():
        if not line.startswith("|"):
            header = header if line.strip().startswith("<!--") else []
            continue
        cells = [c.strip() for c in line.strip().strip("|").split(" | ")]
        if cells and cells[0].lower() == "company":
            header = [c.lower() for c in cells]
            continue
        if not header or set(cells[0]) <= set("-: "):
            continue
        yield dict(zip(header, cells))


def parse_speedy_md(src: dict, ctx: dict) -> list[dict]:
    """speedyapply-style tables: | Company | Position | Location | [Salary] | Posting | Age |"""
    jobs = []
    for row in md_rows(http_get(raw_url(src)).decode("utf-8", "replace")):
        m = re.search(r'href="([^"]+)"', row.get("posting", ""))
        if not m:
            continue
        jobs.append(make_job(
            src, company=strip_tags(row.get("company", "")), title=strip_tags(row.get("position", "")),
            url=html.unescape(m.group(1)), locations=[strip_tags(row.get("location", ""))],
            posted=age_to_ts(strip_tags(row.get("age", ""))), salary=strip_tags(row.get("salary", "")) or None,
        ))
    return jobs


MD_LINK = re.compile(r"\[([^\]]+)\]\((https?://[^)\s]+)\)")


def parse_dreamwork_md(src: dict, ctx: dict) -> list[dict]:
    """dreamworkhq-style tables: | Company | Role | Location | Pay | Added | with markdown links."""
    jobs = []
    for row in md_rows(http_get(raw_url(src)).decode("utf-8", "replace")):
        role = MD_LINK.search(row.get("role", ""))
        comp = MD_LINK.search(row.get("company", ""))
        if not role:
            continue
        pay = strip_tags(row.get("pay", "")).replace("—", "").strip()
        rng = None
        m = re.findall(r"\$(\d+(?:\.\d+)?)K", pay)
        if len(m) == 2:
            rng = (int(float(m[0]) * 1000), int(float(m[1]) * 1000))
        jobs.append(make_job(
            src, company=(comp.group(1) if comp else strip_tags(row.get("company", ""))).strip("* "),
            title=role.group(1).rstrip("…"), url=role.group(2).split("?")[0],
            locations=[re.sub(r"\s*\((?:Hybrid|On-?site)\)", "", row.get("location", ""))],
            posted=age_to_ts(row.get("added", "")), salary=pay or None, salary_range=rng,
        ))
    return jobs


def parse_ats_boards(src: dict, ctx: dict) -> list[dict]:
    """Every open role on the public Greenhouse/Ashby/Lever boards listed in an open-source seed CSV."""
    boards = ats.load_boards(raw_url(src), http_get)
    if src.get("limit"):
        boards = boards[: src["limit"]]
    log(f"   {len(boards)} company boards from {src['repo']}/{src['path']}")
    keep = ctx["keep"]
    cache = Path(ctx["cache"]) / f"{src['id']}.json" if ctx.get("cache") else None
    if cache and cache.exists() and time.time() - cache.stat().st_mtime < 12 * 3600:
        records = json.loads(cache.read_text())
        log(f"   using cached board data ({len(records)} roles, {cache})")
        failed = 0
    else:
        records, failed = [], 0
        for prov, board, company, result in ats.fetch_all(boards, workers=src.get("workers", 24), log=log):
            if isinstance(result, Exception):
                failed += 1
                continue
            for r in result:
                if not r.get("url") or not r.get("title"):
                    continue
                text = r.pop("text", "")
                probe = make_job(src, company=r["company"], title=r["title"], url=r["url"],
                                 locations=r["locations"], posted=r.get("posted"), country=r.get("country"))
                # Reading descriptions is the slow part: only do it for roles the profile keeps.
                facts = ats.enrich(text) if keep(probe) else {}
                if r.get("salary_range"):
                    facts["salary_range"] = r["salary_range"]
                if r.get("comp"):
                    facts["salary"] = r["comp"][:60]
                r["facts"] = facts
                records.append(r)
        if cache:
            cache.parent.mkdir(parents=True, exist_ok=True)
            cache.write_text(json.dumps(records))
    jobs = []
    for r in records:
        job = make_job(src, company=r["company"], title=r["title"], url=r["url"],
                       locations=r["locations"], posted=r.get("posted"), country=r.get("country"),
                       **r.get("facts", {}))
        if keep(job):  # filter early: 60k+ raw roles
            jobs.append(job)
    if failed:
        log(f"   {failed} boards failed or were empty")
    return jobs


PARSERS = {
    "simplify_json": parse_simplify_json,
    "speedy_md": parse_speedy_md,
    "dreamwork_md": parse_dreamwork_md,
    "ats_boards": parse_ats_boards,
}


# --------------------------------------------------------------------------- enrichment

def load_h1b(cfg: dict) -> dict[str, dict]:
    """Company -> {n: certified H-1B positions, w: median wage, r: top role} from DOL LCA data."""
    src = cfg.get("h1b")
    if not src:
        return {}
    text = http_get(raw_url(src)).decode("utf-8", "replace")
    out: dict[str, dict] = {}
    for row in csv.DictReader(io.StringIO(text)):
        k = norm_company(row.get("company", ""))
        if not k:
            continue
        n = int(row.get("h1b_positions") or 0)
        cur = out.get(k)
        if cur:
            cur["n"] += n
        else:
            out[k] = {"n": n, "w": int(float(row.get("wage_median") or 0)), "r": row.get("top_role", "")}
    log(f"[ok   ] h1b sponsors           {len(out):>6} employers")
    return out


H1B_ALIASES = {"spacex": "space exploration", "aws": "amazon web", "amazon web services": "amazon web",
               "x ai": "x ai", "xai": "x ai", "jpmorgan": "jpmorgan chase", "jpmorganchase": "jpmorgan chase"}


# Extra words allowed when one name is a prefix of the other ("OpenAI" ~ "OpenAI OpCo").
GENERIC_TOKENS = set("""opco markets market enterprise enterprises international global labs lab software systems
energy motors america americas north solutions ai health payments financial robotics automotive studios
games interactive entertainment industries innovations networks computing cloud bio therapeutics""".split())


class H1BIndex:
    """Exact normalized-name match, else a unique whole-word prefix match either way
    (e.g. 'openai' -> 'openai opco'). Prefix matches are flagged approximate."""

    def __init__(self, table: dict[str, dict]):
        self.table = table
        self.by_first: dict[str, list[str]] = {}
        for k in table:
            self.by_first.setdefault(k.split(" ")[0], []).append(k)

    def lookup(self, company: str) -> tuple[dict | None, bool]:
        k = norm_company(company)
        k = H1B_ALIASES.get(k, k)
        if not k:
            return None, False
        if k in self.table:
            return self.table[k], False
        first = k.split(" ")[0]
        if len(first) < 4:
            return None, False
        def extra_ok(longer: str, shorter: str) -> bool:
            return all(t in GENERIC_TOKENS for t in longer[len(shorter):].split())
        cands = [c for c in self.by_first.get(first, [])
                 if (c.startswith(k + " ") and extra_ok(c, k)) or (k.startswith(c + " ") and extra_ok(k, c))]
        if len(cands) == 1:
            return self.table[cands[0]], True
        return None, False


# --------------------------------------------------------------------------- profile filter

def make_keep(profile: dict | None, cutoff: int):
    if not profile:
        return lambda j: j["p"] >= cutoff
    f = profile.get("build_filter", {})
    ex_levels = set(f.get("exclude_levels", []))
    cats = set(f.get("categories", []))
    loc = f.get("location")

    def keep(j: dict) -> bool:
        if j["p"] < cutoff or j["lvl"] in ex_levels:
            return False
        if cats and j["cat"] not in cats:
            return False
        if loc == "us" and j["_us"] == "foreign":
            return False
        return True
    return keep


def dedupe_key(j: dict) -> str:
    loc = re.sub(r"[^a-z]", "", (j["l"][0] if j["l"] else "").lower())[:10]
    return f"{norm_company(j['c'])}|{re.sub(r'[^a-z0-9]', '', j['t'].lower())}|{loc}"


# --------------------------------------------------------------------------- main

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", help="comma-separated source ids")
    ap.add_argument("--max-age", type=int, help="days; overrides sources.json")
    ap.add_argument("--no-profile", action="store_true", help="ignore scripts/profile.json build filter")
    ap.add_argument("--out", default=str(OUT_DIR))
    ap.add_argument("--cache", help="directory to cache raw job-board data for 12 h (speeds up rebuilds)")
    args = ap.parse_args()

    cfg = json.loads(CONFIG.read_text())
    profile = None if args.no_profile or not PROFILE.exists() else json.loads(PROFILE.read_text())
    max_age = args.max_age or (profile or {}).get("build_filter", {}).get("max_age_days") or cfg.get("max_age_days", 120)
    only = set(args.only.split(",")) if args.only else None
    keep = make_keep(profile, NOW - max_age * DAY)
    ex_levels = set((profile or {}).get("build_filter", {}).get("exclude_levels", []))
    ctx = {"keep": keep, "cache": args.cache}

    merged: dict[str, dict] = {}
    source_meta = []
    for src in cfg["sources"]:
        if (only and src["id"] not in only) or src.get("enabled") is False:
            continue
        if src.get("level") in ex_levels:  # e.g. student lists for an experienced profile
            log(f"[skip ] {src['id']:<22} (profile excludes {src['level']})")
            continue
        t0 = time.time()
        status, count, err = "ok", 0, None
        try:
            for j in PARSERS[src["type"]](src, ctx):
                if not j["u"] or not keep(j):
                    continue
                count += 1
                k = dedupe_key(j)
                prev = merged.get(k)
                if prev:
                    prev["s"] = sorted(set(prev["s"]) | set(j["s"]))
                    prev["p"] = min(prev["p"], j["p"])
                    for f in ("$", "sal", "sp", "y", "sk", "tg"):
                        if f in j and f not in prev:
                            prev[f] = j[f]
                else:
                    merged[k] = j
        except Exception as e:  # noqa: BLE001 - keep other sources going
            status, err = "error", f"{type(e).__name__}: {e}"[:300]
        log(f"[{status:5}] {src['id']:<22} {count:>6} jobs  {time.time() - t0:5.1f}s" + (f"  {err}" if err else ""))
        source_meta.append({"id": src["id"], "name": src["name"], "repo": repo_url(src),
                            "status": status, "count": count, "error": err})

    try:
        h1b = load_h1b(cfg)
    except Exception as e:  # noqa: BLE001
        log(f"[error] h1b sponsors  {e}")
        h1b = {}
    hits = 0
    index = H1BIndex(h1b)
    for j in merged.values():
        info, approx = index.lookup(j["c"])
        if info:
            j["h1b"] = info["n"]
            if approx:
                j["h1q"] = 1
            hits += 1
        j.pop("_us", None)

    jobs = sorted(merged.values(), key=lambda j: j["p"], reverse=True)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    payload = {
        "generated_at": NOW,
        "max_age_days": max_age,
        "profile": (profile or {}).get("label"),
        "sources": source_meta,
        "h1b_source": repo_url(cfg["h1b"]) if cfg.get("h1b") else None,
        "jobs": jobs,
    }
    (out / "jobs.json").write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False))
    ok = sum(1 for s in source_meta if s["status"] == "ok")
    log(f"\nWrote {len(jobs)} unique jobs ({hits} at known H-1B sponsors) from {ok}/{len(source_meta)} sources -> {out / 'jobs.json'}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
