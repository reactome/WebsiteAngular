# Headless render

Renders a pathway to SVG, PNG, PDF, animated GIF or PowerPoint from outside the
browser, by driving the site's own render page.

```bash
node tools/render/render.ts --pathway R-HSA-73857 --format svg --out out.svg
node tools/render/render.ts --pathway R-HSA-109606 --format pdf --token "$ANALYSIS_TOKEN"
node tools/render/render.ts --pathway R-HSA-109606 --format gif --token "$ANALYSIS_TOKEN"
node tools/render/render.ts --pathway R-HSA-73857 --format pptx --out slide.pptx
node tools/render/render.ts --format svg --out genome-wide.svg     # no pathway
```

| flag               | meaning                                                  |
| ------------------ | -------------------------------------------------------- |
| `--pathway`        | stable id; omit for the genome-wide view                 |
| `--format`         | `svg`, `png`, `pdf`, `gif` or `pptx` (default `svg`)     |
| `--token`          | analysis token, to render with the analysis overlay      |
| `--base`           | site to render against (default `http://localhost:4200`) |
| `--scale`          | raster scale factor (default 2; GIF never exceeds 1)     |
| `--delay`          | GIF milliseconds per frame (default 1000)                |
| `--max-size`       | GIF longest side in pixels (default 2000)                |
| `--no-subpathways` | leave out sub-pathway tints and labels                   |
| `--select`         | frame the figure on one event                            |
| `--highlight`      | events to mark on the whole diagram, comma-separated     |
| `--species`        | genome-wide only: whose overview, by taxId               |
| `--out`            | output path                                              |

## Framing one event, or marking several

`select` and `highlight` (the service's query parameters, and the CLI's flags)
draw different figures, and the service refuses both together. `select` frames
the figure on one event: what a reaction page wants. `highlight` marks events as
selected on the whole diagram and frames nothing: what ContentService's
`/exporter/diagram/<id>.<ext>` has always answered for a subpathway (its
parent's diagram, its reactions selected) or a reaction (the diagram that holds
it). content-node resolves those ids (graph-core's DiagramRepository) and asks
for the diagram with `highlight` (#273).

## Whose overview

The genome-wide view is the species overview, the Reacfoam (Voronoi) map, of
the site's default species unless `species` names another by taxId
(`/render/genome-wide.svg?species=10090`). It is refused with a pathway, which is
its own species. The page reports which species it drew, and a render is
refused unless that is the one asked for: a site too old to know `species`
draws the default one, which would otherwise come back as a success.
content-node answers `/ContentService/exporter/voronoi/<species>.<ext>` with it,
and redirects the old `/exporter/fireworks/<species>.<ext>` there (spec 006
T093).

## A reaction's own layout

`layout=reaction` draws a reaction's own layout, the figure the reaction page
shows, rather than the diagram that holds it. content-node answers
ContentService's `/exporter/reaction/<id>.<ext>` with it, in every format Java
drew (png, jpg, jpeg, svg and a still gif), with Java's `quality` as `scale`
(spec 006 research D24). The view is never coloured by an analysis and marks
no selection, so content-node asks for neither.

## The theme is an explicit choice

Light unless `?dark=true`. Not a preference to inherit: `DarkService` defaults
from `localStorage`, and failing that from the browser's `prefers-color-scheme`,
so a renderer that took either would produce different figures on different
machines — and a cache keyed on the request would happily serve one for the
other.

Dark is plumbed through and cached separately, but it is worth knowing what it
gives you: the dark palette is designed for the screen, with the app's own dark
chrome around it. As a standalone figure it reads as muddy — pale mauve
compartments, and sub-pathway labels whose dark halos exist to sit on a dark
canvas. Nothing in the download panel offers it, deliberately.

## GIF and PowerPoint

These are the two formats the Java exporter still owned, and they are the two
that most obviously looked like the old site.

**GIF is the expression animation.** One frame per sample of an expression
analysis, 1s each, looping; with no token it is a single frame, which is what a
`.gif` of a plain diagram means. Encoding happens inside the browser: a frame of
a diagram is tens of megabytes of pixel data and there is one per sample, so
shipping them out to be assembled costs far more than the finished file. The
palette is built from every frame, not the first — one frame's palette shifts
colours on samples whose values land elsewhere on the scale — which is why the
frames are drawn twice and never accumulated.

It renders at the diagram's own size, because that is where its labels are
legible: a pathway's coordinate space is around 6000px wide and its font sizes
are chosen for 1:1, so fitting it into 2000px scaled 8pt type to under 3pt. The
words were unreadable and the arrows were soft.

That is affordable because **frames are differenced**. 255 palette colours are
used for the picture and one index is kept back to mean "unchanged"; every pixel
equal to the previous frame becomes that index, written with disposal 1 so the
previous frame shows through. Between two samples only the node fills differ —
compartments, edges and every label are identical — and a long run of one
repeated index is what LZW compresses best. R-HSA-109606 over four samples:
**3.1 MB undifferenced at full size, 966 KB differenced**, against 735 KB for the
unreadable 2000px version. Three times the resolution for 30% more bytes.

Illustrated pathways animate too, through `EhldService.rasterise`. An EHLD is
inline SVG, and its styling comes from the page's stylesheets rather than the
markup, so it has to be inlined before a serialised copy means anything.

**PPTX is built out of shapes** — one per compartment, connector, entity and
sub-pathway tint, editable the moment the file opens. Curators reported that
"the whole pathway diagram is treated as a single item", which is what a slide
holding one picture is, however good the picture.

The page decides every position, colour, opacity, dash and font from the live
style and hands them over as `RenderShapes`; `pptx.ts` is the OOXML spelling of
a rectangle and nothing more, so it is not a second opinion about what the
diagram looks like. R-HSA-109606 comes out as **635 shapes in 32 KB**, against
976 shapes in 74 KB from the Java exporter and 1.5 MB for the picture version.
The slide is the size of the diagram, as production's is, so labels land at 5–53pt
rather than the 1.65pt that fitting a 5976px diagram onto a 13.3in slide gives.

Arrowheads are geometry rather than OOXML line ends. The diagram draws four and
three of them mean something a triangle does not — catalysis is a hollow circle,
positive regulation a hollow triangle, negative regulation a bar across the line
— while a line end is always filled and always the line's own colour, and has no
spelling for a bar at all. Drawn as line ends, inhibition came out as activation.

Glyph bodies come from the images the style draws them with. A complex, a set
and a gene set `background-opacity: 0` and carry their whole body in a
`background-image`, so reading `background-color` alone exported 65 of this
diagram's 203 nodes as empty outlined rectangles. Those images are SVG markup
rather than rasters, so the path is flattened with the browser's own geometry
(`getPointAtLength`, which walks arcs exactly), simplified, and handed over as a
closed filled polygon — a shape the exporter already knew how to write. Each
image keeps its own position and size, a masked outline is clipped to the pieces
the mask reveals, and the contents of `defs`, `clipPath` and `mask` are
definitions rather than content and are not drawn.

One thing a slide of shapes does not carry yet:

- **Rounded corners on connectors.** Edges with weights use `round-segments`;
  the export draws the same points with square corners.

Views that are not made of shapes fall back to the picture: an illustration is
artwork, and the genome-wide view draws to a canvas. That view cannot produce a
PNG at all, so its slide carries the SVG alone.

The genome-wide view has no GIF: it draws to a canvas through FoamTree with no
per-sample frame capture. It says so rather than producing a still.

## Changing an exporter

Two things are easy to miss, and both leave the site serving the old artefact
while the code and its tests say otherwise:

- **The service holds the code in memory.** It is a long-running node process,
  so editing `pptx.ts` changes nothing until it is restarted. A download taken
  from the site is the only check that says whether the running service has your
  change — the CLI reads the files from disk and will happily agree with you.
- **The cache is keyed on the request, not on the code.** Bump `CACHE_KEY` in
  `service.ts` when the output of a format changes, or every diagram rendered
  before your change keeps its old file.

## Why this exists

Server-side artefacts are produced today by Java libraries (`diagram-exporter`,
`reaction-exporter`, `event-pdf`) that reimplement the drawing. That is why a
PDF from the content service looks like the old site, and it is a standing
source of divergence — the same class of problem as the `arcTo` stub that
squared off every rounded node in the SVG export for months.

Rendering through the site's own page means there is one renderer. Whatever a
curator sees is what the file contains.

The CLI came first deliberately, with no queue, cache or HTTP API, so that the
cost of a render and the fidelity of an analysis overlay were measured before
anything was designed around them. `service.ts`, below, is what those numbers
argued for.

## Measured on this host

| what                                  | time     | output               |
| ------------------------------------- | -------- | -------------------- |
| R-HSA-73857 → SVG                     | 4.6–4.9s | 707 KB, 410 elements |
| R-HSA-73857 → PNG (scale 2)           | 5.6s     | 7.1 MB               |
| R-HSA-73857 → PDF                     | 5.6s     | 344 KB               |
| R-HSA-109606 + expression token → SVG | 6.7s     | 806 KB, 431 elements |
| R-HSA-2219528 (illustration) → SVG    | 3.5s     | 246 KB               |
| R-HSA-109606 + token → GIF, 4 samples | 10–12s   | 735 KB, 2000×1121    |
| R-HSA-109581 (illustration) → GIF     | 3.1s     | 276 KB, 1600×1000    |
| R-HSA-109606 → PPTX                   | 4.8s     | 988 KB               |

The analysis overlay renders correctly: not-found nodes grey, hits carrying
their expression bars in the palette colours. Checked per frame rather than by
file size — PMAIP1 goes from dark purple at 0.2 to bright green at 5.2 across
the four samples, matching the dataset. Uncapped, that GIF was 3.1 MB at
5976×3350: a diagram's own coordinate space is large and a GIF pays for it once
per frame.

## The render page

`/PathwayBrowser/render` and `/PathwayBrowser/render/:pathwayId`, from
`projects/pathway-browser/src/app/render/`. It draws the diagram, illustration
or genome-wide view with no navigation or panels, and announces completion via
`data-render-ready` on its host plus `window.__renderState`. Callers ask the
page for the artefact through `window.__renderExport`, rather than reaching into
cytoscape themselves.

Readiness is a signal, not a delay, because a diagram fetches its layout, its
overlays and its fonts and no fixed wait is both correct and quick. Two things
made that harder than expected, and a third was found late, and all are worth
knowing if you touch it:

- The diagram component draws the **legend** as a second cytoscape instance,
  which appears well before the pathway. Any check that accepts "a canvas exists
  inside `cr-diagram`" reports ready while the diagram is still empty.
- The diagram will not load at all until something calls
  `EventService.setDiagramPathway`, which only the viewport used to do. Without
  it the page renders the legend and nothing else.
- With a token, every view is drawn **before** its analysis colouring arrives,
  and a result holding one resource besides TOTAL is loaded a second time for
  that resource, as the pathway browser shows it. Until v12 the page was ready
  as soon as something was drawn, so a figure could be cached uncoloured or
  coloured for TOTAL. It now waits until the view carries the result it settles
  on, and says which in `__renderState.analysis`; a token whose result cannot be
  read is an error, not an uncoloured figure.

## Two traps in the genome-wide view

Both cost time, and neither is a bug in Reacfoam.

`SvgExporterService.exportReacfoam` resolves to a **blob URL, not markup** — the
download button hands it straight to an anchor, so nothing in the app ever needed
the string. Treating the return value as SVG yields exactly 63 characters, which
is a URL. The render page fetches the blob and releases it.

Readiness has to wait for FoamTree's **geometry**, not its data. The tree holds
its groups well before relaxation has laid them out, and exporting in that window
produces a valid SVG of zero width. The check reads
`tree.get('geometry', tree.get('dataObject'))` — the same thing the exporter
reads — which is the general lesson: gate on what the consumer needs, not on a
proxy for it.

## The service

`tools/render/service.ts` serves the same renders over HTTP.

```bash
node tools/render/service.ts
curl -o out.svg 'http://127.0.0.1:4310/render/R-HSA-73857.svg'
curl -o out.pdf "http://127.0.0.1:4310/render/R-HSA-109606.pdf?token=$ANALYSIS_TOKEN"
curl -o gw.svg  'http://127.0.0.1:4310/render/genome-wide.svg'
curl -o out.gif  "http://127.0.0.1:4310/render/R-HSA-109606.gif?token=$ANALYSIS_TOKEN"
curl -o out.pptx 'http://127.0.0.1:4310/render/R-HSA-109606.pptx'
curl -s http://127.0.0.1:4310/health
```

| variable              | default               |                                                                                                                            |
| --------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `RENDER_PORT`         | 4310                  |                                                                                                                            |
| `RENDER_HOST`         | 127.0.0.1             | set `0.0.0.0` only behind something that decides who may cause work                                                        |
| `RENDER_BASE`         | http://localhost:4200 | site to render against                                                                                                     |
| `RENDER_CACHE`        | `.render-cache`       |                                                                                                                            |
| `RENDER_CACHE_KEY`    | the code's (`v14`)    | override only to invalidate by hand; the code bumps it when output changes                                                 |
| `RENDER_CACHE_MAX`    | 2 GB                  | bytes of figures kept; 0 keeps everything. The cache cannot be turned off: for a cold run, give a fresh `RENDER_CACHE_KEY` |
| `RENDER_CONCURRENCY`  | 2                     | simultaneous renders                                                                                                       |
| `RENDER_QUEUE`        | 8                     | pending renders before 503                                                                                                 |
| `RENDER_TIMEOUT`      | 45000                 | ms before a render is abandoned                                                                                            |
| `RENDER_FILES`        | unset                 | a folder laid out as the download site; see below                                                                          |
| `RENDER_REUSE`        | on                    | holds loaded pages between figures (see below); `off` draws each on a fresh page                                           |
| `RENDER_REUSE_MAX`    | 200                   | figures a held page draws before it is replaced                                                                            |
| `RENDER_REUSE_MEMORY` | 0.5                   | share of the memory limit past which a page is closed after its figure, not held; see below                                |
| `RENDER_OUTSIDE`      | unset                 | `allow` lets the page's requests to other hosts through; unset, the service answers them (see below)                       |
| `RENDER_FOAMTREE`     | unset                 | the server's licensed FoamTree build, for the overview, used if it is there at the start; see below                        |

**Held pages** (spec 018). Loading the render page is most of a figure's time:
starting the site's code, not fetching it. By default (`RENDER_REUSE=off` turns
it off) the service keeps a page that has drawn a figure, one per concurrent render, each in a
browser context of its own, and moves it to the next figure inside the app
(`window.__renderNavigate`) instead of loading it again. The render page
recreates its component on each move and resets what outlives it, so a figure
is drawn as a fresh page draws it. A page is replaced, never drawn on again,
when its figure failed, timed out or reported a problem in the page (an error
thrown and not caught, or a release file left unanswered), or when its renderer
crashed while it was held. Console errors alone do not replace it: the figures
that log them (a 404 for a picture, "Missing graph data for node" in a disease
reaction) log them on a fresh page too, and the log line still counts them.
Either way the request is answered as it is with reuse off. When the browser
goes, every held page goes with it. A page that cannot be moved (a PDF
is printed in its place; a site built before the entry point has none) is
closed too. So is a page that has drawn `RENDER_REUSE_MAX` figures. When a
figure leaves the service past `RENDER_REUSE_MEMORY` of its memory limit (read
from its cgroup: the container's, or the nearest limit above the process; with
none, only the count applies), the page is closed if it has drawn more than one
figure and no page was closed for memory in the last `RENDER_CONCURRENCY`
figures: one page a round, since a page closed gives its memory back only once
it has gone, and one new to its first figure would hold as much again. Past a
quarter of the way from `RENDER_REUSE_MEMORY` to the limit, every page is closed
after its figure. So is a page whose site build, the render page's main
script, is no longer the one the site serves (read from `RENDER_BASE` at most
once a minute). In each case the next figure loads a new page. Off, every figure
has a fresh page; `tools/render/reuse-compare.ts` compares the two.

`/health` says `reuse`, and with it on, four more (`specs/018-render-page-reuse/contracts/health.md`):
`reused`, the figures drawn on a held page; `pages`, the pages held now;
`replaced`, the pages closed since the start by why (`failure`, `browser`,
`count`, `memory`, `build`); and `site`, the site's build as last read from
`RENDER_BASE` (null before the first read, or when it could not be read),
which a page's own build is compared with. Asking `/health` reads it, at most
once a minute and without waiting for it. With reuse off the four are absent,
not zero: there are no pages to count.

**The release's files.** The render page fetches a diagram's layout
(`{release}/diagram/{id}.json`, `.graph.json`) and an illustration
(`{release}/ehld/{id}.svg`) from the download site, as a reader's browser does.
With `RENDER_FILES` set (`--files` for the CLI), every request the page makes to
the download site is answered from that folder instead, laid out as the site is
(`<folder>/98/diagram/R-HSA-73857.json`), and a file the folder lacks is a 404,
never a request to the site. Set it for any bulk run, and for a release's own
figures, whose files are not on the download site until the release is
published. In a container, mount the folder read-only and point the variable at
it:

```sh
docker run ... -v /path/to/release-files:/files:ro -e RENDER_FILES=/files registry.invalid/render:main
```

A file missing from the folder is not reported as such by the page: the render
waits out `RENDER_TIMEOUT`. So check the folder holds every file before a bulk
run. The service refuses to start if `RENDER_FILES` is not a directory, and
`/health` says which source is in use (`files`). A link inside the folder is
followed only if it stays inside it.

Only requests to the download site are answered from the folder; a deployment
whose profile takes its assets from the site's own host (`assetsFromHost`,
`downloadBase`) is not redirected. The page also asks the download site for
icons and structure films, which the render page does not draw; from a folder
without them they are 404s. Figures cached from the download site and from a
folder have different cache keys, so switching `RENDER_FILES` on or off never
serves one for the other.

**Other hosts** (spec 018 T018). The render page is the whole site, and as it
draws it asks other hosts what a reader's browser would: a diagram's ChEBI
structures (one request a small molecule, about 60 for R-HSA-381753), the font,
and the structure viewer's script and stylesheet from a CDN. The service answers
them itself (`tools/render/outside.ts`), so a release's figures step sends no
load outside: a ChEBI structure with an empty answer, which the diagram treats
as a structure ChEBI does not have (the structures are laid over the canvas and
are never in a figure); anything else is fetched once and kept in memory. A
refusal would do as well for the figure, but the page logs it as an error and a
page that logs one is replaced. `/health`'s `outside` counts what was answered
and what was fetched. `RENDER_OUTSIDE=allow` lets them through, as a browser's.

**The licensed FoamTree** (spec 038 T040). The overview asks the site for
`/reacfoam/foamtree-licensed.js` and, where that is not FoamTree, draws with
the public build, which shows FoamTree's logo. On a server that holds a licence,
nginx serves the licensed build from the server's own folder
(`deploy/nginx/site-local-examples/README.md`); the render page is opened on the
site, not through nginx, so it would never find it. With `RENDER_FOAMTREE`
naming the file (`--foamtree` for the CLI), the service answers that one request
from it (`tools/render/foamtree.ts`), and the overview's figures (PNG, SVG,
PowerPoint, the analysis report's) are drawn without the logo, as readers see
the overview on that server. Compose mounts the `reacfoam/` subfolder of the
folder nginx reads (`NGINX_SITE_LOCAL`), read-only and nothing else of it, at
`/reacfoam`, and sets `RENDER_FOAMTREE=/reacfoam/foamtree.js`, so a server needs
nothing more than that file. On a server whose folder has no `reacfoam/`, Docker
makes it, empty, which is harmless: nginx includes only the folder's `.conf`
files, and an empty `reacfoam/` is a server without a licence.

The file is looked for once, when the service starts, and the start's log says
which build the overview is drawn with. Not there, the request goes to the site
as before, whose 404 means the public build: a server without a licence names
the same place and has nothing in it, so that is not a mistake (the CLI, asked
for a file by name, refuses one that is not there). A file added later is used
from the next start. With it, an overview's cache key is not the public
build's, nor another licensed build's (it holds a digest of the file's bytes,
read once at the start), so none is served for another; diagrams and illustrations keep
their keys, as they draw no FoamTree. An overview the page reports drawing with
the public build (`data-foamtree` on `cr-reacfoam`), because the file has gone
or is not FoamTree, is answered all the same (a logo is no reason to fail an
export), but kept by no one: not in the cache, and answered with no `ETag` and
`Cache-Control: no-store`, so neither a browser nor the edge keeps it, and the
next ask draws it again. The service logs an
error saying why, and the page is replaced. To replace the licensed file
(a new FoamTree version, say), replace it, then restart the service: the
overviews are then drawn again under the new file's digest. The file is read
on each request, so figures drawn between the two use the new build and are
kept under the old build's key until the restart, which is harmless, as both
are licensed.
The file must be readable by the service's user (the image's `node`) as well
as by nginx's: one it cannot read counts as none, and the start's log says so. The file is the server's
and may not be passed on: it is never in this repository, an image or CI, and
the tests use a stand-in.

Query parameters: `token`, `scale`, `subpathways=false`, and for GIF `delay`
(ms per frame) and `maxSize` (longest side). All of them are part of the cache
key, so two variants of a pathway never masquerade as each other.

The service runs on Express 5 with Express 4's query parser (`extended`), set
explicitly: `?x[y]=1` is the parameter `x`, refused as unknown under that name.
A parameter given more than once is refused, as is one the service does not
take; the refusal names it and the URL to use instead.

### An icon's PNG

`/render/icon/<id>.png` (the site's `/RenderService/render/icon/<id>.png`)
draws an icon library icon as a PNG from the release's SVG
(`<release>/icons/svg/<id>.svg`), which is all a release publishes of an
icon: `icon.ts`. The release is the one the content service at `RENDER_BASE`
names (`/ContentService/data/database/version`, read at most once a minute),
and the SVG comes from `RENDER_FILES` when it is set, the download site
otherwise. A folder without `icons/svg` answers every icon 404.

- **Size:** 256 pixels tall by default; `height` asks for 16 to 2048, and
  anything else (or any other parameter) is a `400`. The width follows the
  icon's shape, up to 8192 pixels; a wider one is drawn 8192 wide, its height
  scaled with it (R-ICO-012345, 71 by 16, at `height=2048` is 8192 by 1846).
- **Ids:** `R-ICO-` and digits, nothing else, so no name reaches a path in
  the folder or on the download site that is not an icon's; anything else is
  `no such icon`, a `404`, as is an icon the release does not have (the
  download site answers those `403`).
- **Failures** of what it reads: `502`, or `504` when it did not answer in
  time; `503` with `Retry-After` past two drawing and sixteen waiting. Never
  `500`, which is the service's own failure.
- **Kept** in the figures' cache, keyed on the release, the icon and the
  height, so a new release draws each again. `Cache-Control: public,
max-age=3600` and an ETag: an icon changes only with a release.

The drawing is the service's browser's, the SVG drawn as an image, which runs
no script and loads nothing; in a context of its own that refuses every
request besides. Drawn apart from the figures' queue: an icon takes a fraction
of a second, and should not wait behind a diagram.

### Measured behaviour

|                                        |                                           |
| -------------------------------------- | ----------------------------------------- |
| cache miss                             | 4.2–6.9s                                  |
| cache hit                              | **0.007–0.01s**, byte-identical           |
| four concurrent requests, same pathway | one render, all four served               |
| fourteen concurrent, distinct pathways | ten served, four `503` with `Retry-After` |
| unknown id                             | `404` in **0.06s**                        |
| unknown format                         | `400`, listing the formats                |

### Why it is shaped this way

**Loopback by default.** A render costs seconds, so an anonymous request must
never be able to commission one. Crawling the old
`/ContentService/exporter/*` document endpoints exhausted Tomcat's heap and took
the origin down; the network is the strongest way to decide who may cause work,
so it is the default and exposure is a deliberate act.

**The cache is the point, not an optimisation.** 5s against 7ms is the whole
argument. A diagram with no analysis token is identical for a release, so nearly
every request should be a file read. Tokens are part of the cache key rather
than a reason to skip caching — a report generator asks for the same analysis
repeatedly.

**Identical concurrent requests coalesce.** Several workers asking for the same
pathway pay for it once.

**It refuses rather than queues without limit.** Beyond two active and eight
waiting it answers 503 with `Retry-After`. A saturated renderer that says no
recovers; one holding a thousand jobs does not. Rejections are counted
separately from failures, so a busy period does not bury real errors.

**Unknown ids are rejected before a browser is involved.** Ids come from URLs,
so typos are normal rather than exceptional, and a render page asked for one
that does not resolve simply never becomes ready. One backend request costs
60ms; letting it reach the renderer costs a browser and a timeout.

### Failures are fast

An id that does not resolve, or one that is not an event at all, reports the
backend's own error in about 6s rather than costing a full timeout. That took
three attempts to get right, and the cause was not what it looked like: the wait
was gated on the pathway having finished loading, and for an id whose fetch never
settles that gate never opens — so the page neither drew nor reported, and the
caller waited two minutes to learn nothing. The wait now starts regardless and
polls, and reading a failed resource throws, which surfaces the real error.

The service also refuses unknown ids before a browser is involved, so the two
guards are independent: the page is correct on its own, and the service is cheap
on its own.

A failure to read is not an unknown id. Only the content service's answer that
an id is not there (a 404 or 410) is "no such pathway" (the service's check) or
"no pathway found" (the page's), answered `404`. Any other failure of the read
(a 5xx, no answer) lets the check pass and makes the page say "could not read
pathway …", answered `502`: while the content service was slow, pathways that
exist were reported as not found (spec 018 T017). The page says which it is in
`__renderState.failure` (`not-found`, `unreadable`); any other failure of the
page is a `500`.
