# Examples for a server's own nginx configuration

`release.conf` includes a folder the server mounts at `/etc/nginx/site-local`
(`NGINX_SITE_LOCAL` in its `.env`): `*.conf` at the top level for whole server
blocks, `release/*.conf` inside the release host's server block for locations.
`production.conf` includes `production/*.conf` inside reactome.org's server
block, for its locations the same way (`production/chat-personal.conf`, the
login chat's path). `download-release.map` names the release
`/download/current/` means; it is the one other file `production.conf` and
`dev.conf` read from the folder (on reactome.org and beta, with their own host
names), but `logs/*.conf`, which every configuration includes: the server's log files, in the old web server's formats
(`logs/apache-logs.conf`; `logs/logrotate` is the stanza for the host's
logrotate, not nginx configuration). The contract is
`specs/032-release-server/contracts/site-local-nginx.md`.

These files are examples only, with placeholder names, paths and ports. They
are never deployed from here: a server copies the ones it needs into its own
folder and fills them in. `deploy/nginx/test-config.sh` loads them all with the
release configuration, and again with the production one, so an example that
stops loading fails CI.

## The licensed FoamTree

The pathway overview is drawn with FoamTree. Everywhere, it uses the public
build from npm, which shows FoamTree's logo. A server that holds a FoamTree
licence can serve the licensed, unbranded build instead: every configuration
answers `/reacfoam/foamtree-licensed.js` with the file `reacfoam/foamtree.js`
in this folder (`common/routes.conf`), and the overview uses it when it loads.
The licence forbids passing the build on, so it is never in this repository,
in an image or in CI: each licensed server keeps its own copy here, in the
folder its `NGINX_SITE_LOCAL` names. The checkout's default,
`deploy/nginx/site-local-empty/`, is for trying the build locally only: a
release is served from a fresh checkout, so a file put there is gone after the
next switch.

To install it, from the licensed distribution's `@carrotsearch/foamtree`
folder:

1. Copy `foamtree.js` (the ES module that exports `FoamTree`, not
   `foamtree.min.js`) to `reacfoam/foamtree.js` in this folder, readable by
   both the nginx container (uid 33) and the render service (the render
   image's `node` user, uid 1000): readable by all (mode 644), or by a group
   both are in. A file the render service cannot read is no file to it: its
   start-up log says the overview is drawn with the public build.
2. Nothing to reload: nginx reads the file on each request. Open the pathway
   overview and check the logo is gone; the overview's element says which
   build it drew with (`data-foamtree="licensed"` on `cr-reacfoam`).

The render service draws the overview's figures (its downloads, the analysis
report's) from the same file: compose mounts this folder's `reacfoam/` (that
alone) into it read-only and names `reacfoam/foamtree.js` in it
(`RENDER_FOAMTREE`, `tools/render/README.md`); without `reacfoam/` here, Docker
makes it empty, which changes nothing for nginx. It
looks for the file when it starts, so after installing, replacing or removing
it, restart the render service (`docker compose up -d --force-recreate
render`); its log then says which build the overview is drawn with, and a
short digest of the file. The digest is in the overview's cache key: to
replace the file with another licensed build (a new FoamTree version),
replace it, then restart the render service, and overviews are drawn again
with the new one, with nothing else to change. The service reads the file on
each request, so figures drawn between the two are drawn with the new build
and kept under the old build's key until the restart: harmless, as both are
licensed.

Without the file, nginx answers 404 at once and the overview uses the public
build, as before. To go back, delete the file, and restart the render service.

Browsers and a caching proxy in front may keep the licensed file for up to an
hour (the location sets `expires 1h`), and may briefly keep a 404 from before
the file was installed. To see a change at once, purge
`/reacfoam/foamtree-licensed.js` from the proxy's cache and reload.
