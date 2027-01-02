# Contract: the AnalysisService's operations

The 39 operations of the AnalysisService's published OpenAPI description, as served on
23 Dec 2026. Every path is under `/AnalysisService` and takes a trailing slash, as Spring
does.

The Node service answers each one with the same status, content type and structured body
as the fixed Java, except for the declared differences. "Task" names the
[tasks.md](../tasks.md) task that ports it.

| #   | Method | Path                                                         | Family      | Task  |
| --- | ------ | ------------------------------------------------------------ | ----------- | ----- |
| 1   | GET    | `/database/name`                                             | database    | T029  |
| 2   | GET    | `/database/version`                                          | database    | T029  |
| 3   | GET    | `/identifier/{id}`                                           | identifier  | T033  |
| 4   | GET    | `/identifier/{id}/projection`                                | identifier  | T033  |
| 5   | POST   | `/identifiers/`                                              | identifiers | T033  |
| 6   | POST   | `/identifiers/projection`                                    | identifiers | T033  |
| 7   | POST   | `/identifiers/form`                                          | identifiers | T033  |
| 8   | POST   | `/identifiers/form/projection`                               | identifiers | T033  |
| 9   | POST   | `/identifiers/url`                                           | identifiers | T040  |
| 10  | POST   | `/identifiers/url/projection`                                | identifiers | T040  |
| 11  | POST   | `/mapping/`                                                  | mapping     | T031  |
| 12  | POST   | `/mapping/projection`                                        | mapping     | T031  |
| 13  | POST   | `/mapping/form`                                              | mapping     | T031  |
| 14  | POST   | `/mapping/form/projection`                                   | mapping     | T031  |
| 15  | POST   | `/mapping/url`                                               | mapping     | T040  |
| 16  | POST   | `/mapping/url/projection`                                    | mapping     | T040  |
| 17  | POST   | `/import/`                                                   | import      | T039b |
| 18  | POST   | `/import/form`                                               | import      | T039c |
| 19  | POST   | `/import/url`                                                | import      | T040  |
| 20  | GET    | `/species/homoSapiens/{species}`                             | species     | T038  |
| 21  | GET    | `/token/{token}`                                             | token       | T034  |
| 22  | GET    | `/token/{token}/filter/species/{species}`                    | token       | T034  |
| 23  | POST   | `/token/{token}/filter/pathways`                             | token       | T034  |
| 24  | GET    | `/token/{token}/resources`                                   | token       | T034  |
| 25  | GET    | `/token/{token}/notFound`                                    | token       | T034  |
| 26  | GET    | `/token/{token}/page/{pathway}`                              | token       | T034  |
| 27  | GET    | `/token/{token}/pathways/binned`                             | token       | T034  |
| 28  | POST   | `/token/{token}/found/all`                                   | token       | T035  |
| 29  | GET    | `/token/{token}/found/all/{pathway}`                         | token       | T035  |
| 30  | GET    | `/token/{token}/found/entities/{pathway}`                    | token       | T035  |
| 31  | GET    | `/token/{token}/found/interactors/{pathway}`                 | token       | T036  |
| 32  | GET    | `/token/{token}/reactions/{pathway}`                         | token       | T035  |
| 33  | POST   | `/token/{token}/reactions/pathways`                          | token       | T035  |
| 34  | GET    | `/download/{token}/pathways/{resource}/{filename}.csv`       | download    | T041  |
| 35  | GET    | `/download/{token}/entities/found/{resource}/{filename}.csv` | download    | T041  |
| 36  | GET    | `/download/{token}/entities/notfound/{filename}.csv`         | download    | T041  |
| 37  | GET    | `/download/{token}/result.json`                              | download    | T041  |
| 38  | GET    | `/download/{token}/result.json.gz`                           | download    | T041  |
| 39  | GET    | `/report/{token}/{species}/{filename}.pdf`                   | report      | T044  |

## Notes

- **The database operations (1, 2)**, as Java's `DatabaseController` answers them from
  analysis.bin's `DatabaseInfo` (T029): `text/plain;charset=UTF-8`, the text alone, no
  newline. The version is the release, the data file header's `release` (the exporter
  writes `DatabaseInfo`'s version there). The name is the graph's DBInfo name, which the
  header does not carry: the setting `ANALYSIS_DATABASE_NAME`, `reactome` by default, the
  name Java's own test of the operation expects. A next format version could carry it in
  the header. An Accept that takes no `text/plain` is Spring's 406, before anything else;
  its body is Spring Boot's error JSON when the Accept takes JSON, and nothing otherwise
  (an image's Accept, the corpus's `database-not-acceptable`), as content-node measured on
  the ContentService. The 406's body on the AnalysisService is not yet measured (T043).
  Java's hidden `GET /database/info` (`@Hidden`, not among the 39) answers the graph's
  DBInfo name, version and checksum as JSON; the data file holds neither the name nor the
  checksum, so the Node service does not answer it (Spring's 404), a declared difference
  (`documentation/declared-differences.md`, "AnalysisService: the Node service"). Nothing
  in the site or the description reads it.
- **Readiness and `/health`** (T029, FR-028). `/health` answers JSON: `ready`, and the
  served file's `release`, `formatVersion` and `checksum` (its header's `sha256`), 200
  when ready. Not ready (loading, or the file refused by any check in
  [data-file.md](data-file.md), unreadable, or no file or release configured; the results
  folder, `ANALYSIS_RESULTS_FOLDER`, not set or not opened; or the analysis workers not
  started, or none left), it is 503, the file's fields null, with `problem` (the refusal:
  `magic`, `version`, `release`, `checksum`, `layout`, or `unreadable`, `settings`,
  `loading`, `results`, `pool`) and `message` (T033b). The process
  stays up rather than restart into the same refusal. Until ready, every operation answers
  503 in Java's error envelope (`AnalysisError`, the message saying why) with
  `Retry-After: 10`, after Spring's 406 for an Accept it refuses. Not ready, what reaches
  no operation is answered as when ready, not 503: an `OPTIONS` of an operation's path is
  200 with `Allow`, another method 405, and a path no operation matches 404. A setting
  given a value it cannot take (`ANALYSIS_RELEASE`, `ANALYSIS_NODE_PORT` or
  `ANALYSIS_RESULTS_BOUND` not decimal digits, or the port out of range) is `settings`, never a default taken quietly; with a
  bad port the service listens on 4385 to say so. Java has no such state (Tomcat serves
  nothing until analysis.bin is loaded); the difference joins T043's rows.
- **What reaches no controller** (T029): a path no operation matches is Spring Boot's 404
  (`AnalysisSpringError`); another method on an operation's path is its 405, with `Allow`;
  every answer carries `Access-Control-Allow-Origin: *`, and a preflight Java's CorsFilter
  headers. The service's own fault is Java's 500 (`AnalysisError`, its help-desk
  message). Spring's Whitelabel HTML page for a browser's Accept is not copied (T043).

- **The mapping operations (11–14)** (T031), as MappingController and analysis-core's
  `IdentifiersMapping` answer them, from `core/mapping.ts`:
  - Each identifier is looked up by its upper-cased key exactly (`IdentifiersMap.get(String)`):
    no UniProt isoforms are added, which only the analyses do (`get(AnalysisIdentifier)`,
    `core/mapping.ts`'s `isoformKeys`, T033). The `projection` routes project to human
    (48887); `importableOnly` keeps entities of `ResourceFactory.MAIN`'s resources, judged
    by the entity's own; `interactors` adds each interactor of the identifier's interactor
    key, with that key's resource (`INTACT` among them) and everything it interacts with.
  - The order is Java's hash sets' and maps', simulated with every element's Java
    hashCode. Two elements in one bucket keep the order they were added in, which comes
    from how analysis.bin was built and is not in the data file; there the file's order
    is taken (tasks.md, T031's record, B-L1).
  - Errors in Spring's order: a body past 50 MB (413, as the body is read, before
    anything else), an upload commons-fileupload refuses (400, Spring's
    MultipartException message), a Content-Type the mapping does not consume or Spring
    cannot parse (Spring's 415, before the Accept's 406), a body or `file` part missing
    and a flag Spring cannot read as a Boolean (Spring's 400), a file Apache Tika does
    not call text, an empty one among them (415, no message), the parser's errors (400,
    T030).
  - Read through `tools/java-compat` as content-node reads the ContentService's (T032a):
    the Content-Type as `MediaType.parseMediaType` reads it, its charset the last
    parameter spelt exactly `charset`; the flags from the query as Tomcat parses it and
    through Spring's converter, then its editor; an upload as commons-fileupload 1.4 and
    CommonsMultipartResolver read it (`multipart.ts`); the file through Tika 2.0.0's
    DefaultDetector (`tika-sniff.ts`), taken where it names `text/plain`
    (`AnalysisHelper.isAcceptedContentType`).
  - Declared (`documentation/declared-differences.md`, "AnalysisService: the Node
    service"): a flag that trims to nothing is 400, where Java unboxes its null into a
    500; a body past 50 MB that is not an upload is 413, before Spring's 415 and 406; a
    body, or an upload's flag or encoded name, in a multi-byte charset whose bytes Node
    cannot show it reads as Java does is Node's own 415, as content-node's; an upload
    whose reading throws other than commons-fileupload's refusal is Spring's 400, where
    Java answers its 500.
  - A body is read as sent, whatever its Content-Encoding, as Tomcat reads it; an upload
    is read once, and, as commons-fileupload 1.4, with no bound on its parts.
- **The identifier and identifiers operations (3–8)** (T033b), as IdentifierController,
  IdentifiersController and `AnalysisHelper.analyse` answer them:
  - Spring binds the body and the parameters in the method's order (a body missing, or a
    parameter it cannot convert, its 400); then the parser's errors (400, T030); a flag that
    trims to nothing, which Java unboxes into its 500, is Spring's 400 (declared); a
    `resource` that names none (after `ResourceFactory`'s upper-casing, `_` for white space
    and equivalences, neither TOTAL nor a resource of the data file) is 400 (FR-024; the
    message is this service's own, the fixed Java not yet having one).
  - The same input (the text, the projection's target, the interactors setting:
    results.ts's key) gets its held result back, read through the store, so a file removed
    by hand is analysed again (under a new token: declared), and so is one that cannot be
    read, does not decode or is another release's, which the store stops holding; otherwise the pool
    analyses it and the store keeps it. A repeated String parameter is its values joined
    by `,`, as Spring binds it. The
    stored form (tools/analysis-node/stored-result.ts) keeps the first submission's summary:
    a repeated input answers with its `includeDisease`, `text` and file name, filtered by
    the second's parameters, as Java answers its stored result. The sample name is the
    text's own. Two requests for one input analysed at once are both answered from what
    the first to write kept (declared: Java answers each its own analysis, and keeps the
    last).
  - `filterPathways`, then `getResultSummary` (tools/analysis-node/result-summary.ts):
    `resourceSummary` and `speciesSummary` in a Java HashMap's order, by count; every
    Double as JDK 11's `Double.toString` writes it; Jackson's member order, nulls left out.
  - The Integer parameters (`page`, `pageSize`, `min`, `max`: `required = false`, no
    default) as Spring binds an `Integer` (java-compat's `springIntegerWithDefault`): absent
    or converted to null, null; one Spring cannot convert, its 400. `min` and `max` bound
    the size only when both are given; a page is `pageSize` (20 unless given) from
    `pageSize * (page - 1)` in Java's int arithmetic when `page` is above 0. A page that
    would start before the first pathway, Java's 500 (`List.get`), is a 400 here (declared).
  - The input: the path's `{id}` decoded as Spring decodes a path variable (UTF-8, a malformed
    sequence U+FFFD), a text/plain body, or an upload's first `file` part read as the mapping's
    (T031: missing, Spring's 400; not text to Tika, or empty, 415). An upload's parameters come
    from its fields, then the query. The same text keys alike however it came, as Java's MD5
    of it does, so an upload after the same text posted answers with the text's summary.
  - `species` (operations 3, 4, 5 and 7, as their methods declare it): `getSpeciesList`, each
    `,`-separated part trimmed and found as graph-core's `SpeciesService.getSpecies` finds it
    (digits a taxonomy id, then a database id; a name lower-cased, `_` and spaces one space,
    capitalised), among the data file's species by the name the data file gives each
    (declared: another of its names, or a species only the graph holds, is not found); those
    not found dropped, and no filter when none is left. A pathway is kept when its species has
    the database id or the taxonomy id of one found. A part of digits past a Long, Java's 500,
    is 400 (declared), after the parser's errors.
  - The upload's file name in the summary (`text` false): `getOriginalFilename` (after its
    last `/` or `\`), up to its first `?`; none, or empty, a text summary. One holding a NUL,
    or of `?` alone, Java's 500, is 400 (declared).
  - Before any operation: a path Tomcat refuses (an encoded slash or backslash, a raw
    backslash, a malformed escape, an encoded NUL) is its 400 page, without the server's name
    (declared); a matrix parameter (`;`) is Spring's 404 (declared).
  - Done in T033b-1: operation 6; in T033b-2a: its Integer parameters; in T033b-2b:
    operations 3–5, 7 and 8 and the `species` list; in T036a: interactors counted in an
    analysis (below); in T037a: the expression values (below).
  - **Interactors** (`interactors=true`, T036a), as `EnrichmentAnalysis.analyse` and
    `PathwayNodeData` (analysis-core `74e3ffe`) count them, with fix (c): each interactor of
    the identifier's interactor keys (its UniProt isoforms' keys too), never projected,
    finds the identifier; in each pathway it has reactions in, for each main identifier it
    interacts with there, it is kept with those reactions under that identifier's resource,
    in the pathway and every ancestor; in every pathway it is in, its accession under that
    resource joins the sample n. Per counter slot, `foundInteractors` counts distinct
    accessions, and the entities and interactors found together (`foundTotal`) each main
    resource's distinct identifiers and accessions, summed over the resources in the TOTALs.
    The p-value's k is that count, in every slot, the TOTALs included, and p the slot's
    interactors ratio (research R3, R4 (c)): today's Java passes the TOTALs' entities alone
    (bug c); T023's row declares it.
- **Expression values** (T037a), as `PathwayNodeData.getExpressionValuesAvg`
  (analysis-core `74e3ffe`) with T015a's weighting (research R12, the owner's decision of 30
  Dec 2026), in every answer that writes them, from the stored result (expression.ts):
  - A pathway's `exp` (the `entities` of 3–8, 21, 22's `PathwayBase` and 23), per column, in
    the counter slot the statistics are of (TOTAL, the importable TOTAL, or the resource):
    one value per main identifier found in the slot's resources (equal by its id alone),
    the rows of every submitted identifier mapped to it averaged first, each row once; and,
    with interactors, one per interactor found under them (by submitted identifier and
    accession), its submitted row. Each average skips nulls and is null where none is left;
    an analysis without values has `[]`. Today's Java keeps one row per main identifier,
    which one differing between a fresh and a stored result (bug R12): where a main
    identifier has one row the two agree bit for bit on a stored result (the token reads);
    Java's fresh answers to 3–8 walk its maps in its analysis's order, so their last bit may
    differ (B-L1); otherwise T023's row declares it. Each counter's averages are made once,
    as the result is stored, and kept with it.
  - The sums in Java's order: a fresh `HashSet` of the main identifiers and interactors (by
    `String.hashCode` and `Objects.hash`), added as the pathway's `entities` and
    `interactors` are walked as Kryo 5.3.0 reads them back (B-L1 as below).
  - The summary's `expression` (3–8, 21): `ExpressionBoundaries` over the submitted rows.
    22's `expressionSummary`: `min` and `max` over the listed pathways' values, in their
    order, as Java's loop finds them (`max` set only for a value not below `min`, so a
    descending run leaves it out), from the resource's slot (`getResource`: a main or
    auxiliary resource), or, for `TOTAL` exactly as written, the TOTAL's whatever
    `importableOnly`; none for another resource.
  - An identifier's `exp` (25's identifiers not found, 28–30's entities, 28, 29 and 31's
    interactors): its submitted row.
- **The species comparison (20)** (T038), as SpeciesController (analysis-service `9b147e1`,
  lines 31–58), `AnalysisHelper.compareSpecies` (lines 135–161) and analysis-core `74e3ffe`'s
  `SpeciesComparison.getSyntheticUserData` and `TokenUtils.getFakedMD5` answer it
  (tools/analysis-node/species-endpoints.ts):
  - Each parameter in the method's order: `{species}` a `Long` (as Spring converts one:
    white space taken out, `0x` or `#` hexadecimal; one it cannot convert, its 400; one that
    trims to nothing, Spring's 500, is 400 here, declared), then `pageSize`, `page`, `sortBy`,
    `order`, `resource` (`TOTAL`), `pValue` (1), `min`, `max` and `importableOnly` (false), as
    3–8's. No `includeDisease`: the disease is always included.
  - The species compared is one with a hierarchy in the data file (a pathway of its own);
    any other is 404 in Java's envelope with no message (`ResourceNotFoundException`). Then
    the flag's null (400, declared) and a `resource` naming none (400, FR-024), before the
    analysis, where Java unboxes the flag after it.
  - The analysis: the main identifiers of the species' own entities (a small molecule's,
    of no species, none of them), each once, in the order Java's analysis walks them (a
    `HashSet<AnalysisIdentifier>` filled in the entities' order, simulated with
    `JavaHashMap`; measured on JDK 11), analysed projected to human (48887), without
    interactors, so human's pathways alone are kept, and the identifiers not found come as
    Java's. (The identifiers operations need no such step: `InputFormat` holds a submission
    in a `LinkedHashSet`, the input's order, as the parser does.) The summary is Java's: `type`
    `SPECIES_COMPARISON`, `species` the path's species, `projection` and `interactors`
    false, no `sampleName` or `fileName`, `text` false, `includeDisease` true, with Jackson
    writing `species` after `sampleName` (measured with analysis-core's `AnalysisSummary`
    and Jackson 2.13.4); the answer has no `warnings` (`UserData` leaves them null).
  - The same species compared again gets its token back while its result is held
    (results.ts's `comparisonKey`: Tokenizer's key, `SPECIES_COMPARISON48887-<species>`,
    projected, no interactors), however the species is spelt (`0xBEFC` is 48892). Its
    result is read back, as stored, by every token operation (21–33); what it holds is an
    analysis's, so each answers as for one, the summary's `species` and the missing
    `warnings` as above. The rows the identifiers operations declare for the results
    folder (its bound, a restart, a result gone, two at once, one it cannot read) hold for
    it too.
- **The token reads (21–27)** (T034), as TokenController (analysis-service `9b147e1`) and
  AnalysisStoredResult (analysis-core `74e3ffe`) answer them, from the stored result
  (tools/analysis-node/token-endpoints.ts, result-summary.ts):
  - Each parameter as the method declares it, in its order: `includeDisease` a `Boolean`
    with no default (absent or blank, the result's own, and given, the summary of 21 says
    it); `importableOnly` false by default (blank, Spring's 400, as 3–8); `pValue` 1 by
    default; `binSize` 100 by default, then at least 100; the Integers as 3–8's.
  - Then what the controller reads before the token (`getSpeciesList`, `getSpecies` past a
    Long, 23's body after a `=`, 27's `binSize`), the token (400 undecodable, 410 not held
    within 7 days, else 404), and what it reads after (22's species not found 404, the
    flag's null, a `resource` naming none 400, 27's blank `pValue` 400). A held file the
    service can no longer read is discarded and answered as not held (declared); one of
    another release is answered as stored, as Java answers any file it holds.
  - 21: `filterPathways` and `getResultSummary`, the summary's token as minted. 22:
    `filterPathways(resource, importableOnly)`, sorted, the species' by its database id, as
    `PathwayBase`. 23: the body's identifiers (`getInputIdentifiers`), filtered twice as
    Java filters them, in the stored order. 24: the resource summary as stored, each
    `filtered` its `pathways`. 25: the identifiers not found out of a Java HashSet as Kryo
    5.3.0 rebuilds it (pre-sized for its number), paged as `AnalysisHelper.filter`. 26: the page, counted from 1, the pathway is on in the
    order asked for (`i / pageSize + 1`, Java's int division), -1 where it is not kept.
    27: every stored pathway binned by size, out of a Java HashMap of Integer keys.
  - A page before the first pathway (21, 25) and a `pageSize` of 0 for a pathway found
    (26), Java's 500, are 400 (declared). Expression values as above (T037a).
- **What was found, and the reactions (28–30, 32, 33)** (T035), as TokenController
  (analysis-service `9b147e1`, lines 186–243 and 306–369) and analysis-core `74e3ffe`'s
  `FoundEntities`, `FoundElements` and `AnalysisStoredResult.getFoundReactions` answer them
  (tools/analysis-node/found-summary.ts), and operation 31 (T036a) likewise, from
  `FoundInteractors`:
  - Each parameter in its method's order, as 21–27's: `resource` `TOTAL` by default;
    30's `page` and `pageSize` Integers; 32 and 33 bind 21's filters. 28's and 33's body is
    `getInputIdentifiers`' (nothing after a `=`, 400, declared), read after Spring's binding,
    before the token. Then the token, then a `resource` naming none 400 (FR-024).
  - 28–30 read every stored pathway, whatever the filters (`getPathway`, the first whose
    `is` the identifier matches): 29 and 30 are 404 where it names none, 28 where its list
    names none; 28 answers each listed pathway in the list's order, repeats kept, each
    `pathway` as listed (29's as the path gives it). The entities are `FoundEntities`'s,
    with `TOTAL` as written all of them, otherwise (upper-cased) each identifier's map of
    that resource alone; 30 filters twice, as the controller does, so a lower-case `total`
    is none. 30's counts are over every identifier found; its `resources` all the pathway's
    for TOTAL, else the one asked for; its page (`pageSize` all of them unless given, `page`
    1; negatives 0) not within the identifiers is Java's null, answered 200 with no body
    and no Content-Type; an end wrapping past the largest int, Java's 500, is 400
    (declared). The hidden, deprecated `/token/{token}/summary/{pathway}` (not among the 39) answers as 30, as Java's does.
  - 32 and 33: `filterPathways`, then `getFoundReactions`: of the pathways kept that the
    identifiers name, with `TOTAL` (upper-cased alone) every resource's reactions, or the
    importable resources' with `importableOnly`; with a main or auxiliary resource its
    reactions there; otherwise none. Each database id once.
  - The orders are Java's: `entities` and `reactions` as Kryo 5.3.0 rebuilds them
    (`MapSerializer`'s `n < 3 ? n + 1 : (int) (n / 0.75f + 1f)`, `CollectionSerializer`'s
    `max((int) (n / 0.75f) + 1, 16)`), after the analysis filled them (`computeIfAbsent`,
    a new key at its bucket's head); the rest fresh HashSets and HashMaps. Two keys that
    share a bucket keep the stored order, where Java's is its analysis's (B-L1).
  - Interactors (T036a): 31 binds the token, `{pathway}`, `page` and `pageSize` (Integers, no
    default) and `resource` (`TOTAL`), then a `resource` naming none 400 (FR-024; Java
    answers 200 with no body). `FoundInteractors` lists, per resource of the main
    identifiers interacted with, each submitted identifier found as an interactor, with
    every accession it was found as and every id it interacts with, both kept per
    identifier alone, as Java's `IdentifierSummary` keys them, so an identifier under two
    resources is listed under each with both's. 31 is 404 where the pathway is none or
    found no interactor; it filters with the resource upper-cased (so `total` is TOTAL
    there), pages as 30 (null, no body, where the page is not within them; an end past
    the largest int 400, declared), and answers `found` the page's size and `resources`
    none for TOTAL (the set Java never fills), else the one asked for. 28 and 29 answer
    `FoundInteractors.filter(resource)`: all for `TOTAL` as written, else those
    interacting under the resource upper-cased, `foundInteractors` their number. The order
    is Java's: the pathway's `interactors` as Kryo 5.3.0 rebuilds them, after the analysis
    filled them, then fresh `MapSet`s (measured, T036a's record); B-L1 as above.
  - Each identifier's `exp` is its submitted row (T037a).
- **The import (17)** (T039a reads and checks it, T039b keeps and answers it), as ImporterController.getPostText and
  `AnalysisHelper.getAnalysisStoredResult(String, request)` (analysis-service `9b147e1`,
  analysis-core `74e3ffe`): the result JSON `result.json` gives, or ReactomeGSA writes.
  - The body as `@RequestBody String` has it, of the four types the mapping consumes
    (`text/plain`, `application/json`, `application/gzip`, `application/zip`; another
    Spring's 415), read in its charset as 5–8's text is; a compressed body is read as
    text too, so it is no JSON. Empty, Spring's 400.
  - Jackson's binding (import-json.ts), its rules measured on jackson-databind 2.13.4.2:
    strict JSON, the first value only; a member the classes have not got refused (but
    `expValues` and `resources`, which they ignore); Jackson 2.13's coercions of scalars.
    A refusal is 400 with this service's message (declared).
  - `ExternalAnalysisResultCheck.isValid` against the data file's release: its messages,
    word for word and in its order, with its slips (the version message's two numbers the
    other way round; an entity's or interactor's values checked by a loop that counts the
    entity's number up, so it checks the first value, and skips entities), the 400.
  - Kept under a token of its own (results.ts's `importKey`, the text's MD5): the same
    text again gets the held result's token. The answer is the result's `AnalysisSummary`
    (`text` false; `gsaToken` and `gsaMethod` when the file has them).
  - The stored form (format 5) keeps the file's statistics bit for bit: each counter's
    totals, ratios, p-value, FDR and averages, the TOTAL's under both TOTALs, a
    resource's (`ResourceFactory.MAIN`, named in any case) under its slot; what was found
    is counted from the pathway's entities, interactors and reactions, as
    `PathwayNodeData`'s getters count it. Every pathway in the file's order; the resource
    summary the file's (each resource as written); an identifier met again under its key,
    and one not found met again, keep their first values. Every token operation (21–33)
    reads it as it reads an analysis; measured against Java on synthetic imports
    (`fixtures/import-jdk11.json`), none judged against golden (research R2).
  - Where Java throws its NullPointerException (its 500), or keeps what its reads cannot
    answer, the caller's 400 (declared).
- **The upload (18)** (T039c), as ImporterController.getPostFile and
  `getAnalysisStoredResult(MultipartFile, request)` read it (import-file.ts), then as 17;
  19 reads a fetched body the same way (T040).
  - The form's first `file` part: none, Spring's 400; empty, 415 (UnsupportedMediaType,
    no message). The form read as 7, 8, 13 and 14 read theirs.
  - Tika 2.0.0 names the file's type, taken as a substring: `application/zip`, the zip's
    first entry as ZipInputStream reads it (its local header only; no entry, an encrypted
    one, a method other than stored or deflated, a data descriptor on a stored one, a size
    or CRC that does not match, 415); `application/gzip` or `application/octet-stream`,
    the file as GZIPInputStream reads it (its members one after another; past a member's
    trailer it looks for another only where bytes remain unread or more than 26 are in its
    512-byte buffer, and passes over what is no header); otherwise the file itself, taken
    only where the type names `text/plain` or `application/json`. Nested compression is
    not undone.
  - Read as UTF-8 (the JVM's default charset, malformed bytes replaced, a BOM kept); an
    inflated text's type named again from its UTF-8 bytes, taken only as `text/plain` or
    `application/json`. Whatever the JDK's readers refuse is 415.
  - Declared: what a compressed file inflates to is bounded at 50 MB, and a gzip's
    members at 10,000, past either 413 (Java reads them all); a zip entry's name that is
    not UTF-8, Java's 500, is 415; a run of thousands of empty gzip members, Java's
    StackOverflowError (its 500), read.
  - Measured on JDK 11 with the service's own AnalysisHelper on 85 synthetic files
    (`fixtures/upload-jdk11.json`).
- **The operations by address (9, 10, 15, 16, 19)** (T040), as IdentifiersController,
  MappingController and ImporterController's `/url` mappings and AnalysisHelper's
  `getUserDataFromURL`, `getFileNameFromURL` and `getAnalysisResultFromURL` answer them
  (`address-body.ts`, fetching with java-compat's `user-address-fetch.ts`, as content-node
  fetches an upload's address).
  - Spring binds the text/plain body (the address; missing, its 400) and the parameters
    first, then the address is fetched once; what it gives is read as 5, 6, 11 and 12 read
    posted text (UTF-8 whatever its type, charset or Content-Encoding, with no Tika check)
    or, for 19, as 18 reads its file. 9 and 10's summary names the address's file, as
    java.net.URL reads it after its last `/` or `\`, its query dropped (`AnalysisSummary`);
    none, a text summary. The same text gets the same token as when it is posted.
  - As Java: an address java.net.URL does not take, or whose name does not resolve, 422
    (no message); one declaring more than 50 MB, 431 (no message).
  - The bounds (FR-025, declared): http and https only, and public addresses only, at
    every redirect and on the address connected to, else 400 before any connection (a
    name resolving to an address that is not public is told as one that does not
    resolve, 422); `ANALYSIS_FETCH_ALLOWLIST` names addresses with their ports allowed
    all the same, for a test run's fixture server alone, empty by default; certificates
    checked; at most five redirects, 308 and across schemes included; one deadline over
    the fetch, `ANALYSIS_FETCH_TIMEOUT_MS` (30 s), then 504; the size counted while
    reading, past 50 MB 431; `ANALYSIS_FETCH_RATE_PER_MINUTE` fetches a minute from one
    client (10), then 429 with `Retry-After`; one fetch at a time from a client
    (`ANALYSIS_FETCHES_AT_ONCE_PER_CLIENT`), then 429, and three from all
    (`ANALYSIS_FETCHES_AT_ONCE`), then 503, each with `Retry-After: 5`. The address's
    own failure: its answer of 400 to 499 is 400, of 500 or more 502, and no connection,
    a connection reset or closed early, a body that breaks after its headers, an answer
    that is not HTTP, a certificate refused or too many redirects 502. Java answers each
    422 before the headers and 415 for a body that breaks after a 200 (an IOException
    while reading; a Content-Length body ended by a close it reads as far as it came),
    waits without limit, reads any size without a Content-Length, trusts any
    certificate, and reads a `file:` address before failing (500). An address JDK 11's
    openConnection refuses (a `\` in the user-info) is Java's 422, here too; an
    internationalised host is fetched by its punycode (declared).
  - Measured on JDK 11 with the service's own AnalysisHelper on 47 addresses served on
    127.0.0.1 (`fixtures/url-jdk11.json`, `java-probes/UrlProbe.java`).
- **The CSV downloads (34–36)** (T041a), as DownloadController and DownloadHelper
  (analysis-service `9b147e1`) write them, from the stored result (download-csv.ts):
  - Spring's 406 for an Accept that takes no `text/csv`; then the token, as the token
    reads read it (400, 404, 410, Java's envelope with no message); then a `resource`
    (34, 35) that names none, 400 (FR-024, where Java writes the header alone); then the
    file: `text/csv;charset=UTF-8`, `Accept-Ranges: bytes`, its length, no
    `Content-Disposition` (as recorded from Java on beta). The `{filename}` may be any
    text, an empty one too; Java's 500 for one of more than 214 bytes, and its 206 for a
    `Range`, are declared differences. The lines are written one by one, never joined.
  - Nothing is escaped or quoted but four columns: a pathway's name, the submitted
    identifiers found, the entities mapped and the reactions are put between `"` as they
    are. Numbers as `StringBuilder.append` writes an Integer and a Double (`1.0E-5`,
    `-0.0`, `NaN`), a null `null`; a lone surrogate `?` (the FileWriter's UTF-8, the
    image's default charset).
  - 34: every stored pathway (`includeDisease` is not applied); for a resource, those with
    a reaction found in it, none for one that is no main or auxiliary resource; by the
    TOTAL's or the resource's p-value ascending, nulls last, ties by `genericCompare`, then
    the stored order. The counts found are counted from the pathway's entities,
    interactors and reactions; the totals, ratios, p-value, FDR and averages are the
    counter's (none: 0, `null`, and the averages computed). Java's slips are kept: TOTAL's
    mapped entities are written only where an interactor was found; a resource's row lists
    every submitted identifier found and, with interactors, every interactor of every
    resource, unquoted.
  - 35: every stored pathway's entities merged, then gathered under each submitted id
    (`getFoundEntitiesMap`), with the resource for TOTAL. 36: the identifiers not found
    in operation 25's order, each with its values.
  - The orders are Java's hash sets' and maps' (kryo-order.ts). Measured on JDK 11 with
    the service's own DownloadHelper over nine imported results, the replay's demo among
    them (`fixtures/download-jdk11.json`, `java-probes/DownloadProbe.java`): byte for byte.
    An analysis's lists follow the order its pathways' maps were filled in (B-L1): Java's
    own recorded download of the demo and its download of the demo's `result.json`
    imported differ in the order of 32 of 51 rows' submitted identifiers. The replay
    compares such lists as multisets (declared). A reaction's stId is the one its pathway
    gave it under each resource (an import may give one dbId several).
- **The result files (37 and 38)** (T041b), as DownloadController (analysis-service
  `9b147e1`) writes analysis-core `74e3ffe`'s `ExternalAnalysisResult` of the stored
  result (result-json.ts), the summary's `version` the service's release:
  - 37, `result.json`: `importableOnly` bound as the token reads bind it (Spring's 400
    for one it cannot convert; after the token, a blank one, Java's 500, 400: declared);
    the token's 400, 404 or 410; then Spring's converter's JSON, `application/json`:
    WebConfig's mapper, a null member left out, every surrogate an escape; chunked, no
    length, as Java writes JSON (recorded on beta), in parts made as they are taken. Under
    `importableOnly` an auxiliary resource's findings are left out, a pathway with no
    entity left is dropped, the TOTAL's statistics are the importable counter's, and the
    identifiers found only through an auxiliary resource are added to those not found.
  - 38, `result.json.gz`: Spring's 406 for an Accept that takes neither
    `application/x-gzip` nor `application/gzip`; `Content-Disposition: attachment;
filename="result.json.gz"` on every answer, the token's refusals too (the controller
    sets it first); the file `application/x-gzip;charset=UTF-8` whatever the Accept,
    `Accept-Ranges: bytes`, its length, no `Content-Encoding` (recorded on beta). The text
    is DownloadHelper's plain mapper's (a null member `null`, a surrogate pair its
    character, a lone one `?`); its gzip header is Java's byte for byte (no time, XFL 0,
    OS 0) and so is its trailer; the deflate stream is Node's zlib's (declared; pako
    1.0.11 would match it).
  - Both: a file that would write more than 5,000,000 main identifiers of interactions
    (an accession shared by n interactors is written by each in full, n times n) is 422,
    before a byte of it is written, where Java writes it (declared; #1597's review).
  - The members in Jackson's order; a species comparison's summary has no `species`, so
    neither it nor its sample name or warnings (none) are written in 37 (`null` in 38);
    a server the import had none for likewise. Each pathway's reactions with the stId it
    gave each under each resource, the first met for a dbId; interactions shared per
    accession; each pathway's statistics in its counters' HashMap order, an import's
    filled in its file's order (the stored form's format 7). Measured on JDK 11 with
    the service's own classes over 13 results (`fixtures/result-json-jdk11.json`,
    `java-probes/ResultJsonProbe.java`): byte for byte, 38 decompressed.
- **The report (39).** The gateway sends it to pdf-export (spec 010 T066). pdf-export
  reads the token's results from the analysis service. The Node service does not make
  PDFs; it must answer the token operations pdf-export reads. T044 points pdf-export at
  the candidate and checks a report. The gateway makes a report only with the site's
  human pass, so the candidate's gateways have a candidate-only secret and the harness
  signs its own pass (contracts/replay-harness.md).
- **Parameters.** Each operation keeps Java's query parameters and their parsing: `page`,
  `pageSize`, `sortBy`, `order`, `resource`, `pValue`, `includeDisease`, `min`, `max`,
  `importableOnly`, `interactors`, `species`, `speciesId`, and the rest of Java's
  description. Spring's parsing quirks follow content-node's `spring` module, which has
  already mapped them.
- **The OpenAPI description.** The Node service publishes a description with the same 39
  operations, parameters and notes. The site's API page reads it. `projects/contract`
  generates it, as the ContentService's (T042).
- **Errors.**
  - A caller's wrong input is 4xx (FR-024).
  - Token errors are 400, 404 or 410.
  - For operations 9, 10, 15, 16 and 19, the host's 4xx is 400 (the caller's address is
    wrong), its failure or 5xx is 502, and no answer in time is 504 (FR-025). An address
    Java does not take, or whose name does not resolve, stays Java's 422.
  - The body is Java's error envelope.
  - Each status that differs from today's Java is a declared difference (T043).
