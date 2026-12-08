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
for name in S3_PREFIX FILE_SOURCES WORK; do
  [ -n "${!name:-}" ] || usage "$name is not set"
done
[[ $S3_PREFIX =~ ^s3://[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]/[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$ ]] ||
  usage 'S3_PREFIX is not s3://<bucket>/<prefix>'
bucket="${S3_PREFIX#s3://}"
bucket="${bucket%%/*}"
prefix="${S3_PREFIX#s3://"$bucket"/}"
folder="$prefix/$release/website"
manifest_ts="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)/tools/release-check/manifest.ts"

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
# Folders, not links to them: tar packs a link as a link, and the server would
# unpack one pointing nowhere.
[ -d "${source[solr-index]}" ] && [ ! -L "${source[solr-index]}" ] ||
  fail 'the search index is not a folder (a link to one is not taken)'
for name in analysis-data analysis-experiments; do
  [ -f "${source[$name]}" ] && [ -s "${source[$name]}" ] || fail "$name is not a file with something in it"
done
# Kept by their own names (the service reads them by name), which must differ:
# the deploy script refuses two analysis files of one name.
[ "${source[analysis-data]##*/}" != "${source[analysis-experiments]##*/}" ] ||
  fail 'the two analysis files have one name'
[ ! -L "${source[release-files]}" ] || fail 'the files folder is a link (a link is not taken)'
for part in diagram ehld figures; do
  [ -d "${source[release-files]}/$part" ] && [ ! -L "${source[release-files]}/$part" ] ||
    fail "the files folder has no $part/ (a link to one is not taken)"
done

mkdir -p -- "$WORK" || usage 'WORK cannot be made'
work="$(cd -- "$WORK" && pwd)"
# Nothing an earlier run left: its manifests, listing or archives are not this run's.
rm -f -- "$work/solr-index.tar.gz" "$work/release-files.tar.gz" "$work/listing.json" \
  "$work/manifest-dev.json" "$work/manifest-production.json"
echo "upload: release $release to its website folder"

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
  aws s3 cp --only-show-errors "$file" "s3://$bucket/$key" || fail "could not upload $name"
  stored="$(aws s3api head-object --bucket "$bucket" --key "$key" --query ContentLength --output text)" ||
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
  manifest="$work/manifest-$target.json"
  tag=()
  [ "$target" = dev ] || tag=(--image-tag "Release$release")
  node "$manifest_ts" write --release "$release" --target "$target" \
    --commit "$commit" --prefix "$prefix" --listing "$listing" "${file_args[@]}" \
    --created-by "$run" "${tag[@]}" >"$manifest" || fail "could not write $target's manifest"
  node "$manifest_ts" validate "$manifest" --release "$release" \
    --target "$target" --prefix "$prefix" >/dev/null || fail "$target's manifest does not validate"
  aws s3 cp --only-show-errors "$manifest" "s3://$bucket/$folder/manifest-$target.json" ||
    fail "could not put $target's manifest in S3"
  echo "upload: $target's manifest written"
done
# The packed copies are in S3 now; the release server keeps no second one.
rm -f -- "$work/solr-index.tar.gz" "$work/release-files.tar.gz"
echo "upload: ok"
