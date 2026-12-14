#!/bin/bash
# One deploy step on one server, from the pipeline (spec 035 T023,
# contracts/deploy-command.md): what deploy/release/Jenkinsfile runs for each
# `check`, `stage`, `switch`, `rollback`, `cleanup` and `status` it sends.
#
#     remote-step.sh <release> <step>
#
# Settings, from the job's credentials (contracts/jenkins-job.md), never written
# here:
#   DEPLOY_KEY    the deploy key's private half (a file)
#   KNOWN_HOSTS   the servers' host keys (a file); host keys are always checked
#   SSH_TARGET    the server, as <user>@<address>
#   POLL_SECONDS  between two `status` requests while a long step runs (30)
#   STEP_DEADLINE seconds a long step may take before the run gives up on it (14400)
#
# The server's forced command takes `<release> <step>` and nothing else. A short
# step (`check`, `status`) answers and exits with its code. A long step answers
# `started <step> <release>` and carries on detached; this then asks `status`
# until the step it started is recorded done (exit 0), failed or interrupted
# (exit 1), asking again only while ssh itself cannot reach the server, printing what the server says. A refusal's code (64 to 75) is this
# script's own, so the run says why it stopped. Giving up at the deadline
# leaves the step running on the server: `status` says how it ends.
set -euo pipefail

usage() {
  echo "usage: remote-step.sh <release> <check|stage|switch|rollback|cleanup|status>" >&2
  exit 2
}
[ $# -eq 2 ] || usage
release="$1"
step="$2"
[[ $release =~ ^[1-9][0-9]{0,3}$ ]] || usage
[[ $step =~ ^(check|stage|switch|rollback|cleanup|status)$ ]] || usage

for name in DEPLOY_KEY KNOWN_HOSTS SSH_TARGET; do
  [ -n "${!name:-}" ] || {
    echo "remote-step: $name is not set" >&2
    exit 2
  }
done
[ -f "$DEPLOY_KEY" ] && [ -f "$KNOWN_HOSTS" ] || {
  echo 'remote-step: DEPLOY_KEY and KNOWN_HOSTS must be files' >&2
  exit 2
}
[[ $SSH_TARGET =~ ^[a-z_][a-z0-9_-]*@[A-Za-z0-9.:-]+$ ]] || {
  echo 'remote-step: SSH_TARGET is not <user>@<address>' >&2
  exit 2
}
poll="${POLL_SECONDS:-30}"
deadline="${STEP_DEADLINE:-14400}"
[[ $poll =~ ^[1-9][0-9]*$ && $deadline =~ ^[1-9][0-9]*$ ]] || {
  echo 'remote-step: POLL_SECONDS and STEP_DEADLINE are whole seconds' >&2
  exit 2
}

# The key alone (no agent, no other identity), the host key checked against the
# job's file only, never asked about, and no terminal.
ask() {
  ssh -n -T \
    -i "$DEPLOY_KEY" \
    -o IdentitiesOnly=yes \
    -o IdentityAgent=none \
    -o BatchMode=yes \
    -o StrictHostKeyChecking=yes \
    -o UserKnownHostsFile="$KNOWN_HOSTS" \
    -o GlobalKnownHostsFile=/dev/null \
    -o ConnectTimeout=30 \
    -o ServerAliveInterval=30 \
    -- "$SSH_TARGET" "$release $1"
}

if [[ $step =~ ^(check|status)$ ]]; then
  ask "$step"
  exit
fi

code=0
answer="$(ask "$step")" || code=$?
printf '%s\n' "$answer"
[ "$code" -eq 0 ] || exit "$code"
if [ "$answer" != "started $step $release" ]; then
  echo "remote-step: the server did not start $step $release" >&2
  exit 1
fi

started=$SECONDS
while :; do
  sleep "$poll"
  code=0
  report="$(ask status)" || code=$?
  # A server that cannot be reached for a while (a restart of its network, say:
  # ssh's own 255) is asked again until the deadline; the step runs on regardless.
  # Any other failure is the server's answer, and final.
  if [ "$code" -ne 0 ] && [ "$code" -ne 255 ]; then
    printf '%s\n' "$report"
    echo "remote-step: status failed (exit $code)" >&2
    exit "$code"
  fi
  if [ "$code" -eq 0 ]; then
    last="$(printf '%s\n' "$report" | sed -n "s/^status $release: last: //p" | tail -n 1)"
    case "$last" in
      # As deploy-release.sh's status says it: `done (exit 0)`.
      "$step $release done (exit 0)")
        printf '%s\n' "$report"
        exit 0
        ;;
      "$step $release failed"* | "$step $release interrupted"*)
        printf '%s\n' "$report"
        exit 1
        ;;
      "$step $release running") ;;
      *)
        # Another step's record, or none: this step is not what the server ran last.
        printf '%s\n' "$report"
        echo "remote-step: the server's last step is not $step $release" >&2
        exit 1
        ;;
    esac
  else
    echo "remote-step: status not answered (ssh exit $code); asking again" >&2
  fi
  if [ $((SECONDS - started)) -ge "$deadline" ]; then
    echo "remote-step: $step $release still running after $deadline s; giving up (it runs on: ask status)" >&2
    exit 1
  fi
done
