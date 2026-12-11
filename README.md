# qa-prompt-kit

Prompt maker — and a **Job Hunt Dashboard** (in `docs/`).

## Job Hunt Dashboard

A zero-dependency, static dashboard that aggregates **12,000+ open US engineering roles**
from companies' public job boards and open-source GitHub job lists, with search, filters,
charts and a personal application tracker.

![overview](docs/screenshot.png)

### Features

- **Overview** – KPI tiles (open roles, posted in 24 h, companies hiring, remote share,
  new since your last visit, applications), postings-per-day chart, top companies,
  categories and locations. Click any bar to filter.
- **Jobs** – searchable, sortable, paginated table. Search syntax: words are ANDed,
  `"quoted phrase"`, `-exclude` (e.g. `python -senior "new york"`). Filter by level,
  category, source, recency, remote, visa sponsorship, hide-already-tracked.
  Export the filtered list to CSV. Press <kbd>/</kbd> to jump to search.
- **Tracker** – Kanban board (Saved → Applied → Interviewing → Offer / Rejected) with
  drag-and-drop, notes, follow-up dates (overdue ones are flagged), funnel stats,
  manual entries for jobs found elsewhere, JSON/CSV export and JSON import.
  Tracker data stays in your browser (`localStorage`).
- **Sources** – which repos fed the current build and how many roles each contributed.
- Light/dark theme, mobile-friendly, filters remembered between visits.

### Personal profile

`scripts/profile.json` sets what the build keeps (currently: US roles, experienced levels,
engineering categories) and the dashboard's starting profile. In the dashboard's **Profile**
tab you set years of experience, sponsorship need, target titles, skills, locations and
minimum salary; every role gets a 0–100 match score from these settings.

For each role the builder reads the job description to find visa-sponsorship wording
("unable to sponsor", "U.S. citizens only", ITAR/clearance, "sponsorship available"),
the required years of experience, the posted salary range and tech skills. It also matches
the company against FY2025 H-1B filings (U.S. Department of Labor data).

### Data sources (all open source)

| Source | Repo |
|---|---|
| Company job boards (Greenhouse, Ashby, Lever) for 1,500 US tech companies | seed list from [siddharthkumarx/job-postings-pipeline](https://github.com/siddharthkumarx/job-postings-pipeline) |
| dreamworkhq – Senior SWE | [dreamworkhq/Senior-Software-Engineer-Jobs](https://github.com/dreamworkhq/Senior-Software-Engineer-Jobs) |
| H-1B sponsor history (FY2025, DOL) | [flexapply/companies-that-sponsor-h1b](https://github.com/flexapply/companies-that-sponsor-h1b) |
| SimplifyJobs – New Grad | [SimplifyJobs/New-Grad-Positions](https://github.com/SimplifyJobs/New-Grad-Positions) |
| SimplifyJobs – Internships | [SimplifyJobs/Summer2026-Internships](https://github.com/SimplifyJobs/Summer2026-Internships) |
| vanshb03 – New Grad | [vanshb03/New-Grad-2026](https://github.com/vanshb03/New-Grad-2026) |
| vanshb03 – Internships | [vanshb03/Summer2026-Internships](https://github.com/vanshb03/Summer2026-Internships) |
| speedyapply – SWE (US + Intl, intern + new grad) | [speedyapply/2026-SWE-College-Jobs](https://github.com/speedyapply/2026-SWE-College-Jobs) |
| speedyapply – AI/ML (intern + new grad) | [speedyapply/2027-AI-College-Jobs](https://github.com/speedyapply/2027-AI-College-Jobs) |

Add another repo by appending to `scripts/sources.json`. Supported formats:
`simplify_json` (any fork using SimplifyJobs' `listings.json`), `speedy_md`
(markdown tables with Company / Position / Location / Posting / Age columns),
`dreamwork_md`, and `ats_boards` (a CSV of Greenhouse/Ashby/Lever board names). A source that fails is skipped and shown as such.

### Run locally

```bash
python3 scripts/fetch_jobs.py          # writes docs/data/jobs.json (stdlib only)
python3 -m http.server -d docs 8000    # open http://localhost:8000
```

Options: `--only ats-boards`, `--max-age 60` (days), `--no-profile` (keep every level and country), `--cache DIR` (reuse job-board data for 12 h).

### Deploy (GitHub Pages, auto-refresh)

`.github/workflows/update-jobs.yml` refetches every 6 hours, commits the new
`docs/data/jobs.json` and deploys `docs/` to GitHub Pages. To enable it:
**Settings → Pages → Build and deployment → Source: GitHub Actions**, then run the
workflow once from the Actions tab.

Listings belong to their respective repositories; always verify details on the
employer's site before applying.
