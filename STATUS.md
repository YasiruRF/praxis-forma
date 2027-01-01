# Praxis Forma: where the build stands

1 January 2027. Praxis Forma is a fork of OpenPencil (MIT). `SPEC.md` is the plan; this file says what exists.

## Run it

```sh
bun install
bun scripts/forma-setup.ts
bun run dev   # http://localhost:1420
```

## Works, tried in Chrome

- The editor, with `.forma` as the default format for new documents.
- History panel (File > History): every edit, who made it, "Undo only this".
- Another program changing the open `.forma` file: separate changes merge. On a clash yours stays and the panel asks.
- Locks: agent tools cannot recolour or delete a locked layer, and partial locks allow only what they say. Agents get the reason.
- Undoing a whole AI request while keeping what was done after it.
- Print (File > Export for Print): bleed, crop marks, CMYK by FOGRA39, FOGRA47 or the printer's own profile, and a check for common mistakes. The PDF is tested, but no print shop has proofed one.
- Named Praxis Forma; no donation prompts; Cloud is off unless `VITE_OPENPENCIL_CLOUD=on`.

## Written, not tried

- "Go back to here", named versions, and `.fig` opening and saving since the format change.
- A custom printer profile in the dialog.
- Desktop: history in a `.forma` folder beside the file (`desktop/src/files/forma.rs`). The Rust code has never been compiled.

## Not started

- Command line for `.forma` (log, diff, revert) and the Git merge driver.
- Design skills and templates. Paper sizes are in the frame presets.
- Desktop installers, and a signing key for updates. Until then, no update can install.
- "Revert changes" in the AI chat still only works while the reply is the newest edit; use the History panel.

## Known limits

- History is only for `.forma` files. In the browser it lives in that browser, not beside the file.
- A clash not yet decided is lost if the document is closed.
- Pictures are stored inside the `.forma` file, which makes it large.
- New Forma text is in English only.
- The logo is still OpenPencil's. Replace it before sharing the app outside the team.
- Share links made by the desktop app, and the documentation links, still go to OpenPencil's site.
- In print, sweep and other complex gradients use estimated in-between colours.

## Tests

`FORMA_PREBUILT_WASM=1 bun run test:unit:quick`. Where Rust and font downloads are missing, 416 tests fail in untouched OpenPencil too; compare against that before blaming a change. The browser tests, lint and the full `bun run check` have not been run.

## Differs from SPEC.md

- A fork of OpenPencil instead of a new Tauri and Svelte editor.
- The history core is TypeScript (`packages/forma`), not Rust.
- History is a list of edits with a three-way merge, not a CRDT.
- One `.forma` file for a document, not one file for each page.
