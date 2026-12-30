# Quickstart: The AnalysisService, decided by measurement

How to check each story once it is built. Commands assume the repository root and
Node 24 on `PATH`. Servers are named by role, never by host.

## Story 1: the harness

```bash
# Unit specs: each rule seen failing with the rule removed
npx vitest run tools/analysis-gateway/replay

# The release's dump of the corpus's cases (T007, deploy/analysis-export, no network):
# what dump reads, then analysis-core's own n, p and k, the routes and nothing else
node tools/analysis-gateway/replay/dump-cases.ts --out out/cases
docker run --rm --network none -v <analysis.bin>:/data/analysis.bin:ro -v "$PWD/out/cases":/in:ro \
  -v "$PWD/out/dump":/out analysis-export --data /data/analysis.bin --out /out --cases /in/cases.tsv --routes
mv out/dump/routes.tsv out/routes.tsv

# Golden for a release, cross-checked with R (no network), from the dump's rows
# (research R3): golden.ts --from reads stats.tsv's columns by name, and --routes holds
# each pathway to its own species' hierarchy
node tools/analysis-gateway/replay/golden.ts --from out/dump/stats.tsv --routes out/routes.tsv --out tools/analysis-gateway/replay/corpus/golden/99.tsv --check-with-r

# Today's Java against itself on the same data: passes, with tie order, llp and the corpus's
# expect values (the fixed Java's) reported as information, the fixed rules' cases left out
# (the eight cases T008 lists, --except once for each)
node tools/analysis-gateway/replay/replay.ts --a http://127.0.0.1:<java-a> --b http://127.0.0.1:<java-b> --routes out/routes.tsv --dump out/dump --llp information --expect information \
  --except token-undecodable --except url-allowlist-empty --except url-host-404 \
  --except url-host-500 --except url-no-answer --except mapping-url-host-404 \
  --except import-url-host-500 --except identifier-wrong-resource --out out/self
```

**Expected.**

- The self run exits 0.
- The same run with `--golden`, and without `--expect information` (a gated run judges
  the expect values), exits 1: today's FDRs (#1492) and Colt's small p-values
  fail. The report counts both, and that is the #1492 effect (SC-002).

## Story 2: the fixed Java

In reactome/analysis-core, each fix's pull request:

```bash
mvn -q test    # the fix's test passes
git stash push -- src/main && mvn -q test && git stash pop   # ...and fails without the fix (recorded in the pull request)
```

In this repository, on beta's candidate slot, with the fixed image (`deploy/analysis`):

```bash
node tools/analysis-gateway/replay/replay.ts --a http://127.0.0.1:<fixed-java> --b http://127.0.0.1:<current-java> \
  --golden tools/analysis-gateway/replay/corpus/golden/<release>.tsv --routes out/routes.tsv --dump out/dump --out out/fixed
```

**Expected.**

- A against golden passes, with no 0.05 crossings.
- A against B differs only in the declared differences, with their counts.
- `bench.ts --clients 8 --rounds 100 --distinct` against the fixed Java gives no
  failure, every input distinct so each is computed (SC-003).

## Story 3: the Node service

```bash
# The data file for a release (once per release; about a minute; needs about 3 GiB)
docker run --rm --network none -v <release data, read-only>:/in:ro -v <out>:/out <analysis-export image> flat /in/analysis_v<release>.bin /out/

# The service, behind its own gateway on the candidate slot
docker compose -p analysis-candidate --profile analysis-candidate up -d analysis-node analysis-node-gateway   # its own project, from a v100 checkout

# Parity, every operation
node tools/analysis-gateway/replay/replay.ts --a http://127.0.0.1:<node> --b http://127.0.0.1:<fixed-java> \
  --golden tools/analysis-gateway/replay/corpus/golden/<release>.tsv --routes out/routes.tsv --dump out/dump --out out/node
```

**Expected.**

- `/health` is ready, with the release and the data file's checksum.
- The replay exits 0, with every operation's cases compared (the coverage test fails on
  any operation without a case).
- A report through pdf-export for a Node token is made.

## Story 4: the decision rule

```bash
node tools/analysis-gateway/replay/bench.ts --gateway http://127.0.0.1:<gateway> --direct http://127.0.0.1:<service> --container <name> \
  --inputs demo,microarray,tissue,species-comparison,expression --clients 1,4,8 --out out/bench-<service>
```

Run it against the Node service and against today's Java (T005a's image, as production
runs it), each behind its own gateway in the slot, alternating, in the same window, five
runs each, each from a fresh container after a 60 s idle settle. Run it once against the
fixed Java too, for information only: it ships at today's speed, and this shows it.

**Expected.**

- C1 and C2 in `decision.md` have the Node service's and the fixed Java's results against
  golden; C3–C6 have the Node service's and today's Java's values, each against its
  threshold (research R9), and name their instrument. The fixed Java's information-only
  run is reported beside today's Java's.
- The write-up states the rule's recommendation, and the owner's decision is recorded
  with its date and reasons (T049).
- If the Node service did not pass C1 and C2 by 12 Feb 2027, that is recorded and the
  fixed Java is applied on `v100` with no decision needed (T050).
