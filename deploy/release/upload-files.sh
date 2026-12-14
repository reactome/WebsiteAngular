#!/bin/bash
# The pipeline's Check stage, its second half (spec 035 T023, research R3): the
# release's four files packed, uploaded to the release's own `website` folder in S3,
# and the two manifests written from what was uploaded.
#
#     upload-files.sh <release> <commit> <run number>
#
# The servers may read only each release's `website` folder, and no earlier release
# step archives the four in a form the deploy script's `stage` takes, so the
# pipeline uploads them itself, from the release server (research R3, OQ2):
#   solr-index            the release's search index: the core's own folder (what the
#                         servers' SOLR_CORE_DIR links to), not served while it is
#                         packed, its contents at the archive's top, as
#                         `solr-index.tar.gz`
#   analysis-data         the analysis data file, whole, as the service reads it
#   analysis-experiments  the experiments file the analysis service reads, whole
#   release-files         only `diagram/`, `ehld/` and `figures/` of the release's
#                         files folder, at the archive's top, as `release-files.tar.gz`
#                         (the rest stays on the download site; the Fireworks layouts
#                         are retired, the species overview being Reacfoam, and not
#                         shipped)
#
# Settings, from the job's credentials, never written here:
#   S3_PREFIX     s3://<bucket>/<release prefix>, as the servers' settings name it
#   FILE_SOURCES  four lines, `<name>=<absolute path on the release server>`: the
#                 index folder, the two analysis files and the files folder
#   WORK          a folder of the run's own: the archives are packed in it (and
#                 removed once uploaded), the listing and manifests left there for
#                 the job to archive
#   REGISTRY      where the published images are (the registry's host and path), as
#                 the servers' settings name it
#
# The release server runs no tool on its host but docker, git, ssh and the shell's own
# (research R20; deploy/release/host-tools.spec.ts): it has no Node.js and no AWS CLI.
#   - manifest.ts (write and validate) runs on the node of the release's content-node
#     image at the commit, `<REGISTRY>/content-node:<commit>`: pulled, refused unless
#     its revision label is the commit, run by its ID, with no network, a read-only
#     root, every capability dropped and no new privilege, as the invoking user, the
#     checkout's tools/release-check mounted read-only (manifest.ts imports nothing
#     but node's own modules) and the run's folder read-only beside it;
#   - every AWS call runs in the AWS CLI's official image, by version and digest, from
#     tool-images.env beside this script, with the host's network (so the instance
#     metadata service answers and the instance role is used: no credentials are
#     passed, only AWS_REGION and AWS_DEFAULT_REGION when set), a read-only root, every
#     capability dropped, as the invoking user, the one file it uploads mounted
#     read-only.
# The invoking user must be able to run docker.
#
# Each file's size and SHA-256 are read from what is uploaded, before it is; the
# upload is then asked for its size in S3. The manifests (tools/release-check/
# manifest.ts) name those copies; each is checked again, and put beside them as
# `manifest-dev.json` and `manifest-production.json`. Exits 0 when all is
# uploaded, 1 naming what failed, 2 on a usage error.
set -euo pipefail

fail() {
  echo "upload: failed: $*" >&2
  exit 1
}
usage() {
  echo "usage: upload-files.sh <release> <commit> <run number>; upload: $*" >&2
  exit 2
}

[ $# -eq 3 ] || usage 'three arguments'
release="$1"
commit="$2"
run="$3"
[[ $release =~ ^[1-9][0-9]{0,3}$ ]] || usage "$release is not a release number"
[[ $commit =~ ^[0-9a-f]{40}$ ]] || usage 'the commit is not 40 lower-case hex characters'
[[ $run =~ ^[1-9][0-9]*$ ]] || usage 'the run number is not a number'
for name in S3_PREFIX FILE_SOURCES WORK REGISTRY; do
  [ -n "${!name:-}" ] || usage "$name is not set"
done
# A registry's host (with a dot or a port, so docker never reads it as an account on
# Docker Hub) and its path, as check-release.sh and the deploy script take it.
[[ $REGISTRY =~ ^([a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]+)?|[a-z0-9-]+:[0-9]+)(/[a-z0-9]+([._-][a-z0-9]+)*)+$ ]] ||
  usage 'REGISTRY is not <host>/<path>'
[[ $S3_PREFIX =~ ^s3://[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]/[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$ ]] ||
  usage 'S3_PREFIX is not s3://<bucket>/<prefix>'
bucket="${S3_PREFIX#s3://}"
bucket="${bucket%%/*}"
prefix="${S3_PREFIX#s3://"$bucket"/}"
folder="$prefix/$release/website"
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
release_check="$(cd -- "$here/../.." && pwd)/tools/release-check"
[ -f "$release_check/manifest.ts" ] || usage 'the checkout has no tools/release-check/manifest.ts'
# The AWS CLI's image: the one line tool-images.env has for it, in the form its spec
# holds, else nothing runs.
aws_image="$(sed -nE 's/^AWS_CLI_IMAGE=([a-z0-9]+([._-][a-z0-9]+)*(\/[a-z0-9]+([._-][a-z0-9]+)*)*:[0-9]+(\.[0-9]+)*@sha256:[0-9a-f]{64})$/\1/p' -- "$here/tool-images.env" 2>/dev/null)" || true
[[ $aws_image =~ ^[^[:space:]]+$ ]] || usage 'tool-images.env names no one AWS CLI image by version and digest'

mkdir -p -- "$WORK" || usage 'WORK cannot be made'
work="$(cd -- "$WORK" && pwd)"
# docker's --mount reads its value as comma-separated fields: a path holding a comma
# or a quote cannot be named in one.
mountable() { [[ $1 != *[,\"]* ]]; }
mountable "$work" || usage 'WORK has a comma or a quote in its path'
mountable "$release_check" || usage 'the checkout has a comma or a quote in its path'
# Nothing an earlier run left: its manifests, listing or archives are not this run's.
rm -f -- "$work/solr-index.tar.gz" "$work/release-files.tar.gz" "$work/listing.json" \
  "$work/manifest-dev.json" "$work/manifest-production.json"
# The sources: each of the four named once, an absolute path, of the right kind.
declare -A source=()
while IFS= read -r line; do
  [ -n "$line" ] || continue
  [[ $line =~ ^(solr-index|analysis-data|analysis-experiments|release-files)=(/[^[:space:]]*)$ ]] ||
    usage "FILE_SOURCES: not <name>=<absolute path>: ${line%%=*}"
  name="${BASH_REMATCH[1]}"
  [ -z "${source[$name]:-}" ] || usage "FILE_SOURCES names $name twice"
  source[$name]="${BASH_REMATCH[2]}"
done <<<"$FILE_SOURCES"
for name in solr-index analysis-data analysis-experiments release-files; do
  [ -n "${source[$name]:-}" ] || usage "FILE_SOURCES names no $name"
done
[ -d "${source[solr-index]}" ] || fail 'the search index is not a folder'
for name in analysis-data analysis-experiments; do
  [ -f "${source[$name]}" ] && [ -s "${source[$name]}" ] || fail "$name is not a file with something in it"
  mountable "${source[$name]}" || fail "$name has a comma or a quote in its path"
done
# Kept by their own names (the service reads them by name), which must differ:
# the deploy script refuses two analysis files of one name.
[ "${source[analysis-data]##*/}" != "${source[analysis-experiments]##*/}" ] ||
  fail 'the two analysis files have one name'
# Each part a folder, not a link to one: tar, naming it as a member, would pack the
# link itself, and the server would unpack a link pointing nowhere.
for part in diagram ehld figures; do
  [ -d "${source[release-files]}/$part" ] || fail "the files folder has no $part/"
  [ ! -L "${source[release-files]}/$part" ] || fail "the files folder's $part/ is a link, not a folder"
done

echo "upload: release $release to its website folder"

# The tools' images, before anything is packed or uploaded. The invoking user, and its
# groups, are who each container runs as: what it reads, the user could read anyway.
user=(--user "$(id -u):$(id -g)")
for group in $(id -G); do user+=(--group-add "$group"); done
docker pull --quiet -- "$aws_image" >/dev/null || fail "could not pull the AWS CLI's image"
# The release's content-node image at the commit, pulled; run by the ID inspected, so a
# tag moved between the two is not what runs, and only if the image says it was built
# from the commit (publish-images labels each image with its revision).
image="$REGISTRY/content-node:$commit"
docker pull --quiet -- "$image" >/dev/null || fail "could not pull content-node's image at commit $commit"
read -r id label < <(docker image inspect -f '{{.Id}} {{index .Config.Labels "org.opencontainers.image.revision"}}' -- "$image") ||
  fail "could not read content-node's image at commit $commit"
[[ $id =~ ^sha256:[0-9a-f]{64}$ ]] || fail "could not read content-node's image at commit $commit"
[ "${label:-}" = "$commit" ] || fail "content-node's image tagged $commit was not built from it"

# The AWS CLI, in its image: `aws_cli [--file <path>] <arguments>`, the file (if any)
# mounted read-only at /upload/<its name>.
aws_cli() {
  local mount=()
  if [ "$1" = --file ]; then
    mount=(--mount "type=bind,source=$2,target=/upload/${2##*/},readonly")
    shift 2
  fi
  docker run --rm --pull never --network host --read-only --tmpfs /tmp --cap-drop ALL \
    --security-opt no-new-privileges "${user[@]}" --env HOME=/tmp --env AWS_REGION \
    --env AWS_DEFAULT_REGION "${mount[@]}" "$aws_image" "$@"
}
# manifest.ts on the content-node image's node: `manifest <arguments>`, the run's folder
# at /work and tools/release-check at /release-check, both read-only; not the image's
# own entry point or node options.
manifest() {
  docker run --rm --pull never --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges --pids-limit 64 --memory 512m "${user[@]}" \
    --entrypoint node --env NODE_OPTIONS= \
    --mount "type=bind,source=$release_check,target=/release-check,readonly" \
    --mount "type=bind,source=$work,target=/work,readonly" \
    "$id" /release-check/manifest.ts "$@"
}

# Packed by the job's own user, owners and modes left to the deploy script's
# unpacking (it unpacks as each kind's owner).
tar -czf "$work/solr-index.tar.gz" -C "${source[solr-index]}" . ||
  fail 'could not pack the search index'
tar -czf "$work/release-files.tar.gz" -C "${source[release-files]}" diagram ehld figures ||
  fail 'could not pack the files folder'
declare -A upload=(
  [solr-index]="$work/solr-index.tar.gz"
  [analysis-data]="${source[analysis-data]}"
  [analysis-experiments]="${source[analysis-experiments]}"
  [release-files]="$work/release-files.tar.gz"
)

listing="$work/listing.json"
file_args=()
printf '[' >"$listing"
separator=''
for name in solr-index analysis-data analysis-experiments release-files; do
  file="${upload[$name]}"
  key="$folder/${file##*/}"
  bytes="$(stat -L -c %s -- "$file")" || fail "cannot read $name's size"
  sha256="$(sha256sum -- "$file" | cut -d' ' -f1)" || fail "cannot read $name's checksum"
  aws_cli --file "$file" s3 cp --only-show-errors "/upload/${file##*/}" "s3://$bucket/$key" ||
    fail "could not upload $name"
  stored="$(aws_cli s3api head-object --bucket "$bucket" --key "$key" --query ContentLength --output text)" ||
    fail "$name is not in S3 after its upload"
  [ "$stored" = "$bytes" ] || fail "$name is $stored bytes in S3, not $bytes"
  printf '%s{"key":"%s","bytes":%s,"sha256":"%s"}' "$separator" "$key" "$bytes" "$sha256" >>"$listing"
  separator=','
  file_args+=(--file "$name=$key")
  echo "upload: $name, $bytes bytes, sha256 $sha256"
done
printf ']\n' >>"$listing"

# The manifests: dev's at the commit's images, production's at the release tag
# (which need not exist yet: stage pulls the commit's, switch requires the tag).
for target in dev production; do
  out="$work/manifest-$target.json"
  tag=()
  [ "$target" = dev ] || tag=(--image-tag "Release$release")
  manifest write --release "$release" --target "$target" \
    --commit "$commit" --prefix "$prefix" --listing /work/listing.json "${file_args[@]}" \
    --created-by "$run" "${tag[@]}" >"$out" || fail "could not write $target's manifest"
  manifest validate "/work/manifest-$target.json" --release "$release" \
    --target "$target" --prefix "$prefix" >/dev/null || fail "$target's manifest does not validate"
  aws_cli --file "$out" s3 cp --only-show-errors "/upload/manifest-$target.json" \
    "s3://$bucket/$folder/manifest-$target.json" || fail "could not put $target's manifest in S3"
  echo "upload: $target's manifest written"
done
# The packed copies are in S3 now; the release server keeps no second one.
rm -f -- "$work/solr-index.tar.gz" "$work/release-files.tar.gz"
echo "upload: ok"
