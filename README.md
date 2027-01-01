# Praxis Forma

A design workspace for Praxis that runs on your computer. People and AI agents work on the same file, and every change can be traced and taken back.

- **Open format.** Documents save as `.forma`, a text file agents and Git can read. `.fig`, `.pen` and `.sketch` files open too.
- **History built in.** See who changed what, undo one step or one AI request without losing later work, and go back to any version.
- **Outside edits merge.** When another program changes the file, both sets of changes are kept. On a clash yours stays, and Forma asks.
- **Locks for AI.** Mark layers an agent must not touch, or may only partly change.
- **Print.** PDFs with bleed, crop marks and CMYK inks, with a check for common print mistakes.

No account, subscription or tracking is needed.

## Run it

```sh
bun install
bun scripts/forma-setup.ts
bun run dev   # http://localhost:1420
```

## Use it with Git and agents

```sh
bun link                       # once, here: adds the `forma` command
cd your-project && forma init  # Git merges designs, and agents learn the format
```

[STATUS.md](STATUS.md) says what is finished and what is not. [SPEC.md](SPEC.md) is the plan and [research.md](research.md) the reasons for it.

## Built on OpenPencil

Praxis Forma is a fork of [OpenPencil](https://github.com/open-pencil/open-pencil) by Danila Poyarkov and contributors, used under the [MIT licence](LICENSE). Its editor, renderer and file readers are theirs. Their README is kept in [docs/OPENPENCIL.md](docs/OPENPENCIL.md). Praxis Forma is not affiliated with or supported by OpenPencil.
