# The Node AnalysisService (spec 040 Story 3, T029): the release's flat data
# file (contracts/data-file.md) in memory, answering the AnalysisService's
# operations as Java does. node:24, as content-node, whose layers it shares.
FROM node:24

WORKDIR /analysis-node

# Only what the service imports, at the version the root lockfile resolved and
# the repository tests (as deploy/content-node/Dockerfile installs its own):
# each must be a dependency of the root package.json. Its own dependencies
# still resolve at build time, within its ranges. stdlib's betainc is the
# core's p-value (spec 040 T032, research R5); nothing installed runs a script.
COPY package.json ./root-package.json
COPY package-lock.json ./root-lock.json
RUN node -e " \
      const root = require('./root-package.json'); \
      const lock = require('./root-lock.json'); \
      const dependencies = {}; \
      for (const name of ['express', '@stdlib/math-base-special-betainc']) { \
        if (!(root.dependencies ?? {})[name]) \
          throw new Error(name + ' is not a dependency of the root package'); \
        const locked = (lock.packages ?? {})['node_modules/' + name]; \
        if (!locked?.version) throw new Error(name + ' is not in the root lockfile'); \
        dependencies[name] = locked.version; \
      } \
      require('node:fs').writeFileSync('package.json', JSON.stringify({ \
        name: 'reactome-analysis-node', private: true, dependencies \
      }, null, 2)); \
    " \
    && npm install --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force \
    && rm root-package.json root-lock.json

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
ENV NODE_ENV=production

USER node
CMD ["node", "tools/analysis-node/server.ts"]
