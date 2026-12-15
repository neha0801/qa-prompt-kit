"""Fetch open roles straight from companies' public job boards (Greenhouse,
Ashby, Lever) and pull useful facts out of each job description: visa
sponsorship wording, required years of experience, salary range and tech skills.

The list of boards comes from an open-source seed file (by default the 1,500
US tech boards tracked by siddharthkumarx/job-postings-pipeline). Standard library only.
"""
from __future__ import annotations

import csv
import html
import io
import json
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime

UA = "job-hunt-dashboard/1.0 (+personal job search)"

# --------------------------------------------------------------------------- text helpers

TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")


def html_to_text(s: str | None) -> str:
    if not s:
        return ""
    s = html.unescape(html.unescape(s))  # Greenhouse double-escapes
    return WS_RE.sub(" ", TAG_RE.sub(" ", s)).strip()


NO_SPONSOR = re.compile(
    r"(?:unable|not able|cannot|can ?not|can't|will not|won't|do not|does not|don't|are not|is not|not|ineligible)\s+"
    r"(?:(?!requir|need)\w+\s+){0,5}?(?:visa\s+|employment\s+|immigration\s+|work\s+|h-?1b\s+)?sponsor"
    r"|sponsorship\s+(?:is\s+)?(?:not\s+(?:available|offered|provided|possible)|unavailable)"
    r"|without\s+(?:the\s+need\s+for\s+)?(?:current\s+or\s+future\s+|now\s+or\s+in\s+the\s+future\s+)?"
    r"(?:visa\s+|employment\s+|immigration\s+)?sponsorship"
    r"|\bno\s+(?:visa\s+)?sponsorship",
    re.I,
)
CITIZEN = re.compile(
    r"(?:must|required to|need to)\s+be\s+(?:a\s+)?u\.?s\.?\s+(?:citizen|person)"
    r"|u\.?s\.?\s+citizenship\s+(?:is\s+)?required"
    r"|(?:active|current|ability to obtain|eligib\w+ (?:for|to obtain))\s+(?:a\s+)?(?:u\.?s\.?\s+)?"
    r"(?:government\s+|federal\s+)?(?:security\s+)?clearance"
    r"|\b(?:ts/sci|top secret|secret clearance)\b"
    r"|\bitar\b|export (?:control|regulations?)[^.]{0,120}(?:u\.?s\.? (?:citizen|person)|green card|permanent resident)"
    r"|must be a (?:\(i\)\s*)?u\.?s\.? (?:citizen|person|national)|\bu\.?s\.? persons? (?:status )?(?:is |are )?required",
    re.I,
)
YES_SPONSOR = re.compile(
    r"(?:visa|h-?1b|immigration)\s+sponsorship\s+(?:is\s+)?(?:available|offered|provided|supported)"
    r"|(?:we|will|can|able to|happy to|open to)\s+(?:\w+\s+){0,2}sponsor\w*\s+(?:\w+\s+){0,2}(?:visa|h-?1b|immigration|employment)"
    r"|sponsorship\s+(?:is\s+)?available"
    r"|offer\w*\s+(?:visa\s+|immigration\s+)sponsorship",
    re.I,
)


def sponsorship_from_text(text: str) -> str | None:
    if not text:
        return None
    if CITIZEN.search(text):
        return "U.S. Citizenship is Required"
    if NO_SPONSOR.search(text):
        return "Does Not Offer Sponsorship"
    if YES_SPONSOR.search(text):
        return "Offers Sponsorship"
    return None


YOE_RE = re.compile(
    r"(\d{1,2})\s*\+?\s*(?:(?:-|–|to)\s*(\d{1,2})\s*\+?\s*)?(?:years?|yrs?)\b(?:\s+of)?[^.;\n]{0,80}?experience"
    r"|experience[^.;\n]{0,30}?(\d{1,2})\s*\+?\s*(?:(?:-|–|to)\s*\d{1,2}\s*\+?\s*)?(?:years?|yrs?)",
    re.I,
)


def years_from_text(text: str) -> int | None:
    """Smallest 'N+ years ... experience' requirement found (a minimum)."""
    found = []
    for m in YOE_RE.finditer(text or ""):
        n = m.group(1) or m.group(3)
        if n and 1 <= int(n) <= 20:
            found.append(int(n))
    return min(found) if found else None


MONEY = r"\$\s?(\d{2,3}(?:,\d{3})+|\d{2,3}(?:\.\d+)?\s?[kK])"
SALARY_RE = re.compile(MONEY + r"(?:\s*(?:USD)?\s*(?:-|–|—|to)\s*" + MONEY + ")", re.I)


def _money(s: str) -> int:
    s = s.replace(",", "").replace(" ", "").lower()
    return int(float(s[:-1]) * 1000) if s.endswith("k") else int(s)


def salary_from_text(text: str) -> tuple[int, int] | None:
    for m in SALARY_RE.finditer(text or ""):
        lo, hi = _money(m.group(1)), _money(m.group(2))
        if 40_000 <= lo <= hi <= 2_000_000:
            return lo, hi
    return None


SKILLS = {
    "python": r"\bpython\b", "java": r"\bjava\b(?!script)", "go": r"\bgolang\b|\bgo\s*(?:,|/|\band\b|\bor\b)\s*(?:python|java|rust|c\+\+|kotlin|scala|typescript)|(?:python|java|rust|c\+\+|kotlin|scala|typescript|ruby)\s*(?:,|/|\bor\b|\band\b)\s*go\b",
    "rust": r"\brust\b", "c++": r"c\+\+", "c#": r"c#|\.net\b", "typescript": r"\btypescript\b", "javascript": r"\bjavascript\b|\bnode\.?js\b",
    "react": r"\breact\b", "kotlin": r"\bkotlin\b", "swift": r"\bswift\b", "scala": r"\bscala\b", "ruby": r"\bruby\b|\brails\b",
    "aws": r"\baws\b|amazon web services", "gcp": r"\bgcp\b|google cloud", "azure": r"\bazure\b", "kubernetes": r"\bkubernetes\b|\bk8s\b",
    "docker": r"\bdocker\b", "terraform": r"\bterraform\b", "kafka": r"\bkafka\b", "spark": r"\bspark\b", "sql": r"\bsql\b|postgres|mysql",
    "distributed systems": r"distributed systems", "microservices": r"micro-?services", "ml": r"machine learning|\bml\b", "llm": r"\bllms?\b|large language model",
    "graphql": r"\bgraphql\b", "ios": r"\bios\b", "android": r"\bandroid\b",
}
SKILL_RES = {k: re.compile(v, re.I) for k, v in SKILLS.items()}


def skills_from_text(text: str) -> list[str]:
    return [k for k, r in SKILL_RES.items() if r.search(text or "")][:14]


def enrich(text: str) -> dict:
    out = {}
    sp = sponsorship_from_text(text)
    if sp:
        out["sponsorship"] = sp
    y = years_from_text(text)
    if y:
        out["yoe"] = y
    sal = salary_from_text(text)
    if sal:
        out["salary_range"] = sal
    sk = skills_from_text(text)
    if sk:
        out["skills"] = sk
    return out


def iso_ts(s: str | None) -> int | None:
    if not s:
        return None
    try:
        return int(datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())
    except ValueError:
        return None


# --------------------------------------------------------------------------- US location test

US_STATES = set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split())
US_WORDS = re.compile(
    r"united states|\busa\b|\bu\.s\.a?\.?|\bus\b|\bamericas?\b|north america|"
    r"san francisco|bay area|new york|nyc|seattle|austin|boston|chicago|los angeles|denver|atlanta|"
    r"silicon valley|palo alto|mountain view|sunnyvale|san jose|menlo park|redmond|bellevue|"
    r"washington,? d\.?c|miami|dallas|houston|portland|san diego|pittsburgh|philadelphia|raleigh|salt lake",
    re.I,
)
STATE_RE = re.compile(r"(?:,|\s-|\()\s*([A-Z]{2})\b")
FOREIGN = re.compile(
    r"canada|toronto|vancouver|montr[eé]al|ontario|quebec|united kingdom|\buk\b|london|england|ireland|dublin|"
    r"germany|berlin|munich|france|paris|spain|madrid|barcelona|netherlands|amsterdam|poland|warsaw|portugal|lisbon|"
    r"india|bangalore|bengaluru|hyderabad|pune|mumbai|delhi|gurgaon|chennai|singapore|japan|tokyo|australia|sydney|"
    r"melbourne|brazil|s[aã]o paulo|mexico|argentina|colombia|israel|tel aviv|china|beijing|shanghai|hong kong|"
    r"taiwan|korea|seoul|philippines|vietnam|europe|emea|apac|latam|switzerland|zurich|sweden|stockholm|denmark|"
    r"norway|finland|italy|milan|romania|czech|prague|hungary|serbia|ukraine|turkey|uae|dubai|egypt|nigeria|"
    r"kenya|south africa|new zealand|indonesia|malaysia|thailand|pakistan|costa rica|chile|peru|belgium|austria",
    re.I,
)
REMOTE_RE = re.compile(r"\bremote\b|anywhere|distributed", re.I)


def us_status(locs: list[str], country: str | None = None) -> str:
    """'us' | 'remote' (remote, no country named) | 'foreign'."""
    if country:
        c = country.strip().upper()
        if c in ("US", "USA", "UNITED STATES"):
            return "us"
    joined = " | ".join(locs)
    any_us = bool(US_WORDS.search(joined)) or any(m.group(1) in US_STATES for m in STATE_RE.finditer(joined))
    if any_us:
        return "us"
    if country and country.strip():
        return "foreign"
    if FOREIGN.search(joined):
        return "foreign"
    if REMOTE_RE.search(joined) or not joined.strip():
        return "remote"
    return "foreign"


# --------------------------------------------------------------------------- board fetchers

def _get_json(url: str, timeout: int = 45):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json", "Accept-Encoding": "identity"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def fetch_greenhouse(board: str, company: str) -> list[dict]:
    data = _get_json(f"https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true")
    out = []
    for j in data.get("jobs", []):
        locs = [(j.get("location") or {}).get("name", "")] + [o.get("name", "") for o in j.get("offices") or []]
        text = html_to_text(j.get("content"))
        out.append({
            "company": j.get("company_name") or company, "title": j.get("title", ""),
            "url": j.get("absolute_url", ""), "locations": list(dict.fromkeys(l for l in locs if l)),
            "posted": iso_ts(j.get("first_published")) or iso_ts(j.get("updated_at")),
            "department": ((j.get("departments") or [{}])[0] or {}).get("name"),
            "text": text,
        })
    return out


def fetch_ashby(board: str, company: str) -> list[dict]:
    data = _get_json(f"https://api.ashbyhq.com/posting-api/job-board/{board}?includeCompensation=true")
    out = []
    for j in data.get("jobs", []):
        if j.get("isListed") is False:
            continue
        locs = [j.get("location", "")] + [s.get("location", "") for s in j.get("secondaryLocations") or []]
        if j.get("isRemote") or j.get("workplaceType") == "Remote":
            locs.append("Remote")
        country = (((j.get("address") or {}).get("postalAddress") or {}).get("addressCountry"))
        comp = (j.get("compensation") or {}).get("compensationTierSummary") or ""
        text = (j.get("descriptionPlain") or "") + " " + comp
        out.append({
            "company": company, "title": j.get("title", ""), "url": j.get("jobUrl", ""),
            "locations": list(dict.fromkeys(l for l in locs if l)), "country": country,
            "posted": iso_ts(j.get("publishedAt")), "department": j.get("department"),
            "employment": j.get("employmentType"), "text": text, "comp": comp,
        })
    return out


def fetch_lever(board: str, company: str) -> list[dict]:
    data = _get_json(f"https://api.lever.co/v0/postings/{board}?mode=json")
    out = []
    for j in data:
        cat = j.get("categories") or {}
        locs = cat.get("allLocations") or [cat.get("location", "")]
        if j.get("workplaceType") == "remote":
            locs = list(locs) + ["Remote"]
        text = " ".join(str(j.get(k) or "") for k in ("descriptionPlain", "additionalPlain", "openingPlain"))
        for lst in j.get("lists") or []:
            text += " " + html_to_text(lst.get("content"))
        sal = j.get("salaryRange") or {}
        out.append({
            "company": company, "title": j.get("text", ""), "url": j.get("hostedUrl", ""),
            "locations": [l for l in locs if l], "country": j.get("country"),
            "posted": int(j["createdAt"] / 1000) if j.get("createdAt") else None,
            "department": cat.get("department") or cat.get("team"), "employment": cat.get("commitment"),
            "text": text,
            "salary_range": (int(sal["min"]), int(sal["max"])) if sal.get("min") and sal.get("max") and sal.get("interval", "per-year-salary") == "per-year-salary" else None,
        })
    return out


FETCHERS = {"greenhouse": fetch_greenhouse, "ashby": fetch_ashby, "lever": fetch_lever}


def load_boards(url: str, getter) -> list[tuple[str, str, str]]:
    text = getter(url).decode("utf-8", "replace")
    rows = csv.DictReader(io.StringIO(text))
    return [(r["provider"].strip(), r["board"].strip(), (r.get("company") or r["board"]).strip())
            for r in rows if r.get("provider", "").strip() in FETCHERS and r.get("board")]


def fetch_all(boards: list[tuple[str, str, str]], workers: int = 24, log=print):
    """Yield (provider, board, company, raw_jobs | Exception)."""
    with ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(FETCHERS[p], b, c): (p, b, c) for p, b, c in boards}
        done = 0
        for f in as_completed(futs):
            p, b, c = futs[f]
            done += 1
            if done % 100 == 0:
                log(f"   … {done}/{len(boards)} boards")
            try:
                yield p, b, c, f.result()
            except Exception as e:  # noqa: BLE001
                yield p, b, c, e
