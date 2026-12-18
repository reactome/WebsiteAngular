# Contract: caching labels on content API answers

This applies to every answer node gives under `/ContentService/`. Java's answers, and those of the AnalysisService, are not changed.

## Headers

| Situation                                                                                                                                                                                       | `Cache-Control`                               | `X-Cache-Rule`     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------ |
| A GET or HEAD in standard form, answered 200                                                                                                                                                    | `public, max-age=3600, s-maxage=31536000`     | `standard`         |
| A GET or HEAD with a trailing slash: `301` to the URL without it, built from the path and query as sent (not for a raw `#` or a malformed escape)                                               | `no-store` (`private, no-store` with a token) | `redirect`         |
| A `token` query parameter, whatever else holds                                                                                                                                                  | `private, no-store`                           | `token`            |
| An endpoint marked private                                                                                                                                                                      | `private, no-store`                           | `endpoint`         |
| An endpoint marked never cached                                                                                                                                                                 | `no-store`                                    | `endpoint`         |
| Any status other than 200 (304 excepted)                                                                                                                                                        | `no-store`                                    | `status`           |
| POST, or any other method an endpoint answers                                                                                                                                                   | `no-store`                                    | `method`           |
| A query parameter that is undeclared, repeated (not a list) or has an invalid value                                                                                                             | `no-store`                                    | `parameter:<name>` |
| A path variable not in a standard form                                                                                                                                                          | `no-store`                                    | `path:<variable>`  |
| A 200 shaped by the request's `Accept` (#953): from a mapping tried after another of the path refused it, or under a negotiated type carrying its parameters (a charset), its quality aside     | `no-store`                                    | `accept`           |
| A GET or HEAD in standard form answered 200 with an empty answer (no body, empty text, `[]`)                                                                                                    | `no-store`                                    | `empty`            |
| A fixed part of the path not in standard form (encoded letters)                                                                                                                                 | `no-store`                                    | `form`             |
| Answered before reaching an endpoint: a preflight (OPTIONS), the Tomcat-style 400, Spring's 404 for `//` or a raw `;`, the catch-all 404, a 405, a 406, a deep-query 503, an unexpected failure | `no-store`                                    | `default`          |

A 304 from Express keeps the label of the 200 it stands for.

The API page roots (`/ContentService`, `/ContentService/`, `/AnalysisService`, `/AnalysisService/`) are served by the site server, not node, and send `Cache-Control: no-store`.

## Invariants

- No answer under `/ContentService/` that node writes is without a `Cache-Control` header.
- A label never changes the status or body. Every ported endpoint stays byte-identical to Java (spec FR-007).
- `public` is given only to a 200 on GET or HEAD.

## What the Cloudflare Cache Rule must be (outside this repo; issue #527)

- **Eligible for cache:** `/ContentService/*`, leaving out the four root paths.
- **Edge TTL:** "Use cache-control header if present, bypass cache if not" -- exactly that option. The other option, "…use default Cloudflare caching behavior if not", would cache every Java answer, which carries no header, on Cloudflare's default TTLs. **Browser TTL:** respect origin.
- **No status-code TTL.**
- **Cache key:** sort the query string.
- **Smart Tiered Cache:** on (Smart Topology, under Smart Shield in Cloudflare's current dashboard). Not found on 18 Dec 2026; to be looked for again (T032, `tools/content-node/CACHING.md`).
- **Release day:** purge by prefix, `/ContentService/`.
