# Praxis Forma: where the build stands

31 December 2026. Praxis Forma is a fork of OpenPencil (MIT). `SPEC.md` is the plan; this file says what exists.

## Run it

```sh
bun install
bun scripts/forma-setup.ts
VITE_OPENPENCIL_CLOUD=off bun run dev   # http://localhost:1420
```

## Works, tried in Chrome

- The editor, with `.forma` as the default format for new documents. `.fig` still opens and saves.
- History panel (File > History): every edit, who made it, "Undo only this", "Go back to here", named versions.
- Another program changing the open `.forma` file: separate changes merge. On a clash yours stays and the panel asks.

## Written, not tried in the running app

- Agent tools refusing to touch locked layers. The lock control shows in the Design panel ("AI access") and the lock rules have unit tests.
- Grouping an agent's edits so one request can be undone on its own.
- Desktop: history in a `.forma` folder beside the file (`desktop/src/files/forma.rs`). The Rust code has never been compiled.

## Not started

- Command line for `.forma` (log, diff, revert) and the Git merge driver.
- Print: bleed, crop marks, CMYK PDF.
- Design skills, templates, size presets.
- Renaming OpenPencil to Praxis Forma in the interface; removing its donation links and update address.
- Desktop installers.
- "Revert changes" in the AI chat still only works while the reply is the newest edit; use the History panel.

## Known limits

- History is only for `.forma` files. In the browser it lives in that browser, not beside the file.
- A clash not yet decided is lost if the document is closed.
- Pictures are stored inside the `.forma` file, which makes it large.
- New Forma text is in English only.
- OpenPencil's own test suite and lint have not been run since these changes.

## Differs from SPEC.md

- A fork of OpenPencil instead of a new Tauri and Svelte editor.
- The history core is TypeScript (`packages/forma`), not Rust.
- History is a list of edits with a three-way merge, not a CRDT.
- One `.forma` file for a document, not one file for each page.
