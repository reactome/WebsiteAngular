#!/usr/bin/env bash
# An analysis image built from source by commit, checked: today's Java
# AnalysisService (spec 040 T005a, deploy/analysis) or the analysis exporter
# (T007, deploy/analysis-export). Its labels name, for each repository it is
# built from (each `org.reactome.analysis.<repository>` label), the commit the
# build actually fetched. The labels come from the build arguments; COMMITS in
# the image comes from the archives GitHub served (the commit each archive's
# tar header names). A build argument a stage ignored, or one never passed
# through to the labels, makes the two disagree.
#
# With EXPECT_<ARGUMENT> set (EXPECT_ANALYSIS_CORE_COMMIT=<commit>, and the
# others), the commit must also be that one: what the build was given.
#
# Usage: deploy/analysis/check.sh <image> [<COMMITS file in the image>]
#   the file is the service's, /usr/local/tomcat/COMMITS, unless named
#   (the exporter's is /export/COMMITS)
set -euo pipefail

image=${1:?usage: deploy/analysis/check.sh <image> [<COMMITS file in the image>]}
commits=${2:-/usr/local/tomcat/COMMITS}

fetched=$(docker run --rm --network none --entrypoint cat "$image" "$commits")
# The repositories the labels name, one a line (a base image's own labels left out).
mapfile -t repositories < <(
  docker image inspect --format '{{ range $name, $value := .Config.Labels }}{{ println $name }}{{ end }}' "$image" |
    sed -n 's/^org\.reactome\.analysis\.//p'
)
if [ "${#repositories[@]}" -eq 0 ]; then
  echo "$image: no org.reactome.analysis.* label names a repository" >&2
  exit 1
fi
failed=0
for repository in "${repositories[@]}"; do
  # reactome-parent's commit is the build argument REACTOME_PARENT_COMMIT.
  argument="$(tr 'a-z-' 'A-Z_' <<<"$repository")_COMMIT"
  label=$(docker image inspect --format "{{ index .Config.Labels \"org.reactome.analysis.$repository\" }}" "$image")
  built=$(printf '%s\n' "$fetched" | sed -n "s/^$repository=//p")
  expected_name=EXPECT_$argument
  expected=${!expected_name:-}
  if ! [[ "$label" =~ ^[0-9a-f]{40}$ ]]; then
    echo "$repository: the label is '$label', not a full commit" >&2
    failed=1
  elif [ "$label" != "$built" ]; then
    echo "$repository: labelled $label, built from '$built'" >&2
    failed=1
  elif [ -n "$expected" ] && [[ "$label" != "$expected"* ]]; then
    echo "$repository: built from $label, given $expected ($argument)" >&2
    failed=1
  else
    echo "$repository: $label"
  fi
done

# Nothing fetched that the labels do not name.
if [ "$(printf '%s\n' "$fetched" | grep -c .)" -ne "${#repositories[@]}" ]; then
  echo "COMMITS names other repositories:" >&2
  printf '%s\n' "$fetched" >&2
  failed=1
fi
exit "$failed"
