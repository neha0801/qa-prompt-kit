#!/usr/bin/env python3
"""Aggregate job listings from open-source GitHub job repos (and a few public
job APIs) into one normalized file the dashboard reads: docs/data/jobs.json.

Standard library only. Usage:
    python3 scripts/fetch_jobs.py                # all sources in sources.json
    python3 scripts/fetch_jobs.py --only simplify-newgrad,remotive
    python3 scripts/fetch_jobs.py --max-age 60   # keep jobs posted in last 60 days

A source that fails (network, format change) is logged and skipped; the rest
still publish.
"""
from __future__ import annotations

import argparse
import hashlib
import html
import json
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "scripts" / "sources.json"
OUT_DIR = ROOT / "docs" / "data"
UA = "job-hunt-dashboard/1.0 (+open-source aggregator)"
NOW = int(time.time())
DAY = 86400


# --------------------------------------------------------------------------- helpers

def http_get(url: str, timeout: int = 60) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def raw_url(src: dict) -> str:
    return f"https://raw.githubusercontent.com/{src['repo']}/{src['branch']}/{src['path']}"


def repo_url(src: dict) -> str:
    if "repo" in src:
        return f"https://github.com/{src['repo']}"
    return src.get("url", "")


def strip_tags(s: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", s or "")).strip()


REMOTE_RE = re.compile(r"\bremote\b", re.I)
SENIOR_RE = re.compile(r"\b(senior|sr\.?|staff|principal|lead|director|head of|manager)\b", re.I)


def guess_category(title: str) -> str:
    t = title.lower()
    rules = [
        ("AI/ML/Data", r"machine learning|\bml\b|\bai\b|data scien|data engineer|analytics|\bnlp\b|computer vision|deep learning|llm|research scien|applied scien"),
        ("Quant", r"quant|trading|trader"),
        ("Hardware", r"hardware|fpga|asic|embedded|firmware|electrical|silicon|rf engineer|verification"),
        ("Product", r"product manag|\bpm\b|program manag"),
        ("Design", r"design|ux|ui/"),
        ("DevOps/Infra", r"devops|\bsre\b|site reliab|infrastructure|cloud|platform engineer|security"),
        ("QA/Test", r"\bqa\b|quality|test|sdet"),
        ("Software", r"software|developer|engineer|frontend|front-end|backend|back-end|full.?stack|mobile|ios|android|web"),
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


def make_job(src: dict, *, company: str, title: str, url: str, locations: list[str],
             posted: int | None, category: str | None = None, level: str | None = None,
             sponsorship: str | None = None, salary: str | None = None,
             tags: list[str] | None = None) -> dict:
    company = company.strip() or "Unknown"
    title = title.strip()
    locs = [l.strip() for l in locations if l and l.strip()]
    remote = any(REMOTE_RE.search(l) for l in locs) or bool(REMOTE_RE.search(title))
    lvl = level or src.get("level") or "Experienced"
    if lvl == "Experienced" and re.search(r"\bintern(ship)?\b", title, re.I):
        lvl = "Internship"
    if lvl == "Experienced" and re.search(r"\b(new grad|graduate|junior|entry)\b", title, re.I):
        lvl = "New Grad"
    key = f"{company.lower()}|{title.lower()}|{url.split('?')[0].lower()}"
    job = {
        "id": hashlib.sha1(key.encode()).hexdigest()[:12],
        "c": company,
        "t": title,
        "u": url,
        "l": locs[:6],
        "p": posted or NOW,
        "cat": norm_category(category or src.get("category"), title),
        "lvl": lvl,
        "r": 1 if remote else 0,
        "s": [src["id"]],
    }
    if sponsorship:
        job["sp"] = sponsorship
    if salary:
        job["$"] = salary
    if tags:
        job["tg"] = tags[:8]
    if src.get("region"):
        job["rg"] = src["region"]
    if SENIOR_RE.search(title):
        job["sen"] = 1
    return job


# --------------------------------------------------------------------------- parsers

def parse_simplify_json(src: dict) -> list[dict]:
    """SimplifyJobs-format listings.json (also used by many forks)."""
    data = json.loads(http_get(raw_url(src)))
    jobs = []
    for x in data:
        if not x.get("active", True) or not x.get("is_visible", True):
            continue
        url = x.get("url") or ""
        if not url:
            continue
        terms = x.get("terms") or []
        jobs.append(make_job(
            src,
            company=x.get("company_name", ""),
            title=x.get("title", ""),
            url=url,
            locations=x.get("locations") or [],
            posted=x.get("date_posted") or x.get("date_updated"),
            category=x.get("category"),
            sponsorship=x.get("sponsorship"),
            tags=[t for t in terms if isinstance(t, str)] + (x.get("degrees") or []),
        ))
    return jobs


AGE_RE = re.compile(r"(\d+)\s*([dhwmo]+)", re.I)


def age_to_ts(age: str) -> int:
    m = AGE_RE.search(age or "")
    if not m:
        return NOW
    n, unit = int(m.group(1)), m.group(2).lower()
    mult = {"h": 3600, "d": DAY, "w": 7 * DAY, "mo": 30 * DAY, "m": 30 * DAY}.get(unit, DAY)
    return NOW - n * mult


def parse_speedy_md(src: dict) -> list[dict]:
    """speedyapply-style markdown tables:
    | Company | Position | Location | [Salary] | Posting | Age |"""
    text = http_get(raw_url(src)).decode("utf-8", "replace")
    jobs = []
    header: list[str] = []
    for line in text.splitlines():
        if not line.startswith("|"):
            header = [] if not line.strip().startswith("<!--") else header
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if cells and cells[0].lower() == "company":
            header = [c.lower() for c in cells]
            continue
        if not header or set(cells[0]) <= set("-: "):
            continue
        row = dict(zip(header, cells))
        posting = row.get("posting", "")
        m = re.search(r'href="([^"]+)"', posting)
        if not m:
            continue
        jobs.append(make_job(
            src,
            company=strip_tags(row.get("company", "")),
            title=strip_tags(row.get("position", "")),
            url=html.unescape(m.group(1)),
            locations=[strip_tags(row.get("location", ""))],
            posted=age_to_ts(strip_tags(row.get("age", ""))),
            salary=strip_tags(row.get("salary", "")) or None,
        ))
    return jobs


def iso_to_ts(s: str | None) -> int | None:
    if not s:
        return None
    try:
        return int(datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())
    except ValueError:
        return None


def parse_remotive(src: dict) -> list[dict]:
    data = json.loads(http_get(src["url"]))
    return [make_job(
        src,
        company=x.get("company_name", ""),
        title=x.get("title", ""),
        url=x.get("url", ""),
        locations=["Remote" + (f" · {x['candidate_required_location']}" if x.get("candidate_required_location") else "")],
        posted=iso_to_ts(x.get("publication_date")),
        salary=x.get("salary") or None,
        tags=x.get("tags") or [],
    ) for x in data.get("jobs", [])]


def parse_arbeitnow(src: dict) -> list[dict]:
    jobs = []
    url = src["url"]
    for _ in range(3):  # first few pages
        data = json.loads(http_get(url))
        for x in data.get("data", []):
            locs = [x.get("location", "")] + (["Remote"] if x.get("remote") else [])
            jobs.append(make_job(
                src,
                company=x.get("company_name", ""),
                title=x.get("title", ""),
                url=x.get("url", ""),
                locations=locs,
                posted=x.get("created_at"),
                tags=(x.get("tags") or []) + (x.get("job_types") or []),
            ))
        url = (data.get("links") or {}).get("next")
        if not url:
            break
    return jobs


def parse_remoteok(src: dict) -> list[dict]:
    data = json.loads(http_get(src["url"]))
    jobs = []
    for x in data:
        if not isinstance(x, dict) or "position" not in x:
            continue
        sal = None
        if x.get("salary_min") and x.get("salary_max"):
            sal = f"${x['salary_min'] // 1000}k–${x['salary_max'] // 1000}k"
        jobs.append(make_job(
            src,
            company=x.get("company", ""),
            title=x.get("position", ""),
            url=x.get("apply_url") or x.get("url", ""),
            locations=["Remote" + (f" · {x['location']}" if x.get("location") else "")],
            posted=x.get("epoch"),
            salary=sal,
            tags=x.get("tags") or [],
        ))
    return jobs


PARSERS = {
    "simplify_json": parse_simplify_json,
    "speedy_md": parse_speedy_md,
    "remotive": parse_remotive,
    "arbeitnow": parse_arbeitnow,
    "remoteok": parse_remoteok,
}


# --------------------------------------------------------------------------- main

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", help="comma-separated source ids")
    ap.add_argument("--max-age", type=int, help="days; overrides sources.json")
    ap.add_argument("--out", default=str(OUT_DIR))
    args = ap.parse_args()

    cfg = json.loads(CONFIG.read_text())
    max_age = args.max_age or cfg.get("max_age_days", 120)
    only = set(args.only.split(",")) if args.only else None
    cutoff = NOW - max_age * DAY

    merged: dict[str, dict] = {}
    source_meta = []
    for src in cfg["sources"]:
        if only and src["id"] not in only:
            continue
        t0 = time.time()
        status, count, err = "ok", 0, None
        try:
            jobs = PARSERS[src["type"]](src)
            for j in jobs:
                if not j["u"] or j["p"] < cutoff:
                    continue
                count += 1
                prev = merged.get(j["id"])
                if prev:
                    prev["s"] = sorted(set(prev["s"]) | set(j["s"]))
                    prev["p"] = min(prev["p"], j["p"])
                    for k in ("$", "sp", "tg"):
                        if k in j and k not in prev:
                            prev[k] = j[k]
                else:
                    merged[j["id"]] = j
        except Exception as e:  # noqa: BLE001 - keep other sources going
            status, err = "error", f"{type(e).__name__}: {e}"[:300]
        dt = time.time() - t0
        print(f"[{status:5}] {src['id']:<22} {count:>6} jobs  {dt:5.1f}s" + (f"  {err}" if err else ""), file=sys.stderr)
        source_meta.append({
            "id": src["id"], "name": src["name"], "repo": repo_url(src),
            "status": status, "count": count, "error": err,
        })

    jobs = sorted(merged.values(), key=lambda j: j["p"], reverse=True)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    payload = {
        "generated_at": NOW,
        "max_age_days": max_age,
        "sources": source_meta,
        "jobs": jobs,
    }
    (out / "jobs.json").write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False))
    ok = sum(1 for s in source_meta if s["status"] == "ok")
    print(f"\nWrote {len(jobs)} unique jobs from {ok}/{len(source_meta)} sources -> {out / 'jobs.json'}", file=sys.stderr)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
