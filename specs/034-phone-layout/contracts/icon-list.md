# Contract: the icon list and its check

## The list

- One file under `tools/icons/` (`icon-list.json`) holds the names, sorted and unique, and the names built at run time (`dynamic`), each with the file that builds it. A dynamic name is in `names` too: `names` is what the font is asked for, and `dynamic` only spares a name the unused check. Names drawn where the check cannot read go there: Angular Material's stepper header (`create`, `done`, `warning`, from `node_modules/@angular/material`, in the analysis forms and the GSA form) and a DOM write (`image`, the Icon Library's fallback); a spec checks each is named in the file given.
- `src/index.html` and `projects/reactome-diagram-element/src/loader/reactome-diagram.js` ask Google Fonts for Material Symbols Rounded with `icon_names=` from that list, and the axes R2 settles. A spec checks both requests are built from the list (the same names, in order).

## What the check reads

| Source                       | What counts as an icon name                                                                                                                                                                                                                     |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Templates (`*.html`, inline) | the text of a `<mat-icon>` without a static `svgIcon`, or of an element with an icon-font class (`material-symbols-rounded`, `reactome-icon` and the like); the strings an interpolation inside one can give (a ternary's branches, a fallback) |
| Template attributes          | `fontIcon`, `data-icon` (the analysis legend's `content: attr(data-icon)`) and any input named `icon` or `…Icon` but not SVG, with their bindings' values (`[icon]="{ id: 'image' }"`, not with `svg: true`)                                    |
| TypeScript                   | string values of properties and fields named `icon` or `…Icon` (`copyIcon = signal('content_copy')`, `this.copyIcon.set('done')`), the values of an `ICON_…` table, and what a function named `icon…`/`…Icon` returns                           |
| Data files (`*.json`)        | string values of the same properties (the menus' `nav-options.json`)                                                                                                                                                                            |
| Content (`*.mdx`, `*.md`)    | the text of an element with an icon-font class                                                                                                                                                                                                  |
| The embed and the libraries  | the same, in `projects/reactome-diagram-element`, `projects/reactome-table`, `projects/reactome-gsa-form`                                                                                                                                       |

A string passed to a call is not a name (`sortIcon('displayName')`): what the function returns is.

## What it leaves out

- SVG icons (`svgIcon`, registered with `addSvgIcon`; a descriptor with `svg: true`): they are not in the font.
- Not left out, though first planned so: the GSA form's `gsa` font set. It is the class `reactome-icon`, whose font is `var(--reactome-symbols-font-family)`, which `src/styles.scss` sets to Material Symbols Rounded; on the site its icons come from the same font.

## What it refuses

1. A name used but not in the list: fails, naming the name and the file.
2. A name in the list that nothing uses and is not `dynamic`: fails, naming it.
3. A name that is not a Material Symbols name (lower-case letters, digits and `_` only): fails.
4. Names out of order or repeated, and a `dynamic` name not in `names` or whose file is gone: fails.

It is seen failing on each, by removing a used name, adding an unused one, and adding a bad one (constitution III).
