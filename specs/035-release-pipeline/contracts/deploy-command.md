# Contract: the deploy command

What the deploy key can ask a server to do. Enforced on the server by the forced command
(research R4); held in this repository by `deploy/release/deploy-release.spec.ts`.

## Grammar

The whole of `SSH_ORIGINAL_COMMAND` must match, before any splitting:

```text
^[1-9][0-9]{0,3} (check|stage|switch|rollback|cleanup|status)$
```

Anything else (no command, an extra word, two spaces, a tab, a newline, a quote, `;`, `|`,
`&`, `$`, a backtick, a glob, a leading zero, an unknown step) is refused.

## Steps

| Step       | Long? | Changes what serves | Needs                          |
| ---------- | ----- | ------------------- | ------------------------------ |
| `check`    | no    | no                  | the release's manifest in S3   |
| `stage`    | yes   | no                  | `check` passing; disk enough   |
| `switch`   | yes   | yes                 | `stage` done for this release  |
| `rollback` | yes   | yes                 | a record of what served before |
| `cleanup`  | yes   | no                  | the release serving            |
| `status`   | no    | no                  | nothing                        |

A long step starts detached and answers at once with `started <step> <release>`; the
caller polls `status` until it reports `done` or `failed`.

## Exit codes

| Code | Meaning                                                                                                                                                                                                                     |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | done (or started, for a long step; or already done: says so)                                                                                                                                                                |
| 1    | the step failed; `status` names where                                                                                                                                                                                       |
| 64   | refused: the request does not match the grammar                                                                                                                                                                             |
| 65   | refused: the installed script differs from the commit's                                                                                                                                                                     |
| 66   | refused: the manifest is missing, malformed or for another release, or its commit is not on `main` (or, at a production `switch`, has no `Release<NN>` tag), or the content-node image tagged with it was not built from it |
| 67   | refused: not enough disk (says how much is needed and free)                                                                                                                                                                 |
| 68   | refused: out of order (for example, `switch` before `stage`)                                                                                                                                                                |
| 75   | busy: another step is running                                                                                                                                                                                               |

## Output

Plain lines, `<step> <release>: <what>`, ending with `ok`, `failed: <why>` or `refused:
<why>`. Never a secret, a server path or a person's name: the output is kept
in a Jenkins log. A request the grammar refuses has no step or release to name: it gets
the one line `refused: not <release> <step>`, nothing of it echoed. `status` adds `serving <release> <tag>` and `staged <release> <tag>` lines.

## Logging

Each request, allowed or refused, goes to syslog: time, the words asked (refused ones
quoted, truncated to 200 characters), the step's result.
