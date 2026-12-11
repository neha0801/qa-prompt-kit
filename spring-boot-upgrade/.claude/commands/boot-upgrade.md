---
description: Upgrade this project's Spring Boot version step by step, offline, with checkpoints and a running log.
argument-hint: <target version, e.g. 3.5 or 4.0>  (optional; defaults to latest version already in the local cache or mirror)
---

# Spring Boot upgrade: target `$ARGUMENTS`

You are running a controlled Spring Boot upgrade. **There is no internet access.** Use the `spring-boot-upgrade` skill and its `reference/` notes as your source of migration knowledge, together with any release notes the team saved under `docs/upgrade/`.

Keep a running log in `UPGRADE_LOG.md` at the repo root. Append to it after every phase, covering what changed, what broke, how it was fixed, and any open items.

## Ground rules (never break these)
- Never delete, `@Disabled`, or weaken a test, and never loosen an assertion, just to get green. If a test is genuinely obsolete, stop and ask.
- Never skip a hop: go one minor version at a time (e.g. 2.7 → 3.0 → 3.1 …), and always pass through **2.7** before 3.0 and **3.5** before 4.0.
- Never reach the public internet. If an internal Maven/Gradle mirror is configured, build normally. Otherwise build with `./mvnw -o` / `./gradlew --offline` (see `reference/offline-tooling.md`). If an artifact is missing from the cache or mirror, **stop and report the exact coordinates (groupId:artifactId:version)**. Do not edit repository URLs.
- Do not commit or push. The developer reviews each hop.
- Pause at every **⏸ CHECKPOINT** and wait for the user to say "continue".

---

## Phase 0: Preconditions
1. `git status` must be clean. If it isn't, stop and ask.
2. Detect the build tool (`pom.xml` / `build.gradle(.kts)`) and wrapper (`mvnw` / `gradlew`).
3. Record the current Spring Boot, Java (`java -version` and the toolchain or `maven.compiler.release` setting), Spring Cloud, and Kotlin versions, if used.

## Phase 1: Assessment
Delegate to the **`upgrade-assessor`** subagent, giving it the current version and the target. It writes `UPGRADE_PLAN.md`, which contains the hop sequence, the inventory of affected code, third-party compatibility risks, and missing offline artifacts.

**⏸ CHECKPOINT:** show the summary of `UPGRADE_PLAN.md` and ask the user to confirm the hop sequence and the blockers.

## Phase 2: Baseline
1. Run the full build (`./mvnw -o verify` or `./gradlew --offline check`) **before changing anything**.
2. Record in the log the number of tests run, failed and skipped, and the names of any tests that already fail. Pre-existing failures are not yours to fix, but you must not add to them.
3. If the build doesn't compile, stop and report. Don't upgrade a broken baseline.

## Phase 3: Hops (repeat for each hop in the plan)
For hop `X → Y`:
1. **Bump**: set the Spring Boot parent, BOM or plugin to the latest `Y.z` patch available offline. Align Spring Cloud using the compatibility table in `reference/offline-tooling.md`. Bump the Java version only if `Y` requires it.
2. **Properties migrator**: add `spring-boot-properties-migrator` (runtime scope) for this hop.
3. **Mechanical migrations**: apply the checklist for this hop from the matching reference file (`2.x-to-3.0.md`, `3.x-minor-upgrades.md`, `3.5-to-4.0.md`). Use OpenRewrite only if its recipes are available offline (see `offline-tooling.md`), and review its diff.
4. **Compile** and fix errors. Group fixes by cause, not by file.
5. **Test** and fix failures. For each one, decide whether it's a real regression or an intentional framework behaviour change, and note which in the log.
6. **Start the app** with the local or test profile if that's possible offline, read the properties-migrator warnings, and fix the property names in `application*.yml`/`.properties` (but not in `application-prod*`; list those changes for the user to apply).
7. **Log the hop**: record the version bump, a summary of the diff, the fixes, the behaviour changes and the open items.

**⏸ CHECKPOINT after each hop:** show the hop summary and `git diff --stat`, and suggest a commit message. Wait for the user before starting the next hop.

## Phase 4: Verification
Delegate to the **`upgrade-verifier`** subagent. It re-runs the full build, compares against the baseline, scans for leftover deprecated usages, and reviews the total diff.

## Phase 5: Clean-up and report
1. Remove `spring-boot-properties-migrator`.
2. Finish `UPGRADE_LOG.md` with a final summary covering:
   - versions before and after (Boot, Java, Framework, Security, Hibernate, Cloud)
   - test results compared with the baseline
   - **behaviour changes the QA team must retest** (security rules, URL matching, JSON serialization, date/time, transactions, actuator endpoints, observability)
   - manual follow-ups (prod config, infra such as the JDK image, deprecated-API warnings left for later)
