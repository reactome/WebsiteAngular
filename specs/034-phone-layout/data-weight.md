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

| Page                             | 5 Dec (design pass) |  Before (main) | T006 before (local) | After T006 (local) |
| -------------------------------- | ------------------: | -------------: | ------------------: | -----------------: |
| Home                             |        9.38 MB (75) |   9.64 MB (75) |       10.82 MB (75) |       8.76 MB (72) |
| Search for TP53                  |        9.09 MB (72) |   9.36 MB (72) |       11.13 MB (71) |       9.31 MB (70) |
| Detail page, a protein (TP53)    |        8.30 MB (88) |   8.42 MB (86) |       10.68 MB (85) |      10.80 MB (85) |
| Detail page, a pathway           |        8.08 MB (70) |   8.35 MB (70) |        9.84 MB (69) |       7.78 MB (66) |
| Pathway Browser, an illustration |       9.48 MB (117) |  9.48 MB (117) |      12.90 MB (117) |     10.84 MB (114) |
| Pathway Browser, a diagram       |      10.77 MB (208) | 10.81 MB (209) |      13.90 MB (207) |     12.72 MB (207) |
| Analysis form                    |        9.41 MB (97) |   9.41 MB (97) |       12.67 MB (97) |      10.61 MB (94) |
| Analysis results                 |       9.75 MB (119) |  9.78 MB (120) |      13.88 MB (119) |     12.74 MB (118) |

**The instrument, checked (T001).** "5 Dec (design pass)" is the design
pass's script, whose numbers the spec's table rounds; "Before (main)" is this
script on 5 Dec, against `main` with one preview change to the page background
(its tile was already among the design pass's requests). Every page is within
5% of the design pass, by bytes: Home +2.8%, Search +2.9%, the protein +1.4%,
the pathway +3.3%, the diagram +0.5%, the results +0.3%, the other two
unchanged.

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

**T006, the 3D viewer on demand.** Measured on this machine rather than on a
deployment: one production build of the branch served by `serve-prod.js`,
which does not compress, so these two columns are heavier than the others and
are compared with each other only. "T006 before (local)" is the same build
with the two `index.html` tags put back (the 3.3.0 stylesheet and the 3.5.0
script), so the pair differs by those tags and nothing else.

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
