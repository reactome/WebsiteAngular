# nginx for reactome.org

Five environments, one set of shared routes. **`dev.conf` is live:** beta
(beta.reactome.org) is served by the `nginx` service in `docker-compose.yml`,
built from this directory. `release.conf` and `production.conf` are not deployed
anywhere yet; they are what those sites would run if deployed from this
repository. `candidate.conf` is dev.reactome.org once dev runs beside beta
(specs/035 research R6): production's routing under dev's name, on a loopback
port behind beta's nginx, and `candidate.spec.ts` holds its differences from
`production.conf`. The sections below on the move from Apache were written before beta
switched over, and record how it was planned.

```
common/          routes-core.conf: the routes every environment shares
                 routes.conf: routes-core.conf plus what only a deployed
                 environment has (rate-limited exporters, the chatbot,
                 MCP, the render service)
local.conf       your machine          compose service names, no TLS
dev.conf         beta.reactome.org     the development box
release.conf     release.reactome.org  the staged release
production.conf  reactome.org          the public site
candidate.conf   dev.reactome.org      a release on dev, before production
```

## What differs, and why

|                                         | local         | dev     | release    | production | candidate |
| --------------------------------------- | ------------- | ------- | ---------- | ---------- | --------- |
| TLS                                     | no            | yes     | yes        | yes        | yes       |
| Real client IPs via Cloudflare          | no            | yes     | yes        | yes        | via beta  |
| Named AI/SEO crawlers blocked           | no            | yes     | yes        | **yes**    | yes       |
| _Anything_ calling itself a bot blocked | no            | yes     | yes        | **NO**     | yes       |
| Tina admin                              | **reachable** | denied  | denied     | denied     | denied    |
| Rate limit                              | none          | 100 r/s | 100 r/s    | 600 r/s    | 600 r/s   |
| Unknown hostnames                       | —             | 503     | 503        | 503        | 503       |
| `/download/` (the download site)        | —             | proxied | redirected | proxied    | proxied   |

Two rows carry the whole risk of this arrangement.

**The blanket bot rule must never reach production.** It blocks Googlebot and
Bingbot along with everything else. Safe on a host that must not be indexed,
catastrophic on the one that must. It lives in `common/block-all-automation.conf`
and is included by `dev`, `release` and `candidate` only. Verified by test, not by reading:

```
dev         Googlebot → 403      GPTBot → 403
production  Googlebot → allowed  GPTBot → 403
```

**The admin rule is repeated in each environment rather than shared.** nginx
cannot choose an include by variable, and the workaround would have hidden the
one decision that must be obvious at a glance: whether a CMS editor is reachable
from the internet. It is reachable locally — editing content is the point of
running locally — and denied everywhere else.

## Verified

Against a running `nginx:alpine`, per environment:

```
/admin        → 403      /adminfoo    → passes through   (matches Apache)
/admin/cms    → 403      /administer  → passes through   (matches Apache)
GPTBot        → 403      CUBOT phone  → passes through
curl          → passes through        dev.reactome.org → 503
www.reactome.org → 301 to reactome.org
```

`/adminfoo` is in that list because the first draft blocked it: `location ^~
/admin` is a prefix match, while Apache's `LocationMatch "^/admin(/|$)"` is not.
Found by asking the running config rather than by reading it.

## Local is not runnable yet, and says so

`local.conf` expects compose services named `app`, `content-service`,
`content-node`, `deltasignal` and `chatbot`, all reachable by name on one compose
network. `docker-compose.yml` does not provide that today: `content-service` and
the two others are not defined, and `content-node` and `nginx` run on the host's
network, where no service name resolves. So this file is the shape of the answer,
not the answer: starting the site locally still needs those services defined on
a shared network.

DeltaSignal and the chatbot are resolved _per request_ rather than at startup,
through a variable and a resolver, so their absence gives a 502 on those two
routes instead of stopping nginx entirely. ReactomeGSA (`/GSAServer/`, in
`common/routes.conf`) is resolved the same way in every deployment, being a host
outside ours. Named in an upstream block they would
be resolved at startup, and one missing service would refuse to start the whole
site — which is a poor welcome for someone who only wanted to look at a pathway.

`content-service` is deliberately **not** treated that way: a site with no content
service is not worth starting, and failing loudly is the right answer.

## Upstreams move; that is expected

The shared routes name `site`, `content`, `analysis`, `content_node` and
`chatbot`. Each environment defines them. Two changes are coming and this shape
absorbs both: node in this repository taking over most of what Tomcat serves, and
the site being startable locally, where they become compose service names.

`/api/` is DeltaSignal's: the Angular side calls `/api/pathways`, `/api/parse` and
`/api/solve` as bare relative paths, which beta's server block in `dev.conf` sends to
the `deltasignal` upstream (`local.conf` in compose, and the dev server's proxy under
`ng serve`). It is in no shared file: only the deployments whose site profile turns
`deltaSignal` on route it, and elsewhere `/api/` is any unknown path, the site's 404
(`routes.spec.ts` holds the two together). The DeltaSignal service is not part of
this repository's compose: it runs from DeltaSignal's own repository on the same
host, published on loopback only, at **8090**, not the 8080 DeltaSignal's own
compose binds, because 8080 there is Tomcat. If it stops, the button's calls fail;
`/api/pathways` answering a list confirms it is up.

## Connections, which is a reason this is worth doing

Measured on the dev box, sockets to Tomcat's 8080:

```
76 CLOSE-WAIT      19 ESTABLISHED
```

Four in five connections leaked. Whether Apache or Tomcat is at fault is not
settled and does not need to be — the pairing produces it, and it goes when
Tomcat does.

What this configuration changes is that connection handling is chosen rather than
inherited: every upstream sets `keepalive`, with `keepalive_timeout 10s` — shorter
than Tomcat's 20s default, so the backend never closes a pooled socket first.

That pairing is not optional. `proxy_http_version 1.1` with `Connection ""` and
**no** `keepalive` tells the backend to hold the socket open while nginx has no
pool to keep it in, which is a way of causing this pile rather than curing it. An
earlier draft of these files did exactly that — described the pooling and
configured none of it — and it was caught by reviewing the configuration against
its own comments.

## Certificates: only the servers have them

`local.conf` is plain HTTP on port 80 and touches no certificate at all —
verified, it starts with nothing mounted at `/etc/letsencrypt`. Running the site
on your own machine should not require obtaining a certificate for a hostname you
do not own.

On the dev box, what is _presented_ and what _exists_ are different things, and
the difference cost a detour worth recording:

| Name                  | Presents                          | Renewed by                          |
| --------------------- | --------------------------------- | ----------------------------------- |
| `beta.reactome.org`   | its Let's Encrypt certificate     | certbot, dns-cloudflare             |
| `dev.reactome.org`    | **Cloudflare Origin certificate** | Cloudflare; long-lived, not certbot |
| `reactome.org`, `www` | **Cloudflare Origin certificate** | as above                            |

Established by asking the running server what it serves for each name, not by
listing what is on disk. `001-reactome.conf` sets
`SSLCertificateFile /etc/ssl/cloudflare/reactome-origin.crt` with the Let's
Encrypt line commented out beneath it, so **only beta's Let's Encrypt certificate
is actually in use**.

`reactome.org`'s Let's Encrypt certificate was deleted on 2026-09-16: nothing
presented it, and it shared `dev.reactome.org` as a name with the certificate
below, which made combined renewals fight over the same
`_acme-challenge.dev.reactome.org` record and fail unpredictably.

**`dev.reactome.org`'s Let's Encrypt certificate is kept deliberately**, even
though nothing presents it today. The Angular site is expected to move from
`beta.reactome.org` to `dev.reactome.org` when it is ready, and the certificate
is there for that. It renews via `dns-cloudflare`; that renewal was silently
broken until the token was replaced on 2026-09-16.

When that move happens, the `dev.reactome.org` server block below stops being a
503 and becomes the site — at which point it needs a certificate a browser will
accept if anything reaches it other than through Cloudflare, which is what the
Let's Encrypt one is for.

## Before any of this serves traffic

**Certbot first, and proved.** Renewal is already automated — `certbot.timer`
twice daily and a `/etc/cron.d/certbot` besides, both running `certbot -q renew`.
That is the risk rather than the reassurance: `renew` uses each certificate's
_stored_ authenticator, and `beta.reactome.org` still stores
`authenticator = apache`. The day Apache stops, that renewal begins failing, and
`-q` means it fails without saying anything. The certificate expires 60-odd days
later.

Only beta needs moving: `dev.reactome.org` already renews via `dns-cloudflare`,
which is the same path, already working on this machine.

The safe path is already proven on that box: `dev.reactome.org` renews via
`dns-cloudflare`, and `python3-certbot-dns-cloudflare` is installed.
`python3-certbot-nginx` is **not** — which is why `common/tls.conf` writes the TLS
settings out rather than including `/etc/letsencrypt/options-ssl-nginx.conf`, a
file that does not exist here. A missing include stops nginx from starting, and a
cutover is the worst moment to learn that.

```
certbot renew --cert-name beta.reactome.org --dry-run    # must pass first
```

Then: ports 80 and 443 handed over atomically, with a one-command rollback, and
**not during a curator review cycle** — beta is the QA gate.

## A server's own configuration

`release.conf` includes a folder each server mounts at `/etc/nginx/site-local`
(`NGINX_SITE_LOCAL`): its other host names, its build service's path, and the
release `/download/current/` means there. `production.conf` includes the same folder's
`production/*.conf` inside reactome.org's server block, after the routes, for the server's
own locations there (its login chat's path, say; `^~` prefixes, as on the release host).
`dev.conf` reads only `download-release.map` from it (below), and `production.conf` that
and `production/`. The render service reads one thing from the folder, `reacfoam/` (the
licensed FoamTree, mounted read-only): a file there is readable by its user as well as by
nginx's. Empty in this repository and by default;
examples in [`site-local-examples/`](site-local-examples), loaded and run by
`test-config.sh`; the contract in `specs/032-release-server/contracts/site-local-nginx.md`,
and how a server uses it in [`deploy/release-server`](../release-server/README.md).
The certbot webroot (`CERTBOT_WEBROOT`) is mounted at `/var/www/certbot`, where every
configuration serves the challenge path.

## Log files: the old web server's, in its formats

nginx's access log is the container's output. A server whose old web server wrote log
files that are rotated, uploaded and analysed names them in its site-local `logs/` folder,
and nginx writes them as that server did (`common/logs.conf`, spec 032 T040): every request,
http and https, in Apache's `combined_format` (`extended_log`), nginx's own messages from
warnings up (`error_log`), and the visitor's address for each new guest chat in Apache's
`minimal_ip_log` (`guest_ip_log`, in a folder of its own). The folders are compose's mounts,
`NGINX_LOG_DIR` and `NGINX_GUEST_IP_LOG_DIR`; the example, and the logrotate stanza whose
`postrotate` reopens nginx's logs, are in
[`site-local-examples/logs/`](site-local-examples/logs). nginx's workers run as uid 33, the
owner logrotate gives each new file, because a reopen would otherwise hand the file to the
workers' user. Where nginx's lines still differ from Apache's (escaping, the time of a long
request, a client that leaves early, the bytes counted over https, and others) is in
[`documentation/declared-differences.md`](../../documentation/declared-differences.md).
`test-config.sh` runs it for real: each line compared with Apache's, and a rotation.

## /download/: the download site at the site's own address

`/download/...` is the download site's (download.reactome.org), on beta and production
proxied at the site's own address (`common/download-proxy.conf` and
`common/download-site.conf`; spec 032 T037). A proxy, not a redirect, because outside
scripts fetch `reactome.org/download/current/...` with a plain `curl`, which follows none.
The release server redirects instead (`release.conf`, spec 032 D5).

- **`current`** is not a folder on the download site; only numbered ones are. It goes to
  the release the server names in `download-release.map` in its site-local folder: one
  line, `beta.reactome.org 98;` on beta, `reactome.org 98;` on production, moved on
  release day by the graph's switch (below). Without the line, or with anything but a
  number, a file under `/download/current/` answers 503 saying so; the numbered paths still work.
- **A folder** asked for as a page (`/download`, `/download/`, `/download/current`,
  `/download/98`, with or without the slash) answers a 302 to the site's own
  `/download-data` page, the query dropped: the download site lists no folders, and old
  links point at the old server's listings. Only GET and HEAD, as for files.
- **Any other path** goes as it is: `/download/98/x` is the download site's `/98/x`. The
  query is dropped; a path whose `..` (encoded or not) leads out of `/download/` is not
  proxied, since nginx resolves it before choosing a location; the host is fixed.
- **To the download site** goes the file's path, its host as the name and in the
  handshake, its certificate checked against the image's CA bundle, and only the range and
  revalidation headers: never a reader's cookies, `Authorization` or address. Its name is
  resolved again as its answer expires, through the same public resolvers `/GSAServer/`
  uses.
- **Back** come the file, its type, length, `ETag` and `Last-Modified`, without the
  bucket's and CDN's own headers. A missing file is a plain 404 (the bucket answers 403
  for one). `Cache-Control` is the download site's when it sends one (it sends none
  today), otherwise an hour, since `current` moves at a release. GET and HEAD only.
- **Budget**: 10 requests a second per address, a burst of 40, and 16 downloads in flight.

`test-config.sh` runs it for real for both deployments, against a stand-in for the
download site.

**On beta** the folder is the one `NGINX_SITE_LOCAL` names in compose's `.env` (unset, the
repository's empty folder, and `/download/current/` answers 503). `dev.conf` reads only
`download-release.map` from it.

**The line follows the graph.** `deploy/graphdb/next-release.sh switch`, once the graph
serves the new release, rewrites the line's number to that release, keeping its host name
and any comments: a new file in the same folder, given the old one's owner and mode, renamed
into place. With nginx running it then runs `nginx -t` and, only if that passes,
`nginx -s reload`; if `nginx -t` fails, the old file is put back, nothing is reloaded, and
a warning says so, at the end too. `rollback` names the release it went back to (the
host database's as content-node answers it). `check` says which release the line names and
whether it is `docker-compose.yml`'s. It reads `NGINX_SITE_LOCAL` from the environment,
else from the checkout's `.env`; it creates nothing: with the key unset or no
`download-release.map` in the folder it says `/download/current/` is not managed there,
and a file with no line, several, or a line that is not `<host> <number>;` is left as it
is, with a warning naming what is wrong. A problem with the line never fails a switch,
whose graph has already moved: it is said, and the line is then changed by hand, followed
by `docker compose exec nginx nginx -s reload`.

## What is deliberately absent

Nothing now. This section used to say there was no `docker-compose` service,
so that `docker compose up` could not take port 443 from Apache while Apache was
serving beta. That service was added with the switch, and is what serves beta.
