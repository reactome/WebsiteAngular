# Curator report

Running list for the next round with the curators. What is in here: things we
need **them** to check, what has been **fixed** since their last pass and is
worth re-testing, decisions we have **made** that they should know about, things
we need them to **decide**, and what is **waiting on someone else**.
Fixed-and-confirmed items get deleted rather than accumulating — git history is
the record of what was fixed.

**What a person checks before every release** is one list, at the top of
`RELEASE-TESTING.md` ("Before every release: checked by a person"). It is not
repeated here.

**Found something?** Add it to the beta QA spreadsheet you have been using, or
open an issue on the WebsiteAngular repository — either reaches us. A screenshot
and the URL is usually enough; if a diagram is involved, the pathway's stable id
saves us guessing.

Last updated: 2026-12-18

## Answers to the 25 September review

Seventeen items. Each will end either fixed and checked on beta, or said plainly
to be waiting — on a decision, on another team, or on more detail from you. This
section grows as the fixes land.

### Fixed — please check

| Item                                                             | What was wrong                                                                                                                                                                                                                                                                                                                                                                                                                | Where to look                                                                |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Digital Preservation heading                                     | The page was imported without a title and rendered "UNTITLED". Every page is now checked for one                                                                                                                                                                                                                                                                                                                              | About → Digital Preservation                                                 |
| Logo downloads                                                   | Medium and Large imagotype PNGs had been saved as `.png.png`, so they opened the not-found page; no option downloaded; and the PNG sizes were in a menu that only opened on mouse hover. Each option now saves its file, and says its pixel size                                                                                                                                                                              | About → Our Logo                                                             |
| Computationally inferred events showing V95                      | The chart was a saved copy of release 95's. It now comes from the current release's statistics. The curator guide and release SOP link the V97 documents                                                                                                                                                                                                                                                                      | Docs → Computationally inferred events                                       |
| Circadian clock illustration                                     | It was read as HTML, not as the SVG it is; one of its gradients swallowed the rest of the drawing. Illustrations are now read as SVG, and one that cannot be drawn says so. Only one other published illustration had the same pattern, and it is not in the current release                                                                                                                                                  | `/PathwayBrowser/R-HSA-9909396`                                              |
| GO biological process in Details                                 | Never shown. Now shown, linked to QuickGO, when the event has one                                                                                                                                                                                                                                                                                                                                                             | `/PathwayBrowser/R-HSA-109582` → Details                                     |
| Analysis summary outliving its analysis, with no way to close it | Our earlier fix only worked while the summary panel stayed open, and opening the analysis form closes it. The check is now made against what the summary was written about. There is a close button                                                                                                                                                                                                                           | Run an example, summarise, run another                                       |
| Example dataset buttons without names                            | On a laptop screen the column split in two and every name was cut to a few letters. The buttons stay in one column now, compact when space is short, and names wrap. Species names in the species comparison had the same fault and the same fix. The two analysis options can now also be chosen from the keyboard                                                                                                           | Analyze → Qualitative, on a laptop screen                                    |
| Disease pathways: the compare slider, and opening on the disease | The slider's handle did not move on a quick drag, or one that drifted off its row. As Lincoln asked, a disease pathway now opens on the disease diagram alone, in full colour with its changes marked and no slider; **Compare with normal** slides the handle in to compare, and **Close comparison** slides it back out                                                                                                     | Any disease pathway, e.g. MPS IX, R-HSA-2206280                              |
| V97 "other news" links, and links across the site                | The five links you found were five of more than eighty broken links to old reactome.org addresses, now corrected. Every build checks every internal link, including links to a section of another page. The ReactomeGSA links now open the quantitative analysis here; the old training slides, made for the previous website, were removed from Documentation (#1408). Three news items that showed broken images are mended | About → News → V97 released                                                  |
| Research Spotlight: duplicates, missing articles, no explanation | Forty left-over copies of older spotlights showed each one twice. They are gone, the 22 May and 6 July spotlights are imported word for word, and the page opens with reactome.org's explanation of what a spotlight is. The home page tile now shows the newest. A duplicate can no longer be published                                                                                                                      | Content → Research Spotlight                                                 |
| Old reactome.org addresses                                       | Addresses such as `/userguide`, `/dev`, `/what-is-reactome`, `/license` and `/beta/PathwayBrowser` now open their new pages, for the links people have kept for years                                                                                                                                                                                                                                                         | Try any of them on beta                                                      |
| Computationally predicted events in Details                      | A human pathway now lists the events predicted from it in other species, by species, and a predicted event says it was computationally inferred                                                                                                                                                                                                                                                                               | `/PathwayBrowser/R-HSA-109582` and `/PathwayBrowser/R-MMU-1640170` → Details |
| Hovering a sub-pathway does not highlight it in the illustration | It does now, and the highlight clears when you move away                                                                                                                                                                                                                                                                                                                                                                      | `/PathwayBrowser/R-HSA-1640170`: hover "Cell Cycle Checkpoints"              |
| Hovering sub-events in the hierarchy at diagram level            | Nothing reached the diagram. Now the hovered reaction or sub-pathway stands out: drawn thicker in its own colours, with the rest of the diagram faded. Not yellow: sub-pathways here are tinted in colours spread around the whole spectrum, so any single highlight colour would match one of them                                                                                                                           | Any pathway diagram: hover a reaction in the tree                            |
| Tour and Layout buttons missing from the menu bar                | They had never been carried over to the new browser. Layout is in the top bar now and behaves as on reactome.org: it shows or hides the hierarchy and details panels, or expands the centre view. Tour was added too, but its video shows the old website, so it is taken off until there is a tutorial of this one (#446)                                                                                                    | Any pathway: the Layout button left of Feedback, at the top right            |
| Content Service and Analysis Service pages full of broken links  | Opened directly, as Tools and Download opened them, these addresses showed the backend's own page, wrapped in a copy of the old reactome.org menu whose links lead nowhere here. They now show this site's API pages, under the site's header, and the links open them in the site                                                                                                                                            | Tools → Content Service, or type `/ContentService` into the address bar      |
| The ReactomeGSA link in news (reactome.org/gsa)                  | reactome.org's /gsa is a separate ReactomeGSA page; this site has the same analysis built into the Pathway Browser. /gsa now opens it, and the news links go straight there. Its Guided tour, which could not be started and sent you to a missing page when it was, has a button, and the method's citation is shown                                                                                                         | Any V97-era news link to ReactomeGSA, or type `/gsa`                         |

### Not ours

- **The report email** is sent by the ReactomeGSA service, not by this site.
  It will be raised with that team.

### By design

- **The pathway overview as Voronoi (Reacfoam), not nodes (Fireworks)**: this
  release retires the Fireworks layout. Reacfoam is its replacement, so the
  node view is gone deliberately rather than missing.

### A question for you

- **User guide images from reactome.org**: we could not reproduce this. All 244
  images, videos and embeds in the user guide load from beta itself. Which page,
  and which image? If it was on `reactome.org/beta`, that is a separate, older
  build our changes never reach.

## Answers to the 19 September round

Everything you marked in purple on the report, answered. Where I could check it
I did, and I say which; where I could not, I say that instead of guessing.

### Right-click in the diagram — it works, and it is your trackpad

Two of you reported no right-click menu, one noting "I use the touch pad
though". That is almost certainly it. Driven on beta against
`R-HSA-1368108`, a right-click on an entity opens the panel: 354x213 pixels,
positioned over the diagram, carrying the entity name and the Molecule /
Pathways / Interactors entries.

A trackpad sends no right-click at all unless secondary click is switched on.
On a Mac that is **System Settings -> Trackpad -> Secondary click**, or hold
**Ctrl** and click. On Windows, a two-finger tap.

If it still does nothing with Ctrl held, tell us, because then it is ours.

### Still open, and we agree with you

- **Hit reaction count is one off**, which moves FDR and the entity ratios
  ([#296](https://github.com/reactome/WebsiteAngular/issues/296)). The most
  serious thing in the round, because every other finding is something being
  hard to see and this one is a number being wrong. It needs the slide you
  referenced, or any analysis token and the pathway where the count differs.
- **PPTX granularity** — entities move now, but an icon's border and centre are
  separate shapes, and each reaction line segment moves alone. Partially fixed
  is a fair description ([#299](https://github.com/reactome/WebsiteAngular/issues/299)) — the fix is grouping each entity's parts, not fewer shapes.
- **EHLD hover highlight** — hovering a subpathway in the hierarchy highlights
  it on the live site and not here ([#297](https://github.com/reactome/WebsiteAngular/issues/297)).
- **Trivial molecules at zoom** — H2O and H+ disappearing when you zoom out is
  intended when nothing is flagged: trivial molecules fade out below 60% zoom
  and are hidden at 40%, to keep a whole pathway readable. While something is
  flagged they stay visible at every zoom, and that is what the #150 row below
  asks you to check. If you saw them vanish with a flag on, please send us the
  URL ([#298](https://github.com/reactome/WebsiteAngular/issues/298)).

### Questions you asked

- _"Do you mean search for something in the diagram?"_ — yes. Type in the
  diagram's search box, then flag the result.
- _"How do you opt to download the figure rather than the EHLD?"_ — a fair
  question and we do not think the panel makes it clear. Treating it as a bug
  in the panel rather than something to explain.
- _"Will we know a GIF or PPTX failed, or must we open it?"_ — for **GIF and
  PPTX**, you will know: those come from the render service, which builds the
  whole file before it answers, and the page saves nothing unless the whole of
  it arrived. A failure is an error on screen and no file.

  **Not true of every format**, and the difference is worth knowing. **SBML,
  SBGN and PDF** come from the Java exporters, which stream while they
  generate: a failure partway produces a **truncated file that looks
  complete**, with no size known in advance to check against. Those are the
  ones to open and verify.

  An earlier draft of this answer said "if a file arrives, it was produced",
  full stop. That is right for the two you asked about and wrong for the other
  three, which is the worse half to get wrong — so it is corrected rather than
  left for somebody to trust.

- _"I did not see an option to convert to editable shapes"_ — there is none to
  find. PPTX shapes are already editable when the file opens; nothing needs
  switching on.

### Fixed since you last looked

- **A searched entity being deselected when you navigate within a diagram**
  (#168). Fixed. `select` was being overwritten with the pathway you were
  leaving, so your own selection was discarded on one of the two ways out of a
  diagram and kept on the other.
- **An error thrown when deleting a custom interactor resource** (#231).
- If you write a test URL by hand, the flag parameter is `flag=`. `FLG=` also
  works. `flg=` is silently ignored and nothing will be flagged, which is worth
  knowing before concluding flagging is broken.

## Please check on beta.reactome.org

> Note the URL. `beta.reactome.org` is the new site. `reactome.org/beta` is an
> older build sitting on the production machine and is **not** updated by our
> work — a fix will never appear there.

| #                                                             | What to check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Why we are asking                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [#150](https://github.com/reactome/WebsiteAngular/issues/150) | Flag something, then confirm trivial molecules (H₂O, ATP…) stay visible at every zoom while the flag is on, and that their chemical structures never appear without the molecule underneath                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Two real defects were fixed, but the original reports say "sometimes, but not always", and we could not make the failure happen on demand. We need someone who has seen it to confirm                                                                                                                                                                                                                 |
| [#143](https://github.com/reactome/WebsiteAngular/issues/143) | Same as above, specifically while navigating between pathways with a flag active                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | As above                                                                                                                                                                                                                                                                                                                                                                                              |
| [#154](https://github.com/reactome/WebsiteAngular/issues/154) | Run an analysis, then right-click a complex or set in the diagram: its **Molecules** panel lists every component, each marked found or **not in your data**, and after an expression analysis with its values, each labelled with its sample or tissue. Components are not drawn inside the diagram: the old browser did not either, and they are listed here                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Closed on the basis that the right-click panel delivers this. **Reopen if "within a diagram" meant drawing components as nodes inside the canvas** — that is a much larger piece, and the old GWT browser does not do it either                                                                                                                                                                       |
| [#81](https://github.com/reactome/WebsiteAngular/issues/81)   | Community → Events: confirm every attachment you expect is present                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | All 5 "Poster" links on the page resolve, but if a specific event is missing an attachment we have not spotted it                                                                                                                                                                                                                                                                                     |
| **PowerPoint**                                                | Download a diagram as **PPTX** and open it in real PowerPoint. Every compartment, connector, entity and sub-pathway tint should be its own shape you can select and move, with no conversion step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | **We cannot test the opening — there is no PowerPoint on the build machine.** The package is checked structurally, its element order matches production's own file, and 974 shapes come out of R-HSA-109606; "opens in PowerPoint" is still a different claim                                                                                                                                         |
| **GIF**                                                       | Download a diagram as **GIF** with an expression analysis active. It should animate one frame per sample and look like the current site                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | New: it used to come from the old Java exporter, which is why it looked like the old diagrams. Also tell us whether ~1 MB for four samples is acceptable, and whether 1 second per sample is the right pace                                                                                                                                                                                           |
| [#141](https://github.com/reactome/WebsiteAngular/issues/141) | **Animated SVG**: open the downloaded file in a browser or Inkscape, then click the play/pause button, click any segment of the timeline to jump to that sample, and hover a segment to see its name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | New controls. They need the file **opened as a document** — inside an `<img>`, or in a viewer that blocks scripts, the buttons are inert by design and hovering the button still pauses                                                                                                                                                                                                               |
| [#140](https://github.com/reactome/WebsiteAngular/issues/140) | Flag a gene in the **genome-wide view**, with and without an analysis running                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Flagging is now an outline instead of a fill, so the analysis colours survive underneath. Previously a flagged pathway lost its result colour, and without an analysis everything else was washed out                                                                                                                                                                                                 |
| **Illustration downloads**                                    | Download an illustrated pathway as **SVG**, **PNG** and **JPEG** — **please not Apoptosis**. Cell Cycle, Signal Transduction or Developmental Biology are better                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Two faults, both now fixed, and both of which Apoptosis was immune to — which is why we are asking you to avoid it. The file used to be the **top-left ninth** of the illustration blown up to fill it; and every illustrated pathway's download went to a service that had no pictures to give, so nothing arrived at all. They are now made by the page itself, from what is already on your screen |
| **Icon PNG**                                                  | Open any icon in the [Icon Library](https://beta.reactome.org/community/icon-lib): beside **Download SVG** there is now **Download PNG**. The PNG should be the icon, sharp, on a transparent background, 256 pixels tall. The link the site had before led nowhere, on the old site too                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| [#137](https://github.com/reactome/WebsiteAngular/issues/137) | Selecting things: in the event hierarchy, the analysis results table, and the search results. The selection should come into view without the panel jumping to the top                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | One shared implementation now. Nothing should move at all when the selected thing is already visible                                                                                                                                                                                                                                                                                                  |
| **Search from any page on a phone**                           | On a phone, open any page but Home and the search page: a search bar sits in the header between the Reactome mark and the menu button. Search from it, with and without dark mode, and try a long query                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | The layout and the search itself are checked automatically (**auto**, spec 034, `header-search.spec.ts`); how it feels to a thumb on a real phone is not                                                                                                                                                                                                                                              |
| **The search page on a phone**                                | On a phone, search for something: the types with their counts are a row of chips ("All" first) and the species, compartments, pages and keywords a second row, each one tap; the React-to-Me invitation is one line; each result is one row (icon, name, stable id). The group headings, the result count and "Collapse all" are not shown on a phone: the type chips do that work. Tell us if you miss them                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | The layout and the filtering are checked automatically (**auto**, spec 034, `search-chips.spec.ts`); whether the compact rows say enough on a real phone is a person's call                                                                                                                                                                                                                           |
| **The best match on a phone**                                 | On a phone, search for a gene or protein by its exact name or UniProt accession (TP53, or P04637): above the results a card says "Best match", with its name, accession, one sentence of what it does (from UniProt), Details, and "In N pathways", which opens its details page at Locations. A search that is not one gene or protein (apoptosis) has no card. Tell us if the card picks the wrong protein for a name you search often, or if the sentence does not help                                                                                                                                                                                                                                                                                                                                                                                                               | The card, its links and when it shows are checked automatically (**auto**, spec 034, `phone-best-match.spec.ts`); whether it picks the protein a curator expects for an ambiguous name is a person's call                                                                                                                                                                                             |
| **A detail page on a phone**                                  | On a phone, open a protein's, a complex's and a pathway's detail page: under the first screen each section (Overview, Locations, External Reference, Other Forms…) is a closed header, in the desktop's order; tap one to open it, again to close it. The 3D structure, under External Reference, loads when that section is opened. Tell us if a section you use should start open                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | The headers, their order and the 3D viewer waiting for its section are checked automatically (**auto**, spec 034, `phone-sections.spec.ts`); whether the closed page reads well on a real phone is a person's call                                                                                                                                                                                    |
| **A detail page's first screen on a phone**                   | On a phone, open TP53's page (R-HSA-69488), a complex's and a pathway's: under the name, its type, species and compartment as chips, its ids with a copy button each, a summary of two sentences ("From UniProt" for a protein, "Summary" from the summation for an event; none where there is neither), and tiles with counts (pathways, other forms, species inferred) that open their section. The overview's full list (synonyms, review status…) is in the closed Overview section, and a pathway's diagram with it. Tell us if something there belongs on the first screen, or if a summary reads badly                                                                                                                                                                                                                                                                            | Chips, ids, copying, the summary's two sentences and label, the tiles and their sections are checked automatically (**auto**, spec 034, `phone-first-screen.spec.ts`); whether the summaries read well is a person's call                                                                                                                                                                             |
| **A detail page's long lists on a phone**                     | On a phone, open TP53's page (R-HSA-69488) and its Other Forms, Interactors, External Reference and Other Pathways sections: each list shows 5 cards (3 to each group of pathways) and a "Show N more" button; chips above filter it (other forms: All, Reference, Disease variants; interactors: In Reactome or not; cross-references: by database). Other Pathways is grouped by top-level pathway, each card with its stable id and a Diagram button. Tell us if a fact you use on the desktop's table is missing from a card, or a filter you need is not a chip                                                                                                                                                                                                                                                                                                                     | The cards, chips, counts and grouping are checked automatically (**auto**, spec 034, `phone-long-lists.spec.ts`); whether the cards say enough on a real phone is a person's call                                                                                                                                                                                                                     |
| **A detail page's dock on a phone**                           | On a phone, open TP53's page (R-HSA-69488) and a pathway's (Cell Cycle Checkpoints, R-HSA-69620): a bar fixed to the bottom of the screen has Pathway (opens the Locations section, whose links open the Pathway Browser, as the sidebar's "Locations" does), Download on an event's page (a pathway's, a reaction's) (brings the page's download links into view), Cite (the citation dialog "Cite Us" opens; the floating "Cite Us" button gives way to it on these pages) and Share (your phone's share sheet, or copies the page's address by its stable id where there is none). Scroll to the very bottom: nothing is hidden under the bar. Tell us if a button should do something else, or if the bar is in the way                                                                                                                                                              | Each button, the copying, the bar staying in view and the page ending above it are checked automatically (**auto**, spec 034, `phone-dock.spec.ts`); the share sheet itself, and the bar over a real phone's home indicator, only on a real phone                                                                                                                                                     |
| **The Pathway Browser's top bar on a phone**                  | On a phone, open a diagram (Cell Cycle Checkpoints, R-HSA-69620), an illustration (Cell Cycle, R-HSA-1640170) and the overview: one bar at the top has a ≡ button (opens the pathway hierarchy), the pathway's name with its species and stable id, a magnifier (opens the hierarchy's drawer on its search) and a ⋮ menu with Analyse, Compare, Perturb, Download and Legend, then Dark mode, Cite us and Reactome home (and, with an analysis, Clear the analysis and the sample controls). Try each item: it should do what the same button does on a computer. Tell us if something you use on a computer is missing from the menu                                                                                                                                                                                                                                                   | Each item, the search, the bar's size and nothing running off the screen are checked automatically (**auto**, spec 034, `phone-top-bar.spec.ts`); how the bar and menu feel under a thumb, only on a real phone                                                                                                                                                                                       |
| **Pinch, drag and Fit in the Pathway Browser on a phone**     | On a phone, open a diagram (Cell Cycle Checkpoints, R-HSA-69620), an illustration (Cell Cycle, R-HSA-1640170) and the overview: the zoom slider, the round direction pad and the small map are gone, and a Fit button sits at the bottom left. Pinch to zoom each one and drag to move it: the page itself should stay still. Fit shows the whole picture again. Tell us if you miss the direction pad or the small map, or if Fit is in the way                                                                                                                                                                                                                                                                                                                                                                                                                                         | The controls, the pinch and drag on each view, Fit and the page staying its size are checked automatically (**auto**, spec 034, `phone-controls.spec.ts`), with a phone's touches simulated; how a pinch feels on a real phone, only on a real phone                                                                                                                                                  |
| **The pathway hierarchy as a drawer on a phone**              | On a phone, open a diagram (Intrinsic Pathway for Apoptosis, R-HSA-109606) and tap ≡ at the top left: the pathway hierarchy slides in from the left over the diagram, with the species, the Overlay, a close button and the search at its top, already scrolled to the pathway you are on. Tap the arrow beside a pathway to open its branch (it also shows that pathway behind the drawer, as a click on the arrow does on a computer); tap a pathway's or a reaction's name to show it, which closes the drawer. Search in it (the magnifier at the top opens it straight on the search) and choose a result: the drawer closes on the choice. A tap on the dimmed diagram beside it, or the ✕, closes it too. Tell us if the drawer should stay open after a choice, or if it is too wide or too narrow                                                                               | The drawer, its search, its closing and the focus staying in it are checked automatically (**auto**, spec 034, `phone-drawer.spec.ts`); how it feels under a thumb, only on a real phone                                                                                                                                                                                                              |
| **The legend on a phone**                                     | On a phone, open a diagram (Cell Cycle Checkpoints, R-HSA-69620), an illustration (Cell Cycle, R-HSA-1640170) and the overview: nothing sits on the right edge of the diagram, and the details panel at the bottom has a Legend tab (also opened by Legend in the ⋮ menu). It should show the same legend as the LEGEND tab on a computer: the diagram's boxes and lines, or the illustration's arrows, and with an analysis its colour scale; swipe to scroll it, tap a kind to mark it in the diagram. The overview has none                                                                                                                                                                                                                                                                                                                                                           | The tab, its content, the swipe, the tap and nothing running off the screen are checked automatically (**auto**, spec 034, `phone-legend.spec.ts`); whether the legend is easy to read on a real phone, only there                                                                                                                                                                                    |
| **The details panel as a sheet on a phone**                   | On a phone, open a diagram (Cell Cycle Checkpoints, R-HSA-69620): the details are a panel at the bottom of the screen showing only the pathway's name, the diagram above it. Drag the panel's handle up: it stops at half the screen or the whole of it, whichever is nearer where you let go; drag it down to see the whole diagram again. A tap on the handle raises it to half, and another lowers it. Tell us if the handle is hard to grab, or if the panel stops somewhere you did not expect                                                                                                                                                                                                                                                                                                                                                                                      | The three heights, the drag settling at the nearest, the keys and nothing off the screen at 320 px are checked automatically (**auto**, spec 034, `phone-sheet.spec.ts`); how the drag feels on a real phone, and whether the browser's own pull-to-refresh or back gesture gets in its way, are a person's call                                                                                      |
| **A tap in the Pathway Browser on a phone**                   | On a phone, open a diagram (Cell Cycle Checkpoints, R-HSA-69620), pinch in and tap a molecule: it is selected as a click selects it on a computer, the sheet rises to half height with its name, type, stable id and compartment, a Details page link and Share, and the molecule stays in view above the sheet. Tap the background: the selection clears and the sheet goes back down. Do the same on a section of an illustration (Cell Cycle, R-HSA-1640170) and a pathway of the overview. Share a selection and open the link: it opens on that selection. Tell us if the summary should say something else, or if a tap selects when you meant to move                                                                                                                                                                                                                             | The selection, the sheet's height, the summary, the link and the drag that selects nothing are checked automatically (**auto**, spec 034, `phone-tap.spec.ts`); how easily a finger hits a small molecule, only on a real phone                                                                                                                                                                       |
| **Right- and double-click on a phone**                        | On a phone, open a diagram (Cell Cycle Checkpoints, R-HSA-69620): press and hold a molecule for the menu a right-click opens. Tap a box that stands for another pathway, then tap it again, or Open diagram under the sheet's handle: its diagram opens. On an illustration (Cell Cycle, R-HSA-1640170) tap a section twice to open it. In the overview tap a pathway, then Up a level in the sheet to go to the pathway it is in, and Open diagram to open it. Tell us if a second tap opens a diagram when you did not mean it to, or if the long press is too slow or too quick                                                                                                                                                                                                                                                                                                       | The press, the taps, the buttons and that one tap never opens twice are checked automatically (**auto**, spec 034, `phone-touch-ways.spec.ts`); how the long press feels, only on a real phone                                                                                                                                                                                                        |
| **The diagram's hint on a phone**                             | On a phone, open a diagram (Cell Cycle Checkpoints, R-HSA-69620) for the first time: a small note at the top says "Pinch to zoom · tap a molecule". Tap its ✕, or simply touch the diagram, and it goes, and does not come back on this phone. Tell us if it covers something you need, or if it should say something else                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | That it shows once, goes with the ✕ or the first touch, stays away and that the page works when the browser blocks site data are checked automatically (**auto**, spec 034, `phone-hint.spec.ts`); whether the words help, a person's call                                                                                                                                                            |
| **The analysis form on a phone**                              | On a phone, open a diagram (Cell Cycle Checkpoints, R-HSA-69620) and choose Analyse in the ⋮ menu: the kinds of analysis (Qualitative, Quantitative, Species, Tissue; the curator site has no Quantitative) are a row of tabs across the top, which you can swipe sideways; under the chosen one, its title, one sentence about it and "More about this", which shows the full description. Tell us if a sentence does not say enough, or if you miss the pictures                                                                                                                                                                                                                                                                                                                                                                                                                       | The tabs, the sentences, "More about this" and nothing overlapping at 320 px are checked automatically (**auto**, spec 034, `phone-analysis-form.spec.ts`); whether the sentences say enough is a person's call                                                                                                                                                                                       |
| **The analysis form's data on a phone**                       | On a phone, in the analysis form (⋮ menu, Analyse): under Qualitative, Import, Paste, Clear and Export are one row of buttons above the table, which is the screen's width; a long list shows its first 5 rows and "N more rows", which shows the rest; the examples are buttons under the table, each name in full. Try Paste with a list copied from elsewhere (some phones ask first; if the browser refuses, the page says to press and hold the table and choose Paste). Under Species, the species are buttons in rows under "Comparing"; under Tissue, the available and the selected tissues are one list above the other, each its first 5 and "N more rows". Tell us if anything is hard to reach or read                                                                                                                                                                      | The layout, every button doing what the desktop's does, the counts and nothing overlapping at 320 px are checked automatically (**auto**, spec 034, `phone-analysis-form.spec.ts`); how Paste behaves on a real phone's browser is a person's call                                                                                                                                                    |
| **The analysis form's options and buttons on a phone**        | On a phone, in the analysis form (⋮ menu, Analyse), choose an example under Qualitative and Next: a note says what will be analysed (how many identifiers, and what the two options do to them), then each option is a card with a switch, one sentence and "Explanation", which shows the same explanation as the computer's card (the computer's pictures are left out on a phone). Under Qualitative, Species and Tissue (Quantitative as well), the buttons at the bottom (Previous, Close and Next; on the last step Previous, Close where there is one, and See results) stay at the bottom of the screen as the form scrolls, on every step, above the browser's own bar; the steps (Data, Options, Analysis) have their names under their numbers, each in full. Tell us if the note does not say what you expect to be analysed, or if the buttons at the bottom get in the way | The cards, the note, the switches choosing what Next asks for, the buttons at the visible bottom scrolled or not, and nothing overlapping at 320 px are checked automatically (**auto**, spec 034, `phone-analysis-form.spec.ts`); whether the buttons clear a real phone's bars (Playwright has no home bar) and whether the note says enough are a person's call                                    |
| **Quantitative (ReactomeGSA) on a phone**                     | On a phone, in the analysis form (⋮ menu, Analyse), choose Quantitative: the steps (Select method, Add datasets, Options, Analysis) have their names under their numbers, each step is the screen's width, and Previous, Close and Next are at the bottom of the screen as the form scrolls, in place of the round arrows either side. Choose a method, then an example dataset, annotate it and save it (Next says "Save the dataset to continue" until then), choose the options and start the analysis. Try "Guided tour" beside the title on the first step: it points at each thing to tap, Next included. Tell us if anything is hard to reach, too narrow to read, or covered                                                                                                                                                                                                     | The layout, the buttons at the visible bottom, the tour pointing at Next and nothing overlapping at 320 px are checked automatically (**auto**, spec 034, `phone-analysis-form.spec.ts`), with ReactomeGSA's answers replayed; a real analysis on a phone, a dataset of your own and the tour's later steps are a person's call                                                                       |
| **Analysis results on a phone**                               | On a phone, run an analysis (or open a result's link): the Results tab fills the screen under the top bar with a line saying what was run, how many of your identifiers were found ("184 of 230 identifiers found"; with none found, a reminder to check the identifier type) and how many pathways matched, then the pathways ranked, each with its FDR and how many of its molecules were found. Tap Overview to see the picture above the list, and List to go back; tap "FDR ≤ 0.05" to keep the significant pathways; use the pages at the bottom. Tap a pathway: it is selected and shown in the picture; tap it again, or "Open the pathway", to open it. The arrow on a row lists the identifiers found in it. Tell us if anything is hard to reach, too narrow to read, or covered                                                                                              | The list, the switch, the chip, the pages, a tap selecting and a second opening, and nothing overlapping at 320 px are checked automatically (**auto**, spec 034, `phone-results.spec.ts`) over a recorded analysis; whether the list reads well with your own data, an expression analysis and a ReactomeGSA result is a person's call                                                               |
| **Sharing an analysis result from a phone**                   | On a phone, run an analysis (or open a result's link) and tap the share button beside the line saying what was run: a sheet gives the result's address, Copy link, Share… (your phone's own share sheet), Download results (CSV), and a sentence on how long Reactome keeps a result (until its next release). Copy the link or share it to yourself, open it on a computer, and check it opens the same result; download the CSV and check it is the Download tab's CSV Result. Tell us if anything is hard to reach, or if your phone's share sheet does not offer what you expect                                                                                                                                                                                                                                                                                                     | The sheet, the copied address opening the same result in another browser, copying where a browser has no share sheet, and the CSV's address are checked automatically (**auto**, spec 034, `phone-share.spec.ts`) over a recorded analysis; a real phone's share sheet (iOS, Android) and opening the link on another device are a person's call                                                      |
| **Reactome as an app**                                        | Once this is on the test site: on your phone, add the site to the home screen (iPhone: Share, then Add to Home Screen; Android: the browser's menu, Install app), or on a computer install it from Chrome's or Edge's address bar. It should open at the home page in its own window, with Reactome's icon and name. The [user guide's page](/documentation/userguide/install-the-app) has the steps for each device                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Recent analyses on a phone**                                | On a phone, run an analysis (⋮ menu, Analyse, an example and Next), then open Analyse again from another pathway: at the top of the form, "Recent analyses on this phone" opens to the analyses you ran, newest first, each with its sample's name and the day. Tap one to see its result again; Clear forgets them all. Only the result's code, its name and the day are kept, on this phone only. Tell us if the list should say more about each, or if you would rather it were not kept                                                                                                                                                                                                                                                                                                                                                                                              | The list, the tap, Clear and what is kept are checked automatically (**auto**, spec 034, `phone-recent-analyses.spec.ts`); whether it is useful, a person's call. A result is still removed by Reactome at its next release, so an older one in the list may no longer open                                                                                                                           |
| **The statistics, drawn on the page**                         | Open [Statistics](https://beta.reactome.org/about/statistics) and [Computationally Inferred Events](https://beta.reactome.org/documentation/inferred-events), on a computer and a phone, light and dark. They were pictures from the statistics script; they are drawn on the page now: the species tree beside bars for proteins, complexes, reactions and pathways (on the inferred-events page, each species' reactions as a percentage of human's), each bar with its number, then the same numbers as a table. On a phone, buttons above the chart choose which count the bars show (Proteins first), and the table shows each species as a block with its five numbers; nothing should need a sideways scroll. The numbers should match the release's statistics, and the tree the old picture's                                                                                   |
| **Claim your work (ORCID)**                                   | On beta, against ORCID's sandbox (only there until production has its credentials): on the Person page of a sandbox account you control, sign in with ORCID, Claim all, claim again, remove Reactome's works, claim again, and sign out. The works should reach the sandbox record once, removing should take away only Reactome's, and signing out should offer sign-in again. Walked on 15 Dec 2026 with a curator's consent: all passed                                                                                                                                                                                                                                                                                                                                                                                                                                               | The service's whole flow is checked automatically against a stand-in ORCID (**auto**, spec 031 T026, `orcid-whole-flow.spec.ts`), and the Person page's controls (**auto**, `orcid-person.spec.ts`, `orcid-claim.spec.ts`, `orcid-remove.spec.ts`, `orcid-let-us-know.spec.ts`); a real ORCID record only by signing in to one (**human**, spec 031 T027)                                             |
| **When something goes wrong**                                 | Open an address that is no page (beta.reactome.org/no-such-page), a pathway id that does not exist (R-HSA-0000001 in the Pathway Browser and as a detail page), and search for nonsense: each says what went wrong in plain words, names what was asked for, and offers a way on (a search box filled from the address, suggestions). Where a service is down or slow the page says so, with "Try again", rather than "not found" or a spinner that never stops. Tell us if any wording reads oddly to you                                                                                                                                                                                                                                                                                                                                                                               |

## Fixed since 20 August — worth re-testing

Each of these was broken when curators last looked, and each is now covered by a
test — `RELEASE-TESTING.md` names the spec for every row, and says plainly where
a check can only be made by eye.

- **Downloading an illustrated pathway produced nothing at all.** All 218
  illustrated pathways sent their SVG, PNG and JPEG downloads to the content
  service's exporter, which draws nothing and reads pre-made files from disk —
  and the files are not on this machine. The page draws the illustration itself,
  so it now makes the file from what is already on screen, at a higher
  resolution than the server was offering. **Worth a click on any illustrated
  pathway other than Apoptosis**, which is the one the tests happened to use and
  the one that kept passing.
- **96 of the 218 illustrations rendered as a picture of the zoom control.** A
  140×140 image of four arrows where the pathway should be, on downloads and on
  the picture a content detail page shows — Signal Transduction, Developmental
  Biology and Cytokine Signaling in Immune System among them. The renderer
  decided it was finished as soon as any drawing existed, and the zoom control
  is drawn before the illustration arrives, so the heavier the illustration the
  likelier it lost. It now waits for the illustration. Re-scanned after the fix:
  1 of 218 left, and that one is the artwork question below.
- **A person's page counted one of their reactions twice.** The contributor
  pages listed an event once for every time that person had edited it, so a
  reaction edited twice showed up twice and the total was correspondingly wrong
  — 3,310 authored reactions where the contributors table said 3,309, for the
  same person. Each event is now counted once. **Worth a look at any curator
  with a long list**, and at whether the totals on a person's page now agree
  with the contributors table.
- **Downloading a pathway as SBGN failed for almost every pathway.** 9,548 of
  the 9,559 pathways with a diagram returned a server error; the 11 that worked
  were the ones our own tests use, so it looked healthy from the inside. The
  export is built from each pathway's stored diagram, and those files had been
  removed from the machine; they are back, and a test now checks a pathway that
  is deliberately not one of our fixtures. **Worth downloading SBGN from any
  pathway you like**, including non-human ones.
- **Diagrams for every species other than human were blank.** One node without
  graph data threw for the whole diagram build, so switching species left an
  empty canvas with the rest of the page updated around it.
- **Every figure on entity pages was broken.** Our origin answers `/figures/*`
  with the application's own HTML, so each figure was a 200 that was not an
  image. Figures are published to the download bucket now and render.
- **33 of the 74 links on the download page were broken.** Wrong file names
  (`IUPHAR*` for what is published as `GtoP*`, `.tsv` for `.txt`, a missing
  `interactors/` directory) and two whole sections built from a bucket prefix
  that has never existed. All 74 resolve.
- **The download page and homepage advertised the previous release.** The version
  was read once before the content service answered, then kept. Both follow the
  database now, and there is no build-time release number left to go stale.
- **About → Statistics showed release 95's figures.** The number was typed into
  the page's markdown. The content asks for the current release now, so this will
  not need editing again.
- **Tissue Enrichment Analysis could not run.** It asked a hardcoded
  `127.0.0.1` for its sample data. Species comparison, gene-list and
  quantitative (GSA) analyses were checked at the same time and all work.
- **IDG: clicking a pathway showed no overlay.** Only the "overlay on the
  genome-wide view" button created an analysis, so every other link arrived
  without one. All five link kinds now carry the interactor analysis.
- **Reaction page downloads** have moved into the reaction diagram section, in the
  arrangement the current site uses, and now offer the full set (SBML, BioPAX,
  PDF, SVG, PNG at three sizes, PPTX, SBGN). The pictures come from our
  own renderer, so a download is the diagram the page shows.
- **A pathway page's figure** is drawn by the same renderer as its downloads. It
  came from the old server-side exporter, so the picture on the page was in the
  previous site's style while the download beside it was in the new one.
- **BioPAX** is a single link now, Level 3. Level 2 has been superseded for years,
  and offering both put a menu in front of the one people want. Since 5 Dec 2026
  the file comes from the new exporter, which reads the graph database, and is
  named by the pathway's stable id (`R-HSA-….biopax`) rather than its number.
- **The frame around the reaction diagram** no longer has its right border cut
  off, and **the statistics charts** display in full instead of scrolling inside
  their own box.
- **Release calendar cards no longer pretend to be clickable.** They lifted under
  the pointer and did nothing, which is what was reported. The 40 releases that
  have an announcement on this site are now links to it — v57 onwards, near
  continuously — and the other 57, plus anything upcoming, carry no hover
  response at all. A small document icon marks the ones that open something.
- **Icons** come from the release bucket rather than cross-origin from the dev
  machine, so the site no longer depends on that host to draw its own icons.
- **The V97 announcement** is on the site, imported verbatim. V96's text was
  corrected at the same time: it carried "Follow us on [email protected] get
  frequent updates", a sentence nobody wrote, from an earlier import.

### Where to look on beta

Each row is one thing to check and what a correct result looks like.

| Page                                                                                    | What to see                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [/content/detail/R-HSA-6805479](https://beta.reactome.org/content/detail/R-HSA-6805479) | Download links **inside** the Reaction Diagram section — `SBML BioPAX PDF` at the left, `SVG PNG▾ PPTX SBGN` at the right. Every arrow touches the reaction node, and the frame around the diagram is unbroken on all four sides. BioPAX is one link (Level 3), not a menu. A downloaded SVG is the picture on the page |
| [/PathwayBrowser/R-HSA-109606](https://beta.reactome.org/PathwayBrowser/R-HSA-109606)   | Switch Species to _M. musculus_: the diagram redraws. It used to go blank                                                                                                                                                                                                                                               |
| [/idg?gene=TANC1](https://beta.reactome.org/idg?gene=TANC1)                             | Click any pathway in the results: it opens with the overlay applied — hit counts beside the pathways, and a Results tab titled "…of TANC1 interactors"                                                                                                                                                                  |
| [/download-data](https://beta.reactome.org/download-data)                               | Badge reads **Current Release: V97**, and every link downloads a file rather than an error page                                                                                                                                                                                                                         |
| [/about/statistics](https://beta.reactome.org/about/statistics)                         | The chart and table say **Release** and the number of the release being served                                                                                                                                                                                                                                          |
| [/about/news](https://beta.reactome.org/about/news)                                     | **V97 Released** at the top. Open it: the figure loads and `help@reactome.org` is a working link                                                                                                                                                                                                                        |
| [/content/detail/R-HSA-446193](https://beta.reactome.org/content/detail/R-HSA-446193)   | The Glycobiology figure appears. Figures were broken everywhere on this site until 21 Aug                                                                                                                                                                                                                               |
| [/content/detail/R-HSA-109606](https://beta.reactome.org/content/detail/R-HSA-109606)   | The diagram thumbnail is in the new style — the same picture its download gives you                                                                                                                                                                                                                                     |
| [/about/release-calendar](https://beta.reactome.org/about/release-calendar)             | Cards for v57 and later open that release's announcement; older ones and upcoming ones do not move under the pointer                                                                                                                                                                                                    |
| [/community/icon-lib](https://beta.reactome.org/community/icon-lib)                     | Icons all draw (they come from the release bucket now, not the dev machine)                                                                                                                                                                                                                                             |
| [PathwayBrowser → Tissue](https://beta.reactome.org/PathwayBrowser?analysisTab=tissue)  | Pick a tissue, move it across, Next: an overlay appears. This could not run at all before                                                                                                                                                                                                                               |

Not bugs, so as not to waste your time:

- **Ten or eleven figures are still missing** — the list is in section 1. They are
  broken on reactome.org too.
- **`/admin` returns 403.** Deliberate: the content editor is not exposed publicly.
- **`/tag/release` 404s, and that is not a missing page.** Production's version is
  a tag listing of the 21 release announcements; `/about/news` here lists all 39.
  Only the old URL is gone, and a redirect would cover that if anything links to
  it.
- **The first GIF or PowerPoint download of a given diagram can take a while.**
  It is rendered on demand and then cached; the second is immediate.

## Decisions they should know about

- **Downloaded and exported figures show every protein and molecule label at
  full size** (from 5 November 2026). On the site, zooming in shrinks a protein's
  or molecule's label and moves it aside, to make room for its 3D structure or
  chemical picture. Those pictures are never part of a downloaded figure, so a
  download left the shrunken label beside empty space. Whether a download had the
  shrunken label at all was chance, because the picture loads late. The site
  itself is unchanged. **If a downloaded label, a structure or a drug badge looks
  wrong, this change is the first suspect:** the render page turns structures off
  with `--structures: 0`.
- **PowerPoint files are built out of shapes**, one per compartment, connector,
  entity and sub-pathway tint, editable the moment the file opens. They carried
  the diagram as a single vector image until now, on the argument that one click
  to convert it was worth not writing a second renderer. It was reported as "the
  whole pathway diagram is treated as a single item", so the renderer is written.
  The site's page still decides every position, colour, opacity, dash and font,
  and hands them over as data — so this is a spelling of the diagram, not a
  second opinion about it, which is what drifted before.
  Complexes, sets and genes draw their body from an image rather than a fill, and
  those now come through as their real shape — an octagon for a complex, a
  braced box for a set, with the drug marker at its own size. Before that they
  were empty rectangles: 65 of the 203 glyphs on one diagram. One thing it still
  does not carry: edges with weights keep their points but not their rounded
  corners. **Say if that matters** and it goes in next.
- **The slide is the size of the diagram**, as production's is — 56 by 32 inches
  for Apoptosis, with labels at 5 to 53pt. Fitting the diagram onto an ordinary
  13.3in slide instead put every label at 1.65pt.
- **GIF and PPTX now come from our own renderer**, so what you download is what the
  site draws. For **illustrated** pathways they still come from the content
  service, deliberately: it serves the same illustration file either way.
- **GIF renders at the diagram's own size** (around 6000px wide) rather than being
  fitted to 2000px. Fitting it made 8pt labels unreadable. It stays around 1 MB
  because only what changes between samples is stored.
- **Exported figures are always light.** The diagram has a full dark theme and the
  renderer can use it, but it is not offered in the download panel: the dark
  palette is designed for the screen, and as a standalone figure it reads as muddy.
  Say the word if anyone actually wants dark figures.
- **The download panel has one checkbox for sub-pathway highlighting**, which
  applies to every format including the server-rendered ones. Off leaves the tints
  and labels out of the figure.
- **If GIF or PPTX fails**, it is probably the render service rather than the
  diagram: those two are produced by a service running alongside the site. Report
  it as "GIF download failed" and we will look at the service, not the diagram.

- **DisGeNET is not being ported** ([#92](https://github.com/reactome/WebsiteAngular/issues/92)). Team
  decision, 2026-08-19: the overlay page is gone, and old links land on a
  not-found page offering the same path on reactome.org so nobody hits a dead
  end. As of 2026-08-22 the **DisGeNet button in the interactor overlay list is
  gone too** — its service returns 404 on dev and on production (DisGeNET moved
  to a commercial licence), so the button could only ever fail. The service-side
  plumbing is still in the code if this is ever revisited.
- **Right-click menu, molecules download, analysis error handling, hierarchy scrolling, compare mode** — all previously reported and now fixed. Worth a spot-check but we are not blocking on it.
- **The minimap is interactive again.** It was removed deliberately to save time; two people reported it, so pressing or dragging it now pans the diagram.

## Waiting on someone else

- **The render service runs in a container now** (`restart: unless-stopped`), so a
  reboot no longer stops GIF and PPTX. **Rate limiting is now in front of it**, so
  the condition this listed is met: nginx gives `/RenderService/` its own budget
  of 2 requests a second with a burst of 8 — the service's own queue depth, past
  which it is rejecting anyway. The same budget now covers the Java exporters
  that draw (`/ContentService/exporter/diagram|fireworks|document|event`), which
  had none; the reaction-diagram JSON on the same prefix is deliberately outside
  it, being 2.9 KB in 0.17s and on every reaction page's critical path. The site-wide limit it previously fell under is
  100 a second, which is sized for page assets, not for a headless browser
  drawing a 12000-pixel canvas. Crawlers on the old
  `/ContentService/exporter/*` URLs are what exhausted Tomcat's heap and took the
  origin down; this is the bound that stops that repeating.
- **Cloudflare cache purge** — one-off, for figures cached before 2026-08-20.
  Nothing new is cached now.
- **[#139](https://github.com/reactome/WebsiteAngular/issues/139) native cytoscape
  shapes** needs the cytoscape team; it is their catalogue we would be adding to.
- **[#153](https://github.com/reactome/WebsiteAngular/issues/153) skipping the
  diagram.json conversion** touches the shared diagram library, so it needs
  beaversd and guanmingwu before anyone starts.

- **ORCID "Claim Your Work" ([#114](https://github.com/reactome/WebsiteAngular/issues/114))** — built (spec 031) and live on beta against ORCID's sandbox; a curator and the maintainer walked it there on 15 Dec 2026, and it all passed. Production needs ORCID's Production Member API credentials, and ORCID asks for a demonstration of the sandbox integration first: the maintainer requested one on 15 Dec 2026. Until the credentials are in place, production keeps ORCID switched off.

- **Quantitative results not appearing ([#1462](https://github.com/reactome/WebsiteAngular/issues/1462))**
  — waiting on ReactomeGSA
  ([gsa-backend#80](https://github.com/reactome/gsa-backend/issues/80)). ReactomeGSA
  hands each result to a Reactome server; beta now asks it to use this server, so
  results are stored where beta can open them, and a result that cannot be loaded
  says so rather than vanishing. But for the release server's own name ReactomeGSA
  still delivers to reactome.org, so a result there cannot be opened until
  ReactomeGSA's change is released. Re-test (Camera on the MelanomaRNA-seq example)
  once it is.

## Also waiting on you

**The eleven missing figures are fixed, and will appear at v98.** They were
corrected upstream; release 97 — which is what beta serves — simply does not
carry them yet. So the broken images on those pages are a release artefact
rather than a website fault or an outstanding curation decision, and nothing
here needs doing.

Recorded because the previous version of this report asked whether the five
named after papers (Dunn2005, Kaufman2002 ×3, Rutter2006) had been withdrawn for
licensing, and whether `man7a.png` should be renamed. Both questions are closed:
the fix happened elsewhere.

**Circadian clock's illustration cannot be saved as PNG or JPEG, and this one
needs an artwork change rather than a code change.**
`R-HSA-9909396.svg` builds six of its shapes out of `<foreignObject>` — an
element that embeds an HTML box inside the drawing, which is how a design tool
exports a conic gradient, since SVG has no such gradient of its own. A browser
refuses to turn any drawing containing one into a picture file; it is a security
rule, not a bug we can work around. SVG downloads fine, and the page displays
normally.

It is the only one of the 218 that does this. If the file is re-exported with
those six shapes flattened — or the gradient redrawn with the radial gradients
SVG does have — every format works again. Until then the download says exactly
that rather than failing with a browser error.

**A protein page shows the experimental structure whenever there is one.**
Decided on a sitewide call, 19 Sep 2026, and implemented: if the entity carries a
PDB cross-reference the viewer opens on it, and AlphaFold's predicted model is
shown only when no experimental structure exists.

This was not the race the earlier version of this report described. The code
preferred AlphaFold outright whenever AlphaFold had a model, so BCL2 — which has
an experimental `5JSN` — opened on `AF-P10415-F1` every time rather than
sometimes. Worth re-checking BCL2 on beta: it should now open on `5JSN`, and the
source list should offer the experimental entry first.

## In the old browser, not in this one

Found while turning the release checklist into tests, and **both are now built**
(`specs/001-interactor-confidence-filter`). The confidence slider opens at 0.45,
the value the old browser opens at, and is remembered per resource the way the old
browser remembers it. The download beside it carries every interaction the
resource holds for that entity, deliberately not the filtered view: a file named
for what you can see is a file you cannot check anything against.

Two things about them are worth a curator's eye, because they are judgements
rather than parity:

- The count beside each resource is **interactions**, the same unit as the badge
  on an entity, with the number of entities carrying them in the tooltip. It was
  briefly entities, which made one resource read "15" beside a badge reading
  "17".
- The badge is not drawn below 0.6 zoom, where it is six pixels holding a
  two-digit number. The old browser stops drawing it too, at its own 0.5 tier.

**The count beside each resource now follows the pathway on screen.** It did not:
the tally was cleared only when a new count was stored, and nothing was ever
stored while the cache was full, so the second pathway you opened kept the first
one's numbers for the rest of the session. Reported from the browser and fixed —
worth one look, because the numbers were plausible rather than obviously wrong.

**Your selection survives opening a pathway from inside the diagram.** Searching
for an entity and then double-clicking a pathway box replaced your selection with
the pathway you had just left, so a searched entity came back unselected. It is
kept now. The flag was never the problem — that always survived.

**Downloading an illustration as SVG, PNG or JPEG works again on beta.** It had
been returning nothing at all: the exporter reads those from a directory on the
dev box that had been cleared to reclaim space, so the request 404'd while
ordinary diagram downloads carried on working (those are drawn in your browser,
not on the server). Restored for the pathways we test with. **If you hit an
illustration that still fails, that is why** — it is a gap in what is cached on
this machine, not a fault in the site. Issue #230 carries the proper fix.

**The search page can now answer a question, and it asks first.** Above the
results there is an invitation — "Ask React-to-Me about …". Nothing happens
until you click it: the answer takes about ten seconds, and the results below
are ready immediately, so it never delays them. Clicking asks you to confirm you
are a person, once per visit, and then the answer streams in with its sources as
links you can follow.

Three things worth knowing before you judge it. Long answers start collapsed, so
they cannot bury the results — "Show more" opens them. Sources differ by what
you asked: a pathway question cites entries you can open in Reactome, while a
question about using the site cites userguide pages. An answer can also arrive
with **no sources at all**, and that is correct rather than broken — the panel
then shows no sources heading rather than an empty one. And the panel answers
once; "Continue in React-to-Me" carries you into a conversation, though it does
not yet carry your question with it.

If it says nothing after you ask, that is a real answer too — it means nothing
in Reactome matched, and the search results are unaffected.

**A mistyped address in the analysis options is now caught.** `someone@` used to be
accepted: the form knew it was malformed — the box turned red — but no message
said why, and the analysis was submitted with it anyway, so no mail ever
arrived. The box now explains itself and Continue waits until the address is
either valid or empty.

**Leaving the address empty is fine and always was.** The analysis runs, results
appear as usual, and no mail is sent because none was asked for. The address is
optional by design. What the GSA server does about a report it cannot mail is on
a machine we do not control, and that remains #168.

**The interactor overlay now survives you moving around.** Choosing a resource
and then opening another pathway used to lose it, including coming back to the
pathway you chose it on — so the three clicks had to be repeated every time. It
persists now, and a link carrying it opens with it drawn.

**The whole overlay is reachable from the keyboard.** The Species and Overlay
controls could not be focused or activated without a mouse, and were announced to
a screen reader as nothing at all. Both are operable now — Tab to them, Enter or
Space to open, Escape to close — and closing returns you to where you were.

**The menus, the pathway tree and the analysis form work from the keyboard**
(spec 038). The header's menus opened only under a mouse; now the down arrow or
Space opens one at its first page, the arrows move through it and Escape closes
it. The pathway tree is one Tab stop, not two for every pathway: the arrows move
through it and open and close a branch (a branch opened for the first time also
shows its pathway, as the arrow beside it does with a mouse), and Enter shows a
pathway or a reaction. Escape closes the analysis form, and while it is closed
its fields no longer take the focus out of sight. Wherever the keyboard is, a
clear ring shows it, in the light theme and the dark. On a phone, the menu's
sections are reached with Tab and opened with Enter, and Escape closes the menu.
The details panel's tabs, and the two analysis option cards, scroll from the
keyboard once they have the focus. In the results table the filters button is
a control of its own beside the name's sorting, where a screen reader finds it;
it was hidden inside the sort control.

**"Add overlay resource" now works, and keeps your data.** The button labelled
Close did nothing at all -- a Material directive was missing, so the attribute
sat inert and only Escape or a click outside would close the dialog. A rejected
upload said nothing either: the spinner ran on and the dialog sat there, which is
hard to tell from being stuck.

Both are fixed, and with them the thing worth a curator's attention: a file or a
paste is now read **in your browser**. Nothing is sent anywhere. Before, it was
posted to the server, parsed there, stored on disk indefinitely -- the store
holds uploads going back to 2019 -- and given a token that appeared in the page's
address, so the link carried the data to anyone who had it.

Uploading is still offered, as a tick-box, because that token is what lets an
overlay survive a reload or open for a colleague. It is now a choice you make
rather than one made for you, and the dialog says which you are getting. There is
also a note explaining the format it expects, which nothing said before.

## Known and deliberately not fixed

- [#136](https://github.com/reactome/WebsiteAngular/issues/136) node spacing / text size — already labelled `wontfix` upstream of us.

## Honest limits: what a machine cannot judge

The checks a person makes before every release, and why a machine cannot make
each one, are the list at the top of `RELEASE-TESTING.md` ("Before every
release: checked by a person"). One thing that list no longer has: a pathway
added in the release is opened by `e2e/release/new-in-this-release.spec.ts`,
which reads the new and updated pathways from the release announcement.

Accessibility is checked automatically (**auto**, spec 038): every kind of page
and the Pathway Browser's views at desktop and phone width, light and dark, by
`e2e/accessibility/check.spec.ts`, and the main controls from the keyboard by
`e2e/keyboard.spec.ts`. The check holds the page's structure too: a header, a
main and a footer a screen reader can jump between, a heading at the top of each
page and headings that do not skip a level. A machine finds roughly half of what fails WCAG: it
cannot tell whether a name, a heading or the reading order makes sense, so a
person using a screen reader is still the judge of that. That is a walk done once (spec 038, T032), not a check every
release; anything it finds becomes a task in the spec.

What search engines and link previews see is checked automatically too
(**auto**, spec 038): each page's title, description, address and link card,
the structured description of pathways and molecules, the robots rules and the
sitemaps. The rows are in `RELEASE-TESTING.md`.

---

## Process notes for whoever runs a release

- **Announcements**: `npm run import:news -- --missing` brings over anything
  published on the current site, verbatim, and refuses to write a file whose text
  does not match the source word for word. It does not write prose.
- **Figures**: new figures are published to the release's file store with the
  team's own release tooling, which is documented outside this repository.
- **Verifying a release**: the first item of the list at the top of
  `RELEASE-TESTING.md`. `npm run e2e:release` runs the checks that only a
  finished release can answer — every top-level pathway draws, every download
  link resolves, the version and news and statistics match what is being served.
  Run it against a site a release has just been published to, from a machine
  that can reach the site's server directly (`E2E_SITE_ADDRESS`, item 1 there
  says how): the site's edge turns GitHub's runners away, so the **Release
  verification** workflow is only useful where it lets them through. It ran
  nightly against beta until 2026-09-15, which was a poor proxy for a
  quarterly event and had quietly stopped reporting.
- **Expression data** (the Expression tab, spec 024): the tissue tables are not
  in the repository. `node tools/content-node/snapshot-expression.ts --out <folder>`
  fetches each listed experiment from Expression Atlas and refuses to write one
  that does not match its source; the folder is `EXPRESSION_FILES_DIR` in the
  host's `.env`. Run it when Expression Atlas updates an experiment or a species
  is added, then restart the content service and purge `/ContentService/expression/*`.
- **Content**: `npm run build` stages content itself now. It used to only index
  it, so a build could list a new announcement and serve an empty page for it.
