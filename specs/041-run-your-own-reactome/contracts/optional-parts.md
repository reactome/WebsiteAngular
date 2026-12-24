# Contract: optional parts

The default is **normal mode**: the site works as reactome.org does, outside requests
included (fonts, the 3D structure viewer and its lookups, embeds, literature, PSICQUIC, the
IDG pairwise service; research R5). The parts below are the exceptions: each is off unless
named in `REACTOME_OPTIONAL` with its settings present and the parts it requires turned on.
Off, the site does not offer it and its operation is refused (FR-016, FR-018). On with a
missing or wrong setting, it answers 503 and its panel says it is unavailable; on without a
part it requires, the script refuses to start, naming both.

| Name               | What it is                                                                                                           | Needs                                                                  | Requires      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------- |
| `gsa`              | ReactomeGSA analyses                                                                                                 | a ReactomeGSA server the operator may use                              |               |
| `chat`             | the chatbot and its handoff                                                                                          | a chatbot deployment of the operator's own                             |               |
| `search-answer`    | the search page's AI answer                                                                                          | an answer service and its keys                                         | `human-check` |
| `analysis-summary` | the analysis summary                                                                                                 | the same                                                               | `human-check` |
| `human-check`      | the human check before costly work                                                                                   | Turnstile keys                                                         |               |
| `contact`          | the contact form                                                                                                     | a mail sender and its credentials                                      | `human-check` |
| `orcid`            | claiming works on ORCID                                                                                              | an ORCID member API client                                             |               |
| `analytics`        | page analytics                                                                                                       | the operator's own property                                            |               |
| `fetch-by-url`     | the three uploads by address: the interactors' tuple URL and PSICQUIC URL, the analysis service's identifiers by URL | an operator who accepts the server fetching addresses visitors give it |               |
| `expression`       | the Expression tab                                                                                                   | the expression tables (bundled only if the licence check allows)       |               |
| `tissue`           | tissue analysis                                                                                                      | the experiment digester image (until it is required)                   |               |
| `mcp`              | the MCP server for AI assistants                                                                                     | nothing outside; off because it lets a client run analyses             |               |

**The analysis report** is not a part of its own: its human check is turned off only by the
explicit setting `REPORT_HUMAN_CHECK=off`, never by a missing secret. With `REACTOME_BIND`
other than loopback the script refuses `off`, and reports stay unavailable unless
`human-check` is on (FR-019, research R10).

Each part has a section in `deploy/selfhost/README.md` and the site's guide: what it does,
what it needs, the settings, and how to check it works. A part never turns on another; the
`Requires` column is checked, not acted on.

The parts that reach outside hosts in normal mode (structures, embeds, literature, PSICQUIC,
IDG) become switches only in the later offline mode, whose inventory is research R5.
