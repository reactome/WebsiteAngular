# Data model: Phone layout

Nothing here is stored on a server. These are the values the phone layout computes or keeps in the browser.

## Phone width

- `isPhone`: a signal, true while `(max-width: 700px)` matches. Changes when the window is resized or the phone turned.
- `pointerCoarse`: a signal, true while `(pointer: coarse)` matches. Used only for words (R4).

## Icon list

- `names`: the icon names, sorted, unique. The font request is built from it.
- `dynamic`: the names the check cannot read statically, each with the file that builds it.
- Rules: every name used is in `names`; every name in `names` is used or in `dynamic`.

## Summary

- `text`: at most two sentences, references and evidence tags removed.
- `source`: `uniprot` or `reactome`. Shown as "From UniProt" for `uniprot`; nothing for `reactome`.
- Absent when the object has neither text.

## Stat tile

- `label`, `count`, `section` (the key of the section it opens). Left out when `count` is 0.

## Pathway group

- `topLevel`: the top-level pathway (stable id, name).
- `pathways`: the pathways under it the object is in.
- Rule: the groups' counts add up to the number of pathways.

## Sheet

- `height`: `peek` | `half` | `full`.
- Transitions: a selection raises `peek` to `half` (never lowers `full`); clearing the selection sets `peek`; a drag settles at the nearest height; Home sets `peek`, End sets `full`, the arrows step.

## Shared result

- `token`: the analysis token.
- `address`: the Pathway Browser's address with `?analysis=<token>`, the pathway as a stable id when one is open.
- Valid while the analysis service keeps the result (spec, Open items).

## Recent analysis (optional)

- `{ token, name, date }`, at most 10, newest first, in one `localStorage` key, in this browser only. Nothing else is kept.

## One-time hint (optional)

- One `localStorage` flag, set when the hint is dismissed.
