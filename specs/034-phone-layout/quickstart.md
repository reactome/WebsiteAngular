# Quickstart: checking the phone layout

## The end-to-end specs

Each story adds `e2e/phone-<story>.spec.ts`, run at 390×844 and 320×568 with `isMobile` and `hasTouch`, and at desktop width for "unchanged". Run one against a local build:

```sh
E2E_PORT=<a free port> npx playwright test e2e/phone-<story>.spec.ts
```

## The data weight

```sh
node tools/phone/measure-weight.ts <the site's origin> [<analysis token>]
```

It loads the eight pages of the spec's table in a phone set-up with the cache disabled, and prints and writes the table to `specs/034-phone-layout/data-weight.md`. Before trusting it, run it against `main` and check it matches the 5 Dec table within 5%.

## By hand, on a phone or in the browser's phone emulation

1. **Story 1:** open Home, a detail page and a diagram with the network panel open; no `pdbe-molstar`, no `Material+Icons`, no `RobotoMono.ttf`, no `loader.gif`, no `dotlottie` request. Open a protein's 3D structure: the viewer loads then.
2. **Story 2:** open the Info tab on a diagram, an illustration and the overview, with touch emulation on, then off.
3. **Story 3:** search from a news page; tap a type chip.
4. **Story 4:** open TP53's detail page (R-HSA-69488); read the summary; open each section; tap Share.
5. **Stories 5 and 6:** open R-HSA-6804756; open the drawer and search in it; tap a molecule; drag the sheet.
6. **Stories 7 and 8:** run the qualitative example; read the list; share the link and open it in another browser.

At desktop width each of these looks as it does on `main`.
