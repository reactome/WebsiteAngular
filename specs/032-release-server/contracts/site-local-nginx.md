# Contract: the site-local nginx folder

## Where it is included

From the folder mounted at `/etc/nginx/site-local`, `release.conf` includes the rows that name
it or every configuration, and `production.conf` (and `candidate.conf`, its copy) the
`production/` row and `logs/`:

| Glob                                      | Context                                                                    | For                                                     |
| ----------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------- |
| `/etc/nginx/site-local/*.conf`            | http (top level of `release.conf`)                                         | whole `server` blocks for the server's other host names |
| `/etc/nginx/site-local/release/*.conf`    | inside the release host's `server { listen 443 ssl; ... }`                 | `location` blocks on the release host                   |
| `/etc/nginx/site-local/production/*.conf` | inside reactome.org's `server { listen 443 ssl; ... }` (`production.conf`) | `location` blocks on reactome.org                       |
| `/etc/nginx/site-local/logs/*.conf`       | http, in every configuration (`common/logs.conf`)                          | the server's log files (T040)                           |

An empty folder, or none mounted, is valid: the image creates the folders, and a glob
that matches nothing loads nothing.

One file there is not configuration but a value: `download-release.map`, one line,
`<host> <release>;`, the release `/download/current/` means on this host. Moved with each
release. Read by `release.conf` (`release.reactome.org <release>;`, which redirects there;
without it, `current`), and by `production.conf` and `dev.conf` (`reactome.org <release>;`
and `beta.reactome.org <release>;`, which proxy there; without it, or with anything but a
number, 503), which read nothing else from the folder (T037) but `logs/` and, in
`production.conf`, `production/`.

And one file is not configuration at all: `reacfoam/foamtree.js`, the licensed FoamTree
build, which every configuration serves at `/reacfoam/foamtree-licensed.js` where a server
has one, and answers 404 for where it has not (specs/038 T039; how to install it is in
`deploy/nginx/site-local-examples/README.md`). nginx is not its only reader: compose mounts
the folder's `reacfoam/` alone, read-only, into the render service, which draws the
overview's figures with the same file (specs/038 T040). So the file is readable by nginx's
workers (uid 33) and by the render image's `node` user both.

`logs/*.conf` names the server's log files, in the formats the old web server wrote
(`combined_format`, `minimal_ip_log`, and `$apache_guest_ip_log` to choose the guest chats'
requests; all three defined in `common/logs.conf`), in the folders compose mounts at
`/var/log/reactome` (`NGINX_LOG_DIR`) and `/var/log/reactome-guest-ip`
(`NGINX_GUEST_IP_LOG_DIR`). nginx's workers run as uid 33, so a file the server's logrotate
creates for uid 33 keeps its owner when nginx reopens it. With no file there, the access log
is the container's output alone, as before (T040).

## What a file there may rely on

- The certificates under `/etc/letsencrypt` (mounted) and `/etc/nginx/common/tls.conf`.
- `include /etc/nginx/common/upstream-proxy.conf;` for proxy headers, as the repository's
  routes use.
- `host.docker.internal` is not needed: nginx shares the host's network; services on the
  host are on `127.0.0.1`.

## What it must not do

- Redefine a `location` the repository's routes define. A duplicate prefix or exact
  location is refused by `nginx -t` before the reload, so the running server keeps
  serving; a duplicate regular-expression location is **not** refused: it loads and is
  never reached, because the repository's expressions come first. Use `^~` prefixes.
- Claim `default_server`: the repository's refusal for unknown names stays (User Story 3,
  scenario 4).

## Examples (in `deploy/nginx/site-local-examples/`, loaded by `test-config.sh`)

1. **The build service's path** (`release/build-service.conf`): `location ^~ /<path>/`,
   proxied to the service's loopback port with `Host`, `X-Forwarded-Proto https`,
   `X-Forwarded-Port 443`, `proxy_buffering off`, `proxy_request_buffering off`,
   `proxy_read_timeout` long enough for its long requests, and an upload limit.
2. **A wiki** (`wiki.conf`): a `server` block for its name and certificate, PHP through
   `fastcgi_pass` to a PHP-FPM socket on the host, the upload limit the wiki has today,
   denied access to its configuration and data folders.
3. **A redirect host** (`redirect.conf`): a `server` block answering `301` to the target.
4. **The old web server's logs** (`logs/apache-logs.conf`): `extended_log` and `error_log`
   in the rotated folder, `guest_ip_log` in its own; and `logs/logrotate`, not nginx
   configuration, the stanza for the host's logrotate folder whose `postrotate` reopens
   nginx's logs and waits until no worker holds a rotated file.
5. **The login chat's path on reactome.org** (`production/chat-personal.conf`):
   `location ^~ /chat/personal/`, proxied to the chat's loopback port with the directives
   the repository's `/chat/` uses (the upgrade headers, `proxy_buffering off`, an hour's
   `proxy_read_timeout`); the rest of `/chat/` stays with the repository's `chatbot`
   upstream. `test-config.sh` runs it on the production image: `/chat/personal/` reaches the
   example's port, `/chat/guest/` the chatbot.

Names, paths and ports in the examples are placeholders (`build.example`, `/build/`,
`127.0.0.1:PORT`).
