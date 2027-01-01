# Data model: The AnalysisService, decided by measurement

The entities of [spec.md](spec.md), with their fields and rules. The flat data file's byte
layout is in [contracts/data-file.md](contracts/data-file.md). The harness's file formats
are in [contracts/replay-harness.md](contracts/replay-harness.md).

## Corpus case

One request, or one submission and its follow-ups. It is stored as JSON in
`tools/analysis-gateway/replay/corpus/`.

| Field       | Rule                                                                                                                                                                                                                                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`        | Unique, stable, kebab-case (`demo-projection-interactors`)                                                                                                                                                                                                                                                  |
| `family`    | One of `identifiers`, `identifier`, `mapping`, `import`, `species`, `token`, `download`, `database`, `report`                                                                                                                                                                                               |
| `submit`    | Method, path with query, headers, and the body as `bodyFile` (a corpus input) or inline text                                                                                                                                                                                                                |
| `followUps` | Requests sent after the submission, in order: `{token}` filled with each side's own token, or none (the same input again, for its token back)                                                                                                                                                               |
| `expect`    | Status, content type, and optionally `error: true`                                                                                                                                                                                                                                                          |
| `exercises` | Tags: `projection`, `interactors`, `expression`, `species-comparison`, `filter:<name>`, `format:<name>`, `isoform`, `multi-route`, `empty`, `error`                                                                                                                                                         |
| `species`   | For synthetic sets: the species they were drawn from                                                                                                                                                                                                                                                        |
| `fixedOnly` | Absent, or `true`: the case needs the fixed Java's fetch rules to be answered at all (`url-no-answer`: today's Java waits forever on a URL that never answers; FR-025's 504 is the fix). Not sent with `--expect information`, and listed; run as any other in a gated run. Only `url-no-answer` carries it |
| `golden`    | Absent, or `imported` (an `import` case submitted to `/import/` only): an imported result, whose statistics are the file's, not judged against golden (research R2)                                                                                                                                         |

**Rules.**

- No case targets a host other than the services under test and the fixture server.
- No case is a ReactomeGSA analysis. ReactomeGSA's four operations
  (`POST /identifiers/projection`, `POST /mapping/projection`,
  `GET /download/{token}/result.json`, `POST /import/form`) appear only as synthetic
  requests of the same shape, made from synthetic data.
- A synthetic set is made by `generate.ts` from the release's data, with a fixed seed. The
  set is committed, so a replay never depends on regenerating it.
- The corpus as a whole covers every operation in [contracts/operations.md](contracts/operations.md).
  A test fails when any operation has no case.
- A case whose answers carry statistics downloads its `result.json` and
  `entities/found/TOTAL`, what the replay derives its golden rows from, unless it is
  `golden: imported`. A spec runs the whole corpus against golden built from its own
  rows, and fails on a case golden holds no row for.

## Golden row

Per analysis case, pathway and resource. Stored in
`tools/analysis-gateway/replay/corpus/golden/<release>.tsv`.

| Field                      | Rule                                                                                                      |
| -------------------------- | --------------------------------------------------------------------------------------------------------- |
| `case`, `stId`, `resource` | The key. `resource` is `TOTAL`, `TOTAL-importable` (the importable-only list) or a main resource          |
| `n`                        | Sample size, from the exporter's `dump` (research R3), cross-checked by the derivation from the answers   |
| `p_hex`                    | The ratio as an exact hexadecimal double, from `dump`; each answer's ratio must equal it exactly          |
| `k`                        | Found count (entities and interactors where interactors are on), from `dump`; each answer's must equal it |
| `pValue`, `fdr`            | 26 significant digits from 80-digit arithmetic                                                            |
| `note`                     | Empty, or `underflow` when below 1e-300                                                                   |

**Rules.** FDR is BH over one entry per pathway within each (case, resource, species'
hierarchy) group, the hierarchy the stable id's species code (research R3). The
R cross-check passes, at 1e-12 relative, before a file is committed. Golden is keyed by
case, and judges a follow-up's answer for its shape (research R2, "Golden and
follow-ups"): a subset answer on the rows it holds, an `importableOnly` answer's `TOTAL`
against `TOTAL-importable`. No key appears twice, and none is empty. Every row comes from
T007's `dump` of the release (research R3, amended 25 Dec 2026), `TOTAL-importable` among
them: no answer gives that list's n.

## Comparison report

One per run, written as Markdown and JSON.

| Field          | Rule                                                                                                                                                                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run`          | Date, both base URLs (redacted to names), release, both `/health` answers, the golden, routes and dump files by name, the tolerance, and the cases `--except` left out                                                                       |
| `cases[]`      | Per case: verdict (`pass`, `differ`, `nothing compared`, `error`), each exact field that differs with pathway ids, and `notJudged`: what golden, though given, did not judge and why (an imported case), listed and not a failure on its own |
| `floats`       | Per case and field: count, share bit-equal between sides, share within 1e-12, max relative to golden and between sides                                                                                                                       |
| `crossings`    | Every pathway on a different side of 0.05: against golden (fails) and between sides (reported)                                                                                                                                               |
| `ties`, `llp`  | Tie groups whose order differs (information); `llp` against the rule                                                                                                                                                                         |
| `expect`       | What the corpus's `expect` values found: a gate, or with `--expect information` (two unfixed Javas) reported only                                                                                                                            |
| `fixedOnly`    | With `--expect information`, the cases marked `fixedOnly`, by name: not sent, neither compared nor passed                                                                                                                                    |
| `rows`         | rows.tsv: how many rows, the resources not derived, and with `--dump` the cross-check's counts (rows agreeing, not derivable by reason)                                                                                                      |
| `goldenJudged` | How many p-values and FDRs golden judged over the run: with golden given, none exits 2, as nothing compared does                                                                                                                             |
| `exit`         | 0, 1 or 2, as `parity.ts` (usage, 3, writes no report)                                                                                                                                                                                       |

**Rules.** No answer bodies and no real users' tokens. Identifiers appear only where they
come from the corpus's own inputs.

## Compact data file

One per release, written by `deploy/analysis-export`, read by the Node service.

| Part         | Content                                                                                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header       | Magic, format version, release number, analysis-core version that wrote `analysis.bin`, section table, SHA-256 of the sections                                                  |
| Identifiers  | Sorted upper-cased keys (UTF-8), each to (resource, entity) pairs; isoform keys kept as Java holds them                                                                         |
| Entity nodes | Species, main identifier (resource and id), projection to every species (pairs), and per pathway the reactions                                                                  |
| Interactors  | Interactor keys to interactor rows (resource, interactor); each interactor its accession and, per pathway, the (resource, identifier) pairs it interacts with and the reactions |
| Pathways     | Per species: stable id, database id, name, flags (`inDisease`, `llp` any route, multi-route), totals and ratios per resource, ancestor closure over every route                 |
| Species      | Database id, name, taxonomy, for species comparison and the token's species filters                                                                                             |
| Resources    | The main resources in their order (Java's), then every other resource a key names                                                                                               |

**Rules.**

- Every multi-route pathway's routes carry equal counters. The exporter checks it and
  refuses to write the file otherwise.
- The Node service refuses a file whose version it does not know, whose release is not
  the configured one, or whose checksum fails.

## Stored result

One analysis under one token, in each service's own folder.

| Field                    | Rule                                                                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Token                    | analysis-core's `Tokenizer` format (a name, encoded), readable by content-node's `analysis-token.ts`                                |
| Summary                  | Type (`OVERREPRESENTATION`, `EXPRESSION`, `SPECIES_COMPARISON`), species, projection, interactors, release, expression column names |
| `projectTo`              | After Release100 (T051a): the projection's target species' database id, absent for human. Not `species`, a species comparison's     |
| Per pathway and resource | Counts, ratios, p-value, FDR; expression averages made once when stored, from what was found and the values (T037a)                 |
| Found                    | Per pathway: submitted identifier → main identifiers (and interactors), reactions                                                   |
| Not found                | The submitted identifiers not found, in input order                                                                                 |
| Values                   | Each submitted identifier's expression values, in input order (T037a)                                                               |

**Lifecycle.** Written once, when the analysis finishes. An identical input (the same
text, by its MD5, the same projection target, and the same interactors setting) gets the
same token back while the result is held. Read by the token and download operations, and
by pdf-export, the render service and content-node through them. Removed when the results
folder passes its size bound, least recently used first; each service starts Release100
with an empty folder. A token dated within the last 7 days whose result is gone is 410;
any other unknown token is 404; one that cannot be decoded is 400.

**The Node service's stored form** (`tools/analysis-node/stored-result.ts`, T033b) is
JSON carrying its own format and the release it was analysed on, and the projection's
target as a database id (48887 for human, null when not projected; the answered summary
leaves it out for human, T051a). Its key (results.ts) is kept in the file's name, so a
held result outlives a restart. The identifiers operations do not answer a held result
they cannot read, of another format or of another release: they discard it and analyse
the input again under a new token (declared). What the token and download operations
(T034, T035, T041) answer for a token whose result is of another release is theirs to
decide (T034).

## Decision record

`specs/040-analysis-service/decision.md`:

- C1 and C2 for the Node service and the fixed Java, against golden;
- C3–C6 for the Node service and today's Java, each against its threshold (research R9),
  with each instrument;
- the fixed Java's information-only latency run against today's Java;
- C7–C9, as information;
- the cutoff outcome, and the rule's recommendation;
- the owner's decision, its date and reasons;
- what happens to biomodels-mapper, the builder and the losing implementation (research
  R8, R11).
