# Quickstart: checking that Reactome installs

## 1. Automated (every pull request)

- `e2e/installable.spec.ts`, in the end-to-end suite:
  - DevTools' `Page.getAppManifest` reports no errors, and the parsed fields are
    [contracts/manifest.md](contracts/manifest.md)'s;
  - every icon address answers `image/png` and decodes at its declared size;
  - the head has the iOS icon, the two `theme-color` metas and the title;
  - no service worker is registered after the home page loads
    (`navigator.serviceWorker.getRegistrations()` is empty).
- Proving it fails (constitution III): remove the head's manifest link, or
  misspell an icon's address, and the test fails. It must not pass on
  `Page.getInstallabilityErrors` alone (R1).
- `tools/app-icons/icons.spec.ts`: each committed PNG's header matches the
  manifest's declared size, and every icon the manifest names exists.

## 2. On devices (once, on the test site)

For each platform in SC-001, install Reactome as the user guide says, then:

1. close the browser and open the app from its icon: the home page, in its own
   window, Reactome's name and icon;
2. search, open a pathway, open the Pathway Browser, go back;
3. open a reference's link to another site: its address shows, and the reader
   can get back.

Record each platform's outcome in `tasks.md` (no host names).

## 3. ORCID in the installed app (SC-004)

On the test site, with the sandbox settings (spec 031 quickstart §3), in the
installed app on Android, desktop Chrome and iPhone: sign in with ORCID from a
Person page. Record where each ends: signed in on the page it started from,
signed in in the browser, or the site's outcome message. If iPhone does not
finish in the app, the user guide's iPhone section says to claim in Safari.
