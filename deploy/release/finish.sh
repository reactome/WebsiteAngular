#!/bin/bash
# The pipeline's Finish stage (spec 035 T042, contracts/jenkins-job.md, stage 8): what
# is left for a person once production serves the release and its checks are done,
# printed, never done here. No mail is sent (research R13): the run's page holds this.
#
#     finish.sh <release>
#
# Settings, from the job's credentials:
#   SITE  production's `<site name> <origin address>` (the name alone is printed)
#
# Exits 0 having printed it; 2 on a usage error.
set -euo pipefail

usage() {
  echo "usage: finish.sh <release>; $*" >&2
  exit 2
}
[ $# -eq 1 ] || usage 'one argument'
release="$1"
[[ $release =~ ^[1-9][0-9]{0,3}$ ]] || usage "$release is not a release number"
[ -n "${SITE:-}" ] || usage 'SITE is not set'
read -r site _ <<<"$SITE" || true
[[ ${site:-} =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] ||
  usage 'SITE does not start with a site name'

printf 'finish: %s\n' \
  "release $release serves on https://$site. Left for a person, in this order:" \
  "  1. purge the edge cache for $site (everything), so no reader is served the" \
  "     previous release's pages (tools/content-node/CACHING.md);" \
  "  2. warm it, in the release's content-node image (the release server has no node;" \
  "     <registry> is the release-registry credential's value):" \
  "       docker run --rm --read-only --cap-drop ALL --security-opt no-new-privileges <registry>/content-node:Release$release node tools/content-node/warm.ts https://$site $release" \
  "     which asks for nothing until the site reports release $release;" \
  "  3. once the release is judged good, run this job with ACTION=cleanup-production" \
  "     and ACTION=cleanup-dev, to remove the previous release from each server."
