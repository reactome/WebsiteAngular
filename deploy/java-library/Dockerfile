# Spec 010's library service, started here with SBML (spec 015 T063) and
# BioPAX Level 3 (T069): sbml-exporter's and BioPAX3Exporter's libraries behind
# loopback endpoints, which node calls.
#
# Every Reactome library is built from the commit deploy/java/PINS.md records,
# never taken from a published snapshot: a snapshot can be republished under the
# same version, and the shared parent POM already was once. When a library is
# published at a fixed version, its build goes and the pom names it.
#
# Built only on the beta host and in CI, and never pushed to a registry: the
# libraries have no licence yet (spec 015 research R10).

FROM maven:3.9.6-eclipse-temurin-17 AS libraries

# deploy/java/PINS.md, row for row. pins.spec.ts checks the two agree.
ARG REACTOME_PARENT_COMMIT=d93ad5a417724647f04810b476f6c2705a0e3aec
ARG GRAPH_CORE_COMMIT=62aef35d7a89403b8a8800dc004d8de62f847aee
ARG SBML_EXPORTER_COMMIT=172869d9b4550085af8bfe371136815e7cb3e97f
ARG BIOPAX3_EXPORTER_COMMIT=64c716a7f37081b42c1cf7b30bdebbf55ff580e2

WORKDIR /build

# Each repository's tree at its commit, from GitHub's archive of it: no git, and
# nothing but that commit.
RUN set -eu; \
    fetch() { \
      mkdir "$1" && curl -fsSL "https://codeload.github.com/reactome/$1/tar.gz/$2" \
        | tar -xz -C "$1" --strip-components=1; \
    }; \
    fetch reactome-parent "$REACTOME_PARENT_COMMIT"; \
    fetch graph-core "$GRAPH_CORE_COMMIT"; \
    fetch sbml-exporter "$SBML_EXPORTER_COMMIT"; \
    fetch BioPAX3Exporter "$BIOPAX3_EXPORTER_COMMIT"

# -nsu: a snapshot installed here is never replaced by a repository's.
#
# graph-core's tests are not built (nor run: they need a graph): their one
# dependency of their own, reactome-base, is a private repository, published only
# as a snapshot on EBI's Nexus, whose old address no longer serves it reliably
# (until Reactome's jars are on Maven Central). graph-core's pom
# names it at test scope only, so it was never on the classpath graph-core's own
# classes compile against, nor in the service's jar. The build drops it from that
# pom, and checks it did, and removes the tests' sources: the AspectJ plugin
# compiles them even under maven.test.skip.
RUN set -eu; \
    cd /build/reactome-parent/boms && mvn -B -q -nsu install -N; \
    cd /build/reactome-parent/boms/reactome-bom && mvn -B -q -nsu install; \
    cd /build/reactome-parent/parents/reactome-parent && mvn -B -q -nsu install; \
    cd /build/graph-core; \
    rm -r src/test; \
    perl -0pi -e 's|\s*<dependency>\s*<groupId>org\.reactome\.base</groupId>.*?</dependency>||s' pom.xml; \
    if grep -q reactome-base pom.xml; then echo 'graph-core: reactome-base not dropped' >&2; exit 1; fi; \
    mvn -B -q -nsu install -Dmaven.test.skip=true; \
    cd /build/sbml-exporter && mvn -B -q -nsu install -pl lib -am -DskipTests; \
    cd /build/BioPAX3Exporter && mvn -B -q -nsu install -pl lib -am -DskipTests

FROM libraries AS service

ARG REACTOME_PARENT_COMMIT=d93ad5a417724647f04810b476f6c2705a0e3aec
ARG GRAPH_CORE_COMMIT=62aef35d7a89403b8a8800dc004d8de62f847aee
ARG SBML_EXPORTER_COMMIT=172869d9b4550085af8bfe371136815e7cb3e97f
ARG BIOPAX3_EXPORTER_COMMIT=64c716a7f37081b42c1cf7b30bdebbf55ff580e2

WORKDIR /service
COPY deploy/java-library/pom.xml ./
COPY deploy/java-library/src ./src
# The commits the health endpoint reports.
RUN printf 'reactome-parent=%s\ngraph-core=%s\nsbml-exporter=%s\nBioPAX3Exporter=%s\n' \
      "$REACTOME_PARENT_COMMIT" "$GRAPH_CORE_COMMIT" "$SBML_EXPORTER_COMMIT" "$BIOPAX3_EXPORTER_COMMIT" \
      > src/main/resources/pins.properties
RUN mvn -B -q -nsu package

# The jar must carry the libraries built above, not a repository's copies of
# their versions: compare their bytes. And the BioPAX library's Kotlin and
# Paxtools at its own versions, alone: Spring Boot's dependency management
# would give Kotlin's standard library as 1.6.21 (the pom holds it).
RUN set -eu; \
    mkdir /check && cd /check && jar -xf /service/target/java-library.jar BOOT-INF/lib; \
    cmp BOOT-INF/lib/graph-core-3.0.0-SNAPSHOT.jar /build/graph-core/target/graph-core.jar; \
    cmp BOOT-INF/lib/sbml-exporter-lib-3.0.0-SNAPSHOT.jar /build/sbml-exporter/lib/target/sbml-exporter-lib-3.0.0-SNAPSHOT.jar; \
    cmp BOOT-INF/lib/biopax3-exporter-lib-0.0.1-SNAPSHOT.jar /build/BioPAX3Exporter/lib/target/biopax3-exporter-lib-0.0.1-SNAPSHOT.jar; \
    kotlin=$(sed -n 's|.*<kotlin.version>\(.*\)</kotlin.version>.*|\1|p' /build/BioPAX3Exporter/pom.xml); \
    paxtools=$(sed -n 's|.*<paxtools.version>\(.*\)</paxtools.version>.*|\1|p' /build/BioPAX3Exporter/pom.xml); \
    [ "$(ls BOOT-INF/lib | grep '^kotlin-stdlib-[0-9]')" = "kotlin-stdlib-$kotlin.jar" ]; \
    [ "$(ls BOOT-INF/lib | grep '^paxtools-core-')" = "paxtools-core-$paxtools.jar" ]

# The custom interactors' token conversion (spec 033 T017), a second entry point:
# interactor-core's model classes, copied in, with Kryo and the radix tree from
# Maven Central at the versions the Java ContentService ships (PINS.md). Its
# tests run here, and write the store the image's own check converts below.
FROM maven:3.9.6-eclipse-temurin-17 AS convert-tokens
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
