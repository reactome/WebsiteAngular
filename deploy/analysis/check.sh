#!/usr/bin/env bash
# Today's Java AnalysisService image (spec 040 T005a), checked: its labels
# name, for each of the five repositories it is built from, the commit the
# build actually fetched. The labels come from the build arguments; COMMITS in
# the image comes from the archives GitHub served (each archive's top folder is
# named for the commit it holds). A build argument a stage ignored, or one
# never passed through to the labels, makes the two disagree.
#
# With EXPECT_<ARGUMENT> set (EXPECT_ANALYSIS_CORE_COMMIT=<commit>, and the
# others), the commit must also be that one: what the build was given.
#
# Usage: deploy/analysis/check.sh <image>
set -euo pipefail

image=${1:?usage: deploy/analysis/check.sh <image>}

fetched=$(docker run --rm --network none --entrypoint cat "$image" /usr/local/tomcat/COMMITS)
failed=0
count=0
for pair in \
  REACTOME_PARENT_COMMIT=reactome-parent \
  GRAPH_CORE_COMMIT=graph-core \
  ANALYSIS_CORE_COMMIT=analysis-core \
  ANALYSIS_REPORT_COMMIT=analysis-report \
  ANALYSIS_SERVICE_COMMIT=analysis-service; do
  argument=${pair%%=*}
  repository=${pair#*=}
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
  count=$((count + 1))
done

# Nothing fetched that the labels do not name.
if [ "$(printf '%s\n' "$fetched" | grep -c .)" -ne "$count" ]; then
  echo "COMMITS names other repositories:" >&2
  printf '%s\n' "$fetched" >&2
  failed=1
fi
exit "$failed"
