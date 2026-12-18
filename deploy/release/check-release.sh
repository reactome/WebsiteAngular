#!/bin/bash
# The pipeline's Check stage, its first half (spec 035 T023, contracts/jenkins-job.md):
# what must hold before anything is uploaded or sent to a server. The second half,
# upload-files.sh, uploads the release's files and writes the manifests.
#
#     check-release.sh <release> <commit>
#
# ACTION, the job's parameter, must be `release` or `stage-production` (production
# staged days ahead: the same checks, and the same files and manifests uploaded);
# the job's other actions (rollbacks, cleanups) run no Check, and are refused here.
#
# Run from a checkout of this repository whose `origin` is the public one (the
# job's own workspace), after the release's last step has published its download
# folder (research R3, OQ12). Settings, from the job's credentials:
#   REGISTRY       where the published images are (the registry's host and path)
#   DOWNLOAD_SITE  the public download site (https://download.reactome.org)
#   APPROVERS      the Jenkins group that may approve production (T041): an empty one
#                  would leave the approval open to anyone who can run the job, so the
#                  run is refused here, before anything is uploaded or deployed
#
# In order, each refusing with what it found:
#   1. the release and commit are well formed;
#   2. the commit is on `main`'s history;
#   3. the commit's docker-compose.yml names the release's graph;
#   4. every image the commit's compose file pulls is published at the commit;
#   5. the release's folder on the download site has a file every release writes.
# Exits 0 when all hold, 1 naming what did not, 2 on a usage error.
set -euo pipefail

fail() {
  echo "check: failed: $*" >&2
  exit 1
}
usage() {
  echo "usage: check-release.sh <release> <commit>; check: $*" >&2
  exit 2
}

[ $# -eq 2 ] || usage 'two arguments'
release="$1"
commit="$2"
[[ $release =~ ^[1-9][0-9]{0,3}$ ]] || usage "RELEASE $release is not a release number"
[[ $commit =~ ^[0-9a-f]{40}$ ]] || usage 'COMMIT is not 40 lower-case hex characters'
case "${ACTION:-}" in
  release | stage-production) ;;
  rollback-dev | rollback-production | cleanup-dev | cleanup-production)
    usage "ACTION ${ACTION} runs no Check" ;;
  *) usage "ACTION ${ACTION:-} is not one of the job's actions" ;;
esac
DOWNLOAD_SITE="${DOWNLOAD_SITE:-https://download.reactome.org}"
[ -n "${REGISTRY:-}" ] || usage 'REGISTRY is not set'
[[ $REGISTRY =~ ^([a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]+)?|[a-z0-9-]+:[0-9]+)(/[a-z0-9]+([._-][a-z0-9]+)*)+$ ]] ||
  usage 'REGISTRY is not <host>/<path>'
[[ $DOWNLOAD_SITE =~ ^https://[a-z0-9.-]+$ ]] || usage 'DOWNLOAD_SITE is not https://<name>'
approvers="${APPROVERS:-}"
[ -n "${approvers//[[:space:],]/}" ] || usage "APPROVERS is empty: the approval would be open to anyone"
echo "check: release $release at $commit"

# 2. On main's history: the commit decides what is deployed, and only what main has
# taken may be (research R4). The servers check it again.
# main into a ref of its own, so a fetch of the commit cannot stand in for it.
git fetch --quiet origin "+refs/heads/main:refs/release-check/main" || fail 'cannot fetch main'
git cat-file -e "$commit^{commit}" 2>/dev/null || git fetch --quiet origin "$commit" 2>/dev/null ||
  fail "commit $commit is not in the repository"
git merge-base --is-ancestor "$commit" refs/release-check/main 2>/dev/null ||
  fail "commit $commit is not on main's history"
echo "check: $commit is on main"

# 3. The graph the commit's compose file runs is the release's, read as the deploy
# script reads it (deploy-release.sh, stage).
compose="$(git show "$commit:docker-compose.yml")" || fail "commit $commit has no docker-compose.yml"
named="$(sed -nE 's/^ *image: reactome\/graphdb_readonly:Release([0-9]+) *$/\1/p' <<<"$compose")"
[ "$named" = "$release" ] || fail "commit $commit's docker-compose.yml names graph release ${named:-none}, not $release"
echo "check: the commit's graph is release $release"

# 4. Each image the compose file names from the registry, at the commit's tag. nginx's
# name takes NGINX_ENV: dev runs the candidate's, production production's.
mapfile -t images < <(sed -nE 's/^ *image: \$\{REGISTRY:-[^}]*\}\/([a-z0-9-]+)(\$\{NGINX_ENV:-[a-z]+\})?:\$\{IMAGE_TAG:-[^}]*\} *$/\1\2/p' <<<"$compose" | sort -u)
[ "${#images[@]}" -gt 0 ] || fail "commit $commit's docker-compose.yml names no published image"
for image in "${images[@]}"; do
  case "$image" in
    *'${NGINX_ENV'*) names=("${image%%\$*}candidate" "${image%%\$*}production") ;;
    *) names=("$image") ;;
  esac
  for name in "${names[@]}"; do
    # The public registry turns anonymous callers away when they ask too often
    # ("toomanyrequests"): that says nothing about the image, so it is asked again,
    # waiting longer each time, rather than reported as not published.
    for wait in 5 15 30 60 0; do
      answer="$(docker manifest inspect "$REGISTRY/$name:$commit" 2>&1 >/dev/null)" && break
      case "$answer" in *toomanyrequests* | *'429 Too Many Requests'*) ;; *) wait=0 ;; esac
      [ "$wait" -gt 0 ] || fail "image $name is not published at $commit"
      echo "check: the registry is busy; asking about $name again in ${wait} s"
      sleep "$wait"
    done
    echo "check: image $name at $commit"
  done
done

# 5. The release's public download folder is there (OQ12: published before this runs).
download="$DOWNLOAD_SITE/$release/ReactomePathways.txt"
curl --fail --silent --show-error --head --max-time 60 --output /dev/null -- "$download" ||
  fail "the download site has no release $release folder ($download)"
echo "check: the download site has release $release"

echo "check: ok"
