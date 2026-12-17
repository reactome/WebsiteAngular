#!/bin/bash
# What production's checks do when one fails (spec 035 T042, contracts/jenkins-job.md,
# stage 7): what deploy/release/Jenkinsfile runs around release-checks.sh after
# production's switch, one mode a line.
#
#     production-checks.sh smoke <release> <commit>
#     production-checks.sh decide <release> <commit>
#
#   smoke   the smoke tests (release-checks.sh smoke); if they fail, production is
#           rolled back at once (remote-step.sh rollback), no one asked: the release
#           does not serve. Exits 1 either way, saying whether the rollback finished.
#   decide  after the release checks failed on production, a person's answer
#           (DECISION, from the job's question): `keep` leaves the release serving
#           and exits 0, the run already failed by the checks; `roll back` rolls
#           production back and exits 1, ending the run. Any other answer is refused
#           (2), changing nothing.
#
# Settings, from the job's credentials: release-checks.sh's (SITE, WORK) for smoke,
# remote-step.sh's (DEPLOY_KEY, KNOWN_HOSTS, SSH_TARGET) for a rollback; DECISION for
# decide. Both scripts are this one's neighbours, from the same checkout.
set -euo pipefail

usage() {
  echo "usage: production-checks.sh <smoke|decide> <release> <commit>; $*" >&2
  exit 2
}
[ $# -eq 3 ] || usage 'three arguments'
mode="$1"
release="$2"
commit="$3"
[[ $mode =~ ^(smoke|decide)$ ]] || usage "no mode $mode"
[[ $release =~ ^[1-9][0-9]{0,3}$ ]] || usage "$release is not a release number"
[[ $commit =~ ^[0-9a-f]{40}$ ]] || usage 'the commit is not 40 lower-case hex characters'
here="$(dirname -- "${BASH_SOURCE[0]}")"

roll_back() {
  echo "production: rolling back release $release ($1)"
  if "$here/remote-step.sh" "$release" rollback; then
    echo "production: rolled back: release $release does not serve ($1)" >&2
  else
    echo "production: the rollback did not finish: production needs a person now (status, then rollback again; deploy/release/README.md §8)" >&2
  fi
  exit 1
}

case "$mode" in
  smoke)
    if TARGET=production "$here/release-checks.sh" smoke "$release" "$commit"; then
      echo "production: smoke tests passed"
      exit 0
    fi
    roll_back 'its smoke tests failed'
    ;;
  decide)
    case "${DECISION:-}" in
      keep)
        echo "production: kept: release $release serves, its release checks failed (their report is archived with this run)"
        ;;
      'roll back')
        roll_back 'its release checks failed, and a person chose to roll back'
        ;;
      *) usage "DECISION is not keep or roll back" ;;
    esac
    ;;
esac
