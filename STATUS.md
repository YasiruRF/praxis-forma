# Praxis Forma: where the build stands

2 January 2027. Praxis Forma is a fork of OpenPencil (MIT). `SPEC.md` is the plan; this file says what exists.

## Run it

```sh
bun install
bun scripts/forma-setup.ts
bun run dev   # http://localhost:1420
```

## Works, tried in Chrome

- The editor, with `.forma` as the default format for new documents. `.fig` still opens and saves.
- History panel (File > History): every edit, who made it, "Undo only this", "Go back to here".
- Another program changing the open `.forma` file: separate changes merge. On a clash yours stays and the panel asks, also after the file is closed and opened again.
- Locks: agent tools cannot recolour or delete a locked layer, and partial locks allow only what they say. Agents get the reason.
- Undoing a whole AI request while keeping what was done after it, from the history panel or the chat.
- Templates (File > New from Template): event poster, flyer, business card, Instagram carousel and slides. Any `.forma` file works as one too: `forma new NAME.forma --from TEMPLATE.forma`.
- Skills and guidelines added from the AI chat, by typing, uploading or dropping a file. Tested against a stand-in for an AI service, which received them.
- Print (File > Export for Print): bleed, crop marks, CMYK by FOGRA39, FOGRA47 or the printer's own profile, and a check for common mistakes. The PDF is tested, but no print shop has proofed one.

## Works, tried on Linux

- The desktop app, as a debug build: opens a `.forma` file it is started with, merges outside changes, and keeps history in a `.forma` folder beside the file.
- The `forma` command: `new`, `check`, `log`, `diff`, `undo`, `restore`, `checkpoint`, `print`, `merge` and `init`. Run it with `bun run forma`, or `bun link` in this folder once to have `forma` everywhere.
- Sync, Commit, Pull and Push buttons share a folder through GitHub, and merge designs without the `forma` command. Tested in the Linux app with two copies and a shared repository. Signing in with a GitHub token, and Windows and macOS, are not tested.
- `forma init` in a project folder sets up Git merging by layer and gives agents the `praxis-forma` skill. Each person runs it once in their own copy.

## Written, not tried

- The installers. `.github/workflows/installers.yml` builds Windows, macOS (Apple silicon) and Linux ones, and all three build. Nobody has installed one yet; only a Linux debug build has been run.
- Saving skills into a project folder from the desktop app. The code that writes them is tested, but not through the running app.
- A custom printer profile in the print dialog.
- Agents using the design skill on real briefs.

## Not started

- Code signing, so Windows and macOS will warn about an unknown publisher, and a signing key for updates, so no update can install.

## Known limits

- History is only for `.forma` files. In the browser it lives in that browser, not beside the file.
- Pictures are stored inside the `.forma` file, which makes it large.
- New Forma text is in English only.
- The logo is drawn in `assets/brand`. After changing it, run `bun run generate:icons` and `bun run generate:icons --target desktop`.
- Share links made by the desktop app, and the documentation links, still go to OpenPencil's site.
- In print, sweep and other complex gradients use estimated in-between colours.

## Tests

`FORMA_PREBUILT_WASM=1 bun run test:unit:quick`. Where Rust and font downloads are missing, 416 tests fail in untouched OpenPencil too; compare against that before blaming a change. The browser tests and the full `bun run check` have not been run.

## Differs from SPEC.md

- A fork of OpenPencil instead of a new Tauri and Svelte editor.
- The history core is TypeScript (`packages/forma`), not Rust.
- History is a list of edits with a three-way merge, not a CRDT.
- One `.forma` file for a document, not one file for each page.
