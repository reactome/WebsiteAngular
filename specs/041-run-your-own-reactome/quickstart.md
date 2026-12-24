# Quickstart: run a release from its bundle, and prove it

## Prerequisites

- A 64-bit x86 Linux machine or a Mac, with Docker and Compose 2.24 or later.
- The disk and memory release 100's manifest states (`needs`), free.
- `curl`, `tar` and `sha256sum` (or `shasum`).

## Run it

```sh
curl -fsSLO https://raw.githubusercontent.com/reactome/WebsiteAngular/Release100/deploy/selfhost/reactome.sh
bash reactome.sh list
bash reactome.sh fetch 100
bash reactome.sh start 100
```

Expected: `fetch` reports each file and image checked; `start` reports every service
healthy and the address, `http://127.0.0.1:8080/`. The site's footer names release 100.

## Prove it (each a scenario of the spec)

1. **Pages and data** (Story 1, SC-002): run the release suite against the local address:
   `E2E_BASE_URL=http://127.0.0.1:8080 npm run e2e:release` from a checkout at the
   release's tag. All pass.
2. **Nothing leaves the machine** (FR-014, SC-003): run `e2e/release/selfhost.spec.ts`, which
   blocks and records every request to another host. It records none.
3. **Air-gapped** (FR-012): copy `reactome-data/100/` and `docker save` of the images to a
   machine with no network; `bash reactome.sh start 100` there starts and the suite passes.
4. **A changed byte is refused** (FR-009, SC-004): flip one byte of `analysis.bin`;
   `bash reactome.sh check 100` exits 4 naming `analysis-data`.
5. **A wrong pair is refused** (FR-004): start release 100's analysis image with another
   release's data file; it refuses and says why.
6. **Optional parts** (Story 4): with `REACTOME_OPTIONAL=contact` and the contact settings,
   the contact form sends; without the settings it answers 503; other pages are unchanged.
7. **No licensed FoamTree** (FR-023): the release check's search of every image and file
   finds none; the overview shows the public build's logo.
8. **Our servers** (Story 3): beta's `status` names the manifest's version and every running
   image's digest equals the manifest's.

## Change releases

```sh
bash reactome.sh stop
bash reactome.sh start 101
```
