# Offline tooling for the upgrade

## Which versions are available offline?
```
# Maven local repo
ls ~/.m2/repository/org/springframework/boot/spring-boot-dependencies/
ls ~/.m2/repository/org/springframework/cloud/spring-cloud-dependencies/
# Gradle cache
ls ~/.gradle/caches/modules-2/files-2.1/org.springframework.boot/spring-boot-dependencies/
```
If there's an internal Nexus or Artifactory mirror (set in `~/.m2/settings.xml` or a Gradle init script), the build can resolve **new** versions through it. In that case don't use `-o`, because offline mode only uses the local cache. Find out which situation applies by trying `./mvnw -q -U dependency:resolve` once. If neither the cache nor the mirror has a version, stop and give the user the exact coordinates to request.

## Spring Boot ↔ Spring Cloud compatibility
| Spring Boot | Spring Cloud release train |
|---|---|
| 2.6.x, 2.7.x | 2021.0.x |
| 3.0.x, 3.1.x | 2022.0.x |
| 3.2.x, 3.3.x | 2023.0.x |
| 3.4.x | 2024.0.x |
| 3.5.x | 2025.0.x |
| 4.0.x | 2025.1.x |

Use the latest patch of the train. If the startup log shows "Spring Cloud ... is not compatible", that's the compatibility verifier failing: fix the train rather than disabling the check.

## spring-boot-properties-migrator
Add it for each hop, then remove it at the end.
```xml
<dependency>
  <groupId>org.springframework.boot</groupId>
  <artifactId>spring-boot-properties-migrator</artifactId>
  <scope>runtime</scope>
</dependency>
```
Gradle: `runtimeOnly 'org.springframework.boot:spring-boot-properties-migrator'`
At startup it logs renamed and removed properties, and temporarily maps the old names to the new ones. Fix the YAML or properties files, then remove the dependency.

## OpenRewrite (only if its artifacts are in the mirror or cache)
You need `org.openrewrite.maven:rewrite-maven-plugin` (or the Gradle `org.openrewrite.rewrite` plugin) and `org.openrewrite.recipe:rewrite-spring`. Use **explicit versions**. `RELEASE`/`LATEST` don't resolve offline.
```
# preview first
./mvnw org.openrewrite.maven:rewrite-maven-plugin:<ver>:dryRun \
  -Drewrite.recipeArtifactCoordinates=org.openrewrite.recipe:rewrite-spring:<ver> \
  -Drewrite.activeRecipes=org.openrewrite.java.spring.boot3.UpgradeSpringBoot_3_0
# then the same command with :run instead of :dryRun
```
Recipe names follow the pattern `org.openrewrite.java.spring.boot2.UpgradeSpringBoot_2_7`, `...boot3.UpgradeSpringBoot_3_0` … `UpgradeSpringBoot_3_5`. Look for a Boot 4 recipe under `boot4`; check which recipes the JAR you have contains with `unzip -l rewrite-spring-<ver>.jar | grep -i upgradespringboot`.
Run one hop's recipe at a time, review the diff (`rewrite:dryRun` writes `target/rewrite/rewrite.patch`), and still run the full fix-it loop afterwards. OpenRewrite doesn't fix everything.

## Bringing official docs into an offline environment
Ask someone with internet access to save these pages as Markdown or PDF into `docs/upgrade/` in the repo. Claude reads that folder first.
- Spring Boot wiki: "Spring Boot 3.0 Migration Guide", "Spring Boot X.Y Release Notes" for every hop, "Spring Boot 4.0 Migration Guide"
- Spring Security: "Migrating to 6.0" / "Migrating to 7.0"
- Hibernate ORM migration guides (6.0, 6.2, 6.6, 7.0)
- Release notes for any important third-party library (e.g. springdoc, MapStruct, Lombok, Testcontainers)

## Useful local commands
```
./mvnw -o dependency:tree -Dverbose -Dincludes=<groupId>     # who pulls a library in
./gradlew --offline dependencyInsight --dependency <name> --configuration runtimeClasspath
./mvnw -o versions:display-dependency-updates               # only if versions-maven-plugin is cached
jdeprscan --release 17 target/classes                        # JDK API deprecations when raising Java
jdeps --jdk-internals target/*.jar                           # internal JDK API usage
unzip -l <jar> | grep <ClassName>                            # find which JAR/package a class moved to
```
Source JARs (`*-sources.jar`) in the cache, if present, are the best offline documentation. Read them to confirm new APIs.
