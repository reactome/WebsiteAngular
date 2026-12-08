#!/bin/bash
# The deploy key's forced command (specs/035 research R4, contracts/deploy-command.md).
# The release server's Jenkins holds a key with no passphrase that can reach each server
# as the deploy account; this script is all that key can run there. Whoever holds the
# key can ask for `<release> <step>` and nothing else.
#
# One installed copy, two halves:
#
#   - the wrapper half: run with no arguments by the deploy account's forced command
#     (authorized_keys' `command=`), the caller's words in SSH_ORIGINAL_COMMAND. It
#     matches them whole against the grammar, before any splitting, and runs
#     `sudo -n <this script> <release> <step>`, which one sudoers line allows;
#   - the root half: run by sudo with the two words. It checks them again (the
#     sudoers line is the only thing between the deploy account and root, and an
#     operator's line looser than the grammar must not widen it), then picks the step
#     by a `case`.
#
# Nothing the caller sends reaches a shell, `eval` or a command line other than as the
# two checked words: a forced command that splits or evaluates SSH_ORIGINAL_COMMAND
# hands the key's holder whatever the deploy account (or root) can run.
#
# Exit codes (contracts/deploy-command.md): 0 done; 1 failed; 64 refused, not
# `<release> <step>`; 65 the installed script differs from the commit's; 66 the manifest
# or its commit refused; 67 not enough disk; 68 out of order; 75 busy.
#
# Installed by a person, root-owned, outside the checkout (deploy/release/README.md).
# Never run from the checkout: the checkout is what a release changes.

# Fixed: neither the environment nor the caller chooses what runs. sshd passes the
# client's LANG and LC_* on most servers (AcceptEnv), and a locale can change what a
# bracket range in the grammar matches; PATH is the deploy account's own; BASHOPTS's
# nocasematch would let '99 STATUS' through. (BASH_ENV is read before the first line,
# so only sshd's AcceptEnv and sudo's env_reset keep it out: README.)
readonly INSTALLED=/opt/reactome-deploy-release/deploy-release.sh
readonly SAFE_PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
readonly ROOT_UID=0
export PATH="$SAFE_PATH" LC_ALL=C
unset LANG LANGUAGE CDPATH GLOBIGNORE
shopt -u nocasematch extglob
set -euo pipefail
umask 077

# The whole request, anchored at both ends: one to four digits without a leading zero,
# one space, a known step. Bash's =~ is POSIX ERE, in which ^ and $ match only at the
# ends of the string, never at a newline inside it, so '99 status\nid' does not match.
readonly GRAMMAR='^([1-9][0-9]{0,3}) (check|stage|switch|rollback|cleanup|status)$'
readonly REFUSED=64

# To syslog, the server's own record of every request (FR-015). Never stops the script:
# a refusal is refused whether or not it could be logged.
log() { logger -t deploy-release -p auth.notice -- "$*" 2>/dev/null || true; }

# What was asked, for the log: at most 200 characters, quoted so a newline or a
# terminal escape cannot forge a log line of its own.
quoted() {
  local text="${1:0:200}"
  printf '%q' "$text"
}

# The wrapper half: the deploy account, no arguments.
wrapper() {
  if [ -z "${SSH_ORIGINAL_COMMAND+set}" ]; then
    # A login without a command (ssh -t): no shell, ever.
    log "refused: no command"
    echo 'refused: not <release> <step>'
    exit "$REFUSED"
  fi
  local asked="$SSH_ORIGINAL_COMMAND"
  if ! [[ $asked =~ $GRAMMAR ]]; then
    log "refused: $(quoted "$asked")"
    echo 'refused: not <release> <step>'
    exit "$REFUSED"
  fi
  local release="${BASH_REMATCH[1]}" step="${BASH_REMATCH[2]}" status=0
  log "asked: $release $step"
  # -n: never a password prompt, which with no terminal would hang the caller. The
  # installed copy, never a path the caller or the environment names.
  sudo -n -- "$INSTALLED" "$release" "$step" || status=$?
  log "$release $step: exit $status"
  exit "$status"
}

# Every line the caller reads: `<step> <release>: <what>`.
say() { printf '%s %s: %s\n' "$step" "$release" "$*" || true; }

not_built() {
  say "failed: not built yet ($1)"
  exit 1
}

step_check() { not_built 'spec 035 T009'; }
step_stage() { not_built 'spec 035 T019'; }
step_switch() { not_built 'spec 035 T020'; }
step_rollback() { not_built 'spec 035 T020'; }
step_cleanup() { not_built 'spec 035 T021'; }
step_status() { not_built 'spec 035 T021'; }

# The root half: run by sudo with the two words, checked again as one request.
root_half() {
  # Two words that make one request: with one space in the grammar, no word can hold
  # another's part.
  if [ "$EUID" != "$ROOT_UID" ] || [ "$#" -ne 2 ] || ! [[ "$1 $2" =~ $GRAMMAR ]]; then
    log "refused as root: $(quoted "$*")"
    echo 'refused: not <release> <step>'
    exit "$REFUSED"
  fi
  release="$1"
  step="$2"
  log "running: $release $step"
  trap 'log "$release $step: exit $?"' EXIT
  case "$step" in
    check) step_check ;;
    stage) step_stage ;;
    switch) step_switch ;;
    rollback) step_rollback ;;
    cleanup) step_cleanup ;;
    status) step_status ;;
    *)
      # Not reachable past the grammar; here so a step added to one and not the other
      # is refused rather than falling through.
      echo 'refused: not <release> <step>'
      exit "$REFUSED"
      ;;
  esac
}

release=''
step=''
if [ "$#" -eq 0 ]; then
  wrapper
else
  root_half "$@"
fi
