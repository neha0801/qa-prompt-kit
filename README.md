# qa-prompt-kit

Prompt maker — and a **Job Hunt Dashboard** (in `docs/`).

## Job Hunt Dashboard

A zero-dependency, static dashboard that aggregates **14,000+ open roles** from
community-maintained, open-source GitHub job repositories, with search, filters,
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

### Data sources (all open source)

| Source | Repo |
|---|---|
| SimplifyJobs – New Grad | [SimplifyJobs/New-Grad-Positions](https://github.com/SimplifyJobs/New-Grad-Positions) |
| SimplifyJobs – Internships | [SimplifyJobs/Summer2026-Internships](https://github.com/SimplifyJobs/Summer2026-Internships) |
| vanshb03 – New Grad | [vanshb03/New-Grad-2026](https://github.com/vanshb03/New-Grad-2026) |
| vanshb03 – Internships | [vanshb03/Summer2026-Internships](https://github.com/vanshb03/Summer2026-Internships) |
| speedyapply – SWE (US + Intl, intern + new grad) | [speedyapply/2026-SWE-College-Jobs](https://github.com/speedyapply/2026-SWE-College-Jobs) |
| speedyapply – AI/ML (intern + new grad) | [speedyapply/2027-AI-College-Jobs](https://github.com/speedyapply/2027-AI-College-Jobs) |
| Remotive, Arbeitnow, RemoteOK | free public job APIs (experienced / remote roles) |

Add another repo by appending to `scripts/sources.json`. Supported formats:
`simplify_json` (any fork using SimplifyJobs' `listings.json`), `speedy_md`
(markdown tables with Company / Position / Location / Posting / Age columns),
plus the three API parsers. A source that fails is skipped and shown as such.

### Run locally

```bash
python3 scripts/fetch_jobs.py          # writes docs/data/jobs.json (stdlib only)
python3 -m http.server -d docs 8000    # open http://localhost:8000
```

Options: `--only simplify-newgrad,remotive`, `--max-age 60` (days).

### Deploy (GitHub Pages, auto-refresh)

`.github/workflows/update-jobs.yml` refetches every 6 hours, commits the new
`docs/data/jobs.json` and deploys `docs/` to GitHub Pages. To enable it:
**Settings → Pages → Build and deployment → Source: GitHub Actions**, then run the
workflow once from the Actions tab.

Listings belong to their respective repositories; always verify details on the
employer's site before applying.
