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

| Page                             | 5 Dec (design pass) |  Before (main) |
| -------------------------------- | ------------------: | -------------: |
| Home                             |        9.38 MB (75) |   9.64 MB (75) |
| Search for TP53                  |        9.09 MB (72) |   9.36 MB (72) |
| Detail page, a protein (TP53)    |        8.30 MB (88) |   8.42 MB (86) |
| Detail page, a pathway           |        8.08 MB (70) |   8.35 MB (70) |
| Pathway Browser, an illustration |       9.48 MB (117) |  9.48 MB (117) |
| Pathway Browser, a diagram       |      10.77 MB (208) | 10.81 MB (209) |
| Analysis form                    |        9.41 MB (97) |   9.41 MB (97) |
| Analysis results                 |       9.75 MB (119) |  9.78 MB (120) |

**The instrument, checked (T001).** "5 Dec (design pass)" is the design
pass's script, whose numbers the spec's table rounds; "Before (main)" is this
script on 5 Dec, against `main` with one preview change to the page
background (its tile was already among the design pass's requests). Every page is within 5% of the design
pass: Home +2.8%, Search +2.9%, the protein +1.4%, the pathway +3.3%, the
rest within 0.4%. The four that differ differ by one file: jsDelivr sent the
3D viewer's script (`pdbe-molstar-plugin.js`) as 1.16 MB to those four pages
in the design pass and as 1.44 MB to all eight here, as it did to the other
four then. The content delivery network's compression varies, not the site;
T006 takes that file off every page.
