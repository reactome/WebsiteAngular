# Contract: the flat analysis data file

Written by `deploy/analysis-export` (`flat` mode) from a release's `analysis.bin`, using
analysis-core's own classes. It is read by the Node service into one `SharedArrayBuffer`.
The name is `analysis_v<release>.flat`, kept beside `analysis_v<release>.bin`.

## Layout

All integers are little-endian. Every section starts on an 8-byte boundary.

| Offset | Size | Content                                          |
| ------ | ---- | ------------------------------------------------ |
| 0      | 8    | Magic `RANLYS01` (ASCII)                         |
| 8      | 4    | Format version (u32); this contract is version 1 |
| 12     | 4    | Length L of the header JSON (u32)                |
| 16     | L    | Header JSON (UTF-8), described below             |
| …      | …    | Sections, in the order the header lists them     |

The header JSON, followed by spaces so that the sections start on an 8-byte boundary:

```json
{
  "release": 100,
  "analysisCore": "<analysis-core commit the exporter read analysis.bin with>",
  "written": "<ISO 8601 time>",
  "sha256": "<hex digest of every byte after the header, in order>",
  "sections": [{ "name": "resources.name", "type": "u32", "offset": 0, "length": 0 }]
}
```

`type` is one of `u8`, `i32`, `u32`, `f64`. `offset` is in bytes, counted from the end of the
header, and `length` is in elements. The bytes between sections are zeros, and the digest
covers them.

The digest covers the sections, not the header, so the section table is held to the one layout
the exporter writes (chosen in the review of #1539 over digesting the header too, which would
need the source to know where the header's digest lies): every section of this version, once,
in the order below; the first at offset 0, each next one at the following 8-byte boundary after
the one before ends; the last ending at the file's end. A table naming a section elsewhere, or
of another length that still fits, is refused, or caught by the checks that its columns and
lists fit together. `analysisCore` is the commit the exporter's image was built at, which
`image.spec.ts` holds to the one that wrote `analysis.bin` (`analysis.bin` names no version of
its own).

## Sections

As built for version 1 (T027, 26 Dec 2026), in the order written. Every table is written in a
sorted order, so two runs on one `analysis.bin` write the same sections and the same digest
(measured on release 99). An index is a row of another table, counted from 0.

- **Lists.** A variable-length list is two `u32` sections: `<name>.offsets`, one more than the
  rows, each an index into `<name>.values`, from 0 to its length. A list of pairs holds two
  values per pair, and its offsets fall on a pair's start.
- **Resources.** `resources.name` (string index) and `resources.kind` (`u8`: 0 other, 1 main,
  2 auxiliary main). The main resources come first, in analysis-core's order
  (`ResourceFactory.MAIN`, then `AUX`), all of them; then every other resource a key names, by
  name.
- **Species.** `species.dbId` (`f64`), `species.name` and `species.taxId` (string indices): each
  species with a hierarchy or an entity, by database id. An answer that needs Java's order of
  them takes it from `JavaHashMap`, not from this table.
- **Pathways**, one row per pathway, by database id, whatever its routes.
  - `pathways.species` (species index), `pathways.dbId` (`f64`, exact for database ids),
    `pathways.stId` and `pathways.name` (string indices).
  - `pathways.flags` (`u8`): bit 0 `inDisease`, bit 1 `llp` on any route, bit 2 multi-route.
  - The counters as analysis-core loaded them, per counter slot: `TOTAL`, the importable-only
    `TOTAL`, then each main resource in `resources` order (so 2 + the main resources slots).
    - `pathways.totals` (`u32`), four per slot: the entities, interactors,
      entities-and-interactors and reactions totals.
    - `pathways.ratios` (`f64`), three per slot: the entities, interactors and reactions
      ratios, copied bit for bit.
    - `pathways.present` (`u8`), one per slot: bit 0 the counter exists (always for the two
      `TOTAL` slots; for a resource, when the pathway counts it), bits 1–3 the entities,
      interactors and reactions ratio is not null. A null ratio is written as 0.
  - `pathways.ancestors`, a list: every ancestor over every route, by index, once each.
- **Reactions.** `reactions.dbId` (`f64`) and `reactions.stId` (string index): every reaction an
  entity or an interactor names, by database id.
- **Entities**, one row per entity node, by resource name, identifier, species and
  modifications. The modifications are not written (no answer shows them), so two rows can
  differ only in them and look identical here, each with its own projection and pathways. A
  reader dedupes what it finds by `(resource, mainId)`, as Java's sets of main identifiers do.
  - `entities.species` (`i32`, -1 for none, a small molecule's), `entities.resource` (resource
    index, a main resource) and `entities.mainId` (string index).
  - `entities.projection`, a list of `(species, entity)` pairs: its projection to every species
    it has one in, from `inferredFrom` and `inferredTo` as `EntityNode.getProjection` reads them,
    by species. Not its own species, which a reader takes as itself. An entity with no species
    (-1) projects to itself for every species, as `getProjection` returns a small molecule
    itself, and has no pairs.
  - `entities.pathways`, a list of pathway indices, one row per pathway it is in, and
    `entities.reactions`, a list per such row (its rows are `entities.pathways.values`'s
    entries): the reactions in that pathway.
- **Identifiers.**
  - `identifiers.keys`: the upper-cased keys in UTF-8, joined, sorted by their bytes, so a reader
    can binary-search them; `identifiers.keyOffsets` (`u32`, one more than the keys) into them.
  - `identifiers.entities`, a list of `(resource, entity)` pairs per key: the resource is the
    key's own (an HGNC name, say), which analysis-core reports with each identifier found.
- **Interactors.**
  - `interactors.keys` and `interactors.keyOffsets`, as the identifiers'.
  - `interactors.entities`, a list of `(resource, interactor)` pairs per key.
  - `interactors.accession` (string index), one row per interactor, numbered as first met with
    the keys in order.
  - `interactors.pathways`, a list of pathway indices per interactor; and per such row,
    `interactors.with`, a list of `(resource, identifier)` pairs (string indices: the main
    identifiers it interacts with there), and `interactors.reactions`, a list of reaction
    indices.
- **Strings.** `strings.offsets` and `strings.values` (`u8`): one UTF-8 table, each string once.

**Measured** on release 99 (research R7): 138,505,328 bytes, 43 sections; identifiers 95 MiB,
pathways 12.0, entities 11.4 (186,035 projection pairs, 1.4 MiB), interactors 9.3, strings 3.1,
reactions 1.1: 132 MiB in all.

## Checks

- **The exporter** refuses to write (exit 1, no file) if:
  - a multi-route pathway's routes carry different counters, or differ in species, stable id,
    name or `inDisease`;
  - a pathway's ancestor, or a pathway an interactor is in, has no place in the hierarchies
    (analysis-core looks the interactor's up with no check, so an analysis that met it would
    fail), or an interactor names no main identifier there;
  - an entity a key, or a projection, names is not among the loaded entities, or one reaction
    has two stable ids.

  It does not compare counts written with counts loaded: each table is written from the loaded
  data in one pass, so such a count would count the same loop twice and could not fail (the
  review of #1539 removed the four it had). The reader's checks hold the written lists' counts
  together.

  It skips, counts and reports: an entity's pathway with no place in the hierarchies (Java skips
  these); an orthologue keyed by no species (a small molecule's: `getProjection` is never asked
  for one). It writes, counts and reports an entity's pathway in another species' hierarchy, which
  Java analyses. The file is written beside under another name, then moved into place.

- **The reader** (`tools/analysis-node/core/data.ts`) refuses to start if:
  - the magic or version is unknown;
  - `release` differs from the service's configured release;
  - the checksum fails;
  - its header is not UTF-8, not JSON, or not this header (a release or offset that is not a
    count);
  - the section table is not the exporter's layout (above): a section missing, unknown, twice,
    out of order, of another type, elsewhere than where the one before ends, past the file's
    end, off an 8-byte boundary, or the last ending before the file does;
  - the sections do not fit together: a table's columns of different lengths; a resource's
    kind not 0, 1 or 2, or a main resource after the others; a list with no offsets at all, or
    not one more than its rows, or not running in order from 0 to its values' length, or
    splitting a pair. Indices inside sections are not checked.

  It says which, and `/health` is never ready on a refused file. The digest is taken by
  the reader's source while it reads the bytes, before they reach shared memory, since
  Web Crypto refuses a view on a `SharedArrayBuffer` (research R6).

- **For the next version** (the review of #1547, 30 Dec 2026): the header does not carry
  analysis.bin's `DatabaseInfo` name or the graph's checksum, so the Node service answers
  `/database/name` from a setting, `e2e/release/database-agreement.spec.ts`'s name
  comparison checks configuration rather than data against it, and `/database/info` is
  not answered (a declared difference). A header `database` with both is a candidate for
  the next version.

- **A version change** of this contract is a pull request that changes the exporter and
  the reader together, with a fixture file written by the exporter and read by the
  reader's spec: `deploy/analysis-export/src/test/resources/fixture.flat` (6,319 bytes),
  which `FlatTest` holds to what the exporter writes, byte for byte, and
  `tools/analysis-node`'s specs read.
