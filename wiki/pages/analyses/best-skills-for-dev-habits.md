---
title: Best skills for good development habits
type: analysis
sources: [.claude/settings.json, "~/.claude/skills/gstack (v1.110.3.0)", "pstack 0.15.51 skills/*/SKILL.md", "mattpocock-skills 1.3.2 .claude-plugin/plugin.json"]
updated: 2026-12-11
tags: [tooling, habits, workflow]
---

# Best skills for good development habits

I read the descriptions of every installed skill (gstack's 10 core skills, pstack's 60 and
mattpocock-skills' 27) and picked the ones that build lasting habits rather than doing
one-off jobs. Where packs overlap, one skill is picked and the reason is given.
See [Agent tooling](../concepts/agent-tooling.md) for how the packs are installed.

## The shortlist, by stage

| Stage | Habit | Skill | Why this one |
| --- | --- | --- | --- |
| Before coding | Stress-test the plan | `mattpocock-skills:grill-with-docs` | A relentless interview that also writes ADRs and a glossary, which feed this wiki. Use `grilling` when you don't want docs. |
| Before coding | Design types and modules first | `pstack:architect` | Sketches types, signatures and module layout before code, then stays involved while the code fills in. |
| Before coding | Challenge the product idea | gstack `/office-hours` | Use when the open question is *whether* to build it, not *how*. |
| Building | One rigorous mode | `pstack:poteto-mode` | Umbrella skill: picks a playbook and pulls in the principle skills. The default for any non-trivial task. |
| Building | Test first | `mattpocock-skills:tdd` | Red-green-refactor. Prefer it to `pstack:tdd`, which is meant only for explicit requests or cheap targets. |
| Building | Small verifiable steps | `pstack:principle-sequence-verifiable-units` | Every unit of work ends in a state you can check. Also shapes commits and PRs. |
| Building | Write less code | `pstack:principle-laziness-protocol` | Bias toward deletion and the smallest change that works. The main defence against code slop. |
| Debugging | Diagnose, don't guess | `mattpocock-skills:diagnosing-bugs` | A diagnosis loop for hard bugs and performance regressions. Pair it with `pstack:principle-fix-root-causes`. |
| Before pushing | Know what the change can break | `pstack:blast-radius` | Looks beyond the diff and proves the key safety fact by running code. |
| Before pushing | Cut code slop | `pstack:no-comments` | Deletes noise comments and workaround code, and proposes encoding claimed constraints in code. |
| Before pushing | Review the diff | gstack `/review` | Measured: it flagged more blocking bugs than plain review (gstack README). Use `mattpocock-skills:code-review` when you also need a check against a spec. Use `pstack:interrogate` for a hostile multi-model pass on risky changes. |
| Before pushing | Prove it works | gstack `/qa` + `pstack:principle-prove-it-works` | Check the real artifact (a browser, a CLI run), not "it compiles". |
| Shipping | PR with evidence | gstack `/gstack-ship` | Tests, review panel and a PR that records what was checked. Run `pstack:unslop` on the PR text. |
| Learning | Make repeated mistakes impossible | `pstack:correct` | Turns a recurring agent mistake into an architecture rule, type, lint or test, and proves the check fails on the old bug. |
| Learning | Look back | `mattpocock-skills:retro` | A session retrospective. File what you learn into this wiki. |
| Always on | Safety | gstack `careful` and its destructive-command guard | Asks before `rm -rf`, force-push or `DROP TABLE`. The guard is already on from setup. |

## If you adopt only five
1. `pstack:poteto-mode`: the default for real work.
2. `mattpocock-skills:tdd`
3. `mattpocock-skills:grill-with-docs`, before any feature.
4. gstack `/review`, then `/gstack-ship`
5. `pstack:correct`, whenever the same mistake shows up twice.

## Overlaps and what to skip
- **TDD**: both packs have one. Use mattpocock's. pstack's is narrower by design.
- **Code review**: there are three (gstack `/review`, mattpocock `code-review`, pstack `interrogate`). Use `/review` day to day and escalate to the others as described above.
- **`unslop` is for prose only** (README, PR bodies, docs). For code slop use `no-comments`, `principle-laziness-protocol` and `/review`.
- **Teaching/explaining** (`how`, `why`, `teach`, `bro`, `ketchup`) helps you understand code but doesn't build habits. Use when needed.
- **Formal verification, benchmarks, swarm/arena**: powerful but situational. Not daily habits for a project at this stage.
- **One-time setup**: run `mattpocock-skills:setup-matt-pocock-skills` and `pstack:setup-pstack` once before relying on the skills above.
