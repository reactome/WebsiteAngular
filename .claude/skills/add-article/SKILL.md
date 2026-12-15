---
name: add-article
description: Add or edit a news story, research spotlight, FAQ question or other content page on the Reactome website. Use when asked to post news, announce a release, add a Reactome research spotlight, write or change an FAQ answer, or change any page under projects/website-angular/content.
---

# Adding or editing an article

The website's pages and articles are Markdown files under
`projects/website-angular/content/`. A pull request that adds or changes one is
all it takes: the news list, the home page's latest news, the site search and
the sitemap search engines read are all made from these files when the site is
built. **There is no list of pages to update by hand.**

## 1. Start from an up-to-date main

```bash
git fetch origin
git switch -c news/<short-name> origin/main
```

One article (or one set of related changes) per branch.

## 2. Where the file goes

| What               | Folder (under `projects/website-angular/content/`)        | Address on the site                           |
| ------------------ | --------------------------------------------------------- | --------------------------------------------- |
| News story         | `about/news/`                                             | `/about/news/<file name without .mdx>`        |
| Research spotlight | `content/reactome-research-spotlight/`                    | `/content/reactome-research-spotlight/<name>` |
| FAQ question       | `documentation/faq/<category>/` (an existing category)    | `/documentation/faq/<category>/<name>`        |
| Any other page     | the section it belongs to (`about/`, `documentation/`, …) | the folder path and file name                 |

**File name**: `<number>-<a-few-words-of-the-title>.mdx`, lower case, words
joined with hyphens, no spaces (for example `301-version-99-released.mdx`).
News stories and research spotlights share one numbering: take one more than
the highest number in `about/news/` and `content/reactome-research-spotlight/`
together. `npm run next-article-number` prints it, and a unit test fails if two
articles ever share a number. An FAQ question takes one more than the highest in
`documentation/faq/`. Never rename or renumber an existing file: its address is in people's
bookmarks and search engines.

## 3. The frontmatter

A news story, research spotlight or FAQ question starts with:

```markdown
---
title: "The title as readers should see it"
date: "YYYY-MM-DD"
author: "<the author's name, as they want it shown>"
tags:
  - news
image: /uploads/about/news/<picture file>
---

The article's text, in Markdown.
```

- **`date` is required**, the day the article is published, as `YYYY-MM-DD`.
  The news list is ordered by it, and the sitemap gives it to search engines
  so they notice the new article. A check fails without it. Do not invent a
  date for an older article that has none; ask.
- A research spotlight takes a **`summary`**: the short form the home page
  shows in full, while the article itself is the long form on the archive.
  Write it as Markdown indented under `summary: |-`, one level in. Without
  one, the home page shows the article's first 35 words, cut off. Use the
  short text the author gave. If they gave only one text, ask whether there
  is a short form rather than writing one.
- `image` is optional. Pictures go in `projects/website-angular/public/uploads/`,
  for articles in `uploads/about/news/`, named after the article
  (`301-version-99-released.png`), and are given by their path from `/uploads/`.
  Give every picture in the text alternative text
  (`![What the picture shows](/uploads/about/news/301-version-99-released.png)`).
- Any other page takes `title`, `description` (one sentence, used by search
  engines), `category` and optionally `image`; see
  `documentation/tina-cms.md`.

## 4. The text

- Use the text the author gave. Fix plain spelling and typing mistakes, but do
  not reword curated scientific text, names, identifiers or figures; if
  something looks wrong there, say so in the pull request instead.
- Link to other pages on the site by their path (`/content/detail/R-HSA-109581`,
  `/about/news/299-version-98-released`), not by the full address, and to
  pathways and other objects by their stable id (`R-HSA-…`), never a database
  number.
- Nothing private: no internal host names, email threads or unpublished data.

## 5. Check it

From the repository's top folder:

```bash
npx vitest run projects/website-angular/src/app/content/ projects/website-angular/src/scripts/content-integrity.spec.ts projects/website-angular/src/scripts/pages-sitemap.spec.ts
npm run check:links
npx prettier --check projects/website-angular/content
```

The first runs the content checks (every article dated, titles present, the
page renders without stray Markdown, the sitemap lists it); the second checks
every link in the content leads somewhere; the third the file's formatting
(`npx prettier --write <file>` fixes it). Then, to see the page, `npm start`
and open `http://localhost:4200/<its address>`.

`git push` runs `scripts/preflight.sh`, the same checks CI runs. Let it run;
never skip it with `--no-verify`. If it fails on something the article did
not touch, say so in the pull request rather than changing unrelated code.

## 6. Open a pull request

```bash
git add projects/website-angular/content/<the file> projects/website-angular/public/uploads/<any pictures>
git commit -m "News: <title>"
git push -u origin news/<short-name>
gh pr create --title "News: <title>" --body "<what the article is, and who asked for it>"
```

Add only the files you made or changed (never `git add -A` or `commit -a`).

Once the pull request is merged and the site is deployed, the article is on
the news list (or the spotlights, or the FAQ), in the site search and in the
sitemap with its date. Nothing else needs editing.
