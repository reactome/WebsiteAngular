#!/bin/bash
# The AnalysisService's start (deploy/analysis), after the graph's settings
# have been read from the credentials file (deploy/pdf-export/entrypoint.sh,
# which runs this): those settings handed to the service under the names its
# properties read, then Tomcat in the foreground.
#
# Spring reads an environment variable in place of the property it names
# (SPRING_NEO4J_URI for spring.neo4j.uri), over the WAR's own properties. Only
# the service's process gets them: the NEO4J_* names are removed first.
set -euo pipefail

if [ -z "${NEO4J_USER:-}" ] || [ -z "${NEO4J_PASSWORD:-}" ]; then
  echo 'analysis: NEO4J_USER and NEO4J_PASSWORD not set (from the file PDF_EXPORT_ENV_FILE names, or the environment); not starting' >&2
  exit 1
fi
export SPRING_NEO4J_URI=${NEO4J_URI:-bolt://127.0.0.1:7687}
export SPRING_NEO4J_AUTHENTICATION_USERNAME=$NEO4J_USER
export SPRING_NEO4J_AUTHENTICATION_PASSWORD=$NEO4J_PASSWORD
export SPRING_DATA_NEO4J_DATABASE=${NEO4J_DATABASE:-graph.db}
unset NEO4J_URI NEO4J_USER NEO4J_PASSWORD NEO4J_DATABASE

# The port server.xml's connector reads, and the JVM's settings (heap,
# collector) as the container is given them.
export CATALINA_OPTS="-Danalysis.port=${ANALYSIS_PORT:?ANALYSIS_PORT must be set} ${ANALYSIS_JAVA_OPTS:-}"
exec catalina.sh run
