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

The header JSON:

```json
{
  "release": 100,
  "analysisCore": "<version that wrote analysis.bin>",
  "written": "<ISO 8601 time>",
  "sha256": "<hex digest of every byte after the header, in order>",
  "sections": [{ "name": "identifiers.keys", "type": "u8", "offset": 0, "length": 0 }]
}
```

`type` is one of `u8`, `i32`, `u32`, `f64`. `offset` is counted from the end of the header,
and `length` is in elements.

## Sections

These are grouped as in [data-model.md](../data-model.md), "Compact data file". A
variable-length list is two sections: `<name>.offsets` (`u32`, one more than the rows) and
`<name>.values`.

- **Identifiers.**
  - `identifiers.keys`: sorted upper-cased UTF-8 keys, joined.
  - `identifiers.keyOffsets`.
  - `identifiers.entities`, a list of entity node indices per key.
- **Entity nodes.**
  - `entities.species` and `entities.resource`.
  - `entities.mainId`, an index into the string table.
  - `entities.projection`, a list of `(species, entity)` pairs per entity: its
    projection to every species it has one in, from analysis-core's `inferredFrom` and
    `inferredTo`, as `EntityNode.getProjection` reads them. Widened from human only on
    23 Dec 2026, so that `projectTo` (research R8) needs no second change of format; the
    file's size is measured again with it (T027).
  - `entities.pathways`, a list of `(pathway, reactions list)` pairs.
- **Interactors.**
  - `interactors.keys` and `interactors.keyOffsets`.
  - `interactors.entities`, a list per key.
  - `interactors.resource`.
- **Pathways.**
  - `pathways.species`, `pathways.dbId` (`f64`, exact for database ids), `pathways.stId`
    and `pathways.name`, the last two as string table indices.
  - `pathways.flags`: bit 0 `inDisease`, bit 1 `llp` on any route, bit 2 multi-route.
  - `pathways.totals`: per resource, the entities and reactions totals.
  - `pathways.ratios` (`f64`): per resource, copied bit for bit from the loaded counters.
  - `pathways.ancestors`, a list over every route.
- **Species and resources:** tables in Java's order.
- **Strings:** one UTF-8 string table with offsets.

## Checks

- **The exporter** refuses to write if:
  - a multi-route pathway's routes carry different counters;
  - an entity points at a pathway not in its species' hierarchy (Java skips these; they
    are counted and reported, not written);
  - any count differs from the loaded data's.
- **The reader** refuses to start if:
  - the magic or version is unknown;
  - `release` differs from the service's configured release;
  - the checksum fails.

  It says which, and `/health` is never ready on a refused file. The digest is taken by
  the reader's source while it reads the bytes, before they reach shared memory, since
  Web Crypto refuses a view on a `SharedArrayBuffer` (research R6).

- **A version change** of this contract is a pull request that changes the exporter and
  the reader together, with a fixture file written by the exporter and read by the
  reader's spec.
