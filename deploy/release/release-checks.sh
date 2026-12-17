#!/bin/bash
# The checks run against a server once its switch is done (spec 035 T029, research
# R8, R11): what deploy/release/Jenkinsfile's checks stages run, one mode a line.
#
#     release-checks.sh <smoke|suite|external-links> <release> <commit>
#
#   smoke           tools/release-check/smoke.ts: a minute's checks of the switch
#   suite           the release checks (`npm run e2e:release`), all but the
#                   external-link report: these gate the run
#   external-links  e2e/release/external-links.spec.ts alone: a report for a
#                   person, run apart so the job marks it unstable at worst
#
# Settings, from the job's credentials (contracts/jenkins-job.md):
#   SITE  `<site name> <origin address>`: the checks ask for the site by its
#         name, sent to the origin's address past the edge (research R9)
#   WORK  the run's folder; the commit's tree is made in it once, and each mode's
#         reports are left in WORK/<mode> for the job to archive
#   TARGET for smoke, which server this is: dev, production or release-server,
#         passed to smoke.ts as --target (its checks differ: ReactomeGSA's calls
#         are dev's alone, and only the release server's problems gate). Named by
#         the caller, never defaulted: a default made every run production's
#
# Everything runs from a tree of the commit (the checks read the release's
# announcement and the analysis examples from it), in Playwright's own image at
# the version the commit's release-verification workflow names (which
# tools/workflows.spec.ts holds to package.json's), as the job's own user, so the
# job needs git and docker only. Exits with the checks' own code; 2 on a usage
# error.
set -euo pipefail

usage() {
  echo "usage: release-checks.sh <smoke|suite|external-links> <release> <commit>; $*" >&2
  exit 2
}
[ $# -eq 3 ] || usage 'three arguments'
mode="$1"
release="$2"
commit="$3"
[[ $mode =~ ^(smoke|suite|external-links)$ ]] || usage "no mode $mode"
[[ $release =~ ^[1-9][0-9]{0,3}$ ]] || usage "$release is not a release number"
[[ $commit =~ ^[0-9a-f]{40}$ ]] || usage 'the commit is not 40 lower-case hex characters'
[ -n "${SITE:-}" ] || usage 'SITE is not set'
[ -n "${WORK:-}" ] || usage 'WORK is not set'
if [ "$mode" = smoke ]; then
  [[ ${TARGET:-} =~ ^(dev|production|release-server)$ ]] ||
    usage 'TARGET is not dev, production or release-server'
fi
read -r site address extra <<<"$SITE" || true
[[ ${site:-} =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] ||
  usage 'SITE does not start with a site name'
# IPv4: the checks run in docker's default network, which has no IPv6.
octet='(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])'
[[ ${address:-} =~ ^$octet(\.$octet){3}$ ]] || usage "SITE's address is not an IPv4 address"
[ -z "${extra:-}" ] || usage 'SITE is `<site name> <origin address>`, nothing more'

mkdir -p -- "$WORK"
# Its real path: git names a worktree by that, not by a link to it.
work="$(cd -- "$WORK" && pwd -P)"
tree="$work/tree"
out="$work/$mode"

# The commit's tree, once per run: the job's own repository, which the Check stage
# fetched the commit into.
# A folder that is not that worktree (git would answer for the job's own checkout
# above it) is made again.
if ! [ -f "$tree/.git" ] ||
  [ "$(git -C "$tree" rev-parse --show-toplevel 2>/dev/null)" != "$tree" ] ||
  [ "$(git -C "$tree" rev-parse HEAD 2>/dev/null)" != "$commit" ]; then
  rm -rf -- "$tree"
  git worktree prune
  git worktree add --quiet --detach -- "$tree" "$commit" || {
    echo "checks: cannot make a tree at $commit" >&2
    exit 1
  }
fi

# Playwright's image, as the commit's release-verification workflow names it.
workflow="$tree/.github/workflows/release-verification.yml"
[ -f "$workflow" ] || {
  echo "checks: the commit has no release-verification workflow to name Playwright's image" >&2
  exit 1
}
image="$(sed -nE 's/^ *image: ([a-z0-9.-]+(\/[a-z0-9.-]+)*\/playwright:v[0-9]+\.[0-9]+\.[0-9]+-[a-z]+) *$/\1/p' -- "$workflow")"
[ "$(wc -l <<<"$image")" -eq 1 ] && [ -n "$image" ] || {
  echo "checks: the commit's release-verification workflow names no one Playwright image" >&2
  exit 1
}

rm -rf -- "$out"
mkdir -p -- "$out"
# The job's own user, so what the checks write is the job's to archive and remove.
run() {
  docker run --rm --ipc=host \
    --user "$(id -u):$(id -g)" \
    --env HOME=/tmp \
    --env CI=1 \
    --env "SITE_ADDRESS=$address" \
    --env "E2E_BASE_URL=https://$site" \
    --env "E2E_SITE_ADDRESS=$address" \
    --env PLAYWRIGHT_JSON_REPORT=/out/report.json \
    --volume "$tree:/work" \
    --volume "$out:/out" \
    --workdir /work \
    -- "$image" "$@"
}

# The image's node must be at least the one the repository names (.nvmrc): the
# scripts are TypeScript run by node itself, and the workflows that use this image
# put that node on it, which this does not.
nvmrc="$(tr -d '[:space:]v' <"$tree/.nvmrc" 2>/dev/null)"
[[ $nvmrc =~ ^[0-9]+(\.[0-9]+)*$ ]] || {
  echo "checks: the commit's .nvmrc names no node version" >&2
  exit 1
}
node_check="major=\$(node -p 'process.versions.node.split(\".\")[0]'); [ \"\$major\" -ge ${nvmrc%%.*} ] || { echo \"checks: the image's node is \$major, the repository's ${nvmrc%%.*}\" >&2; exit 1; }"
echo "checks: $mode, release $release, https://$site at its origin"
case "$mode" in
  smoke)
    run bash -c "$node_check"'; exec node tools/release-check/smoke.ts "$@"' \
      checks --base "https://$site" --release "$release" --target "$TARGET"
    ;;
  suite | external-links)
    # Every release check but the external-link report, or that report alone.
    mapfile -t specs < <(cd -- "$tree" && find e2e/release -maxdepth 1 -name '*.spec.ts' | sort)
    selected=()
    for spec in "${specs[@]}"; do
      if [ "$spec" = e2e/release/external-links.spec.ts ]; then
        [ "$mode" = suite ] || selected+=("$spec")
      else
        [ "$mode" = external-links ] || selected+=("$spec")
      fi
    done
    [ "${#selected[@]}" -gt 0 ] || {
      echo "checks: no release check to run for $mode" >&2
      exit 1
    }
    code=0
    run bash -c "$node_check"'; [ -d node_modules ] || npm ci --no-audit --no-fund >/dev/null; exec npx playwright test --project=release --output=/out/results "$@"' \
      checks "${selected[@]}" || code=$?
    # The reports, wherever the run left them, for the job to keep.
    for report in playwright-report external-link-report; do
      if [ -d "$tree/$report" ]; then
        cp -R -- "$tree/$report" "$out/"
        rm -rf -- "${tree:?}/$report"
      fi
    done
    exit "$code"
    ;;
esac
