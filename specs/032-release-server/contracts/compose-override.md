# Contract: the compose override on a server like the release server

Kept on the server as `docker-compose.override.yml` (compose reads it automatically). Its
shape is fixed here; its values are the server's. The guide carries this with
placeholders.

```yaml
services:
  app:
    # The published site image in place of the development container.
    image: ${REGISTRY:?REGISTRY must be set}/site:${IMAGE_TAG:?IMAGE_TAG must name a commit}
    build: !reset null
    network_mode: host
    # Reset or overridden, not merged: the base service's development settings (its bridge
    # addresses for Tomcat and the render service, its ports, a terminal) do
    # not hold on the host's network.
    ports: !reset []
    extra_hosts: !reset []
    stdin_open: false
    tty: false
    # The site's own settings, as beta's service reads them: the human check's
    # keys, the identity secret, the chat's addresses (ANSWER_UPSTREAM,
    # SUMMARY_UPSTREAM, HANDOFF_UPSTREAM: this server's own, never another
    # deployment's), TRUSTED_PROXIES, and the contact form's CONTACT_TO,
    # CONTACT_FROM and CONTACT_SES_REGION. The same file the analysis gateway
    # mounts.
    env_file: !override ['${ANSWER_ENV_FILE}']
    volumes: !override
      - type: bind
        source: ${CALLER_TOKEN_KEY_FILE}
        target: /run/secrets/caller-token.key
        read_only: true
        bind:
          create_host_path: false
    environment: !override
      - SITE_PROFILE=${SITE_PROFILE}
      - NODE_ENV=production
      - CALLER_TOKEN_KEY=/run/secrets/caller-token.key
    restart: unless-stopped
  # The published images, pulled, never built: with no `build:` left, an image
  # missing from the registry stops `up` rather than being built here under
  # the registry's name.
  content-node:
    image: ${REGISTRY:?REGISTRY must be set}/content-node:${IMAGE_TAG:?IMAGE_TAG must name a commit}
    build: !reset null
  render:
    image: ${REGISTRY:?REGISTRY must be set}/render:${IMAGE_TAG:?IMAGE_TAG must name a commit}
    build: !reset null
    # The host's network, as the site it draws: the site image listens on the
    # host's loopback alone, which a bridged container cannot reach (its
    # host.docker.internal is the bridge's gateway), so every figure failed with
    # ERR_CONNECTION_REFUSED (T041). It listens on loopback too, never 0.0.0.0
    # (its image's own setting, for a bridged container), on the port its
    # callers name, and draws the site on the site's port.
    network_mode: host
    ports: !reset []
    extra_hosts: !reset []
    environment:
      - RENDER_HOST=127.0.0.1
      - RENDER_PORT=${RENDER_PORT:-4310}
      - RENDER_BASE=http://127.0.0.1:${SITE_PORT:-4200}
    # The image's own check asks 4310, which on another port set is another
    # project's render service.
    healthcheck:
      test:
        [
          'CMD',
          'node',
          '-e',
          "fetch('http://127.0.0.1:${RENDER_PORT:-4310}/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))",
        ]
      interval: 30s
      timeout: 5s
      start_period: 20s
      retries: 3
  analysis-gateway:
    image: ${REGISTRY:?REGISTRY must be set}/analysis-gateway:${IMAGE_TAG:?IMAGE_TAG must name a commit}
    build: !reset null
  # The candidate slot's Node AnalysisService and its gateway (spec 040 T029),
  # started only under the analysis-candidate profile.
  analysis-node:
    image: ${REGISTRY:?REGISTRY must be set}/analysis-node:${IMAGE_TAG:?IMAGE_TAG must name a commit}
    build: !reset null
  analysis-node-gateway:
    image: ${REGISTRY:?REGISTRY must be set}/analysis-gateway:${IMAGE_TAG:?IMAGE_TAG must name a commit}
    build: !reset null
  mcp:
    image: ${REGISTRY:?REGISTRY must be set}/mcp:${IMAGE_TAG:?IMAGE_TAG must name a commit}
    build: !reset null
  nginx:
    image: ${REGISTRY:?REGISTRY must be set}/nginx-${NGINX_ENV:?NGINX_ENV must name the deployment}:${IMAGE_TAG:?IMAGE_TAG must name a commit}
    build: !reset null
  java-library: {} # built here: `docker compose build java-library`
  pdf-export: {} # built here, as java-library
```

`environment` wins over `env_file` for a key in both, so the key's path is the
container's whatever the settings file says. The site image has no `sendmail`, so the
contact form sends through Amazon SES (T031): the settings file names `CONTACT_TO`,
`CONTACT_FROM` and `CONTACT_SES_REGION`, and the host's role allows `ses:SendEmail` and
`ses:SendRawEmail` (a raw message is authorized as the latter) from
`CONTACT_FROM`'s address. With `CONTACT_TO` or `CONTACT_FROM` unset the form says it cannot
send; with `CONTACT_SES_REGION` unset it finds no `sendmail` in the image, so it also says
it cannot send, rather than offering a form that fails after the reader's check.
The render service's files need no entry: the base file reads `RENDER_FILES_DIR` and
`RENDER_CONCURRENCY` from the settings file (T016). `RENDER_FILES_DIR` names the folder
holding the release folders (`<it>/99/diagram/...`), as the download site lays them out,
not one release's own folder. Its network does (T041): on a server the site is the
published image in the host's network, listening on the host's loopback only (its image's
`HOST=127.0.0.1`), and a bridged container reaches the host only through the bridge's
gateway (`host.docker.internal`), which that is not. So the render service joins the
host's network, as every other service the site's figures pass through does, listens on
`127.0.0.1:${RENDER_PORT}` (the address content-node, pdf-export, the site and nginx
already name) and draws `http://127.0.0.1:${SITE_PORT}`. Both settings default to today's
ports, and a project on another set gives them in `.env` (`deploy/compose-ports.yml`'s
`:?` checks stop it if one is missing). `deploy/compose-ports.spec.ts` checks, for both
port sets, that no bridged service names the host's gateway and that no service in the
host's network listens beyond loopback.

Rules:

- No `graphdb` entry: it is under the `graph` profile, which the release server does not
  name. Production names it (`COMPOSE_PROFILES=graph`) and builds the graph image there,
  from the base file, unchanged (the guide's §9).
- Every published service (`app`'s site image, content-node, render, analysis-gateway,
  mcp, nginx) has its `build:` reset and names its image with `${REGISTRY:?...}` and
  `${IMAGE_TAG:?...}` (nginx's `${NGINX_ENV:?...}` too): a server never builds a published
  image, and a setting left out stops `docker compose` with its message rather than
  falling back to the base file's defaults (`registry.invalid`, `main`, `dev`). `!reset`
  needs Docker Compose 2.24 or later.
- `IMAGE_TAG` is a full commit id (the release server's) or a release's write-once tag,
  `Release<NN>` (production's, made by the release-tag workflow, T036); never `main` or
  `latest`, and the override names neither.
- No published service sets `pull_policy` (the base file's default, `missing`, pulls;
  `build` or `never` would not). `deploy/release-server/images.spec.ts` reads the block
  above and checks all of this.
- No service outside the host's network names `host.docker.internal`: everything on a
  server's host that the stack reaches listens on loopback. And no service in the host's
  network listens beyond loopback: render's image listens on `0.0.0.0` (right for a bridged
  container behind a loopback-published port), so the override sets `RENDER_HOST`.
- Nothing here holds a credential: the credentials file is mounted by the base compose
  file through `CONTENT_NODE_ENV_FILE`.
- `docker compose config` with this override and the server's `.env` must list no
  `build:` for a published service, and every published image's tag must be a full commit
  id or `Release<NN>` (checked, failing loudly, in the guide's first step, and in its §9 for
  production; `images.spec.ts` runs the check's pattern).
