# Working in this repository

Day-to-day guidance for anyone, human or agent, changing this repository. The
principles are in [`.specify/memory/constitution.md`](.specify/memory/constitution.md);
where this file and the constitution disagree, the constitution wins.

## Specs first: use Spec Kit

Work that is feature-sized goes through Spec Kit before any code, and the specs
live in [`specs/`](specs/) so the team can read what was decided and what is done.

- **Feature-sized** means: a new feature, a new family of endpoints, a change to
  how services are built or run, or anything that will take more than one pull
  request.
- **The sequence** is `/speckit-specify` → `/speckit-plan` → `/speckit-tasks`, then
  implementation task by task (`/speckit-implement`, or by hand).
- **Keep `tasks.md` current.** The pull request that completes a task ticks it
  and adds the PR number, in the same pull request rather than afterwards.
  Continuing a family that already has a spec (another ContentService endpoint,
  say) means adding or ticking a task in that spec, not working off-spec.
- **A single-PR fix** needs no new spec, but its description names the spec it
  belongs to, if any.

Why: the porting of ContentService endpoints to node ran for weeks against a
research note alone. What was done and why lived in pull requests and one
person's notes, not anywhere the team could read in one place.

## Before pushing

`scripts/preflight.sh` runs the gates CI runs (types, lint and dead-code
ratchets, formatting, unit tests, builds) and an end-to-end smoke run, and the
pre-push hook runs it. CI goes further: the whole end-to-end suite, and `nginx
-t` on every deployment. Never skip the hook with `--no-verify`: a skipped hook
is how a formatting failure reached CI.

- **Prove a test fails** before trusting it passes: undo the fix and watch it
  fail, or mutate the code and watch the test catch it (constitution III).
- **Simplify, then review.** A pull request that adds real code (a new module
  or shared helper, or more than about 150 lines outside tests) gets a
  simplify pass (`/simplify` for an agent) before its independent review, so
  the review reads the cleaner version. Content, configuration, documentation
  and small fixes skip the simplify pass, not the review. When a spec's code is finished, run one pass over
  the spec's whole diff as well: it sees what no single pull request shows,
  such as helpers copied into several files one PR at a time, or two modules
  whose rules no longer fit together.
- **Lint and dead-code counts** are ratcheted: they may go down, never up. So
  are the services' loose values (`tools/loose-baseline.json`, at zero), and
  `tools/tsconfig.json` has `noImplicitAny` on: new service code is typed.
- **New code under `tools/` is TypeScript** (spec 013). A plain `.mjs` there would
  be loaded by the type check without being checked, so `tools/load.spec.ts`
  fails on one.
- **A service's new entry point is loaded under Node** by `tools/load.spec.ts`.
  A module at the top of a service directory is picked up as it is (one in a
  subdirectory only through whatever imports it); a new service directory joins
  its `SERVICES` list; and a script that does its work when loaded (writes files,
  starts a browser) joins `RUN_ON_LOAD`, so it is checked without being run.

## Pull requests: one at a time, reviewed adversarially

- **One of our pull requests open per repository at a time** (ours: a
  person's or an agent's work on the code). Each is merged or closed before
  another is opened or pushed. Every merge makes the other open branches stale
  (main requires them up to date), and updating them reruns every check.
  - **Curators' content** (`cms/*` branches, news and pages under
    `projects/website-angular/content/`) is not held by this: it goes in as
    it comes.
  - **Dependabot's and the library-update workflow's** pull requests open on
    their own. They are taken between ours, Dependabot's several combined
    into one of our own, as #1504 did.
- **An adversarial review before merging.** Someone other than the author (a
  person, or an agent briefed with the code and this checklist, not with the
  author's conclusions) tries to break the change. What was tried, what was
  found and what was fixed are recorded on the pull request, in a comment or
  its description. Green checks are not the review. Where they apply:
  - Does a test fail without the change? Undo the fix, or mutate the code,
    and watch it fail.
  - Every caller of what changed: does each still get what it expects?
  - Errors: a caller's wrong input is not a 500 (it is a 4xx: 400, 404, 410
    for an expired analysis token), nor is a third party's failure (502, 503
    or 504). A 500 is for the service's own fault, or where the answer must
    be Java's byte for byte.
  - A node endpoint still answers byte for byte as Java does, or the
    difference is in `documentation/declared-differences.md`.
  - nginx and the dev proxy still agree; `deploy/nginx/test-config.sh` passes.
  - Nothing internal in the diff, the commits or the description: no host
    names, server paths, credentials, incident detail or internal release
    process.
  - The spec's `tasks.md` is ticked with this pull request's number.
- **Fixes the review asks for** go in before the merge, and the merged commit
  is checked to contain them.

## Periodic review

After every five of our pull requests merge, or monthly if fewer, the author
of the fifth starts one review of what merged since the last, read as a whole
(curators' content and dependency updates are not counted). It looks for what
no single pull request shows, as the pass over a finished spec's whole diff
does ("Simplify, then review"), but across specs. It is written up in
`documentation/reviews/`, dated, with what was found and the pull requests
that fixed it.

## Adding a news story or spotlight

Curators add news stories, research spotlights, FAQ answers and other pages as
Markdown files under `projects/website-angular/content/`. The project skill
[`add-article`](.claude/skills/add-article/SKILL.md) walks a session through it:
where the file goes, the frontmatter (a `date` is required), pictures, the
checks to run and the pull request. The news list, the site search and the
pages sitemap (`/sitemap-pages.xml`, spec 038 T022) are made from the files
when the site is built and served, so there is nothing else to update.

## The node content service (`tools/content-node`)

- **What it does:** it answers ContentService endpoints, one by one, in place of
  the Java service. Each ported endpoint must be **byte-identical** to Java's
  answer for the same request, errors included, compared live before it is
  routed.
- **Where a request goes** is decided in two hand-kept tables that must agree:
  nginx (`deploy/nginx/common/routes-core.conf`) and the dev proxy
  (`proxy.conf.js`). `deploy/nginx/routes.spec.ts` checks they agree, and every
  node route takes a trailing slash, as Spring's routes do.
- **How it is laid out** (spec 014): each family of endpoints is a module of
  its own, `<family>-endpoints.ts`. What several families share sits in shared
  modules (`java-text`, `body`, `spring`, `answers`, `objects` and the like),
  layered, each importing only those beneath it. `registry.ts` assembles the
  families' lists in the order requests are matched in, and `server.ts` serves
  them. **A family imports only shared modules and leaves**: never another
  family, the registry or the server. `boundaries.spec.ts` holds that, and
  `fixtures/route-order.json` holds the order. Moving code between modules is
  a move only if `scripts/check-move.mjs` says so: nothing changed, missing,
  added or rebound.
- **Hooks for the specs alone:** `workerHolds` (which holds or stops a
  worker) is declared in `custom-interactors-worker.ts` and named only in
  `*.spec.ts` files and `spec-support.ts`, what the specs share (`until`,
  holding workers), which only specs import; `boundaries.spec.ts` refuses
  either anywhere else.
- **Express 5:** handlers return their promises, and a rejection reaches the
  error handler, which answers the service's 500 in Java's envelope. The
  render service keeps Express 4's query parser (`extended`), set explicitly.
- **No fallback:** a route node answers is never answered by Java as a fallback.
  Which operations stay in Java, and the rule that decides it, are in
  `specs/010-java-services`; the operation-by-operation list is Phase 9 of
  `specs/006-content-service-to-node/tasks.md`.

## The API contract (`projects/contract`)

Spec 016; the rules in full are in [`projects/contract/README.md`](projects/contract/README.md).

- **One type per answer.** A JSON answer the content service writes and the site
  reads is a type in `projects/contract/`, and both sides use it: the service
  writes through it (`nonEmptyJson<T>`, `satisfies`) and the site reads it. Not
  a second interface in the site: `one-description.spec.ts` refuses one under a
  contract name, and an alias is the way to give it a name of your own. The
  render service's and the analysis service's types live there too.
- **Types only**, imported with `import type` by a relative path ending in
  `.ts`. A value in the contract would pass locally and fail in the service's
  image, and `contract.spec.ts` refuses one; a value (a list a test walks) goes
  beside its reader, checked against the contract's union.
- **The type follows what is written.** A type and the recorded answers that
  disagree are settled by the answers: measure them, never the other way round.
  `tools/api-types/known-problems.json` counts what is left, and only falls.
- **Regenerate the description with any change**: `node tools/contract/generate.ts`
  writes `projects/contract/openapi.json`, and a check fails while it is stale.
  The service publishes that file at `/ContentService/openapi.json`, which the
  site's API page reads; each operation's notes and parameters come from Java's
  documentation (`tools/contract/java-documentation.json`, rewritten by
  `snapshot-java-documentation.ts` when Java's documentation changes). A new
  route the contract describes gets a row in `routes.ts`, and its recordings are
  then checked against it (`tools/api-types/schema.spec.ts`).

## nginx

- **Quote a location regex** that contains `;` or `{`: nginx otherwise reads the
  `;` as the end of the directive and refuses the whole configuration.
- **A server's own nginx configuration** lives on that server, in the folder
  `release.conf` includes from `/etc/nginx/site-local`, never in this repository;
  examples go in `deploy/nginx/site-local-examples/`, and
  `deploy/release-server/public.spec.ts` refuses a host, address or path that is
  not public in what spec 032 added.
- **`deploy/nginx/test-config.sh`** runs `nginx -t` on the image for every
  deployment. CI runs it; run it yourself after touching anything under
  `deploy/nginx`.

## This repository is public

Nothing internal goes in it: no host names, server paths, credentials, incident
detail or internal release process — in code, comments, commit messages or pull
request descriptions.
