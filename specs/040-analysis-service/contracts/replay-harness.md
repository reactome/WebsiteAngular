# Contract: the replay harness

`tools/analysis-gateway/replay/`. Run with plain Node 24 (type stripping), using Node's
own modules only.

## Commands

```text
node tools/analysis-gateway/replay/replay.ts \
  --a URL --b URL [--corpus DIR] [--only CASE...] [--family NAME...] \
  [--golden FILE] [--tolerance 1e-10] [--out DIR] [--redact] [--timeout MS]
```

- `--a` is the service under test and `--b` the other side. With `--golden`, A and B are
  each compared with golden as well as with each other.
- Each submission goes to both sides. Each side's follow-ups use its own token. Sides
  run one after the other, never interleaved, so that one side's load does not touch the
  other's timings.
- `--out` gets `report.md` and `report.json` ([data-model.md](../data-model.md),
  "Comparison report"), and `rows.tsv`: each pathway's `case`, `stId`, `resource`, `n`,
  `p_hex` and `k`, derived from the answers as research R3 says and checked against the
  exporter's `dump` (T007). It is what `golden.ts --from` reads.
- The exit codes: 0 pass; 1 differences; 2 errors, or nothing compared; 3 usage.

```text
node tools/analysis-gateway/replay/compare.ts A.json|A.csv B.json|B.csv|golden.tsv \
  [--case ID] [--tolerance 1e-10] [--resource TOTAL] [--subset] [--importable-only]
```

This compares one pair of saved answers by the same rules. It is used by the unit specs
and for one-off checks.

- A JSON answer may be gzipped (`result.json.gz`). A CSV is compared with a CSV or with
  golden; `--resource` names the resource it was downloaded for.
- **Golden and follow-ups** (research R2): golden is keyed by case, so a follow-up's
  answer is judged for its shape. A subset answer (a page, a `pValue` filter, one
  `resource`) is judged only on the rows it holds, and golden's other rows are not
  reported; a full answer reports every golden row it lacks. An `importableOnly`
  follow-up's `TOTAL` is judged against golden's `TOTAL-importable` list. Against golden,
  `--subset` and `--importable-only` say which; between two answers they are usage.
- The exit codes are the replay's: differences first. A flag that takes a value given
  none is usage (3), and the golden line names the tolerance used.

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
node tools/analysis-gateway/replay/generate.ts --data FLAT_OR_DUMP --species ID --seed N --size K --out corpus/inputs/
```

This makes a synthetic identifier set from a release's identifiers. It is
deterministic.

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
report requests.

## Corpus layout

```text
corpus/
├── cases/<family>/<id>.json      # Corpus case (data-model.md)
├── inputs/                       # identifier lists, expression tables, import JSON (recorded), synthetic sets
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
their work when loaded (`replay`, `generate`, `bench`, `fixture-server`) join
`RUN_ON_LOAD`; `compare` and `golden` run only when started (`isEntry`), so they are
loaded like modules. Each is a `knip.json` entry, so the dead-code check reads them.

## What it never does

- It sends no request to any host but `--a`, `--b` and the fixture server.
- It runs no ReactomeGSA analysis.
- It writes no answer bodies and no real users' tokens into a report.
