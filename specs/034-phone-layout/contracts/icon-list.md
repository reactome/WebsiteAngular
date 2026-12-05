# Contract: the icon list and its check

## The list

- One file under `tools/icons/` holds the names, sorted and unique, and the names built at run time (`dynamic`), each with the file that builds it.
- `src/index.html` and `projects/reactome-diagram-element/src/loader/reactome-diagram.js` ask Google Fonts for Material Symbols Rounded with `icon_names=` from that list, and the axes R2 settles. A spec checks both requests are built from the list (the same names, in order).

## What the check reads

| Source                       | What counts as an icon name                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Templates (`*.html`, inline) | the text of a `<mat-icon>`, string literals in an interpolation inside one, `fontIcon="…"` and its bindings  |
| TypeScript                   | string values of properties named `icon` (and the others the first PR finds), in objects and constant tables |
| Data files (`*.json`)        | the same properties                                                                                          |
| The embed and the libraries  | the same, in `projects/reactome-diagram-element`, `projects/reactome-table`, `projects/reactome-gsa-form`    |

## What it leaves out

- Icons drawn with another font set (the GSA form's `gsa` alias for `reactome-icon`) and SVG icons (`svgIcon`, registered with `addSvgIcon`): they are not in the font.

## What it refuses

1. A name used but not in the list: fails, naming the name and the file.
2. A name in the list that nothing uses and is not `dynamic`: fails, naming it.
3. A name that is not a Material Symbols name (letters, digits and `_` only): fails.

It is seen failing on each, by removing a used name, adding an unused one, and adding a bad one (constitution III).
