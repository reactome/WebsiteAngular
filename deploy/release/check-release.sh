#!/bin/bash
# The pipeline's Check stage (spec 035 T023, contracts/jenkins-job.md): what must
# hold before anything is sent to a server, and the two manifests written.
#
#     check-release.sh <release> <commit> <run number>
#
# ACTION, the job's parameter, must be `release`: the job's other actions
# (data-model.md) are spec 035 T043's, and until then refused here.
#
# Run from a checkout of this repository whose `origin` is the public one (the
# job's own workspace). Settings, from the job's credentials, never written here:
#   S3_PREFIX      s3://<bucket>/<release prefix>, as the servers' settings name it
#   RELEASE_FILES  four lines, `<name>=<path under the release's folder in S3>`:
#                  solr-index, analysis-data, analysis-experiments, release-files
#                  (where the release's earlier steps archived each, research R3)
#   REGISTRY       where the published images are (the registry's host and path)
#   DOWNLOAD_SITE  the public download site (https://download.reactome.org)
#   WORK           a folder of the run's own for the listing and the manifests,
#                  made if missing; the job archives it
#
# In order, each refusing with what it found:
#   1. the release and commit are well formed;
#   2. the commit is on `main`'s history;
#   3. the commit's docker-compose.yml names the release's graph;
#   4. every image the commit's compose file pulls is published at the commit;
#   5. the release's folder on the download site has a file every release writes;
#   6. each of the four files is in S3 under the release's folder: its size, and
#      its SHA-256 read from the object itself;
#   7. dev's and production's manifests written by tools/release-check/manifest.ts,
#      checked by it again, and put in `<release prefix>/<NN>/website/`.
# Exits 0 when all hold, 1 naming what did not, 2 on a usage error.
set -euo pipefail

fail() {
  echo "check: failed: $*" >&2
  exit 1
}
usage() {
  echo "usage: check-release.sh <release> <commit> <run number>; check: $*" >&2
  exit 2
}

[ $# -eq 3 ] || usage 'three arguments'
release="$1"
commit="$2"
run="$3"
[[ $release =~ ^[1-9][0-9]{0,3}$ ]] || usage "RELEASE $release is not a release number"
[[ $commit =~ ^[0-9a-f]{40}$ ]] || usage 'COMMIT is not 40 lower-case hex characters'
[[ $run =~ ^[1-9][0-9]*$ ]] || usage 'the run number is not a number'
case "${ACTION:-}" in
  release) ;;
  stage-production | rollback-dev | rollback-production | cleanup-dev | cleanup-production)
    usage "ACTION ${ACTION} is not built yet (spec 035 T043)" ;;
  *) usage "ACTION ${ACTION:-} is not one of the job's actions" ;;
esac
DOWNLOAD_SITE="${DOWNLOAD_SITE:-https://download.reactome.org}"
for name in S3_PREFIX RELEASE_FILES REGISTRY WORK; do
  [ -n "${!name:-}" ] || usage "$name is not set"
done
[[ $S3_PREFIX =~ ^s3://[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]/[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$ ]] ||
  usage 'S3_PREFIX is not s3://<bucket>/<prefix>'
[[ $REGISTRY =~ ^([a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]+)?|[a-z0-9-]+:[0-9]+)(/[a-z0-9]+([._-][a-z0-9]+)*)+$ ]] ||
  usage 'REGISTRY is not <host>/<path>'
[[ $DOWNLOAD_SITE =~ ^https://[a-z0-9.-]+$ ]] || usage 'DOWNLOAD_SITE is not https://<name>'
mkdir -p -- "$WORK" || usage 'WORK cannot be made'
# The manifest's writer and checker beside this script, in the same checkout.
manifest_ts="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)/tools/release-check/manifest.ts"
bucket="${S3_PREFIX#s3://}"
bucket="${bucket%%/*}"
prefix="${S3_PREFIX#s3://"$bucket"/}"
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
    docker manifest inspect "$REGISTRY/$name:$commit" >/dev/null 2>&1 ||
      fail "image $name is not published at $commit"
    echo "check: image $name at $commit"
  done
done

# 5. The release's public download folder is there (OQ12: published before this runs).
download="$DOWNLOAD_SITE/$release/ReactomePathways.txt"
curl --fail --silent --show-error --head --max-time 60 --output /dev/null -- "$download" ||
  fail "the download site has no release $release folder ($download)"
echo "check: the download site has release $release"

# 6. The four files, each named once, each under the release's own folder.
declare -A file_path=()
while IFS= read -r line; do
  [ -n "$line" ] || continue
  [[ $line =~ ^(solr-index|analysis-data|analysis-experiments|release-files)=([A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*)$ ]] ||
    fail "RELEASE_FILES: not <name>=<path>: ${line:0:80}"
  name="${BASH_REMATCH[1]}"
  [ -z "${file_path[$name]:-}" ] || fail "RELEASE_FILES names $name twice"
  [[ /${BASH_REMATCH[2]}/ != */../* ]] || fail "RELEASE_FILES: $name's path climbs out"
  file_path[$name]="${BASH_REMATCH[2]}"
done <<<"$RELEASE_FILES"
listing="$WORK/listing.json"
file_args=()
printf '[' >"$listing"
separator=''
for name in solr-index analysis-data analysis-experiments release-files; do
  [ -n "${file_path[$name]:-}" ] || fail "RELEASE_FILES names no $name"
  key="$prefix/$release/${file_path[$name]}"
  bytes="$(aws s3api head-object --bucket "$bucket" --key "$key" --query ContentLength --output text)" ||
    fail "$name is not in S3 (s3://$bucket/$key)"
  [[ $bytes =~ ^[0-9]+$ ]] || fail "$name: S3 gave no size"
  # Read whole, so the checksum is the object's, not a part's or a header's.
  sha256="$(set -o pipefail && aws s3 cp --only-show-errors "s3://$bucket/$key" - | sha256sum | cut -d' ' -f1)" ||
    fail "$name could not be read from S3"
  printf '%s{"key":"%s","bytes":%s,"sha256":"%s"}' "$separator" "$key" "$bytes" "$sha256" >>"$listing"
  separator=','
  file_args+=(--file "$name=$key")
  echo "check: $name, $bytes bytes, sha256 $sha256"
done
printf ']\n' >>"$listing"

# 7. The manifests: dev's at the commit's images, production's at the release tag
# (which need not exist yet: stage pulls the commit's, switch requires the tag).
for target in dev production; do
  manifest="$WORK/manifest-$target.json"
  tag=()
  [ "$target" = dev ] || tag=(--image-tag "Release$release")
  node "$manifest_ts" write --release "$release" --target "$target" \
    --commit "$commit" --prefix "$prefix" --listing "$listing" "${file_args[@]}" \
    --created-by "$run" "${tag[@]}" >"$manifest" || fail "could not write $target's manifest"
  node "$manifest_ts" validate "$manifest" --release "$release" \
    --target "$target" --prefix "$prefix" >/dev/null || fail "$target's manifest does not validate"
  aws s3 cp --only-show-errors "$manifest" "$S3_PREFIX/$release/website/manifest-$target.json" ||
    fail "could not put $target's manifest in S3"
  echo "check: $target's manifest written"
done
echo "check: ok"
