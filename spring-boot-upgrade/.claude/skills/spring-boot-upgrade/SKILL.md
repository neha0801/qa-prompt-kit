---
name: spring-boot-upgrade
description: Offline migration knowledge for upgrading Spring Boot (2.x → 3.x → 4.0) - hop rules, per-version breaking changes, detection grep patterns, property renames, Spring Cloud compatibility, and offline tooling (properties-migrator, OpenRewrite from an internal mirror). Use whenever upgrading Spring Boot, Spring Framework, Spring Security, Hibernate or Java in a Spring project, or fixing build/test failures caused by such an upgrade.
---

# Spring Boot upgrade knowledge (offline)

This environment has **no internet**. These notes are the main source of migration knowledge. They may not cover everything, so treat a compile error or test failure that isn't covered here as new information. Investigate it from the code, the JAR sources in the local cache, and the javadoc, and add it to `UPGRADE_LOG.md`.

If the team has saved official release notes or migration guides in `docs/upgrade/`, **read those first**. They take precedence over these notes.

## Reference files (load only the ones needed for the current hop)
| File | Use for |
|---|---|
| `reference/2.x-to-3.0.md` | Any hop on the 2.x line, and the big 2.7 → 3.0 jump (Jakarta, Security 6, Hibernate 6) |
| `reference/3.x-minor-upgrades.md` | 3.0 → 3.1 → … → 3.5 |
| `reference/3.5-to-4.0.md` | 3.5 → 4.0 (Framework 7, Jackson 3, modular starters, Security 7) |
| `reference/offline-tooling.md` | Properties migrator, OpenRewrite offline, Spring Cloud table, checking the local cache, JDK checks |

## Hop rules
1. Upgrade to the **latest patch** of the current minor first.
2. Then go **one minor at a time**. Required stops: **2.7.x** before 3.0, and **3.5.x** before 4.0. Fixing deprecation warnings at these stops is what makes the next major hop manageable.
3. The Java baseline is **17** for Boot 3.x and 4.x. Upgrade the JDK (and the Docker base image and CI agents) *before* the 3.0 hop, on 2.7.
4. Move Spring Cloud and other Spring-managed libraries **in the same hop**, using the compatibility table in `offline-tooling.md`.
5. Explicitly pinned dependency versions are the main cause of breakage. Remove a pin when the BOM manages the library, or check its compatibility.

## Fix-it loop for each hop
1. Bump the version, then compile.
2. Group compile errors by cause (package move, removed API, signature change) and fix one cause at a time across all files.
3. Run the tests. Classify each failure:
   - **Migration breakage** (e.g. a missing `jakarta` import, or a security config that no longer applies): fix the main code or the test setup.
   - **Intentional behaviour change in the framework** (e.g. trailing-slash matching, ID sequence naming): keep the new behaviour if possible, *or* restore the old behaviour explicitly in configuration. **Ask the user** which one they want, and log it for QA.
   - **Pre-existing failure** (it was in the baseline): leave it alone and note it.
4. Never make a test pass by deleting it, disabling it, or weakening its assertion.

## Behaviour changes QA must always retest
- Security: URL authorization rules, CSRF, CORS, method security, login and logout flows
- URL matching: trailing slashes, suffix patterns, encoded paths
- JSON: date/time formats, null handling, unknown properties, enum handling (especially on the Jackson 3 hop)
- Persistence: ID generation and sequences, lazy loading, queries changed by stricter HQL or JPQL parsing
- Actuator: exposed endpoints, health groups, sanitised `/env` and `/configprops`, metric names and tags
- Logging format and tracing headers (Sleuth to Micrometer Tracing)
- HTTP clients: timeouts, redirects, connection pooling (HttpClient 4 to 5)
