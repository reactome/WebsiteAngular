# The site itself, in production form (specs/032 T007, research R2): the build
# beta serves, and serve-prod.js to serve it, so a host needs no Node of its own.
#
# Built in CI and published (specs/032 R1). A host with little free memory --
# the release server -- pulls it rather than building it: the Angular build is
# the one step here that needs several gigabytes.
#
#     docker build -f deploy/site/Dockerfile -t site .
#     docker run --network host -e SITE_PROFILE=release site
#
# One image for every deployment that serves itself: the build is beta's, and a
# host that is not beta names its own row with SITE_PROFILE (serve-prod.js).

FROM node:24 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# What `npm run build:beta` does, as beta's deploy builds it: the two libraries
# the site imports from dist/, the site-page search index and the compiled CMS
# content (both generated and gitignored -- without them the site has no page
# search and no content), the site, and the embeddable diagram. The diagram's
# code takes its chunks, pictures and data from whichever host serves it (spec
# 009, T043), so beta's build of it serves the release server too.
RUN npm run build:libs \
    && npm run generate:indices \
    && npm run stage:content \
    && npx ng build reactome --configuration production,beta \
    && npx ng build reactome-diagram-element --configuration beta

FROM node:24-slim
WORKDIR /site
# serve-prod.js and the modules it loads need three packages at run time: the
# contact form sends through Amazon SES's SDK, as the image has no sendmail
# (specs/032 T031). Not the whole dependency tree: that is Angular and its
# build, none of which runs here. Installed from the repository's lockfile,
# every package at the version and integrity it records: the three, and what
# each needs, found as Node finds a module (nested first, then each folder
# above), copied into a lockfile of their own. And no package's install
# scripts run.
COPY package.json ./root-package.json
COPY package-lock.json ./root-package-lock.json
RUN node -e " \
      const fs = require('node:fs'); \
      const root = require('./root-package.json'); \
      const { packages } = require('./root-package-lock.json'); \
      const needed = ['express', 'http-proxy-middleware', '@aws-sdk/client-sesv2']; \
      const dependencies = {}; \
      for (const name of needed) { \
        const version = (root.dependencies ?? {})[name]; \
        if (!version) throw new Error(name + ' is not a dependency of the root package'); \
        dependencies[name] = version; \
      } \
      const locked = { '': { name: 'reactome-site', dependencies } }; \
      const visit = (from, name, optional) => { \
        for (let base = from; ; base = base.includes('/node_modules/') ? base.slice(0, base.lastIndexOf('/node_modules/')) : '') { \
          const at = (base ? base + '/' : '') + 'node_modules/' + name; \
          const entry = packages[at]; \
          if (entry) { \
            if (locked[at]) return; \
            const { dev, devOptional, peer, ...kept } = entry; \
            locked[at] = kept; \
            for (const next of Object.keys({ ...entry.dependencies, ...entry.peerDependencies })) visit(at, next, Boolean(entry.peerDependencies?.[next])); \
            for (const next of Object.keys(entry.optionalDependencies ?? {})) visit(at, next, true); \
            return; \
          } \
          if (!base) { if (optional) return; throw new Error(name + ', needed by ' + (from || 'the site') + ', is not in the lockfile'); } \
        } \
      }; \
      for (const name of needed) visit('', name, false); \
      fs.writeFileSync('package.json', JSON.stringify({ name: 'reactome-site', private: true, dependencies }, null, 2)); \
      fs.writeFileSync('package-lock.json', JSON.stringify({ name: 'reactome-site', lockfileVersion: 3, requires: true, packages: locked }, null, 2)); \
    " \
    && npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force \
    && rm root-package.json root-package-lock.json
# Laid out as in the repository: serve-prod.js finds proxy.conf.js four levels
# above itself.
COPY proxy.conf.js ./
COPY projects/website-angular/src/scripts/serve-prod.js \
     projects/website-angular/src/scripts/search-answer-proxy.js \
     projects/website-angular/src/scripts/contact-route.js \
     projects/website-angular/src/scripts/human-gate.js \
     ./projects/website-angular/src/scripts/
# The pages sitemap's module (specs/038 T022) and the pages' head (T016, T017),
# TypeScript that Node runs with its types stripped, the package file that
# makes them modules, and what the head imports from the site: its words and
# its structured data (T019). The head's other import, the API contract, is of
# types alone, which Node strips. image-files.spec.ts walks what the server
# loads and fails on a file missing here.
COPY tools/package.json ./tools/
COPY tools/site-head/sitemap.ts tools/site-head/head.ts ./tools/site-head/
COPY projects/website-angular/src/utils/site-text.ts \
     projects/website-angular/src/utils/structured-data.ts \
     ./projects/website-angular/src/utils/
COPY --from=build /app/dist/reactome/browser ./dist/reactome/browser
COPY --from=build /app/dist/reactome-diagram/browser ./dist/reactome-diagram/browser
USER node
ENV NODE_ENV=production \
    HOST=127.0.0.1 \
    PORT=4200
EXPOSE 4200
# /health answers whether or not the services behind it are up (it reports
# them), so this says only that the site is serving -- which is the question.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4200) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "projects/website-angular/src/scripts/serve-prod.js"]
