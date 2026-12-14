# Data weight per page (spec 034)

What each of the spec's eight pages costs a phone: Chromium at 390×844 with a
phone's user agent and touch, the cache disabled, the bytes on the wire for
every response (DevTools' `encodedDataLength`, headers included), after the
network is idle and 4 s more. MB is 1,048,576 bytes; the number in brackets is
the count of requests.

Measured with `tools/phone/measure-weight.ts` (research, "Measuring"), which
sets one column of the table below and keeps the others:

```sh
node tools/phone/measure-weight.ts <origin> --column "After T005"
```

Without `--token` it first runs a small qualitative analysis (six UniProt
accessions) on the site to make the results page's token.

| Page                             | 5 Dec (design pass) |  Before (main) | After US1 (beta) | Less than before |   T039 (beta) | T039 less than before |
| -------------------------------- | ------------------: | -------------: | ---------------: | ---------------: | ------------: | --------------------: |
| Home                             |        9.38 MB (75) |   9.64 MB (75) |     1.56 MB (71) |              84% |  1.60 MB (75) |                   83% |
| Search for TP53                  |        9.09 MB (72) |   9.36 MB (72) |     1.15 MB (69) |              88% |  1.20 MB (73) |                   87% |
| Detail page, a protein (TP53)    |        8.30 MB (88) |   8.42 MB (86) |     3.35 MB (85) |              60% |  1.15 MB (70) |                   86% |
| Detail page, a pathway           |        8.08 MB (70) |   8.35 MB (70) |     1.10 MB (66) |              87% |  1.05 MB (65) |                   87% |
| Pathway Browser, an illustration |       9.48 MB (117) |  9.48 MB (117) |    1.63 MB (109) |              83% | 1.69 MB (108) |                   82% |
| Pathway Browser, a diagram       |      10.77 MB (208) | 10.81 MB (209) |    2.04 MB (201) |              81% | 2.10 MB (200) |                   81% |
| Analysis form                    |        9.41 MB (97) |   9.41 MB (97) |     1.99 MB (92) |              79% |  1.62 MB (92) |                   83% |
| Analysis results                 |       9.75 MB (119) |  9.78 MB (120) |    2.04 MB (117) |              79% | 2.14 MB (118) |                   78% |

"Before (main)" and "After US1 (beta)" are the same script against the same
kind of deployment (`main` with one preview change to the page background;
the after one also has a change to the About pages, none of the eight), so
they compare; "Less than before" is the after column against "Before (main)",
by bytes. The script does not rewrite it and puts a new column to its right:
"T039 (beta)" is that later run, on 9 Dec, and "T039 less than before" is it
against "Before (main)" in the same way. The two columns T006 measured on
a local build are kept [below](#t006-the-3d-viewer-on-demand), apart, because
they compare only with each other.

## The success criteria (T013)

"After US1 (beta)" is one run on 5 Dec, after T004–T012, T041 and T042 had
reached the deployment. An earlier run that day gave the same numbers on six
pages, and 3.09 MB for the protein page and 1.93 MB for the results page,
the two pages whose loading is still going on when the window closes.

- **SC-001, at least 70% less on Home, the protein page and a diagram: met
  for Home (84% less, 9.64 to 1.56 MB) and the diagram (81% less, 10.81 to
  2.04 MB), not yet for the protein page (60% less, 8.42 to 3.35 MB).** The
  protein page still opens its 3D structure when it loads, and so fetches the
  viewer: its script (1,440,786 bytes), the WebAssembly the script injects
  (707,751 bytes) and the structure (138,173 bytes), 2.18 MB together, two
  thirds of the page. Without them it would be about 1.17 MB, 86% less. US4
  (T018–T022) puts the structure behind a tap, and T039 checks SC-001 again
  after it. Against the spec's 5 Dec figures (9.4, 8.3 and 10.8 MB) the three
  are 83%, 60% and 81% less.
- **SC-002, the icon font at least 95% smaller: met, 97.6% smaller.** Every
  page downloads one icon font, Material Symbols Rounded cut to the site's
  162 icons, 131,531 bytes on the wire. Before T005 every page downloaded two:
  Material Symbols Rounded with every icon and the full axes, 5,437,004 bytes
  (the spec's 5.2 MB is this file in MB of 1,048,576 bytes), and Material
  Icons, 128,616 bytes, 5,565,620 together (both fetched again from Google
  Fonts on 5 Dec with the same phone user agent, using the requests `main` made
  before T005). Against the Symbols file alone it is also 97.6% smaller. That
  no icon shows as its name rests on `tools/icons/`'s check that every name the
  site uses, including those built at run time (its `dynamic` list), is in the
  font's request, and on T005's pictures of the pages whose icons changed; T039
  checks every page by eye.
- **The other pages** are 79–88% lighter. Search for TP53 still fetches the
  site's search index (0.26 MB), as it must (T012); the analysis form keeps
  its animation player's WebAssembly (0.37 MB), because it opens on the
  Qualitative tab (T009); the results page carries the analysis's own data.

## The success criteria again (T039)

"T039 (beta)" is one run on 9 Dec 2026, after T018–T022 had reached the
deployment and before T028–T030 had (they change the Pathway Browser's
layout on a phone, not what it loads).

- **SC-001, at least 70% less on Home, the protein page and a diagram: met
  on all three.** Home 83% less (9.64 to 1.60 MB), the protein page 86% less
  (8.42 to 1.15 MB), the diagram 81% less (10.81 to 2.10 MB). The protein
  page is the one that moved: its 3D structure now waits for its section to
  be opened (T019), as T019's measurement below expected ("about 1.2 MB,
  about 86% less"). Against the spec's 5 Dec figures (9.4, 8.3 and 10.8 MB)
  the three are 83%, 86% and 81% less.
- The other five pages stayed within a few percent of "After US1 (beta)":
  every page is now 78–87% lighter than before.

## The instrument, checked (T001)

"5 Dec (design pass)" is the design pass's script, whose numbers the spec's
table rounds; "Before (main)" is this script on 5 Dec, against `main` with
one preview change to the page background (its tile was already among the
design pass's requests). Every page is within 5% of the design pass, by bytes:
Home +2.8%, Search +2.9%, the protein +1.4%, the pathway +3.3%, the diagram
+0.5%, the results +0.3%, the other two unchanged.

- **Home, Search and the pathway** differ by one file, with the same requests:
  jsDelivr sent the 3D viewer's script (`pdbe-molstar-plugin.js`) to these
  pages in the design pass as 1.16 MB, and here as 1.44 MB, as it sent it then
  to the Pathway Browser's pages. The content delivery network's compression
  varies, not the site; T006 takes the file off every page.
- **The protein page** has the same 0.28 MB more for that script, and 0.16 MB
  and two requests less of something else, not traced: the design pass kept
  only each page's twelve largest responses, and the difference is not among
  them.
- **The diagram and the results** each made one request more (52 KB and 33 KB),
  not traced either; both are well inside the 5%.

## T006, the 3D viewer on demand

Measured on this machine rather than on a deployment: one production build of
the branch served by `serve-prod.js`, which does not compress, so these two
columns are heavier than the table above and are compared with each other
only. "T006 before (local)" is the same build with the two `index.html` tags
put back (the 3.3.0 stylesheet and the 3.5.0 script), so the pair differs by
those tags and nothing else.

| Page | T006 before (local) | After T006 (local) | T039 less than before |
| -------------------------------- | ------------------: | -----------------: |
| Home | 10.82 MB (75) | 8.76 MB (72) |
| Search for TP53 | 11.13 MB (71) | 9.31 MB (70) |
| Detail page, a protein (TP53) | 10.68 MB (85) | 10.80 MB (85) |
| Detail page, a pathway | 9.84 MB (69) | 7.78 MB (66) |
| Pathway Browser, an illustration | 12.90 MB (117) | 10.84 MB (114) |
| Pathway Browser, a diagram | 13.90 MB (207) | 12.72 MB (207) |
| Analysis form | 12.67 MB (97) | 10.61 MB (94) |
| Analysis results | 13.88 MB (119) | 12.74 MB (118) |

- **Home** is 2,163,970 bytes (2.06 MB) and three requests lighter: the
  plugin's script (1.44 MB), the WebAssembly it injects as a `data:` URL
  (0.71 MB) and the stylesheet. The pathway page, the illustration and the
  analysis form save the same, to within a kilobyte.
- **Search** saves 1.91 MB and one request; it also fetched a little more of
  its own in the window.
- **The diagram and the results** save the same 2.06 MB, but get further in
  the measuring window without the blocking script and fetch about 0.9 MB more
  of the pathway's own data in it, so their columns differ by about 1.2 MB.
- **The protein page** still loads the viewer, as it should, now when its
  structure is shown: about the same, and this time the structure itself (a
  138 KB file from PDBe) arrived within the window.

## T019, the protein page's sections closed

Measured as T006 was, on this machine: two production builds served by
`serve-prod.js` (uncompressed), the second with T019's change and the first
with `description-tab.component.*` as `main` has them, so the pair differs by
that change alone. Only the protein page moved; the other seven were within
the window's noise.

| Page                          | T019 before (local) | T019 after (local) |
| ----------------------------- | ------------------: | -----------------: |
| Detail page, a protein (TP53) |        5.76 MB (88) |       3.46 MB (68) |

- **The protein page** is 2,413,244 bytes (2.30 MB) and 20 requests lighter on
  a phone: the viewer's script (1,440,779 bytes) and the WebAssembly it
  injects (707,751 bytes) are no longer fetched, nor what the closed sections'
  own components ask for (the structure viewer's lists of structures, the
  locations tree's hierarchy); they come when a section is opened. A desktop
  is unchanged: its External Reference section is open, and loads the viewer
  with the page, as the spec's decision 7 and its Story 1, scenario 4 have it.
  Against the "After US1 (beta)" column's 3.35 MB, of which 2.18 MB was the
  viewer and its structure, the deployed page should come to about 1.2 MB,
  about 86% less than before; T039 measures it there.
