# Contract: the replay harness

`tools/analysis-gateway/replay/`. Run with plain Node 24 (type stripping), using Node's
own modules only.

## Commands

```text
node tools/analysis-gateway/replay/replay.ts \
  --a URL --b URL [--corpus DIR] [--only CASE]... [--family NAME]... [--except CASE]... \
  [--golden FILE] [--tolerance 1e-10] [--routes FILE] [--dump DIR] [--llp gate|information] \
  [--expect gate|information] [--fixture URL] [--out DIR] [--redact] [--timeout MS]
```

- `--a` is the service under test and `--b` the other side. With `--golden`, A and B are
  each compared with golden as well as with each other. `--golden` needs `--routes`
  (usage without it): a gated run judges `llp` too, never passes with it not judged.
- `--except CASE` (repeatable) leaves that case out of the run, after `--only` and
  `--family` have picked theirs: T008's runs of today's Java leave out the cases whose
  `expect` is a fixed rule (research R4, FR-024, FR-025), and T009's release step leaves
  out `url-allowlist-empty`, run alone with the allowlist empty. The report names every
  case left out ("Left out (--except)"). A name that is no corpus case, or one `--only`
  gives too, is an error (exit 2).
- Each submission goes to both sides. Each side's follow-ups use its own token. Sides
  run one after the other, never interleaved, so that one side's load does not touch the
  other's timings.
- `--out` gets `report.md` and `report.json` ([data-model.md](../data-model.md),
  "Comparison report"), and `rows.tsv`: each pathway's `case`, `stId`, `resource`, `n`,
  `p_hex` and `k`. With `--dump` they are the dump's (research R3, golden's rows); without
  it, and as the cross-check `--dump` holds them to, derived from the answers (n from the case's found
  mapping downloads, `entities/found/{resource}`, counting distinct (resource, id) main
  identifiers as data-model.md's stored result has them, with interactors on together
  with what the stored result's pathways found through an interactor (the interaction's
  `id` under each `interactsWith` resource), plus the not-found count; p the ratio,
  `interactorsRatio` with interactors on, else `entitiesRatio`; k the found count,
  `entitiesAndInteractorsFound` with interactors on, else `entitiesFound`; a resource
  with no download of its own takes its rows of `TOTAL`'s, and a case holding both is an
  error if they disagree; a resource with neither is named in the report, not derived).
  It is what `golden.ts --from` reads, and is held to `golden.ts --from`'s rules before
  it is written: a row they refuse is an error. Rows come from the case's main
  `result.json`, never an `importableOnly` one, and from no imported case. A found
  mapping download is read by Java's header: TOTAL's is
  `Submitted identifier,Found identifier,Resource`, a resource's own
  `Submitted identifier,Found identifier`, its rows all that resource's; any other
  header is an error.
- `--dump DIR` is T007's `dump` of the corpus's cases (`deploy/analysis-export`;
  `dump-cases.ts` writes what it reads), read whole before anything is sent: `stats.tsv`,
  analysis-core's own n, p and k per case, pathway and resource in rows.tsv's columns, and
  `entities`, the entities found in the pathway, checked by `golden.ts --from`'s rules;
  and `unplaced.tsv` (`case`, `resource`, `id`), what each case's sample holds that no
  pathway its result.json keeps shows. rows.tsv is then the dump's rows, `TOTAL-importable`
  among them (no answer gives that list's n), and the rows derived from the answers
  cross-check them: every row they can derive must equal the dump's. Two kinds are not
  derivable, each taken only when it is exactly that (research R3): a pathway found
  through an interactor alone (no entity found in it, and absent from result.json, which
  Java's `ExternalAnalysisResult` leaves it out of), and a row whose n is short by exactly
  the case's identifiers of its resource that result.json shows nowhere (p and k equal,
  and none of them in a download or the stored result's interactors). The report counts
  "derivable rows: N agree; M not derivable, by reason". Any other disagreement, or a
  case the dump does not hold, is an error. Without `--dump` the report says rows.tsv was
  not checked and holds no `TOTAL-importable` row, and `--golden` with a picked case
  whose submission has interactors on is usage (exit 3): only the dump says which
  pathways result.json leaves out. With both, golden must hold the dump's rows (n,
  `p_hex`, k) for every case of the run it holds, row for row: golden made from
  another dump is an error (exit 2) before anything is sent.
- Golden judges each answer's k and ratio for each pathway exactly against its row (`k`,
  `p_hex`), as well as its p-value and FDR by the tolerance: a token answer's `found` and
  `ratio`; a stored result's `entitiesAndInteractorsFound` and `interactorsRatio` with
  interactors on, else `entitiesFound` and `entitiesRatio`; a pathways CSV's
  `#Entities found` and `Entities ratio` only without interactors (with them its columns
  are the entities' alone, not the test's). A stored result is not asked for a pathway
  found through an interactor alone: it leaves such pathways out by Java's rule, which is
  not a difference.
- Every corpus case whose answers carry statistics downloads its `result.json` and
  `entities/found/TOTAL`, so golden has its rows, or is marked `"golden": "imported"`
  (research R2), which only an `import` case submitted to `/import/` may carry. The corpus's whole-run spec holds that: the corpus against stubs, then
  against golden built from that run's own rows, exits 0.
- What golden, though given, does not judge is listed in its case (`notJudged`) and in
  the report under "Golden not judged", with why: an imported case. It is not a failure on its own; but a run with golden in which
  golden judged no statistic at all exits 2, as nothing compared does. The golden file
  is read whole and checked before anything is sent: a malformed one is an error.
- Each request is judged against its case's `expect` (status, content type, error): a
  gate (a difference, exit 1), or with `--expect information` reported only, under
  "Expect (information)", for comparing two unfixed Javas (T005a's image with beta's
  service; T008's run of today's Java against itself). The corpus's `expect` values are
  the fixed Java's (FR-024, FR-025, research R4), so both unfixed sides miss them alike.
  The two sides are still compared with each other by every other rule. With `--golden`
  it is usage: a gated run judges the `expect` values too. A case marked `fixedOnly`
  (`url-no-answer` alone: today's Java waits forever on a URL that never answers, and
  FR-025's 504 is the fix) is not sent in that mode; the report lists it by name under
  "Not sent: the fixed Java's rules only", and it counts neither as compared nor as
  passing. A gated run sends it as any other case.
- An answer with no body on both sides is compared by its status and content type, and
  counts as compared when they agree (research R2).
- A follow-up that is its case's submission again (`same-input-twice`) must get that
  side's first token back: a new token is a difference.
- `--routes` is each pathway's routes and their `llp` flags, as T007's `dump` gives
  them (its `routes.tsv`), which `llp` is judged against: a gate (a difference, exit 1),
  or with `--llp information` (usage without `--routes`) reported only, for T008's run of
  today's Java against itself, whose `llp` R2 measured changing on two pathways. A
  pathway without `llp` is a difference, except in the species filter's answer
  (`/filter/species/`, Java's SpeciesFilteredResult gives none), where it is not judged (T008). It is a
  TSV of columns `stId`, `route` (the stable ids from the top-level pathway down, joined
  by `/`, once per route) and `llp` (`true` or `false`), read from `analysis.bin`
  through analysis-core, never the Node service's own data file. Without it the report
  says `llp` was not judged.
- A case's `bodyFile` is a file of `corpus/inputs/`, or `examples/<name>`, read from
  the site's analysis examples (`projects/pathway-browser/src/assets/data/analysis-examples/`),
  so the corpus holds no copy of them. `{recent-token}` in a case is a token
  analysis-core could have made a day before the run, which no service holds: the
  "dated within 7 days" token error.
- `--fixture` is the fixture server's base URL, written `{fixture}` in a case. A case
  naming any other host is refused, an error, before any of its requests is sent. In
  its path, headers and body, percent-encoded or not, with ASCII tab, LF and CR taken
  out as a URL parser takes them out, and each exact `<fixture origin>/` taken out next,
  nothing may be left of: a scheme followed by `/` or `\`; `http`, `https`, `ftp`,
  `file`, `ws`, `wss`, `mailto` or `gopher` whatever follows; or a protocol-relative
  `//`. `Host`, `X-Forwarded-Host` and `Forwarded` may name the fixture's host and no
  other.
- A side whose submission gives no token has its follow-ups marked not sent: a
  difference, not an error.
- Every report request, a submission as well as a follow-up, carries a human pass signed
  with the candidate's test-only secret, from the environment (`REPLAY_HUMAN_SECRET`),
  never the command line.
- The exit codes: an error exits 2 whatever else; otherwise any difference exits 1;
  otherwise nothing compared (no case, or a case whose two sides held nothing) exits 2;
  otherwise 0; 3 usage.

```text
node tools/analysis-gateway/replay/compare.ts A.json|A.csv B.json|B.csv|golden.tsv \
  [--case ID] [--tolerance 1e-10] [--resource TOTAL] [--subset] [--importable-only] \
  [--p-value X]
```

This compares one pair of saved answers by the same rules. It is used by the unit specs
and for one-off checks.

- A JSON answer may be gzipped (`result.json.gz`). A CSV is compared with a CSV or with
  golden; `--resource` names the resource it was downloaded for.
- **Golden and follow-ups** (research R2): golden is keyed by case, so a follow-up's
  answer is judged for its shape, taken from the case's request parameters and never
  chosen by hand.
  - A subset answer (a page, one `resource`; `--subset`) is judged only on the rows it
    holds; a full answer reports every golden row it lacks. Page membership is judged
    between the two services (the pathway set, by exactFields), not against golden.
  - A `pValue=X` filter (`--p-value X`): every golden row below X·(1 − tolerance)
    present, every answer row at most X·(1 + tolerance).
  - `importableOnly` (`--importable-only`): the answer's `TOTAL` against golden's
    `TOTAL-importable`. An answer or `--resource` naming `TOTAL-importable` is refused.
    No answer gives that list's n, p and k: rows.tsv takes them from T007's `dump`
    (`--dump`), so golden built from it holds them.
  - Between two answers, these flags are usage.
- The exit codes are the replay's. Usage (3) is also an unknown flag, a flag given twice
  or given no value, and a tolerance looser than 1e-10; the golden line names the
  tolerance used.

```text
node tools/analysis-gateway/replay/golden.ts --from ROWS.tsv \
  --out tools/analysis-gateway/replay/corpus/golden/<release>.tsv [--check-with-r]
```

This builds golden rows from the (n, p, k) of a replay's answers (research R3). `ROWS.tsv`
holds the golden row's key and inputs by column name (`case`, `stId`, `resource`, `n`,
`p_hex`, `k`; [data-model.md](../data-model.md), "Golden row"). `--check-with-r` runs the
cross-check in a container with no network, and nothing is written unless it passes. The
exit codes: 0 written; 1 the R check differs; 2 errors (a row without n, p or k, p
outside [0, 1], k above n, no rows); 3 usage.

```text
node tools/analysis-gateway/replay/generate.ts --data SNAPSHOT --species NAME --seed N --size K \
  [--columns C] --out corpus/inputs/synthetic/
```

This makes a synthetic identifier set from a release's identifiers. It is
deterministic.

- `--data` is an identifier snapshot in `corpus/inputs/identifiers/`: one identifier
  per line, `#` lines its provenance. Each is T007's `dump` of the species
  (`--identifiers`), byte for byte: the main identifiers of the species' own entities,
  as analysis-core takes them for a species comparison.
- `--columns C` makes an expression set: C columns of values.
- The file is named `<species>-s<seed>-n<size>[-c<columns>].txt`, which holds
  everything that made it. The corpus spec regenerates every committed set from its
  snapshot and compares the bytes.

```text
node tools/analysis-gateway/replay/dump-cases.ts [--corpus DIR] --out DIR
```

This writes what T007's `dump` reads for the corpus (`dump --cases DIR/cases.tsv`): each
case the replay writes rows for, as the analysis it submits. Columns `case`, `analysis`
(`identifiers` or `species`), `projection`, `interactors` and `input`: for `identifiers`
the text the service analyses (the body as sent, the file a form wraps, the corpus input
a URL names on the fixture server, or the identifier of `/identifier/{id}`), written
beside it as `<case>.txt`; for `species`, the species compared with human, by database
id. Exit: 0 written; 2 an error; 3 usage.

```text
docker run --rm --network none analysis-export --data analysis.bin --out DIR \
  [--cases CASES.tsv] [--routes] [--identifiers name=dbId,...]
```

T007's `dump` (`deploy/analysis-export`): `stats.tsv` and `unplaced.tsv` (`--dump`'s
folder), `routes.tsv` (`--routes`'s) and `identifiers/<name>.txt` (generate.ts's
snapshots), each read from
`analysis.bin` through analysis-core. A row whose n is not the one analysis-core used
(Colt's p-value from its n, p and k not bit-equal to analysis-core's) writes nothing,
exit 1. Exit: 0 written; 1 that; 2 an error; 3 usage. The image's labels name the
commits it was built from, and `deploy/analysis/check.sh analysis-export /export/COMMITS`
holds them to what its build fetched, as it holds today's Java image's.

```text
node tools/analysis-gateway/replay/fixture-server.ts --port P --dir corpus/inputs/
```

This serves corpus inputs on loopback, for the URL-based operations, and endpoints that
never answer (for 504), answer 500 (for 502) and answer 404 (for 400). Both services
refuse loopback addresses unless a test-only allowlist setting names the fixture's
host. The setting is empty by default, and a corpus case runs with it empty to show the
refusal.

```text
node tools/analysis-gateway/replay/bench.ts --gateway URL --direct URL --container NAME \
  --inputs LIST --clients 1,4,8 [--rounds N] [--distinct] [--settle 60s] [--out DIR]
```

This is the benchmark (research R9). `--distinct` makes each submission distinct with a
header line naming the run, so the service computes it rather than giving back a stored
result. The bench first shows the line changes nothing but the token and the sample
name. Each input's repeat is timed apart, as "given back". It also times token reads and
downloads.

- **Where requests go.** C5 alone and at 4, and C6 (throughput, the load run), go to
  `--gateway`. C5 at 8 at once goes to `--direct`, the service itself, since the gateway
  admits 4.
- **Before each run**, an idle settle (`--settle`, 60 s by default) and one discarded
  warm-up request per input.
- **Failed requests** (a 5xx, a refused connection, no answer within 60 s) are counted,
  reported, and entered into the percentiles as 60 s, never left out.

**The report (operation 39).** The candidate's gateways have a candidate-only
human-pass secret. The harness signs its own pass with it, and sends the cookie with
every report request, submissions included.

## The release step

`deploy/release/release-checks.sh analysis-replay <release> <commit>` (T009) runs the
harness against the release's candidate: the fixture server on loopback, the corpus
against the release's own golden file (`corpus/golden/<release>.tsv`, never another
release's) with `--routes` and `--dump` from that release's dump, `url-allowlist-empty`
left out with `--except` and run alone against the candidates started with the allowlist
empty. Each need is a setting the script's header names; a missing one is listed in the
step's report and fails the step, exit 2. The replay's exit 2 fails the step always. Its
exit 1 fails it only once `ANALYSIS_REPLAY_DIFFERENCES` is `gate` (T050).

## Corpus layout

```text
corpus/
├── cases/<family>/<id>.json      # Corpus case (data-model.md)
├── examples.sha256               # the site examples the cases read, pinned
├── inputs/
│   ├── identifiers/<species>.txt # identifier snapshots, generate.ts's --data
│   ├── synthetic/                # generate.ts's sets, committed
│   ├── import/                   # result JSON to import (from a recorded result)
│   └── form/                     # multipart bodies, each wrapping one input whole
└── golden/<release>.tsv          # golden rows per release
```

## Rules

The rules are research R2's table, implemented one function each. Each function has a
spec that sees it fail with the rule removed:

- a pathway dropped;
- a count changed by one;
- a ratio changed by one ulp;
- a p-value multiplied by 1 + 1e-9;
- an FDR moved across 0.05;
- a tie group with a different member;
- `llp` against the rule;
- a CSV row missing;
- a status changed;
- a content type changed.

**The defect mutants.** The harness is also seen failing against each of research R4's
defects (a) to (d) and the direct tail, reintroduced into a build of the fixed Java
(T010–T015 each record this). Defect (e), the pool's lock, changes no answer that
comparing answers can see: it is shown by T014's test and by the bench at 8 at once.

## How the scripts are checked

`tools/analysis-gateway/replay` joins `tools/load.spec.ts`'s `SERVICES` as a directory
of its own, so each script there is loaded under Node. The command-line scripts that do
their work when loaded (`bench`) join `RUN_ON_LOAD`; `compare`, `golden`, `replay`,
`fixture-server`, `generate` and `dump-cases` run only when started (`isEntry`), so their specs import
them and they are loaded like modules. Each is a `knip.json` entry, so the dead-code
check reads them.

## What it never does

- It sends no request to any host but `--a`, `--b` and the fixture server.
- It runs no ReactomeGSA analysis.
- It writes no answer bodies and no real users' tokens into a report.
