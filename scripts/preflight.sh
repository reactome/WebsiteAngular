#!/usr/bin/env bash
#
# Run what CI runs, the way CI runs it, before pushing.
#
# Three CI failures in one day all lived in the same blind spot: local checks ran
# against beta.reactome.org -- a deployed site with a real backend and a render
# service running -- while CI runs `ng serve` against a remote backend with no
# local services at all. Nothing verified locally could have caught them:
#
#   * a lockfile out of sync with package.json    (only `npm ci` compares them)
#   * diagram assets resolving to an unproxied
#     local path under `ng serve`                 (never used against a deployed site)
#   * a probe treating a refused connection as
#     a failure rather than an absent service     (this machine runs a render service)
#
# So this reproduces CI's conditions: a dry `npm ci` with CI's own flags, the full
# gate sequence, and an end-to-end smoke against `ng serve` with the backend's
# answers replayed from the recordings (the backend itself a dead port) and the
# render service pointed at a dead port.
#
# It runs on the Node in `.nvmrc`, selecting it itself -- see
# `scripts/select-node.sh`, and note that you do not need to `nvm use` first. The
# lockfile check is the step that makes this matter: npm 11 records optional
# platform packages that npm 10 leaves out, so on an older Node it reports a
# desync CI will not see and misses one CI would.
#
#   npm run preflight          # everything (a few minutes)
#   npm run preflight -- fast  # skip the app build and the end-to-end smoke
#
# Fast mode is for iterating, not for deciding you are done. The smoke it skips
# is the only check that downloads a file and looks inside it, so a change to an
# exporter can sit in the tree with fast mode reporting all clear -- which is
# exactly what happened to the PowerPoint work.
#
# It is wired to pre-push. `git push --no-verify` skips it when you need it to.
set -uo pipefail

cd "$(dirname "$0")/.."

# The Node this runs on is not necessarily the one you chose in your terminal:
# hooks, editors and agent harnesses all use non-interactive shells, which do
# not load nvm. Resolve it first, because every step below is version-sensitive
# and none of them fails in a way that names the version.
. scripts/select-node.sh || exit 1

mode=${1:-full}
failed=()

# What a step leaves running or on disk, removed however the script ends. A
# hook is not an interactive shell, so Ctrl-C does not reach a background job:
# without this an abandoned push leaves the render service running and a
# production build in /tmp.
render_pid=""
content_pid=""
scratch=()
cleanup() {
  # Waited for, so it is not still writing its cache while that is removed.
  [ -n "$render_pid" ] && { kill "$render_pid" 2>/dev/null; wait "$render_pid" 2>/dev/null; }
  [ -n "$content_pid" ] && { kill "$content_pid" 2>/dev/null; wait "$content_pid" 2>/dev/null; }
  [ ${#scratch[@]} -gt 0 ] && rm -rf -- "${scratch[@]}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Ports free now, as many as asked for, for this run's own servers. Fixed ports
# made two pushes on one host collide: the second could not start the servers it
# tests with, and failed for it, though nothing in its tree was wrong. Each is
# held until all are chosen, so no two are the same.
free_ports() {
  node -e '
    const net = require("node:net");
    const open = Array.from({ length: Number(process.argv[1]) }, () => net.createServer());
    Promise.all(open.map((server) => new Promise((done) => server.listen(0, "127.0.0.1", done))))
      .then(() => {
        console.log(open.map((server) => server.address().port).join(" "));
        open.forEach((server) => server.close());
      });
  ' "$1"
}

# Runs what follows `--` only when every port before it was chosen: free_ports
# answering nothing left E2E_PORT empty, and playwright then reused whatever
# serves on 4200 (#243), testing that rather than this tree.
with_ports() {
  while [ "$1" != -- ]; do
    if ! [[ $1 =~ ^[0-9]+$ ]]; then
      echo "no free port could be chosen for this run's servers"
      return 1
    fi
    shift
  done
  shift
  "$@"
}

step() {
  local name=$1; shift
  printf '  %-34s ' "$name"
  if output=$("$@" 2>&1); then
    echo "ok"
  else
    echo "FAILED"
    failed+=("$name")
    printf '%s\n' "$output" | tail -12 | sed 's/^/      /'
  fi
}

echo
echo "Preflight"

# `npm ci` is the only thing that compares the lockfile against package.json; a
# desynced lock is invisible to `npm ls` and fatal in CI.
#
# No `--legacy-peer-deps` any more, here or in the workflows. It was covering one
# conflict: this repo pinned vitest 3.2.7 while `@angular/build` wants `^4.0.8`.
# vitest is on 4 now and the tree resolves honestly, so a peer error here is a
# real one.
step "lockfile in sync (npm ci)" npm ci --dry-run --no-audit --no-fund
# ...and that it did not quietly re-resolve the tree, which the step above
# cannot see: a wholesale regeneration satisfies package.json perfectly.
step "lockfile drift" npm run check:lockfile
step "format" npm run format:check
# Types, lint, dead code and the unit tests all resolve the workspace libraries
# from dist/, so without this they check whatever was built there last -- which
# may not be this tree -- while CI builds them fresh.
step "libraries" npm run build:libs
step "types" npm run check:types
step "lint" npm run check:lint
step "dead code" npm run check:dead
step "ratchet totals" npm run check:totals
step "unit tests" npm test
step "e2e recordings" npm run check:har

# The app build is the only check that runs Angular's template type checking
# and the bundle budgets; a broken template and a blown budget have both passed
# every step above and failed in CI. It builds into a directory of its own:
# beta is served from this working tree's dist/reactome, and building over it
# would serve a half-written site, of the wrong profile, for the whole push.
if [ "$mode" != "fast" ]; then
  if app_build=$(mktemp -d) && [ -n "$app_build" ]; then
    scratch+=("$app_build")
    # The site and the embeddable diagram, with its budget (spec 009): the
    # output path is a root for both, the site in reactome/ and the diagram in
    # reactome-diagram/ (scripts/build-site-and-embed.sh, T043).
    step "app and embed build" npm run build -- --output-path "$app_build"
  else
    printf '  %-34s FAILED\n' "app build"
    echo "      could not make a directory to build into"
    failed+=("app build")
  fi
fi

if [ "$mode" != "fast" ]; then
  echo
  echo "  End-to-end, in CI's configuration"
  echo "    ng serve + recorded fixtures + no render service"
  # REACTOME_BACKEND is a closed port on purpose. Backend data comes from the
  # recordings in e2e/har, so nothing here talks to a server -- and if a request
  # ever escapes them it fails at once instead of quietly reaching production.
  # This step used to name https://reactome.org, which meant the pre-push hook
  # called the public site on every push by every developer, not just CI.
  #
  # RENDER_TARGET at a closed port is what makes CI's condition reproducible here:
  # this host runs a render service and CI does not, so the "absent service" path
  # is never otherwise exercised locally.
  # diagram-behaviour opens a diagram and waits on '#cytoscape canvas', which is
  # what the asset regression broke; downloads exercises the render service, which
  # is what the probe change broke. Chosen because each caught a real failure --
  # pathway-browser.spec.ts was in here first and caught neither.
  #
  # E2E_PORT is what makes this check the working tree rather than whatever is
  # already serving on 4200. Without it, playwright reuses an existing server --
  # and on a host that keeps a deployed build there, this step silently tested
  # that build instead of the commit about to be pushed (#243). It cost a
  # `--no-verify` push on a branch that was in fact fine, and it could as easily
  # have waved through one that was not.
  read -r smoke_site smoke_embed smoke_host < <(free_ports 3)
  step "diagram + download smoke" with_ports "$smoke_site" "$smoke_embed" "$smoke_host" -- env \
    E2E_PORT="$smoke_site" \
    E2E_EMBED_PORT="$smoke_embed" \
    E2E_HOST_PAGE_PORT="$smoke_host" \
    REACTOME_BACKEND=http://127.0.0.1:9 \
    RENDER_TARGET=http://127.0.0.1:1 \
    npx playwright test e2e/diagram-behaviour.spec.ts e2e/downloads.spec.ts --project=code --reporter=line

  # The render tests, for real. CI has no render service and no data, so the
  # tests that need one skip there (e2e/expected-skips.json) -- which is how a
  # bug in the renderer reached beta (#317). Where this machine has the backend
  # (Tomcat on 8080), they run here against a render service started from THIS
  # working tree, drawing pages from a dev server of this working tree. Not the
  # render container: that is the deployed renderer, drawing beta's deployed
  # pages, so it would test what is already live rather than what is about to
  # be pushed. The data comes from the local backend; the pages it draws load
  # their icons and fonts as they always do.
  #
  # Only when the push touches what a figure is made from -- it adds minutes,
  # and a pre-push that runs long enough makes GitHub drop the waiting push.
  # PREFLIGHT_RENDER=always runs it regardless.
  render_paths='^(tools/render/|projects/pathway-browser/src/app/(render|diagram|ehld|reacfoam)/|projects/pathway-browser/src/app/details/tabs/download-tab/|package-lock\.json$|e2e/(downloads|download-feedback|detail-contents)\.spec\.ts$|e2e/fixtures/serves\.ts$|proxy\.conf\.js$|scripts/preflight\.sh$|tools/content-node/)'
  # With no origin/main to compare against, what changed is unknown: run it.
  if render_base=$(git merge-base HEAD origin/main 2>/dev/null); then
    render_touched=$(
      { git diff --name-only "$render_base"...HEAD; git diff --name-only HEAD; } 2>/dev/null |
        grep -E "$render_paths" | head -1
    )
  else
    render_touched="(no origin/main to compare with)"
  fi
  if [ "${PREFLIGHT_RENDER:-}" != "always" ] && [ -z "$render_touched" ]; then
    echo
    echo "  render, live: skipped -- nothing a figure is made from changed"
  elif ! curl -fsS -m 5 http://localhost:8080/ContentService/data/database/version >/dev/null 2>&1; then
    echo
    echo "  render, live: skipped -- no local backend on :8080 to draw from"
  elif ! render_cache=$(mktemp -d) || [ -z "$render_cache" ]; then
    printf '  %-34s FAILED\n' "render, live"
    echo "      could not make a directory for the render cache"
    failed+=("render, live")
  else
    scratch+=("$render_cache")
    # Ports of this run's own, so neither another push's services nor ones an
    # interrupted run left behind (drawing with an older tree) can answer here.
    read -r render_site render_port content_port render_embed render_host < <(free_ports 5)
    # The content service from THIS tree too, for the same reason: the dev
    # server sends the endpoints node serves to CONTENT_NODE_TARGET, which is
    # otherwise the deployed one -- and a pushed port the deployed one lacks
    # (the renderer reads /data/query/{id}) failed every figure here.
    CONTENT_NODE_PORT="$content_port" node tools/content-node/server.ts >"$render_cache/content-node.log" 2>&1 &
    content_pid=$!
    RENDER_PORT="$render_port" RENDER_BASE="http://localhost:$render_site" RENDER_CACHE="$render_cache" \
      node tools/render/service.ts >"$render_cache/service.log" 2>&1 &
    render_pid=$!
    render_up=""
    for _ in $(seq 1 60); do
      kill -0 "$render_pid" 2>/dev/null || break
      kill -0 "$content_pid" 2>/dev/null || break
      curl -fsS -m 2 "http://127.0.0.1:$render_port/health" >/dev/null 2>&1 &&
        curl -fsS -m 2 "http://127.0.0.1:$content_port/health" 2>/dev/null | grep -q '"graph":true' &&
        { render_up=1; break; }
      sleep 1
    done
    # Refused, not skipped: with no service the render tests skip themselves and
    # the step would read "ok" having checked nothing.
    if [ -z "$render_up" ]; then
      printf '  %-34s FAILED\n' "render, live"
      echo "      the render service did not start, or the content service has no graph"
      echo "      (it reads ~/.content-node.env); their logs:"
      tail -12 "$render_cache/service.log" | sed 's/^/      /'
      tail -12 "$render_cache/content-node.log" | sed 's/^/      /'
      failed+=("render, live")
    else
      step "render, live" with_ports "$render_site" "$render_port" "$content_port" "$render_embed" \
        "$render_host" -- env \
      E2E_PORT="$render_site" \
      E2E_EMBED_PORT="$render_embed" \
      E2E_HOST_PAGE_PORT="$render_host" \
      CONTENT_NODE_TARGET="http://127.0.0.1:$content_port" \
      RENDER_TARGET="http://127.0.0.1:$render_port" \
      E2E_REQUIRE_RENDER=1 \
      npx playwright test e2e/downloads.spec.ts e2e/download-feedback.spec.ts e2e/detail-contents.spec.ts \
      --project=code --reporter=line
    fi
    kill "$render_pid" 2>/dev/null
    wait "$render_pid" 2>/dev/null
    render_pid=""
    kill "$content_pid" 2>/dev/null
    wait "$content_pid" 2>/dev/null
    content_pid=""
  fi
fi

echo
if [ ${#failed[@]} -eq 0 ]; then
  echo "  All clear. CI should agree."
  echo
  exit 0
fi
echo "  ${#failed[@]} failed: ${failed[*]}"
echo "  Fix these rather than pushing and reading the email."
echo
exit 1
