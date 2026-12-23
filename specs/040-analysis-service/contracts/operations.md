# Contract: the AnalysisService's operations

The 39 operations of the AnalysisService's published OpenAPI description, as served on
23 Dec 2026. Every path is under `/AnalysisService` and takes a trailing slash, as Spring
does.

The Node service answers each one with the same status, content type and structured body
as the fixed Java, except for the declared differences. "Task" names the
[tasks.md](../tasks.md) task that ports it.

| #   | Method | Path                                                         | Family      | Task |
| --- | ------ | ------------------------------------------------------------ | ----------- | ---- |
| 1   | GET    | `/database/name`                                             | database    | T029 |
| 2   | GET    | `/database/version`                                          | database    | T029 |
| 3   | GET    | `/identifier/{id}`                                           | identifier  | T033 |
| 4   | GET    | `/identifier/{id}/projection`                                | identifier  | T033 |
| 5   | POST   | `/identifiers/`                                              | identifiers | T033 |
| 6   | POST   | `/identifiers/projection`                                    | identifiers | T033 |
| 7   | POST   | `/identifiers/form`                                          | identifiers | T033 |
| 8   | POST   | `/identifiers/form/projection`                               | identifiers | T033 |
| 9   | POST   | `/identifiers/url`                                           | identifiers | T040 |
| 10  | POST   | `/identifiers/url/projection`                                | identifiers | T040 |
| 11  | POST   | `/mapping/`                                                  | mapping     | T031 |
| 12  | POST   | `/mapping/projection`                                        | mapping     | T031 |
| 13  | POST   | `/mapping/form`                                              | mapping     | T031 |
| 14  | POST   | `/mapping/form/projection`                                   | mapping     | T031 |
| 15  | POST   | `/mapping/url`                                               | mapping     | T040 |
| 16  | POST   | `/mapping/url/projection`                                    | mapping     | T040 |
| 17  | POST   | `/import/`                                                   | import      | T039 |
| 18  | POST   | `/import/form`                                               | import      | T039 |
| 19  | POST   | `/import/url`                                                | import      | T040 |
| 20  | GET    | `/species/homoSapiens/{species}`                             | species     | T038 |
| 21  | GET    | `/token/{token}`                                             | token       | T034 |
| 22  | GET    | `/token/{token}/filter/species/{species}`                    | token       | T034 |
| 23  | POST   | `/token/{token}/filter/pathways`                             | token       | T034 |
| 24  | GET    | `/token/{token}/resources`                                   | token       | T034 |
| 25  | GET    | `/token/{token}/notFound`                                    | token       | T034 |
| 26  | GET    | `/token/{token}/page/{pathway}`                              | token       | T034 |
| 27  | GET    | `/token/{token}/pathways/binned`                             | token       | T034 |
| 28  | POST   | `/token/{token}/found/all`                                   | token       | T035 |
| 29  | GET    | `/token/{token}/found/all/{pathway}`                         | token       | T035 |
| 30  | GET    | `/token/{token}/found/entities/{pathway}`                    | token       | T035 |
| 31  | GET    | `/token/{token}/found/interactors/{pathway}`                 | token       | T036 |
| 32  | GET    | `/token/{token}/reactions/{pathway}`                         | token       | T035 |
| 33  | POST   | `/token/{token}/reactions/pathways`                          | token       | T035 |
| 34  | GET    | `/download/{token}/pathways/{resource}/{filename}.csv`       | download    | T041 |
| 35  | GET    | `/download/{token}/entities/found/{resource}/{filename}.csv` | download    | T041 |
| 36  | GET    | `/download/{token}/entities/notfound/{filename}.csv`         | download    | T041 |
| 37  | GET    | `/download/{token}/result.json`                              | download    | T041 |
| 38  | GET    | `/download/{token}/result.json.gz`                           | download    | T041 |
| 39  | GET    | `/report/{token}/{species}/{filename}.pdf`                   | report      | T044 |

## Notes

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
    wrong), its failure or 5xx is 502, and no answer in time is 504 (FR-025).
  - The body is Java's error envelope.
  - Each status that differs from today's Java is a declared difference (T043).
