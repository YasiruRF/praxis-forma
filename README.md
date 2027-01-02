<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo-dark.svg">
  <img src="assets/brand/logo-light.svg" alt="Praxis Forma" width="460">
</picture>

# Praxis Forma

A local-first vector and print design workspace where teams and AI agents edit the same open `.forma` file — with property-level merging, granular version history, and layer-level AI access controls.

![Praxis Forma editor with a poster open](docs/images/editor.png)

Available on **Linux, macOS, and Windows**, and in the browser. Design posters, flyers, business cards, social posts, carousels, slide decks, and app screens with no account, subscription, or telemetry.

> **Beta.** Core workflows are tested and ready for daily use, though installers are still maturing. Keep backups of critical files. See [STATUS.md](STATUS.md) for current coverage and known gaps.

## Installation

Download the latest release for your platform from [GitHub Releases](https://github.com/YasiruRF/praxis-forma/releases/latest). Desktop builds include signed in-app updates (on Linux, the AppImage updates itself in place without `sudo` or terminal commands). Unreleased CI builds are also available under [Actions → Installers](https://github.com/YasiruRF/praxis-forma/actions/workflows/installers.yml).

> **Note on OS warnings:** OS code-signing certificates are not yet configured, so first launch may trigger a platform warning:
>
> - **Windows:** Click **More info → Run anyway**.
> - **macOS (Apple Silicon):** Allow the app under **System Settings → Privacy & Security**.

To get started, choose **File → New from Template** or create a blank canvas with **New Design**.

## Key Features

### Design-Aware Version History

![The history panel, with an AI request selected for selective revert](docs/images/history.png)

Open **File → History** to inspect every edit along with who made it — you, a teammate, an AI agent, or an external editor.

- **Undo only this:** Revert a single change or an entire AI request while preserving all subsequent edits.
- **Go back to here:** Restore an earlier state without discarding newer history.
- **Name this version:** Create named checkpoints (for example, `"Sent to print"`).

When an external tool modifies a `.forma` file while it is open, Praxis Forma automatically merges both sets of changes. If both sides edited the same property, your version is preserved and the conflict is surfaced for review.

### Layer-Level AI Access Controls

![Configuring AI access controls for a layer](docs/images/locks.png)

Select any layer and configure **AI access** in the Design panel to lock it completely or allowlist specific properties (such as text content only). AI tool calls targeting restricted properties are rejected with a clear explanation, while manual editing remains unrestricted.

### Project Guidelines & Skills

![Editing project design guidelines](docs/images/guidelines.png)

Open the book icon in the AI chat panel, or drop a file directly into the chat:

- **Guidelines** apply to every design in the project (brand palette, typography, spacing rules). Write them inline or import a `.md` or `.txt` file.
- **Skills** provide task-specific instructions (for example, poster layout or print checks). Import a `SKILL.md`, `.zip`, or `.skill` file.

On desktop, guidelines and skills are stored under your project's `.agents/skills` directory so they stay versioned and shared with your team. In the browser (or before saving), they remain local. Because skills influence AI behavior, skills from newly cloned repositories stay disabled until you review and approve them in **Settings → Skills**.

Configure your own AI provider and API key in **Settings → Models**.

### Print-Ready CMYK PDF Export

![Print export dialog](docs/images/print.png)

**File → Export for Print** generates print-ready PDFs with bleed, crop marks, and ICC-based CMYK conversion (coated, uncoated, or custom printer ICC profiles). Before exporting, built-in preflight checks flag missing bleed, low-resolution images, small text, and content placed too close to the trim edge. Always request a physical proof before a large print run.

## Team Collaboration with Git & GitHub

Each design is stored as a readable `.forma` file, paired with a hidden `.forma/` directory containing its history. Commit both to a Git repository to share designs and their full edit history across a team:

```text
posters/
├── open-day.forma          Design document
└── .forma/
    ├── history/            Per-edit attribution and history (commit this)
    └── cache/              Local cache (ignored by Git)
```

### Desktop Sync (No CLI Required)

Requires the desktop app and [Git](https://git-scm.com/downloads).

![The Sync panel](docs/images/sync.png)

**Repository setup**

1. Save your design inside a dedicated project folder.
2. Click **Sync** in the top-right corner, select **Make a new one on GitHub** to create an empty private repository, and paste its URL.
3. Click **Sync**. Forma prompts for your Git identity and GitHub token if not yet configured.
4. Invite collaborators under **Settings → Collaborators** on GitHub.

**Onboarding teammates:** Click **From GitHub…** on the Home screen, paste the repository URL, and select a local folder.

**Daily workflow:**

| Action | Description |
| --- | --- |
| **Sync** | Saves open designs, commits staged changes, pulls remote updates, merges, and pushes |
| **Commit** | Saves and records changes locally without pushing |
| **Pull** | Fetches and merges updates from the remote repository |
| **Push** | Uploads committed changes to the remote repository |

- Concurrent edits to the same design merge at the property level. Conflicts on the same property keep your version and appear in **History** for resolution.
- Untracked non-design files are excluded until explicitly selected.
- Conflicting binary or non-design files (such as images) are left untouched for manual resolution.

> **Important:** GitHub's web merge button does not perform layer-level design merges. Use **Sync** (or the `forma` Git merge driver below) instead.

### CLI & Git Merge Driver

Requires [Bun](https://bun.sh). Run once per machine:

```sh
git clone https://github.com/YasiruRF/praxis-forma.git
cd praxis-forma
bun install
bun scripts/forma-setup.ts
bun link                     # installs the global `forma` command

cd ../our-designs            # your team's design repository
forma init                   # registers the Git merge driver locally
```

Standard `git pull`, `git commit`, and `git push` commands now merge `.forma` files layer by layer. When both sides modify the same property, Git pauses and reports the affected layer while keeping your file valid and openable; resolve the conflict if needed, then run `git add -A && git commit`.

### `forma` CLI Reference

| Command | Description |
| --- | --- |
| `forma new poster.forma --size a3` | Creates a new design (`--from event-poster-a3` uses a template) |
| `forma log poster.forma` | Lists edit history and entry IDs |
| `forma diff poster.forma` | Summarizes changes since the last saved version |
| `forma undo poster.forma ID` | Reverts a single entry (add `--preview` for a dry run) |
| `forma restore poster.forma ID` | Restores the document to the state at `ID` |
| `forma checkpoint poster.forma "Final"` | Creates a named checkpoint |
| `forma check poster.forma` | Validates file integrity and lock compliance |
| `forma print poster.forma -o poster.pdf` | Exports a print-ready PDF |

`ID` corresponds to the identifier printed at the beginning of each line in `forma log`.

## External AI Agents

Because `.forma` files are structured plain text, external coding agents such as Claude Code can inspect and edit them directly. Running `forma init` installs a companion skill documenting the file format, layout conventions, and print rules.

## Development

```sh
bun run dev                  # Run the web app at http://localhost:1420
bun run tauri dev            # Run the desktop app (requires Rust)
```

| Directory | Responsibility |
| --- | --- |
| `packages/forma` | `.forma` file format, history, property-level merging, and locks |
| `packages/core` | Scene graph engine, rendering, and print PDF export |
| `packages/cli` | `forma` command-line interface and Git merge driver |
| `src` | Vue 3 application interface |
| `desktop` | Tauri v2 desktop shell (Rust) |
| `skills/praxis-forma` | Companion agent skill for `.forma` authoring |

See [SPEC.md](SPEC.md) for the architecture specification and [research.md](research.md) for background notes.

## Attribution

Praxis Forma is a fork of [OpenPencil](https://github.com/open-pencil/open-pencil) by Danila Poyarkov and contributors, licensed under the [MIT License](LICENSE). The underlying editor, renderer, and format readers originate from OpenPencil; see [docs/OPENPENCIL.md](docs/OPENPENCIL.md) for the upstream README. Praxis Forma is an independent project and is not affiliated with or endorsed by OpenPencil.
