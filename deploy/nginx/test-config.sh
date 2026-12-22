#!/bin/bash
# nginx -t on the image each deployment builds, before any of them is deployed.
#
# The unit tests read routes-core.conf as text; only nginx itself says whether
# it parses. A regex with a ';' in it, unquoted, passed every test and was
# refused by `nginx -t` at deploy time -- nginx reads ';' as the end of the
# directive. So CI builds the image for each NGINX_ENV and tests it.
#
# The certificates are mounted at run time (see the Dockerfile), so a
# throwaway self-signed pair stands in for them at every path the
# configuration names.
set -euo pipefail
cd "$(dirname "$0")/../.."

work=$(mktemp -d)
images=()
containers=()
# The images too: on a shared host they are a few hundred megabytes each.
trap '[ ${#containers[@]} -eq 0 ] || docker rm -f "${containers[@]}" >/dev/null 2>&1; rm -rf "$work"; [ ${#images[@]} -eq 0 ] || docker rmi -f "${images[@]}" >/dev/null 2>&1' EXIT
openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj /CN=localhost \
  -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null

# The port a configuration's site answers HTTPS on: 443, or the loopback port
# of one that listens only behind another nginx (candidate.conf, behind
# dev.conf's front door).
tls_port() {
  local port
  port=$(awk '/^[[:space:]]*listen 127\.0\.0\.1:[0-9]+ ssl/ { sub(/.*127\.0\.0\.1:/, ""); sub(/[^0-9].*/, ""); print; exit }' "$1")
  echo "${port:-443}"
}

# The client the analysis report is counted by (pdf-export spec 002, T021):
# pdf-export trusts X-Reactome-Client for its share of the waiting reports, so
# nginx must set it from the address it saw and never pass on one a request
# chose. Run for real: the deployment's image, its HTTPS server, and a stand-in
# for its `analysis` upstream that answers with the headers it was sent. Both
# share a network namespace with no network, so nothing on this host or
# beyond is reached. A request naming another client in every header a
# client could use is still counted by its own address (here, loopback).
#
# The candidate (candidate.conf) is different by design: it is reached only
# through its front door on loopback, which names the reader in
# X-Forwarded-For, so from loopback that header is the client, and every
# other header a request chose is still ignored. From any other address
# (Cloudflare's included, here) the header is not believed.
#
# X-Forwarded-For and CF-Connecting-IP upstream are that one address too, on
# every deployment: not X-Forwarded-For as a request sent it with nginx's
# address appended, which put a list (anything a request chose first) where
# the services behind expect an address, nor CF-Connecting-IP as a request
# reaching the origin directly chose it. From a Cloudflare address, the reader is Cloudflare's header's,
# whatever X-Forwarded-For says.
client_named() {
  local env=$1 image=$2
  shift 2
  local conf="deploy/nginx/$env.conf" host port tls stub server answer want=127.0.0.1 fwd=203.0.113.9
  # The server that serves the site's routes, and the analysis upstream's port.
  host=$(awk '/server_name/ { n = $2 } /common\/routes\.conf/ { sub(/;$/, "", n); print n; exit }' "$conf")
  port=$(awk '/^upstream analysis \{/ { a = 1 } a && /^[[:space:]]*server[[:space:]]/ { sub(/;.*/, ""); n = split($2, p, ":"); print p[n]; exit }' "$conf")
  tls=$(tls_port "$conf")
  if [ -z "$host" ] || [ -z "$port" ]; then
    echo "no site server or analysis upstream found in $conf"
    return 1
  fi
  if [ "$env" = candidate ]; then
    fwd=203.0.113.7
    want=$fwd
  fi
  printf 'server {\n  listen 127.0.0.1:%s;\n  location / {\n    default_type text/plain;\n    return 200 "client=$http_x_reactome_client real=$http_x_real_ip fwd=$http_x_forwarded_for cf=$http_cf_connecting_ip";\n  }\n}\n' \
    "$port" >"$work/stub-$env.conf"
  stub=$(docker run -d --network none --cap-add NET_ADMIN -v "$work/stub-$env.conf:/etc/nginx/conf.d/default.conf:ro" nginx:alpine)
  containers+=("$stub")
  docker exec "$stub" ip addr add 173.245.48.1/32 dev lo
  server=$(docker run -d --network "container:$stub" "$@" "$image")
  containers+=("$server")
  # $1: the address asked from, $2 the X-Forwarded-For sent; the answer in $answer.
  ask_client() {
    answer=$(docker exec "$stub" curl -sk -m 5 --interface "$1" --resolve "$host:$tls:127.0.0.1" \
      -H 'X-Reactome-Client: 203.0.113.9' -H 'X-Real-IP: 203.0.113.9' \
      -H "X-Forwarded-For: ${2:-$fwd}" -H 'CF-Connecting-IP: 203.0.113.9' \
      "https://$host:$tls/AnalysisService/report/T/9606/report.pdf" 2>/dev/null)
  }
  for _ in $(seq 50); do
    ask_client 127.0.0.1 && break
    sleep 0.2
  done
  if [ "$answer" != "client=$want real=$want fwd=$want cf=$want" ]; then
    echo "from loopback, the analysis service was sent: ${answer:-nothing}"
    docker logs "$server" 2>&1 | tail -5
    return 1
  fi
  if [ "$env" = candidate ]; then
    ask_client 173.245.48.1
    if [ "$answer" != 'client=173.245.48.1 real=173.245.48.1 fwd=173.245.48.1 cf=173.245.48.1' ]; then
      echo "from another address, the analysis service was sent: ${answer:-nothing}"
      return 1
    fi
  else
    ask_client 173.245.48.1 198.51.100.1
    if [ "$answer" != 'client=203.0.113.9 real=203.0.113.9 fwd=203.0.113.9 cf=203.0.113.9' ]; then
      echo "from Cloudflare, the analysis service was sent: ${answer:-nothing}"
      return 1
    fi
  fi
}

# /download/ on the release host goes to the download site (specs/032 D5):
# `current` as the release the server names in its own folder, or `current`
# when it names none; any other release kept; the site's /download-data page
# not touched. Run for real, with no network, asked from inside the container.
download_redirects() {
  local image=$1 release=$2
  shift 2
  local server failed=0 got path want
  server=$(docker run -d --network none "$@" "$image")
  containers+=("$server")
  for _ in $(seq 50); do
    docker exec "$server" curl -sk -m 2 -o /dev/null --resolve release.reactome.org:443:127.0.0.1 \
      https://release.reactome.org/ 2>/dev/null && break
    sleep 0.2
  done
  while read -r path want; do
    got=$(docker exec "$server" curl -sk -m 5 -o /dev/null -w '%{http_code} %{redirect_url}' \
      --resolve release.reactome.org:443:127.0.0.1 "https://release.reactome.org$path")
    if [ "$got" != "$want" ]; then
      echo "$path: $got, not $want"
      failed=1
    fi
  done <<EOT
/download/current/diagram/R-HSA-1.json 302 https://download.reactome.org/$release/diagram/R-HSA-1.json
/download/98/x.txt?a=1 302 https://download.reactome.org/98/x.txt?a=1
/download/current/ 302 https://download.reactome.org/$release/
EOT
  # The site's page: whatever the site answers, never the download site.
  got=$(docker exec "$server" curl -sk -m 5 -o /dev/null -w '%{redirect_url}' \
    --resolve release.reactome.org:443:127.0.0.1 https://release.reactome.org/download-data)
  case "$got" in
    *download.reactome.org*) echo "/download-data was sent to $got"; failed=1 ;;
  esac
  return $failed
}

# /download/ on production and beta, proxied to the download site (specs/032
# T037). Run for real, with no network: a stand-in for the download site on
# loopback, over TLS with a certificate for download.reactome.org from a CA
# made here, and the deployment's image pointed at it. Only for the test is the
# upstream's address changed -- a copy of download-site.conf with its one
# `server` line replaced, mounted over the image's -- and the CA bundle
# replaced by that CA; the name sent, the certificate check and everything else
# are the image's own. The stand-in echoes what it was sent (X-Seen), answers a
# missing file as the bucket does (403, XML), and adds a header of the CDN's.
download_proxied() {
  local env=$1 image=$2
  shift 2
  local conf="deploy/nginx/$env.conf" host tls stub server failed=0 dl="$work/download-$env"
  host=$(awk '/server_name/ { n = $2 } /common\/routes\.conf/ { sub(/;$/, "", n); print n; exit }' "$conf")
  tls=$(tls_port "$conf")
  mkdir -p "$dl/files/98" "$dl/files/97" "$dl/good" "$dl/bad" "$dl/none"
  printf 'pathways 98' >"$dl/files/98/ReactomePathways.txt"
  printf 'spaced' >"$dl/files/98/a b.txt"
  printf 'old 97' >"$dl/files/97/old.txt"
  mkdir -p "$dl/files/98/sitemap"
  printf 'index 98' >"$dl/files/98/sitemap/sitemapindex.xml"
  printf 'sitemap 1' >"$dl/files/98/sitemap/sitemap_1.txt.gz"
  printf '%s 98;\n' "$host" >"$dl/good/download-release.map"
  printf '%s download.example;\n' "$host" >"$dl/bad/download-release.map"
  openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj /CN=test-ca \
    -keyout "$dl/ca.key" -out "$dl/ca.pem" 2>/dev/null
  openssl req -nodes -newkey rsa:2048 -subj /CN=download.reactome.org \
    -keyout "$dl/site.key" -out "$dl/site.csr" 2>/dev/null
  printf 'subjectAltName=DNS:download.reactome.org\n' >"$dl/san"
  openssl x509 -req -days 1 -in "$dl/site.csr" -CA "$dl/ca.pem" -CAkey "$dl/ca.key" \
    -CAcreateserial -extfile "$dl/san" -out "$dl/site.pem" 2>/dev/null
  # Readable by the stand-in's workers.
  chmod 644 "$dl/site.key"
  # The image's own file, its upstream moved to the stand-in: one line, or the
  # test is not testing what it says.
  sed 's/^\( *\)server download\.reactome\.org:443 resolve;$/\1server 127.0.0.1:8443;/' \
    deploy/nginx/common/download-site.conf >"$dl/download-site.conf"
  if [ "$(diff deploy/nginx/common/download-site.conf "$dl/download-site.conf" | grep -c '^>')" != 1 ]; then
    echo "download-site.conf has no \`server download.reactome.org:443 resolve;\` line to move"
    return 1
  fi
  cat >"$dl/stub.conf" <<'EOT'
server {
  listen 127.0.0.1:8443 ssl;
  server_name download.reactome.org;
  ssl_certificate     /stub/site.pem;
  ssl_certificate_key /stub/site.key;
  root /stub/files;
  add_header X-Seen "host=$host sni=$ssl_server_name uri=$request_uri cookie=$http_cookie auth=$http_authorization fwd=$http_x_forwarded_for" always;
  add_header X-Amz-Cf-Id stub always;
  location / { try_files $uri @missing; }
  location @missing {
    default_type application/xml;
    return 403 "<Error><Code>AccessDenied</Code></Error>";
  }
}
EOT
  stub=$(docker run -d --network none -v "$dl/stub.conf:/etc/nginx/conf.d/default.conf:ro" \
    -v "$dl:/stub:ro" nginx:alpine)
  containers+=("$stub")
  # $1: the site-local folder; $2, if given: the CA bundle.
  dl_start() {
    local ca=()
    [ -z "${2:-}" ] || ca=(-v "$2:/etc/ssl/certs/ca-certificates.crt:ro")
    [ -z "${server:-}" ] || docker rm -f "$server" >/dev/null 2>&1
    server=$(docker run -d --network "container:$stub" "${mounts[@]}" \
      -v "$dl/download-site.conf:/etc/nginx/common/download-site.conf:ro" \
      -v "$1:/etc/nginx/site-local:ro" "${ca[@]}" "$image")
    containers+=("$server")
    for _ in $(seq 50); do
      docker exec "$stub" curl -sk -m 2 -o /dev/null --resolve "$host:$tls:127.0.0.1" \
        "https://$host:$tls/download-data" 2>/dev/null && break
      sleep 0.2
    done
  }
  # Asks $1 (with curl's options after it); the answer, status line, headers
  # and body, in $got.
  dl_ask() {
    local path=$1
    shift
    got=$(docker exec "$stub" curl -sk -i -m 5 --resolve "$host:$tls:127.0.0.1" "$@" \
      "https://$host:$tls$path" | tr -d '\r')
  }
  # Fails unless $got has a line matching $2 (or, with `!`, has none).
  dl_expect() {
    local what=$1 pattern=$2 negate=${3:-}
    if printf '%s\n' "$got" | grep -qiE "$pattern"; then
      [ -z "$negate" ] && return 0
    else
      [ -n "$negate" ] && return 0
    fi
    echo "$what: ${negate:+no line }/$pattern/ expected in:"
    printf '%s\n' "$got" | sed 's/^/  | /'
    failed=1
  }
  local mounts=("$@") seen='^x-seen: host=download\.reactome\.org sni=download\.reactome\.org'

  dl_start "$dl/good" "$dl/ca.pem"
  dl_ask /download/current/ReactomePathways.txt -H 'Cookie: a=b' -H 'Authorization: Basic eA==' \
    -H 'X-Forwarded-For: 203.0.113.9'
  dl_expect current '^HTTP/[0-9.]+ 200'
  dl_expect current '^content-type: text/plain'
  dl_expect current '^pathways 98$'
  dl_expect current "$seen uri=/98/ReactomePathways\.txt cookie= auth= fwd=$"
  dl_expect current '^cache-control: public, max-age=3600$'
  dl_expect current '^x-amz-cf-id' '!'
  dl_ask /download/97/old.txt?x=1
  dl_expect numbered '^old 97$'
  dl_expect numbered "$seen uri=/97/old\.txt "
  dl_ask '/download/current/a%20b.txt'
  dl_expect escaped "$seen uri=/98/a%20b\.txt "
  dl_ask /download/current/ReactomePathways.txt -r 0-3
  dl_expect range '^HTTP/[0-9.]+ 206'
  dl_expect range '^path$'
  dl_ask /download/current/missing.txt
  dl_expect missing '^HTTP/[0-9.]+ 404'
  dl_expect missing '^Not found\.$'
  dl_expect missing 'Error|<html' '!'
  # The release's sitemaps (specs/038), at the site's own addresses: the
  # download site's sitemap folder for the release this server names, the
  # query dropped. A sitemap the release did not make is a 404, and nothing
  # else under /sitemap/ reaches the download site or the site's page.
  dl_ask '/sitemapindex.xml?a=1'
  dl_expect 'sitemap index' '^HTTP/[0-9.]+ 200'
  dl_expect 'sitemap index' '^index 98$'
  dl_expect 'sitemap index' "$seen uri=/98/sitemap/sitemapindex\.xml "
  dl_expect 'sitemap index' '^cache-control: public, max-age=3600$'
  dl_ask /sitemap/sitemap_1.txt.gz
  dl_expect 'a sitemap' '^HTTP/[0-9.]+ 200'
  dl_expect 'a sitemap' '^sitemap 1$'
  dl_expect 'a sitemap' "$seen uri=/98/sitemap/sitemap_1\.txt\.gz "
  dl_ask /sitemap/sitemap_2.txt.gz
  dl_expect 'a sitemap not made' '^HTTP/[0-9.]+ 404'
  dl_expect 'a sitemap not made' '^Not found\.$'
  for path in /sitemap/ /sitemap/sitemapindex.xml /sitemap/sitemap_1.txt /sitemap/x/sitemap_1.txt.gz \
    '/sitemap/sitemap_1.txt.gz/x' /sitemap/sitemap_01234.txt.gz; do
    dl_ask "$path"
    dl_expect "sitemap $path" '^x-seen' '!'
    dl_expect "sitemap $path" '^HTTP/[0-9.]+ 200' '!'
    dl_expect "sitemap $path" '<html' '!'
  done
  dl_ask /sitemap/
  dl_expect 'the sitemap folder' '^HTTP/[0-9.]+ 404'
  for path in /sitemapindex.xml /sitemap/sitemap_1.txt.gz; do
    dl_ask "$path" -X POST
    dl_expect "$path, POST" '^HTTP/[0-9.]+ 405'
    dl_expect "$path, POST" '^x-seen' '!'
  done
  # A folder asked for as a page: the download site lists none, so the site's
  # own Download Data page, the query dropped, nothing cached, and nothing
  # asked of the download site. Still only GET and HEAD; a file whose name
  # merely starts like a folder is still a file.
  for path in /download /download/ /download/current /download/current/ /download/97 /download/97/ \
    '/download/97/?a=1' '/download/current/?a=1'; do
    dl_ask "$path"
    dl_expect "folder $path" '^HTTP/[0-9.]+ 302'
    dl_expect "folder $path" '^location: (https://[^/]+)?/download-data$'
    dl_expect "folder $path" '^cache-control' '!'
    dl_expect "folder $path" '^x-seen' '!'
  done
  for path in /download /download/ /download/current/ /download/97/; do
    dl_ask "$path" -X POST
    dl_expect "folder $path, POST" '^HTTP/[0-9.]+ 405'
  done
  dl_ask /download/97.txt
  dl_expect 'a file, not a folder' '^HTTP/[0-9.]+ 404'
  dl_expect 'a file, not a folder' '^Not found\.$'
  dl_ask /download/current/ReactomePathways.txt -X POST
  dl_expect post '^HTTP/[0-9.]+ 405'
  dl_expect post '^x-seen' '!'
  local path
  for path in /download/current/../../../etc/passwd /download/current/%2e%2e/%2e%2e/%2e%2e/etc/passwd \
    /download/..%2f..%2fetc/passwd /download/%2e%2e/%2e%2e/x; do
    dl_ask "$path" --path-as-is
    dl_expect "$path" '^x-seen' '!'
    dl_expect "$path" '^HTTP/[0-9.]+ 200' '!'
  done
  # A newline in the path (decoded from %0d%0a): sent round as any other
  # file, escaped, and answered with the missing file's 404, never nginx's own
  # page; no header of it, and nginx's version nowhere.
  for path in '/download/current/%0d%0aSet-Cookie:x=1' '/download/97/%0aold.txt'; do
    dl_ask "$path"
    dl_expect "newline $path" '^HTTP/[0-9.]+ 404'
    dl_expect "newline $path" '^Not found\.$'
    dl_expect "newline $path" '<html' '!'
    dl_expect "newline $path" '^set-cookie' '!'
    dl_expect "newline $path" '^server: nginx/' '!'
  done

  # A line naming something other than a release, and the image's own CA
  # bundle: `current` refused, and the stand-in's certificate is not trusted.
  dl_start "$dl/bad"
  dl_ask /download/current/ReactomePathways.txt
  dl_expect 'bad map' '^HTTP/[0-9.]+ 503'
  dl_expect 'bad map' 'names no release'
  dl_ask /sitemapindex.xml
  dl_expect 'bad map, sitemap index' '^HTTP/[0-9.]+ 503'
  dl_expect 'bad map, sitemap index' '^x-seen' '!'
  dl_ask /sitemap/sitemap_1.txt.gz
  dl_expect 'bad map, a sitemap' '^HTTP/[0-9.]+ 503'
  dl_ask /download/97/old.txt
  dl_expect 'untrusted certificate' '^HTTP/[0-9.]+ 502'
  dl_expect 'untrusted certificate' '^x-seen' '!'
  dl_start "$dl/none" "$dl/ca.pem"
  dl_ask /download/current/ReactomePathways.txt
  dl_expect 'no map' '^HTTP/[0-9.]+ 503'
  dl_expect 'no map' 'names no release'
  dl_ask /download/97/old.txt
  dl_expect 'no map, a numbered release' '^old 97$'
  return $failed
}

# The release server's other sites, from the site-local examples (specs/032
# US3), answered as their files say, and a name nobody configured still
# refused -- an example claiming it would take every unknown name. Run for
# real, with no network: a stand-in for the build service on the example's
# port answers 200, so its path is seen to reach it rather than the site (whose
# upstream, absent here, would answer 502).
site_local_hosts() {
  local image=$1
  shift
  local stub server failed=0 host path want got
  printf 'server {\n  listen 127.0.0.1:8081;\n  location / { return 200 "build service"; }\n}\n' \
    >"$work/stub-build.conf"
  stub=$(docker run -d --network none -v "$work/stub-build.conf:/etc/nginx/conf.d/default.conf:ro" nginx:alpine)
  containers+=("$stub")
  server=$(docker run -d --network "container:$stub" "$@" "$image")
  containers+=("$server")
  for _ in $(seq 50); do
    docker exec "$stub" curl -sk -m 2 -o /dev/null --resolve release.reactome.org:443:127.0.0.1 \
      https://release.reactome.org/ 2>/dev/null && break
    sleep 0.2
  done
  while read -r host path want; do
    got=$(docker exec "$stub" curl -sk -m 5 -o /dev/null -w '%{http_code} %{redirect_url}' \
      --resolve "$host:443:127.0.0.1" --resolve "$host:80:127.0.0.1" "$path")
    got=${got% }
    if [ "$got" != "$want" ]; then
      echo "$path: $got, not $want"
      failed=1
    fi
  done <<EOT
unknown.example https://unknown.example/ 503
wiki.example http://wiki.example/x 301 https://wiki.example/x
redirect.example https://redirect.example/a?b=1 301 https://target.example/a?b=1
release.reactome.org https://release.reactome.org/build/job/x 200
release.reactome.org https://release.reactome.org/builds/ 502
release.reactome.org https://release.reactome.org/site-local-probe 200
EOT
  return $failed
}

# reactome.org's own locations, from the site-local examples (specs/032
# contracts/site-local-nginx.md): the login chat's path goes to the port its
# example names, and the rest of /chat/ still to the repository's `chatbot`
# upstream. Run for real, with no network: a stand-in for each chat on its
# port answers with its name and the path it was sent.
production_site_local() {
  local image=$1
  shift
  local stub server failed=0 path want got
  printf 'server {\n  listen 127.0.0.1:%s;\n  location / { return 200 "%s $request_uri"; }\n}\n' \
    8000 chatbot 8001 personal >"$work/stub-chats.conf"
  stub=$(docker run -d --network none -v "$work/stub-chats.conf:/etc/nginx/conf.d/default.conf:ro" nginx:alpine)
  containers+=("$stub")
  server=$(docker run -d --network "container:$stub" "$@" "$image")
  containers+=("$server")
  for _ in $(seq 50); do
    docker exec "$stub" curl -sk -m 2 -o /dev/null --resolve reactome.org:443:127.0.0.1 \
      https://reactome.org/chat/ 2>/dev/null && break
    sleep 0.2
  done
  while read -r path want; do
    got=$(docker exec "$stub" curl -sk -m 5 --resolve reactome.org:443:127.0.0.1 "https://reactome.org$path")
    if [ "$got" != "$want" ]; then
      echo "$path: ${got:-nothing}, not $want"
      failed=1
    fi
  done <<'EOT'
/chat/personal/ personal /chat/personal/
/chat/personal/api/x?y=1 personal /chat/personal/api/x?y=1
/chat/guest/ chatbot /chat/guest/
/chat/guest/user chatbot /chat/guest/user
/chat/personally chatbot /chat/personally
EOT
  return $failed
}

# A renewal's challenge, answered from the folder certbot writes to (specs/032
# T025): compose mounts CERTBOT_WEBROOT at /var/www/certbot, where every
# configuration routes the challenge path. Without that mount the folder in the
# container is empty and a webroot renewal through this nginx fails -- which it
# did, unnoticed, until T002. Asked over plain HTTP, as the CA asks.
challenge_served() {
  local image=$1 host=$2
  shift 2
  local server token=probe-$$ got
  mkdir -p "$work/webroot/.well-known/acme-challenge"
  printf 'challenge %s' "$token" >"$work/webroot/.well-known/acme-challenge/$token"
  server=$(docker run -d --network none "$@" "$image")
  containers+=("$server")
  for _ in $(seq 50); do
    got=$(docker exec "$server" curl -s -m 2 --resolve "$host:80:127.0.0.1" \
      "http://$host/.well-known/acme-challenge/$token" 2>/dev/null) && [ -n "$got" ] && break
    sleep 0.2
  done
  if [ "$got" != "challenge $token" ]; then
    echo "http://$host/.well-known/acme-challenge/$token answered: ${got:-nothing}"
    return 1
  fi
}

# The logs reactome.org's Apache wrote, written by nginx in Apache's formats
# (specs/032 T040; common/logs.conf). Run for real, with no network: the
# deployment's image with the site-local example's log files, its folders
# mounted from here, a stand-in for the site on its port, and requests from a
# Cloudflare address (added to the stand-in's loopback) naming the visitor in
# CF-Connecting-IP, as every request to the site arrives. Each line is compared
# whole with the line Apache's format writes for it, only the time and the
# milliseconds masked (each checked for its form). Then a rotation as the
# server's logrotate makes one, with the example stanza's own postrotate: new
# lines go to the new file and its owner stays the one logrotate gave it.
apache_logs() {
  local env=$1 image=$2
  shift 2
  local lg="$work/logs-$env" stub server failed=0 got want etag n
  mkdir -p "$lg/site" "$lg/local/logs" "$lg/logs" "$lg/guest"
  cp deploy/nginx/site-local-examples/logs/apache-logs.conf "$lg/local/logs/"
  printf 'hello from the site\n' >"$lg/site/page.html"
  cat >"$lg/stub.conf" <<'EOT'
server {
  listen 127.0.0.1:4200;
  root /stub;
  if ($request_method = POST) { return 200 "posted\n"; }
  location / { try_files /page.html =404; }
}
EOT
  stub=$(docker run -d --network none --cap-add NET_ADMIN -v "$lg/stub.conf:/etc/nginx/conf.d/default.conf:ro" \
    -v "$lg/site:/stub:ro" nginx:alpine)
  containers+=("$stub")
  docker exec "$stub" ip addr add 173.245.48.1/32 dev lo
  server=$(docker run -d --network "container:$stub" "$@" -v "$lg/local:/etc/nginx/site-local:ro" \
    -v "$lg/logs:/var/log/reactome" -v "$lg/guest:/var/log/reactome-guest-ip" "$image")
  containers+=("$server")
  for _ in $(seq 50); do
    docker exec "$stub" curl -sk -m 2 -o /dev/null --resolve reactome.org:443:127.0.0.1 \
      https://reactome.org/ 2>/dev/null && break
    sleep 0.2
  done
  : >"$lg/want"
  # The readiness requests' lines are not compared.
  local skip
  skip=$(wc -l <"$lg/logs/extended_log")
  # Asks for $2 ($1 the visitor, `-` for none: from loopback, not Cloudflare),
  # with curl's options after it; adds to $lg/want the line Apache would write,
  # from what curl says it sent and received: $3 the request line, $4 the
  # referer, $5 the user agent and $6 the content length as logged.
  local ua='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
  ask() {
    local visitor=$1 url=$2 request=$3 referer=$4 agent=$5 length=$6 from=173.245.48.1 sizes code bytes sent
    local header=(-H "CF-Connecting-IP: $visitor")
    shift 6
    if [ "$visitor" = - ]; then
      from=127.0.0.1
      header=()
    fi
    sizes=$(docker exec "$stub" curl -sk --http1.1 -m 5 -o /dev/null \
      -w '%{http_code} %{size_download} %{size_request}' \
      --resolve "reactome.org:443:$from" --resolve "reactome.org:80:$from" \
      "${header[@]}" "$@" "$url")
    # size_request: the request line, headers and body, as nginx counts %I
    # (Apache counts https's encrypted bytes: a declared difference).
    read -r code bytes sent <<<"$sizes"
    [ "$bytes" != 0 ] || bytes=-
    [ "$visitor" != - ] || visitor=127.0.0.1
    printf '%s - - [TIME] "%s" %s %s "%s" "%s" "%s" "-" %s MS\n' "$visitor" "$request" "$code" "$bytes" \
      "$referer" "$agent" "$length" "$sent" >>"$lg/want"
  }
  local page=https://reactome.org/content/detail/R-HSA-1456454
  ask 203.0.113.7 "$page" 'GET /content/detail/R-HSA-1456454 HTTP/1.1' - "$ua" - -A "$ua"
  # The page's ETag, from the stand-in itself (so not logged), for a 304.
  etag=$(docker exec "$stub" curl -s -m 5 -D - -o /dev/null http://127.0.0.1:4200/ | tr -d '\r' |
    sed -n 's/^[Ee][Tt]ag: //p')
  ask 203.0.113.7 "$page" 'GET /content/detail/R-HSA-1456454 HTTP/1.1' https://reactome.org/x.css "$ua" - \
    -A "$ua" -e https://reactome.org/x.css -H "If-None-Match: $etag"
  ask 2001:db8::7 https://reactome.org/admin/x 'GET /admin/x HTTP/1.1' - "$ua" - -A "$ua"
  ask 203.0.113.7 http://reactome.org/PathwayBrowser/ 'GET /PathwayBrowser/ HTTP/1.1' - "$ua" - -A "$ua"
  ask 203.0.113.7 'https://reactome.org/content/query?q=%E6%B2%88' 'POST /content/query?q=%E6%B2%88 HTTP/1.1' \
    - "$ua" 9 -A "$ua" -d 'q=pathway'
  ask 203.0.113.7 https://reactome.org/content/detail/x 'GET /content/detail/x HTTP/1.1' - - - -H 'User-Agent:'
  # Escaped as nginx escapes, not as Apache does (a declared difference).
  ask 203.0.113.7 https://reactome.org/content/detail/x 'GET /content/detail/x HTTP/1.1' - \
    'say \x22hi\x22 \x5C \xC3\xA9' - -A 'say "hi" \ é'
  # From an address that is not Cloudflare's, the header is not believed.
  ask - https://reactome.org/content/detail/x 'GET /content/detail/x HTTP/1.1' - "$ua" - -A "$ua" \
    -H 'CF-Connecting-IP: 203.0.113.9'
  for path in /chat/guest/user '/chat/guest/user?x=1' /chat/guest/users /chat/guest/user/ /chat/guest/; do
    ask 198.51.100.4 "https://reactome.org$path" "GET $path HTTP/1.1" - "$ua" - -A "$ua"
  done
  sleep 0.5
  sed -E 's#\[[0-9]{2}/[A-Z][a-z]{2}/[0-9]{4}:[0-9]{2}:[0-9]{2}:[0-9]{2} \+0000\]#[TIME]#; s/ [0-9]+$/ MS/' \
    "$lg/logs/extended_log" 2>/dev/null | tail -n +"$((skip + 1))" >"$lg/got" || true
  if ! diff "$lg/want" "$lg/got" >"$lg/diff"; then
    echo "extended_log: lines unlike Apache's (< Apache's, > written):"
    sed 's/^/  | /' "$lg/diff"
    failed=1
  fi
  want='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\+0000 198\.51\.100\.4$'
  n=$(grep -cE "$want" "$lg/guest/guest_ip_log" 2>/dev/null || true)
  if [ "$n" != 2 ] || [ "$(wc -l <"$lg/guest/guest_ip_log")" != 2 ]; then
    echo "guest_ip_log: want two lines like $want, for /chat/guest/user with and without a query:"
    sed 's/^/  | /' "$lg/guest/guest_ip_log" 2>/dev/null
    failed=1
  fi
  # The chat's upstream is not running here, so nginx has something to say.
  if ! grep -q 'connect() failed' "$lg/logs/error_log" 2>/dev/null; then
    echo "error_log: no line for the chat upstream that refused"
    failed=1
  fi

  # A rotation as logrotate makes one (rename, `create 664 www-data <group>`),
  # then the example stanza's postrotate, run as written but for the
  # container's name.
  n=$(wc -l <"$lg/logs/extended_log")
  docker exec "$server" sh -c 'cd /var/log/reactome && for f in extended_log error_log; do
    mv $f $f-2026-12-05 && touch $f && chown 33:1001 $f && chmod 664 $f; done'
  if ! sed -n '/^ *postrotate$/,/^ *endscript$/p' deploy/nginx/site-local-examples/logs/logrotate |
    sed '1d;$d' | sed "s/websiteangular-nginx-1/$server/g" | sh >"$lg/postrotate" 2>&1; then
    echo "the example's postrotate failed:"
    sed 's/^/  | /' "$lg/postrotate"
    failed=1
  fi
  ask 203.0.113.7 "$page" 'GET /content/detail/R-HSA-1456454 HTTP/1.1' - "$ua" - -A "$ua"
  sleep 0.5
  if [ "$(wc -l <"$lg/logs/extended_log-2026-12-05")" != "$n" ] || [ "$(wc -l <"$lg/logs/extended_log")" != 1 ]; then
    echo "after the rotation, the new line went to the rotated file, or nowhere"
    failed=1
  fi
  for f in extended_log error_log; do
    got=$(stat -c '%u:%g %a' "$lg/logs/$f")
    if [ "$got" != '33:1001 664' ]; then
      echo "after the rotation, $f is $got, not 33:1001 664 as logrotate made it"
      failed=1
    fi
  done

  # %{ms}T from $request_time, for times a quick test cannot take: the map
  # itself, its input moved to the query (one line, or the test is not testing
  # what it says).
  sed 's/^map \$request_time \$apache_request_ms {$/map $arg_t $apache_request_ms {/' \
    deploy/nginx/common/logs.conf >"$lg/ms.conf"
  if [ "$(diff deploy/nginx/common/logs.conf "$lg/ms.conf" | grep -c '^>')" != 1 ]; then
    echo "logs.conf has no \`map \$request_time \$apache_request_ms {\` line to test"
    return 1
  fi
  printf 'include /test/ms.conf;\nserver {\n  listen 127.0.0.1:8099;\n  location / { return 200 "$apache_request_ms"; }\n}\n' \
    >"$lg/ms-server.conf"
  local ms
  ms=$(docker run -d --network none -v "$lg/ms.conf:/test/ms.conf:ro" \
    -v "$lg/ms-server.conf:/etc/nginx/conf.d/default.conf:ro" nginx:alpine)
  containers+=("$ms")
  for _ in $(seq 50); do
    docker exec "$ms" curl -s -m 2 -o /dev/null http://127.0.0.1:8099/ 2>/dev/null && break
    sleep 0.2
  done
  while read -r t want; do
    got=$(docker exec "$ms" curl -s -m 2 "http://127.0.0.1:8099/?t=$t")
    if [ "$got" != "$want" ]; then
      echo "%{ms}T for $t s: $got, not $want"
      failed=1
    fi
  done <<EOT
0.000 0
0.001 1
0.027 27
0.100 100
1.234 1234
10.005 10005
123.000 123000
EOT
  return $failed
}

# With no log files named, nothing changes: the image's own access log goes to
# the container's output in its own format, and no file is written.
logs_unchanged() {
  local image=$1
  shift
  local server got
  server=$(docker run -d --network none "$@" "$image")
  containers+=("$server")
  for _ in $(seq 50); do
    docker exec "$server" curl -sk -m 2 -o /dev/null --resolve reactome.org:443:127.0.0.1 \
      https://reactome.org/admin/probe 2>/dev/null && break
    sleep 0.2
  done
  sleep 0.5
  got=$(docker logs "$server" 2>/dev/null | grep -c '"GET /admin/probe HTTP/[0-9.]*" 403 [0-9]* "-" "curl/[^"]*" "-"$' || true)
  if [ "$got" = 0 ]; then
    echo "the container's output has no access line in the image's own format"
    docker logs "$server" 2>&1 | tail -3
    return 1
  fi
  got=$(docker exec "$server" find /var/log/reactome /var/log/reactome-guest-ip -type f)
  if [ -n "$got" ]; then
    echo "log files written with none named: $got"
    return 1
  fi
}

# The ORCID sign-in's callback (spec 031 FR-007): its query holds the code
# and state, which go in no log, the error log included. Run for real, with
# no network, so node is not there: every request fails upstream, and past
# the budget's burst is refused, both of which nginx logs as errors with the
# request line. A control, another of node's routes failing the same way,
# must be in the log, or the check would pass by seeing nothing.
orcid_quiet() {
  local image=$1
  shift
  local server got
  server=$(docker run -d --network none "$@" "$image")
  containers+=("$server")
  for _ in $(seq 50); do
    docker exec "$server" curl -sk -m 2 -o /dev/null --resolve reactome.org:443:127.0.0.1 \
      https://reactome.org/admin/probe 2>/dev/null && break
    sleep 0.2
  done
  docker exec "$server" sh -c '
    ask() { curl -sk -m 5 -o /dev/null --resolve reactome.org:443:127.0.0.1 "https://reactome.org$1"; }
    ask "/orcid/status?control=logged-control"
    for i in $(seq 30); do
      ask "/content/orcid/callback?code=secret-code-$i&state=secret-state-$i"
      ask "/content/orcid/callback/?code=secret-code-$i&state=secret-state-$i"
    done'
  sleep 0.5
  got=$(docker logs "$server" 2>&1)
  if ! grep -q '\[error\].*logged-control' <<<"$got"; then
    echo "no error line for the control: the check would see nothing"
    tail -3 <<<"$got"
    return 1
  fi
  if grep -q 'secret-' <<<"$got"; then
    echo "the callback's code or state reached a log:"
    grep 'secret-' <<<"$got" | head -3
    return 1
  fi
}

# dev.reactome.org on beta's host is only a front door (dev.conf, specs/035
# T014): every request but ReactomeGSA's four calls (which go straight to this
# host's Tomcat) goes to dev's own nginx on its loopback port, over TLS,
# asked under dev's name in SNI and Host alike, with the reader's address (as
# read from Cloudflare's header) in X-Forwarded-For and nothing a request chose.
# Run for real, with no network: a stand-in for dev's nginx on that port,
# answering with what it was sent, and a request arriving from a Cloudflare
# address. With the stand-in gone, the name answers 502.
front_door() {
  local image=$1
  shift
  local conf=deploy/nginx/dev.conf port stub server got want
  port=$(awk '/^upstream candidate \{/ { a = 1 } a && /^[[:space:]]*server[[:space:]]/ { sub(/;.*/, ""); n = split($2, p, ":"); print p[n]; exit }' "$conf")
  [ -n "$port" ] || { echo "no candidate upstream in $conf"; return 1; }
  printf 'server {\n  listen 127.0.0.1:%s ssl;\n  ssl_certificate /stub/cert.pem;\n  ssl_certificate_key /stub/key.pem;\n  location / {\n    default_type text/plain;\n    return 200 "host=$host sni=$ssl_server_name fwd=$http_x_forwarded_for cf=$http_cf_connecting_ip uri=$request_uri";\n  }\n}\n' \
    "$port" >"$work/stub-front-door.conf"
  mkdir -p "$work/front-door"
  cp "$work/cert.pem" "$work/key.pem" "$work/front-door/"
  chmod 644 "$work/front-door/key.pem"
  stub=$(docker run -d --network none --cap-add NET_ADMIN -v "$work/stub-front-door.conf:/etc/nginx/conf.d/default.conf:ro" \
    -v "$work/front-door:/stub:ro" nginx:alpine)
  containers+=("$stub")
  docker exec "$stub" ip addr add 173.245.48.1/32 dev lo
  server=$(docker run -d --network "container:$stub" "$@" "$image")
  containers+=("$server")
  want='host=dev.reactome.org sni=dev.reactome.org fwd=203.0.113.7 cf=203.0.113.7 uri=/content/toc?a=1'
  for _ in $(seq 50); do
    got=$(docker exec "$stub" curl -sk -m 5 --interface 173.245.48.1 --resolve dev.reactome.org:443:127.0.0.1 \
      -H 'CF-Connecting-IP: 203.0.113.7' -H 'X-Forwarded-For: 198.51.100.1' \
      'https://dev.reactome.org/content/toc?a=1' 2>/dev/null) && [ -n "$got" ] && break
    sleep 0.2
  done
  if [ "$got" != "$want" ]; then
    echo "dev's nginx was sent: ${got:-nothing}"
    echo "             not: $want"
    return 1
  fi
  # ReactomeGSA's calls never reach dev's nginx: here no Tomcat listens, so 502.
  got=$(docker exec "$stub" curl -sk -m 5 -o /dev/null -w '%{http_code}' --interface 173.245.48.1 \
    --resolve dev.reactome.org:443:127.0.0.1 -X POST \
    'https://dev.reactome.org/AnalysisService/import/form' 2>/dev/null || true)
  if [ "$got" != 502 ]; then
    echo "ReactomeGSA's import reached ${got:-nothing}, not this host's Tomcat (502 here)"
    return 1
  fi
  docker exec "$stub" nginx -s stop
  sleep 0.5
  got=$(docker exec "$server" curl -sk -m 5 -o /dev/null -w '%{http_code}' --resolve dev.reactome.org:443:127.0.0.1 \
    https://dev.reactome.org/ 2>/dev/null || true)
  if [ "$got" != 502 ]; then
    echo "with dev's nginx not running, the name answered ${got:-nothing}, not 502"
    return 1
  fi
}

# The candidate's automation rule (candidate.conf, specs/035 T013): the host
# must not be indexed, so anything announcing itself as a program is refused,
# except ReactomeGSA's four analysis calls, which reach the analysis service
# with a Python client's user agent, as its workers send them, and MCP (not
# running here, so nginx's 502 rather than its 403). Run for real, with no
# network: stand-ins for the site and the analysis service on the candidate's
# ports, each answering with its name.
candidate_automation() {
  local image=$1
  shift
  local conf=deploy/nginx/candidate.conf stub server failed=0 tls site analysis agent path want got
  tls=$(tls_port "$conf")
  site=$(awk '/^upstream site \{/ { a = 1 } a && /^[[:space:]]*server[[:space:]]/ { sub(/;.*/, ""); n = split($2, p, ":"); print p[n]; exit }' "$conf")
  analysis=$(awk '/^upstream analysis \{/ { a = 1 } a && /^[[:space:]]*server[[:space:]]/ { sub(/;.*/, ""); n = split($2, p, ":"); print p[n]; exit }' "$conf")
  printf 'server {\n  listen 127.0.0.1:%s;\n  location / { return 200 "site"; }\n}\nserver {\n  listen 127.0.0.1:%s;\n  location / { return 200 "analysis"; }\n}\n' \
    "$site" "$analysis" >"$work/stub-automation.conf"
  stub=$(docker run -d --network none -v "$work/stub-automation.conf:/etc/nginx/conf.d/default.conf:ro" nginx:alpine)
  containers+=("$stub")
  server=$(docker run -d --network "container:$stub" "$@" "$image")
  containers+=("$server")
  for _ in $(seq 50); do
    docker exec "$stub" curl -sk -m 2 -o /dev/null --resolve "dev.reactome.org:$tls:127.0.0.1" \
      "https://dev.reactome.org:$tls/" 2>/dev/null && break
    sleep 0.2
  done
  while read -r agent path want; do
    got=$(docker exec "$stub" curl -sk -m 5 -w ' %{http_code}' -A "$agent" \
      --resolve "dev.reactome.org:$tls:127.0.0.1" "https://dev.reactome.org:$tls$path" | tr -d '\n')
    case "$want" in
      403 | 502) [[ "$got" == *" $want" ]] ;;
      *) [ "$got" = "$want 200" ] ;;
    esac || {
      echo "$agent $path: $got, not $want"
      failed=1
    }
  done <<EOT
python-requests/2.32.3 /AnalysisService/identifiers/projection analysis
python-requests/2.32.3 /AnalysisService/mapping/projection/ analysis
python-requests/2.32.3 /AnalysisService/import/form analysis
python-requests/2.32.3 /AnalysisService/download/MjAyNjEyMDgxMjAwMDBfMQ%3D%3D/result.json analysis
python-requests/2.32.3 /AnalysisService/identifiers/ 403
python-requests/2.32.3 /AnalysisService/identifiers/projection/x 403
python-requests/2.32.3 /AnalysisService/download/T/result.json.gz 403
python-requests/2.32.3 /analysisservice/import/form 403
python-requests/2.32.3 /AnalysisService/Import/Form 403
python-requests/2.32.3 /PathwayBrowser/ 403
python-requests/2.32.3 /mcp 502
python-requests/2.32.3 /mcp/ 502
python-requests/2.32.3 /mcpanything 403
Mozilla/5.0(compatible;Googlebot/2.1) / 403
Mozilla/5.0(X11;Linux) / site
Mozilla/5.0(X11;Linux) /AnalysisService/identifiers/ analysis
EOT
  # The redirects nginx makes itself name the reader's address, never the
  # loopback port behind the front door, which no reader can reach.
  while read -r path want; do
    got=$(docker exec "$stub" curl -sk -m 5 -o /dev/null -w '%{http_code} %{redirect_url}' \
      --resolve "dev.reactome.org:$tls:127.0.0.1" "https://dev.reactome.org:$tls$path")
    if [ "$got" != "$want" ]; then
      echo "$path: $got, not $want"
      failed=1
    fi
  done <<EOT
/chat 302 https://dev.reactome.org/chat/
/download/ 302 https://dev.reactome.org/download-data
EOT
  return $failed
}

# The licensed FoamTree (specs/038 T039; common/routes.conf): served from the
# server's own folder where it has the file, and nginx's own 404 at once where
# it has not -- never the site's page, which the overview would wait on and
# then fail to read as a module. Run for real, with no network: a stand-in
# for the site on its port, so a request that reached the site would be seen,
# and a stand-in module, since the licensed build is never in this repository.
licensed_foamtree() {
  local env=$1 image=$2
  shift 2
  local mounts=("$@") conf="deploy/nginx/$env.conf" host site tls stub server got url
  host=$(awk '/server_name/ { n = $2 } /common\/routes\.conf/ { sub(/;$/, "", n); print n; exit }' "$conf")
  site=$(awk '/^upstream site \{/ { a = 1 } a && /^[[:space:]]*server[[:space:]]/ { sub(/;.*/, ""); n = split($2, p, ":"); print p[n]; exit }' "$conf")
  tls=$(tls_port "$conf")
  url="https://$host:$tls/reacfoam/foamtree-licensed.js"
  printf 'server {\n  listen 127.0.0.1:%s;\n  location / { return 200 "the site"; }\n}\n' "$site" >"$work/stub-foam-$env.conf"
  mkdir -p "$work/foam-local/reacfoam"
  printf 'export class FoamTree {}\n' >"$work/foam-local/reacfoam/foamtree.js"
  stub=$(docker run -d --network none -v "$work/stub-foam-$env.conf:/etc/nginx/conf.d/default.conf:ro" nginx:alpine)
  containers+=("$stub")
  # $1: the site-local folder to mount, or none.
  ask_foam() {
    local mount=()
    [ -n "${1:-}" ] && mount=(-v "$1:/etc/nginx/site-local:ro")
    server=$(docker run -d --network "container:$stub" "${mounts[@]}" "${mount[@]}" "$image")
    containers+=("$server")
    for _ in $(seq 50); do
      docker exec "$stub" curl -sk -m 2 -o /dev/null --resolve "$host:$tls:127.0.0.1" "https://$host:$tls/" 2>/dev/null && break
      sleep 0.2
    done
    got=$(docker exec "$stub" curl -sk -m 2 --resolve "$host:$tls:127.0.0.1" \
      -w ' %{http_code} %{content_type} %{time_total}' "$url" | tr -d '\n')
    docker rm -f "$server" >/dev/null
  }
  ask_foam ""
  if [[ ! "$got" =~ \ 404\ text/html\ 0\.[0-4] ]] || [[ "$got" == *"the site"* ]]; then
    echo "with no file, $url answered: ${got:-nothing} (want nginx's 404, at once)"
    return 1
  fi
  ask_foam "$work/foam-local"
  if [[ ! "$got" =~ ^export\ class\ FoamTree\ \{\}\ 200\ application/javascript ]]; then
    echo "with the file, $url answered: ${got:-nothing}"
    return 1
  fi
}

# nginx's own counters for the server's status collector (production.conf):
# answered on loopback, and on loopback alone -- the site's https server, asked
# for the same path, never gives them. Run for real, with no network.
nginx_status() {
  local image=$1
  shift
  local server got
  if ! grep -qE '^ +listen 127\.0\.0\.1:8089;$' deploy/nginx/production.conf; then
    echo "production.conf's status server does not listen on 127.0.0.1:8089 alone"
    return 1
  fi
  server=$(docker run -d --network none "$@" "$image")
  containers+=("$server")
  for _ in $(seq 50); do
    docker exec "$server" curl -s -m 2 -o /dev/null http://127.0.0.1:8089/ 2>/dev/null && break
    sleep 0.2
  done
  got=$(docker exec "$server" curl -s -m 5 http://127.0.0.1:8089/nginx_status)
  if [[ "$got" != "Active connections: "* ]] || [[ "$got" != *"Reading: "*"Writing: "*"Waiting: "* ]]; then
    echo "127.0.0.1:8089/nginx_status answered: ${got:-nothing}"
    return 1
  fi
  got=$(docker exec "$server" curl -sk -m 5 --resolve reactome.org:443:127.0.0.1 https://reactome.org/nginx_status)
  if [[ "$got" == *"Active connections"* ]]; then
    echo "the site's https server gave nginx's counters"
    return 1
  fi
}

status=0
for env in dev release production candidate; do
  # Every certificate and key the configuration names, made under $work.
  mkdir -p "$work/$env"
  # (A configuration with no certificates is fine: nothing to stand in.)
  # The release configuration's site-local examples name certificates of
  # their own, stood in for the same way.
  sources=("deploy/nginx/$env.conf")
  [ "$env" = release ] && sources+=($(find deploy/nginx/site-local-examples -name '*.conf'))
  { grep -hoE 'ssl_certificate(_key)?\s+\S+;' "${sources[@]}" || true; } |
    awk '{print $2}' | tr -d ';' | sort -u |
    while read -r file; do
      mkdir -p "$work/$env$(dirname "$file")"
      case "$file" in
        *key*) cp "$work/key.pem" "$work/$env$file" ;;
        *) cp "$work/cert.pem" "$work/$env$file" ;;
      esac
    done
  image="reactome-nginx-test:$env"
  images+=("$image")
  docker build -q -f deploy/nginx/Dockerfile --build-arg "NGINX_ENV=$env" -t "$image" . >/dev/null
  mounts=()
  # Each folder at the depth compose mounts it: /etc/ssl/cloudflare, not
  # /etc/ssl, which would hide the image's CA bundle (/etc/ssl/certs) that the
  # download proxy checks the download site's certificate against.
  for dir in "$work/$env"/etc/*/; do
    [ -d "$dir" ] || continue
    if [ "$(basename "$dir")" = ssl ]; then
      for sub in "$dir"*/; do
        [ -d "$sub" ] && mounts+=(-v "$sub:/etc/ssl/$(basename "$sub"):ro")
      done
    else
      mounts+=(-v "$dir:/etc/$(basename "$dir"):ro")
    fi
  done
  if docker run --rm --network host "${mounts[@]}" --entrypoint nginx "$image" -t 2>"$work/out"; then
    echo "ok   $env"
  else
    echo "FAIL $env"
    sed 's/^/     /' "$work/out"
    status=1
    continue
  fi
  # The release server's own configuration is mounted at run time, never
  # baked (specs/032 FR-004); the run above is the image with nothing mounted.
  # Again with every documented example in place, so an example that stops
  # loading -- or a change here that breaks one -- fails before a server
  # copies it.
  if [ "$env" = release ]; then
    if docker run --rm --network host "${mounts[@]}" \
      -v "$PWD/deploy/nginx/site-local-examples:/etc/nginx/site-local:ro" \
      --entrypoint nginx "$image" -t 2>"$work/out"; then
      echo "ok   $env with the site-local examples"
      if download_redirects "$image" 99 "${mounts[@]}" \
        -v "$PWD/deploy/nginx/site-local-examples:/etc/nginx/site-local:ro" >"$work/out" 2>&1; then
        echo "ok   $env: /download/ goes to the release the server names"
      else
        echo "FAIL $env: /download/ with the server's release named"
        sed 's/^/     /' "$work/out"
        status=1
      fi
      if download_redirects "$image" current "${mounts[@]}" >"$work/out" 2>&1; then
        echo "ok   $env: /download/ goes to the current release when none is named"
      else
        echo "FAIL $env: /download/ with no release named"
        sed 's/^/     /' "$work/out"
        status=1
      fi
      if site_local_hosts "$image" "${mounts[@]}" \
        -v "$PWD/deploy/nginx/site-local-examples:/etc/nginx/site-local:ro" >"$work/out" 2>&1; then
        echo "ok   $env: the examples' sites answer, and unknown names are still refused"
      else
        echo "FAIL $env: the site-local examples' sites"
        sed 's/^/     /' "$work/out"
        status=1
      fi
    else
      echo "FAIL $env with the site-local examples"
      sed 's/^/     /' "$work/out"
      status=1
    fi
  fi
  if [ "$env" = release ]; then
    # The folder this mounts is the one compose mounts on a host.
    if ! grep -qE '^ +- \$\{CERTBOT_WEBROOT:-[^}]+\}:/var/www/certbot:ro$' docker-compose.yml; then
      echo "FAIL $env: docker-compose.yml does not mount CERTBOT_WEBROOT at /var/www/certbot"
      status=1
    elif challenge_served "$image" release.reactome.org "${mounts[@]}" \
      -v "$work/webroot:/var/www/certbot:ro" >"$work/out" 2>&1; then
      echo "ok   $env: a renewal's challenge is served from the mounted webroot"
    else
      echo "FAIL $env: a renewal's challenge"
      sed 's/^/     /' "$work/out"
      status=1
    fi
  fi
  if [ "$env" != release ]; then
    if download_proxied "$env" "$image" "${mounts[@]}" >"$work/out" 2>&1; then
      echo "ok   $env: /download/ is the download site's, at this address"
    else
      echo "FAIL $env: /download/ through the download site"
      sed 's/^/     /' "$work/out"
      status=1
    fi
  fi
  if [ "$env" = production ]; then
    # reactome.org's own locations (production.conf's site-local/production/),
    # with every documented example in place, as for the release host above.
    if docker run --rm --network host "${mounts[@]}" \
      -v "$PWD/deploy/nginx/site-local-examples:/etc/nginx/site-local:ro" \
      --entrypoint nginx "$image" -t 2>"$work/out"; then
      echo "ok   $env with the site-local examples"
      if production_site_local "$image" "${mounts[@]}" \
        -v "$PWD/deploy/nginx/site-local-examples:/etc/nginx/site-local:ro" >"$work/out" 2>&1; then
        echo "ok   $env: /chat/personal/ goes to the example's chat, the rest of /chat/ to the chatbot"
      else
        echo "FAIL $env: the site-local examples' locations"
        sed 's/^/     /' "$work/out"
        status=1
      fi
    else
      echo "FAIL $env with the site-local examples"
      sed 's/^/     /' "$work/out"
      status=1
    fi
    if apache_logs "$env" "$image" "${mounts[@]}" >"$work/out" 2>&1; then
      echo "ok   $env: the server's log files, as Apache wrote them, and their rotation"
    else
      echo "FAIL $env: the server's log files"
      sed 's/^/     /' "$work/out"
      status=1
    fi
    if orcid_quiet "$image" "${mounts[@]}" >"$work/out" 2>&1; then
      echo "ok   $env: the ORCID callback's code and state reach no log, its failures included"
    else
      echo "FAIL $env: the ORCID callback's query in a log"
      sed 's/^/     /' "$work/out"
      status=1
    fi
    if nginx_status "$image" "${mounts[@]}" >"$work/out" 2>&1; then
      echo "ok   $env: nginx's counters on loopback for the status collector, and not on the site"
    else
      echo "FAIL $env: nginx's counters"
      sed 's/^/     /' "$work/out"
      status=1
    fi
    if logs_unchanged "$image" "${mounts[@]}" >"$work/out" 2>&1; then
      echo "ok   $env: with no log files named, the access log is the container's output, as before"
    else
      echo "FAIL $env: with no log files named"
      sed 's/^/     /' "$work/out"
      status=1
    fi
  fi
  if [ "$env" = dev ]; then
    if front_door "$image" "${mounts[@]}" >"$work/out" 2>&1; then
      echo "ok   $env: dev.reactome.org goes to dev's nginx, under its name, with the reader's address"
    else
      echo "FAIL $env: dev.reactome.org's front door"
      sed 's/^/     /' "$work/out"
      status=1
    fi
  fi
  if [ "$env" = candidate ]; then
    # The candidate includes the server's site-local/production/*.conf, as
    # production.conf does: with every documented example in place, so an
    # example that loads on production but not here fails before a server
    # copies it.
    if docker run --rm --network host "${mounts[@]}" \
      -v "$PWD/deploy/nginx/site-local-examples:/etc/nginx/site-local:ro" \
      --entrypoint nginx "$image" -t 2>"$work/out"; then
      echo "ok   $env with the site-local examples"
    else
      echo "FAIL $env with the site-local examples"
      sed 's/^/     /' "$work/out"
      status=1
    fi
    if candidate_automation "$image" "${mounts[@]}" >"$work/out" 2>&1; then
      echo "ok   $env: automation refused, but for ReactomeGSA's four analysis calls and MCP"
    else
      echo "FAIL $env: the automation rule and its exemptions"
      sed 's/^/     /' "$work/out"
      status=1
    fi
  fi
  if licensed_foamtree "$env" "$image" "${mounts[@]}" >"$work/out" 2>&1; then
    echo "ok   $env: the licensed FoamTree from the server's folder, and 404 at once without it"
  else
    echo "FAIL $env: the licensed FoamTree's path"
    sed 's/^/     /' "$work/out"
    status=1
  fi
  if client_named "$env" "$image" "${mounts[@]}" >"$work/out" 2>&1; then
    echo "ok   $env: the services behind are told the client's own address, alone"
  else
    echo "FAIL $env: a client chose the address it is counted by"
    sed 's/^/     /' "$work/out"
    status=1
  fi
done
exit $status
