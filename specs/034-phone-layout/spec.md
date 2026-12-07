# Feature Specification: Phone layout

**Feature Branch**: `spec034/phone-layout`
**Created**: 2026-12-05
**Status**: Draft
**Input**: The phone design pass of 5 Dec 2026, approved by the project's owner the same day. It followed the quick phone fixes (#1196, #1198), which stopped pages being wider than the screen. This spec is the redesign that comes after them: a lighter site, then search, the detail page, the Pathway Browser and analysis, each laid out for a phone.

## Where things stand

Measured on the beta site on 5 Dec 2026, in Chromium at 390×844 with a phone's user agent and touch, a fresh cache, bytes on the wire:

| Page                             | Requests | Transferred |
| -------------------------------- | -------: | ----------: |
| Home                             |       75 |      9.4 MB |
| Search for TP53                  |       72 |      9.1 MB |
| Detail page, a protein (TP53)    |       88 |      8.3 MB |
| Detail page, a pathway           |       70 |      8.1 MB |
| Pathway Browser, an illustration |      117 |      9.5 MB |
| Pathway Browser, a diagram       |      208 |     10.8 MB |
| Analysis form                    |       97 |      9.4 MB |
| Analysis results                 |      119 |      9.7 MB |

Two items loaded on every page make up about 7 MB of that: an icon font asked for with every icon and every variation (5.2 MB), and a 3D structure viewer (1.8–2.0 MB) that blocks the first paint and that most pages never show.

On a phone today:

- Search is only on Home and on the search page. Other pages have the logo and a menu, and the menu has no search.
- The search results start about 480 px down the screen, and the counts by type are behind "Show filters".
- TP53's detail page is 14,549 px tall. It opens with labelled fields beside a structure viewer squeezed to 60 px wide, with nothing that says what the protein does. "Other forms" is one list of 1,328 rows.
- In the Pathway Browser the toolbar runs off the screen, the diagram is a thumbnail, the zoom controls and the minimap cover a third of it, and the details panel takes 40% of the height with nothing selected. The help tells phone users to right-click, double-click and hover.
- The analysis form's illustrations take a 300 px column, and its steps, table, examples and buttons overlap. The results open with a picture and a colour bar over 60% of the screen; the list sits under the tabs, with a paginator floating over it. Nothing offers a way to share a result or come back to it.

## Decisions

The owner decided these on 5 Dec 2026. They are not open questions.

1. **Search**: a visible search bar in the header of content pages, and a search icon in the Pathway Browser's top bar.
2. **A protein's summary**: UniProt's function text, cut to two sentences, its references removed, labelled "From UniProt". An event uses its own summation.
3. **One details panel**: the panel the Pathway Browser and the detail page already share is made phone-aware once, and both use it.
4. **The 3D viewer loads on demand on every device**, not only on phones.
5. **The analysis form on a phone**: the four analysis types as a horizontal tab strip, the table at full width, the examples below it, the option cards stacked, and a sticky Previous/Close/Next footer.
6. **The Pathway Browser on a phone**: the diagram fills the screen; the hierarchy, with search, is a drawer from the left; the details are a bottom sheet with three heights (peek, half, full).
7. **Desktop stays as it is.**

## User Scenarios & Testing _(mandatory)_

Every story is checked on phone screens of 390×844 and 320×568, with touch.

### User Story 1 - Pages a phone can afford (Priority: P1)

A researcher on a mobile connection opens any page. It arrives in about a seventh of today's data, and its first paint is not held up by a viewer the page does not show. Nothing looks different.

**Why this priority**: every page costs a phone 8–11 MB today, and every other story is measured on top of it. It changes nothing a reader sees, so it can go first and alone.

**Independent Test**: re-run the measurement above on the same pages, in the same set-up, and compare the two tables; open every page at desktop and phone width and see each icon drawn.

**Acceptance Scenarios**:

1. **Given** any page, **When** it loads on a phone with an empty cache, **Then** the icon font it downloads holds only the icons the site names, and is at least 95% smaller than today's 5.2 MB.
2. **Given** an icon named anywhere in the site's code or data (a template, TypeScript, a data file), **When** the icon list is checked, **Then** a name missing from the font's list fails the check.
3. **Given** a page with no structure viewer on screen, **When** it loads, **Then** no part of the 3D viewer is downloaded, and nothing blocks its first paint.
4. **Given** a structure viewer shown (on a desktop, open at once as today; on a phone, when its section is opened), **When** it is first shown, **Then** the viewer loads and draws the same structure as before.
5. **Given** the home page, the search page and the Pathway Browser with the analysis form closed, **When** each loads, **Then** no animated-illustration player, no 1 MB loading picture, no second icon font and no second copy of the monospace font is downloaded, and the home page's carousel images and sponsor logo are sized for the screen.

---

### User Story 2 - Help written for touch (Priority: P2)

A reader on a phone opens the Pathway Browser's Info tab. It tells them to pinch, drag and tap, not to right-click, double-click or hover. A reader with a mouse sees today's words.

**Why this priority**: it is small, stands alone, and stops the site telling phone users to do things they cannot do.

**Independent Test**: open the Info tab for a diagram, an illustration and the overview with a touch screen, then with a mouse, and read the words.

**Acceptance Scenarios**:

1. **Given** a touch screen as the main pointer, **When** the Info tab is shown for a diagram, an illustration or the overview, **Then** it gives the touch words (FR-008), and none of "right-click", "double-click", "hover" or "press Esc".
2. **Given** a mouse, **When** the same tab is shown, **Then** it gives today's words, unchanged.

---

### User Story 3 - Search from any page (Priority: P2)

A researcher on a phone, reading a news item, wants TP53. The header has a search bar; they type, and the results show the counts by type as a row of chips, the first result near the top of the screen.

**Why this priority**: search is the site's most used way in, and on a phone it is two pages away from most pages.

**Independent Test**: from a content page, a detail page and the Pathway Browser, search for TP53 on a phone; filter the results by type with one tap.

**Acceptance Scenarios**:

1. **Given** any content page other than Home and the search page, **When** it is shown on a phone, **Then** a search bar sits in the header between the logo and the menu, and a search from it opens the search page with the results.
2. **Given** Home or the search page, which have their own search box, **When** shown, **Then** the header has no second search bar.
3. **Given** the Pathway Browser on a phone, **When** shown, **Then** its top bar has a search icon instead of a bar (FR-020).
4. **Given** search results on a phone, **When** shown, **Then** the counts by type are one row of chips (all, then each type with its count), the species and the other filters a second row, one tap filters, and the first result begins within the first 300 px of the page.
5. **Given** a query that names one gene or protein exactly (P3, optional), **When** the results are shown, **Then** a "best match" card leads them, with its name, its UniProt accession, the first sentence of what it does, and links to its details and to its pathways with their count.

---

### User Story 4 - A detail page that starts with what it is (Priority: P2)

A student on a phone opens TP53's page. It starts with its name, its type, species and compartment, its ids to copy, and two sentences from UniProt on what it does. Three tiles give the counts (pathways, other forms, species). The sections below are closed, and open with a tap. A dock at the bottom offers "View in a pathway", download, cite and share. The same panel, the same way, is what the Pathway Browser shows for a selection on a phone.

**Why this priority**: it is the page a search leads to, and today it is 14,549 px of rows with nothing that says what the protein is.

**Independent Test**: open a protein's, a complex's and a pathway's detail pages on a phone; read the summary; open and close each section; use each button of the dock. Then open the same pages at desktop width and compare them with today's.

**Acceptance Scenarios**:

1. **Given** a protein with UniProt's function text, **When** its page opens on a phone, **Then** the first screen shows its name, type, species, compartment, ids and a summary of at most two sentences of that text, without its references, labelled "From UniProt".
2. **Given** an event, **When** its page opens on a phone, **Then** the summary is the first sentences of its own summation, cut before the citations.
3. **Given** an entity with neither, **When** its page opens, **Then** there is no summary and no empty box.
4. **Given** the page on a phone, **When** shown, **Then** every section the desktop page has is there, in the same order, closed, and opens and closes with a tap; the 3D structure section downloads nothing until it is opened.
5. **Given** "Other forms" or another long table on a phone, **When** opened, **Then** its rows are stacked cards, filtered by chips (for other forms: all, reference, disease variants, each with its count), and long lists show a first few with "Show N more".
6. **Given** the pathways an entity is in, **When** shown on a phone, **Then** they are grouped by their top-level pathway, each group's count shown, and the counts add up to the total; each pathway is a card with its stable id and a link to its diagram, and a group shows 3 and then "Show N more".
7. **Given** the page on a phone, **When** scrolled, **Then** the dock stays at the bottom with View in a pathway, Download, Cite and Share, and Share uses the phone's own share sheet where the browser offers one, copying the link otherwise.
8. **Given** the page at desktop width, **When** shown, **Then** it is as it is today.

---

### User Story 5 - The Pathway Browser fills a phone (Priority: P2)

A researcher on a phone opens a pathway. The diagram fills the screen under one top bar: a menu button, the pathway's name, search and an overflow menu holding Analyse, Compare, Perturb, Download and Legend. The menu button opens the pathway hierarchy as a drawer, with a search at its top.

**Why this priority**: the Pathway Browser is the site's centre; on a phone today the diagram is a thumbnail under controls.

**Independent Test**: open a diagram, an illustration and the overview on a phone; use each item of the overflow menu; open the drawer, search in it, choose another pathway.

**Acceptance Scenarios**:

1. **Given** a pathway on a phone, **When** opened, **Then** the diagram takes the screen below one top bar, and no control runs off the screen at 320 px.
2. **Given** a phone (a phone's width and a finger), **When** the diagram is shown, **Then** there is no direction pad, zoom slider or minimap; pinch and drag zoom and move it; one Fit button stays in reach.
3. **Given** the top bar's overflow menu, **When** opened, **Then** it holds Analyse, Compare, Perturb, Download and Legend, each doing what its desktop control does.
4. **Given** the menu button, **When** tapped, **Then** the hierarchy opens from the left over a scrim, with the species, a close button and a search for pathways and reactions; it opens on the current pathway; choosing a pathway closes it and shows that pathway.
5. **Given** the legend on a phone (a phone's width and a finger), **When** asked for, **Then** it opens in the details sheet, and nothing sits on the diagram's edge. With a mouse at a phone's width the legend stays on the edge, and the menu's Legend slides it out and back.
6. **Given** a first visit on a phone (P3, optional), **When** the diagram is first shown, **Then** a one-time hint says "Pinch to zoom · tap a molecule", and does not come back once dismissed.

---

### User Story 6 - Tap a molecule, pull up its details (Priority: P2)

On a phone the details are a bottom sheet. With nothing selected it shows the pathway's name at peek height. A tap on a molecule outlines it, moves it into view above the sheet, and raises the sheet to half height with its name, type and id. Swiping up shows everything; swiping down shows the whole diagram.

**Why this priority**: it is how a phone reader reaches anything in a diagram; it needs Stories 4 and 5.

**Independent Test**: on a phone, tap a molecule, a reaction and empty space in a diagram, and a section of an illustration; drag the sheet between its heights.

**Acceptance Scenarios**:

1. **Given** a diagram with nothing selected, **When** shown on a phone, **Then** the sheet is at peek height, showing the pathway's name, and the diagram keeps at least 80% of the screen's height.
2. **Given** a tap on a molecule or reaction, **When** it lands, **Then** the element is selected (outlined in the diagram's selection colour, and in the address as today), it is moved into view above the sheet, and the sheet rises to half height.
3. **Given** the sheet, **When** dragged or swiped, **Then** it settles at peek, half or full height, and is reachable from the keyboard and a screen reader as today's divider is.
4. **Given** a tap on empty space, **When** it lands, **Then** the selection clears and the sheet returns to peek.
5. **Given** an action that needs a right-click or a double-click with a mouse (an entity's popup, going up a level in the overview, opening a section of an illustration), **When** on a touch screen, **Then** there is a touch way to do it (a long press, or a button in the sheet), and a single tap never does it twice.
6. **Given** a tap that drags, **When** it moves the diagram, **Then** it pans and selects nothing.

---

### User Story 7 - Run an analysis on a phone (Priority: P2)

A researcher pastes a list of identifiers into the analysis form on a phone. The four types are a tab strip; the table is the screen's width; the examples are chips below it; the options are stacked cards; Previous, Close and Next stay at the bottom.

**Why this priority**: today the form's parts overlap on a phone, and the analysis cannot be run with confidence.

**Independent Test**: on a phone, run each analysis type with an example, and paste a list of 30 identifiers into the table.

**Acceptance Scenarios**:

1. **Given** the form on a phone, **When** opened, **Then** the four types are a horizontal tab strip, each type's description is one sentence with "More about this", and nothing overlaps.
2. **Given** the data step, **When** shown, **Then** the table takes the full width with Import, Paste and Clear in one toolbar, a long list shows a first few rows and "N more rows", and the examples are chips below it.
3. **Given** the options step, **When** shown, **Then** each option is a card with a switch, one sentence and the existing explanation behind "Explanation", and a note says what will be analysed.
4. **Given** any step, **When** scrolled, **Then** Previous, Close and Next stay at the bottom of the visible screen, above the browser's own toolbar and the phone's home bar.
5. **Given** the quantitative (GSA) step, **When** shown on a phone, **Then** it follows the same layout as far as its own form allows, and nothing overlaps.

---

### User Story 8 - Read the results on a phone, finish on a computer (Priority: P2)

The results open as a ranked list of pathways, each with its FDR and how many of its molecules were found. The overview picture is one tap away. A "Share link" opens a sheet with the result's address, to copy or to send to oneself and open later on a computer.

**Why this priority**: it is the end of the analysis journey; a phone is where many people look, and a computer is where many finish.

**Independent Test**: run an analysis on a phone; read the list; filter it to FDR < 0.05; open a pathway from it; share the link and open it in another browser.

**Acceptance Scenarios**:

1. **Given** results on a phone, **When** shown, **Then** the first screen gives the sample's name, the analysis type, how many identifiers were found and how many pathways matched, then the list, ranked; the overview picture is behind a "List / Overview" switch.
2. **Given** each row, **When** shown, **Then** it gives its rank, the pathway's name, the FDR and "N of M found"; a tap opens the pathway with the analysis overlaid, as the table's row does today.
3. **Given** the list, **When** the "FDR < 0.05" chip is tapped, **Then** only those rows remain, and the paginator is in the list's flow, not over it.
4. **Given** "Share link", **When** tapped, **Then** a sheet gives the result's address (the Pathway Browser with `?analysis=<token>`), "Copy link", and "Share…", which uses the phone's share sheet where the browser offers one and copies otherwise; and it says how long the result is kept, in words that match the service's setting (FR-031).
5. **Given** the sheet, **When** "Download results (CSV)" is tapped, **Then** it downloads the same file as the Download tab's pathway CSV.
6. **Given** this phone has run analyses before (P3, optional), **When** the form opens, **Then** "Recent analyses on this phone" lists them by sample name, kept only in this browser and holding only tokens and names.

---

### Edge Cases

- **Safari's visible height** is 660–750 px on a 390×844 phone, and changes as its toolbar shows and hides: sheets, docks and sticky footers are placed by the visible height and the safe area, never by the screen's full height.
- **A phone turned sideways** (844×390): the phone layout still applies below the width breakpoint; above it, the desktop layout.
- **A tablet or a laptop with a touch screen**: the layout follows the width, the wording follows the main pointer (FR-008), so a wide touch screen gets the desktop layout with touch words.
- **An icon named only in data or computed in code** (a name built from a string): the icon check reads data files and TypeScript too, and an icon name it cannot read statically is listed by hand beside the check.
- **The icon font fails to load**: the page still works; icons show as their names, as today.
- **The 3D viewer's script fails to load**: the structure section says so and offers to retry; nothing else on the page is affected.
- **UniProt's text has fewer than two sentences, starts with a heading, or is all references**: the summary shows what remains, or no summary.
- **A protein in hundreds of pathways, or a list of 1,301 disease variants**: grouped, counted and cut to "Show N more"; the page stays fast.
- **A share sheet the browser does not offer**, or a refused clipboard: the link is shown selected, for the reader to copy.
- **An expired analysis token** opened from a shared link: today's "no longer available" message.
- **Pinch on an illustration or the overview**: zooms the picture, not the page.

## Requirements _(mandatory)_

### Functional Requirements

**General**

- **FR-001**: The phone layout MUST apply at a viewport width of 700 CSS px or less (the breakpoint the Pathway Browser already uses), and MUST be checked at 390×844 and 320×568 with touch.
- **FR-002**: At widths over 700 px, every page MUST look and behave as it does today, apart from the differences this spec names (FR-004's icons) and its loading changes.
- **FR-003**: Every sheet, dock and sticky footer MUST be placed by the visible viewport and the safe area (dynamic viewport units, the safe-area insets), and MUST NOT cover content it cannot be moved off.

**Story 1: data weight**

- **FR-004**: The site MUST ask for one icon font, Material Symbols Rounded, limited to the icons the site names and the variations it uses. Icons drawn today with Material Icons MUST be drawn with Material Symbols; the change in their look is a declared difference, shown in the pull request with before and after pictures.
- **FR-005**: A check MUST collect every icon name the site uses (in templates, in TypeScript and in data files) and MUST fail on a name missing from the font's list, and on a name in the list that nothing uses. It MUST be seen failing on both.
- **FR-006**: The 3D structure viewer's script and stylesheet MUST load only when a structure viewer is first shown, on every device, and MUST NOT block a page's first paint. The second copy of the monospace font (Roboto Mono, also loaded from Google Fonts) MUST go. The 1 MB loading picture MUST load only for a diagram, or be replaced by a light spinner. The animated illustrations' player MUST load only when an animation is first played. The home page's carousel images MUST be sized for the screen (and loaded eagerly only for the visible slide), and the sponsor logo MUST be resized to its display size.
- **FR-007**: The measurement of 5 Dec 2026 MUST be re-run on the same eight pages in the same set-up after each data-weight pull request, and its before and after table kept in this spec's folder.

**Story 2: help written for touch**

- **FR-008**: When the main pointer is coarse, the Info tab MUST give these words, and today's otherwise:
  - _Pathway diagram:_ "**Pinch to zoom, drag to move.** Zoom in far enough and molecules show their structures." · "**Tap a molecule or reaction**: it is highlighted and its details open in this panel. Tap empty space to clear." · "**Swipe this panel** up for everything about the selection, down to see the whole diagram." · "**Open the pathway list** to find another pathway, or a reaction in this one." · "**Analyse, compare, download** are in the menu at the top right."
  - _Illustration (EHLD):_ "**Pinch to zoom, drag to move.**" · "**Tap a section** to see what it does." · "**Tap it again**, or **Open diagram** in the panel, to dive into the detailed diagram."
  - _Overview (Reacfoam):_ "**Pinch and drag** to explore." · "**Tap** a pathway to select it." · "**Up a level** in the panel takes you back out." · "**Open diagram**, or tap the selected pathway again, for the step-by-step view." · "**Fit** resets the view."
- **FR-009**: Words that name a control (the panel's swipe, "Up a level", "Open diagram", "Fit", the menu) MUST name one that exists when they are shown; until Stories 5 and 6 provide it, the sentence is left out. Likewise a sentence that describes a gesture that does not work yet on a touch screen (measured for T014: a pinch in the illustration and the overview, a tap on an illustration's section) is left out until the story that makes it work adds it.

**Story 3: search**

- **FR-010**: Every page laid out by the site's header, except Home and the search page, MUST show a search bar in the header on a phone, reusing the site's search bar, opening the search page with the query.
- **FR-011**: The search page on a phone MUST show the counts by type as one row of chips and the species and other filters as a second, each filter one tap, the React-to-Me banner cut to one line, and each result a compact row (its type's icon, its name with the match highlighted, its stable id); the first result within the first 300 px.
- **FR-012** (P3, optional): An exact gene or protein match MUST lead the results as a best-match card (name, accession, first sentence of its function, Details, its pathways with their count).

**Story 4: the details panel**

- **FR-013**: The shared details panel MUST become phone-aware once, and the detail page and the Pathway Browser's sheet MUST both use it.
- **FR-014**: On a phone it MUST open with a summary: for a protein, UniProt's function text, at most two sentences, its references (PubMed and similar) removed, labelled "From UniProt"; for an event, the first sentences of its summation, cut before the citations; otherwise none.
- **FR-015**: On a phone it MUST show stat tiles (the pathways it is in, its other forms, the species it is inferred to), each opening its section; a tile with nothing to count is left out.
- **FR-016**: On a phone every section MUST be closed and open by tap, in the order the desktop page shows them, none lost; long tables MUST become stacked rows with filter chips and "Show N more"; the pathways MUST be grouped by top-level pathway with counts that add up.
- **FR-017**: The detail page on a phone MUST have a sticky dock with View in a pathway, Download, Cite and Share; Share MUST use the browser's share sheet where it exists and copy the link otherwise.
- **FR-018**: New text the panel shows MUST be computed from data the page already loads, or from an existing ContentService operation; no new endpoint.

**Story 5: the Pathway Browser's phone shell**

- **FR-019**: On a phone the Pathway Browser MUST show the diagram under one top bar (hierarchy button, the pathway's name with species and id, search, overflow menu), with Analyse, Compare, Perturb, Download and Legend in the overflow menu.
- **FR-020**: The top bar's search icon MUST open the diagram search the toolbar has today.
- **FR-021**: On a phone whose primary pointer is coarse (a phone's width and `pointer: coarse`) the direction pad, zoom slider, minimap and the legend's tab on the view's edge MUST be hidden, one Fit button kept, and pinch and drag MUST zoom and move the diagram, the illustration and the overview. At a phone's width with a fine pointer (a desktop window made narrow, or a page zoomed to 400%, WCAG 1.4.10) the views MUST keep the desktop's controls and edge legend, and have no Fit button: such a reader has no pinch. The rest of the phone layout (top bar, drawer, details) follows the width alone.
- **FR-022**: The hierarchy MUST open as a drawer from the left over a scrim, with the species, a close button and a search for pathways and reactions, open on the current pathway, and close when a pathway is chosen.
- **FR-023** (P3, optional): A one-time hint, remembered in the browser only.

**Story 6: the bottom sheet**

- **FR-024**: On a phone the details panel MUST be a bottom sheet with three heights (peek, half, full), built from the existing panel and its divider, not a modal; at peek the diagram keeps at least 80% of the height. At half height it shows the selection's name, type, compartment and id, with Details page and Share as actions, above the panel's own tabs.
- **FR-025**: A tap that selects MUST outline the element in the diagram's selection colour, move it into view above the sheet, and raise the sheet to half; a tap on empty space MUST clear and lower it; a drag MUST pan and select nothing.
- **FR-026**: Every action that needs a right-click or double-click with a mouse MUST have a touch way, and no single tap may trigger it twice.
- **FR-027**: The sheet MUST keep the divider's keyboard and screen-reader behaviour.

**Story 7: the analysis form**

- **FR-028**: On a phone the analysis form MUST follow decision 5: the types as a tab strip, a one-sentence description with "More about this", the table at full width with one toolbar, the examples as chips below it, stacked option cards with switches, and a sticky Previous/Close/Next footer; nothing overlaps at 320 px.
- **FR-029**: The quantitative (GSA) step MUST follow it as far as its own form's layout allows; it comes last.

**Story 8: results and sharing**

- **FR-030**: On a phone the results MUST be a ranked list (rank, name, FDR, found of total) under a summary of the run, with the overview behind a List / Overview switch, an "FDR < 0.05" chip, and the paginator in the list's flow; a row's tap MUST do what the table row's does today.
- **FR-031**: A share sheet MUST give the result's address, Copy link, Share… (the browser's share sheet or a copy) and Download results (CSV), and MUST say how long a result is kept in words that match the analysis service's setting: every stored result is cleared when Reactome publishes a new release; between releases a result is removed only once the store passes about 2 GB, and then only results not opened for a week, least recently read first (spec 010, R4 and FR-010). The sentence is "Reactome keeps this result until its next release, every few months. Before then, if space runs low, results not opened for a week are removed first.", confirmed by the owner on 7 Dec 2026.
- **FR-032** (P3, optional): "Recent analyses on this phone": a list in this browser's storage only, holding tokens and sample names, nothing else, cleared by the reader.

**Every story**

- **FR-033**: Each change MUST be covered by end-to-end tests at 390×844 and 320×568 with touch, and at desktop width to show it unchanged; each new check MUST be seen failing first.
- **FR-034**: Nothing may make a page wider than the screen at 320 px (the quick fixes' check keeps passing).

### Key Entities

- **Phone layout**: the layout at a viewport width of 700 px or less.
- **Icon list**: the names of every icon the site uses, collected from its code and data, and the font request built from it.
- **Summary**: two sentences from UniProt for a protein, or from Reactome's summation for an event; a label saying which.
- **Bottom sheet height**: peek, half or full.
- **Shared result link**: the Pathway Browser's address with an analysis token; valid while the analysis service keeps the result.
- **Recent analysis** (optional): a token and a sample name, in this browser only.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: In the measurement's set-up, the home page, the protein detail page and a Pathway Browser diagram each transfer at least 70% less than on 5 Dec 2026 (today 9.4, 8.3 and 10.8 MB).
- **SC-002**: The icon font a page downloads is at least 95% smaller than 5.2 MB, and no icon on any page shows as its name.
- **SC-003**: On a phone, a search can be started from every page in one tap, and the first search result begins within 300 px of the page's top.
- **SC-004**: On a phone, a protein's detail page shows what it is and does on its first screen, and the closed page is at most a fifth of today's 14,549 px for TP53.
- **SC-005**: On a phone, the diagram with nothing selected keeps at least 80% of the visible height, and a molecule can be selected and its details read in two gestures (a tap, then a swipe).
- **SC-006**: On a phone, every analysis type can be run from its example to its results with no element overlapping another, at 390 and 320 px.
- **SC-007**: A result's link shared from a phone opens the same result in another browser.
- **SC-008**: At desktop width, the end-to-end suite passes unchanged apart from the tests this spec adds and the icon look FR-004 declares.

## Assumptions

- **The breakpoint** is the Pathway Browser's existing 700 px; content pages adopt it too, so one width decides both.
- **Touch words follow the pointer, the layout follows the width**: a wide touch screen gets the desktop layout with touch words.
- **The protein's function text is already in the data the page loads** (the reference entity's comment, from UniProt), so no new request is needed; the plan checks this against a recorded answer.
- **The grouping by top-level pathway** uses the hierarchy the locations tree already loads.
- **The share sheet** is the browser's own (`navigator.share`), with copying as the fallback.
- **No personal names** appear in fixtures or recordings this spec adds; summation text is cut before its citations.
- **The optional extras** (best-match card, recent analyses, the one-time hint) can each be dropped without affecting anything else.

## Open items

- **How long an analysis result is kept.** The repository records it (spec 010, research R4 and FR-010): the analysis service removes results only once its store passes about 2 GB, and then those not opened for a week, least recently read first; a token whose file is gone answers 410 within seven days of its date and 404 after. Every stored result is also cleared when Reactome publishes a new release. **Resolved:** the share sheet says "Reactome keeps this result until its next release, every few months. Before then, if space runs low, results not opened for a week are removed first.", confirmed by the owner on 7 Dec 2026 (FR-031).
