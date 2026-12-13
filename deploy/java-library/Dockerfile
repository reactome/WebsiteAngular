# Spec 010's library service, started here with SBML (spec 015 T063) and
# BioPAX Level 3 (T069): sbml-exporter's and BioPAX3Exporter's libraries behind
# loopback endpoints, which node calls.
#
# Every Reactome library is a release on Maven Central, at the version pom.xml
# names and deploy/java/PINS.md records: a release is never republished, as a
# snapshot can be. Nothing is built from source, and no repository but Central
# is named.
#
# Built only on the beta host and in CI, and never pushed to a registry (spec 015
# research R10).

FROM maven:3.9.6-eclipse-temurin-17 AS service

# Maven Central answers a busy client 429 (Too Many Requests), and CI's shared
# runners often are one. Maven waits interval × try between tries: here 10 s,
# 20 s … 60 s, three and a half minutes in all, where its default gives up after
# 30 s.
# Maven 3.9 reads MAVEN_ARGS on every run (maven-retry.spec.ts).
ENV MAVEN_ARGS="-Daether.connector.http.retryHandler.count=6 -Daether.connector.http.retryHandler.interval=10000"

WORKDIR /service
COPY deploy/java-library/pom.xml ./
COPY deploy/java-library/src ./src
# The versions the health endpoint reports, read from the pom.
RUN set -eu; \
    property() { sed -n "s|.*<$1>\\(.*\\)</$1>.*|\\1|p" pom.xml; }; \
    parent=$(sed -n '/<parent>/,/<\/parent>/s|.*<version>\(.*\)</version>.*|\1|p' pom.xml); \
    printf 'reactome-parent=%s\ngraph-core=%s\nsbml-exporter=%s\nBioPAX3Exporter=%s\n' \
      "$parent" "$(property graph-core.version)" "$(property sbml-exporter-lib.version)" "$(property biopax3-exporter-lib.version)" \
      > src/main/resources/pins.properties; \
    if grep -Eq '=$|SNAPSHOT' src/main/resources/pins.properties; then cat src/main/resources/pins.properties >&2; exit 1; fi
RUN mvn -B -q package

# The jar must carry the Reactome libraries at the pom's versions and no
# snapshot at all. And the BioPAX library's Kotlin and Paxtools at its own
# versions, alone: Spring Boot's dependency management would give Kotlin's
# standard library as 1.6.21 (the pom holds it).
RUN set -eu; \
    mkdir /check && cd /check && jar -xf /service/target/java-library.jar BOOT-INF/lib; \
    if ls BOOT-INF/lib | grep SNAPSHOT; then echo 'a snapshot in the jar' >&2; exit 1; fi; \
    version() { sed -n "s|^$1=||p" /service/src/main/resources/pins.properties; }; \
    [ "$(ls BOOT-INF/lib | grep '^graph-core-')" = "graph-core-$(version graph-core).jar" ]; \
    [ "$(ls BOOT-INF/lib | grep '^sbml-exporter-lib-')" = "sbml-exporter-lib-$(version sbml-exporter).jar" ]; \
    [ "$(ls BOOT-INF/lib | grep '^biopax3-exporter-lib-')" = "biopax3-exporter-lib-$(version BioPAX3Exporter).jar" ]; \
    biopax=/root/.m2/repository/org/reactome/server/tools/biopax3-exporter-parent/$(version BioPAX3Exporter)/biopax3-exporter-parent-$(version BioPAX3Exporter).pom; \
    kotlin=$(sed -n 's|.*<kotlin.version>\(.*\)</kotlin.version>.*|\1|p' "$biopax"); \
    paxtools=$(sed -n 's|.*<paxtools.version>\(.*\)</paxtools.version>.*|\1|p' "$biopax"); \
    [ -n "$kotlin" ]; \
    [ -n "$paxtools" ]; \
    [ "$(ls BOOT-INF/lib | grep '^kotlin-stdlib-[0-9]')" = "kotlin-stdlib-$kotlin.jar" ]; \
    [ "$(ls BOOT-INF/lib | grep '^paxtools-core-')" = "paxtools-core-$paxtools.jar" ]

# The custom interactors' token conversion (spec 033 T017), a second entry point:
# interactor-core's model classes, copied in, with Kryo and the radix tree from
# Maven Central at the versions the Java ContentService ships (PINS.md). Its
# tests run here, and write the store the image's own check converts below.
FROM maven:3.9.6-eclipse-temurin-17 AS convert-tokens
# Waits out Maven Central's 429s, as the first stage does.
ENV MAVEN_ARGS="-Daether.connector.http.retryHandler.count=6 -Daether.connector.http.retryHandler.interval=10000"
WORKDIR /convert-tokens
COPY deploy/java-library/convert-tokens/pom.xml ./
COPY deploy/java-library/convert-tokens/src ./src
RUN set -eu; \
    mvn -B -q package; \
    [ "$(ls target/lib | tr '\n' ' ')" = "concurrent-trees-2.6.1.jar kryo-5.3.0.jar minlog-1.3.1.jar objenesis-3.2.jar reflectasm-1.11.9.jar " ]; \
    mkdir corpus; \
    java --add-opens java.base/java.util=ALL-UNNAMED --add-opens java.base/java.util.concurrent.locks=ALL-UNNAMED \
      --add-opens java.base/java.util.concurrent.atomic=ALL-UNNAMED \
      -cp "target/classes:target/test-classes:target/lib/*:/root/.m2/repository/commons-lang/commons-lang/2.6/commons-lang-2.6.jar" \
      org.reactome.server.library.tokens.TokenCorpus corpus

# The entry point as the image runs it, on the image's JRE: the tests' store
# converted to the very files the tests expect. A stage of its own, so the
# store stays out of the image; the image takes the entry point from here, so
# no build skips the check. Each check is a command of its own: under set -e
# only the last of an && list would stop the build.
FROM eclipse-temurin:17-jre AS convert-tokens-check
COPY --from=convert-tokens /convert-tokens/target/convert-tokens.jar /app/convert-tokens/convert-tokens.jar
COPY --from=convert-tokens /convert-tokens/target/lib /app/convert-tokens/lib
COPY --from=convert-tokens /convert-tokens/corpus /check/store
COPY --from=convert-tokens /convert-tokens/src/test/resources/convert-tokens/expected /check/expected
RUN set -eu; \
    printf '#!/bin/sh\nexec java -jar /app/convert-tokens/convert-tokens.jar "$@"\n' > /usr/local/bin/convert-tokens; \
    chmod 755 /usr/local/bin/convert-tokens; \
    status=0; convert-tokens /check/store > /check/report || status=$?; \
    [ "$status" -eq 1 ]; \
    grep -qx 'read: 14' /check/report; \
    grep -qx 'converted: 4' /check/report; \
    grep -qx 'failed: 10' /check/report; \
    largest=$(for f in /check/expected/*.json; do wc -c < "$f"; done | sort -n | tail -n 1); \
    grep -qx "largest: $largest bytes" /check/report; \
    for f in /check/expected/*.json; do cmp "$f" "/check/store/$(basename "$f")"; done

FROM eclipse-temurin:17-jre

# SBML's dates are written in the default zone and locale, as sbml-exporter's
# runs are: UTC, which Tomcat's is, and en_US.
ENV TZ=UTC \
    JAVA_TOOL_OPTIONS="-Duser.timezone=UTC -Duser.language=en -Duser.country=US -Xmx1g"

# /cache is writable by any user, as /tmp is: compose runs the service as the
# owner of the graph's credentials file (0600), not as `library`, and a named
# volume starts with the image's ownership and mode for the folder it mounts.
RUN useradd --system --uid 10001 --create-home library \
    && mkdir -p /cache && chown library /cache && chmod 1777 /cache
COPY --from=service /service/target/java-library.jar /app/java-library.jar

# `convert-tokens <folder>`: run once on a copy of a server's token store, with
# no network, as the store's owner, for example
#   docker run --rm --network none --user "$(id -u)" -v <copy>:/store \
#     --entrypoint convert-tokens <image> /store
# It writes <token>.json beside each <token>.bin and prints the counts and each
# failure's token and exception class, no content. A large store may want a
# larger heap: -e JAVA_TOOL_OPTIONS=-Xmx4g. Taken from the stage that checked it.
COPY --from=convert-tokens-check /app/convert-tokens /app/convert-tokens
COPY --from=convert-tokens-check /usr/local/bin/convert-tokens /usr/local/bin/convert-tokens

USER library
EXPOSE 4360
ENTRYPOINT ["java", "-jar", "/app/java-library.jar"]
