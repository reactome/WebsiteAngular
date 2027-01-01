# Custom interactor uploads, and Java's results for them

The corpus `custom-interactors-parse.spec.ts` checks the upload parsers against (spec 033 T019): one placeholder file per accepted form, per warning and per refusal of interactor-core 1.1.5's `tuple` package, each beside Java's own result for it.

## What is here

- **`<case>.txt`:** the upload's content. Placeholder data only: UniProt accessions, gene symbols as aliases, made-up evidence numbers, and `Placeholder et al. (2000)` in MITAB's author column.
- **`<case>.java.json`:** Java's result for that content uploaded under the name `placeholder-<case>` (no file name, as `/upload/tuple/content` has it):
  - `status` 200, `body` (the answer, byte for byte, its token the MD5 of the name followed by the content) and `store`: every identifier the stored `CustomResource` holds, with its set of pairs in the set's own iteration order (`byIdentifier`, contracts/token-store.md). `tuple-grouping`'s store, 2,596 identifiers, is left out.
  - or `status` 400 and `messages` (a `TupleParserException`: what the service answers, each message), or `message` (a `ParserException`);
  - or `exception` and `message`: a failure no parser handles (a `NullPointerException`, SuperCSV's own, psimitab's `IllegalArgumentException`, an array index), which reaches the service's exception handlers as it is.

## How Java's results were obtained

**None was recorded from a running service for this corpus.** Each `.java.json` was written on 29 Nov 2026 (`tuple-trailing-comma` on 1 Jan 2027) by `../UploadProbe.java`, run on JDK 11 against the deployed ContentService's own libraries (content-service `7b9eceb`'s `WEB-INF/lib`: interactor-core 1.1.5, psimitab 1.8.6, micluster 1.7.14, miscore 1.3.14, SuperCSV 2.4.0, concurrent-trees 2.6.1, Jackson 2.13). The probe does what `CustomInteractorManager.getUserDataContainer` does, short of storing: the token, `ParserUtils.getUserDataContainer` on the content, the answer written by a Jackson mapper set to `NON_EMPTY` as the service's is, or the exception caught; then the stored tree read by reflection.

The probe was first checked against T002's recordings (`../interactors-java/upload-*.json`, from the deployed service on 28 Nov 2026): for the tuple, extended and PSI-MITAB uploads, and the form upload with its file name, its answers are the recorded ones byte for byte. The spec checks those recordings directly too.

The PSI-MITAB cases are scored by miscore, which asks EBI's ontology service for the terms; node scores them from T009's snapshot (`../psicquic-ontology.json`). The cases use the terms both agree on (two hybrid, coimmunoprecipitation, physical association), and most carry an `intact-miscore`, which the generic client prefers to the computed score.

What psimitab takes in MITAB 2.6 to 2.8's columns past the fifteenth is checked more finely than one file per rule can: `../psimitab-later-columns.json` holds 281 lines built from `psimitab-27.txt`'s first, each with psimitab's own verdict, written by `../MitabLineProbe.java` on JDK 11 against the same libraries, and `psicquic-mitab.spec.ts` reads every line of it.

To make the results again: compile `UploadProbe.java` against the service's `WEB-INF/lib`, and run it with `java -cp '<lib>/*:.' UploadProbe <case>.txt placeholder-<case> -` for each case, keeping the JSON it prints.

## The cases

| Case                                | What it shows                                                                                                                 |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `tuple-header`                      | The two-column tuple with a `#` header (T002's file)                                                                          |
| `tuple-no-header`                   | "Missing header. Using a default one."                                                                                        |
| `tuple-separators`                  | A `//` header; commas, semicolons and spaces between the two                                                                  |
| `tuple-empty-line`                  | "Line 3 is empty and has been ignored."                                                                                       |
| `tuple-blank-columns`               | A line of only spaces or tabs: nothing at all                                                                                 |
| `tuple-duplicates`                  | "Line … has duplicated interaction", either way round and with itself                                                         |
| `tuple-grouping`                    | "Line 1,234 is empty …": MessageFormat's grouping                                                                             |
| `tuple-grouping-refused`            | "Line 1,250 does not have 2 column(s). 3 Column(s) found."                                                                    |
| `tuple-column-mismatch`             | The column count refused                                                                                                      |
| `tuple-empty-header`                | A header of no columns: every line refused against 0                                                                          |
| `tuple-one-column-header`           | A header of one column (spaces do not separate it) and a line of one: Java's array index failure                              |
| `tuple-trailing-comma`              | Lines ending in a comma: Java's split drops the empty last value, so two columns, the tuple format, not the extended one      |
| `tuple-leading-blank`               | A blank first line: psimitab, tried first, fails on it uncaught                                                               |
| `extended`                          | The extended format, a pair below 0.45 left out with the warning (T002's file)                                                |
| `extended-duplicates`               | Duplicates: the higher score kept, new evidence added, a repeat warned of                                                     |
| `extended-alias-collision`          | An alias used as an identifier: a pair stored under it counts as a duplicate's match                                          |
| `extended-columns`                  | Columns in any order, an unknown one ignored, quoted values, spaces around a score (the leading ones go with the line's trim) |
| `extended-blank-lines`              | Line numbers count the cleaned file: empty lines dropped, white-space ones kept                                               |
| `extended-quoted-accepted`          | A quoted value over two lines, and the line numbers after it                                                                  |
| `extended-quoted-lines`             | The same, refused for a line of four columns                                                                                  |
| `extended-open-quote`               | A quote never closed: SuperCSV's own failure                                                                                  |
| `extended-no-header`                | "Missing header. Cannot parse your file properly"                                                                             |
| `extended-refusals`                 | "Line 3 does not have 6 column(s). 3 Column(s) found." and "Line 4 does not have mandatory field(s): [ID_B]"                  |
| `extended-bad-score`                | A score that is not a number: SuperCSV's reflection failure                                                                   |
| `extended-no-score`                 | No score column: Java's NullPointerException                                                                                  |
| `extended-evidence-npe`             | Evidence for a pair stored without any: Java's NullPointerException                                                           |
| `extended-scores`                   | Scores as Java's double reads them (`1e-1`, `+0.5`, `.5`, `5.`, `0.5f`…); 0.45 kept, just below it left out                   |
| `extended-lower-header`             | Header names in lower case: upper-cased before they are matched                                                               |
| `extended-header-spaces`            | Header names with spaces around them: trimmed before they are matched                                                         |
| `extended-quote-escape`             | `""` within a quoted value: one quote                                                                                         |
| `extended-after-quote`              | Text and spaces after a closing quote, and spaces before an opening one in mid-line: kept as part of the value                |
| `extended-nan-duplicate`            | A NaN score on a duplicate: above every number to Double.compare, so it replaces 0.5, and 0.9 does not replace it             |
| `extended-nbsp-id`                  | An identifier of one no-break space: not blank to Java, and not trimmed off the line                                          |
| `psimitab`                          | PSI-MITAB, both pairs below 0.45 by the computed score (T002's file)                                                          |
| `psimitab-intact-score`             | `intact-miscore` used, aliases chosen by the generic client, two lines clustered into one pair                                |
| `psimitab-computed-score`           | Eight publications: a computed score above 0.45                                                                               |
| `psimitab-header`                   | A `#` header line, skipped                                                                                                    |
| `psimitab-27`                       | MITAB 2.7's 42 columns                                                                                                        |
| `psimitab-28-accepted`              | MITAB 2.8's 46 columns and one more; free text, lenient dates (`NaN/1/1`, `2008/13/45 extra`), a stoichiometry of `+3`        |
| `psimitab-26-expansion-refused`     | A 16th column of `foo`: psimitab refuses the line, so the file is not PSI-MITAB, and nothing takes it                         |
| `psimitab-27-role-refused`          | The same for a biological role of `bait`                                                                                      |
| `psimitab-27-xref-refused`          | The same for an interaction cross reference of `GO0005737`                                                                    |
| `psimitab-27-annotation-refused`    | The same for an annotation of three parts                                                                                     |
| `psimitab-27-host-refused`          | The same for a host organism of `in vitro`                                                                                    |
| `psimitab-27-parameter-refused`     | The same for a parameter whose base is 0 (`1x0^-6`)                                                                           |
| `psimitab-27-date-refused`          | The same for a creation date of `14-01-2008`                                                                                  |
| `psimitab-27-checksum-refused`      | The same for a checksum of one part                                                                                           |
| `psimitab-27-negative-refused`      | The same for a negative flag of two parts                                                                                     |
| `psimitab-27-feature-refused`       | The same for a feature whose type is a space                                                                                  |
| `psimitab-27-stoichiometry-refused` | The same for a stoichiometry of `two`                                                                                         |
| `psimitab-27-side-refused`          | A side with only a biological role: not empty to psimitab, and with no identifier, refused                                    |
| `psimitab-blank-line`               | A blank line: psimitab's "Empty String passed to create Field"                                                                |
| `psimitab-one-side`                 | An interaction with no B: the client's null, Java's NullPointerException                                                      |
| `order-psimitab-before-tuple`       | Two columns of `uniprotkb:` identifiers, which the tuple parser would take: PSI-MITAB is tried first                          |
| `order-extended-before-tuple`       | Three values with an empty one, which the tuple parser would take as two: the extended format is tried first, and refuses     |
| `unrecognised`                      | One column: "Could not Parse your file"                                                                                       |

Response.java's other messages ("Unexpected Error", "There is no interactor file to be parsed.", "Line {0} has been removed …", "The first line seems to be a header …", and the "B: {2}, match existing …" duplicate) are written by no parser: an empty file is claimed by PSI-MITAB before the tuple parser could say it is empty.
