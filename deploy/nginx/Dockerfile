# The site's nginx, with its configuration baked in.
#
# The configuration used to be bind-mounted out of the working tree, which made
# a working directory a deployment input: check out a branch and the routes
# inside the running container were that branch's, one reload away from live.
# That was not hypothetical -- a feature branch's /mcp route was found sitting
# in this container, inert only because nginx reads its configuration at start.
#
# Baked instead, which is what the other three services here already do
# (`render`, `content-node`, `mcp`). The running configuration is then a
# property of an image rather than of whatever happens to be checked out, and
# "which config is live" has an answer you can read off `docker image inspect`
# rather than infer.
#
# What is deliberately NOT baked: the certificates. Those are host secrets and
# stay as runtime mounts, so this image carries nothing that cannot be rebuilt
# from the repository.
FROM nginx:alpine

# Which deployment this is. dev on the box that must not be indexed, production
# on the one that must -- the blanket bot rule makes that choice expensive to
# get wrong, which is why it is an explicit build argument rather than a
# default someone inherits.
ARG NGINX_ENV=dev

COPY deploy/nginx/common /etc/nginx/common
COPY deploy/nginx/${NGINX_ENV}.conf /etc/nginx/conf.d/default.conf

# The server's own configuration, which is never in this public repository
# (release.conf and production.conf include it; specs/032 FR-004): other host
# names, and paths on the release host such as the build service's, or on
# reactome.org such as its login chat's. Created empty here so that a
# host with nothing mounted loads the configuration unchanged -- an include
# glob that matches nothing is valid; a missing directory is too, but an empty
# one makes the contract visible in the image.
RUN mkdir -p /etc/nginx/site-local/release /etc/nginx/site-local/production /etc/nginx/site-local/logs

# The log files a server names in its site-local logs/ (common/logs.conf,
# specs/032 T040), in the folders compose mounts here. And the workers as uid
# 33, the owner the server's logrotate gives each new file (www-data, as it was
# for the web server before): on a reopen, nginx's master chowns every log file
# to the workers' user, and each worker then opens it as itself. As uid 101,
# the image's own, a rotation would leave each new file owned by nobody the
# server knows. Alpine has no uid 33, so the image's `nginx` user takes it; its
# group is unchanged, and no file in the image is owned by uid 101.
RUN mkdir -p /var/log/reactome /var/log/reactome-guest-ip && \
    sed -i 's/^nginx:x:101:101:/nginx:x:33:101:/' /etc/passwd && \
    [ "$(awk -F: '$3 == 33' /etc/passwd)" = 'nginx:x:33:101:nginx:/var/cache/nginx:/sbin/nologin' ]

# Not `RUN nginx -t`: the configuration references certificates that are mounted
# at run time, so a build-time test would fail on every host for the wrong
# reason. Validate the built image before deploying it, which reads the same
# way and actually exercises the mounts:
#
#     docker compose build nginx
#     docker compose run --rm nginx nginx -t
#     docker compose up -d nginx
#
# CI does the same for every deployment, with stand-in certificates:
# deploy/nginx/test-config.sh.
