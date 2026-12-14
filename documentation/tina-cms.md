# TinaCMS

TinaCMS is the content management system that Reactome is using for the majority of its pages and all of its articles. This document will instruct you on how to **add**, **edit** and **customize** TinaCMS pages.

### Important!!!

Before making any changes make sure your working git branch is up to date with origin/main. To do this run `git pull` or `git fetch`.

## Adding a new page to Reactome from the Browser

Adding a page to Tina can be done in a few steps

1. **Choose where you are adding the page**  
   Depending on whether you are adding an _about_, _content_, _documentation_, _tools_, _community_, _news_, _FAQ_, or _research spotlight_ page will determine how you proceed.

2. **Start your Reactome local dev environment**  
   If you followed the `documentation/local-environment.md` tutorial run `npm start`  
   If you followed the `documentation/local-environment-docker.md` tutorial run `docker compose up --build`

3. **Navigate to /admin in the search bar**  
   [http://localhost:4200/admin](http://localhost:4200/admin)
4. **Go to the collection you would like to add to**  
   Find the "Navigation Menu" button and click on the _collection_ you would like to add to.
5. **Click Add File**
6. **Edit your page / article**  
   Don't forget to set the DatePublished!

7. **Click Save**
8. **Refresh your local environment**  
   Stop it with `^C` and run again with the command from _Step 2_

Your Page will now appear in your local environment. To publish it view the _publishing to github_ portion of this tutorial.

## Editing a TinaCMS page from the Browser

To Edit a pre-existing page in your local dev environment follow the following steps.

1. **Start your Reactome local dev environment**  
   If you followed the `documentation/local-environment.md` tutorial run `npm start`  
   If you followed the `documentation/local-environment-docker.md` tutorial run `docker compose up --build`
2. **Navigate to /admin in the search bar**  
   [http://localhost:4200/admin](http://localhost:4200/admin)
3. **Go to the collection you would like to edit from**  
   Find the "Navigation Menu" button and click on the _collection_ that the article you would like to edit is in.
4. **Find your chosen article**
5. **Click on the ... menu and select Edit in Admin**
6. **Edit your page / article**
7. **Click Save**

8. **Refresh your local environment**  
   Stop it with `^C` and run again with the command from _Step 1_

Your edited page will now appear in your local environment. To publish your changes, view the _publishing to github_ portion of this tutorial.

## Adding and Editing Pages Through mdx files

If you would prefer to use your own .md or .mdx file editor or do not wish to use a local dev environment -- you can instead edit the files directly.

All articles and pages are stored in the `projects/website-angular/content` directory of this repository. Simply find the collection relevant to your page (i.e `about/news` for News articles) and add or edit the relevant files as you see fit.

If you are adding net new files please follow these templates.  
For articles `about/news`, `content/reactome-research-spotlight` or `documentation/faq`:

```
---
title: <Title Here>
date: <YYYY-MM-DD>
author: <Author Here>
tags:
  - tag
image: /uploads/<upload path here>
---

<Article Body Here>
```

A research spotlight has a short form and a long one. The long form is the
article itself, on the spotlight archive. The short form goes in `summary`,
and the home page shows it in full; without one, the home page shows the
article's first 35 words. In Tina it is the "Short form (home page)" box. In
the file it is Markdown, indented under `summary: |-`:

```
---
title: <Title Here>
date: <YYYY-MM-DD>
summary: |-
  <The short form, as many lines and paragraphs as it takes.>
---
```

The `date` is required for these three (`YYYY-MM-DD`, the day the article is
published): the lists are ordered by it, and a check
(`projects/website-angular/src/app/content/article-dates.spec.ts`) fails without
it. The sitemap search engines read (`/sitemap-pages.xml` on reactome.org) is
made from the content when the site is served, with each article's date, so a
new article needs no other change. A Claude session can follow the project skill
`.claude/skills/add-article/SKILL.md`.

For all other types of pages:

```
---
title: <Title Here>
description: <Description Here>
category: <about, content, documentation, tools, community, download>
image: /uploads/<upload path here>
---

<Body Here>
```

## Publishing to Github

Once you are happy with your changes its time to publish them to github for review. This will require a github account so make sure you have one [here](https://github.com/login).  
Once you are ready run these commands from your clone of the repository.

```
git status
git switch -c <Your Article/Branch Name Here>
git add .
git commit -m "<Your Commit Message Here>"
git push -u origin <Your Article/Branch Name Here>
```

Your branch is now available on the remote repository where you can make a pull request and have your article reviewed. Once everything has been approved the pull request (PR) can be merged into the working branch from which it can be put into the next release.

If you are uncomfortable with command line there are convenient tools like the [VScode extension](https://marketplace.visualstudio.com/items?itemName=GitHub.vscode-github-actions) or [Github Desktop](https://www.gitkraken.com/download?_gl=1*u0whzn*_up*MQ..*_gs*MQ..&gclid=CjwKCAjwhLPOBhBiEiwA8_wJHPBQZEe_3tLOunlEc4lXI8wM8Wxgpov5AYK6cOdTyhM8m1IfV02dCRoCaXgQAvD_BwE) that can make things easier.

## Other Notes on TinaCMS

- If you ever have to edit the collections or general setup of TinaCMS that can be done in `projects/website-angular/tina/config.ts`
- If you need to make a home / landing page for a collection (i.e _about/_, _content/_) just name the file `index.mdx` and place it in the correct folder
- Additional Information about TinaCMS can be found [here](https://tina.io/)

## Get Articles from Old Reactome

If the old Joomla Site is still up and you want to quickly port all articles and pages into .md files please use the [ReactomeScraping Repository](https://github.com/reactome/ReactomeScraping). Once the scaping is done place the folders within `mdx_pages` into `projects/website-angular/content` and place the `mdx_pages/uploads` folder at `projects/website-angular/public`. **Remember to rename the landing pages to index.mdx!!**

**WARNING**: Do not delete any new articles you've created in Tina while doing this.
