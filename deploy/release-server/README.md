# Running the stack on a server with its own graph database

How a server like the release server (`release.reactome.org`) runs this repository's
stack from `main`: the site and the newer services in containers, Tomcat and Solr on the
host, the host's own graph database, and this stack's nginx on the public ports. The
decisions, requirements and the reasons are in
[`specs/032-release-server`](../../specs/032-release-server/spec.md); this is the how.
reactome.org runs the same stack, at a release's tag and with the stack's own graph
database container: §9 says how it differs.

Everything below in angle brackets is the server's, and stays on the server: host names
beyond the public release address, paths, ports of its other services, sizes and
credentials never go into this repository.

## What runs where

| Part                                                   | Where                       | From                                            |
| ------------------------------------------------------ | --------------------------- | ----------------------------------------------- |
| the site (`serve-prod.js`)                             | container, loopback `:4200` | the published `site` image (`deploy/site`)      |
| content-node, render, analysis gateway, MCP            | containers                  | published images                                |
| nginx                                                  | container, ports 80 and 443 | the published `nginx-release` image             |
| java-library, pdf-export                               | containers                  | built on the server (never published, R1)       |
| Tomcat (AnalysisService; the ContentService until §11) | host                        | as today                                        |
| Solr, the graph database                               | host                        | as today; the stack's `graphdb` is not started  |
| the server's other sites, its build service            | host                        | as today; nginx reaches them through site-local |

The server never builds a published image: its override resets their `build:` and names
each at `${REGISTRY}` and `${IMAGE_TAG}`, a commit id (§1; on production a release's
tag, §9). An image missing from the
registry makes `docker compose pull` and `up` fail, and nothing is built in its place
under the registry's name; the fix is to publish it (spec 032 T009, T010), not to build
it here. The server builds only java-library and pdf-export. This needs Docker Compose
2.24 or later (`docker compose version`), for the override's `!reset`.

## 1. Settings, kept on the server

In the checkout's root, beside `docker-compose.yml`; both are gitignored, so a pull never
touches them:

**`.env`** — the keys are listed in
[`contracts/server-settings.md`](../../specs/032-release-server/contracts/server-settings.md).
A server like this one:

```sh
REGISTRY=<registry>
IMAGE_TAG=<full commit id of main>     # never `main`: one commit's images, never a mix
# No COMPOSE_PROFILES=graph: the host's own graph database serves.
NGINX_ENV=release
SITE_PROFILE=release
CONTENT_NODE_ENV_FILE=<path to the graph credentials file, mode 0600>
CONTENT_NODE_UID=<its owner's uid>
CONTENT_NODE_GID=<its owner's gid>
DIAGRAM_FILES_DIR=<the staged release's folder>/diagram
RELEASE_FILES_DIR=<the staged release's folder>
RENDER_FILES_DIR=<the folder holding the release folders>   # <it>/<release>/diagram/...
RENDER_CONCURRENCY=2
# RENDER_MEM_LIMIT=3g                 # raise with RENDER_CONCURRENCY, by measurement (§5)
# RENDER_CACHE_KEY=<a key not used before>   # only after replacing the licensed FoamTree
ANSWER_ENV_FILE=<the site's settings file, mode 0600>
CALLER_TOKEN_KEY_FILE=<the key the site signs its calls to the chat with>
LETSENCRYPT_DIR=/etc/letsencrypt
CERTBOT_WEBROOT=<a folder certbot writes challenges to>
NGINX_SITE_LOCAL=<the server's own nginx folder>
PSICQUIC_CACHE_DIR=<a folder outside the checkout, owned by CONTENT_NODE_UID>   # §10
# CUSTOM_INTERACTORS_DIR=<the converted token store>   # only at §10.2 step 5
# EXPRESSION_FILES_DIR=<the expression files' folder>  # unset: the Expression tab answers 503
```

The credentials file holds `NEO4J_URI` (the host's database, `bolt://127.0.0.1:7687`),
`NEO4J_DATABASE`, `NEO4J_USER` and `NEO4J_PASSWORD`, and Solr's core for the search,
`SOLR_URL` (an `http(s)` URL without credentials; `SOLR_USER` and `SOLR_PASSWORD` too
when Solr asks for them, both or neither), read literally, as on beta. Without
`SOLR_URL` every search answers 500; the deploy script's `stage` and `switch` fail on a
file without it (deploy/release/README.md §7).

The site's settings file (`ANSWER_ENV_FILE`) holds what beta's site service reads from
its own: the human check's keys, the identity secret (which the analysis gateway reads
too: without it no report is made), and the chat's addresses, set to this server's own
chat, never to another deployment's (unset, they name beta's). The gateway does not start
without the file. The contact form's settings are there too: `CONTACT_TO`, `CONTACT_FROM`
and `CONTACT_SES_REGION`. The site image has no `sendmail`, so the form sends through
Amazon SES's API in that region, signed by the instance's role (spec 032 T031): the role
needs both `ses:SendEmail` and `ses:SendRawEmail` (the form sends a raw message, which SES
authorizes as the latter), allowed for `CONTACT_FROM`'s address, and that address's domain must
be a verified SES identity in the region. Leave `CONTACT_TO` unset and the form says it
cannot send.

**`docker-compose.override.yml`** — as in
[`contracts/compose-override.md`](../../specs/032-release-server/contracts/compose-override.md):
the `app` service becomes the published site image, and every published service (`app`,
content-node, render, analysis-gateway, mcp, nginx) loses its `build:` and names its image
with `${REGISTRY:?…}` and `${IMAGE_TAG:?…}`, so a setting missing from `.env` stops
`docker compose` with its name rather than falling back to the base file's
`registry.invalid` and `main`. The render service also joins the host's network there
(`network_mode: host`, `RENDER_HOST=127.0.0.1`, `RENDER_PORT`, `RENDER_BASE` on the
site's loopback port, its own health check): the site image listens on the host's
loopback only, which a bridged container cannot reach, and without it every exported
figure (`/ContentService/exporter/diagram/<id>.svg`) answers 500. Check it once the stack
is up (§2):

```sh
docker compose config render | grep -E 'network_mode|RENDER_(HOST|PORT|BASE)'
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' \
  127.0.0.1:4400/ContentService/exporter/diagram/R-HSA-73857.svg   # 200 image/svg+xml
```

**The site-local folder** (`NGINX_SITE_LOCAL`): the server's own nginx configuration,
copied from [`deploy/nginx/site-local-examples`](../nginx/site-local-examples) and filled
in — the build service's path (`release/`), the other host names (top level), and
`download-release.map`, one line naming the release `/download/current/` goes to, and,
on a server with a FoamTree licence, `reacfoam/foamtree.js`, which the render service
reads too ([the examples' README](../nginx/site-local-examples/README.md#the-licensed-foamtree)).
The contract is
[`contracts/site-local-nginx.md`](../../specs/032-release-server/contracts/site-local-nginx.md).

Check before starting anything:

```sh
! docker compose config --services | grep -x graphdb &&
  config=$(docker compose config app content-node render analysis-gateway mcp nginx) &&
  ! printf '%s\n' "$config" | grep -E '^ +build:' &&
  ! printf '%s\n' "$config" | grep -E '^ +image:' | grep -vE ':([0-9a-f]{40}|Release[0-9]+)$' &&
  echo 'published images: pulled at a commit or a release, none built'
docker compose config app             # the site: SITE_PROFILE, NODE_ENV=production, no dev ports
```

The first command prints `graphdb` if it would start, any `build:` left on a published
service, and any published image whose tag is neither a full commit id nor a release's
tag (`Release` and its number, production's: §9), and then fails,
exiting non-zero; with `REGISTRY`, `IMAGE_TAG` or `NGINX_ENV` missing, `docker compose
config` itself refuses, naming it. Go on only once it prints its last line.

## 2. Before switching: everything behind nginx, with Apache still serving

The plan is to turn Apache off for good and serve through this stack's nginx from then
on. nginx takes ports 80 and 443, so it starts only once Apache stops (§8). Everything
behind it can be checked first, with no downtime:

```sh
docker compose pull &&
  docker compose build java-library pdf-export &&
  docker compose up -d --scale nginx=0
curl -s 127.0.0.1:4200/health                                  # the site: its bundle, its services
curl -s 127.0.0.1:4200/ | grep -c '__APP_ENV="release"'        # 1: the release deployment
curl -s 127.0.0.1:4400/ContentService/data/database/version    # the staged release
```

and the graph check (§3).

## 3. Checks

Through `https://release.reactome.org`, as
[`quickstart.md`](../../specs/032-release-server/quickstart.md) §3 lists them: the home page, a pathway, a search, an analysis, a download link, the
build service, the chat, the wiki, an unknown host name, and the database version.

The graph, through the content service (SC-003). The check is this repository's own
script, which needs Node 24 and its packages; the server has neither, by design, so it is
run from a checkout elsewhere, through a tunnel to the server's loopback port:

```sh
ssh -N -L 4400:127.0.0.1:4400 <the server> &      # on the machine with the checkout
node tools/release-check/endpoints.ts --base http://127.0.0.1:4400
# and, once beta serves the same release:
node tools/release-check/endpoints.ts --base http://127.0.0.1:4400 --compare https://beta.reactome.org
```

Each answer is checked for its status and a body, and against its shape where the
contract's description has one; the last line says how many were (`~` marks the rest).

The indexes the content service relies on, read back from the host's database by its
operator (read-only), before the check: `SHOW INDEXES` in `cypher-shell`; the index on
`DatabaseObject.stId` and `DatabaseObject.dbId` must be online.

## 4. The release's PDF job

pdf-export's figures step and book (its spec 001) run as the release's job, on this
server, against this stack:

| Setting              | Value                                    | Why                                                                                           |
| -------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------- |
| `RENDER_SERVICE`     | `http://127.0.0.1:4310`                  | the render service's loopback port                                                            |
| `CONTENT_SERVICE`    | `http://127.0.0.1:4400/ContentService`   | the content service directly: through nginx, its per-client limits would throttle a bulk run  |
| `RENDER_CONCURRENCY` | 2 to start; the job's `--parallel` alike | a figure costs 3.5–4.6 core-seconds and up to 1.9 GB at 8 at once (pdf-export spec 001, T005) |

Raise the concurrency only from the memory measured (below). The render service reads the
staged release's files from `RENDER_FILES_DIR`, so no figure is fetched from the download
site or production.

**The PDF job never runs while a release step has stopped Tomcat**: the analysis service
and the content routes still in Java would fail under it. One lock, shared by the steps
that stop Tomcat and by the PDF job, configured where the jobs are kept.

## 5. Memory

Measured on the server, not here (its sizes are the server's): `docker stats --no-stream`
every 5 s per container, the host's `free`, and Tomcat's and the graph database's resident
memory, at rest (after a crawl of 200 pages), during the figures step on 100 pathways, and
during one part of the book. For comparison, on beta: the stack without the graph about
2.4 GB, the render service up to 1.6 GB, the book about 6 GB.

## 6. Certificates without the old web server

`certbot renew` uses each certificate's stored authenticator. A certificate that renews
through the old web server begins failing, silently, the day that server stops. So each is
moved to another, once nginx is serving the challenge path (§8):

- **A name that reaches this server directly**: to `webroot`, in the folder nginx serves
  the challenge path from. `reconfigure` rewrites the stored authenticator and tests a
  renewal with it (certbot 2.3 or later):

  ```sh
  certbot reconfigure --cert-name <name> --webroot -w <CERTBOT_WEBROOT>
  ```

  Not `certonly ... --keep-until-expiring`: on a certificate not yet due it does nothing,
  and leaves the old authenticator stored. With an older certbot, renew once with
  `certbot certonly --webroot -w <CERTBOT_WEBROOT> --cert-name <name> -d <name>
--force-renewal`, which stores the new one.

- **A name behind the CDN**: to the DNS method beta uses (`deploy/nginx/README.md`).
  That does not need nginx, and can be moved before the switch.

Then, so nginx presents a renewed certificate, a deploy hook:
`/etc/letsencrypt/renewal-hooks/deploy/nginx-reload` running
`docker compose -f <checkout>/docker-compose.yml exec -T nginx nginx -s reload`.

Check each, with the old web server stopped (SC-004):

```sh
certbot renew --cert-name <name> --dry-run
```

## 7. Updating

```sh
git -C <checkout> pull --ff-only
# IMAGE_TAG=<the new commit> in .env
docker compose pull && docker compose build java-library pdf-export && docker compose up -d
```

A failed pull or build leaves the running containers as they were: `up -d` is run only
after both succeed, and never `down` first.

At a release: point `DIAGRAM_FILES_DIR` and `RELEASE_FILES_DIR` at the new release's
folder, change `download-release.map`, and `docker compose up -d` (and `docker compose
exec nginx nginx -s reload` for the map).

## 8. Switching over (the user)

1. Check no certificate falls due in the next few days (`certbot certificates`), and move
   those behind the CDN to the DNS method (§6).
2. Stop and disable Apache: `systemctl disable --now apache2`.
3. Start nginx: `docker compose up -d nginx`. It serves the challenge path from
   `CERTBOT_WEBROOT` from now on.
4. Move each remaining certificate to `webroot` and dry-run each (§6), and add the deploy
   hook.
5. Run §3's checks on the public address.

From then on nginx serves, and the new setup is the one used going forward. Apache stays
installed but disabled for a while: if something is badly wrong after the switch,
`docker compose stop nginx` and `systemctl start apache2` put the old site back while it
is fixed. It is removed eventually, once the new setup has proven itself.

## 9. Production (reactome.org)

reactome.org runs this same stack: the published images, the same override, this stack's
nginx. It differs from the release server in three ways: it runs a release's images, not
a commit's; its nginx and site are production's; and it runs the stack's own graph
database container in place of the host's, from the next release on.

**A release on production is the pipeline's** ([`deploy/release/`](../release/README.md),
spec 035): the release pipeline's job on this server stages it days ahead
(`ACTION=stage-production`), switches production after dev's checks and a person's
approval, checks it, and rolls it back at once if its smoke tests fail (or when the
approvers ask, if its release checks fail), through the deploy script on production
([`deploy/release/deploy-release.sh`](../release/deploy-release.sh): `stage`, `switch`,
`rollback`, `cleanup`). Its first switch is the move off the old stack (the old web
server and the host's graph database) in the order research R7 sets. The release tag
below is still made by a person, before approving. The hand steps further down (**The
first start**, **At a release**, **Rolling back**) stay as the way to recover when the
pipeline cannot run: Jenkins down, the deploy key refused, or a step the deploy script
cannot finish. The pipeline's next switch records what serves from `CHECKOUT` and the
links it moves (deploy/release/README.md §5, §8), so a recovery by hand leaves them
naming what it left serving; `status` says what the deploy script last did.

**The release's tag.** On release day every published image gets a write-once tag
`Release<NN>` (`Release99`, say), the same name as the graph image's, and the commit gets
a git tag of the same name; the release-tag workflow makes both. So production's `IMAGE_TAG`
names one release, never `main` and never a commit id, and that tag never moves.

To make them: on GitHub, **Actions → Tag release images → Run workflow**, on `main`, with the
commit's full 40-character id and the release's number (`99` for `Release99`). The commit is
the one whose images production is to run; its images must have been published (its
**Publish images** run passed). The workflow copies each image's commit tag to `Release<NN>`
on the registry, checks each copy's digest, and only then puts the annotated git tag
`Release<NN>` on the commit. It refuses, before writing anything:

- a commit id that is not 40 lower-case hex characters, or a release number that is not a
  positive whole number without leading zeros;
- a run dispatched on any branch but `main`, or a commit not on `main`'s history;
- a commit whose `docker-compose.yml` does not name release NN's graph (the production
  checkout at the tag runs that graph);
- any published image without the commit's tag in the registry, or a registry that cannot
  answer;
- `Release<NN>` already on any image at another digest, or a git tag `Release<NN>` on another
  commit.

It never moves, forces or deletes a tag. A run stopped part-way (some images tagged) is
finished by running it again with the same commit and release: an image already tagged at
the commit's digest, and a git tag already on the commit, count as done. One run at a time.

**`.env`**: as §1, except:

```sh
IMAGE_TAG=Release<NN>                 # the release production serves; never `main`
COMPOSE_PROFILES=graph                # the stack's own graph database (below)
NGINX_ENV=production
SITE_PROFILE=production
DIAGRAM_FILES_DIR=<release NN's folder>/diagram
RELEASE_FILES_DIR=<release NN's folder>
RENDER_FILES_DIR=<the folder holding the release folders>
```

Unchanged: `REGISTRY`, the override, the credentials file and its owner
(`CONTENT_NODE_ENV_FILE`, `CONTENT_NODE_UID`, `CONTENT_NODE_GID`), the site's settings file
(`ANSWER_ENV_FILE`, with the contact form's keys; the production profile offers the search
answer, summary and chat handoff, so the file names production's own chat in
`ANSWER_UPSTREAM`, `SUMMARY_UPSTREAM` and `HANDOFF_UPSTREAM`: unset, they name beta's;
and that chat reads results from production's own Analysis Service, its `ANALYSIS_BASE_URL`,
which unset names beta's: a summary service reading another Analysis Service calls every recent
result "gone", #1484), `CALLER_TOKEN_KEY_FILE`, `LETSENCRYPT_DIR`,
`CERTBOT_WEBROOT`, and the render settings.

**The site-local folder** (`NGINX_SITE_LOCAL`) holds, on production,
`download-release.map`, the one line naming the release `/download/current/` is:

```
reactome.org <NN>;
```

`production.conf` proxies `/download/` to the download site at reactome.org's own
address (spec 032 T037), because outside scripts fetch
`reactome.org/download/current/...` with a plain `curl`, which follows no redirect. The
download site has numbered folders only, so `current` is sent to the folder this line
names; a folder asked for as a page (`/download/current/`, `/download/98`) goes to the
site's Download Data page; any other path under `/download/` is sent as it is. Without the
line, or with anything but a number in it, a file under `/download/current/` answers 503
saying so, and the numbered
paths still work. It moves with the graph: `next-release.sh switch` names the release it
switched to and reloads nginx, and `rollback` the release it went back to (deploy/nginx's
README, `/download/`), reading the folder from `.env`. The render service reads the
folder's `reacfoam/` alone, the licensed FoamTree where there is one. `production.conf`
includes nothing else from the folder but the log files below and `production/*.conf`, the server's own
locations on reactome.org: a login chat on a port of its own, say, copied from
[`site-local-examples/production/chat-personal.conf`](../nginx/site-local-examples/production/chat-personal.conf)
with its port filled in, takes `/chat/personal/` while the rest of `/chat/` stays with the
guest chat. `^~` prefixes only, as on the release host
([`contracts/site-local-nginx.md`](../../specs/032-release-server/contracts/site-local-nginx.md)).

**Log files.** The old web server's logs are rotated at midnight, uploaded and analysed as
it wrote them, so nginx writes the same files in the same formats (spec 032 T040;
`deploy/nginx/common/logs.conf`): `extended_log` (every request, http and https) and
`error_log` in the rotated folder, `guest_ip_log` (each new guest chat's address) in its
own, neither rotated nor uploaded. Before the switch:

1. In `.env`, `NGINX_LOG_DIR` names the folder the old server's `extended_log` is in, and
   `NGINX_GUEST_IP_LOG_DIR` the folder of its `guest_ip_log`.
2. Copy [`deploy/nginx/site-local-examples/logs/apache-logs.conf`](../nginx/site-local-examples/logs/apache-logs.conf)
   into the site-local folder's `logs/`.
3. In the host's logrotate stanza for those logs, replace the `postrotate` (which reloaded
   the old server) with the example's,
   [`logs/logrotate`](../nginx/site-local-examples/logs/logrotate), the container's name
   checked against `docker compose ps nginx`. The rest of the stanza stays as it is.
4. Both folders let uid 33 in: nginx's workers, uid 33, reopen the files themselves at each
   rotation, so a folder they cannot search (a log folder is often `0750` for root) leaves
   them writing to the rotated file, and the postrotate fails saying so. Check with
   `sudo -u www-data test -x <folder> && echo ok` for each. The rotated files are owned by
   uid 33 (`www-data`), mode 664, as logrotate creates them, and a reopen leaves that owner;
   a file nginx finds already there keeps its owner until it is first rotated, except
   `guest_ip_log`, never rotated, which nginx's first reopen gives to uid 33.
5. Bound the container's own output, which still has every request in nginx's format, in
   the override: `logging: {driver: json-file, options: {max-size: 100m, max-file: "3"}}` on
   `nginx`.

Cloudflare must reach nginx over HTTP/1.1, as it reached the old server (its "HTTP/2 to
Origin" off): over HTTP/2 the request line in `extended_log` would end `HTTP/2.0`.

After the switch, check a new line in each file (`tail -1`), the next morning's rotated
`extended_log-<date>.gz`, and that the upload took it. What still differs from Apache's
lines is in
[`documentation/declared-differences.md`](../../documentation/declared-differences.md).

**The graph.** `graphdb` is the project's published graph image for the release that
`docker-compose.yml` names, made read-only and built here, like java-library: its image
(`reactome/graphdb_readonly:Release<NN>`) is never pulled from or pushed to a registry. So
the checkout is at the same git tag as the images, and its compose file names the same
release. The container serves on the host's loopback port 7687, where the host's database
served, so the credentials file is unchanged: `NEO4J_URI` stays `bolt://127.0.0.1:7687`,
and the container takes its user and password from the same file. It is moved, from the
host's database the first time and from one release to the next after that, by
[`deploy/graphdb/next-release.sh`](../graphdb/next-release.sh), as on beta: `check`,
`switch`, `rollback`, then `cleanup` once the release is checked. Run under `sudo`, it sets
the credentials file's path itself, to `~/.content-node.env` in the home of the user who
ran it, and that wins over `.env`'s: so give it the path, as below. It names the containers
`websiteangular-…`, the project's name when the checkout's folder is `WebsiteAngular`.

Because `graphdb` has a build and no published image, a plain `docker compose pull` fails
on it here: pull with `--ignore-buildable`, which still pulls every published image (their
builds are reset) and leaves graphdb, java-library and pdf-export to be built.

Check before starting anything: §1's check, with the graph expected to start:

```sh
docker compose config --services | grep -x graphdb &&
  config=$(docker compose config app content-node render analysis-gateway mcp nginx) &&
  ! printf '%s\n' "$config" | grep -E '^ +build:' &&
  ! printf '%s\n' "$config" | grep -E '^ +image:' | grep -vE ':([0-9a-f]{40}|Release[0-9]+)$' &&
  echo 'published images: pulled at a commit or a release, none built; the graph starts here'
docker compose config graphdb | grep -E '^ +image:'   # Release<NN>: the same NN as IMAGE_TAG
```

and, once the site runs (§2's checks, with production's name):

```sh
curl -s 127.0.0.1:4200/ | grep -c '__APP_ENV="production"'     # 1: the production deployment
curl -s 127.0.0.1:4400/ContentService/data/database/version     # NN, once the graph is switched
```

**The first start**, with whatever serves reactome.org today still serving:

```sh
docker compose pull --ignore-buildable &&
  docker compose build java-library pdf-export &&
  docker compose up -d app content-node render analysis-gateway mcp java-library pdf-export
sudo env CONTENT_NODE_ENV_FILE=<the credentials file> bash deploy/graphdb/next-release.sh switch
```

The services are named so `up` neither builds nor starts the graph: `switch` builds it,
fills its volume while the host's database still serves, then stops and disables the
host's database and starts the container. nginx starts last, at the switch over (§8's
steps, with production's certificate and names).

**At a release**, once the release-tag workflow has tagged it:

```sh
git -C <checkout> fetch --tags && git -C <checkout> checkout Release<NN>
# in .env: IMAGE_TAG=Release<NN>; DIAGRAM_FILES_DIR and RELEASE_FILES_DIR at release NN's folder
docker compose pull --ignore-buildable && docker compose build java-library pdf-export &&
  sudo env CONTENT_NODE_ENV_FILE=<the credentials file> bash deploy/graphdb/next-release.sh switch &&
  docker compose up -d
```

then the two steps `switch` prints at its end (the edge cache's purge and its warming).
`switch` also names release NN in `download-release.map` and reloads nginx; if it warns
that it could not (it says why, and the switch still succeeds), write `reactome.org <NN>;`
there by hand and run `docker compose exec nginx nginx -s reload`.
Never `down` first: a failed pull or build leaves everything as it was, and a failed switch
goes back to the graph that served before by itself.

**Rolling back** is the previous release's tag: the images under it are the ones that
served, since a release's tag never moves.

```sh
sudo env CONTENT_NODE_ENV_FILE=<the credentials file> bash deploy/graphdb/next-release.sh rollback
git -C <checkout> checkout Release<NN-1>
# in .env: IMAGE_TAG=Release<NN-1>, and the previous release's folders
docker compose pull --ignore-buildable && docker compose up -d
```

`rollback` names release NN-1 in `download-release.map` again and reloads nginx, or warns,
as `switch` does.

The graph goes back only until `next-release.sh cleanup` has removed the previous
release's image and volume; run `cleanup` once the new release has been checked.

## 10. Moving the interactor operations off Java (spec 033)

Nine ContentService operations move from Java to content-node: the four PSICQUIC queries
(`/ContentService/interactors/psicquic/…`) and the five custom-interactor operations
(the uploads under `/ContentService/interactors/upload/…` and the token reads,
`/ContentService/interactors/token/…`). On beta they have answered from node since
1 Dec 2026, and the repository routes them to node in every deployment
(`routes-core.conf`, spec 033 T016a, T025a): a server sets and checks each part's folder
below before it deploys a commit with that route.

Nothing about this server's store, paths or tokens goes into the repository: report only
the counts asked for below, for spec 033's `research.md`.

### 10.1 The PSICQUIC cache (T016a)

Without a cache every visitor's request goes to the third-party services (four at a
time per service, for all visitors together), so the route moves only once it is set.

1. Make a folder outside the checkout, owned by `CONTENT_NODE_UID`:`CONTENT_NODE_GID`,
   on a disk with a few GB free (the cache caps itself at 2 GiB, `PSICQUIC_CACHE_BYTES`).
2. Set `PSICQUIC_CACHE_DIR` to it in `.env`, and `docker compose up -d content-node`.
3. Check: `docker compose exec content-node ls -ld /data/psicquic-cache` shows it
   writable by the service's user, and `docker compose exec content-node env | grep
^PSICQUIC_CACHE=` (the container's name, not `.env`'s) names `/data/psicquic-cache`; empty, `.env` did not take.

### 10.2 The custom interactors' token store (T018, T025, T025a)

Java keeps every uploaded file's pairs, and every registered custom PSICQUIC service,
as a Kryo `.bin` file per token in its own folder (the ContentService's custom
interactors setting). Node reads JSON. Old overlay links name tokens, so every token
Java can read must open on node with the same answer.

0. **Room.** Check the store's size (`du -sh <Java's folder>`) and the free space where the
   copies will go: steps 1 to 5 hold up to three copies of it, each with its JSON beside it.
1. **Copy** Java's store to a folder outside the checkout, keeping names, sizes and times
   (`sudo rsync -a <Java's folder>/ <copy>/`, then `sudo chown -R "$(id -u):$(id -g)"
<copy>`, since Java's folder is likely its Tomcat user's), and check the copy's names
   and sizes equal the original's. Never write to the folder Java uses.
2. **Convert the copy** with the library service's image built from this checkout
   (`docker compose build java-library`; its name from `docker compose config --images
java-library`), with no network, as the copy's owner:

   ```sh
   docker run --rm --network none --user "$(id -u)" -v <copy>:/store \
     --entrypoint convert-tokens <java-library image> /store
   ```

   It writes `<token>.json` beside each `<token>.bin`, and prints the counts (read,
   converted, failed) and each failure's token and exception class, no content. Report
   the three counts. On beta 336 were read, 80 converted, and the 256 failures were
   all tokens Java's own service answers with a 500 (files that no longer read in the
   classes it runs): ask Java for a few of this server's failures, one every two
   seconds, and stop here if any answers 200.

3. **Java's charset.** A token is the MD5 of an upload's name and content in Java's
   default charset. Ask the running JVM: `sudo jcmd <Tomcat's pid> VM.system_properties |
grep -E 'file.encoding|sun.jnu.encoding'` (a setting in Tomcat's `setenv.sh` or the service's defaults file
   is missed by `systemctl show`). Beta's is UTF-8 (`LANG=C.UTF-8`, no
   `-Dfile.encoding`). Report it; if it is not UTF-8, stop: new uploads would get other
   tokens from node than from Java.
4. **Parity** (quickstart §3, as research R11 did it on beta). Copy the converted folder
   to a scratch folder writable by `CONTENT_NODE_UID`, and start a second content-node
   beside the running one, from the same image and settings, on a spare loopback port,
   reading the scratch copy:

   ```sh
   docker compose run -d --rm --no-deps --name content-node-parity \
     -e CONTENT_NODE_PORT=<spare port> -e CUSTOM_INTERACTORS=/data/parity \
     -e PSICQUIC_CACHE= -e TOKEN_READ_RATE_PER_MINUTE=1000 \
     -v <scratch>:/data/parity content-node
   ```

   It runs as `CONTENT_NODE_UID` and shares the host's network, so a forgotten
   `CONTENT_NODE_PORT` would clash with the running service's. Then for every converted
   token, one request at a time and at least 0.6 seconds apart, send `POST
/ContentService/interactors/token/<token>` with the identifiers its pairs name plus
   three it does not (a body of identifiers, one per line, `Content-Type: text/plain`)
   to Java (through Tomcat, with the public `Host`) and to that node, and compare the
   status, the `Content-Type` and the body's SHA-256. Report the counts: asked,
   identical, differing. The only differences allowed are the declared ones: a custom
   PSICQUIC service that fails answers node's 502 (504 when it timed out) where Java
   answers 500, with Java's message; a service at a private or loopback address is
   refused by node. Anything else: stop, and report the token's kind and the
   difference, not its content. Then `docker stop content-node-parity`, and remove the
   scratch copy.

5. **Set the store**, once the routing commit (§10.3) is merged and ready to deploy:
   copy Java's store again (step 1) and convert it (step 2), and compare its counts with
   the first run's (tokens Java stored since are new; any its own cap removed are gone).
   Put the converted folder where it will stay, outside the checkout, owned by
   `CONTENT_NODE_UID` (`sudo chown -R`). The service counts Java's `.bin` files toward
   its cap (2.5 GB, making room past 2 GiB, the least recently read first): if `du -sh`
   of the folder is over 1 GiB, remove its `.bin` files (node reads only the `.json`).
   Set `CUSTOM_INTERACTORS_DIR` to it in `.env`, and `docker compose up -d
content-node`. Its log says `custom interactors' store: present, <N> tokens`;
   `UNSET`, `MISSING` or `UNREADABLE` means every upload and token read would answer
   503 once routed.
6. **Right after the route is deployed** (§10.3), catch up on what Java stored in
   between: copy into the store each `.bin` in Java's folder newer than step 5's copy
   (`find <Java's folder> -name '*.bin' -newer <a file step 5 copied>`),
   and run step 2 on the store itself as `CONTENT_NODE_UID` (`--user` that uid). It
   converts only those: a token with a `.json` already is left as it is and listed
   among the failures, so this run's failures are not the first run's. Remove those
   `.bin` files too if step 5 did. From then on Java stores nothing: every upload goes
   to node.

### 10.3 The route

The repository routes them to node in every deployment's shared routes
(`routes-core.conf`, spec 033 T016a and T025a; this server had them first, in its
`release.conf`). Once 10.1 (for the PSICQUIC queries) and steps 0 to 4 of 10.2 (for the
custom interactors) are done and reported, do 10.2's step 5, deploy a commit with the
route (§7), do 10.2's step 6 at once, then:

- `docker compose exec nginx nginx -t`;
- one pathway's interactors in the Pathway Browser from a PSICQUIC resource, twice: the
  second is quick (the cache), and the cache folder has gained files;
- an old overlay link (a token from step 4) opens, and a small new upload returns a token
  whose `.json` appears in `CUSTOM_INTERACTORS_DIR` and not in Java's folder.

Going back is the previous commit (§7): Java's store was never written to, so it still
answers every token it had; uploads made on node in between would be missing from it.

## 11. Stopping the Java ContentService

Once this server runs a commit with §10.3's routes and node's catch-all
(`routes-core.conf`, every deployment's since spec 033 T027: every `/ContentService/`
path no route names goes to node, and an event's SBML, SBGN, BioPAX and PDF too), nothing reaches the
ContentService webapp in Tomcat any more, and its memory can be given back. Do §10 first:
before it, the PSICQUIC queries run without their cache and old overlay links fail.

1. Check nothing reaches it: Tomcat's access log has no `/ContentService/` request at
   all from after the deploy, from nginx or anything else on the host.
2. Check what moved. Node answers these only with their services beside it: the library
   service (SBML, BioPAX), the PDF service (which will not start without
   `RELEASE_FILES_DIR`) and `DIAGRAM_FILES_DIR` (a pathway's SBGN; without it, a 503).
   An event's SBML, SBGN, BioPAX and PDF download from its page, and §3's checks.
3. Undeploy the ContentService webapp from Tomcat only (the AnalysisService stays), and
   lower Tomcat's heap to what the AnalysisService needs (§5). Keep the webapp's file
   for one release. Going back is redeploying it and giving the catch-all to Java
   again by hand, in the server's own copy of `routes-core.conf` (the commented lines
   above it there), never in a commit: `deploy/nginx/routes.spec.ts` (T027) refuses any
   `/ContentService/` location that goes to Tomcat, so such a commit fails CI. Removing
   one route alone no longer gives it to Java, since the catch-all takes it to node.

Production routes the same since spec 033 T027.
