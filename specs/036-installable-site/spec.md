# Feature Specification: Reactome as an installable app

**Feature Branch**: `spec036/installable-site`

**Created**: 2026-12-10

**Status**: Draft

**Input**: User description: "Make the Reactome website installable as an app (a progressive web app), step 1 only: installable, with no service worker and no offline use. A reader on a phone (iPhone/iPad Safari, Android Chrome/Edge/Samsung Internet) or on desktop Chrome/Edge (and Safari on macOS 14+, File → Add to Dock) can add Reactome to the home screen, dock or app launcher, and it opens full screen, in its own window, at the home page, with Reactome's name, icon and colours. The site works exactly as before for everyone who does not install it. […] Out of scope, and a separate later decision: a service worker, offline pages, caching, push notifications, an in-site "Install" button, and native store apps."

## Why

Readers who use Reactome often, such as curators, teachers and researchers who come back every day, get a one-tap way back to it, the way they open their other tools. It costs almost nothing: no app store, no second codebase and no separate release, because the app is the website. This step is limited to what carries no risk. A service worker, which offline use needs, is left out. It would answer readers' requests for addresses the website does not own (the Content Service, the downloads, the Java services) unless carefully restricted, and a broken one is hard to remove from readers' browsers. Offline use is a separate, later decision, taken only if readers ask for it.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Add Reactome to a phone's home screen (Priority: P1)

A reader on an iPhone, an iPad or an Android phone adds Reactome to the home screen from the browser's menu. The icon is Reactome's, the name under it is "Reactome", and tapping it opens the home page full screen, without the browser's address bar. From there the reader uses the site exactly as in the browser: search, pathways, the Pathway Browser and analysis.

**Why this priority**: Phones are where a home-screen shortcut matters most, and where the site's phone layout (spec 034) already makes it usable.

**Independent Test**: On each phone browser listed, add the site to the home screen, close the browser, tap the icon, and check the icon, the name, the full-screen window and the home page; then follow a search to a pathway and back.

**Acceptance Scenarios**:

1. **Given** a reader on Android Chrome, Edge or Samsung Internet on the site, **When** they open the browser's menu, **Then** it offers to install the site (not only to add a bookmark), and installing it puts Reactome's icon and name on the home screen.
2. **Given** a reader on iPhone or iPad Safari, **When** they choose Share → Add to Home Screen, **Then** the suggested name is "Reactome" and the icon is Reactome's, not a screenshot of the page.
3. **Given** the app installed, **When** the reader taps its icon, **Then** the Reactome home page opens in its own window, without the browser's address bar, and the window's colours are Reactome's.
4. **Given** the app open, **When** the reader opens a link to a page on another site (a reference at PubMed, say), **Then** that page opens so that the reader can see its address and get back to Reactome.

---

### User Story 2 - Install Reactome on a desktop computer (Priority: P2)

A reader on Chrome or Edge (Windows, macOS, Linux), or on Safari on macOS 14 or later, installs Reactome from the browser. It appears in the Start menu, the Dock or the app launcher and opens in a window of its own.

**Why this priority**: Most analysis happens at a desk; a window of its own keeps Reactome apart from a reader's many browser tabs. It comes second because desktop readers already have bookmarks.

**Independent Test**: On each desktop browser listed, install the site, open it from the system's launcher, and check the icon, the name and the window.

**Acceptance Scenarios**:

1. **Given** a reader on desktop Chrome or Edge on the site, **When** they look at the address bar or the browser's menu, **Then** the browser offers to install Reactome.
2. **Given** a reader on Safari on macOS 14 or later, **When** they choose File → Add to Dock, **Then** the suggested name is "Reactome" and the icon is Reactome's.
3. **Given** the app installed, **When** the reader opens it from the launcher, **Then** the Reactome home page opens in its own window, titled from the page as in the browser.

---

### User Story 3 - Sign in with ORCID inside the installed app (Priority: P3)

A researcher using the installed app signs in with ORCID on their Person page (spec 031), goes to ORCID's pages and back, and is signed in, in the app.

**Why this priority**: The sign-in is the one place where the site sends the reader to another site and expects them back; it must not break, but few readers claim their work, and they can always do it in the browser.

**Independent Test**: In the installed app on each listed platform, sign in with ORCID from a Person page (against ORCID's sandbox, on the test site) and check where the reader ends up and whether they are signed in.

**Acceptance Scenarios**:

1. **Given** the installed app on Android or desktop Chrome or Edge, **When** the researcher signs in with ORCID, **Then** they come back to the Person page they started from, inside the app, signed in.
2. **Given** the installed app on any listed platform, **When** the sign-in cannot come back into the app, **Then** the researcher is never left on a blank or stuck page. They end up either signed in, in the app or the browser, or on a page that tells them what happened, as the site's existing sign-in outcomes do.

---

### Edge Cases

- **A reader who never installs** sees no difference: no prompt, no banner and no change to any page. The only additions are in the page's head, which readers do not see.
- **A test site installed beside the release**: every deployment serves the same app description, so both would be called "Reactome". This affects staff only, and is accepted (see Assumptions).
- **Links within the app to addresses the website does not render** (the Content Service's JSON, downloads, the API page's files) open as they do in the browser: the reader can see the file or download it, and get back.
- **An installed app after a release**: there is nothing to update, because the app is the website; the next launch shows the released site.
- **A browser that cannot install** (Firefox on desktop, older browsers) shows the site as now.
- **A dark-mode device**: the icon reads on light and dark home screens alike.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: The site MUST describe itself as an installable app to browsers: name "Reactome", short name "Reactome", the home page as where it opens, the whole site as its scope, its own window (no address bar) as how it is shown, and Reactome's colours for the window and splash screen.
- **FR-002**: The app's icons MUST be made from the Reactome isotype (the mark without the word). They MUST come in the sizes the listed platforms ask for, and as icons the platforms may crop to their own shapes (circle, squircle) without cutting the mark. They MUST include the icon iOS uses for the home screen.
- **FR-003**: On each listed platform, the browser's own install or add-to-home-screen action MUST produce Reactome's name and icon. The browser's own check of whether the site can be installed MUST report no problem.
- **FR-004**: The installed app MUST open at the home page, whatever page the reader was on when they installed it.
- **FR-005**: Pages on other sites MUST open in a way that shows their address and lets the reader get back to the app.
- **FR-006**: The ORCID sign-in MUST end, in the installed app, as Story 3 says: signed in, inside the app where the platform allows it, and never left blank or stuck.
- **FR-007**: The site MUST NOT register a service worker, keep pages for offline use, ask to send notifications, or show its own install prompt or banner (all out of scope, FR-009).
- **FR-008**: Every page MUST behave for a reader who does not install exactly as before: the same content, layout, links and loading. The additions are limited to the page's head and the files that describe the app.
- **FR-009**: Out of scope, each a separate later decision: offline pages, caching, a service worker, push notifications, an in-site "Install" button, the embeddable diagram and other separately built pages, and apps in Apple's or Google's stores.
- **FR-010**: The user guide MUST say how to install Reactome on each listed platform, in a short section of its own.

### Key Entities

- **The app description**: what browsers read to install the site: its names, where it opens, its scope, how it is shown, its colours, and its icons.
- **The app icons**: the Reactome isotype in each size and shape the platforms ask for.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: On every listed platform (iPhone or iPad Safari; Android Chrome, Edge and Samsung Internet; desktop Chrome and Edge; Safari on macOS 14+), a reader can install Reactome in at most three taps or clicks from any page, and it opens at the home page in its own window, with Reactome's name and icon.
- **SC-002**: The browser's own installability check reports no errors for the release and for every test deployment, and an automated check that fails without the app description holds this.
- **SC-003**: For a reader who does not install, nothing changes: every existing end-to-end test passes unchanged, and pages weigh at most a few kilobytes more (the description, not the icons, which load only on install).
- **SC-004**: The ORCID sign-in, walked in the installed app on Android and on desktop Chrome, ends signed in on the Person page it started from. On iPhone, it ends signed in or on the site's own outcome message, and the walk's result is recorded.
- **SC-005**: Nothing on the site needs maintaining for the app between releases: no step is added to the release.

## Assumptions

- **Its own window, not true full screen**: "full screen" is taken to mean the app's own window without the browser's address bar, keeping the phone's status bar, which is how installed web apps usually show. True full screen would hide the clock and battery.
- **One description for every deployment**, as asked: a test site installed beside the release has the same name. Staff who install both can tell them apart by what they open.
- **Reactome's colours** are the site's own: the window's bar continues the site's top bar (white in the light theme, near-black in the dark, as measured, research R5), and the splash screen has the page's light background. The brand's own guidelines, if any, are followed where they say more.
- **Browsers' install rules**: current Chrome, Edge and Samsung Internet offer to install a site that describes itself as an app, with no service worker; iPhone and iPad (and Safari on macOS) add any site, using its description and icons if it has them. If a listed browser turns out to require more, that is recorded and the scope is not widened without a decision.
- **ORCID's sign-in on iPhone**: an installed app on iOS keeps its own cookies apart from Safari's and shows another site's pages in an overlay; whether the sign-in comes back into the app there is found by walking it (SC-004), not assumed. If it cannot, the user guide tells iPhone readers to claim their work in Safari.
- **The site's own address scheme does not change**: the home page and the paths the site already serves are those the app opens and keeps in scope.
