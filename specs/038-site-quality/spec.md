# Feature Specification: Accessibility, search and sharing, and error pages

**Feature Branch**: `spec038/site-quality`

**Created**: 2026-12-12

**Status**: Draft

**Input**: User description, approved 12 Dec 2026: three stories. (1) An automatic accessibility check over every website page and the Pathway Browser's main views, at desktop and phone widths, in the light and dark themes, kept as an end-to-end test that fails on new problems and holds a list of known problems that may only shrink; target WCAG 2.1 AA (and 2.2 AA where the checker covers it); then fix what it finds, grouped by kind, with a hand-written test for keyboard reach. (2) Each page with its own title and description, link-card tags with a picture, a canonical address, a sitemap and a robots file naming it, and Bioschemas markup for the site and for pathways, designed around how the site actually renders. (3) The error and empty states (a page that does not exist, a service that is down or slow, a search with no results, an analysis that found no identifiers, a pathway or id that does not exist) each saying what happened and what to do next, matching the services' own 502, 503 and 504 answers.

## Why

Three kinds of reader are badly served today, and none of them shows up in the
current tests.

- **Readers who use a screen reader, a keyboard or a magnifier.** An
  accessibility check of 18 pages of the beta site found eight kinds of problem
  (research R2): links in the footer too small to tap on every website page,
  links told apart from text only by colour, controls in the Pathway Browser
  with no name, and the API pages' operation list, which fails contrast hundreds
  of times. Two earlier rounds fixed what one-off checks found (24 Nov),
  but nothing stops new problems arriving with the next change.
- **Readers who arrive from a search engine or a shared link.** The page every
  address sends, before any script runs, is the same for every address: titled
  "Reactome", with no description, no picture and no canonical address
  (research R4). A pathway shared in a chat shows as a bare link. Every address,
  even one that does not exist, answers "200 OK", so search engines are told
  that misspelt and retired addresses are pages. And the robots file the site
  ships turns every crawler away, which is right for the beta site and would be
  wrong for the public one (research R5).
- **Readers who meet an error.** Several states say the wrong thing: a pathway's
  page whose service is down says "Entity not found", which sends a reader to
  check the identifier rather than to try again later; the Pathway Browser
  whose service is down shows a spinner that never stops; and an analysis that
  recognised none of its identifiers shows an empty table and nothing else
  (research R6).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Readers using assistive technology can use every page (Priority: P1)

A reader using a screen reader, only a keyboard, or a high-contrast or magnified
display opens any website page or the Pathway Browser's main views and can tell
what every control does, reach and operate it, and read every word. A developer
who adds a control without a name, or text too faint to read, finds out from the
tests before it is merged.

**Why this priority**: it is the most basic of the three (some readers cannot
use the site at all without it), it is a legal expectation for publicly funded
services in several countries, and its check is what makes the other fixes safe
to land.

**Independent Test**: run the accessibility check over the page list at both
widths and both themes; it reports no problem that is not on the known list.
Remove a control's name and the check fails, naming the page and the control.
Walk the keyboard test: every main control is reached with Tab and operated with
Enter or Space, and the focus is always visible.

**Acceptance Scenarios**:

1. **Given** the page list (every website page kind and the Pathway Browser's
   main views), **When** the check runs at desktop and phone widths in the light
   and dark themes, **Then** it reports every problem the checker finds against
   WCAG 2.1 AA (and the 2.2 AA rules it covers), by page, view and rule.
2. **Given** the known-problems list, **When** a change adds a problem that is
   not on it, **Then** the check fails and names the page, the view, the rule and
   the element.
3. **Given** a change that fixes a known problem, **When** the check runs,
   **Then** it fails until the list is lowered to match, so the list only ever
   shrinks.
4. **Given** a keyboard-only reader on the home page, a pathway's page, the
   search page and the Pathway Browser, **When** they press Tab from the top,
   **Then** they reach the main controls (the menus, search, the theme toggle,
   the Pathway Browser's tree, its view controls, its details tabs and the
   analysis form), in a sensible order, with the focus visible on each, and can
   operate each with Enter, Space or the arrow keys, and close any dialog or menu
   with Escape, landing back where they were.
5. **Given** the known-problems list after the fixes, **When** the check runs,
   **Then** the list is empty, apart from problems that are recorded with a reason
   (another team's feature, a third-party widget) in research.md.

---

### User Story 2 - A shared or searched-for page shows what it is (Priority: P2)

A researcher pastes a pathway's address into a chat, an email or a social post,
and it unfolds into a card with the pathway's name, the start of its summary and
its diagram. Someone searching for a pathway's name finds Reactome's page for
it, with its name as the result's title and its summary under it. A search
engine finds every content page and every pathway's page from the sitemap.

**Why this priority**: it is how most new readers arrive, and each shared link
is a small advertisement for Reactome; but nobody is blocked without it, so it
follows accessibility.

**Independent Test**: fetch a content page, a pathway's page and the Pathway
Browser's address for a pathway without running any script, and read the head:
title, description, card tags with a picture that loads, canonical address, and
for a pathway its structured description, which a structured-data validator
accepts. Fetch the sitemap and robots file of a production-profile server.

**Acceptance Scenarios**:

1. **Given** a content page (from the site's documentation, news or about
   pages), **When** its address is fetched without running scripts, **Then** the
   page's title is the page's own (as the tab shows it today), and its
   description is the page's own, taken from its content.
2. **Given** a pathway's or other database object's page by stable identifier,
   **When** it is fetched without running scripts, **Then** the title carries the
   object's name and identifier, and the description is the start of its summary,
   in plain text.
3. **Given** any page, **When** a link-card reader (as chat and social sites use)
   fetches it, **Then** it finds a title, a description, a picture and the
   canonical address; for a pathway with a diagram the picture is that diagram,
   and otherwise the site's default picture.
4. **Given** a page reached by a legacy address (a database id, an old path),
   **When** it is fetched, **Then** its canonical address is the stable-id,
   current-path address (constitution IV).
5. **Given** the public site, **When** a search engine reads its robots file,
   **Then** it is allowed in and is told where the sitemap is; **given** any other
   deployment, **Then** every crawler is turned away, as now.
6. **Given** the sitemaps the robots file names, **When** they are read, **Then**
   between them they list every content page and the release's human stable-id
   pages (Assumptions), and nothing else.
7. **Given** a pathway's page and the home page, **When** a structured-data
   validator reads them, **Then** it finds a dataset description for the pathway
   (part of Reactome's catalogue) and a data-catalogue description for the site,
   following the current released Bioschemas profiles, with no errors.
8. **Given** an address that is not a page, **When** it is fetched, **Then** the
   answer's status is "404 Not Found" (the not-found page is still shown).

---

### User Story 3 - When something goes wrong, the page says what and what next (Priority: P3)

A reader who follows a broken link, mistypes an identifier, searches for
something Reactome does not have, submits identifiers it does not recognise, or
arrives while a service is down or slow, sees a message that says what happened
and what they can do, in the site's own voice, and never a blank page, a stuck
spinner, or a message that blames the wrong thing.

**Why this priority**: these states are met less often than the pages
themselves, and most already say something; the work is to make them right and
consistent.

**Independent Test**: for each state in the inventory (research R6), open it
(the failures simulated in the browser) and read the message: it names the cause
correctly (not found, unavailable, slow, nothing matched) and offers the next
step.

**Acceptance Scenarios**:

1. **Given** an address that is not a page, **When** a reader opens it, **Then**
   the not-found page says so, offers search, the home page and the Pathway
   Browser, and keeps the link to the previous site for pages not yet moved.
2. **Given** a stable identifier that does not exist, on a detail page or in the
   Pathway Browser, **When** a reader opens it, **Then** the page says that
   Reactome has no object with that identifier, and offers to search for it.
3. **Given** a service that answers 502, 503 or 504, or does not answer, **When**
   a page needs it, **Then** the page says the service is unavailable or slow
   just now and to try again shortly, and it does not say the thing was not
   found. A retry needs no reload where the page can offer one.
4. **Given** a service that is slow, **When** a page has waited long enough for a
   reader to wonder (see Assumptions), **Then** it says it is still working,
   rather than showing only a spinner.
5. **Given** a search with no results, **When** the results page shows, **Then**
   it says nothing matched, suggests what to try (spelling, fewer words, an
   identifier), and keeps today's offer to tell Reactome what was missing.
6. **Given** an analysis in which none of the submitted identifiers was found,
   **When** its result shows, **Then** it says that none was recognised, which
   kinds of identifier Reactome accepts, and how to try again.
7. **Given** every message in the inventory, **When** they are read side by side,
   **Then** they use the same words for the same situation.

---

### Edge Cases

- **Another team's feature** (the DeltaSignal panel) is measured and listed, but
  not changed; its problems stay on the known list with that reason.
- **Third-party widgets** (the analysis report's FoamTree overview, embedded
  video, the structure viewer) may carry problems the site cannot fix; each is
  recorded with its reason rather than hidden.
- **Canvas drawings** (the diagram, Reacfoam) are not readable by a checker; the
  Pathway Browser's tree and details panel are the accessible way to the same
  information, and the check confirms the canvas has a name.
- **A pathway without a diagram picture** gets the site's default picture.
- **A pathway whose summary is long or contains markup** gets a description cut
  at a word, in plain text, of a length search engines show.
- **A legacy database-id address** is canonicalised to its stable id, and the
  sitemap never lists a database id.
- **The not-found answer** keeps the page a reader sees; only the status changes.
  Addresses the Pathway Browser keeps in its query (a selection, an analysis) are
  pages, not misses.
- **A new release** changes the pathways; the sitemap and descriptions follow
  the release without a hand step.
- **The phone layout and type scale** (spec 034, #1317, #1335) are settled; a fix
  here works within them and does not reopen them.

## Requirements _(mandatory)_

### Functional Requirements

#### Accessibility

- **FR-001**: An automatic accessibility check MUST run, as part of the
  end-to-end suite, over a page list covering every kind of website page and the
  Pathway Browser's main views: a pathway with an illustration, a pathway with a
  diagram, the details panel's tabs, each analysis form tab, an analysis result,
  the search page with and without results, and the not-found page.
- **FR-002**: The check MUST run each page at a desktop width and a phone width,
  and in the light and dark themes.
- **FR-003**: The check MUST test against WCAG 2.1 AA, and the WCAG 2.2 AA rules
  the checker covers.
- **FR-004**: The check MUST compare what it finds with a committed list of known
  problems (by page, view and rule, with a count), fail on anything new, and fail
  when a count falls without the list being lowered, so the list only shrinks,
  as the repository's lint ratchets do.
- **FR-005**: A hand-written keyboard test MUST check that the main controls of
  the home page, a pathway's page, the search page and the Pathway Browser are
  reached with the keyboard in order, show their focus, are operated with the
  keyboard, and that dialogs and menus close with Escape and return the focus.
- **FR-006**: The problems found MUST be fixed, in pull requests grouped by
  kind: names and labels; contrast; landmarks and headings; keyboard and focus.
  Each lowers the known list.
- **FR-007**: The DeltaSignal panel MUST NOT be changed by this work; its problems
  are measured and listed.

#### Search and sharing

- **FR-008**: The page as first sent, before any script runs, MUST carry the
  page's own title, a description, link-card tags (title, description, picture,
  address, site name, card type) and a canonical address, for content pages, for
  database objects' pages by stable identifier, and for the Pathway Browser's
  address for a pathway. Every other page carries the site's title, description
  and default picture.
- **FR-009**: Content pages' titles and descriptions MUST come from their content
  (the title from the page's own, the description from the page's text where it
  has no description of its own); database objects' MUST come from the release's
  data (the name, the stable identifier and the start of the summary).
- **FR-010**: The title and description MUST stay correct as a reader moves around
  the site without a reload.
- **FR-011**: A pathway's picture MUST be its diagram image where one exists, and
  the site's default picture otherwise; every picture named MUST load.
- **FR-012**: The canonical address MUST be the stable-id, current-path, public
  address of the page, whatever address it was reached by.
- **FR-013**: The public site MUST serve a robots file that admits search engines
  (still refusing the named AI and SEO crawlers it refuses today) and names the
  sitemap; every other deployment MUST keep turning every crawler away.
- **FR-014**: The public site MUST serve the release's sitemap index and its files
  at the addresses they name, and a sitemap of every content page, both named in
  the robots file, in files of the size search engines accept, current with the
  release.
- **FR-015**: The home page MUST carry Bioschemas markup describing Reactome as a
  data catalogue; each pathway's page (detail page and Pathway Browser address)
  MUST carry markup describing the pathway as a dataset within that catalogue,
  following the current released profiles (research R7).
- **FR-016**: An address that is not a page MUST be answered with the status
  "404 Not Found" and the not-found page.

#### Error and empty states

- **FR-017**: Each state in the inventory (research R6) MUST say what happened
  and what the reader can do next, in the site's voice, with one wording per
  situation (contracts/messages.md).
- **FR-018**: A service's 502, 503 or 504 answer, or no answer, MUST be told apart
  from "not found" wherever the page shows either.
- **FR-019**: A page waiting on a slow service MUST say it is still working after
  a set time, and MUST end in a result or a message, never an endless spinner.
- **FR-020**: Every message MUST be announced to screen readers when it appears.

### Key Entities

- **The page list**: the pages and views the accessibility check visits, each with
  the widths and themes it is checked at.
- **The known-problems list**: what the check found and is not yet fixed, by page,
  view and rule, with a count and, for problems not to be fixed here, a reason.
- **A page's head description**: its title, description, picture, canonical
  address and structured description.
- **The sitemap**: the content pages and the release's stable-id pages.
- **A state message**: a situation (not found, unavailable, slow, nothing
  matched), the words for it, and the next steps it offers.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: The accessibility check covers 100% of the page list at both widths
  and both themes, and a deliberately introduced problem fails it.
- **SC-002**: After the fixes, the known-problems list holds no problem without a
  recorded reason, and the check reports zero new problems on every pull request.
- **SC-003**: A keyboard-only reader reaches and operates every main control in
  the keyboard test, with the focus visible at every step.
- **SC-004**: For 100% of content pages and of sampled pathway pages, the page as
  first sent carries its own title and description, and a pasted link unfolds
  into a card with the right name and a picture in the common chat and social
  sites' previews.
- **SC-005**: A structured-data validator reports no errors for the home page and
  for sampled pathway pages.
- **SC-006**: The public site's sitemaps list every content page and the
  release's human stable-id pages, and no address in them answers anything but
  "200 OK".
- **SC-007**: Every state in the inventory names its cause correctly and offers a
  next step; no state shows "not found" for a service failure, and none shows only
  a spinner after the set time.
- **SC-008**: Nothing risky reaches the public site before release 99: everything
  that lands before it changes tests, measurements or documents only, or is the
  robots check of FR-013 (tasks.md marks each task).

## Assumptions

- **The checker** is axe-core, run in the existing end-to-end suite through its
  Playwright integration, as approved. It finds roughly half of WCAG's failures;
  the keyboard test and the reviews cover what it cannot, and that limit is said
  in the test's comment, not hidden.
- **"Every website page"** means every kind of page (each route and each content
  layout) once, plus the content pages that use a layout of their own, not all 221
  content pages one by one; pages of one kind share their template, and the check
  runs on every pull request (research R3).
- **The dark theme** exists (the toggle in the header), so both themes are checked.
- **The check runs against the recorded backend**, as the rest of the suite does,
  so it needs no live server.
- **The sitemaps** (decided 13 Dec 2026): the public site already has a sitemap
  index, made at each release by the search indexer: every human stable id
  (pathways, reactions and physical entities) as its detail page, 73,808 addresses
  in two files at release 98, and no other species. That stays as it is, served by
  nginx from the download site's folder for the release. This spec adds one more
  file of its own, the content pages, named on a second `Sitemap` line in the
  robots file, so the release's index is never rewritten.
- **How the head is filled** is decided in the plan (research R4): the site
  renders in the browser, so the head must be filled where the page is sent.
- **The description's length** is about 160 characters, cut at a word.
- **"Long enough to wonder"** is 10 seconds; after that a page says it is still
  working.
- **The default picture** is a new 1200 × 630 card with the Reactome logo, made
  from the existing logo files.
- **Release 99** goes to the public site on 17–18 Dec 2026. Until then, only
  measuring, the test harness, documents and the robots check land (tasks.md marks
  each task "before" or "after").

## Open decisions for the user

1. **The public site's robots file** (research R5): the build ships one that turns
   every crawler away, and the public deployment serves the same build. Whether
   the public server already answers that address with a file of its own needs
   checking on that server; if it does not, the fix (T003) is wanted before the
   release, which is the one change this spec would land before it.
2. **The sitemap's species**: decided 13 Dec 2026: human only, as the release's
   sitemap index has always been (Assumptions).
3. **The not-found status** (FR-016) means the server must know which addresses
   are pages. The plan does this for content pages and stable identifiers from
   the release data; addresses it cannot judge stay "200". Confirm that a missed
   check (an address wrongly answered 404) is a worse failure than a soft 404, as
   assumed.
