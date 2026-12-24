# Contract: optional parts

Each is off unless named in `REACTOME_OPTIONAL` with its settings present. Off, the site does
not offer it and no service calls out for it (FR-015, FR-017). On with a missing or wrong
setting, it answers 503 and its panel says it is unavailable.

| Name               | What it is                         | Needs                                                            |
| ------------------ | ---------------------------------- | ---------------------------------------------------------------- |
| `gsa`              | ReactomeGSA analyses               | a ReactomeGSA server the operator may use                        |
| `chat`             | the chatbot and its handoff        | a chatbot deployment of the operator's own                       |
| `search-answer`    | the search page's AI answer        | an answer service and its keys                                   |
| `analysis-summary` | the analysis summary               | the same                                                         |
| `human-check`      | the human check before costly work | Turnstile keys                                                   |
| `contact`          | the contact form                   | a mail sender and its credentials                                |
| `orcid`            | claiming works on ORCID            | an ORCID member API client                                       |
| `analytics`        | page analytics                     | the operator's own property                                      |
| `psicquic`         | interactors from PSICQUIC services | outside network access                                           |
| `literature`       | literature lookups (Europe PMC)    | outside network access                                           |
| `idg`              | the IDG pairwise panel             | outside network access                                           |
| `expression`       | the Expression tab                 | the expression tables (bundled only if the licence check allows) |
| `structures`       | structure videos                   | outside network access, or the videos copied locally             |
| `tissue`           | tissue analysis                    | the experiment digester image (until it is required)             |
| `mcp`              | the MCP server for AI assistants   | nothing outside; off because it lets a client run analyses       |

Each has a section in `deploy/selfhost/README.md` and the site's guide: what it does, what it
needs, the settings, and how to check it works. An optional part never turns on another.
