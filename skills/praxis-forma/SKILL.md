---
name: praxis-forma
description: Create and change Praxis Forma designs (.forma files) such as posters, flyers, business cards, social posts, carousels and slides. Use when asked to design something, edit a .forma file, prepare artwork for print, or explain or undo changes to a design.
---

# Praxis Forma

A `.forma` file is JSON with one layer on each line. Edit it as text, or use the `forma` command. The person may have the file open: your edits merge into their view, and anything they changed meanwhile wins over yours.

## Work in this order

1. Read the brief. If the size or the exact words are missing, ask. Never invent names, dates, prices or claims.
2. `forma new NAME.forma --size a4`, or `--from TEMPLATE.forma` when there is a template. Shipped ones go by name: `event-poster-a3`, `flyer-a5`, `business-card`, `instagram-carousel`, `slides`. Their words, colours and font are placeholders: replace every one. Run `forma new --help` for the sizes.
3. Read `design.md`, then decide the one thing a viewer must see first. Plan the grid and type sizes before placing layers.
4. Edit the file. `format.md` has the fields.
5. `forma check NAME.forma`. Fix everything it reports.
6. Look at it: run `forma print NAME.forma -o preview.pdf` (or export from the Praxis Forma app), then inspect the output. Fix overlaps, clipped text, weak contrast and uneven spacing. Repeat until you would send it.
7. For print, read `print.md`.

## Rules

- Keep `id` values. They are how changes are followed. Leave `id` out of a new layer and one is made.
- Change only what was asked. Do not rewrite the whole file to change one layer.
- A layer with `"lock"` is off limits, and so is everything in it, except the kinds its `edit` lists. The `reason` says why. Ask the person rather than work around it. Never remove a lock.
- Name layers for what they are: `Headline`, not `Text 12`.

## History

`forma log FILE` lists entries. `forma diff FILE` says what changed since the last save. `forma undo FILE ID --preview` shows what one entry's undo would do; without `--preview` it does it and keeps later work. `forma restore FILE ID` goes back to a version. `forma checkpoint FILE "Sent to client"` names one.
