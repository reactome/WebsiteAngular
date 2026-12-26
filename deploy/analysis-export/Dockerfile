# The analysis exporter (spec 040 T007, research R7): what analysis-core
# computes from a release's analysis.bin, through analysis-core's own classes.
# Its `dump` mode (Dump.java) prints the n, p and k of each analysis, pathway
# and resource, each pathway's routes and llp flags, and each species'
# identifiers, for the replay harness (tools/analysis-gateway/replay) to be
# checked against.
#
# analysis-core, and the -SNAPSHOT parent and graph-core it is built on, are
# built here from source at the commits given as build arguments, as
# deploy/analysis/Dockerfile builds them (deploy/java/PINS.md): a snapshot
# repository can republish a -SNAPSHOT under the same version. The defaults
# are the commits that wrote release 99's analysis.bin. The build runs the
# exporter's tests, dump's n counted by hand among them.
#
# Run with no network, the release's file mounted read-only:
#   docker run --rm --network none --memory 4g -e JAVA_TOOL_OPTIONS=-Xmx3g \
#     -v <analysis.bin>:/data/analysis.bin:ro -v <in>:/in:ro -v <out>:/out \
#     analysis-export --data /data/analysis.bin --out /out --cases /in/cases.tsv \
#     --routes --identifiers human=48887,mouse=48892
#
# Its `flat` mode (Flat.java, spec 040 T027) writes the flat data file the
# Node AnalysisService reads (contracts/data-file.md), analysis_v<release>.flat
# in the folder given, or refuses to (exit 1) when a check fails:
#   docker run --rm --network none --memory 4g -e JAVA_TOOL_OPTIONS=-Xmx3g \
#     -v <analysis.bin>:/data/analysis.bin:ro -v <out>:/out \
#     analysis-export flat --data /data/analysis.bin --out /out
#
# Built only on a server and in CI, and never pushed to a registry: it carries
# analysis-core and graph-core, whose sources at these commits declare no
# licence.

ARG REACTOME_PARENT_COMMIT=d93ad5a417724647f04810b476f6c2705a0e3aec
ARG GRAPH_CORE_COMMIT=62aef35d7a89403b8a8800dc004d8de62f847aee
ARG ANALYSIS_CORE_COMMIT=74e3ffe3365a4f739ebb5e68177d96a3d735e36c

FROM maven:3.9.6-eclipse-temurin-11 AS build
ARG REACTOME_PARENT_COMMIT
ARG GRAPH_CORE_COMMIT
ARG ANALYSIS_CORE_COMMIT

# Waits out Maven Central's 429s, as deploy/analysis/Dockerfile does;
# --no-snapshot-updates: a -SNAPSHOT installed here is never replaced by one a
# repository serves under the same version.
ENV MAVEN_ARGS="-B -q --no-snapshot-updates -Daether.connector.http.retryHandler.count=6 -Daether.connector.http.retryHandler.interval=10000"

WORKDIR /src
# Each repository at its commit, from GitHub's archive of it, its commit
# recorded from the archive itself (deploy/analysis/Dockerfile).
RUN set -eu; \
    fetch() { \
      curl -fsSL --retry 3 "https://codeload.github.com/reactome/$1/tar.gz/$2" -o "$1.tar.gz"; \
      commit=$(gzip -dc "$1.tar.gz" | git get-tar-commit-id); \
      printf '%s=%s\n' "$1" "$commit" >> COMMITS; \
      mkdir "$1"; \
      tar -xzf "$1.tar.gz" -C "$1" --strip-components=1; \
      rm "$1.tar.gz"; \
    }; \
    fetch reactome-parent "$REACTOME_PARENT_COMMIT"; \
    fetch graph-core "$GRAPH_CORE_COMMIT"; \
    fetch analysis-core "$ANALYSIS_CORE_COMMIT"; \
    cat COMMITS

# In dependency order, each a layer of its own, tests skipped as
# deploy/analysis/Dockerfile skips them (graph-core's need a graph and a
# -SNAPSHOT only EBI's repository serves). EBI's repository cuts downloads
# short, which Maven does not retry: each step is tried again, keeping what it
# has.
RUN mvn -f reactome-parent/boms/pom.xml install \
    && mvn -f reactome-parent/parents/reactome-parent/pom.xml install
RUN for try in 1 2 3 4 5 6; do \
      mvn -f graph-core/pom.xml install -Dmaven.test.skip=true -Dreactome.reactome-base.version=2.0.0 \
        && exit 0; \
      sleep 20; \
    done; exit 1
RUN for try in 1 2 3 4 5 6; do \
      mvn -f analysis-core/pom.xml install -DskipTests && exit 0; sleep 20; \
    done; exit 1

# The exporter, its tests run, and the jars it runs with. Its only snapshots
# are the two built above, each the very jar installed here: byte for byte the
# installed jar, and no timestamped copy beside it, which is what a snapshot
# resolved from a repository leaves (as deploy/analysis/Dockerfile checks, each
# folder searched made to exist first, timestamped .jar files alone).
COPY deploy/analysis-export/pom.xml analysis-export/pom.xml
COPY deploy/analysis-export/src analysis-export/src
RUN for try in 1 2 3 4 5 6; do \
      mvn -f analysis-export/pom.xml package dependency:copy-dependencies \
        -DincludeScope=runtime -DoutputDirectory=target/lib && exit 0; \
      sleep 20; \
    done; exit 1
RUN set -eu; \
    lib=analysis-export/target/lib; \
    [ "$(ls $lib | grep SNAPSHOT | tr '\n' ' ')" = "analysis-core-3.6.0-SNAPSHOT.jar graph-core-3.0.0-SNAPSHOT.jar " ]; \
    m2=/root/.m2/repository/org/reactome/server; \
    cmp $lib/graph-core-3.0.0-SNAPSHOT.jar $m2/graph/graph-core/3.0.0-SNAPSHOT/graph-core-3.0.0-SNAPSHOT.jar; \
    cmp $lib/analysis-core-3.6.0-SNAPSHOT.jar $m2/tools/analysis-core/3.6.0-SNAPSHOT/analysis-core-3.6.0-SNAPSHOT.jar; \
    for dir in $m2/graph/graph-core/3.0.0-SNAPSHOT $m2/tools/analysis-core/3.6.0-SNAPSHOT; do \
      [ -d "$dir" ] || { echo "$dir: not installed here" >&2; exit 1; }; \
    done; \
    if find $m2/graph/graph-core/3.0.0-SNAPSHOT $m2/tools/analysis-core/3.6.0-SNAPSHOT \
      -regextype posix-extended -regex '.*-[0-9]{8}\.[0-9]{6}-[0-9]+\.jar' | grep .; then \
      echo 'a snapshot above was resolved from a repository' >&2; exit 1; \
    fi; \
    mkdir /export; \
    cp -r $lib /export/lib; \
    cp analysis-export/target/analysis-export-0.1.0.jar /export/analysis-export.jar; \
    cp COMMITS /export/COMMITS

FROM eclipse-temurin:11-jre
ARG REACTOME_PARENT_COMMIT
ARG GRAPH_CORE_COMMIT
ARG ANALYSIS_CORE_COMMIT

LABEL org.reactome.analysis.reactome-parent=$REACTOME_PARENT_COMMIT \
      org.reactome.analysis.graph-core=$GRAPH_CORE_COMMIT \
      org.reactome.analysis.analysis-core=$ANALYSIS_CORE_COMMIT

COPY --from=build /export /export
# The flat file's header names the analysis-core it was read with.
ENV ANALYSIS_CORE_COMMIT=$ANALYSIS_CORE_COMMIT
USER nobody
ENTRYPOINT ["java", "-cp", "/export/analysis-export.jar:/export/lib/*", "org.reactome.server.analysis.core.data.Dump"]
