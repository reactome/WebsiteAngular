#!/bin/bash
# The pipeline's Release tag stage (spec 035 T041, contracts/jenkins-job.md): after a
# person approves, before anything is sent to production, the release's write-once tag
# is checked, never made. Spec 032's workflow ("Tag release images") makes it: every
# published image's `Release<NN>` copied on the registry from the commit's tag, by
# digest, then the git tag `Release<NN>` on the commit. Production runs that tag, and
# its own switch checks it again (deploy-release.sh).
#
#     check-release-tag.sh <release> <commit>
#
# Run from a checkout of this repository whose `origin` is the public one (the job's own
# workspace, where check-release.sh has fetched the commit). Settings, from the job's
# credentials:
#   REGISTRY  where the published images are (the registry's host and path)
#
# In order, each refusing with what it found:
#   1. the release and commit are well formed;
#   2. the git tag `Release<NN>` on `origin` names the commit (an annotated tag peeled);
#   3. every image the commit's compose file pulls is at `Release<NN>` the manifest it
#      is at the commit: the same manifest, so the same image, as the workflow copies it.
# Exits 0 when all hold, 1 naming what did not, 2 on a usage error.
set -euo pipefail

fail() {
  echo "release tag: failed: $*" >&2
  exit 1
}
usage() {
  echo "usage: check-release-tag.sh <release> <commit>; release tag: $*" >&2
  exit 2
}

[ $# -eq 2 ] || usage 'two arguments'
release="$1"
commit="$2"
[[ $release =~ ^[1-9][0-9]{0,3}$ ]] || usage "RELEASE $release is not a release number"
[[ $commit =~ ^[0-9a-f]{40}$ ]] || usage 'COMMIT is not 40 lower-case hex characters'
[ -n "${REGISTRY:-}" ] || usage 'REGISTRY is not set'
[[ $REGISTRY =~ ^([a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]+)?|[a-z0-9-]+:[0-9]+)(/[a-z0-9]+([._-][a-z0-9]+)*)+$ ]] ||
  usage 'REGISTRY is not <host>/<path>'
tag="Release$release"
reminder="make it with the \"Tag release images\" workflow (commit $commit, release $release), then run the job again"
echo "release tag: $tag at $commit"

# 2. The git tag, as the repository has it now: absent is an empty answer, a repository
# that cannot answer fails the stage.
refs="$(git ls-remote --tags origin "refs/tags/$tag" "refs/tags/$tag^{}")" ||
  fail "cannot ask the repository for the git tag $tag"
tagged="$(awk -v ref="refs/tags/$tag" '$2 == ref { direct = $1 } $2 == ref "^{}" { peeled = $1 }
  END { print (peeled != "" ? peeled : direct) }' <<<"$refs")"
[ -n "$tagged" ] || fail "there is no git tag $tag: $reminder"
[ "$tagged" = "$commit" ] || fail "the git tag $tag names $tagged, not $commit: a release's tag never moves"
echo "release tag: the git tag $tag names $commit"

# 3. Each image the commit's compose file names from the registry, read as
# check-release.sh reads them: nginx's name takes NGINX_ENV, so both its forms.
compose="$(git show "$commit:docker-compose.yml")" || fail "commit $commit has no docker-compose.yml"
mapfile -t images < <(sed -nE 's/^ *image: \$\{REGISTRY:-[^}]*\}\/([a-z0-9-]+)(\$\{NGINX_ENV:-[a-z]+\})?:\$\{IMAGE_TAG:-[^}]*\} *$/\1\2/p' <<<"$compose" | sort -u)
[ "${#images[@]}" -gt 0 ] || fail "commit $commit's docker-compose.yml names no published image"
for image in "${images[@]}"; do
  case "$image" in
    *'${NGINX_ENV'*) names=("${image%%\$*}candidate" "${image%%\$*}production") ;;
    *) names=("$image") ;;
  esac
  for name in "${names[@]}"; do
    # The manifest the registry serves for each tag, whole: one manifest, one digest.
    want="$(docker manifest inspect "$REGISTRY/$name:$commit" 2>/dev/null)" && [ -n "$want" ] ||
      fail "image $name is not published at $commit"
    got="$(docker manifest inspect "$REGISTRY/$name:$tag" 2>/dev/null)" && [ -n "$got" ] ||
      fail "image $name has no $tag: $reminder"
    [ "$got" = "$want" ] || fail "image $name's $tag is not its $commit: a release's tag never moves"
    echo "release tag: image $name at $tag is its $commit"
  done
done

echo "release tag: ok"
