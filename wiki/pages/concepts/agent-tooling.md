---
title: Agent tooling
type: concept
sources: [.claude/settings.json, CLAUDE.md]
updated: 2026-12-11
tags: [tooling, claude-code]
---

# Agent tooling

`.claude/settings.json` enables three Claude Code plugins for this repository, and
`CLAUDE.md` loads this wiki's schema, so every session works the same way.

| Tool | Source | Use it for |
| --- | --- | --- |
| gstack | garrytan/gstack | `/office-hours` and `/autoplan` to plan, `/review` to review a diff, `/qa` to test in a real browser, `/gstack-ship` to open a PR that carries its own evidence. Its skills need a one-time `./setup` in `~/.claude/skills/gstack`. The plugin prints the command if they are missing. |
| pstack | cursor/plugins | `/pstack:poteto-mode` for rigorous work, `/pstack:unslop` to strip AI slop, `principle-*` skills. Configure the model choices once with `/pstack:setup-pstack`. |
| mattpocock-skills | mattpocock/skills | `tdd`, `diagnosing-bugs`, `to-spec`, `to-tickets`, `grill-with-docs`, `improve-codebase-architecture`. Run `setup-matt-pocock-skills` once per repository. |
| LLM Wiki | Karpathy's gist | This `wiki/` directory. See [SCHEMA.md](../../SCHEMA.md). |

## Suggested flow
plan (`/office-hours`, `/autoplan`) → build (`/pstack:poteto-mode`, `tdd`) →
clean up (`/pstack:unslop`) → `/review` → `/qa` → `/gstack-ship`, then ingest the change into the wiki.
