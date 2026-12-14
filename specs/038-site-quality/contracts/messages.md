# Contract: the state messages

One wording per situation, in the site's voice: plain, short, saying what
happened and what to do. `{thing}` names what the page was getting ("this
pathway", "the search results", "the analysis"). Every message is announced:
`role="status"` for an empty result or a wait, `role="alert"` for a failure.

## How a failure is classified

`classifyFailure(error)` (`projects/website-angular/src/utils/failure.ts`),
used by every page that shows one of these states:

| What came back                                        | Situation      |
| ----------------------------------------------------- | -------------- |
| 404 (or the service's "not found" answer for that id) | `not-found`    |
| 502, 503, or no answer at all (status 0)              | `unavailable`  |
| 504, or the site's own time limit passed              | `slow`         |
| 400, 413, 415 for something the reader submitted      | `not-accepted` |
| 500 or anything else                                  | `failed`       |

The services answer a third party's failure with 502, 503 or 504, never 500
(the content and analysis services' rule since 1 Dec). So `unavailable` and
`slow` cover the cases a reader can wait out, and `failed` is kept for the
service's own faults, which the team is alerted to.

## The words

| Situation                      | Heading                                  | Sentence                                                                                                                                                             | Next steps offered                                                                                                                       |
| ------------------------------ | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Not a page (not-found page)    | We can't find that page                  | There's nothing at `/{path}` on this site.                                                                                                                           | Search (a box, filled from the path's words); Home; Table of contents; Pathway Browser; the previous site's copy (kept while pages move) |
| No object with that id         | Reactome has no {kind} {id}              | Check the identifier, or search for it: if it has been retired, the search names what replaced it.                                                                   | Search for `{id}`; Home                                                                                                                  |
| `unavailable`                  | {Thing} isn't available just now         | The service that provides it is not answering. This usually passes within a few minutes.                                                                             | Try again (in place, no reload); Home                                                                                                    |
| `slow`                         | {Thing} is taking too long               | The service is busy. Try again in a minute.                                                                                                                          | Try again                                                                                                                                |
| Still waiting (10 s)           | Still working…                           | {Thing} is taking longer than usual.                                                                                                                                 | (none; replaced by the result or a failure)                                                                                              |
| `failed`                       | Something went wrong loading {thing}     | Something unexpected happened. Try again in a little while.                                                                                                          | Try again; Home                                                                                                                          |
| `not-accepted` (analysis)      | The analysis couldn't read your data     | (the specific reason, as `describeAnalysisFailure` gives it today)                                                                                                   | Back to the form, the data kept                                                                                                          |
| Search, nothing matched        | No results for "{query}"                 | Check the spelling, try fewer or more general words, or search for an identifier (a UniProt accession, a gene name, an R-HSA id).                                    | Search syntax help; the existing "tell us what you were looking for" form, below                                                         |
| Analysis, no identifiers found | None of your identifiers were recognised | Reactome accepts UniProt, Ensembl, NCBI Gene, ChEBI, gene names and the other resources listed in the user guide. Check that the first column holds the identifiers. | The list of identifiers not found; the user guide's page on data formats; back to the form, the data kept                                |
| A part of a page failed        | (no heading)                             | {Part} couldn't be loaded, so this is incomplete. Try again later.                                                                                                   | Try again, where the part can reload alone                                                                                               |

Words a message must not use: "Entity" (readers say pathway, reaction, protein),
"error" as a heading, an HTTP status number, "Please try again later" for a
not-found.

## Today's wording, replaced

Research R6 lists each state with its current words and screenshot. The changes
that matter most:

- A detail page whose service is down shows "Entity not found / The requested
  entity could not be found." It becomes `unavailable`, and a real not-found
  names the kind and the id.
- The `/404` route shows a bare "404 Not Found"; it becomes the not-found page.
- "Unable to load … Please try again later." on eight list pages becomes the
  `unavailable` or `failed` message with a "Try again" button.
- The search page's "No results found … Please report to us and we will get back
  shortly." gains the suggestions above; the report form stays.
