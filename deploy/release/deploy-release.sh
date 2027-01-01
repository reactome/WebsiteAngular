#!/bin/bash
# The deploy key's forced command (specs/035 research R4, contracts/deploy-command.md).
# The release server's Jenkins holds a key with no passphrase that can reach each server
# as the deploy account; this script is all that key can run there. Whoever holds the
# key can ask for `<release> <step>` and nothing else.
#
# One installed copy, two halves:
#
#   - the wrapper half: run with no arguments by the deploy account's forced command
#     (authorized_keys' `command=`), the caller's words in SSH_ORIGINAL_COMMAND. It
#     matches them whole against the grammar, before any splitting, and runs
#     `sudo -n <this script> <release> <step>`, which one sudoers line allows;
#   - the root half: run by sudo with the two words. It checks them again (the
#     sudoers line is the only thing between the deploy account and root, and an
#     operator's line looser than the grammar must not widen it), then picks the step
#     by a `case`.
#
# Nothing the caller sends reaches a shell, `eval` or a command line other than as the
# two checked words: a forced command that splits or evaluates SSH_ORIGINAL_COMMAND
# hands the key's holder whatever the deploy account (or root) can run.
#
# Exit codes (contracts/deploy-command.md): 0 done; 1 failed; 64 refused, not
# `<release> <step>`; 65 the installed script differs from the commit's; 66 the manifest
# or its commit refused; 67 not enough disk; 68 out of order; 75 busy.
#
# Installed by a person, root-owned, outside the checkout (deploy/release/README.md).
# Never run from the checkout: the checkout is what a release changes.

# Fixed: neither the environment nor the caller chooses what runs. sshd passes the
# client's LANG and LC_* on most servers (AcceptEnv), and a locale can change what a
# bracket range in the grammar matches; PATH is the deploy account's own; BASHOPTS's
# nocasematch would let '99 STATUS' through. (BASH_ENV is read before the first line,
# so only sshd's AcceptEnv and sudo's env_reset keep it out: README.)
readonly INSTALLED=/opt/reactome-deploy-release/deploy-release.sh
# Its settings, beside it (contracts/server-settings.md): root's alone, read, never sourced.
readonly SETTINGS=/opt/reactome-deploy-release/settings
readonly SAFE_PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
readonly ROOT_UID=0
export PATH="$SAFE_PATH" LC_ALL=C
unset LANG LANGUAGE CDPATH GLOBIGNORE TMPDIR
# Nor what compose reads before a project's .env, which the caller's environment would
# otherwise override: which .env and compose files, which profiles, and the credentials
# file content-node is given (search_settings checks the one the .env names), the two
# interactor folders (interactor_settings), and the day
# the release went live, which compose would take from here over the release's .env.
unset RELEASE_LIVE CONTENT_NODE_ENV_FILE PSICQUIC_CACHE_DIR CUSTOM_INTERACTORS_DIR COMPOSE_ENV_FILES COMPOSE_DISABLE_ENV_FILE COMPOSE_FILE COMPOSE_PATH_SEPARATOR COMPOSE_PROFILES COMPOSE_PROJECT_NAME
shopt -u nocasematch extglob
set -euo pipefail
umask 077

# The whole request, anchored at both ends: one to four digits without a leading zero,
# one space, a known step. Bash's =~ is POSIX ERE, in which ^ and $ match only at the
# ends of the string, never at a newline inside it, so '99 status\nid' does not match.
readonly GRAMMAR='^([1-9][0-9]{0,3}) (check|stage|switch|rollback|cleanup|status)$'
readonly REFUSED=64

# To syslog, the server's own record of every request (FR-015). Never stops the script:
# a refusal is refused whether or not it could be logged.
log() { logger -t deploy-release -p auth.notice -- "$*" 2>/dev/null || true; }

# What was asked, for the log: at most 200 characters, quoted so a newline or a
# terminal escape cannot forge a log line of its own.
quoted() {
  local text="${1:0:200}"
  printf '%q' "$text"
}

# The wrapper half: the deploy account, no arguments.
wrapper() {
  if [ -z "${SSH_ORIGINAL_COMMAND+set}" ]; then
    # A login without a command (ssh -t): no shell, ever.
    log "refused: no command"
    echo 'refused: not <release> <step>'
    exit "$REFUSED"
  fi
  local asked="$SSH_ORIGINAL_COMMAND"
  if ! [[ $asked =~ $GRAMMAR ]]; then
    log "refused: $(quoted "$asked")"
    echo 'refused: not <release> <step>'
    exit "$REFUSED"
  fi
  local release="${BASH_REMATCH[1]}" step="${BASH_REMATCH[2]}" status=0
  log "asked: $release $step"
  # -n: never a password prompt, which with no terminal would hang the caller. The
  # installed copy, never a path the caller or the environment names.
  sudo -n -- "$INSTALLED" "$release" "$step" || status=$?
  log "$release $step: exit $status"
  exit "$status"
}

# Every line the caller reads: `<step> <release>: <what>`.
say() { printf '%s %s: %s\n' "$step" "$release" "$*" || true; }

fail() {
  say "failed: $*"
  exit 1
}
refuse() {
  local code="$1"
  shift
  say "refused: $*"
  exit "$code"
}

# The settings, each checked for its form: a line is KEY=value, the key one the
# contract names, the value without a space, quote, `$` or anything else a shell or a
# command line could read as more than one word. Never sourced: a settings file that
# is run is a second script nobody reviewed. Values are never printed (a server's
# paths and places stay off the Jenkins log).
readonly SETTING_KEYS=' TARGET CHECKOUT COMPOSE_PROJECT REGISTRY S3_PREFIX RELEASES_DIR SOLR_CORE_DIR ANALYSIS_DATA_LINK EXPERIMENTS_LINK ANALYSIS_RESULTS_DIR TOMCAT_UNIT SOLR_UNIT OLD_WEB_UNIT HOST_GRAPH_UNIT STATE_DIR REPOSITORY CONTENT_NODE_ENV_FILE BETA_PROJECT PREVIOUS_GRAPH_PROJECT DISK_MARGIN BASE_NEED_BYTES SERVICE_OWNERS '
declare -A setting=()
read_settings() {
  local line key value owner mode
  setting=()
  # Another account able to write the settings would choose the repository the
  # script trusts, and with it what root runs.
  if [ -L "$SETTINGS" ] || [ ! -f "$SETTINGS" ]; then fail 'no settings file'; fi
  read -r owner mode < <(stat -c '%u %a' -- "$SETTINGS") || fail 'cannot read the settings file'
  if [ "$owner" != "$ROOT_UID" ] || (((8#$mode & 8#077) != 0)); then
    fail "the settings file is not root's alone (owner root, mode 0600)"
  fi
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in '' | '#'*) continue ;; esac
    [[ $line =~ ^([A-Z][A-Z0-9_]*)=([A-Za-z0-9._:/@,=+-]*)$ ]] || fail 'a settings line is not KEY=value'
    key="${BASH_REMATCH[1]}"
    value="${BASH_REMATCH[2]}"
    case "$SETTING_KEYS" in *" $key "*) ;; *) fail "unknown setting $key" ;; esac
    [ -z "${setting[$key]+set}" ] || fail "$key set twice"
    setting[$key]="$value"
  done <"$SETTINGS"
}

# Sets the variable $1 to the setting $2, which must be there and match $3 whole. (Not
# printed and captured: a refusal in a $(...) would end only the subshell.)
need() {
  local value="${setting[$2]-}"
  [ -n "$value" ] || fail "no $2 in the settings"
  [[ $value =~ $3 ]] || fail "$2 is not of its form"
  printf -v "$1" '%s' "$value"
}

# Root's own repository for what main is: STATE_DIR (root's alone, as next-release.sh's
# state is) and the bare repository in it, made on first use.
mirror_dir=''
mirror() {
  local state="$1" owner mode path
  for path in "$state" "$state/repository.git"; do
    if [ "$path" = "$state/repository.git" ] && [ ! -e "$path" ]; then
      GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null git init --quiet --bare --template= -- "$path" \
        >/dev/null 2>&1 || fail 'cannot make the script'"'"'s repository'
    fi
    if [ -L "$path" ] || [ ! -d "$path" ]; then fail 'STATE_DIR is not a folder'; fi
    read -r owner mode < <(stat -c '%u %a' -- "$path") || fail 'cannot read STATE_DIR'
    if [ "$owner" != "$ROOT_UID" ] || (((8#$mode & 8#022) != 0)); then
      fail "STATE_DIR is not root's alone (owner root, not group or other writable)"
    fi
  done
  # And everything in it: a file another account could write (an operator's config at
  # 0666, say) would decide what main is as surely as the folder.
  if [ -n "$(find "$state/repository.git" \( ! -uid "$ROOT_UID" -o -perm /022 -o -type l \) -print -quit 2>&1)" ]; then
    fail "the script's repository is not root's alone"
  fi
  mirror_dir="$state/repository.git"
}

# git in that repository and nowhere else, reading no configuration but its own (root's
# home or the system's could redirect the repository), running no hook, and taking no
# replace ref or graft (either can give main's tip any parent).
git_() {
  GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_NO_REPLACE_OBJECTS=1 GIT_GRAFT_FILE=/dev/null \
    git --git-dir="$mirror_dir" -c core.hooksPath=/dev/null -c protocol.allow=never \
    -c protocol.https.allow=always "$@"
}

# The release's manifest, checked, and its commit checked against main (research R4).
# Fills `manifest` (the checked text) and `commit`. The validator is main's, fetched
# now, never the commit's; it runs on the node of the release's own content-node image,
# at the commit's tag (the image stage pulls for that commit anyway), so the order is:
#
#   1. main fetched, and its tools/release-check/manifest.ts taken;
#   2. the commit the manifest names, read only from the one line a manifest as written
#      has for it (40 hex characters, nothing else), fetched and refused unless it is on
#      main's history and its deploy-release.sh is this installed copy, byte for byte:
#      no image is pulled or run for a commit main's review never saw, nor for one
#      whose deploy script is not the one installed here;
#   3. content-node's image at that commit's tag, pulled from REGISTRY if it is not here,
#      refused unless its revision label is that commit, and run by its id;
#   4. the validator in it, as nobody; then the commit it printed must be the one the
#      image was chosen by, and only what it printed is read from there on. An image
#      this step pulled is removed again if the manifest is refused.
verify_release() {
  local repository work problems line code=0 installed_sum commit_sum named image id label
  need target TARGET '^(dev|production)$'
  need state STATE_DIR '^/[A-Za-z0-9._/-]+$'
  [[ $state/ != */../* ]] || fail 'STATE_DIR is not of its form'
  # The public repository, over HTTPS: whatever this names, root runs code from.
  need repository REPOSITORY '^https://[A-Za-z0-9.-]+(:[0-9]+)?/[A-Za-z0-9._/-]+$'
  # Where the published images are (compose's REGISTRY): a registry's host and the path
  # under it, lower case, no tag, no trailing slash.
  # The host has a dot or a port, so docker never reads it as an account on Docker Hub.
  need registry REGISTRY '^([a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]+)?|[a-z0-9-]+:[0-9]+)(/[a-z0-9]+([._-][a-z0-9]+)*)+$'
  # s3://<bucket>/<release prefix>, no trailing slash: the manifest's keys lie under the
  # prefix, the bucket's part of the address only.
  need s3 S3_PREFIX '^s3://[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]/[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
  bucket="${s3#s3://}"
  bucket="${bucket%%/*}"
  prefix="${s3#s3://"$bucket"/}"

  work="$(mktemp -d -t deploy-release.XXXXXXXXXX)" || fail 'no temporary folder'
  workdir="$work"

  # The manifest: missing or too large to be one, refused before anything reads it.
  if ! aws s3 cp --only-show-errors "$s3/$release/website/manifest-$target.json" "$work/manifest.json" >/dev/null 2>&1; then
    refuse 66 "no manifest for release $release ($target) in S3"
  fi
  [ "$(stat -c %s -- "$work/manifest.json")" -le 65536 ] || refuse 66 'the manifest is too large to be one'

  # main, into a ref of the script's own, in a repository of the script's own: not the
  # checkout, whose .git another account may be able to write (a container mounting
  # the checkout, say), and whose config, hooks or replace refs would then decide
  # what "main" is, and run as root. A fetch that fails is the network's, not the
  # request's: the step fails rather than refusing.
  mirror "$state"
  git_ fetch --quiet --no-tags --no-recurse-submodules -- "$repository" \
    '+refs/heads/main:refs/deploy-release/main' >/dev/null 2>&1 || fail "could not fetch main"
  git_ show 'refs/deploy-release/main:tools/release-check/manifest.ts' >"$work/manifest.ts" 2>/dev/null ||
    fail "main has no manifest validator"

  # The commit the manifest names, before it is checked: the one top-level line a
  # manifest as written has for it, exactly once, else refused here. It chooses only
  # which image checks the manifest, and is used no further unless the check prints it.
  named="$(sed -nE 's/^  "commit": "([0-9a-f]{40})",?$/\1/p' -- "$work/manifest.json")"
  [[ $named =~ ^[0-9a-f]{40}$ ]] || refuse 66 "the manifest for release $release ($target) names no one commit"

  # On main's history, as the server itself sees main: a pull request's head, which
  # the repository serves by id as readily as main's, would otherwise choose the image
  # run here, and later run as root, without the review and checks main's protection
  # requires.
  git_ fetch --quiet --no-tags --no-recurse-submodules -- "$repository" "$named" >/dev/null 2>&1 ||
    refuse 66 "commit $named is not in the repository"
  git_ merge-base --is-ancestor "$named" refs/deploy-release/main 2>/dev/null ||
    refuse 66 "commit $named is not on main's history"
  say "commit $named is on main"

  # The installed copy is the commit's (FR-016): a change to this script, which decides
  # what the key may ask for, reaches a server only by a person installing it. Checked
  # before any image: only a commit whose script is the installed one, byte for byte,
  # chooses an image to pull and run, not any commit main ever had.
  installed_sum="$(sha256sum <"$INSTALLED" | cut -c1-64)" || fail 'cannot read the installed script'
  commit_sum="$(git_ show "$named:deploy/release/deploy-release.sh" 2>/dev/null | sha256sum | cut -c1-64)" ||
    refuse 65 "commit $named has no deploy/release/deploy-release.sh"
  [ "$installed_sum" = "$commit_sum" ] ||
    refuse 65 "the installed script is not commit $named's: install deploy/release/deploy-release.sh from it (deploy/release/README.md)"
  say 'the installed script is the commit'"'"'s'

  # The release's content-node image, at the commit's tag: the one here, else pulled
  # from the registry. Run by the id inspected, so a tag moved between the two is not
  # what runs; and only if the image says it was built from that commit (publish-images
  # labels each image with its revision).
  image="$registry/content-node:$named"
  if ! docker image inspect -- "$image" >/dev/null 2>&1; then
    docker pull --quiet -- "$image" >/dev/null 2>&1 || fail "could not pull content-node's image at commit $named"
    # Removed again if the manifest is then refused (finish): a manifest naming one main
    # commit after another must not fill the disk with their images.
    pulled_image="$image"
  fi
  read -r id label < <(docker image inspect -f '{{.Id}} {{index .Config.Labels "org.opencontainers.image.revision"}}' -- "$image" 2>/dev/null) ||
    fail "could not read content-node's image at commit $named"
  [[ $id =~ ^sha256:[0-9a-f]{64}$ ]] || fail "could not read content-node's image at commit $named"
  [ "${label:-}" = "$named" ] || refuse 66 "content-node's image tagged $named was not built from it"

  # The validator (main's tools/release-check/manifest.ts, mounted read-only) on that
  # image's node, cut off from the network and the host: no network, a read-only root,
  # no capability, no new privilege, and not the image's own entry point or node
  # options. It accepts the manifest only byte for byte as written and prints it. Only
  # what it prints is read from here on: JSON read any other way can differ from what
  # was checked (a key given twice, a number written otherwise).
  # As nobody: the folder and the two files it reads opened to it (the manifest is not
  # secret), nothing else of the host's.
  chmod 0755 -- "$work" && chmod 0644 -- "$work/manifest.ts" "$work/manifest.json" || fail 'cannot open the check'"'"'s files to it'
  docker run --rm --pull never --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
    --pids-limit 64 --memory 512m --user 65534:65534 --entrypoint node --env NODE_OPTIONS= -v "$work:/m:ro" "$id" \
    /m/manifest.ts validate /m/manifest.json --release "$release" --target "$target" --prefix "$prefix" \
    >"$work/checked.json" 2>"$work/problems" || code=$?
  if [ "$code" -ne 0 ]; then
    [ "$code" -eq 1 ] || fail "could not run the manifest's check (exit $code)"
    # The validator's words, which quote the manifest: printable characters only, so a
    # manifest cannot write lines of its own into the caller's log.
    problems="$(LC_ALL=C tr -cd '[:print:]\n' <"$work/problems" | grep '^manifest: ' | head -20 | cut -c1-300 || true)"
    # Node exits 1 for any uncaught error too (a newer validator than this node can
    # strip, say): with no problem named, it is the check that failed, not the manifest.
    [ -n "$problems" ] || fail "the manifest's check failed without naming a problem (exit 1)"
    while IFS= read -r line; do say "$line"; done <<<"$problems"
    refuse 66 "the manifest for release $release ($target) is not one"
  fi
  manifest="$(cat -- "$work/checked.json")"
  # Checked: the image is the release's, kept for stage.

  # The commit, from the checked text: the one top-level line JSON.stringify writes,
  # which must be the commit the image was chosen by (and main's history checked for).
  commit="$(sed -nE 's/^  "commit": "([0-9a-f]{40})",?$/\1/p' <<<"$manifest")"
  [[ $commit =~ ^[0-9a-f]{40}$ ]] || refuse 66 'the checked manifest names no commit'
  [ "$commit" = "$named" ] || refuse 66 "the checked manifest names commit $commit, not the $named its check ran at"
  pulled_image=''
  say "manifest: $target, commit $commit"

}

# The disk check (research R6): what stage will add on this server against what is free,
# refused (67) below it, in check and before stage changes anything. The need is what the
# release on the stack took, as Docker and the disk report it: its images (the stack's
# published images at its tag, its two builds, its graph's read-only image; each image
# once, by id, though images sharing layers are each counted whole: a need too large is
# refused, never one too small), its graph's volume; and the manifest's files (each
# archive as much as the same kind took unpacked for the release on the stack, else three
# times its size; and the largest file once more, while it is downloaded beside what it
# becomes), all times DISK_MARGIN. With no release on the stack yet, BASE_NEED_BYTES
# (measured on dev's host) stands in for the images and graph. What this release's stage
# recorded done (its images, its graph, each file) is not counted again. What cannot be
# measured fails the step rather than counting as nothing. Not counted: the tree, git's
# objects and docker's build cache, which the margin is for.
gb() { awk -v b="$1" 'BEGIN { printf "%.1f GB", b / 1e9 }'; }
# These set `measured`, never print it: a fail inside $(...) would end only the subshell.
measured=0
image_bytes() {
  local out
  out="$(docker image inspect -f '{{.Id}} {{.Size}}' -- "$1" 2>/dev/null)" || fail "cannot measure an image of release ${record[release]}"
  [[ $out =~ ^sha256:[0-9a-f]{64}\ [0-9]{1,15}$ ]] || fail "cannot measure an image of release ${record[release]}"
  measured_id="${out%% *}"
  measured="${out##* }"
}
folder_bytes() {
  local out
  # du prints its total, and exits 1, when a file went or could not be read: the total
  # is still what was there.
  # -H: a linked folder named is followed, never a link inside it (an archive's link to
  # / would otherwise have du walk the whole disk).
  out="$(du -sxbH -- "$1" 2>/dev/null || true)"
  out="${out%%[[:space:]]*}"
  [[ $out =~ ^[0-9]{1,15}$ ]] || fail 'cannot measure a folder of the release on the stack'
  measured="$out"
}
free_bytes() {
  local out
  out="$(df --output=avail -B1 -- "$1" 2>/dev/null | tail -1 | tr -d ' ' || true)"
  [[ $out =~ ^[0-9]{1,15}$ ]] || fail 'cannot read the free disk'
  measured="$out"
}
# $1 times DISK_MARGIN, rounded up.
with_margin() { awk -v n="$1" -v m="$margin" 'BEGIN { x = n * m; r = int(x); if (r < x) r++; printf "%d", r }'; }

margin=''
measured_id=''
disk_check() {
  local stack=0 files=0 largest=0 previous='' tag ref name size unpacked root volume free need free_files need_files
  local -A counted=()
  local marks="$state/stage/$release"
  margin="${setting[DISK_MARGIN]:-1.2}"
  # At least 1: a margin below it would turn the check off without saying so.
  [[ $margin =~ ^[1-9][0-9]?(\.[0-9]{1,3})?$ ]] || fail 'DISK_MARGIN is not a number from 1 up'
  read_files
  # Rolled back to what cannot be measured (an operator's first checkout, whose image tag
  # was not a commit's, or a content-node that did not answer at the switch): as with no
  # release on the stack, BASE_NEED_BYTES stands in.
  local measurable=''
  if read_record && [ -n "${record[release]-}" ]; then
    measurable=yes
    if [ "${record[state]-}" = rolled-back ] &&
      { ! [[ ${record[previous_release]-} =~ ^[1-9][0-9]{0,3}$ ]] ||
        ! [[ ${record[previous_image_tag]-} =~ ^([0-9a-f]{40}|Release[1-9][0-9]{0,3})$ ]]; }; then
      measurable=''
    fi
  fi
  if [ -n "$measurable" ]; then
    previous="${record[release]}"
    tag="${record[image_tag]-}"
    local built="${record[commit]-}"
    # Rolled back: what serves is what served before that switch.
    if [ "${record[state]-}" = rolled-back ]; then
      previous="${record[previous_release]-}"
      tag="${record[previous_image_tag]-}"
      built="${record[previous_commit]-}"
    fi
    [[ $tag =~ ^([0-9a-f]{40}|Release[1-9][0-9]{0,3})$ ]] || fail 'the server record names no image tag to measure'
    # The images, unless this release's stage recorded them made.
    if [ "$(cat -- "$marks/images" 2>/dev/null)" != "$commit" ]; then
      local refs found=''
      refs="$(docker image ls --format '{{.Repository}}:{{.Tag}}' 2>/dev/null)" || fail 'cannot list the images'
      while IFS= read -r ref; do
        [[ $ref =~ ^"$registry"/(site|content-node|render|analysis-gateway|mcp|nginx-[a-z]+):"$tag"$ ]] || continue
        image_bytes "$ref"
        [ -n "${counted[$measured_id]+set}" ] || stack=$((stack + measured))
        counted[$measured_id]=1
        found=yes
      done <<<"$refs"
      [ -n "$found" ] || fail "no published image of release $previous here to measure"
      for name in java-library pdf-export; do
        ref="$project-$name:$built"
        docker image inspect -- "$ref" >/dev/null 2>&1 || ref="$project-$name:latest"
        image_bytes "$ref"
        [ -n "${counted[$measured_id]+set}" ] || stack=$((stack + measured))
        counted[$measured_id]=1
      done
    fi
    # The graph's image and volume, unless this release's stage recorded them filled.
    if [ ! -e "$marks/graph" ]; then
      image_bytes "reactome/graphdb_readonly:Release$previous"
      [ -n "${counted[$measured_id]+set}" ] || stack=$((stack + measured))
      # The volume of the serving release's graph: filled by stage in this project, or,
      # rolled back from a hand-over, the project the graph was taken from.
      volume="$(docker volume inspect -f '{{.Mountpoint}}' -- "${project}_graphdb-release$previous" 2>/dev/null || true)"
      if [[ $volume != /* ]] && [ "${record[state]-}" = rolled-back ] && [ -n "${record[graph_from]-}" ]; then
        volume="$(docker volume inspect -f '{{.Mountpoint}}' -- "${record[graph_from]}_graphdb-release$previous" 2>/dev/null || true)"
      fi
      [[ $volume == /* ]] || fail "cannot find release $previous's graph volume to measure"
      folder_bytes "$volume"
      stack=$((stack + measured))
    fi
  else
    stack="${setting[BASE_NEED_BYTES]-}"
    [[ $stack =~ ^[0-9]{1,15}$ ]] || fail 'no release on the stack to measure, and no BASE_NEED_BYTES in the settings'
    # A stage that got past its images and graph before stopping: they are here.
    if [ "$(cat -- "$marks/images" 2>/dev/null)" = "$commit" ] && [ -e "$marks/graph" ]; then stack=0; fi
  fi
  for name in solr-index analysis-data analysis-experiments release-files; do
    [ "$(cat -- "$marks/$name" 2>/dev/null)" != "${file_sha[$name]}" ] || continue
    size="${file_bytes[$name]}"
    [ "$size" -le "$largest" ] || largest="$size"
    case "$name" in
      solr-index | release-files)
        unpacked=$((size * 3))
        if [ -n "$previous" ] && [ -d "$releases/$previous/$(kind_of "$name")" ]; then
          folder_bytes "$releases/$previous/$(kind_of "$name")"
          unpacked="$measured"
          [ "$unpacked" -ge "$size" ] || unpacked="$size"
        fi
        size="$unpacked"
        ;;
    esac
    files=$((files + size))
  done
  files=$((files + largest))

  root="$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || true)"
  [[ $root == /* ]] || fail 'cannot ask docker where it keeps images'
  need="$(with_margin "$stack")"
  need_files="$(with_margin "$files")"
  free_bytes "$root"
  free="$measured"
  free_bytes "$releases"
  free_files="$measured"
  # One disk for both, or each on its own.
  if [ "$(stat -c %d -- "$root")" = "$(stat -c %d -- "$releases")" ]; then
    need=$((need + need_files))
    say "disk: need $need bytes ($(gb "$need")), free $free bytes ($(gb "$free"))"
    [ "$need" -le "$free" ] ||
      refuse 67 "not enough disk: need $need bytes ($(gb "$need")), free $free bytes ($(gb "$free"))"
  else
    say "disk: images and graph need $need bytes ($(gb "$need")), free $free bytes ($(gb "$free"))"
    say "disk: files need $need_files bytes ($(gb "$need_files")), free $free_files bytes ($(gb "$free_files"))"
    [ "$need" -le "$free" ] ||
      refuse 67 "not enough disk for the images and graph: need $need bytes ($(gb "$need")), free $free bytes ($(gb "$free"))"
    [ "$need_files" -le "$free_files" ] ||
      refuse 67 "not enough disk for the files: need $need_files bytes ($(gb "$need_files")), free $free_files bytes ($(gb "$free_files"))"
  fi
}

step_check() {
  read_settings
  verify_release
  need project COMPOSE_PROJECT '^[a-z0-9][a-z0-9_-]*$'
  need releases RELEASES_DIR '^/[A-Za-z0-9._/-]+$'
  [[ $releases/ != */../* ]] || fail 'RELEASES_DIR is not of its form'
  root_folder "$releases" RELEASES_DIR
  disk_check
  say ok
}
# A top-level text field of the checked manifest: the one line JSON.stringify writes for it.
manifest_text() { sed -nE "s/^  \"$1\": \"([A-Za-z0-9._-]*)\",?\$/\\1/p" <<<"$manifest"; }

# A folder root's alone (owner root, writable by no one else, not a link), as $2 says.
root_folder() {
  local owner mode
  if [ -L "$1" ] || [ ! -d "$1" ]; then fail "$2 is not a folder"; fi
  read -r owner mode < <(stat -c '%u %a' -- "$1") || fail "cannot read $2"
  if [ "$owner" != "$ROOT_UID" ] || (((8#$mode & 8#022) != 0)); then
    fail "$2 is not root's (owner root, not group or other writable)"
  fi
}

# A file root's alone (owner root, writable by no one else, not a link), as $2 says.
root_file() {
  local owner mode
  if [ -L "$1" ] || [ ! -f "$1" ]; then fail "$2 is not a file"; fi
  read -r owner mode < <(stat -c '%u %a' -- "$1") || fail "cannot read $2"
  if [ "$owner" != "$ROOT_UID" ] || (((8#$mode & 8#022) != 0)); then
    fail "$2 is not root's (owner root, not group or other writable)"
  fi
}

# SERVICE_OWNERS: search=<user>:<group>,analysis=<user>:<group>,files=<user>:<group>,
# each kind once. Fills `owner_of[<kind>]` with `<uid>:<gid>`, resolved here.
declare -A owner_of=()
read_owners() {
  local owners entry kind user group uid gid
  need owners SERVICE_OWNERS '^[a-z]+=[a-z_][a-z0-9_-]*:[a-z_][a-z0-9_-]*(,[a-z]+=[a-z_][a-z0-9_-]*:[a-z_][a-z0-9_-]*)*$'
  IFS=, read -r -a entries <<<"$owners"
  for entry in "${entries[@]}"; do
    kind="${entry%%=*}"
    user="${entry#*=}"
    group="${user#*:}"
    user="${user%%:*}"
    case "$kind" in search | analysis | files) ;; *) fail "SERVICE_OWNERS names $kind, not search, analysis or files" ;; esac
    [ -z "${owner_of[$kind]+set}" ] || fail "SERVICE_OWNERS names $kind twice"
    uid="$(getent passwd -- "$user" | cut -d: -f3)" || true
    gid="$(getent group -- "$group" | cut -d: -f3)" || true
    [[ $uid =~ ^[0-9]+$ ]] && [[ $gid =~ ^[0-9]+$ ]] || fail "SERVICE_OWNERS: no user or group for $kind"
    # Never root: what the archives hold is unpacked as their owner, so as not to be root.
    [ "$uid" != 0 ] && [ "$gid" != 0 ] || fail "SERVICE_OWNERS: $kind's owner is root"
    owner_of[$kind]="$uid:$gid"
  done
  for kind in search analysis files; do
    [ -n "${owner_of[$kind]+set}" ] || fail "SERVICE_OWNERS names no owner for $kind"
  done
}

# The kind of file each manifest name is, and the folder of the release's it goes in.
kind_of() {
  case "$1" in
    solr-index) echo search ;;
    analysis-data | analysis-experiments) echo analysis ;;
    release-files) echo files ;;
  esac
}

# Reads the checked manifest's files into file_key, file_bytes and file_sha (by name):
# the lines JSON.stringify writes for each, checked again for their form.
declare -A file_key=() file_bytes=() file_sha=()
read_files() {
  local line name=''
  while IFS= read -r line; do
    if [[ $line =~ ^\ {6}\"name\":\ \"([a-z-]+)\",$ ]]; then
      name="${BASH_REMATCH[1]}"
    elif [[ $line =~ ^\ {6}\"key\":\ \"([A-Za-z0-9._/-]+)\",$ ]]; then
      file_key[$name]="${BASH_REMATCH[1]}"
    elif [[ $line =~ ^\ {6}\"bytes\":\ ([1-9][0-9]{0,14}),$ ]]; then
      file_bytes[$name]="${BASH_REMATCH[1]}"
    elif [[ $line =~ ^\ {6}\"sha256\":\ \"([0-9a-f]{64})\"$ ]]; then
      file_sha[$name]="${BASH_REMATCH[1]}"
    fi
  done <<<"$manifest"
  for name in solr-index analysis-data analysis-experiments release-files; do
    [ -n "${file_key[$name]:-}" ] && [ -n "${file_bytes[$name]:-}" ] && [ -n "${file_sha[$name]:-}" ] ||
      refuse 66 "the checked manifest has no whole entry for $name"
    [[ ${file_key[$name]} == "$prefix/$release/"* ]] && [[ /${file_key[$name]}/ != */../* ]] ||
      refuse 66 "$name's key is not under release $release's prefix"
  done
  # Both analysis files go in one folder under their names in S3.
  [ "${file_key[analysis-data]##*/}" != "${file_key[analysis-experiments]##*/}" ] ||
    refuse 66 "the two analysis files have one name"
}

# docker compose for this project, in the release's tree: its compose file, the
# override and .env copied beside it.
# Every compose run is given its files (compose_files) itself, so pulling and building
# read the same ones, whatever the .env's form.
compose() { (cd -- "$tree" && export COMPOSE_FILE="$compose_files${build_file:+:$build_file}" && docker compose -p "$project" "$@"); }

# The tree's compose files, as its .env names them (COMPOSE_FILE), else compose's own
# default (the compose file and the override, if there is one). Read strictly: a
# COMPOSE_FILE line of another form, a second one, or COMPOSE_PATH_SEPARATOR at all,
# fails the step rather than leaving compose and this script reading different files;
# and each file is the tree's own (relative, no `..`), never another checkout's.
compose_files=''
build_file=''
read_compose_files() {
  local lines entry
  # compose's .env reader takes `KEY=value` and `KEY: value` alike: both are counted.
  ! grep -qE '^[[:space:]]*(export[[:space:]]+)?COMPOSE_PATH_SEPARATOR[[:space:]]*[=:]' -- "$tree/.env" ||
    fail 'the .env sets COMPOSE_PATH_SEPARATOR, which stage does not read'
  lines="$(grep -cE '^[[:space:]]*(export[[:space:]]+)?COMPOSE_FILE[[:space:]]*[=:]' -- "$tree/.env" || true)"
  if [ "$lines" = 0 ]; then
    compose_files=docker-compose.yml
    [ ! -f "$tree/docker-compose.override.yml" ] || compose_files+=:docker-compose.override.yml
    return
  fi
  [ "$lines" = 1 ] || fail 'the .env sets COMPOSE_FILE more than once'
  compose_files="$(sed -nE 's/^COMPOSE_FILE=([A-Za-z0-9._/-]+(:[A-Za-z0-9._/-]+)*)$/\1/p' -- "$tree/.env")"
  [ -n "$compose_files" ] || fail "the .env's COMPOSE_FILE is not files separated by colons, unquoted"
  IFS=: read -r -a entries <<<"$compose_files"
  for entry in "${entries[@]}"; do
    [[ $entry != /* ]] && [[ /$entry/ != */../* ]] || fail "the .env's COMPOSE_FILE names a file outside the tree"
  done
}

# The release and the day it went live (`99:2026-12-18`, the day in UTC), for the
# release's .env: set by the switch alone, so a staged tree has none (specs/035 T084).
live=''

# Writes, from the serving checkout's .env ($1), the release's ($2): the same lines but
# IMAGE_TAG and the two files folders, which name the release's (each added if absent),
# and RELEASE_LIVE, which is $live, and left out while that is empty. compose gives it to
# content-node, whose health report the site reads for the day its release line shows;
# the rollback puts back the .env kept, and with it the release before's own day.
release_env() {
  local line key done_keys=' '
  declare -A value=(
    [IMAGE_TAG]="$image_tag"
    [RELEASE_FILES_DIR]="$releases/$release/files"
    [DIAGRAM_FILES_DIR]="$releases/$release/files/diagram"
    [RELEASE_LIVE]="$live"
  )
  rm -f -- "$2.new"
  {
    while IFS= read -r line || [ -n "$line" ]; do
      if [[ $line =~ ^[[:space:]]*(export[[:space:]]+)?(IMAGE_TAG|RELEASE_FILES_DIR|DIAGRAM_FILES_DIR|RELEASE_LIVE)= ]]; then
        key="${BASH_REMATCH[2]}"
        case "$done_keys" in *" $key "*) continue ;; esac
        [ -z "${value[$key]}" ] || printf '%s=%s\n' "$key" "${value[$key]}"
        done_keys+="$key "
      else
        printf '%s\n' "$line"
      fi
    done <"$1"
    for key in IMAGE_TAG RELEASE_FILES_DIR DIAGRAM_FILES_DIR RELEASE_LIVE; do
      case "$done_keys" in *" $key "*) ;; *) [ -z "${value[$key]}" ] || printf '%s=%s\n' "$key" "${value[$key]}" ;; esac
    done
  } >"$2.new" && mv -f -- "$2.new" "$2"
}

# git in the release's tree, as git_ is in the repository: its own worktree record there.
git_tree() {
  GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_NO_REPLACE_OBJECTS=1 GIT_GRAFT_FILE=/dev/null \
    git --git-dir="$mirror_dir/worktrees/$commit" --work-tree="$tree" -c core.hooksPath=/dev/null \
    -c protocol.allow=never "$@"
}

# The release's tree: a worktree at the commit, made by git in the script's own
# repository, never with the checkout's .git (another account may be able to write it,
# and git run as root there takes its configuration and hooks as root's: T009's review).
# In STATE_DIR, root's alone, one per commit; one left by an interrupted stage, or
# changed since, is made again.
make_tree() {
  local trees="$state/trees"
  tree="$trees/$commit"
  [ -d "$trees" ] || mkdir -m 0700 -- "$trees" || fail 'cannot make the trees folder'
  root_folder "$trees" 'the trees folder'
  if [ -d "$tree" ] && [ "$(cat -- "$mirror_dir/worktrees/$commit/HEAD" 2>/dev/null)" = "$commit" ] &&
    [ -z "$(git_tree status --porcelain --untracked-files=no 2>/dev/null || echo changed)" ]; then
    say "tree at $commit: already made"
  else
    git_ worktree remove --force -- "$tree" >/dev/null 2>&1 || true
    rm -rf -- "$tree"
    git_ worktree prune >/dev/null 2>&1 || true
    # Readable by the services (umask 022): docker builds copy the files' modes into the
    # images, whose services run as other users.
    (umask 022 && git_ worktree add --quiet --detach -- "$tree" "$commit") >/dev/null 2>&1 ||
      fail "could not make the tree at $commit"
    say "tree at $commit: made"
  fi
  # The release the commit's compose file names must be the one asked for: a commit
  # naming another would switch the graph to a release nobody asked for.
  local named
  named="$(sed -nE 's/^ *image: reactome\/graphdb_readonly:Release([0-9]+) *$/\1/p' -- "$tree/docker-compose.yml")"
  [ "$named" = "$release" ] ||
    refuse 66 "commit $commit's docker-compose.yml names graph release ${named:-none}, not $release"
}

# The images a project builds itself (java-library, pdf-export), built under the
# commit's own name (`<project>-<service>:<commit>`, by a compose file of the script's
# added to the tree's own), never under compose's serving name: nothing serving, nor an
# interrupted build, can leave `latest` on a release that has not been switched to. The
# switch moves `latest`.
build_local() {
  local service="$1" name="$project-$1"
  if docker image inspect -- "$name:$commit" >/dev/null 2>&1; then
    say "$service: already built"
    return
  fi
  rm -f -- "$tree/.deploy-release.build.yml"
  printf 'services:\n  java-library:\n    image: %s\n  pdf-export:\n    image: %s\n' \
    "$project-java-library:$commit" "$project-pdf-export:$commit" >"$tree/.deploy-release.build.yml" ||
    fail 'cannot write the build names'
  build_file=.deploy-release.build.yml
  compose build --quiet -- "$service" >/dev/null 2>&1 || fail "could not build $service"
  build_file=''
  say "$service: built"
}

# Before any file is touched: each is staged as the manifest says, or absent, or left
# half done by this script; else refused (68), all four checked first, so a refusal
# changes nothing. A file there that this script did not stage may be what serves (a
# server set up by hand, a state folder made again), so it is left alone. The analysis
# folder, if there, must be root's: root moves files into it.
check_staged() {
  local name kind target marks="$state/stage/$release"
  for name in solr-index analysis-data analysis-experiments release-files; do
    kind="$(kind_of "$name")"
    target="$releases/$release/$kind"
    [ "$kind" != analysis ] || target+="/${file_key[$name]##*/}"
    if [ "$(cat -- "$marks/$name" 2>/dev/null)" = "${file_sha[$name]}" ]; then
      # Staged, but replaced since by a link to nothing: refused now, not after the builds.
      if [ -L "$target" ] && [ ! -e "$target" ]; then
        refuse 68 "release $release's $name is a link to nothing: move it away first"
      fi
      continue
    fi
    if [ -e "$marks/$name" ]; then
      refuse 68 "release $release's $name is staged with other contents: clean it up first"
    fi
    if [ -e "$target" ] || [ -L "$target" ]; then
      [ -e "$marks/$name.partial" ] ||
        refuse 68 "release $release's $name is there, but was not staged by this script: move it away first"
    fi
  done
  if [ -e "$releases/$release/analysis" ] || [ -L "$releases/$release/analysis" ]; then
    root_folder "$releases/$release/analysis" "release $release's analysis folder"
  fi
}

# One file of the manifest, downloaded, checked against its size and SHA-256, and only
# then put in the release's folder for its kind, as that kind's owner. A file already
# staged with the same checksum is not fetched again; one staged with another is refused
# (it may be what serves); a folder left by an interrupted stage is made again.
stage_file() {
  local name="$1" kind dest target marks="$state/stage/$release" incoming size sum uid gid archive=''
  kind="$(kind_of "$name")"
  dest="$releases/$release/$kind"
  target="$dest"
  [ "$kind" != analysis ] || target="$dest/${file_key[$name]##*/}"
  if [ "$(cat -- "$marks/$name" 2>/dev/null)" = "${file_sha[$name]}" ]; then
    if [ -e "$target" ]; then
      say "$name: already staged"
      return
    fi
    # Recorded, but gone since (removed by hand): fetched again.
    rm -f -- "$marks/$name"
  fi
  # Checked again here, just before it is replaced: the check before the pulls and
  # builds was long ago.
  if [ -e "$marks/$name" ]; then
    refuse 68 "release $release's $name is staged with other contents: clean it up first"
  fi
  if { [ -e "$target" ] || [ -L "$target" ]; } && [ ! -e "$marks/$name.partial" ]; then
    refuse 68 "release $release's $name is there, but was not staged by this script: move it away first"
  fi
  case "$name:${file_key[$name]}" in
    solr-index:*.tar.gz | solr-index:*.tgz | release-files:*.tar.gz | release-files:*.tgz) archive=-z ;;
    solr-index:*.tar | release-files:*.tar) archive=plain ;;
    solr-index:* | release-files:*) refuse 66 "$name is not a .tar, .tar.gz or .tgz archive" ;;
  esac

  incoming="$releases/.incoming-$release"
  rm -rf -- "$incoming"
  mkdir -m 0700 -- "$incoming" || fail 'cannot make the download folder'
  aws s3 cp --only-show-errors "s3://$bucket/${file_key[$name]}" "$incoming/$name" >/dev/null 2>&1 ||
    fail "could not download $name"
  # The size first (cheap), then the checksum: either wrong, and nothing is unpacked.
  size="$(stat -c %s -- "$incoming/$name")" || fail "cannot read the downloaded $name"
  [ "$size" = "${file_bytes[$name]}" ] || {
    rm -rf -- "$incoming"
    refuse 66 "$name is $size bytes, not the manifest's ${file_bytes[$name]}"
  }
  sum="$(sha256sum <"$incoming/$name" | cut -c1-64)" || fail "cannot read the downloaded $name"
  [ "$sum" = "${file_sha[$name]}" ] || {
    rm -rf -- "$incoming"
    refuse 66 "$name's SHA-256 is not the manifest's"
  }

  mkdir -p -m 0700 -- "$marks" && : >"$marks/$name.partial" || fail "cannot record $name as being staged"
  uid="${owner_of[$kind]%%:*}"
  gid="${owner_of[$kind]#*:}"
  if [ "$kind" = analysis ]; then
    # The folder root's, the file its owner's: made ready in root's own download folder,
    # then moved in whole. Root never writes into a folder another account can change
    # (install, writing there, sets the mode by path, which a link swapped in would
    # turn on any file).
    [ -d "$dest" ] || install -d -o "$ROOT_UID" -m 0755 -- "$dest" || fail "cannot make release $release's $kind folder"
    install -o "$uid" -g "$gid" -m 0644 -- "$incoming/$name" "$incoming/$name.ready" &&
      mv -f -T -- "$incoming/$name.ready" "$target" || fail "cannot put $name in place"
  else
    rm -rf -- "$dest"
    install -d -o "$uid" -g "$gid" -m 0755 -- "$dest" || fail "cannot make release $release's $kind folder"
    # Unpacked as its owner, never as root: an archive's links, devices or modes cannot
    # reach past what that account can write. Read from root's own copy on stdin.
    local options=(-x --no-same-owner --no-same-permissions -f - -C "$dest")
    [ "$archive" = plain ] || options=(-z "${options[@]}")
    (umask 022 && setpriv --reuid="$uid" --regid="$gid" --clear-groups -- tar "${options[@]}") <"$incoming/$name" ||
      {
        rm -rf -- "$dest" "$incoming"
        fail "could not unpack $name"
      }
  fi
  rm -rf -- "$incoming"
  # Staged first, then no longer half done: stopped between the two, the next stage
  # finds it staged (a half-done mark beside a staged one is never read).
  printf '%s\n' "${file_sha[$name]}" >"$marks/$name" && rm -f -- "$marks/$name.partial" ||
    fail "cannot record $name as staged"
  say "$name: downloaded, checked and unpacked"
}

# stage (research R5): everything the release needs on the server, while what serves
# serves on. Nothing here starts, stops or restarts a service, or moves a link a service
# reads; the switch does that. Each part is skipped when it is already done.
step_stage() {
  local checkout envfile name
  read_settings
  verify_release
  need checkout CHECKOUT '^/[A-Za-z0-9._/-]+$'
  need project COMPOSE_PROJECT '^[a-z0-9][a-z0-9_-]*$'
  need releases RELEASES_DIR '^/[A-Za-z0-9._/-]+$'
  need envfile CONTENT_NODE_ENV_FILE '^/[A-Za-z0-9._/-]+$'
  for name in "$checkout" "$releases" "$envfile"; do
    [[ $name/ != */../* ]] || fail 'CHECKOUT, RELEASES_DIR and CONTENT_NODE_ENV_FILE are absolute paths'
  done
  # The serving checkout's compose settings, read for the release's own .env below and,
  # first, for the credentials file content-node is given (search_settings). The checkout
  # may be reached through links (it is CHECKOUT's target): its folder and its .env
  # themselves are checked; the folders above it are the operator's (§5). Root's alone,
  # as the checkout is (README §5): compose, run as root, does what these say (which
  # files, which builds), so another account's word must not reach it.
  root_folder "$checkout/." 'the checkout'
  root_file "$checkout/.env" "the checkout's .env"
  search_settings
  interactor_settings
  read_owners
  root_folder "$releases" RELEASES_DIR
  image_tag="$(manifest_text imageTag)"
  [[ $image_tag =~ ^([0-9a-f]{40}|Release[1-9][0-9]{0,3})$ ]] || refuse 66 'the checked manifest names no image tag'
  read_files
  # The release already serving from its tree (a pipeline run again): the tree is
  # CHECKOUT's, so nothing in it is made again, and nothing is fetched.
  if [ "$(target_of "$checkout")" = "$state/trees/$commit" ]; then
    [ "$(sed -nE 's/^ *image: reactome\/graphdb_readonly:Release([0-9]+) *$/\1/p' -- "$state/trees/$commit/docker-compose.yml")" = "$release" ] ||
      refuse 66 "commit $commit's docker-compose.yml does not name graph release $release"
    say "release $release at $commit serves from its tree: nothing to stage"
    say ok
    return
  fi
  check_staged
  disk_check

  make_tree
  # The serving checkout's .env (checked above) and override, the release's own values
  # in its .env: so compose in the tree pulls and builds what the switch will run. The
  # override is root's alone too, and not a link.
  release_env "$checkout/.env" "$tree/.env" || fail "cannot write the release's .env"
  rm -f -- "$tree/docker-compose.override.yml"
  if [ -e "$checkout/docker-compose.override.yml" ] || [ -L "$checkout/docker-compose.override.yml" ]; then
    root_file "$checkout/docker-compose.override.yml" "the checkout's override"
    cp -- "$checkout/docker-compose.override.yml" "$tree/docker-compose.override.yml" ||
      fail 'cannot copy the override'
  fi

  read_compose_files
  # Production's tag is the release's, Release<NN>, which spec 032's workflow makes on the
  # day: staged days ahead, it may not exist yet. So production pulls the commit's images,
  # the very images that tag is copied from (by digest); the switch checks the tag names
  # them, and then runs at it. The tree's .env keeps the release's tag throughout.
  pull_tag="$image_tag"
  [ "$target" != production ] || pull_tag="$commit"
  (export IMAGE_TAG="$pull_tag" && compose pull --quiet --ignore-buildable) >/dev/null 2>&1 ||
    fail "could not pull the images at $pull_tag"
  say "images at $pull_tag: pulled"
  # The graph's read-only image and its volume, as next-release.sh makes them, starting
  # no graph: the commit's own copy, which is on main (verify_release).
  env COMPOSE_PROJECT="$project" CONTENT_NODE_ENV_FILE="$envfile" COMPOSE_FILE="$compose_files" \
    bash -- "$tree/deploy/graphdb/next-release.sh" fill >/dev/null 2>&1 || fail 'could not fill the graph'
  say "graph release $release: filled"
  # Marked for the disk check, which counts a part again until stage has made it.
  mkdir -p -m 0700 -- "$state/stage/$release" && : >"$state/stage/$release/graph" || fail 'cannot record the graph as filled'
  # One at a time: each build takes much of the host's memory.
  build_local java-library
  build_local pdf-export
  printf '%s\n' "$commit" >"$state/stage/$release/images" || fail 'cannot record the images as made'

  [ -d "$releases/$release" ] || [ -L "$releases/$release" ] ||
    mkdir -m 0755 -- "$releases/$release" || fail "cannot make release $release's folder"
  # Root's alone, whoever made it: root makes and moves things in it.
  root_folder "$releases/$release" "release $release's folder"
  for name in solr-index analysis-data analysis-experiments release-files; do
    stage_file "$name"
  done

  # What the switch reads: the release staged, at this commit and tag, in this tree.
  printf 'commit=%s\nimage_tag=%s\n' "$commit" "$image_tag" >"$state/stage/$release/staged.new" &&
    mv -f -- "$state/stage/$release/staged.new" "$state/stage/$release/staged" || fail 'cannot record the stage'
  say "staged $release $image_tag"
  say ok
}
# The server record (data-model.md): what served before the last switch, for rollback,
# and what that switch moved to. KEY=value lines in STATE_DIR, root's alone, written whole
# and moved into place; read as the settings are, never sourced.
readonly RECORD_KEYS=' release commit image_tag tree state graph graph_before graph_from graph_from_before old_web_unit host_graph_unit previous_release previous_commit previous_image_tag previous_tree previous_solr previous_analysis_data previous_experiments previous_current_search previous_current_analysis previous_current_files previous_java_library previous_pdf_export '
declare -A record=()
read_record() {
  local line key
  record=()
  [ -f "$state/record" ] || return 1
  while IFS= read -r line || [ -n "$line" ]; do
    [[ $line =~ ^([a-z_]+)=([A-Za-z0-9@._/:-]*)$ ]] || fail 'the server record is not KEY=value'
    key="${BASH_REMATCH[1]}"
    case "$RECORD_KEYS" in *" $key "*) ;; *) fail "the server record has an unknown key $key" ;; esac
    record[$key]="${BASH_REMATCH[2]}"
  done <"$state/record"
}
write_record() {
  local key
  for key in $RECORD_KEYS; do printf '%s=%s\n' "$key" "${record[$key]-}"; done >"$state/record.new" &&
    mv -f -- "$state/record.new" "$state/record" || fail 'cannot write the server record'
}

# A link's target, or nothing; and a link set to $2 at once (a new link moved over it),
# never removed first, so a reader finds the old target or the new, never none.
target_of() { readlink -- "$1" 2>/dev/null || true; }
# An empty $2: no link was there before, and none is left.
relink() {
  if [ -z "$2" ]; then
    [ ! -L "$1" ] || rm -f -- "$1"
    return
  fi
  ln -sfn -- "$2" "$1.new" && mv -fT -- "$1.new" "$1"
}

# A setting of the release's compose .env ($1), read as compose reads it: the last line
# for the key, unquoted, a trailing comment dropped; nothing when it is not there.
env_value() {
  sed -nE "s/^[[:space:]]*(export[[:space:]]+)?$2=[\"']?([A-Za-z0-9._:/@-]*)[\"']?([[:space:]]+#.*)?[[:space:]]*\$/\\2/p" -- "$1" 2>/dev/null | tail -1
}

# content-node on the server itself, at the port the serving .env gives it.
node_url() {
  local port
  port="$(env_value "$checkout/.env" CONTENT_NODE_PORT)"
  printf 'http://127.0.0.1:%s' "${port:-4400}"
}

# The release content-node serves, from the server itself, or nothing: its answer to
# the content service's version, the digits alone (the database's, through the cache
# every other answer uses), never read out of a JSON report another key could mislead.
answers() {
  curl -s -m 10 "$(node_url)/ContentService/data/database/version" 2>/dev/null |
    grep -E '^[0-9]+$' | head -1 || true
}

# Whether the credentials file's text (envtext, read once by search_settings) gives key $1
# a value, one matching the ERE $2 when given, read as content-node reads the file
# (tools/content-node/graph.ts): KEY=value lines, the first `=` splitting them, both sides
# trimmed, `#` lines skipped, the last line for a key winning. The text reaches awk on
# its standard input, never its arguments, and nothing of the value is printed.
env_file_has() {
  awk -v key="$1" -v form="${2:-.}" '
    /^[[:space:]]*#/ { next }
    { at = index($0, "="); if (at < 2) next
      k = substr($0, 1, at - 1); v = substr($0, at + 1)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", k); gsub(/^[[:space:]]+|[[:space:]]+$/, "", v)
      if (k == key) value = v }
    END { exit !(value ~ form) }' <<<"$envtext" 2>/dev/null
}

# What content-node's search needs from its credentials file (tools/content-node/solr.ts):
# SOLR_URL, an http(s) URL that carries no credentials, and SOLR_USER and SOLR_PASSWORD
# both or neither. Without them content-node starts and answers, but every search is a
# 500, which only the smoke tests after a switch would find. The keys missing are named,
# never a value.
#
# The file checked must be the file content-node is given: compose mounts the one the
# serving .env names (docker-compose.yml), for the script's own `up` and for anyone's
# after it, so that .env must name the settings' CONTENT_NODE_ENV_FILE. Root reads the
# file (its owner is content-node's account, mode 0600: README §1) once, at most 1 MiB
# and 5 s, so that a FIFO or a device named there cannot hold the deploy lock.
search_settings() {
  local envtext lines
  # One line for it, as COMPOSE_FILE has (read_compose_files): compose takes the last of
  # several, in forms env_value does not read.
  lines="$(grep -cE '^[[:space:]]*(export[[:space:]]+)?CONTENT_NODE_ENV_FILE[[:space:]]*[=:]' -- "$checkout/.env" 2>/dev/null || true)"
  [ "$lines" = 1 ] && [ "$(env_value "$checkout/.env" CONTENT_NODE_ENV_FILE)" = "$envfile" ] ||
    fail "the serving .env does not name the settings' CONTENT_NODE_ENV_FILE: content-node would be given another credentials file than the one checked"
  [ -f "$envfile" ] && [ -r "$envfile" ] || fail 'CONTENT_NODE_ENV_FILE names no file root can read'
  envtext="$(timeout 5 head -c 1048576 -- "$envfile" 2>/dev/null)" ||
    fail 'cannot read the credentials file (CONTENT_NODE_ENV_FILE)'
  # A byte-order mark, which content-node's reader trims with the first key's spaces.
  envtext="${envtext#$'\xef\xbb\xbf'}"
  env_file_has SOLR_URL ||
    fail "the credentials file (CONTENT_NODE_ENV_FILE) has no SOLR_URL: content-node's search needs it"
  # A scheme in any case, as a URL's is.
  env_file_has SOLR_URL '^[Hh][Tt][Tt][Pp][Ss]?://[^/@[:space:]]+(/[^[:space:]]*)?$' ||
    fail "the credentials file's SOLR_URL is not an http(s) URL without credentials (set SOLR_USER and SOLR_PASSWORD for those)"
  if env_file_has SOLR_USER && ! env_file_has SOLR_PASSWORD; then
    fail 'the credentials file has SOLR_USER but no SOLR_PASSWORD: content-node needs both or neither'
  fi
  if env_file_has SOLR_PASSWORD && ! env_file_has SOLR_USER; then
    fail 'the credentials file has SOLR_PASSWORD but no SOLR_USER: content-node needs both or neither'
  fi
}

# The two folders content-node's interactor operations write (spec 033,
# contracts/settings.md), which every deployment routes to it (#1491): PSICQUIC's cache
# and the custom interactors' token store. compose mounts each only when the serving .env
# sets it (docker-compose.yml); unset or empty, content-node starts and answers, but every
# PSICQUIC query goes to the third-party services uncached, and every upload and token
# read is a 503, which nothing before a visitor would find. Each must be an absolute path
# (compose takes a bare name for a named volume, and a relative one for a folder of the
# checkout) to a folder that is there, written plainly: one line, unquoted or quoted, no
# ${...} and no spaces. One line, as search_settings asks of CONTENT_NODE_ENV_FILE:
# compose takes the last of several, in forms env_value does not read. The key is
# named, never its value.
interactor_settings() {
  local key why dir lines
  for key in PSICQUIC_CACHE_DIR CUSTOM_INTERACTORS_DIR; do
    case "$key" in
      PSICQUIC_CACHE_DIR) why="content-node's PSICQUIC answers would go uncached" ;;
      CUSTOM_INTERACTORS_DIR) why='custom interactor uploads and token reads would answer 503' ;;
    esac
    lines="$(grep -cE "^[[:space:]]*(export[[:space:]]+)?$key[[:space:]]*[=:]" -- "$checkout/.env" 2>/dev/null || true)"
    dir="$(env_value "$checkout/.env" "$key")"
    [ "$lines" = 1 ] && [[ $dir == /* ]] && [ -d "$dir" ] ||
      fail "the serving .env does not set $key, once, to a folder by its absolute path: $why"
  done
}

# What switch and rollback need besides stage's settings.
switch_settings() {
  local name
  need state STATE_DIR '^/[A-Za-z0-9._/-]+$'
  need checkout CHECKOUT '^/[A-Za-z0-9._/-]+$'
  need project COMPOSE_PROJECT '^[a-z0-9][a-z0-9_-]*$'
  need releases RELEASES_DIR '^/[A-Za-z0-9._/-]+$'
  need envfile CONTENT_NODE_ENV_FILE '^/[A-Za-z0-9._/-]+$'
  need solr SOLR_CORE_DIR '^/[A-Za-z0-9._/-]+$'
  need solr_unit SOLR_UNIT '^[A-Za-z0-9@._-]+$'
  need tomcat_unit TOMCAT_UNIT '^[A-Za-z0-9@._-]+$'
  need data_link ANALYSIS_DATA_LINK '^/[A-Za-z0-9._/-]+$'
  need experiments_link EXPERIMENTS_LINK '^/[A-Za-z0-9._/-]+$'
  # Emptied at each switch: a real folder two levels down at least, never a link.
  need results ANALYSIS_RESULTS_DIR '^/[A-Za-z0-9_-][A-Za-z0-9._-]*(/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$'
  beta="${setting[BETA_PROJECT]-}"
  [ -z "$beta" ] || [[ $beta =~ ^[a-z0-9][a-z0-9_-]*$ ]] || fail 'BETA_PROJECT is not of its form'
  from_project="${setting[PREVIOUS_GRAPH_PROJECT]-}"
  [ -z "$from_project" ] || [[ $from_project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || fail 'PREVIOUS_GRAPH_PROJECT is not of its form'
  for name in "$state" "$checkout" "$releases" "$envfile" "$solr" "$data_link" "$experiments_link" "$results"; do
    [[ $name/ != */../* ]] && [[ $name/ != */./* ]] || fail 'a path in the settings has a . or .. part'
  done
  # Production's first move off the old stack (research R7): the old web server's unit
  # and the host graph database's, both or neither.
  old_web="${setting[OLD_WEB_UNIT]-}"
  host_graph="${setting[HOST_GRAPH_UNIT]-}"
  for name in "$old_web" "$host_graph"; do
    [ -z "$name" ] || [[ $name =~ ^[A-Za-z0-9@._-]+$ ]] || fail 'OLD_WEB_UNIT and HOST_GRAPH_UNIT are unit names'
  done
  if [ -n "$old_web$host_graph" ] && { [ -z "$old_web" ] || [ -z "$host_graph" ]; }; then
    fail 'OLD_WEB_UNIT and HOST_GRAPH_UNIT are set together (production'"'"'s first move) or not at all'
  fi
  # The serving checkout and the three things Solr and Tomcat read are links the switch
  # moves (README §5): one that is a file or folder would be replaced, and lost.
  for name in "$checkout" "$solr" "$data_link" "$experiments_link"; do
    [ -L "$name" ] || fail 'CHECKOUT, SOLR_CORE_DIR, ANALYSIS_DATA_LINK and EXPERIMENTS_LINK must be links (README §5)'
  done
  # Whoever can write CHECKOUT's folder can point it anywhere, and root runs compose there.
  root_folder "${checkout%/*}" "CHECKOUT's folder"
  if [ -L "$results" ] || [ ! -d "$results" ]; then fail 'ANALYSIS_RESULTS_DIR is not a folder'; fi
  root_folder "$releases" RELEASES_DIR
  root_folder "$state" STATE_DIR
}

# next-release.sh, run through CHECKOUT (the tree it names now), as the deploy script's
# settings say: this project, its credentials file, its Tomcat, the project the graph is
# taken from when that is another's, and at the first move the host graph database's
# unit (its switch stops that database before it starts the container, and its rollback
# stops the container before it starts that database again: FR-019, FR-020). Through
# CHECKOUT, so it and the compose runs after it see one project folder, and compose
# recreates nothing for a path.
next_release() {
  env COMPOSE_PROJECT="$project" CONTENT_NODE_ENV_FILE="$envfile" TOMCAT_UNIT="$tomcat_unit" \
    ${from_project:+PREVIOUS_GRAPH_PROJECT="$from_project"} ${host_unit:+HOST_GRAPH_UNIT="$host_unit"} \
    bash -- "$checkout/deploy/graphdb/next-release.sh" "$1" >/dev/null 2>&1
}

# beta reads dev's graph and dev's current links (research R6): its services that hold
# the release in memory are restarted, those that run, and nothing else of beta's.
restart_beta() {
  local service container failed=''
  [ -n "$beta" ] || return 0
  for service in content-node java-library render pdf-export; do
    container="$beta-$service-1"
    if [ "$(docker inspect -f '{{.State.Running}}' -- "$container" 2>/dev/null)" = true ]; then
      docker restart -- "$container" >/dev/null 2>&1 || {
        say "beta's $service did not restart"
        failed=yes
      }
    fi
  done
  [ -n "$failed" ] || say "beta's graph readers restarted"
  [ -z "$failed" ]
}

# The serving parts moved to one release: what switch does forward, and rollback back.
#   $1 the tree, $2 java-library's image, $3 pdf-export's, $4 the search index folder,
#   $5 the analysis data file, $6 the experiments file, $7 $8 $9 the current links'
#   targets (search, analysis, files).
# Every part is tried, and set whatever it was, so a second run after an interruption,
# or after one part failed, finishes it; it fails if any part did.
move_serving() {
  local service image ok=yes
  relink "$checkout" "$1" || ok=''
  for service in java-library pdf-export; do
    image="$2"
    [ "$service" = java-library ] || image="$3"
    [ -z "$image" ] || docker tag -- "$image" "$project-$service:latest" >/dev/null 2>&1 || ok=''
  done
  relink "$solr" "$4" || ok=''
  relink "$data_link" "$5" || ok=''
  relink "$experiments_link" "$6" || ok=''
  relink "$releases/current-search" "$7" || ok=''
  relink "$releases/current-analysis" "$8" || ok=''
  relink "$releases/current-files" "$9" || ok=''
  # The analysis service's results were computed on the release being left.
  find "$results" -mindepth 1 -delete 2>/dev/null || ok=''
  systemctl restart -- "$solr_unit" >/dev/null 2>&1 || ok=''
  [ -n "$ok" ] || say 'a part of what serves did not move'
  [ -n "$ok" ]
}

# The stack's services through CHECKOUT, one a line, but the graph, which next-release.sh
# alone starts and stops (up -d of a tree whose .env names the graph's profile would
# otherwise start this project's graph beside the one a hand-over's rollback started
# again), and but $1 when given. Sets `services`; fails with none.
stack_services() {
  services="$(cd -- "$checkout" && docker compose -p "$project" config --services 2>/dev/null |
    grep -vx -e graphdb ${1:+-e "$1"})" && [ -n "$services" ]
}

# The stack through CHECKOUT, up, but $2 when given, and content-node answering $1 (when
# known). Not compose's --wait: a service the release does not touch that fails its
# health check would fail every switch and every rollback alike. The smoke tests check
# the rest.
up_and_answering() {
  local tries=0 got='' services
  stack_services "${2-}" || {
    say 'the stack did not come up'
    return 1
  }
  # shellcheck disable=SC2086 # one service a word; their names have no space
  (cd -- "$checkout" && docker compose -p "$project" up -d --quiet-pull -- $services) >/dev/null 2>&1 || {
    say 'the stack did not come up'
    return 1
  }
  [ -n "$1" ] || return 0
  while [ "$tries" -lt 30 ]; do
    got="$(answers)"
    [ "$got" = "$1" ] && return 0
    sleep 10
    tries=$((tries + 1))
  done
  say "content-node answers ${got:-nothing}, not $1"
  return 1
}

# content-node's search answering, through Solr, from the server itself: a search that
# finds entries. The switch restarts Solr, which may load its new index for a while
# after content-node answers its health; and content-node without Solr's settings answers
# every search with a 500 while its health is fine. Bounded as up_and_answering is.
searching() {
  local tries=0 found
  while [ "$tries" -lt 30 ]; do
    # Read whole, then looked at: grep -q in a pipe can end curl early, and pipefail
    # would take that for a failure.
    found="$(curl -sf -m 10 "$(node_url)/ContentService/search/query?query=TP53&cluster=true" 2>/dev/null || true)"
    [[ $found == *'"entries":[{'* ]] && return 0
    sleep 10
    tries=$((tries + 1))
  done
  say "content-node's search finds nothing: Solr does not answer it"
  return 1
}

# Production's first move (research R7): the old web server out, then nginx in on the
# public ports, which the old one holds until it stops (FR-019's second half). Disabled,
# or it would take the ports back at the next boot. nginx must stay up a while: one that
# cannot bind is restarted by its policy, over and over, and looks running between.
old_web_to_nginx() {
  local before now tries=0
  systemctl stop -- "$old_web" >/dev/null 2>&1 || {
    say 'the old web server did not stop'
    return 1
  }
  systemctl disable -- "$old_web" >/dev/null 2>&1 || {
    say 'the old web server could not be disabled'
    return 1
  }
  say 'the old web server stopped and disabled'
  (cd -- "$checkout" && docker compose -p "$project" up -d --quiet-pull -- nginx) >/dev/null 2>&1 || {
    say 'nginx did not start'
    return 1
  }
  before="$(docker inspect -f '{{.State.Running}} {{.RestartCount}}' -- "$project-nginx-1" 2>/dev/null || true)"
  while [ "$tries" -lt 3 ]; do
    sleep 5
    now="$(docker inspect -f '{{.State.Running}} {{.RestartCount}}' -- "$project-nginx-1" 2>/dev/null || true)"
    if [[ $now != true\ * ]] || [ "$now" != "$before" ]; then
      say 'nginx did not stay up on the public ports'
      return 1
    fi
    tries=$((tries + 1))
  done
  say 'nginx serves the public ports'
}

# Back to what the record says served before: the reverse of switch. Every part is
# tried; the record says `rolled-back` only once all of them went through, so a rollback
# that failed part way is done again in full by the next, never called done.
roll_back() {
  local ok=yes kept services
  [ -n "${record[previous_tree]-}" ] || refuse 68 'no record of what served before'
  kept="$(kept_env)"
  record[state]=rolling-back
  write_record
  if [ -f "$kept" ] && [ -d "${record[previous_tree]}" ]; then
    cp -- "$kept" "${record[previous_tree]}/.env" || ok=''
  fi
  # The first move's (research R7), by the units the record names: the stack's services
  # stopped, nginx with them, so the old web server can take the public ports again; it
  # starts; and the graph's rollback below stops the container before the host graph
  # database starts (next-release.sh, told its unit).
  old_web="${record[old_web_unit]-}"
  host_unit="${record[host_graph_unit]-}"
  if [ -n "$old_web" ]; then
    # shellcheck disable=SC2086 # one service a word; their names have no space
    if stack_services && (cd -- "$checkout" && docker compose -p "$project" stop -- $services) >/dev/null 2>&1; then
      say "the stack's services stopped"
    else
      say "the stack's services did not stop"
      ok=''
    fi
    if systemctl enable -- "$old_web" >/dev/null 2>&1 && systemctl start -- "$old_web" >/dev/null 2>&1; then
      say 'the old web server serves again'
    else
      say 'the old web server did not start again'
      ok=''
    fi
  fi
  # The graph first, by the copy that switched it, through CHECKOUT pointed at that tree
  # again (one project folder for every compose run), and only while it is not as it
  # was before the switch (graph_back, read from the containers): a graph that never
  # moved is left alone, so next-release.sh's own record, left from an earlier switch,
  # cannot send it to an older release; one that moved is asked back until it is back.
  if [ "${record[graph]-}" = started ] && ! graph_back; then
    from_project="${record[graph_from]-}"
    if relink "$checkout" "${record[tree]}" && next_release rollback && graph_back; then
      say 'the graph is back as it was'
    else
      say 'the graph is not back as it was before the switch'
      ok=''
    fi
  fi
  move_serving "${record[previous_tree]}" "${record[previous_java_library]}" "${record[previous_pdf_export]}" \
    "${record[previous_solr]}" "${record[previous_analysis_data]}" "${record[previous_experiments]}" \
    "${record[previous_current_search]}" "${record[previous_current_analysis]}" "${record[previous_current_files]}" || ok=''
  # Tomcat, to read the analysis files moved back.
  systemctl restart -- "$tomcat_unit" >/dev/null 2>&1 || ok=''
  # The old stack serves without the stack's services, which stay stopped.
  [ -n "$old_web" ] || up_and_answering "${record[previous_release]}" || ok=''
  restart_beta || ok=''
  if [ -n "$ok" ]; then
    record[state]=rolled-back
    write_record
  else
    # A part that fails each time keeps the record at rolling-back, and every switch
    # refused, until a person fixes that part and runs rollback again (README §8).
    say 'a part of the rollback failed: fix it and run rollback again'
  fi
  [ -n "$ok" ]
}

# The serving .env kept for the rollback of this record's switch: named for it, so a
# record never pairs with another switch's copy.
kept_env() { printf '%s/previous-%s-%s.env' "$state" "${record[release]}" "${record[commit]}"; }

# A graph container's state, as `<image>:<running>`, or `none`.
graph_state() {
  local got
  got="$(docker inspect -f '{{.Config.Image}}:{{.State.Running}}' -- "$1-graphdb-1" 2>/dev/null || true)"
  [[ $got =~ ^[A-Za-z0-9._/:-]+:(true|false)$ ]] || got=none
  printf '%s' "$got"
}
# Whether this project's graph container runs release $1.
graph_on() { [ "$(graph_state "$project")" = "reactome/graphdb_readonly:Release$1:true" ]; }
# Whether a graph container ($1) serves as it did ($2, its state before the switch):
# one that ran runs the same image again; one that did not run (stopped, or none) does
# not run now, or runs the image it had (next-release.sh's rollback starts the previous
# release's graph); none recorded for it, it does not run now. next-release.sh stops,
# never removes, a container it rolls back from.
served_as_before() {
  local now before="$2"
  now="$(graph_state "$1")"
  case "$before" in
    *:true) [ "$now" = "$before" ] ;;
    *:false)
      [ "$now" = none ] || [[ $now == *:false ]] ||
        { [ "${now%:*}" = "${before%:*}" ] && [ "${now%:*}" != "reactome/graphdb_readonly:Release${record[release]-}" ]; }
      ;;
    *) [ "$now" = none ] || [[ $now == *:false ]] ;;
  esac
}
# Whether the graph serves as it did before the switch: this project's container, the
# one it was taken from at a hand-over (as the record names it), and at the first move
# the host graph database, running again.
graph_back() {
  served_as_before "$project" "${record[graph_before]-none}" &&
    { [ -z "${record[graph_from]-}" ] || served_as_before "${record[graph_from]}" "${record[graph_from_before]-none}"; } &&
    { [ -z "${record[host_graph_unit]-}" ] || systemctl is-active --quiet -- "${record[host_graph_unit]}" 2>/dev/null; }
}

# A value recorded must read back: a link target the record cannot hold is refused before
# anything moves, rather than leaving a record no rollback can read.
recordable() {
  local key
  for key in "${!record[@]}"; do
    [[ ${record[$key]} =~ ^[A-Za-z0-9@._/:-]*$ ]] || fail "what serves cannot be recorded ($key): see README §5"
  done
  [[ ${record[previous_tree]} == /* ]] || fail "CHECKOUT's target is not an absolute path"
}

# Production runs the release's write-once tag (FR-005, research R5): until spec 032's
# workflow has made it, the switch is refused (66), changing nothing. The git tag
# Release<NN> must name the manifest's commit (as the repository has it now, peeled
# through an annotated tag), and every published image the release runs must be at
# Release<NN> the image stage pulled at the commit: each is pulled at the tag (its layers
# are here already), so the stack then runs at it, and its id, the digest of its content,
# must be the commit's image's. dev runs at the commit's tag, and is not checked here.
release_tagged() {
  local tag="Release$release" repository refs tagged ref name images id got found=''
  [ "$target" = production ] || return 0
  [ "$image_tag" = "$tag" ] || refuse 66 "release $release is staged at $image_tag, not $tag"
  need repository REPOSITORY '^https://[A-Za-z0-9.-]+(:[0-9]+)?/[A-Za-z0-9._/-]+$'
  # Absent is an empty answer; a repository that cannot answer fails the step instead.
  refs="$(git_ ls-remote --tags "$repository" "refs/tags/$tag" "refs/tags/$tag^{}" 2>/dev/null)" ||
    fail "could not ask the repository for the git tag $tag"
  tagged="$(awk -v ref="refs/tags/$tag" '$2 == ref { direct = $1 } $2 == ref "^{}" { peeled = $1 }
    END { print (peeled != "" ? peeled : direct) }' <<<"$refs")"
  [ -n "$tagged" ] ||
    refuse 66 "there is no git tag $tag yet: make the release tag (spec 032's workflow), then switch again"
  [ "$tagged" = "$commit" ] || refuse 66 "the git tag $tag names $tagged, not the manifest's commit $commit"
  say "git tag $tag: on $commit"
  # The images the release runs, as compose reads its files at the tag.
  read_compose_files
  images="$(export IMAGE_TAG="$tag" && compose config --images 2>/dev/null)" || fail "cannot list the release's images"
  while IFS= read -r ref; do
    [[ $ref == "$registry"/* ]] || continue
    [[ $ref =~ ^"$registry"/([a-z0-9]+([._-][a-z0-9]+)*):"$tag"$ ]] || refuse 66 "the release runs ${ref#"$registry"/}, not at $tag"
    name="${BASH_REMATCH[1]}"
    read -r id < <(docker image inspect -f '{{.Id}}' -- "$registry/$name:$commit" 2>/dev/null) &&
      [[ $id =~ ^sha256:[0-9a-f]{64}$ ]] || refuse 68 "$name's image at $commit is not here: stage release $release again"
    docker pull --quiet -- "$registry/$name:$tag" >/dev/null 2>&1 ||
      refuse 66 "could not pull $name at $tag: make the release tag (spec 032's workflow), then switch again"
    read -r got < <(docker image inspect -f '{{.Id}}' -- "$registry/$name:$tag" 2>/dev/null) || got=''
    [ "$got" = "$id" ] || refuse 66 "$name's $tag is not commit $commit's image: a release's tag never moves"
    found=yes
  done <<<"$images"
  [ -n "$found" ] || fail 'the release runs no image of the registry'
  say "images at $tag: commit $commit's"
}

step_switch() {
  local staged_commit staged_tag folder previous service
  read_settings
  verify_release
  switch_settings
  search_settings
  interactor_settings
  read_files
  # Only a release staged at this commit (stage's record), from its tree.
  staged_commit="$(sed -nE 's/^commit=([0-9a-f]{40})$/\1/p' -- "$state/stage/$release/staged" 2>/dev/null || true)"
  staged_tag="$(sed -nE 's/^image_tag=([A-Za-z0-9._-]+)$/\1/p' -- "$state/stage/$release/staged" 2>/dev/null || true)"
  [ "$staged_commit" = "$commit" ] && [ -n "$staged_tag" ] || refuse 68 "release $release is not staged at $commit: stage it first"
  tree="$state/trees/$commit"
  image_tag="$staged_tag"
  [ -d "$tree" ] || refuse 68 "release $release's tree is gone: stage it again"
  folder="$releases/$release"

  if read_record; then
    # Already this release, by an earlier switch that finished: said, and nothing moved.
    if [ "${record[state]-}" = switched ] && [ "${record[release]-}" = "$release" ] &&
      [ "${record[commit]-}" = "$commit" ] && [ "$(target_of "$checkout")" = "$tree" ]; then
      say "release $release at $commit already serves"
      say ok
      return
    fi
    # A switch, or its rollback, not finished: what serves is half moved, and the record
    # is the only word on what served before. Finished first, never written over.
    case "${record[state]-}" in
      switching | rolling-back)
        if [ "${record[release]-}" != "$release" ] || [ "${record[commit]-}" != "$commit" ] || [ "${record[state]}" = rolling-back ]; then
          refuse 68 "the ${record[state]} of release ${record[release]-} did not finish: roll it back first"
        fi
        ;;
    esac
  fi
  # Production's first move (research R7): the old web server and the host graph database
  # serve, both, or the settings are stale (they are set only until the first move is
  # done). An interrupted switch is finished as it began, whatever the settings say now.
  host_unit=''
  if [ "${record[state]-}" = switching ]; then
    old_web="${record[old_web_unit]-}"
    host_unit="${record[host_graph_unit]-}"
  elif [ -n "$host_graph" ]; then
    systemctl is-active --quiet -- "$old_web" 2>/dev/null && systemctl is-active --quiet -- "$host_graph" 2>/dev/null ||
      fail 'OLD_WEB_UNIT and HOST_GRAPH_UNIT are set, but the old stack does not serve: they are taken out of the settings once the first move is done'
    host_unit="$host_graph"
    say 'the old stack serves: this is the first move off it'
  fi
  # Not the first move, and a host graph database running: next-release.sh would take it
  # (neo4j, its default) for the graph a rollback goes back to, and the stack would come
  # up beside it. (Switch only: a rollback goes by the record.)
  if [ -z "$host_unit" ] && systemctl is-active --quiet -- neo4j 2>/dev/null; then
    fail 'a host graph database (neo4j) runs: the first move off the old stack needs OLD_WEB_UNIT and HOST_GRAPH_UNIT (README §8)'
  fi
  # Production: the release's tag, on the commit and its images, before anything moves.
  release_tagged

  # What serves, recorded before anything moves, unless a switch to this release was
  # interrupted (the record is already its own, and what serves is half moved).
  # Finishing an interrupted switch: the hand-over it began, whatever the setting says now.
  if [ "${record[state]-}" = switching ]; then from_project="${record[graph_from]-}"; fi
  if [ "${record[state]-}" != switching ]; then
    previous="$(target_of "$checkout")"
    [ -n "$previous" ] && [ "$previous" != "$tree" ] || fail 'CHECKOUT names no serving tree'
    record=(
      [release]="$release" [commit]="$commit" [image_tag]="$staged_tag" [tree]="$tree" [state]=switching [graph]=''
      [previous_release]="$(answers)"
      [previous_commit]="$(env_value "$checkout/.env" IMAGE_TAG)"
      [previous_image_tag]="$(env_value "$checkout/.env" IMAGE_TAG)"
      [previous_tree]="$previous"
      [previous_solr]="$(target_of "$solr")"
      [previous_analysis_data]="$(target_of "$data_link")"
      [previous_experiments]="$(target_of "$experiments_link")"
      [previous_current_search]="$(target_of "$releases/current-search")"
      [previous_current_analysis]="$(target_of "$releases/current-analysis")"
      [previous_current_files]="$(target_of "$releases/current-files")"
      [previous_java_library]=''
      [previous_pdf_export]=''
      [graph_before]="$(graph_state "$project")"
      [graph_from]="$from_project"
      [graph_from_before]=''
      [old_web_unit]="$old_web"
      [host_graph_unit]="$host_unit"
    )
    [ -z "$from_project" ] || record[graph_from_before]="$(graph_state "$from_project")"
    # The images serving under compose's name, kept under a name of their own until
    # cleanup: by id alone, an image no longer tagged is pruned, and no rollback can
    # put it back.
    for service in java-library pdf-export; do
      if docker image inspect -- "$project-$service:latest" >/dev/null 2>&1; then
        docker tag -- "$project-$service:latest" "$project-$service:before-$commit" >/dev/null 2>&1 ||
          fail "cannot keep $service's serving image"
        record[previous_${service/-/_}]="$project-$service:before-$commit"
      fi
    done
    [[ ${record[previous_commit]} =~ ^[0-9a-f]{40}$ ]] || record[previous_commit]=''
    recordable
    # The serving .env, kept as it was, under this switch's own name: the rollback puts
    # it back.
    cp -- "$checkout/.env" "$(kept_env).new" && mv -f -- "$(kept_env).new" "$(kept_env)" ||
      fail 'cannot keep the serving .env'
    write_record
    say "recorded what serves: release ${record[previous_release]:-unknown}"
  fi

  # The release's .env, from the serving one as it was (kept above), in its tree, with the
  # day it goes live.
  live="$release:$(date -u +%F)"
  [[ $live =~ ^[1-9][0-9]{0,3}:[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || fail 'cannot read the day'
  release_env "$(kept_env)" "$tree/.env" || fail "cannot write the release's .env"
  # From here on what serves changes: any failure goes back by itself.
  if ! move_serving "$tree" "$project-java-library:$commit" "$project-pdf-export:$commit" "$folder/search" \
    "$folder/analysis/${file_key[analysis-data]##*/}" "$folder/analysis/${file_key[analysis-experiments]##*/}" \
    "$folder/search" "$folder/analysis" "$folder/files"; then
    say 'could not move what serves: rolling back'
    roll_back || fail 'the switch failed, and so did its rollback: run rollback again, or see status'
    fail 'the switch failed, and was rolled back'
  fi
  say 'checkout, images, search index, analysis files and current links moved'
  # The graph's switch marked as started only when the graph has to move: this
  # project's container does not run the release yet (a hand-over, or another
  # release). A site-only release leaves the graph where it is. Whether it did move is
  # read from the containers at the rollback, not from next-release.sh's exit code.
  if [ -z "${record[graph]-}" ] && ! graph_on "$release"; then
    record[graph]=started
    write_record
  fi
  # The graph, then the stack's services on it (at the first move, the host graph
  # database stopped by next-release.sh before the container starts, and the services'
  # memory asked for only once the host database's is freed: FR-019's first half), then at
  # the first move nginx, once the old web server has let the public ports go (its second
  # half).
  if ! next_release switch; then
    say 'the graph did not switch: rolling back'
    roll_back || fail 'the switch failed, and so did its rollback: run rollback again, or see status'
    fail 'the switch failed, and was rolled back'
  fi
  if [ -n "$host_unit" ] && systemctl is-active --quiet -- "$host_unit" 2>/dev/null; then
    say 'the host graph database still runs beside the graph container: rolling back (never two graphs)'
    roll_back || fail 'the switch failed, and so did its rollback: run rollback again, or see status'
    fail 'the switch failed, and was rolled back'
  fi
  say "graph release $release serves"
  if ! up_and_answering "$release" ${old_web:+nginx}; then
    say 'the stack did not come up on the release: rolling back'
    roll_back || fail 'the switch failed, and so did its rollback: run rollback again, or see status'
    fail 'the switch failed, and was rolled back'
  fi
  if ! searching; then
    say "the release's search does not answer: rolling back"
    roll_back || fail 'the switch failed, and so did its rollback: run rollback again, or see status'
    fail 'the switch failed, and was rolled back'
  fi
  if [ -n "$old_web" ] && ! old_web_to_nginx; then
    say 'nginx did not take the public ports from the old web server: rolling back'
    roll_back || fail 'the switch failed, and so did its rollback: run rollback again, or see status'
    fail 'the switch failed, and was rolled back'
  fi
  # beta not restarting does not undo dev's switch, which worked: said, for a person.
  restart_beta || say "beta's graph readers are not all restarted: restart them by hand"
  record[state]=switched
  write_record
  say "serving $release ${record[image_tag]}"
  say ok
}

step_rollback() {
  read_settings
  switch_settings
  read_record || refuse 68 'no record of a switch to roll back'
  [ "${record[release]-}" = "$release" ] || refuse 68 "the last switch was to release ${record[release]-none}, not $release"
  if [ "${record[state]-}" = rolled-back ]; then
    say "already rolled back: release ${record[previous_release]:-unknown} serves"
    say ok
    return
  fi
  roll_back || fail 'the rollback did not finish: run rollback again, or see status'
  say "serving ${record[previous_release]:-unknown} ${record[previous_image_tag]:-unknown}"
  say ok
}
# cleanup (research R5): once a person says the release serving is good, everything of
# the releases before it: their folders, trees, staged records, images and graphs.
# Never a folder a serving link or a current link names (beta reads those), nor
# anything of a release staged after it. The record gives up the rollback first, so a
# cleanup stopped part way never leaves a rollback into what it removed.
step_cleanup() {
  local keep=() keep_commits=() folder link target name tag kept newer='' staged_commit resolved
  read_settings
  switch_settings
  need registry REGISTRY '^([a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]+)?|[a-z0-9-]+:[0-9]+)(/[a-z0-9]+([._-][a-z0-9]+)*)+$'
  read_record || refuse 68 'no switch recorded: nothing to clean up after'
  [ "${record[release]-}" = "$release" ] && [ "${record[state]-}" = switched ] &&
    [ "$(target_of "$checkout")" = "${record[tree]-}" ] ||
    refuse 68 "release $release is not the one serving, switched to and finished"
  mirror "$state"
  commit="${record[commit]}"
  image_tag="${record[image_tag]}"

  # No rollback from here on: the record says so before anything goes.
  for name in $RECORD_KEYS; do
    case "$name" in previous_* | old_web_unit | host_graph_unit) record[$name]='' ;; esac
  done
  write_record
  rm -f -- "$state"/previous-*.env
  say 'no rollback is left'

  # What serves, or what beta reads: every target of the links the switch moves, as
  # the paths they resolve to (a relative link, or one through a linked folder).
  for link in "$solr" "$data_link" "$experiments_link" "$releases/current-search" \
    "$releases/current-analysis" "$releases/current-files"; do
    [ -L "$link" ] || continue
    resolved="$(realpath -m -- "$link" 2>/dev/null)" || fail 'cannot resolve a serving link'
    keep+=("$resolved")
  done
  # Releases staged after this one keep their folder, tree and builds.
  for folder in "$state/stage"/*; do
    name="${folder##*/}"
    [[ $name =~ ^[1-9][0-9]{0,3}$ ]] && [ "$name" -gt "$release" ] || continue
    newer+=" $name"
    staged_commit="$(sed -nE 's/^commit=([0-9a-f]{40})$/\1/p' -- "$folder/staged" 2>/dev/null || true)"
    [ -z "$staged_commit" ] || keep_commits+=("$staged_commit")
    # Its image tag too (Release<NN> on production), which its images are pulled at.
    tag="$(sed -nE 's/^image_tag=([A-Za-z0-9._-]+)$/\1/p' -- "$folder/staged" 2>/dev/null || true)"
    [ -z "$tag" ] || keep_commits+=("$tag")
  done
  for folder in "$releases"/*; do
    name="${folder##*/}"
    [[ $name =~ ^[1-9][0-9]{0,3}$ ]] && [ -d "$folder" ] && [ ! -L "$folder" ] || continue
    [ "$name" -lt "$release" ] || continue
    resolved="$(realpath -m -- "$folder")" || fail 'cannot resolve a release folder'
    kept=''
    for target in "${keep[@]}"; do
      case "$target/" in "$resolved"/*) kept=yes ;; esac
    done
    if [ -n "$kept" ]; then
      say "release $name's folder: kept, a serving or current link names it"
      continue
    fi
    rm -rf -- "$folder" || fail "could not remove release $name's folder"
    rm -rf -- "$state/stage/$name"
    say "release $name's folder: removed"
  done
  rm -rf -- "$releases"/.incoming-*

  # The trees of other commits, and their worktree records; never a staged release's.
  for folder in "$state/trees"/*; do
    [ -d "$folder" ] && [ "$folder" != "${record[tree]}" ] || continue
    case " ${keep_commits[*]-} " in *" ${folder##*/} "*) continue ;; esac
    git_ worktree remove --force -- "$folder" >/dev/null 2>&1 || rm -rf -- "$folder"
    say "tree at ${folder##*/}: removed"
  done
  git_ worktree prune >/dev/null 2>&1 || true

  # Images: the builds of other commits and the images kept for a rollback; the
  # published images of the stack, at other tags. Only the stack's own names, never
  # another image of the registry's; never a staged release's. One a container still
  # uses is refused by docker, and stays.
  for name in java-library pdf-export; do
    while IFS= read -r tag; do
      [[ $tag =~ ^(before-)?[0-9a-f]{40}$ ]] && [ "$tag" != "$commit" ] || continue
      case " ${keep_commits[*]-} " in *" ${tag#before-} "*) continue ;; esac
      docker image rm -- "$project-$name:$tag" >/dev/null 2>&1 && say "$name at $tag: removed"
    done < <(docker image ls --format '{{.Tag}}' -- "$project-$name" 2>/dev/null || true)
  done
  while IFS= read -r name; do
    tag="${name##*:}"
    [[ $name =~ ^"$registry"/(site|content-node|render|analysis-gateway|mcp|nginx-[a-z]+):([0-9a-f]{40}|Release[1-9][0-9]{0,3})$ ]] || continue
    [ "$tag" != "$image_tag" ] && [ "$tag" != "$commit" ] || continue
    case " ${keep_commits[*]-} " in *" $tag "*) continue ;; esac
    docker image rm -- "$name" >/dev/null 2>&1 && say "image ${name#"$registry"/}: removed"
  done < <(docker image ls --format '{{.Repository}}:{{.Tag}}' 2>/dev/null || true)

  # The graphs of earlier releases, as next-release.sh removes them: all but this
  # release's, so not while a later release is staged (its graph is filled).
  if [ -n "$newer" ]; then
    say "earlier graphs: kept, release${newer} is staged"
  else
    next_release cleanup || fail 'next-release.sh cleanup failed'
    say 'earlier graphs: removed'
  fi
  say "cleaned up: release $release serves"
  say ok
}

# status: what serves, what is staged, and the last long step: its state and its log.
step_status() {
  local folder tag line last=''
  read_settings
  state_folder
  # The last long step's end, read before the record: a switch or rollback writes its
  # record whole before it records its end, so an end read first has a record at least as
  # new behind it, and one report never says unfinished beside done. (Read the other way
  # round, a switch ending between the two reads was both.) Said last, as ever.
  if read_progress; then
    # Running, but nothing holds the lock: the step was killed (a reboot, say).
    # Read again while holding the lock: a step that ended in between wrote its end, and
    # none can start until it is let go.
    if [ "${progress[state]}" = running ]; then
      local held=''
      if exec {held}>>"$state/lock" && flock -n "$held"; then
        local first_step="${progress[step]}" first_release="${progress[release]}"
        if read_progress; then
          [ "${progress[state]}" != running ] || progress[state]=interrupted
        else
          # Unreadable now: what was read first stands.
          progress=([step]="$first_step" [release]="$first_release" [state]=running [exit]='')
        fi
      fi
      [ -z "$held" ] || exec {held}>&-
    fi
    last="last: ${progress[step]} ${progress[release]} ${progress[state]}${progress[exit]:+ (exit ${progress[exit]})}"
  fi
  if read_record && [ -n "${record[release]-}" ]; then
    case "${record[state]-}" in
      switched) say "serving ${record[release]} ${record[image_tag]:-unknown}" ;;
      rolled-back) say "serving ${record[previous_release]:-unknown} ${record[previous_image_tag]:-unknown}" ;;
      *) say "unfinished: the ${record[state]:-switch} of release ${record[release]}: run switch or rollback again" ;;
    esac
  else
    say 'serving: no switch recorded'
  fi
  for folder in "$state/stage"/*; do
    [ -f "$folder/staged" ] || continue
    [ "${record[state]-}" != switched ] || [ "${folder##*/}" != "${record[release]-}" ] || continue
    tag="$(sed -nE 's/^image_tag=([A-Za-z0-9._-]+)$/\1/p' -- "$folder/staged")"
    say "staged ${folder##*/} ${tag:-unknown}"
  done
  if [ -n "$last" ]; then
    say "$last"
    # Its log: the step's own lines (its commands' errors are kept apart), printable
    # only, the last forty.
    while IFS= read -r line; do say "log: $line"; done < <(LC_ALL=C tr -cd '[:print:]\n' <"$state/last.log" 2>/dev/null | tail -40 | cut -c1-300)
  else
    say 'last: no step run yet'
  fi
  say ok
}

# STATE_DIR, checked, for the steps that need no more than it.
state_folder() {
  need state STATE_DIR '^/[A-Za-z0-9._/-]+$'
  [[ $state/ != */../* ]] || fail 'STATE_DIR is not of its form'
  root_folder "$state" STATE_DIR
}

# The last long step's progress (STATE_DIR/progress): step, release, state (running,
# done or failed) and its exit code once it ended.
declare -A progress=()
read_progress() {
  local line
  progress=()
  [ -f "$state/progress" ] || return 1
  while IFS= read -r line; do
    [[ $line =~ ^(step|release|state|exit|pid)=([a-z0-9]*)$ ]] && progress[${BASH_REMATCH[1]}]="${BASH_REMATCH[2]}"
  done <"$state/progress"
  [ -n "${progress[step]-}" ]
}
write_progress() {
  printf 'step=%s\nrelease=%s\nstate=%s\nexit=%s\npid=%s\n' "$step" "$release" "$1" "${2-}" "${3-}" >"$state/progress.new" &&
    mv -f -- "$state/progress.new" "$state/progress"
}

# One step at a time on a server (FR-006): a lock in STATE_DIR, held for the step's
# whole length, by the detached child of a long step too. Another request while it is
# held is answered 75.
lock_fd=''
take_lock() {
  exec {lock_fd}>>"$state/lock" || fail 'cannot open the lock'
  if ! flock -n "$lock_fd"; then
    if read_progress; then say "busy: ${progress[step]} ${progress[release]} is ${progress[state]}"; else say 'busy: another step runs'; fi
    exit 75
  fi
}

# A long step (stage, switch, rollback, cleanup) runs detached from the connection, so a
# dropped connection never stops a switch half way: this answers `started <step>
# <release>` at once, and a child in a session of its own, holding the lock, runs the
# step, its lines in STATE_DIR/last.log and its end in STATE_DIR/progress, which status
# reads. The child is the installed script again, told the lock's descriptor; it acts
# only if that descriptor is this state folder's lock, held (sudo passes no environment
# from the deploy account, so only root can start one).
long() {
  local fd
  read_settings
  state_folder
  if [ -n "${DEPLOY_RELEASE_LOCK_FD+set}" ]; then
    fd="$DEPLOY_RELEASE_LOCK_FD"
    unset DEPLOY_RELEASE_LOCK_FD
    # The descriptor is this state folder's lock (the same file, by device and inode,
    # however STATE_DIR is spelled), and held: flock on it succeeds only for the
    # holder's open file, which the child shares.
    [[ $fd =~ ^[0-9]{1,4}$ ]] && [ -e "$state/lock" ] &&
      [ "$(stat -L -c %d:%i -- "/proc/self/fd/$fd" 2>/dev/null)" = "$(stat -c %d:%i -- "$state/lock")" ] &&
      flock -n "$fd" || fail 'not started by a step holding the lock'
    # The child, holding the lock: its end recorded whatever happens next. (A process
    # that is not, failing the check above, must not write over the progress of the
    # step that does.)
    detached=yes
    lock_fd="$fd"
    write_progress running '' "$$"
    "$1"
    return
  fi
  take_lock
  write_progress running || fail 'cannot write the progress'
  : >"$state/last.log" || fail 'cannot write the log'
  setsid -f env DEPLOY_RELEASE_LOCK_FD="$lock_fd" "$INSTALLED" "$release" "$step" \
    </dev/null >>"$state/last.log" 2>"$state/last.err" || {
    write_progress failed 1
    fail 'could not start the step'
  }
  log "$release $step: started"
  printf 'started %s %s\n' "$step" "$release"
}

# The root half: run by sudo with the two words, checked again as one request.
root_half() {
  # Two words that make one request: with one space in the grammar, no word can hold
  # another's part.
  if [ "$EUID" != "$ROOT_UID" ] || [ "$#" -ne 2 ] || ! [[ "$1 $2" =~ $GRAMMAR ]]; then
    log "refused as root: $(quoted "$*")"
    echo 'refused: not <release> <step>'
    exit "$REFUSED"
  fi
  release="$1"
  step="$2"
  log "running: $release $step"
  trap finish EXIT
  # Killed (a reboot, a stop): recorded as failed with the signal's code. The EXIT trap
  # alone would read $? as 0 here, and call a switch stopped half way done.
  trap 'exit 143' TERM
  trap 'exit 130' INT
  trap 'exit 129' HUP
  case "$step" in
    check)
      read_settings
      state_folder
      take_lock
      step_check
      ;;
    stage) long step_stage ;;
    switch) long step_switch ;;
    rollback) long step_rollback ;;
    cleanup) long step_cleanup ;;
    status) step_status ;;
    *)
      # Not reachable past the grammar; here so a step added to one and not the other
      # is refused rather than falling through.
      echo 'refused: not <release> <step>'
      exit "$REFUSED"
      ;;
  esac
}

# Logs the result, and removes the step's temporary folder (only one mktemp made).
finish() {
  local status=$?
  log "$release $step: exit $status"
  # A detached step's end, for status: done, or failed with its code.
  if [ -n "$detached" ]; then
    if [ "$status" -eq 0 ]; then write_progress done 0; else write_progress failed "$status"; fi
  fi
  if [[ $workdir == /*/deploy-release.?????????? ]] && [ ! -L "$workdir" ]; then rm -rf -- "$workdir"; fi
  if [ -n "$pulled_image" ]; then docker image rm -- "$pulled_image" >/dev/null 2>&1 || true; fi
  exit "$status"
}

release=''
step=''
detached=''
workdir=''
pulled_image=''
manifest=''
commit=''
# The settings and what verify_release and stage find, for the steps after them.
target=''
state=''
registry=''
s3=''
bucket=''
prefix=''
project=''
releases=''
tree=''
image_tag=''
pull_tag=''
entries=()
checkout=''
envfile=''
solr=''
solr_unit=''
tomcat_unit=''
data_link=''
experiments_link=''
results=''
beta=''
from_project=''
# The first move's units (research R7): the settings', or the record's for a rollback.
old_web=''
host_graph=''
host_unit=''
if [ "$#" -eq 0 ]; then
  wrapper
else
  root_half "$@"
fi
