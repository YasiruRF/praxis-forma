<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo-dark.svg">
  <img src="assets/brand/logo-light.svg" alt="Praxis Forma" width="460">
</picture>

# Praxis Forma

A design workspace where your team and AI edit the same file, and every change can be traced and undone.

![The editor with a poster open](docs/images/editor.png)

It is a desktop app for Windows, macOS and Linux, and it also runs in a browser. It makes posters, flyers, business cards, social posts, carousels, slides and app screens. You need no account or subscription, and nothing is tracked.

> **Beta.** The main features work and are tested, but the installers are new. Keep a copy of anything important. [STATUS.md](STATUS.md) lists what is tested and what is not.

## Install

1. Open [Actions → Installers](https://github.com/YasiruRF/praxis-forma/actions/workflows/installers.yml) and pick the newest run with a green tick. You need to be signed in to GitHub.
2. Download the one for your computer under **Artifacts**, unzip it, and run what is inside.

The apps are not signed yet, so your computer will warn you:

- **Windows:** choose **More info**, then **Run anyway**.
- **macOS:** Apple silicon only. If it is blocked, allow it in **System Settings → Privacy & Security**.

To start, choose **File → New from Template**, or **New Design** for a blank page.

## What it does

### History that knows about designs

![The history panel, with one AI request about to be undone](docs/images/history.png)

Open **File → History**. Every edit is listed with who made it: you, a teammate, an AI agent or another program.

- **Undo only this** takes back one step, or everything one AI request did. Work done afterwards stays.
- **Go back to here** returns to an earlier version. The newer work stays in the history.
- **Name this version** marks a point, such as "Sent to print".

If another program changes the file while you have it open, both sets of changes are kept. When both changed the same thing, yours stays and Forma asks.

### Locks for AI

![Choosing what AI may change in a layer](docs/images/locks.png)

Select a layer and find **AI access** in the Design panel. Lock it, or allow only some changes, such as its text. The AI's tools are refused and told why. You can always edit it yourself.

### Your own skills and guidelines

![Writing design guidelines](docs/images/guidelines.png)

In the AI chat, press the book button, or drop a file on the chat.

- **Guidelines** are rules for every design, such as brand colours. Type them, or add a `.md` or `.txt` file.
- **Skills** are instructions for one kind of work, such as posters. Add a `SKILL.md`, `.zip` or `.skill` file.

In the desktop app, they are saved in your project's `.agents/skills` folder, so everyone who shares the project gets them. In the browser, or before the design is saved, they are kept for you only. When you get a project from someone else, its skills stay off until you allow them in **Settings → Skills**, because skills can tell the AI what to do.

The chat uses your own AI provider. Add it in **Settings → Models**.

### Print

![Export for print](docs/images/print.png)

**File → Export for Print** makes a PDF with bleed, crop marks and CMYK colours, for coated or uncoated paper or with your printer's own profile. It first checks for artwork that stops at the cut, blurry pictures, tiny text, and text too near the edge. Ask for a proof before a big job.

## Work as a team with GitHub

A design is one `.forma` file. The desktop app keeps its history in a hidden `.forma` folder beside it. Put both in a GitHub repository, and your team has the designs and their history.

```
posters/
├── open-day.forma          the design
└── .forma/
    ├── history/            who changed what (share this)
    └── cache/              this computer only (Git ignores it)
```

### Share with buttons

You need the desktop app and [Git](https://git-scm.com/downloads). There are no commands to run.

![The Sync panel](docs/images/sync.png)

**The first person**

1. Save the design in a folder of its own.
2. Press the **Sync** button, at the top right. Press **Make a new one on GitHub**, make an empty private repository, and paste its address.
3. Press **Sync**. Forma asks for your name and email, and to sign in to GitHub, if it needs them.
4. Invite your team on GitHub, under the repository's **Settings → Collaborators**.

**Everyone else:** press **From GitHub…** on the Home screen, paste the address, and choose where it goes.

**Every day**, one button is enough:

| Button | What it does |
|---|---|
| **Sync** | Saves open designs, commits them, gets your team's changes, merges, and sends yours |
| **Commit** | Saves and records your changes on this computer only |
| **Pull** | Gets your team's changes |
| **Push** | Sends what you committed |

- If two people changed the same design, both sets of changes are kept. If they changed the same thing, yours stays, and **History** lists it for you to choose.
- New files that are not designs are left out until you tick them.
- Anything else two people changed, such as a picture file, is yours to choose. Nothing is merged until you do.

The merge button on GitHub's website does not know how to merge designs. Use **Sync** instead.

### Or with commands

You also need [Bun](https://bun.sh). Once on each computer:

```sh
git clone https://github.com/YasiruRF/praxis-forma.git
cd praxis-forma
bun install
bun scripts/forma-setup.ts
bun link                     # adds the forma command

cd ../our-designs            # your team's design repository
forma init                   # teaches Git to merge designs, in this copy
```

After that, `git pull`, `git commit` and `git push` work as usual, and merge designs layer by layer. If two people changed the same thing, Git stops and names the layer. The file keeps your version and still opens. Fix it if needed, then run `git add -A` and `git commit`.

### The forma command

| Command | What it does |
|---|---|
| `forma new poster.forma --size a3` | Makes a file. `--from event-poster-a3` starts from a template |
| `forma log poster.forma` | Lists the history |
| `forma diff poster.forma` | Says what changed since the last save |
| `forma undo poster.forma ID` | Takes back one entry. Add `--preview` to look first |
| `forma restore poster.forma ID` | Goes back to a version |
| `forma checkpoint poster.forma "Final"` | Names the current version |
| `forma check poster.forma` | Checks that the file reads and its locks were kept |
| `forma print poster.forma -o poster.pdf` | Makes a print PDF |

`ID` is the code at the start of each line of `forma log`.

## Outside AI agents

Claude Code and similar agents can edit `.forma` files directly, as they are text. `forma init` adds a skill that teaches them the format, design basics and print rules.

## Work on Forma itself

```sh
bun run dev                  # the app in a browser, at http://localhost:1420
bun run tauri dev            # the desktop app; needs Rust
```

| Folder | What is in it |
|---|---|
| `packages/forma` | The file format, history, merging and locks |
| `packages/core` | The editor's engine, and print export |
| `packages/cli` | The commands |
| `src` | The app's interface |
| `desktop` | The desktop shell, in Rust |
| `skills/praxis-forma` | What AI agents are taught |

[SPEC.md](SPEC.md) is the plan, and [research.md](research.md) has the reasons for it.

## Built on OpenPencil

Praxis Forma is a fork of [OpenPencil](https://github.com/open-pencil/open-pencil) by Danila Poyarkov and contributors, used under the [MIT licence](LICENSE). Its editor, renderer and file readers are theirs, and their README is in [docs/OPENPENCIL.md](docs/OPENPENCIL.md). Praxis Forma is not affiliated with or supported by OpenPencil.
