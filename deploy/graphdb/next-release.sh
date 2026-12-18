#!/usr/bin/env bash
# Moves the site to the release docker-compose.yml names, and clears everything that
# held the previous one, so every page reads the new release. Run with sudo from the
# repository, after pulling the change that names the new release:
#
#   sudo bash deploy/graphdb/next-release.sh check      what serves now; changes nothing
#   sudo bash deploy/graphdb/next-release.sh fill       build the release's read-only image and
#                                                       fill its volume; starts no graph
#   sudo bash deploy/graphdb/next-release.sh switch     move to the new release (building first,
#                                                       and filling if fill has not)
#   sudo bash deploy/graphdb/next-release.sh rollback   back to what served before: the host database,
#                                                       or the previous release's image and volume
#   sudo bash deploy/graphdb/next-release.sh cleanup    once the new release is checked:
#                                                       remove the previous releases' graphs
#
# `switch` builds the release's read-only image (on the image the release published) and
# fills its volume, unless fill already has, while the current graph still serves (from a
# container of its own, so the serving one is not touched), then stops that graph, starts
# the new one, and restarts each service that holds the release in memory and ran when the
# switch began -- content-node, java-library, render, Tomcat -- clearing the figure and
# file caches, and checks each. If anything fails once the old graph is stopped, it goes back by itself. Each of
# these was a step done by hand before, and a missed restart served the previous release
# with no error.
#
# Run it inside tmux or screen: a dropped connection during the graph's start would
# otherwise end it there. (It goes back if interrupted before the graph has started,
# and says where it stopped after.)
#
# Then, where compose's NGINX_SITE_LOCAL names nginx's site-local folder, it moves the
# release /download/current/ means (that folder's download-release.map) to the release
# now serving, and reloads nginx; `rollback` moves it back.
#
# Last, by hand: purge the edge cache and warm it (printed at the end).
#
# Settings, each from the environment, today's value when unset (specs/035 T004, research
# R5), so a second compose project on one host, and a server whose units are named
# otherwise, are switched as beta is:
#   COMPOSE_PROJECT         the compose project; else compose's own COMPOSE_PROJECT_NAME,
#                           from the environment or .env; else, as compose names it, the
#                           checkout's folder in lower case, other characters and a
#                           leading - or _ dropped (websiteangular on beta). Its
#                           containers and volumes are named after it.
#   CONTENT_NODE_PORT       content-node's and java-library's ports, asked for the release
#   JAVA_LIBRARY_PORT       they serve: from the environment, else .env, as docker-compose.yml
#                           takes them (spec 035 T003); else 4400 and 4360
#   TOMCAT_UNIT             Tomcat's unit: tomcat9; its logs in TOMCAT_LOGS, else
#                           /var/log/<the unit>
#   HOST_GRAPH_UNIT         the host's own graph database's unit: neo4j
#   CONTENT_NODE_ENV_FILE   the graph's credentials file; else .content-node.env in the
#                           home of the user who ran sudo. A deploy script running this
#                           as another account gives it.
#   PREVIOUS_GRAPH_PROJECT  the compose project whose graph container served before this
#                           one's, when that is another's: dev's first release takes the
#                           graph from beta's project (specs/035 T016, research R6). Its
#                           graph is stopped before this project's starts (one port, one
#                           host's memory: never two graphs), started again by a rollback,
#                           and removed by cleanup. Unset, this project.
#
# The record of what served before (for rollback) is kept per project:
# <NEXT_RELEASE_STATE_DIR, else /var/lib/reactome-next-release>/<project>.state, unless
# NEXT_RELEASE_STATE names the file. The single record an earlier version kept there
# (`state`) is taken in by a project that takes the graph from no other, which before
# dev beside beta was the only project switched on a host.
set -euo pipefail
# Run as `... | tee log` and the session lost, a write into the dead pipe killed the
# script outright (SIGPIPE), a rollback included; ignored, the write just fails.
trap '' PIPE

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
compose_file="$repo/docker-compose.yml"
user_home="$(getent passwd "${SUDO_USER:-root}" | cut -d: -f6)"
# compose's default for this is under ~, which is root's home under sudo.
export CONTENT_NODE_ENV_FILE="${CONTENT_NODE_ENV_FILE:-$user_home/.content-node.env}"
TOMCAT_UNIT="${TOMCAT_UNIT:-tomcat9}"
HOST_GRAPH_UNIT="${HOST_GRAPH_UNIT:-neo4j}"
GRAPH_WAIT="${GRAPH_WAIT:-600}"
SERVICE_WAIT="${SERVICE_WAIT:-600}"
TOMCAT_LOGS="${TOMCAT_LOGS:-/var/log/$TOMCAT_UNIT}"
# The record kept before this folder (in a shared one), taken in by state_dir.
OLD_STATE="${NEXT_RELEASE_OLD_STATE:-/var/tmp/reactome-next-release.state}"
# compose's settings, read for the keys below alone, never sourced.
COMPOSE_ENV="${NEXT_RELEASE_COMPOSE_ENV:-$repo/.env}"

# Writing never stops the script: after a dropped connection every write fails, and
# under set -e the first one ended it wherever it was, a rollback included.
say() { printf '\n== %s\n' "$*" || true; }
note() { printf '  %s\n' "$*" || true; }
die() { printf 'STOPPED: %s\n' "$*" >&2 || true; exit 2; }

# A compose setting as compose takes it: the environment's, else the .env's (its last
# line for the key, quotes and a trailing comment taken off). Nothing when neither sets it.
compose_setting() {
  local key="$1" value=''
  if [ -n "${!key+set}" ]; then
    value="${!key}"
  elif [ -f "$COMPOSE_ENV" ]; then
    value="$(sed -nE "s/^[[:space:]]*(export[[:space:]]+)?$key=(.*)\$/\\2/p" "$COMPOSE_ENV" 2>/dev/null | tail -1 || true)"
    case "$value" in
      \"*) value="$(printf '%s' "$value" | sed -E 's/^"([^"]*)".*$/\1/')" ;;
      \'*) value="$(printf '%s' "$value" | sed -E "s/^'([^']*)'.*\$/\\1/")" ;;
      *) value="$(printf '%s' "$value" | sed -E 's/(^|[[:space:]]+)#.*$//; s/[[:space:]]+$//')" ;;
    esac
  fi
  printf '%s\n' "$value"
}

# The compose project, whose containers are <project>-<service>-1 and volumes
# <project>_<volume>; given to compose too, so the two never disagree. Unset, the name
# compose itself gives the checkout (its folder's name, lower case, without other
# characters, nor a leading - or _): a second checkout in a folder of another name is not
# taken for the first's project. (Like compose, it does not tell apart two folders of
# one name; nor does it read a top-level `name:`, which docker-compose.yml has none of.)
project="${COMPOSE_PROJECT:-$(compose_setting COMPOSE_PROJECT_NAME)}"
if [ -z "$project" ]; then
  project="$(basename "$repo" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9_-]//g; s/^[_-]*//')"
fi
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die "the compose project is not a compose project name: ${project:-nothing}"
content_node_port="$(compose_setting CONTENT_NODE_PORT)"
content_node_port="${content_node_port:-4400}"
java_library_port="$(compose_setting JAVA_LIBRARY_PORT)"
java_library_port="${java_library_port:-4360}"
[[ $content_node_port =~ ^[0-9]+$ ]] || die "CONTENT_NODE_PORT is not a port: $content_node_port"
[[ $java_library_port =~ ^[0-9]+$ ]] || die "JAVA_LIBRARY_PORT is not a port: $java_library_port"
# The project whose graph served before this one's (the setting, above).
from_project="${PREVIOUS_GRAPH_PROJECT:-$project}"
[[ $from_project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die "PREVIOUS_GRAPH_PROJECT is not a compose project name: $from_project"
handover=''
[ "$from_project" = "$project" ] || handover=yes

# What served before the switch, for rollback, with the override rollback writes: in a
# directory only root can write to, outside the checkout; one record per project, so one
# project's record is never read as another's.
STATE_FOLDER="${NEXT_RELEASE_STATE_DIR:-/var/lib/reactome-next-release}"
STATE="${NEXT_RELEASE_STATE:-$STATE_FOLDER/$project.state}"
# The one record an earlier version kept in that folder, for every project; none to look
# for when the record's file is given.
SHARED_STATE="$STATE_FOLDER/state"
[ -z "${NEXT_RELEASE_STATE:-}" ] || SHARED_STATE=''
# What ran when the switch began (record_running), beside the record.
RUNNING="$STATE.running"

release="$(sed -nE 's/^ *image: reactome\/graphdb_readonly:Release([0-9]+) *$/\1/p' "$compose_file")"
[ -n "$release" ] || die "docker-compose.yml names no reactome/graphdb_readonly:ReleaseNN"

dc() { (cd "$repo" && COMPOSE_PROJECT_NAME="$project" docker compose "$@"); }

# The top-level `release` of the JSON object on standard input, or nothing: never one in
# an object or list within it. The outer braces taken off, every inner object and list is
# dropped, innermost first, before the key is read; a top-level null is nothing. For
# java-library's health report, which has no plain answer. (Greedy, it once took the last
# "release" in a report, which can be another key's.)
top_release() {
  sed -nE -e 's/^[[:space:]]*\{(.*)\}[[:space:]]*$/\1/' -e ':a' -e 's/\{[^{}]*\}//g' -e 's/\[[^][]*\]//g' -e 'ta' \
    -e 's/^(.*,)?"release":"?([0-9]+)"?(,.*)?$/\2/p' | head -1
}

# The release a service answers, or nothing.
answer() {
  local body
  body="$(curl -s -m 20 "$1" 2>/dev/null || true)"
  case "$2" in
    json) printf '%s' "$body" | top_release ;;
    *) printf '%s' "$body" | grep -E '^[0-9]+$' || true ;;
  esac
}
# content-node's release as the content service's version answers it (plain digits),
# not out of its health report.
content_node() { answer "http://127.0.0.1:$content_node_port/ContentService/data/database/version" plain; }
java_library() { answer "http://127.0.0.1:$java_library_port/health" json; }
contentservice() { answer http://127.0.0.1:8080/ContentService/data/database/version plain; }
analysis() { answer http://127.0.0.1:8080/AnalysisService/database/version plain; }

# Waits until $1 (a function) answers $release, for at most $2 seconds.
wait_for() {
  local what="$1" limit="$2" got="" waited=0
  while [ "$waited" -lt "$limit" ]; do
    got="$("$what")"
    [ "$got" = "$release" ] && { note "$what answers $release"; return 0; }
    sleep 5
    waited=$((waited + 5))
  done
  note "$what answers ${got:-nothing}, not $release, after ${limit}s"
  return 1
}

# Waits until a compose service's container reports healthy, for at most $2 seconds.
wait_healthy() {
  local service="$1" limit="$2" state="" waited=0
  while [ "$waited" -lt "$limit" ]; do
    state="$(docker inspect -f '{{.State.Health.Status}}' "$project-$service-1" 2>/dev/null || true)"
    [ "$state" = healthy ] && { note "$service healthy"; return 0; }
    sleep 5
    waited=$((waited + 5))
  done
  note "$service is ${state:-not running}, not healthy, after ${limit}s"
  return 1
}

host_neo4j_active() { systemctl is-active --quiet "$HOST_GRAPH_UNIT" 2>/dev/null; }
# The previous project's graph container, when it is another project's, and whether it runs.
from_graph="$from_project-graphdb-1"
from_graph_running() { [ -n "$handover" ] && [ "$(docker inspect -f '{{.State.Running}}' "$from_graph" 2>/dev/null)" = true ]; }
port_listening() { [ -n "$(ss -Hltn 'sport = :7687' 2>/dev/null)" ]; }

clear_volume() {
  # The service's own image, so nothing is pulled; as root, so every file goes.
  local volume="$1" image="$2"
  docker run --rm --pull never --user 0 --entrypoint sh -v "$volume:/cache" "$image" \
    -c 'rm -rf /cache/* /cache/.[!.]* 2>/dev/null; [ -z "$(ls -A /cache)" ]' || {
    note "could not clear $volume"
    return 1
  }
  note "cleared $volume"
}

restart_with_cleared_cache() {
  local service="$1" volume="$2" image
  image="$(docker inspect -f '{{.Config.Image}}' "$project-$service-1")" || return 1
  dc stop "$service" >/dev/null || return 1
  clear_volume "${project}_$volume" "$image" || return 1
  dc up -d "$service" >/dev/null || return 1
}

# A restart starts what was stopped, and a switch before the stack's services run (a
# server's first move, research R7) must neither fail on them nor start them. So what ran
# is recorded before the switch changes anything, and only that is restarted, then or by
# a rollback: asked again later, a service the switch itself stopped (to clear its cache)
# would look like one that never ran, and be left stopped. A second run of an interrupted
# switch keeps the first run's record. One that did not run has its cache cleared, so it
# starts on the new release whenever it starts.
service_running() { [ "$(docker inspect -f '{{.State.Running}}' "$project-$1-1" 2>/dev/null)" = true ]; }
service_exists() { docker inspect -f '{{.State.Status}}' "$project-$1-1" >/dev/null 2>&1; }
tomcat_running() { systemctl is-active --quiet "$TOMCAT_UNIT" 2>/dev/null; }
not_running() { note "$1 did not run when the switch began: left as it is (it reads the release when it starts)"; }

record_running() {
  grep -qx "release=$release" "$RUNNING" 2>/dev/null && return 0
  local service
  {
    printf 'release=%s\n' "$release"
    for service in content-node java-library render; do
      service_running "$service" && printf '%s\n' "$service"
    done
    tomcat_running && printf 'tomcat\n'
    true
  } > "$RUNNING.new" && mv "$RUNNING.new" "$RUNNING" || die "could not write $RUNNING"
}
# Whether $1 (a compose service, or tomcat) ran when the switch began. Without a record of
# this release's switch (a rollback after a switch that ended, or a record another
# release's switch left), whether it runs now.
was_running() {
  if grep -qx "release=$release" "$RUNNING" 2>/dev/null; then
    grep -qx "$1" "$RUNNING"
  elif [ "$1" = tomcat ]; then
    tomcat_running
  else
    service_running "$1"
  fi
}

# Restarts a cached service that ran, or clears the cache of one that did not: with its
# container's image, or, with no container, the release's graph image (both have sh).
refresh_cached() {
  local service="$1" volume="$2" image=''
  if was_running "$service"; then
    restart_with_cleared_cache "$service" "$volume"
    return
  fi
  not_running "$service"
  if service_exists "$service"; then
    image="$(docker inspect -f '{{.Config.Image}}' "$project-$service-1")" || return 1
  elif docker volume inspect "${project}_$volume" >/dev/null 2>&1; then
    image="reactome/graphdb_readonly:Release$release"
  fi
  [ -z "$image" ] || clear_volume "${project}_$volume" "$image"
}

# nginx's site-local folder, as compose takes it (compose_setting), a relative path from
# the checkout. Nothing when neither sets it.
site_local() {
  local value
  value="$(compose_setting NGINX_SITE_LOCAL)"
  [ -n "$value" ] || return 0
  case "$value" in /*) ;; *) value="$repo/$value" ;; esac
  printf '%s\n' "$value"
}

# The one line of download-release.map that names a release: `<host> <NN>;`, alone on
# its line. Comments and blank lines around it are kept.
map_line='^[[:space:]]*([^[:space:];#]+)[[:space:]]+([0-9]+);[[:space:]]*$'

# Reads the site-local folder's download-release.map into map_folder (empty: no folder
# set), map_file (empty: none there), and then map_host and map_release, or map_problem.
read_download_map() {
  local lines count
  map_folder='' map_file='' map_host='' map_release='' map_problem=''
  map_folder="$(site_local)"
  [ -n "$map_folder" ] || return 0
  [ -e "$map_folder/download-release.map" ] || [ -L "$map_folder/download-release.map" ] || return 0
  map_file="$map_folder/download-release.map"
  if [ -L "$map_file" ] || [ ! -f "$map_file" ]; then
    map_problem="is not a plain file"
    return 0
  fi
  if ! lines="$(grep -vE '^[[:space:]]*(#.*)?$' "$map_file" 2>/dev/null)"; then
    [ -r "$map_file" ] || { map_problem="cannot be read"; return 0; }
  fi
  count="$(printf '%s' "$lines" | grep -c '' || true)"
  if [ "$count" != 1 ]; then
    map_problem="holds $count lines naming a release, not one"
  elif [[ $lines =~ $map_line ]]; then
    map_host="${BASH_REMATCH[1]}"
    map_release="${BASH_REMATCH[2]}"
  else
    map_problem="its line is not \`<host> <release>;\` with the release a number: $lines"
  fi
}

nginx_running() { [ "$(docker inspect -f '{{.State.Running}}' "$project-nginx-1" 2>/dev/null)" = true ]; }

# Set when /download/current/ could not be moved, so the end of a switch says it again.
download_warning=''
download_warn() {
  download_warning="$*"
  note "WARNING: $*"
}

# Moves /download/current/ to release $1: the map's line rewritten in a file of its own
# in the same folder, given the old one's owner and mode, and moved into its place, so
# nginx never reads half a file; the old one kept beside it until nginx has taken the new
# one. Never fails the caller: the graph has already moved, and this says what to do.
# Its temporary files are named so nginx's includes (download-release.map*, *.conf) never
# read them.
set_download_release() {
  local to="$1" dir tmp backup checked
  say "/download/current/"
  read_download_map
  local by_hand="name the release in its site-local folder's download-release.map by hand (deploy/nginx/README.md, /download/; deploy/release-server/README.md, 9)"
  if [ -z "$map_folder" ]; then
    note "not managed here: NGINX_SITE_LOCAL is not set. Where this host's nginx serves /download/,"
    note "$by_hand"
    return 0
  fi
  if [ -z "$map_file" ]; then
    note "not managed here: $map_folder holds no download-release.map (nothing created)."
    note "Where this host's nginx serves /download/, $by_hand"
    return 0
  fi
  if [ -n "$map_problem" ]; then
    download_warn "$map_file left as it is: it $map_problem; $by_hand"
    return 0
  fi
  if ! [[ $to =~ ^[0-9]+$ ]]; then
    download_warn "the release now serving is not known (content-node answers ${to:-nothing}): $map_file still names $map_release; $by_hand"
    return 0
  fi
  if [ "$map_release" = "$to" ]; then
    note "download-release.map already names release $to ($map_host)"
    return 0
  fi
  dir="$(dirname "$map_file")"
  tmp="$(mktemp "$dir/.next-release.XXXXXX" 2>/dev/null)" || {
    download_warn "could not write in $dir: $map_file still names $map_release, not $to; $by_hand"
    return 1
  }
  backup="$(mktemp "$dir/.next-release.XXXXXX" 2>/dev/null)" || {
    rm -f "$tmp"
    download_warn "could not write in $dir: $map_file still names $map_release, not $to; $by_hand"
    return 1
  }
  checked="$(sed -E "s/$map_line/\\1 $to;/" "$map_file" 2>/dev/null > "$tmp" &&
    grep -vE '^[[:space:]]*(#.*)?$' "$tmp")"
  if [ "$checked" != "$map_host $to;" ] ||
    ! cp -p "$map_file" "$backup" ||
    ! chown --reference="$map_file" "$tmp" ||
    ! chmod --reference="$map_file" "$tmp" ||
    ! mv -f "$tmp" "$map_file"; then
    rm -f "$tmp" "$backup"
    download_warn "could not rewrite $map_file: it still names $map_release, not $to; $by_hand"
    return 1
  fi
  note "download-release.map names release $to ($map_host), was $map_release"
  if ! nginx_running; then
    rm -f "$backup"
    note "nginx is not running: it reads the line when it starts"
    return 0
  fi
  local tested
  if ! tested="$(dc exec -T nginx nginx -t 2>&1)"; then
    if mv -f "$backup" "$map_file"; then
      download_warn "nginx -t failed with the new line, so $map_file is back to release $map_release and nginx was not reloaded: /download/current/ is release $map_release, not $to"
    else
      download_warn "nginx -t failed with the new line, and the old file could not be put back (it is $backup): nginx was not reloaded; fix $map_file before anything reloads nginx"
    fi
    printf '%s\n' "$tested" | sed 's/^/    /' || true
    return 1
  fi
  rm -f "$backup"
  if ! dc exec -T nginx nginx -s reload >/dev/null 2>&1; then
    download_warn "$map_file names release $to, but nginx could not be reloaded: docker compose exec nginx nginx -s reload"
    return 1
  fi
  note "nginx reloaded: /download/current/ is release $to"
}

# What /download/current/ is, for status.
download_status() {
  read_download_map
  if [ -z "$map_folder" ]; then
    note "/download/current/: not managed here (NGINX_SITE_LOCAL is not set)"
  elif [ -z "$map_file" ]; then
    note "/download/current/: not managed here ($map_folder holds no download-release.map)"
  elif [ -n "$map_problem" ]; then
    note "/download/current/: WARNING: $map_file $map_problem"
  elif [ "$map_release" = "$release" ]; then
    note "/download/current/: release $map_release ($map_host), as docker-compose.yml names"
  else
    note "/download/current/: release $map_release ($map_host), NOT docker-compose.yml's $release"
  fi
}

status() {
  say "Release $release named by docker-compose.yml"
  if host_neo4j_active; then note "host Neo4j: active"; else note "host Neo4j: not active"; fi
  note "graphdb container: $(docker inspect -f '{{.Config.Image}} {{.State.Status}}' "$project-graphdb-1" 2>/dev/null || echo none)"
  [ -z "$handover" ] ||
    note "$from_project's graphdb container: $(docker inspect -f '{{.Config.Image}} {{.State.Status}}' "$from_graph" 2>/dev/null || echo none)"
  note "listening on 7687: $(ss -Hltnp 'sport = :7687' 2>/dev/null | sed -nE 's/.*users:\(\("([^"]+)".*/\1/p' | sort -u | tr '\n' ' ')"
  note "content-node: $(content_node)   java-library: $(java_library)   ContentService: $(contentservice)   AnalysisService: $(analysis)"
  note "free on /: $(df -h --output=avail / | tail -1 | tr -d ' ')"
  if [ -f "$STATE" ]; then
    note "before the last switch: $(tr '\n' ' ' < "$STATE")"
  elif [ -z "$handover" ] && [ -n "$SHARED_STATE" ] && [ -f "$SHARED_STATE" ]; then
    note "before the last switch (moved on the next switch, rollback or cleanup): $(tr '\n' ' ' < "$SHARED_STATE")"
  elif [ -z "$handover" ] && [ -f "$OLD_STATE" ]; then
    note "before the last switch (moved on the next switch, rollback or cleanup): $(tr '\n' ' ' < "$OLD_STATE")"
  elif [ -d "$(dirname "$STATE")" ] && [ ! -r "$(dirname "$STATE")" ]; then
    note "the record of what served before is root's: run check with sudo to see it"
  fi
  if [ -f "$RUNNING" ]; then
    note "a switch left a record of what ran when it began ($(tr '\n' ' ' < "$RUNNING")):"
    note "switch or rollback for that release restarts what it names; cleanup removes it"
  fi
  download_status || true
  return 0
}

# Every step is checked here: this runs inside `if`, where `set -e` does not stop it.
restart_services() {
  say "Restarting what holds the release in memory, and clearing its caches"
  if was_running content-node; then
    dc restart content-node >/dev/null || return 1
    wait_for content_node "$SERVICE_WAIT" || return 1
  else
    not_running content-node
  fi
  refresh_cached java-library java-library-cache || return 1
  ! was_running java-library || wait_for java_library "$SERVICE_WAIT" || return 1
  # Figures are cached by what was asked for, not by release, so an old figure
  # would be served for the new release until cleared.
  refresh_cached render render-cache || return 1
  ! was_running render || wait_healthy render "$SERVICE_WAIT" || return 1
  if ! was_running tomcat; then
    not_running "Tomcat ($TOMCAT_UNIT)"
    return 0
  fi
  # Only what Tomcat writes from this restart on: read whole, catalina.out's old
  # lines raised the warning on every switch.
  local since file
  local -A size=()
  since="$(date '+%Y-%m-%d %H:%M:%S')"
  for file in "$TOMCAT_LOGS"/*; do
    [ -f "$file" ] && size[$file]="$(stat -c %s "$file")"
  done
  systemctl restart "$TOMCAT_UNIT" || return 1
  wait_for contentservice "$SERVICE_WAIT" || return 1
  note "AnalysisService answers $(analysis) (from its own analysis file, not the graph)"
  if { journalctl -u "$TOMCAT_UNIT" --since "$since" 2>/dev/null
    for file in "$TOMCAT_LOGS"/*; do
      [ -f "$file" ] && tail -c "+$((${size[$file]:-0} + 1))" "$file" 2>/dev/null
    done
    # Under pipefail the loop's last test would otherwise decide, not grep.
    true; } |
    grep 'no longer accepts writes' >/dev/null; then
    note "WARNING: a web application tried to write to the read-only graph (journalctl -u $TOMCAT_UNIT, $TOMCAT_LOGS)"
  fi
}

rolled_back=''
# The graph release a rollback went back to, when it knows it (the host database's
# it does not: content-node is asked).
restored_release=''
do_rollback() {
  # Not to be cut short, and first, before anything else can be interrupted: a second
  # Ctrl-C here stopped the graph and never started what served before.
  trap '' INT TERM HUP
  # Once only: a rollback that itself fails must not start another.
  [ -z "$rolled_back" ] || return 1
  rolled_back=yes
  set +e
  say "Rolling back"
  local serves=yes other
  other="$(sed -nE 's/^previous_project=([a-z0-9][a-z0-9_-]*)$/\1/p' "$STATE" 2>/dev/null | head -1 || true)"
  if grep -qx 'host_neo4j=active' "$STATE" 2>/dev/null; then
    rollback_to_host || serves=''
  elif [ -n "$other" ] && [ "$other" != "$project" ]; then
    rollback_to_project "$other" || serves=''
  elif ! rollback_to_previous_release; then
    note "nothing here to go back to: neither the host database nor a previous release's"
    note "image and volume; to return to one, check out its docker-compose.yml and run switch again"
    rm -f "$RUNNING"
    status
    return 1
  fi
  # The services read the release at start: restart them on the graph that serves now,
  # and drop figures made from the release being left.
  local service
  for service in content-node java-library; do
    if was_running "$service"; then dc restart "$service" >/dev/null 2>&1; else not_running "$service"; fi
  done
  refresh_cached render render-cache
  if was_running tomcat; then systemctl restart "$TOMCAT_UNIT"; else not_running "Tomcat ($TOMCAT_UNIT)"; fi
  rm -f "$RUNNING"
  sleep 30
  status
  # Nothing serving the graph's port is a failed rollback, whatever else it restarted.
  [ -n "$serves" ]
}

rollback_to_host() {
  dc stop graphdb >/dev/null 2>&1
  systemctl enable "$HOST_GRAPH_UNIT" >/dev/null 2>&1
  if ! systemctl start "$HOST_GRAPH_UNIT"; then
    note "the host database did not start: see journalctl -u $HOST_GRAPH_UNIT"
  fi
  local waited=0
  until port_listening || [ "$waited" -ge 300 ]; do
    sleep 5
    waited=$((waited + 5))
  done
  if port_listening; then
    note "host database listening on 7687"
  else
    # The graph was stopped first, and the host database did not come back. The
    # container is the release being switched to, which failed a check: better that
    # than an empty port, and said as such. The host database is disabled again, or
    # both would want the port at the next boot.
    note "nothing listening on 7687 after 300s: stopping the host database, then starting the"
    note "graph container again (release $release, the one being switched to)"
    # Stopped, not only disabled: a host database slow to start would otherwise come up
    # beside the container, and the host cannot hold two graphs (research R5, R7).
    if ! systemctl stop "$HOST_GRAPH_UNIT"; then
      note "the host database could not be stopped, so the graph container is not started"
      note "(never two graphs): nothing may serve 7687; see journalctl -u $HOST_GRAPH_UNIT"
      return 1
    fi
    systemctl disable "$HOST_GRAPH_UNIT" >/dev/null 2>&1 || true
    if dc start graphdb >/dev/null 2>&1; then
      restored_release="$release"
    else
      note "it could not be started either: nothing serves 7687"
      return 1
    fi
  fi
}

# The graph of the project that served before this one's (PREVIOUS_GRAPH_PROJECT), started
# again as it was: its container and volume are kept until cleanup. This project's graph
# is stopped first, and the other's is not started unless it stopped (never two graphs).
from_stop_issued=''
rollback_to_project() {
  local other="$1" previous since waited=0
  previous="$(sed -nE 's/^previous_release=([0-9]+)$/\1/p' "$STATE" 2>/dev/null | head -1 || true)"
  if ! dc stop graphdb >/dev/null 2>&1; then
    note "this project's graph could not be stopped, so $other's is not started again"
    note "(never two graphs): see docker ps"
    return 1
  fi
  # A stop this run asked for goes on without it (an interrupted `docker stop` ends only
  # the client): until that graph has stopped, running says nothing about serving.
  if [ -n "$from_stop_issued" ]; then
    while [ "$(docker inspect -f '{{.State.Running}}' "$other-graphdb-1" 2>/dev/null)" = true ] &&
      [ "$waited" -lt 150 ]; do
      sleep 5
      waited=$((waited + 5))
    done
    waited=0
  fi
  if [ "$(docker inspect -f '{{.State.Running}}' "$other-graphdb-1" 2>/dev/null)" = true ]; then
    note "$other's graph already serves"
    restored_release="$previous"
    return 0
  fi
  since="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  docker start "$other-graphdb-1" >/dev/null 2>&1 || {
    note "$other's graph ($other-graphdb-1) could not be started again"
    return 1
  }
  until docker logs --since "$since" "$other-graphdb-1" 2>&1 | grep 'Started\.$' >/dev/null; do
    if [ "$(docker inspect -f '{{.State.Running}}' "$other-graphdb-1" 2>/dev/null)" != true ] || [ "$waited" -ge "$GRAPH_WAIT" ]; then
      note "$other's graph did not start again"
      return 1
    fi
    sleep 5
    waited=$((waited + 5))
  done
  restored_release="$previous"
  note "$other's graph serves again${previous:+ (release $previous)}; this project's docker-compose.yml"
  note "still names $release, and its graph is stopped"
}

# The release that served before this switch, from its own image and volume (kept until
# cleanup), through compose with an override naming them, so the container is the one
# compose manages. docker-compose.yml still names the new release afterwards.
rollback_to_previous_release() {
  local previous
  previous="$(sed -nE 's/^previous_release=([0-9]+)$/\1/p' "$STATE" 2>/dev/null | head -1 || true)"
  [ -n "$previous" ] || return 1
  docker image inspect "reactome/graphdb_readonly:Release$previous" >/dev/null 2>&1 || return 1
  docker volume inspect "${project}_graphdb-release$previous" >/dev/null 2>&1 || return 1
  local override="$STATE.release$previous.yml"
  printf '%s\n' \
    'services:' \
    '  graphdb:' \
    "    image: reactome/graphdb_readonly:Release$previous" \
    '    build:' \
    '      args:' \
    "        GRAPHDB_IMAGE: public.ecr.aws/reactome/graphdb:Release$previous" \
    '    volumes:' \
    "      - graphdb-release$previous:/var/lib/neo4j/data" \
    'volumes:' \
    "  graphdb-release$previous: {}" > "$override" || {
    note "could not write $override"
    return 1
  }
  if [ "$(docker inspect -f '{{.Config.Image}} {{.State.Running}}' "$project-graphdb-1" 2>/dev/null)" = "reactome/graphdb_readonly:Release$previous true" ]; then
    note "release $previous already serves"
    restored_release="$previous"
    return 0
  fi
  local since waited=0
  since="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  dc -f docker-compose.yml -f "$override" up -d --no-build graphdb >/dev/null 2>&1 || {
    note "release $previous could not be started again"
    return 1
  }
  until docker logs --since "$since" "$project-graphdb-1" 2>&1 | grep 'Started\.$' >/dev/null; do
    if [ "$(docker inspect -f '{{.State.Running}}' "$project-graphdb-1" 2>/dev/null)" != true ] || [ "$waited" -ge "$GRAPH_WAIT" ]; then
      note "release $previous did not start again"
      return 1
    fi
    sleep 5
    waited=$((waited + 5))
  done
  restored_release="$previous"
  note "release $previous serves again; docker-compose.yml still names $release:"
  note "revert that change before anything runs docker compose up (override kept: $override)"
}

# The state's directory: made private if new, and refused if anyone else could write
# to it -- never chmod-ed, which run as root on a chosen /tmp would have locked the host
# out of it. A record an earlier version of this script left in a shared directory is
# taken in only if it is a plain file this user owns, and only its well-formed lines.
state_dir() {
  local dir owner mode
  dir="$(dirname "$STATE")"
  [ -d "$dir" ] || mkdir -m 700 -p "$dir" || die "could not make $dir"
  owner="$(stat -c %u "$dir")" || die "could not read $dir"
  mode="$(stat -c %a "$dir")" || die "could not read $dir"
  [ "$owner" = "$EUID" ] && [ $((8#$mode & 8#022)) = 0 ] ||
    die "$dir is not yours alone (owner $owner, mode $mode): choose another NEXT_RELEASE_STATE"
  # Earlier records were one per host, written for the only project switched on it. A
  # project taking the graph from another (PREVIOUS_GRAPH_PROJECT) hands them to that one,
  # whose they are, and never takes them; any other takes them unless another project on
  # this host has a graph container, so a project that never ran one (dev before its first
  # release, run without the setting) does not read beta's record as its own. With one
  # project on the host, as before, they are taken in as before, its container or none.
  local owner_state="$STATE" owner_running="$RUNNING" others
  if [ -n "$handover" ]; then
    [ -n "$SHARED_STATE" ] || return 0
    owner_state="$STATE_FOLDER/$from_project.state"
    owner_running="$owner_state.running"
  elif [ -e "${SHARED_STATE:-/nonexistent}" ] || [ -e "${SHARED_STATE:-/nonexistent}.running" ] || [ -e "$OLD_STATE" ]; then
    # Asked only when there is an earlier record to take in.
    others="$(docker ps -a --filter label=com.docker.compose.service=graphdb \
      --format '{{.Label "com.docker.compose.project"}}' 2>/dev/null | grep -vx "$project" || true)"
    if [ -n "$others" ]; then
      note "earlier records left where they are: the graph containers of other projects ($(printf '%s' "$others" | tr '\n' ' ')) may be theirs"
      return 0
    fi
  fi
  # The folder's single record, from before records were per project, and its record of
  # what ran, each on its own: in this folder already, root's alone, so moved as they are.
  if [ -n "$SHARED_STATE" ] && [ "$SHARED_STATE" != "$owner_state" ]; then
    if [ ! -f "$owner_state" ] && [ -f "$SHARED_STATE" ] && [ ! -L "$SHARED_STATE" ]; then
      mv "$SHARED_STATE" "$owner_state" || die "could not move $SHARED_STATE to $owner_state"
      note "the record of what served before moved to $owner_state"
    fi
    if [ ! -f "$owner_running" ] && [ -f "$SHARED_STATE.running" ] && [ ! -L "$SHARED_STATE.running" ]; then
      mv "$SHARED_STATE.running" "$owner_running" || die "could not move $SHARED_STATE.running to $owner_running"
      note "the record of what ran when a switch began moved to $owner_running"
    fi
  fi
  [ -z "$handover" ] || return 0
  if [ -f "$OLD_STATE" ] && [ ! -L "$OLD_STATE" ] && [ ! -f "$STATE" ] &&
    [ "$(stat -c '%u:%h' "$OLD_STATE")" = "$EUID:1" ]; then
    # The old file goes only once its record is safely in place: kept if nothing in it
    # was a record, or the write failed (a full disk lost it).
    local record
    record="$(grep -E '^(host_neo4j=(active|inactive)|previous_release=[0-9]+)$' "$OLD_STATE" || true)"
    if [ -z "$record" ]; then
      note "$OLD_STATE holds no record; left as it is"
    elif printf '%s\n' "$record" > "$STATE.new" && mv "$STATE.new" "$STATE"; then
      rm -f "$OLD_STATE"
      note "the record of what served before moved to $STATE"
    else
      rm -f "$STATE.new" 2>/dev/null || true
      die "could not write $STATE; the record stays in $OLD_STATE"
    fi
  fi
}

# Builds the release's read-only image (on the image the release published) and fills its
# volume, from a container of its own: the graph that serves is not touched, and no graph
# is started. `switch` runs it too, building again and filling only a volume fill has not;
# run on its own, it is the part of a release that can be done days ahead (research R5, R7).
do_fill() {
  if ! docker volume inspect "${project}_graphdb-release$release" >/dev/null 2>&1; then
    local free_kb
    free_kb="$(df --output=avail -k / | tail -1 | tr -d ' ')"
    [ "$free_kb" -gt $((5 * 1024 * 1024)) ] || die "under 5 GB free: the new graph's volume needs 3.2 GB (run cleanup, or free space)"
  fi

  say "Building the read-only image on the release's, and filling its volume"
  dc build --pull graphdb
  local volume="${project}_graphdb-release$release"
  local filled=/var/lib/neo4j/data/.next-release-filled
  local marked=''
  if docker volume inspect "$volume" >/dev/null 2>&1; then
    # Asked for an answer, so a Docker error is not taken for "not filled", which would
    # remove the volume.
    marked="$(docker run --rm --entrypoint sh -v "$volume:/var/lib/neo4j/data" "reactome/graphdb_readonly:Release$release" \
      -c "if test -f $filled; then echo yes; else echo no; fi" 2>/dev/null || true)"
    case "$marked" in
      yes | no) ;;
      *) die "could not look inside $volume (docker run failed); nothing was changed" ;;
    esac
  fi
  if [ "$marked" = no ]; then
    # Not marked filled. The graph's own container was given it filled by Docker; any
    # other (a filler of ours killed part way) proves nothing.
    if [ -n "$(docker ps -aq --filter "volume=$volume" --filter label=com.docker.compose.service=graphdb)" ]; then
      docker run --rm --entrypoint sh -v "$volume:/var/lib/neo4j/data" "reactome/graphdb_readonly:Release$release" -c "touch $filled"
    else
      docker volume rm "$volume" >/dev/null || die "$volume is not marked filled and could not be removed"
      note "removed $volume, which an earlier run did not finish filling"
    fi
  fi
  if ! docker volume inspect "$volume" >/dev/null 2>&1; then
    # Filled by a container of its own, labelled as compose labels its volumes: the
    # serving graph keeps running while the release's 3.2 GB store is copied in.
    docker volume create --label "com.docker.compose.project=$project" \
      --label "com.docker.compose.volume=graphdb-release$release" "$volume" >/dev/null
    # A volume left half-filled would be skipped by the next run and opened as it is:
    # failed or interrupted, it is removed.
    trap 'set +e; docker volume rm "$volume" >/dev/null 2>&1; exit 130' INT TERM HUP
    # Marked once the copy is done, so an interrupted fill is recognised next time
    # even if removing it failed.
    docker run --rm --entrypoint sh -v "$volume:/var/lib/neo4j/data" "reactome/graphdb_readonly:Release$release" -c "touch $filled" || {
      docker volume rm "$volume" >/dev/null 2>&1 && die "could not fill $volume; it is removed, and nothing else was changed"
      die "could not fill $volume, nor remove it; nothing else was changed (the next run removes it)"
    }
    trap - INT TERM HUP
    note "filled $volume"
  fi

}

do_switch() {
  [ "$(id -u)" = 0 ] || die "run with sudo"
  state_dir
  [ -f "$CONTENT_NODE_ENV_FILE" ] || die "no credentials file at $CONTENT_NODE_ENV_FILE (set CONTENT_NODE_ENV_FILE)"
  status
  # Already done (a second run, or one interrupted after the graph started): the
  # services are restarted and checked again, and nothing else is touched. Without
  # this, an unchanged container is left running by up -d, logs no new Started., and
  # the wait gave up and rolled back to the host database.
  if [ "$(docker inspect -f '{{.Config.Image}} {{.State.Running}}' "$project-graphdb-1" 2>/dev/null)" = "reactome/graphdb_readonly:Release$release true" ] &&
    docker inspect -f '{{range .Mounts}}{{println .Name}}{{end}}' "$project-graphdb-1" 2>/dev/null | grep -qx "${project}_graphdb-release$release" &&
    ! host_neo4j_active; then
    note "the graph already serves release $release"
    # Another project's graph started again since (it cannot hold the port while this
    # one does, but it holds memory): stopped, as the switch would have.
    if from_graph_running; then
      docker stop --time 120 "$from_graph" >/dev/null || die "$from_project's graph ($from_graph) did not stop"
      note "$from_project's graph ($from_graph) stopped"
    fi
    record_running
    restart_services || {
      note "a service did not come up on release $release; nothing was changed in the graph"
      note "run switch again, or rollback"
      exit 1
    }
    rm -f "$RUNNING"
    set_download_release "$release" || true
    say "Done: release $release"
    status
    [ -z "$download_warning" ] || note "WARNING: $download_warning"
    return 0
  fi

  # The record is what rollback goes back to: kept from an earlier switch, it would send
  # a failed switch back to a release older than the one serving.
  # After a rollback to the recorded previous release, the record is current, and a
  # second attempt at this release is allowed.
  local serving recorded from_serves=''
  serving="$(docker inspect -f '{{.Config.Image}}' "$project-graphdb-1" 2>/dev/null || true)"
  # Taking the graph from another project: its graph is what serves.
  if from_graph_running; then
    from_serves=yes
    serving="$(docker inspect -f '{{.Config.Image}}' "$from_graph" 2>/dev/null || true)"
  fi
  recorded="$(sed -nE 's/^previous_release=([0-9]+)$/\1/p' "$STATE" 2>/dev/null | head -1 || true)"
  if [ -f "$STATE" ] && ! host_neo4j_active &&
    [ "$serving" != "reactome/graphdb_readonly:Release$release" ] &&
    { [ -z "$recorded" ] || [ "$serving" != "reactome/graphdb_readonly:Release$recorded" ]; }; then
    if [ -n "$(sed -nE 's/^previous_project=(.+)$/\1/p' "$STATE" 2>/dev/null)" ] && ! from_graph_running &&
      [ "$(docker inspect -f '{{.State.Running}}' "$project-graphdb-1" 2>/dev/null)" != true ]; then
      die "a hand-over from another project's graph stopped part way ($STATE): run rollback, which starts that graph again, then switch"
    fi
    die "the record of what served before ($STATE) is from an earlier switch: run cleanup first"
  fi

  # Built again even after fill (cheap when nothing changed): a change to the read-only
  # image's files since fill must not be left out. Its volume is filled only if fill has not.
  do_fill

  # Recorded here, after every check that can refuse the switch and before anything that
  # serves is touched, so no refused switch leaves a record behind.
  record_running
  say "Stopping what serves the graph's port"
  # Only a switch away from the host database records it; a second switch keeps the
  # first one's record, so rollback still knows where it came from.
  if host_neo4j_active; then
    printf 'host_neo4j=active\n' > "$STATE"
    trap 'set +e; do_rollback; note "interrupted before the graph started"; exit 130' INT TERM HUP
    systemctl stop "$HOST_GRAPH_UNIT" || { note "the host database did not stop cleanly"; do_rollback; exit 1; }
    systemctl disable "$HOST_GRAPH_UNIT" >/dev/null 2>&1 || true
    note "host Neo4j ($HOST_GRAPH_UNIT) stopped and disabled (its package stays: rollback starts it again)"
  elif [ ! -f "$STATE" ]; then
    # From one release's image to the next: the one serving is what rollback restores,
    # in its own project when it is another's.
    {
      printf 'host_neo4j=inactive\n'
      [ -z "$from_serves" ] || printf 'previous_project=%s\n' "$from_project"
      case "$serving" in
        "reactome/graphdb_readonly:Release$release") ;;
        reactome/graphdb_readonly:Release[0-9]*) printf 'previous_release=%s\n' "${serving##*:Release}" ;;
      esac
    } > "$STATE"
  fi

  # From here, any failure goes back: each step says so itself.
  # Rollback first and with set -e off: after a hang-up the terminal is gone, and a
  # note written to it first failed and ended the script before the rollback.
  trap 'set +e; do_rollback; note "interrupted before the graph started"; exit 130' INT TERM HUP
  # The other project's graph holds the graph's port and the host's memory: stopped
  # before this project's starts. Stopped, not removed, so a rollback starts it again.
  if from_graph_running; then
    from_stop_issued=yes
    docker stop --time 120 "$from_graph" >/dev/null ||
      { note "$from_project's graph ($from_graph) did not stop"; do_rollback; exit 1; }
    note "$from_project's graph ($from_graph) stopped (kept until cleanup: rollback starts it again)"
  fi
  say "Starting the graph on release $release"
  local since
  since="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  dc up -d graphdb || { note "the graph could not be started"; do_rollback; exit 1; }
  local waited=0
  # This start's log only: an earlier start of the same container logged Started. too.
  until docker logs --since "$since" "$project-graphdb-1" 2>&1 | grep 'Started\.$' >/dev/null; do
    if [ "$(docker inspect -f '{{.State.Running}}' "$project-graphdb-1" 2>/dev/null)" != true ] || [ "$waited" -ge "$GRAPH_WAIT" ]; then
      note "the graph did not start; its last lines:"
      docker logs --tail 15 "$project-graphdb-1" 2>&1 | grep -viE 'password|auth' | sed 's/^/    /' || true
      do_rollback
      exit 1
    fi
    sleep 5
    waited=$((waited + 5))
  done
  note "started after ${waited}s"
  # The graph serves now: an interruption leaves it serving, and a second run finishes.
  trap 'set +e; note "interrupted: the graph serves release $release; run switch again to finish, or rollback"; exit 130' INT TERM HUP

  if ! restart_services; then
    note "a service did not come up on release $release"
    do_rollback
    exit 1
  fi

  trap - INT TERM HUP
  rm -f "$RUNNING"
  # The graph serves the release: from here nothing fails the switch. A /download/current/
  # that could not be moved is said loudly, here and again at the end.
  set_download_release "$release" || true
  say "Done: release $release"
  status
  local listeners
  listeners="$(ss -Hltn 'sport = :7687' 2>/dev/null | wc -l)"
  [ "$listeners" -le 1 ] || note "WARNING: $listeners listeners on 7687"
  cat <<EOF || true

Last, by hand, once the site looks right:
  1. Purge the edge cache by prefix /ContentService/ (Cloudflare dashboard).
  2. As yourself, not root:  node tools/content-node/warm.ts https://<site> $release
  3. When happy:             sudo bash deploy/graphdb/next-release.sh cleanup
EOF
  [ -z "$download_warning" ] || printf '\nWARNING, /download/current/: %s\n' "$download_warning" || true
}

do_cleanup() {
  [ "$(id -u)" = 0 ] || die "run with sudo"
  state_dir
  [ "$(docker inspect -f '{{.State.Running}}' "$project-graphdb-1" 2>/dev/null)" = true ] || die "the graph container is not running"
  [ "$(content_node)" = "$release" ] || die "content-node does not answer $release: not removing anything"
  say "Removing the previous releases' graphs"
  local volume image
  for volume in $(docker volume ls -q | grep -E "^${project}_graphdb-release" | grep -vx "${project}_graphdb-release$release"); do
    docker volume rm "$volume" >/dev/null && note "removed volume $volume"
  done
  # The graph this project took from another (PREVIOUS_GRAPH_PROJECT): its container, once
  # stopped, and that project's graph volumes, none of which serves now.
  # Only when this project's record says its graph was taken from that one.
  # (Or the note an earlier cleanup kept, while it could not remove them all.)
  local taken=''
  [ -z "$handover" ] || ! { cat "$STATE" "$STATE.taken" 2>/dev/null || true; } | grep -qx "previous_project=$from_project" || taken=yes
  if [ -n "$handover" ] && [ -z "$taken" ]; then
    note "this project's record names no graph taken from $from_project: its graph left as it is"
  fi
  if [ -n "$taken" ] && docker inspect -f '{{.State.Status}}' "$from_graph" >/dev/null 2>&1; then
    if from_graph_running; then
      note "$from_project's graph ($from_graph) runs: left as it is, with its volumes"
    elif docker rm "$from_graph" >/dev/null; then
      note "removed $from_project's graph container $from_graph"
    fi
  fi
  if [ -n "$taken" ] && ! docker inspect -f '{{.State.Status}}' "$from_graph" >/dev/null 2>&1; then
    for volume in $(docker volume ls -q | grep -E "^${from_project}_graphdb-release"); do
      docker volume rm "$volume" >/dev/null && note "removed volume $volume"
    done
  fi
  for image in $(docker images --format '{{.Repository}}:{{.Tag}}' | grep -E '^(public\.ecr\.aws/reactome/graphdb|reactome/graphdb_readonly|local-test/graphdb):' | grep -v "Release$release\$"); do
    docker rmi "$image" >/dev/null && note "removed image $image"
  done
  # With the host database's data still on disk, rollback to it stays possible;
  # removing the record only ends this script's offer to do it.
  # What is left of the other project's graph, if anything, stays this project's to
  # remove at the next cleanup: noted before the record goes, so the right is never lost.
  if [ -n "$taken" ] && { docker inspect -f '{{.State.Status}}' "$from_graph" >/dev/null 2>&1 ||
    docker volume ls -q | grep -qE "^${from_project}_graphdb-release"; }; then
    if printf 'previous_project=%s\n' "$from_project" > "$STATE.taken"; then
      note "$from_project's graph is not all removed: the next cleanup tries again"
    else
      note "$from_project's graph is not all removed, and $STATE.taken could not be written: remove the rest by hand"
    fi
  else
    rm -f "$STATE.taken"
  fi
  rm -f "$STATE" "$RUNNING"
  note "a compose override file that named an earlier graph image now names one that is gone: retire it"
  note "free on /: $(df -h --output=avail / | tail -1 | tr -d ' ')"
}

case "${1:-}" in
  check) status ;;
  fill)
    [ "$(id -u)" = 0 ] || die "run with sudo"
    do_fill
    note "release $release is ready to switch to; nothing serves it yet"
    ;;
  switch) do_switch ;;
  rollback)
    [ "$(id -u)" = 0 ] || die "run with sudo"
    state_dir
    do_rollback || exit 1
    set_download_release "${restored_release:-$(content_node)}" || true
    [ -z "$download_warning" ] || printf '\nWARNING, /download/current/: %s\n' "$download_warning" || true
    ;;
  cleanup) do_cleanup ;;
  *) echo "usage: sudo bash $0 check|fill|switch|rollback|cleanup" >&2; exit 2 ;;
esac
