# qa-prompt-kit

## Project wiki (persistent context)
This repo keeps an LLM-maintained wiki in `wiki/` (Karpathy's LLM Wiki pattern).
Before answering a question about the project, read `wiki/index.md` and the relevant pages.
After work that changes what the project is or how it works, ingest it into the wiki: update
the affected pages and `wiki/index.md`, and append to `wiki/log.md`. Never edit files in `wiki/raw/`.
Full conventions:

@wiki/SCHEMA.md

## Engineering workflow
Plugins are enabled in `.claude/settings.json`: gstack, pstack and mattpocock-skills.
See `wiki/pages/concepts/agent-tooling.md` for when to use each. Before pushing,
run `/pstack:unslop` and `/review` on the diff, and open PRs with `/gstack-ship`.
