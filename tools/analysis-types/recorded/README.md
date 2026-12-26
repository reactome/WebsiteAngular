# Recorded AnalysisService answers

Answers from the AnalysisService, written by `../record.ts` and compiled against
`projects/contract/analysis.ts` by `../analysis-model.spec.ts`. Each file is a
list of `{ route, status?, answer }`: the token in a route is written `T`, and
`status` is given only for an error.

They are Java's answers except for what `record.ts` cuts or rewrites:

- Long lists are cut to their first few entries, and a stored result
  (`download/T/result.json` in `operations.json`) to its first pathway, two with
  interactors, and five identifiers not found.
- **A stored result's `summary.server` is not Java's value.** Java writes the
  address of the server the analysis ran on; the recording holds the public
  site's address, `https://reactome.org`, in its place.
