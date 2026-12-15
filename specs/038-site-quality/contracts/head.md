# Contract: what a page's head carries, the robots file and the sitemap

What the server sends for each kind of address, before any script runs, and what
the site keeps current as a reader moves around without a reload. `ORIGIN` is
the deployment's public origin (the public site's address on production; each
deployment's own elsewhere, so a test site's canonical addresses never name the
public site). Values are HTML-escaped where they are inserted.

## The head, by kind of address

| Address                                                       | `<title>`                                         | description                                                                         | picture                                                   | canonical                                                 |
| ------------------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------- |
| `/`                                                           | `Reactome Pathway Knowledgebase`                  | the site's description (below)                                                      | default card                                              | `ORIGIN/`                                                 |
| a content page (`/about/…`, `/documentation/…`, news, …)      | `pageTitle(title, section)`, as the tab shows now | the page's `description` frontmatter if any, else its first paragraph as plain text | default card                                              | `ORIGIN/<path>`, no trailing slash, legacy paths resolved |
| a route with a fixed `title` (`/download-data`, `/idg`, …)    | `pageTitle(route title)`                          | the site's description                                                              | default card                                              | `ORIGIN/<path>`                                           |
| `/content/detail/<stId>` (event, entity)                      | `pageTitle("<displayName> (<stId>)")`             | the summation, plain text, cut at a word at about 160 characters                    | the pathway's card (below) where it has one; else default | `ORIGIN/content/detail/<stId>`                            |
| `/content/detail/<dbId>` or a legacy form                     | as for its stable id                              | as for its stable id                                                                | as for its stable id                                      | the stable id's address (constitution IV)                 |
| `/PathwayBrowser/<stId>` (query ignored)                      | `pageTitle(displayName, "Pathway Browser")`       | as the detail page                                                                  | as the detail page                                        | `ORIGIN/PathwayBrowser/<stId>`                            |
| `/content/query?q=…`, `/PathwayBrowser` without an id, others | the route's title or the site's                   | the site's description                                                              | default card                                              | the path without the query                                |
| an address that is not a page                                 | `pageTitle("Page not found")`                     | none                                                                                | none                                                      | none; status 404, `noindex`                               |

`pageTitle` is `projects/website-angular/src/utils/page-title.ts`'s, so the
server and the tab never disagree. The site's description is one sentence, kept
in one place, read by both the server and the site:

> Reactome is a free, open-source, curated and peer-reviewed pathway database,
> with tools to visualise, interpret and analyse pathway knowledge.

An object's head waits 1.5 s at most for the content service, then is sent with
the default head. Its answer is kept a day, its own "not found" five minutes and
a failure one minute, and at most 16 requests to it run at once: past that, the
page is sent with the default head and a 200, never a 404. A path that starts
with `//` is read as the path with one slash, never as a host.

## The tags

```html
<title>…</title>
<meta name="description" content="…" />
<link rel="canonical" href="…" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Reactome" />
<meta property="og:title" content="…" />
<!-- the title without " · Reactome" -->
<meta property="og:description" content="…" />
<meta property="og:url" content="…" />
<!-- the canonical address -->
<meta property="og:image" content="…" />
<!-- absolute; PNG or JPEG -->
<meta property="og:image:width" content="1200" />
<!-- width and height: where the card's size is known -->
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="…" />
<meta name="twitter:card" content="summary_large_image" />
<script type="application/ld+json" id="structured-data">
  …
</script>
<!-- the home page, pathways, entities and articles only -->
```

Twitter's own title, description and picture tags are not added: its cards read
the Open Graph tags when its own are missing.

## Pictures

- **Default card**: `assets/share/reactome-card.png`, 1200 × 630, the Reactome
  logo on the site's background, made by a script from the committed logo files
  (as spec 036's icons are).
- **A pathway's card**: a JPEG of its illustration where it has one
  (`hasEHLD`), `ORIGIN/RenderService/render/<stId>.jpeg?maxSize=1200`, 1200 × 750;
  else a PNG of its diagram (`hasDiagram`),
  `ORIGIN/RenderService/render/<stId>.png?maxSize=1200`, at most 1200 px on the
  longer side, its size left out (`og:image:width` and `og:image:height` are not
  written: it follows the layout); else the default card. Both read from the
  content service's answer the head already waits for; the picture itself is
  only named, never waited on (research R8). Link-card readers do not read SVG,
  and give up within a few seconds, so the render service sends exactly these
  addresses `public, max-age=3600, s-maxage=31536000`, kept at the edge until
  the release purge, and every other figure `private, no-cache`
  (`tools/render/params.ts`, `figureCacheControl`).

## Structured description (Bioschemas, research R7)

Home page, `DataCatalog` (profile `0.3-RELEASE-2019_07_01`):

```json
{
  "@context": ["https://schema.org", { "dct": "http://purl.org/dc/terms/" }],
  "@type": "DataCatalog",
  "dct:conformsTo": { "@id": "https://bioschemas.org/profiles/DataCatalog/0.3-RELEASE-2019_07_01" },
  "@id": "ORIGIN/",
  "name": "Reactome",
  "description": "<the site's description>",
  "url": "ORIGIN/",
  "keywords": ["pathways", "reactions", "biological processes", "systems biology"],
  "license": "https://creativecommons.org/publicdomain/zero/1.0/",
  "provider": { "@type": "Organization", "name": "Reactome", "url": "ORIGIN/" },
  "dataset": { "@type": "Dataset", "name": "Reactome pathways", "url": "ORIGIN/PathwayBrowser" }
}
```

A pathway's page, `Dataset` (profile `1.0-RELEASE`):

```json
{
  "@context": ["https://schema.org", { "dct": "http://purl.org/dc/terms/" }],
  "@type": "Dataset",
  "dct:conformsTo": { "@id": "https://bioschemas.org/profiles/Dataset/1.0-RELEASE" },
  "@id": "ORIGIN/content/detail/<stId>",
  "identifier": "<stId>",
  "name": "<displayName>",
  "description": "<summation, plain text, at least 50 characters>",
  "url": "ORIGIN/content/detail/<stId>",
  "keywords": ["pathway", "<species name>"],
  "license": "https://creativecommons.org/publicdomain/zero/1.0/",
  "isAccessibleForFree": true,
  "version": "<release number>",
  "isPartOf": { "@type": "DataCatalog", "@id": "ORIGIN/", "name": "Reactome" },
  "includedInDataCatalog": { "@type": "DataCatalog", "@id": "ORIGIN/", "name": "Reactome" },
  "creator": { "@type": "Organization", "name": "Reactome" },
  "publisher": { "@type": "Organization", "name": "Reactome", "url": "ORIGIN/" },
  "citation": ["<the pathway's literature references' DOIs or PubMed addresses, where it has any>"]
}
```

The `@context` also maps `dct` to `http://purl.org/dc/terms/`, and the profile
is named as an address (`@id`), as Bioschemas' validator reads it. A summary
shorter than the profile's 50 characters is followed by the object's type and
species ("A pathway in Homo sapiens, curated and peer-reviewed in Reactome.") so
the field is still valid. `version` is the content service's database version,
left out when it cannot say within the page's 1.5 s.

**Curators** (decision of 14 Dec): a pathway names its curated authors as
`creator` (`Person`, with the ORCID iD as `@id` where present) and its reviewers
and editors as `contributor`, Reactome as `publisher`, from the edits of the
content service's answer. The flat `/data/query/{id}` answer the server reads
writes each edit without its authors, so today every pathway's `creator` is
Reactome, and the site's head service names nobody either, so the two agree; the
mapping is in `structured-data.ts` (`curatorsOf`), tested with placeholder people.

**Entities and articles** (added 14 Dec): an entity's detail page is described
as its kind, Reactome's alone: a protein (`EntityWithAccessionedSequence`) as
Bioschemas `Protein` (0.11-RELEASE), a small molecule (`SimpleEntity`) as
`MolecularEntity` (0.5-RELEASE), a complex as schema.org's `BioChemEntity` (no
profile describes one), each with `identifier`, `name`, `description` (the rule
above), `url`, `taxonomicRange` (its species) and `subjectOf` Reactome's
catalogue. A news story or research spotlight is a schema.org `Article`:
`headline`, `description`, `url`, `image` (the card), `datePublished` (its
`date`, as written), `author` (its byline as a `Person`, or Reactome without one
or with one naming Reactome) and `publisher` Reactome. Reactions and other
objects get no structured description in this spec.

The server writes it (`tools/site-head/head.ts`), and the site keeps it current
as a reader moves around (`utils/page-head.ts`), in one element replaced in
place by its id; both make it with `utils/structured-data.ts`.

## robots.txt

On the production profile only:

The old site's file with its dead paths dropped (T033;
`documentation/declared-differences.md`, "Web server: robots file and sitemaps"):
one `*` group refusing the Analysis Service, the ContentService's exporter,
citation export and search, the old site's API, search, the schema pages and
`REACT_` ids, with `Crawl-delay: 10`; the scrapers the old file refused, refused
(Bing let in, 13 Dec 2026); and

```text
Sitemap: https://reactome.org/sitemapindex.xml
Sitemap: https://reactome.org/sitemap-pages.xml
```

the second added with T022. The named AI and SEO crawlers stay refused by nginx
(`block-ai-crawlers.conf`), as now, whatever the file says. Every other
deployment keeps today's file (`Disallow: /`), unchanged.

## The sitemaps

- `/sitemapindex.xml` and `/sitemap/sitemap_<n>.txt.gz`: the release's, made by
  the search indexer (every human stable id as its detail page, one address a
  line, at most 50,000 a file), kept in the download site's `<release>/sitemap/`
  folder and served by nginx at these addresses for the release the server names
  (`deploy/nginx/common/download-proxy.conf`, T033). Any other name under
  `/sitemap/` is a 404.
- `/sitemap-pages.xml` (T022): on the production profile only (elsewhere, 404;
  503 while the build's page index cannot be read), every content page and
  every route with a fixed title (but the not-found page and those robots.txt
  refuses), at its canonical address, as a sitemaps.org
  0.9 `urlset`. A page whose content file has a `date` carries it as
  `<lastmod>` (a date, or a date and time with its zone, as written); a page
  without one has no `<lastmod>`. XML rather than a plain list of addresses
  (the first plan) so that a new or changed article is noticed by its date.
  Made from the build's page index (`site-search-index.json`) when the server
  starts: an article added to the content is listed once the site with it is
  deployed, and nothing is kept by hand.

Every address listed answers 200, and none is a database id.
