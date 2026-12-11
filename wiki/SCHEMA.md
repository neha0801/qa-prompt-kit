# LLM Wiki schema

This project keeps a persistent wiki that Claude builds and maintains, following
Andrej Karpathy's "LLM Wiki" pattern
(https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f).
Knowledge is compiled once into linked markdown pages and then kept current.
It is not looked up again from scratch for each question.

Roles: the human curates sources, directs the analysis and asks questions.
Claude writes and maintains every page under `wiki/pages/`, `wiki/index.md` and
`wiki/log.md`. The human reads the wiki. Claude writes it.

## Layout

| Path | Layer | Who writes it |
| --- | --- | --- |
| `wiki/raw/` | Raw sources: articles, papers, transcripts, specs, data. `raw/assets/` holds images. | Human. **Immutable: Claude reads these files and never edits them.** |
| `wiki/pages/sources/` | One summary page per raw source | Claude |
| `wiki/pages/entities/` | Concrete things: modules, services, tools, people, products, prompts | Claude |
| `wiki/pages/concepts/` | Ideas, patterns, decisions, conventions, recurring problems | Claude |
| `wiki/pages/analyses/` | Comparisons, investigations and answers filed back from queries | Claude |
| `wiki/overview.md` | Top-level synthesis of the whole project | Claude |
| `wiki/index.md` | Catalog of every page, grouped by category | Claude |
| `wiki/log.md` | Append-only, chronological record of operations | Claude |
| `wiki/SCHEMA.md` | This file: the conventions | Human and Claude together |

## Page conventions

- File names use lowercase kebab-case, for example `pages/concepts/prompt-templating.md`.
- Each page starts with YAML frontmatter:
  ```yaml
  ---
  title: Prompt templating
  type: concept        # source | entity | concept | analysis | overview
  sources: [raw/2026-12-11-some-article.md]   # raw files or repo paths it draws on
  updated: 2026-12-11
  tags: [prompts]
  ---
  ```
- Then a one-paragraph summary, then the body.
- Link other pages with relative markdown links, such as `[x](../concepts/x.md)`, so the wiki works on GitHub and in Obsidian.
- Back every claim with a citation to a raw source, a file path in this repo (`src/foo.ts:42`), or a commit.
- When a newer source contradicts a page, don't delete the old claim silently. Update the page and add a short **Superseded** note with the date and the new source.
- Keep pages focused. Split a page that grows past about 400 lines.

## Operations

### Ingest (a new source arrives, or after meaningful code changes)
1. Read the source in `wiki/raw/`. For images, read the text first, then view the images separately.
2. Briefly discuss the key takeaways with the human, unless they asked for a batch ingest.
3. Write `pages/sources/<slug>.md`.
4. Update every entity and concept page the source touches, and create missing ones. One source often touches 10–15 pages.
5. Update `overview.md` if the big picture changed.
6. Update `index.md`.
7. Append an entry to `log.md`.

A code change can also be ingested. After a feature, refactor or design decision lands, update the affected entity and concept pages and log it as `ingest | <PR or commit title>`.

### Query
1. Read `wiki/index.md` first to find candidate pages, then read those pages. Search with `grep -ri` across `wiki/pages/` when the index is not enough.
2. Answer with citations to wiki pages and their sources.
3. If the answer is non-trivial (a comparison, an investigation or a decision), file it back as a page under `pages/analyses/`, link it from the index, and log it. Explorations should build up the wiki, not vanish into chat history.

### Lint (when asked, or every ~10 ingests)
Check for, and fix or report:
- contradictions between pages
- stale claims superseded by newer sources or newer code
- orphan pages with no inbound links
- concepts that are mentioned but have no page of their own
- missing cross-references
- data gaps that a new source or a web search could fill

End with suggested questions to investigate and sources to look for. Log the pass.

## index.md format
Group the entries under `## Overview`, `## Sources`, `## Entities`, `## Concepts` and `## Analyses`.
Write one line per page:
`- [Title](pages/concepts/slug.md) — one-line summary (sources: N, updated: YYYY-MM-DD)`

## log.md format
Entries are append-only. Never rewrite past entries. Each entry starts with a fixed prefix so that unix tools work on it:

```
## [YYYY-MM-DD] <ingest|query|lint|schema> | <title>
- pages created: ...
- pages updated: ...
- notes: ...
```

The last five entries: `grep "^## \[" wiki/log.md | tail -5`

## Tips
- `wiki/` is plain markdown in git, so you get history and branches for free. Commit wiki updates together with the work that caused them.
- Obsidian works well as a reader. Open `wiki/` as a vault and use the graph view to spot hubs and orphans.
- Once the wiki outgrows its index (roughly 100+ sources), add a local markdown search tool such as qmd (https://github.com/tobi/qmd).
