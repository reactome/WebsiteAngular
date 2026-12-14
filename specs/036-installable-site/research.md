# Research: Reactome as an installable app

Measured on 2026-12-10 unless a line says otherwise. The experiments' throwaway
pages were served outside the repository and are not kept.

## R1. Chromium installs a site that has a manifest and no service worker

**Measured**: a page linking a manifest (name, start URL, scope, `standalone`,
colours, 192 and 512 px PNG icons), with no service worker, served over
`http://localhost` to Playwright's Chromium 159. DevTools' `Page.getInstallabilityErrors`
answered `[]` and `Page.getAppManifest` parsed it with no errors.

**Decision**: no service worker (as the spec asks). Chrome, Edge and Samsung
Internet stopped requiring one for installation.

**And the instrument (constitution I)**: with the manifest's address answered
by the HTML page, which is what this site does for a file it does not have (R3),
`Page.getInstallabilityErrors` **still answered `[]`**. Chrome now lets any page
be installed as a shortcut, so that check cannot tell a working manifest from a
broken one. `Page.getAppManifest` reported the broken one: a critical syntax
error at line 1, and no name. **So the tests read the parsed manifest** (its
errors, its fields, and each icon fetched and decoded at its declared size), never
the installability answer alone.

## R2. The site's server sends the manifest's media type

**Measured**: Express 5.3's static handler, which `serve-prod.js` uses for the
build, answers a `.webmanifest` file with `application/manifest+json; charset=utf-8`.
nginx proxies `/` to that server (`routes-core.conf`, "The site itself"), so it
adds no type of its own. The dev server serves the root `public/` folder at `/`,
as it does `favicon.svg`.

**Decision**: `public/manifest.webmanifest`, beside `favicon.svg`. It is not
content-named, so `serve-prod.js` gives it the five-minute cache it gives
images (`public, max-age=300`), and a changed manifest reaches readers within
minutes.

## R3. A missing file is answered with the site's page

**Read** (`serve-prod.js`): the site's catch-all answers any path the build
does not have with `index.html` and a 200. A misspelt manifest or icon address
therefore fails silently, and a browser reads HTML as the manifest (R1). The
end-to-end test fetches every address the manifest names and checks each
one's type and size (FR-003, SC-002).

## R4. Icons: rendered from the isotype by the browser

**Found**: no image library is installed (no `sharp`, `resvg` or `canvas`).
Playwright's Chromium is, and it rendered the R1 experiment's PNGs with an
element screenshot.

**Decision**: a script, `tools/app-icons/generate.ts` (TypeScript, spec 013),
renders `Reactome_Isotype_Positive.svg` into each icon PNG. The PNGs are
committed: the build does not run the script, and the icons change only when the
logo does. A unit test reads each PNG's header and checks it against the
manifest's declared size, so an icon resized by hand, or a manifest entry
without its file, fails.

Sizes:

| File                        | Size    | Purpose  | For                                                                                                     |
| --------------------------- | ------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `app-icon-192.png`          | 192×192 | any      | Android's home screen, Chrome's minimum                                                                 |
| `app-icon-512.png`          | 512×512 | any      | splash screens, desktop launchers                                                                       |
| `app-icon-maskable-512.png` | 512×512 | maskable | Android's adaptive shapes: the mark inside the central 80 % safe zone, on a white square                |
| `apple-touch-icon.png`      | 180×180 | (iOS)    | iPhone and iPad home screens, linked from the page's head; opaque, as iOS fills transparency with black |

**Alternatives considered**: an SVG icon only. Chrome accepts SVG icons, but
iOS's home screen does not, and Android's launchers rasterise unpredictably.
`@angular/pwa`'s schematic adds a service worker and Angular's own icons, both
of which the spec rules out.

## R5. Colours

**Measured** (T001): the dev server's home page in Playwright's Chromium at
1280×800, in the light and dark colour schemes, reading the computed background
colour behind the top of the page and its body. The site follows the device's
scheme: it puts `dark` on the body.

| Scheme | Top bar (`header.navbar-header`) | Body      |
| ------ | -------------------------------- | --------- |
| light  | `#ffffff`                        | `#eef4f6` |
| dark   | `#0d1617`                        | `#0b1c22` |

The spec had assumed Reactome's teal for the window. The bar is white, so a
teal window bar would sit above a white page bar.

**Decision**: the window continues the site's own bar. The two `theme-color`
metas carry `#ffffff` (light) and `#0d1617` (dark), and the manifest's
`theme_color` is the light one. `background_color`, the splash screen's, is the
light body `#eef4f6`; a manifest has one, so a dark-scheme reader sees a light
splash for the moment before the page paints.

**Known limit**: the metas follow the device's scheme, not the site's own
light/dark choice, which the site keeps from a reader's first visit
(`is-dark`, `dark.service.ts`) and changes only by its switch. A reader whose
site and device disagree (the switch used, or the device's scheme changed
since) has a window bar of the other colour. Making the metas follow the switch is a change to the
switch's code, left out of this step.

## R6. ORCID's sign-in in an installed app

**Known, not measured here** (installed apps cannot be driven by Playwright):

- Android Chrome and desktop Chrome or Edge open an out-of-scope page (ORCID's)
  inside the app with an address bar, and return to the app's window when a
  navigation comes back in scope. The app shares the browser's cookies, so the
  session cookie that the callback sets is the app's.
- iOS keeps an installed app's cookies apart from Safari's and shows
  out-of-scope pages in an overlay. Whether the callback's cookie lands in the
  app is not documented reliably.

**Decision**: walked on devices (quickstart §3), as SC-004 says. If iOS
cannot finish the sign-in in the app, the user guide says to claim in Safari.
Nothing is built for it in this step.

## R7. Where the user guide's section goes

**Decision**: a page of its own, `documentation/userguide/install-the-app.mdx`,
listed in the documentation menu (`nav-options.json`) beside the user guide's
other pages, so it can be linked to. The text is short: one heading per
platform, with the steps from the spec.
