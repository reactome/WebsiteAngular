# The Node AnalysisService (spec 040 Story 3, T029): the release's flat data
# file (contracts/data-file.md) in memory, answering the AnalysisService's
# operations as Java does. node:24, as content-node, whose layers it shares.
FROM node:24

WORKDIR /analysis-node

# Only what the service imports, from the image's own lockfile: express and
# the core's p-value (stdlib's betainc, spec 040 T032, research R5), and every
# package they need, each at the version, address and integrity the root
# lockfile holds. tools/analysis-image/image-lock.ts writes both files from
# the root's, and its spec fails when they fall behind it. Nothing installed
# runs a script.
COPY deploy/analysis-node/package.json deploy/analysis-node/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force

# The service and its core (tools/analysis-node/boundaries.spec.ts holds that
# nothing it imports lies outside what is copied here).
COPY tools/analysis-node/ ./tools/analysis-node/
# Java's text and number helpers, at the same place: the core's parser and
# mapping take them (spec 040 T025, T030, T031), and body.ts the JDK's UTF-8
# decoder. The boundaries spec holds what they import and read to the image.
COPY tools/java-compat/ ./tools/java-compat/
# The nearest package.json tells Node a .ts module is a module (spec 013).
COPY tools/package.json ./tools/package.json

# Loopback of whatever network namespace it lands in: with `network_mode:
# host` in compose, the host's, where only its gateway reaches it.
ENV ANALYSIS_NODE_HOST=127.0.0.1
ENV ANALYSIS_NODE_PORT=4385
# The data file, mounted read-only by compose; the release is compose's to give.
ENV ANALYSIS_DATA_FILE=/data/analysis.flat
# The results folder (spec 040 T033), the service's to write: a named volume in
# compose, which takes this folder's owner when first mounted. compose names
# it (ANALYSIS_RESULTS_FOLDER); the service has no default on purpose.
RUN mkdir /tokens && chown node:node /tokens
ENV NODE_ENV=production
# The zone a token's name is dated in and its 7 days counted in
# (tools/java-compat/analysis-token.ts): the Java AnalysisService's, whose
# image (deploy/analysis/Dockerfile) sets TZ=UTC, so a token it minted is read
# here as it dated it. UTC is also Node's zone with no TZ at all.
ENV TZ=UTC

USER node
CMD ["node", "tools/analysis-node/server.ts"]
