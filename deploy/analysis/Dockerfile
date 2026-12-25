# Today's Java AnalysisService (spec 040 T005a, spec 010 T036), built from
# source at the commits given as build arguments: analysis-service and
# analysis-core, with the analysis-report, graph-core and reactome-parent
# commits they are built on. Each is a -SNAPSHOT, which a snapshot repository
# can republish under the same version (spec 010 research R1), so each is built
# here from its commit and none is resolved from a repository.
#
# The defaults are the commits that reproduce what is deployed today
# (deploy/java/PINS.md, spec 040 research R4). The image's labels name the
# commits it was built from, read from what was fetched, not from the
# arguments; deploy/analysis/check.sh holds the two together.
#
# The WAR runs inside Tomcat, as the service needs (its controllers, pages and
# servlets are registered for a servlet container), on JDK 11 as built. Its
# JVM settings (heap, collector) are the container's ANALYSIS_JAVA_OPTS, given
# at run time; so are its data, its folders and the graph's credentials.
#
# Built only on a server and in CI, and never pushed to a registry.

ARG REACTOME_PARENT_COMMIT=d93ad5a417724647f04810b476f6c2705a0e3aec
ARG GRAPH_CORE_COMMIT=62aef35d7a89403b8a8800dc004d8de62f847aee
ARG ANALYSIS_CORE_COMMIT=74e3ffe3365a4f739ebb5e68177d96a3d735e36c
ARG ANALYSIS_REPORT_COMMIT=67062e702b4e83092738f2f108b216ac975fb58f
ARG ANALYSIS_SERVICE_COMMIT=9b147e1034bc150ef539f4c1c52feee481c44af9

FROM maven:3.9.6-eclipse-temurin-11 AS build
ARG REACTOME_PARENT_COMMIT
ARG GRAPH_CORE_COMMIT
ARG ANALYSIS_CORE_COMMIT
ARG ANALYSIS_REPORT_COMMIT
ARG ANALYSIS_SERVICE_COMMIT

# Waits out Maven Central's 429s, as deploy/java-library/Dockerfile does.
# --no-snapshot-updates: a -SNAPSHOT installed here is never replaced by one a
# repository serves under the same version. The WAR's check below proves none
# came from elsewhere.
ENV MAVEN_ARGS="-B -q --no-snapshot-updates -Daether.connector.http.retryHandler.count=6 -Daether.connector.http.retryHandler.interval=10000"

WORKDIR /src
# Each repository at its commit, from GitHub's archive of it. COMMITS records
# the commit the archive holds, read from the archive itself (git writes it in
# the tar header), not the argument: an argument that names a branch or a short
# commit is recorded as the full commit GitHub served.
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
    fetch analysis-report "$ANALYSIS_REPORT_COMMIT"; \
    fetch analysis-service "$ANALYSIS_SERVICE_COMMIT"; \
    cat COMMITS

# In dependency order, tests skipped as spec 010 research R1 built them (graph
# core's need a graph), each a layer of its own, so a failed download repeats
# only its own step. The parent's BOMs first, then the parent that imports them.
RUN mvn -f reactome-parent/boms/pom.xml install \
    && mvn -f reactome-parent/parents/reactome-parent/pom.xml install
# graph-core's tests are not compiled either: they alone need reactome-base,
# a test dependency the parent's BOM names as a -SNAPSHOT that only EBI's
# snapshot repository serves, and that one cuts the download short. Its
# release on Maven Central stands in for resolving it; it is never compiled
# against, and no test dependency reaches the jar (the WAR's check below).
RUN mvn -f graph-core/pom.xml install -Dmaven.test.skip=true -Dreactome.reactome-base.version=2.0.0
RUN mvn -f analysis-core/pom.xml install -DskipTests
# Their exporters (diagram-exporter, fireworks-exporter, diagram-reader) are
# releases EBI's repository alone serves, and it often cuts a download short,
# which Maven does not retry: each step is tried again, keeping what it has.
RUN for try in 1 2 3 4 5 6; do \
      mvn -f analysis-report/pom.xml install -DskipTests && exit 0; sleep 20; \
    done; exit 1
# One placeholder is filled here: the log folder in the WAR's logback.xml,
# which logback reads before anything at run time can name it. Tomcat's own
# logs folder, the same in every container.
RUN for try in 1 2 3 4 5 6; do \
      mvn -f analysis-service/pom.xml package -DskipTests -Danalysis.log.folder=/usr/local/tomcat/logs \
        && exit 0; \
      sleep 20; \
    done; exit 1

# The WAR, unpacked as Tomcat would unpack it, less Aspose.Slides: only
# diagram-exporter's PPTX path uses it, which the service never calls, and no
# licence for it is loaded (spec 010 research R8). Its only snapshots must be
# the three built above, each the very jar installed here: byte for byte the
# installed jar, and no timestamped copy beside it, which is what a snapshot
# resolved from a repository leaves (a timestamped .jar: the guard looks for
# jars alone). Each folder it searches must exist first: a find of a missing
# one prints nothing, and would pass.
RUN set -eu; \
    mkdir /webapp; \
    cd /webapp; \
    jar -xf /src/analysis-service/target/AnalysisService.war; \
    rm WEB-INF/lib/aspose-slides-*.jar; \
    sed -i '/aspose-slides-/d' WEB-INF/classpath.idx; \
    [ "$(ls WEB-INF/lib | grep SNAPSHOT | tr '\n' ' ')" = "analysis-core-3.6.0-SNAPSHOT.jar analysis-report-1.4.0-SNAPSHOT.jar graph-core-3.0.0-SNAPSHOT.jar " ]; \
    m2=/root/.m2/repository/org/reactome/server; \
    cmp WEB-INF/lib/graph-core-3.0.0-SNAPSHOT.jar $m2/graph/graph-core/3.0.0-SNAPSHOT/graph-core-3.0.0-SNAPSHOT.jar; \
    cmp WEB-INF/lib/analysis-core-3.6.0-SNAPSHOT.jar $m2/tools/analysis-core/3.6.0-SNAPSHOT/analysis-core-3.6.0-SNAPSHOT.jar; \
    cmp WEB-INF/lib/analysis-report-1.4.0-SNAPSHOT.jar $m2/tools/analysis-report/1.4.0-SNAPSHOT/analysis-report-1.4.0-SNAPSHOT.jar; \
    for dir in $m2/graph/graph-core/3.0.0-SNAPSHOT $m2/tools/analysis-core/3.6.0-SNAPSHOT $m2/tools/analysis-report/1.4.0-SNAPSHOT; do \
      [ -d "$dir" ] || { echo "$dir: not installed here" >&2; exit 1; }; \
    done; \
    if find $m2/graph/graph-core/3.0.0-SNAPSHOT $m2/tools/analysis-core/3.6.0-SNAPSHOT $m2/tools/analysis-report/1.4.0-SNAPSHOT \
      -regextype posix-extended -regex '.*-[0-9]{8}\.[0-9]{6}-[0-9]+\.jar' | grep .; then \
      echo 'a snapshot above was resolved from a repository' >&2; exit 1; \
    fi; \
    if ls WEB-INF/lib | grep -i aspose; then echo 'Aspose.Slides is still in the WAR' >&2; exit 1; fi

FROM tomcat:9.0.113-jre11-temurin-noble
ARG REACTOME_PARENT_COMMIT
ARG GRAPH_CORE_COMMIT
ARG ANALYSIS_CORE_COMMIT
ARG ANALYSIS_REPORT_COMMIT
ARG ANALYSIS_SERVICE_COMMIT

LABEL org.reactome.analysis.reactome-parent=$REACTOME_PARENT_COMMIT \
      org.reactome.analysis.graph-core=$GRAPH_CORE_COMMIT \
      org.reactome.analysis.analysis-core=$ANALYSIS_CORE_COMMIT \
      org.reactome.analysis.analysis-report=$ANALYSIS_REPORT_COMMIT \
      org.reactome.analysis.analysis-service=$ANALYSIS_SERVICE_COMMIT

# Tomcat's own webapps (the manager, the examples) are not served; the
# service is the only one, at /AnalysisService. Its server.xml listens on
# loopback alone, with no shutdown port and no AJP.
RUN rm -rf /usr/local/tomcat/webapps/* /usr/local/tomcat/webapps.dist
COPY deploy/analysis/server.xml /usr/local/tomcat/conf/server.xml
COPY --from=build /webapp /usr/local/tomcat/webapps/AnalysisService
COPY --from=build /src/COMMITS /usr/local/tomcat/COMMITS
COPY deploy/pdf-export/entrypoint.sh /usr/local/bin/graph-settings
COPY deploy/analysis/start.sh /usr/local/bin/analysis-start

# compose runs the service as the owner of the graph's credentials file
# (0600), not as a user of the image, so what Tomcat writes is writable by any
# user, as /tmp is: its logs, work and temp folders, its per-host
# configuration folder (Tomcat makes it at start), and the pages the
# service's header fetcher would write. /tokens is the analysis results' named
# volume, which starts with the image's ownership and mode.
RUN set -eu; \
    mkdir -p /tokens /export; \
    chmod 1777 /tokens /export /usr/local/tomcat/logs /usr/local/tomcat/temp; \
    mkdir -p /usr/local/tomcat/work /usr/local/tomcat/conf/Catalina/localhost; \
    chmod 1777 /usr/local/tomcat/work /usr/local/tomcat/conf/Catalina/localhost \
      /usr/local/tomcat/webapps/AnalysisService/WEB-INF/pages

# The service's settings that are the same on every host. The header fetcher
# (HeaderFooterCacher) asks template.server for the site's page every 15
# minutes, for the service's own HTML pages, and each report PDF is counted
# by a call to report.url's usage service (its default is the host's own
# Tomcat): here both ask nothing that answers. No start-up mail. The rest fill the placeholders the WAR's
# properties keep for values a Maven profile once baked in (research R1):
# mail is never sent, and the graph's queries are logged only as warnings.
ENV TEMPLATE_SERVER=http://127.0.0.1:9 \
    REPORT_URL=http://127.0.0.1:9 \
    STARTUP_NOTIFICATION=false \
    STARTUP_NOTIFICATION_FROM= \
    STARTUP_NOTIFICATION_TO= \
    SPRING_MAIL_HOST=127.0.0.1 \
    SPRING_MAIL_PORT=25 \
    SPRING_MAIL_USERNAME= \
    SPRING_MAIL_PASSWORD= \
    SPRING_MAIL_PROPERTIES_MAIL_SMTP_AUTH=false \
    LOGGING_LEVEL_ORG_SPRINGFRAMEWORK_DATA_NEO4J_CYPHER=WARN \
    LOGGING_LEVEL_ORG_SPRINGFRAMEWORK_DATA_NEO4J_REPOSITORY=WARN \
    LOGGING_LEVEL_ORG_SPRINGFRAMEWORK_DATA_NEO4J_CORE_MAPPING=WARN \
    TZ=UTC

# A user with no rights here: compose runs it as the credentials file's owner.
USER nobody
ENTRYPOINT ["/usr/local/bin/graph-settings", "/usr/local/bin/analysis-start"]
