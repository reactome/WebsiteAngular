# Quickstart: run a release from its bundle, and prove it

## Prerequisites

- A 64-bit x86 Linux machine with Docker and Compose 2.24 or later.
- The disk and memory release 100's manifest states (`needs`), free.
- `curl`, GNU `tar` and `sha256sum`.

## Run it

```sh
curl -fsSLO https://download.reactome.org/selfhost/reactome.sh
curl -fsSL https://download.reactome.org/selfhost/reactome.sh.sha256 | sha256sum -c -
# and compare that checksum with the one on the site's self-hosting guide
bash reactome.sh list
bash reactome.sh fetch 100
bash reactome.sh start 100
```

Expected: `fetch` reports the manifest matched the script's record, then each file and image
checked; `start` reports every service healthy and the address, `http://127.0.0.1:8480/`. The
site's footer names release 100.

## Prove it (each a scenario of the spec)

1. **Pages and data** (Story 1, SC-002): run the release suite against the local address:
   `E2E_BASE_URL=http://127.0.0.1:8480 npm run e2e:release` from a checkout at the release's
   tag. All pass.
2. **Nothing of the release from Reactome's servers** (FR-015, SC-003): run
   `e2e/release/selfhost.spec.ts`, which records every request on the pages SC-003 names. None
   goes to Reactome's servers for release data, none to a host outside research R5's
   inventory, and an upload by address is refused.
3. **Air-gapped** (FR-013): copy `reactome-data/100/` and the images (`docker save`, or OCI
   layouts with `skopeo`) to a machine with no network; `bash reactome.sh start 100 --from
   <dir>` there starts, and the pathway, search, analysis and export checks pass.
4. **A changed byte is refused** (FR-010, SC-004): flip one byte of `analysis.bin`;
   `bash reactome.sh check 100` exits 4 naming `analysis-data`. Flip one byte of the manifest:
   exit 7.
5. **A wrong pair is refused** (FR-004): start release 100's analysis image with another
   release's data file; its entrypoint refuses and says why.
6. **Optional parts** (Story 4): with `REACTOME_OPTIONAL=human-check,contact` and their
   settings, the contact form sends; with `contact` alone, the script exits 8 naming
   `human-check`; other pages are unchanged.
7. **The report never fails open** (FR-019): with `REACTOME_BIND=0.0.0.0` and
   `REPORT_HUMAN_CHECK=off`, the script exits 8; with neither the setting nor the secret, no
   report is made.
8. **No licensed FoamTree** (FR-025): the release check's search of every image and file
   finds none; `/reacfoam/foamtree-licensed.js` answers 404 and the overview shows the public
   build's logo.
9. **Our servers** (Story 3): beta's `status` names the manifest version and every running
   image's digest equals the manifest's.

## Change releases

```sh
bash reactome.sh stop
bash reactome.sh start 101
```
