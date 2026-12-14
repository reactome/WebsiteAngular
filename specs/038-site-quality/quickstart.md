# Quickstart: checking accessibility, search and sharing, and error pages

## 1. Automated (every pull request)

- **The accessibility check**: `npx playwright test e2e/accessibility --project=code`.
  It walks [contracts/accessibility-check.md](contracts/accessibility-check.md)'s
  page list in four views against the recordings and compares with
  `e2e/accessibility/known-problems.json`. After a fix lowers a count:
  `node e2e/accessibility/update-known.ts` and commit the list.
  - Prove it fails: remove the `aria-label` from the header's search button; the
    check fails naming `button-name`, the page and the view. Restore it.
  - Prove the ratchet holds both ways: fix one known problem without updating the
    list; the check fails asking for the update.
- **The keyboard test**: `npx playwright test e2e/keyboard.spec.ts --project=code`.
  Prove it fails: set `outline: none` on the header's menu buttons' focus style;
  the focus-visible step fails.
- **The head**: `npx vitest run tools/site-head projects/website-angular/src/scripts/serve-prod.spec.ts`.
  A fixture build is served and fetched without scripts; each address kind in
  [contracts/head.md](contracts/head.md) is read. Prove it fails: return the
  page unchanged from the head step; every assertion on title and description
  fails.
- **The states**: `npx playwright test e2e/state-messages.spec.ts --project=code`.
  Each state of research R6 is opened with its failure simulated (`page.route`
  answering 503, 504, 404, or aborting) and its words and role are read against
  [contracts/messages.md](contracts/messages.md). Prove it fails: answer a detail
  page's request with 503 against today's code; it says "Entity not found".

## 2. Served HTML, by hand (the test site)

```bash
SITE=https://<the test site>
for p in / /about/what-is-reactome /content/detail/R-HSA-109581 /PathwayBrowser/R-HSA-109581 /no-such-page; do
  curl -s -o /dev/null -w "%{http_code} $p\n" "$SITE$p"
  curl -s "$SITE$p" | grep -o -E '<title>[^<]*</title>|<meta (name|property)="(description|og:[a-z:]+|twitter:card)"[^>]*>|<link rel="canonical"[^>]*>'
done
```

Expected: each page's own title and description, an `og:image` that answers
`image/png`, the canonical address, and `404` for the last.

## 3. Walks (once, after the release, on the public site)

- Paste a pathway's address into the common chat and social sites' composers
  and check the card: name, summary, diagram picture.
- Run the home page and three pathway pages through a structured-data validator
  (schema.org's validator and Google's rich results test): no errors.
- Submit the sitemap in the search engines' webmaster consoles; after a week,
  check that the content pages and a sample of pathways are indexed with their
  own titles. (A step for whoever holds those accounts.)
- With a screen reader (VoiceOver on macOS or iOS, NVDA on Windows), walk the
  home page, a pathway's page, a search and an analysis; note anything the check
  and the keyboard test missed as new tasks here.
