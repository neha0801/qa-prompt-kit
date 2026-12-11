# Spring Boot upgrade workflow for Claude Code (works offline)

A drop-in Claude Code workflow that upgrades a Spring Boot project **one version hop at a time**, with checkpoints, a running log, and QA-focused verification. It works without internet access: all the migration knowledge is bundled in a skill, and it builds against your local Maven/Gradle cache or internal mirror.

Covers: **2.x → 2.7 → 3.0 → … → 3.5 → 4.0**.

## What's inside
```
.claude/
├── commands/boot-upgrade.md            # /boot-upgrade: the orchestrated workflow
├── agents/upgrade-assessor.md          # read-only analysis that writes UPGRADE_PLAN.md
├── agents/upgrade-verifier.md          # final QA gate: baseline comparison and test-tampering check
└── skills/spring-boot-upgrade/
    ├── SKILL.md                        # hop rules, fix-it loop, QA retest list
    └── reference/
        ├── 2.x-to-3.0.md               # 2.x hops, Jakarta, Security 6, Hibernate 6
        ├── 3.x-minor-upgrades.md       # 3.0 → 3.5
        ├── 3.5-to-4.0.md               # Framework 7, Jackson 3, modular starters, Security 7
        └── offline-tooling.md          # properties-migrator, OpenRewrite offline, Cloud table
```

## Install (in your work project)
Copy the `.claude/` folder into the root of your Spring Boot project. If the project already has a `.claude/` folder, merge the contents into it.
```bash
cp -r spring-boot-upgrade/.claude /path/to/your-spring-project/
```
No network, MCP servers or plugins are needed.

## Use
```
/boot-upgrade 3.5
```
The workflow runs in these phases:
1. **Preconditions**: clean git tree; records the current versions.
2. **Assessment**: the `upgrade-assessor` subagent writes `UPGRADE_PLAN.md` (hops, impacted code, blockers, missing offline artifacts). ⏸ You confirm.
3. **Baseline**: a full build and test run before any change.
4. **Hops**: one minor version at a time. Bump, then run the properties migrator, apply the mechanical migrations, compile, test, start the app, and log. ⏸ You review and commit after each hop.
5. **Verification**: the `upgrade-verifier` subagent compares results with the baseline and flags disabled or weakened tests.
6. **Report**: `UPGRADE_LOG.md`, including the list of things QA must retest.

Claude never commits, never disables tests to go green, and stops if a dependency isn't available offline.

## Before you start (offline checklist)
- [ ] The target Spring Boot (and Spring Cloud) versions are in your internal mirror or the local `~/.m2` / Gradle cache.
- [ ] The JDK required by the target is installed (17+ for Boot 3/4).
- [ ] Optional: the `rewrite-maven-plugin` and `rewrite-spring` artifacts are in the mirror (for automated refactoring).
- [ ] Optional but recommended: save the official release notes and migration guides into `docs/upgrade/` in your project (see `reference/offline-tooling.md`). Claude reads them first.

## Tip
Even without the slash command, the `spring-boot-upgrade` skill loads automatically whenever you ask Claude about Spring Boot upgrade problems, for example "fix these compile errors after bumping to 3.2".
