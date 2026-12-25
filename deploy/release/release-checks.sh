#!/bin/bash
# The checks run against a server once its switch is done (spec 035 T029, research
# R8, R11): what deploy/release/Jenkinsfile's checks stages run, one mode a line.
#
#     release-checks.sh <smoke|suite|external-links|analysis-replay> <release> <commit>
#
#   smoke            tools/release-check/smoke.ts: a minute's checks of the switch
#   suite            the release checks (`npm run e2e:release`), all but the
#                    external-link report: these gate the run
#   external-links   e2e/release/external-links.spec.ts alone: a report for a
#                    person, run apart so the job marks it unstable at worst
#   analysis-replay  the analysis replay harness (tools/analysis-gateway/replay)
#                    against the release's candidate analysis services, judged
#                    against the release's own golden file (spec 040 T009; below)
#
# Settings, from the job's credentials (contracts/jenkins-job.md):
#   SITE  `<site name> <origin address>`: the checks ask for the site by its
#         name, sent to the origin's address past the edge (research R9); every
#         mode's but analysis-replay's, which asks for no site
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
#
# analysis-replay (spec 040 T009, contracts/replay-harness.md) runs on the host
# of the candidate services, which listen on loopback alone, with host
# networking. What it needs is each named below; a need that is missing is
# listed in its report (WORK/analysis-replay/step.md) and the step fails, exit
# 2, running nothing: it never passes by not looking.
#   ANALYSIS          `<candidate> <other side>`: the two analysis services the
#                     replay compares (its --a and --b), each
#                     `http://127.0.0.1:<port>`, their outside-fetch allowlist
#                     naming the fixture server (spec 040 T040)
#   ANALYSIS_EMPTY_ALLOWLIST
#                     the same two, started with that allowlist empty: the
#                     corpus's url-allowlist-empty case runs alone against them
#                     (as T045 runs it), and is left out of the run above
#   ANALYSIS_FIXTURE  `127.0.0.1:<port>`: where the step starts the fixture
#                     server (fixture-server.ts, the corpus's inputs), the
#                     address the candidates' allowlist names. The step cannot
#                     read that allowlist: the URL cases on the fixture show it
#   ANALYSIS_DUMP     a folder whose `<release>/` holds deploy/analysis-export's
#                     dump of that release's analysis.bin for the commit's corpus
#                     (dump-cases.ts's cases.tsv, `--routes`): stats.tsv and
#                     unplaced.tsv (the replay's --dump) and routes.tsv (its
#                     --routes). Only the release's own folder is read
#   REPLAY_HUMAN_SECRET
#                     the candidate gateways' test-only human-pass secret, which
#                     the replay signs the report cases' pass with; passed to the
#                     container by name, never on a command line
# Golden is the commit's corpus/golden/<release>.tsv, the release's own: no
# other release's file is read in its place. The replay exits 0 (no
# difference), 1 (a difference) or 2 (an error, or nothing compared: a
# candidate that does not answer is that). 2 fails the step always. 1 fails it
# only once ANALYSIS_REPLAY_DIFFERENCES below is `gate`.
set -euo pipefail

# The analysis replay's differences: `report` (listed in its report, the step
# passing) until the analysis decision is applied on the release branch (spec
# 040 T050), which sets this to `gate` (a difference fails the step). Nothing
# else changes it; release-checks.spec.ts holds its value.
ANALYSIS_REPLAY_DIFFERENCES=report

usage() {
  echo "usage: release-checks.sh <smoke|suite|external-links|analysis-replay> <release> <commit>; $*" >&2
  exit 2
}
[ $# -eq 3 ] || usage 'three arguments'
mode="$1"
release="$2"
commit="$3"
[[ $mode =~ ^(smoke|suite|external-links|analysis-replay)$ ]] || usage "no mode $mode"
[[ $release =~ ^[1-9][0-9]{0,3}$ ]] || usage "$release is not a release number"
[[ $commit =~ ^[0-9a-f]{40}$ ]] || usage 'the commit is not 40 lower-case hex characters'
[ -n "${WORK:-}" ] || usage 'WORK is not set'
[[ $ANALYSIS_REPLAY_DIFFERENCES =~ ^(report|gate)$ ]] ||
  usage 'ANALYSIS_REPLAY_DIFFERENCES is not report or gate'
if [ "$mode" = smoke ]; then
  [[ ${TARGET:-} =~ ^(dev|production|release-server)$ ]] ||
    usage 'TARGET is not dev, production or release-server'
fi
if [ "$mode" = analysis-replay ]; then
  # A setting given is given right; one not given is a need, listed once the
  # commit's tree is made (below).
  port='([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])'
  service="http://127\.0\.0\.1:$port"
  for name in ANALYSIS ANALYSIS_EMPTY_ALLOWLIST; do
    [ -z "${!name:-}" ] || [[ ${!name} =~ ^$service\ $service$ ]] ||
      usage "$name is \`<candidate> <other side>\`, each http://127.0.0.1:<port>"
  done
  [ -z "${ANALYSIS_FIXTURE:-}" ] || [[ $ANALYSIS_FIXTURE =~ ^127\.0\.0\.1:$port$ ]] ||
    usage 'ANALYSIS_FIXTURE is 127.0.0.1:<port>'
  # Settings that would let the step pass having tested nothing: a service
  # compared with itself, one service standing for both allowlists, or the
  # fixture server where a service should be.
  read -r -a services <<<"${ANALYSIS:-} ${ANALYSIS_EMPTY_ALLOWLIST:-}"
  for ((i = 0; i < ${#services[@]}; i++)); do
    for ((j = i + 1; j < ${#services[@]}; j++)); do
      [ "${services[i]}" != "${services[j]}" ] ||
        usage "${services[i]} is given twice in ANALYSIS and ANALYSIS_EMPTY_ALLOWLIST: each is a service of its own"
    done
    [ "${services[i]##*:}" != "${ANALYSIS_FIXTURE##*:}" ] ||
      usage "ANALYSIS_FIXTURE's port is ${services[i]}'s"
  done
  # A path docker can mount as it is: absolute, no colon or space.
  [ -z "${ANALYSIS_DUMP:-}" ] || [[ $ANALYSIS_DUMP =~ ^/[A-Za-z0-9._/-]+$ ]] ||
    usage 'ANALYSIS_DUMP is not an absolute path of letters, digits and ._/-'
else
  [ -n "${SITE:-}" ] || usage 'SITE is not set'
  read -r site address extra <<<"$SITE" || true
  [[ ${site:-} =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] ||
    usage 'SITE does not start with a site name'
  # IPv4: the checks run in docker's default network, which has no IPv6.
  octet='(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])'
  [[ ${address:-} =~ ^$octet(\.$octet){3}$ ]] || usage "SITE's address is not an IPv4 address"
  [ -z "${extra:-}" ] || usage 'SITE is `<site name> <origin address>`, nothing more'
fi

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

# The analysis replay (spec 040 T009): each need checked and listed in step.md,
# then, all met, the fixture server and the replay's two runs in Playwright's
# image (its node; the replay needs no package), on the host's network: the
# candidates listen on loopback alone.
if [ "$mode" = analysis-replay ]; then
  replay=tools/analysis-gateway/replay
  golden="$replay/corpus/golden/$release.tsv"
  dump="${ANALYSIS_DUMP:+${ANALYSIS_DUMP%/}/$release}"
  needs=()
  missing=0
  need() { # <yes|no> <the need>
    if [ "$1" = yes ]; then
      needs+=("- met: $2")
    else
      needs+=("- MISSING: $2")
      missing=$((missing + 1))
    fi
  }
  given() { [ -n "${!1:-}" ] && echo yes || echo no; }
  [ -f "$tree/$replay/replay.ts" ] && [ -f "$tree/$replay/fixture-server.ts" ] && met=yes || met=no
  need "$met" "the replay harness in the commit ($replay/replay.ts, fixture-server.ts)"
  # The release's own file, never a link to another's.
  [ -f "$tree/$golden" ] && ! [ -L "$tree/$golden" ] && met=yes || met=no
  need "$met" "release $release's own golden file in the commit, $golden (made from the release's data and checked with R); no other release's is read in its place"
  need "$(given ANALYSIS_DUMP)" "ANALYSIS_DUMP, the folder of the releases' dumps (deploy/analysis-export)"
  if [ -n "$dump" ]; then
    # The release's own folder, never a link to another's.
    ! [ -L "$dump" ] && met=yes || met=no
    need "$met" "release $release's own dump folder, ANALYSIS_DUMP/$release, not a link"
    for file in stats.tsv unplaced.tsv routes.tsv; do
      [ -f "$dump/$file" ] && met=yes || met=no
      need "$met" "release $release's dump: $file in ANALYSIS_DUMP/$release (the replay's $([ "$file" = routes.tsv ] && echo --routes || echo --dump))"
    done
  fi
  need "$(given ANALYSIS)" 'ANALYSIS, the candidate and the other side (the replay'"'"'s --a and --b)'
  need "$(given ANALYSIS_FIXTURE)" "ANALYSIS_FIXTURE, where the fixture server listens (the replay's --fixture)"
  needs+=("- not checked here: the candidates' outside-fetch allowlist names the fixture server${ANALYSIS_FIXTURE:+ at $ANALYSIS_FIXTURE} (spec 040 T040); the URL cases on the fixture show it")
  need "$(given ANALYSIS_EMPTY_ALLOWLIST)" 'ANALYSIS_EMPTY_ALLOWLIST, the two started with that allowlist empty, for url-allowlist-empty alone (left out of the corpus run with --except)'
  need "$(given REPLAY_HUMAN_SECRET)" "REPLAY_HUMAN_SECRET, the candidate gateways' test-only human-pass secret, for the report cases"
  {
    echo "# analysis-replay, release $release"
    echo
    echo "Commit $commit. Differences: $ANALYSIS_REPLAY_DIFFERENCES (a gate once the analysis decision is applied, spec 040 T050)."
    echo
    echo '## Needs'
    echo
    printf '%s\n' "${needs[@]}"
  } >"$out/step.md"
  echo "checks: analysis-replay, release $release"
  if [ "$missing" -gt 0 ]; then
    printf '%s\n' "${needs[@]}" >&2
    printf '\n## Verdict\n\nnothing compared: %s need(s) missing, nothing run\n' "$missing" >>"$out/step.md"
    echo "analysis-replay: nothing compared: $missing need(s) missing, nothing run (step.md)" >&2
    exit 2
  fi
  read -r a b <<<"$ANALYSIS"
  read -r empty_a empty_b <<<"$ANALYSIS_EMPTY_ALLOWLIST"
  # In the container: its arguments are the replay's folder, golden, the dump,
  # the report folder, the fixture's port and the four services. Exits 2 if
  # either run does (or the image's node is too old, or the fixture server does
  # not start), else 1 if either finds a difference, else 0: 1 is a difference
  # and nothing else, since a difference may be let through.
  # shellcheck disable=SC2016 # expanded in the container
  in_container='replay="$1" golden="$2" dump="$3" out="$4" port="$5" a="$6" b="$7" empty_a="$8" empty_b="$9"
fixture="http://127.0.0.1:$port"
node "$replay/fixture-server.ts" --port "$port" --dir "$replay/corpus/inputs/" >"$out/fixture.log" 2>&1 &
server=$!
for _ in $(seq 100); do
  grep -q "^fixture server on " "$out/fixture.log" && break
  kill -0 "$server" 2>/dev/null || break
  sleep 0.1
done
if ! grep -q "^fixture server on " "$out/fixture.log"; then
  echo "analysis-replay: the fixture server did not start on 127.0.0.1:$port (fixture.log)" >&2
  kill "$server" 2>/dev/null
  exit 2
fi
# A run'"'"'s exit is taken as 0 or 1 only when its report.json says the same:
# node exits 1 on a crash too (a throw, a module not found), with no report.
judged() { # <exit> <report.json>
  if { [ "$1" = 0 ] || [ "$1" = 1 ]; } && grep -Eq "^  \"exit\": $1,?\$" "$2" 2>/dev/null; then
    echo "$1"
  else
    echo 2
  fi
}
code=0
node "$replay/replay.ts" --a "$a" --b "$b" --golden "$golden" --routes "$dump/routes.tsv" --dump "$dump" \
  --fixture "$fixture" --except url-allowlist-empty --timeout 60000 --redact --out "$out/corpus" >"$out/corpus.log" 2>&1 || code=$?
corpus=$(judged "$code" "$out/corpus/report.json")
echo "analysis-replay: the corpus against golden, exit $code, taken as $corpus (corpus/report.md)"
code=0
node "$replay/replay.ts" --a "$empty_a" --b "$empty_b" --only url-allowlist-empty \
  --fixture "$fixture" --timeout 60000 --redact --out "$out/allowlist-empty" >"$out/allowlist-empty.log" 2>&1 || code=$?
empty=$(judged "$code" "$out/allowlist-empty/report.json")
echo "analysis-replay: url-allowlist-empty with the allowlist empty, exit $code, taken as $empty (allowlist-empty/report.md)"
kill "$server" 2>/dev/null
wait "$server" 2>/dev/null
[ "$corpus" != 2 ] && [ "$empty" != 2 ] || exit 2
[ "$corpus" = 0 ] && [ "$empty" = 0 ] || exit 1'
  # Stopped and removed however the step ends: an abort, a timeout or a
  # signal to this script leaves no container running. The run is in the
  # background so that a signal is taken at once, not when docker returns.
  name="release-checks-analysis-replay-${commit:0:12}-$$"
  # shellcheck disable=SC2329,SC2317 # run by the trap
  remove() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap remove EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  # The longest a run can honestly take: the replay bounds each request at 60 s
  # (each run's --timeout 60000 above) and sends them one at a time, each of
  # the corpus's requests to both sides, and url-allowlist-empty's to both
  # again; five minutes over that for the fixture server, the image and
  # golden's reading.
  # Past it the run is hung, not slow: an error, exit 2.
  requests=$(find "$tree/$replay/corpus/cases/" -name '*.json' -exec cat {} + | grep -c '"path":' || true)
  limit=$(((requests * 2 + 2) * 60 + 300))
  code=0
  timeout --kill-after=30 "$limit" docker run --rm --init --name "$name" --network host \
    --user "$(id -u):$(id -g)" \
    --env HOME=/tmp \
    --env CI=1 \
    --env REPLAY_HUMAN_SECRET \
    --volume "$tree:$tree:ro" \
    --volume "$dump:$dump:ro" \
    --volume "$out:$out" \
    --workdir "$tree" \
    -- "$image" bash -c "( $node_check ) || exit 2; $in_container" analysis-replay \
    "$replay" "$golden" "$dump" "$out" "${ANALYSIS_FIXTURE##*:}" "$a" "$b" "$empty_a" "$empty_b" &
  wait "$!" || code=$?
  case "$code" in
    0) verdict='no difference' ;;
    1)
      if [ "$ANALYSIS_REPLAY_DIFFERENCES" = gate ]; then
        verdict='differences: the step fails'
      else
        verdict='differences, reported only: the step is not a gate until the analysis decision is applied (spec 040 T050)'
      fi
      ;;
    *)
      verdict="nothing compared, or an error (exit $code): the step fails, gate or not (corpus/report.md, allowlist-empty/report.md)"
      code=2
      ;;
  esac
  printf '\n## Verdict\n\n%s\n' "$verdict" >>"$out/step.md"
  echo "analysis-replay: $verdict"
  if [ "$code" = 1 ] && [ "$ANALYSIS_REPLAY_DIFFERENCES" = report ]; then exit 0; fi
  exit "$code"
fi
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
