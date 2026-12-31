# Praxis Forma: project specification

31 December 2026 · Draft 1 for Yasiru's review. Evidence is in [research.md](research.md). No application code exists yet.

**Contents:** [1 Purpose](#1-purpose-and-positioning) · [2 Users](#2-users-and-workflows) · [3 Build or extend](#3-build-or-extend) · [4 Architecture](#4-architecture) · [5 Data model](#5-data-model) · [6 Features](#6-feature-specifications) · [7 Interface](#7-interface) · [8 Quality](#8-quality-targets) · [9 Phases](#9-phases) · [10 Risks and decisions](#10-risks-and-open-questions) · [Appendix A: catalogue](#appendix-a-full-feature-catalogue)

**Three terms used throughout**

- **Transaction:** one complete change, such as "move the logo" or "Claude restyled the headings". It is saved whole or not at all.
- **Property group:** the smallest thing that can conflict, such as a node's position or its fill. Section 5.4 lists them.
- **Three-way merge:** comparing two edited versions with the version both started from, to tell who changed what.

## 1. Purpose and positioning

**Praxis Forma is a local design tool where people and AI agents edit the same files, and nobody's work is lost.**

The original positioning, "AI-native, local-first and open", is already taken by at least two free projects ([research, finding 1](research.md#1-key-findings)). What none of the tools checked does well is this:

1. **Merge instead of choose.** An agent rewrites the file while you are editing. Both sets of changes survive.
2. **Undo by author, not by order.** Remove what Claude did an hour ago and keep everything you did since.
3. **Locks that bind everyone.** A designer locks the logo and palette. A colleague in simple mode and an outside agent both have to respect that.

Everything else in release 1 exists to make those three usable in a real poster.

### The success test

This is the brief's section 19 as a test. It must pass without special setup:

1. Create a poster project in Forma. Open its folder in Claude Code and ask for a poster.
2. The poster appears on the canvas as editable text, shapes and images.
3. Change the typography by hand. While you are still editing, ask Claude to improve the hierarchy without touching the palette.
4. Both sets of changes are present. No colour changed.
5. Undo only Claude's second task. Your edits remain.
6. Export a PDF that matches the canvas.

## 2. Users and workflows

| Who | Main jobs | What release 1 gives them |
|---|---|---|
| **Designer** on the team | Build layouts, set type, define colours and reusable parts, prepare print files | Precise canvas, styles, tokens, simple components, locks, PDF with bleed |
| **Non-designer** on the team | Adapt a poster or social image, fix text, swap a photo, export | Templates, locks that prevent damage, checks in plain words, an agent for the hard parts |
| **Outside agent** such as Claude Code | Read the design, change it, look at the result, fix problems | Plain files, a command line, skills, previews, checks |

**Four workflows**

1. **From scratch:** pick a size or template, design, export.
2. **Agent first:** describe the design in Claude Code, watch it arrive, then edit by hand.
3. **Person first:** select part of a design, ask an agent to improve it, review, keep or undo.
4. **Hand over:** a designer locks a template and shares the folder. A colleague edits only what is open. Release 1 enforces the locks; the simplified interface follows in phase 6.

## 3. Build or extend

### 3.1 Options

| Option | For | Against | Fit |
|---|---|---|---|
| **A. Extend OpenPencil** (MIT) | Working Tauri 2 app today. Linux, `.fig` files, command line, skills and checks are done. | TypeScript core, so the "Rust document engine" goal is lost. Built around Figma's binary format, which agents cannot edit as text. Moves very fast, so a fork would drift within weeks. | Best if you mainly need a tool |
| **B. Extend OP Studio** (MIT) | Rust, JSON files, native canvas, Git support. Closest to the brief on paper. | 1.3 million lines, two main authors, and a scope that includes CAD and video. Its interface toolkit is its own, so Tauri and Svelte would go. A small team could not review it. | Poor |
| **C. Extend Graphite** (Apache-2.0 or MIT) | Rust and Svelte, careful engineering. | A procedural node graph is a different idea of a document. No components or auto layout. | Poor |
| **D. Extend Penpot** (MPL-2.0) | The most mature. | Server, database and Clojure. Conflicts with local-first. | Poor |
| **E. Build everything** | Full control. | Years of work on solved problems. The brief forbids reinventing mature graphics code. | Poor |
| **F. Build the core, reuse libraries** | The new part is small, and is the reason the product exists. Drawing, text and file parsing come from proven libraries. | You still build an editor, which is the largest piece of work. | **Recommended** |

### 3.2 Recommendation

**Choose F, with a gate before the editor.**

- **Write yourselves:** document model, history, merge, command line, locks, checks and the Svelte interface.
- **Reuse:** Skia (drawing and PDF), Parley (text), usvg (SVG import), Taffy (layout, later) and `open-pencil-fig` (Figma import, later).
- **Do not copy** code from Doop (AGPL) or Inkscape (GPL) if Forma will be permissively licensed. Penpot's MPL applies file by file, so study it rather than paste from it.

**Gate G1, after phase 1.** By then the core works from the command line with no editor. Before starting the canvas, use OpenPencil for a real week of team work, then answer two questions:

1. Did the team hit lost edits, or AI changes they could not cleanly undo?
2. Did the canvas test in section 4.3 pass on Yasiru's Linux machine?

If both are yes, build the editor. If the first is no, the main reason for Forma is weak and you should stop or change direction. If only the second is no, offer the core as a history layer for OpenPencil instead.

This gate matters because an editor is expensive and good free ones exist. **Learning or ownership is also a valid reason to build; it just should be a chosen reason.**

### 3.3 Positions tested

| Position from the handoff | Verdict |
|---|---|
| Matching every feature is the wrong goal | **Confirmed.** OP Studio's 1.3 million lines in ten months show where that leads. |
| Reusing an engine may beat starting from zero | **Partly.** Reuse libraries, yes. Reuse a whole editor, only if G1 says so. |
| The engine is the main risk | **Refined.** The canvas on Linux is the main technical risk. The main product risk is that good alternatives are already free. |
| The mixed team may be the opening | **Refined.** Canva and Adobe already sell locks. The opening is locks in an open local file that also bind outside agents. |

## 4. Architecture

### 4.1 Overview

```mermaid
flowchart TB
  P["Person"] --> UI["Svelte interface"]
  UI --> OPS["Operations API"]
  A["Agent using commands"] --> CLI["forma command line"]
  CLI --> OPS
  F["Agent editing files"] --> DISK["Page files on disk"]
  DISK --> IN["Ingest: validate, compare, merge"]
  IN --> OPS
  OPS --> DOC["Document in memory"]
  OPS --> H["Forma History"]
  DOC --> DISK
  DOC --> R["Renderer"]
  R --> UI
  R --> E["Export: SVG, PNG, PDF"]
  H -.->|"synced by"| G["Git or shared folder"]
  DISK -.->|"synced by"| G
```

Every route ends in the same operations API, including files edited from outside. That is what makes history, locks and undo work the same for everyone.

### 4.2 Crates

The brief proposes 13 crates. Start with 6 and split only when a boundary proves itself; section 20 of the brief also warns against overcomplicating the Rust side.

| Crate | Responsibility | Absorbs from the brief | Must not depend on |
|---|---|---|---|
| `forma-document` | Node types, schema, validation, operations, locks, file reading and writing | core, document, assets | Anything below |
| `forma-history` | Transactions, merge, revert, checkpoints | history | Renderer, interface |
| `forma-render` | Text layout, drawing, hit testing, previews | renderer, canvas, typography, layout | History, interface |
| `forma-convert` | One module per format: SVG, PNG, PDF, later Figma | import, export | Interface |
| `forma-check` | Design checks | Section 8 of the brief | Interface |
| `forma-cli` | Command line, skills, agent instructions | cli, agent, skills | Interface |

`apps/desktop` holds the Tauri shell and Svelte interface. Dependencies point one way: `forma-document` knows nothing of the others.

### 4.3 Canvas rendering (tension 6)

| Option | Speed on large files | Same output as export | Linux risk | Verdict |
|---|---|---|---|---|
| **SVG in the webview** | Falls off as node count grows, because each node is a browser element | No: the browser draws the canvas, Skia draws the export | Low | Rejected. Two renderers will disagree on text and effects. |
| **Skia compiled to WebAssembly, in the webview** | Good with WebGL | Yes, one Rust drawing crate | **Medium to high.** WebKitGTK may silently use slow software drawing. | **Preferred**, if the test passes |
| **Skia running natively, sending finished tiles to a 2D canvas** | Limited by copying pixels. Steady. | Yes, same crate | Low: needs no GPU or WebGL | **Fallback**, and may become the Linux default |
| **Native wgpu surface behind the webview** | Best in theory | Only if we write the drawing layer | High: mixing a native surface with a webview differs per platform, worst on Wayland (our judgement, not tested) | Rejected for release 1 |
| **Leave Tauri for a native window** | Best | Yes | Low | Rejected: loses Svelte, and accessible widgets must be rebuilt. Keep as the last resort. |

**Recommendation:** one Rust crate, `forma-render`, draws with Skia and is built twice: as WebAssembly for the canvas and natively for the command line and export. Penpot already runs Rust and Skia this way in a browser, and OpenPencil runs Skia inside Tauri on Linux, so both halves are proven separately.

**Why not Vello or wgpu, which the brief prefers?** Vello's GPU version does not support masks yet, and its CPU version panics on complex filters. wgpu alone gives no shapes, text or effects. Skia is C++, so this is a real compromise: bigger builds and a dependency you cannot easily fix. Keep Skia behind a small internal drawing interface so Vello can replace it when it is ready.

**Test S1, before any editor work.** On Yasiru's Linux machine and one Windows laptop, draw 5,000 nodes (text, images, shadows) in both the preferred and fallback options:

| Measure | Pass |
|---|---|
| Pan and zoom, 95th percentile frame time | 16.7 ms or less with a GPU, 33 ms or less without |
| Dragging one node, input to screen | 50 ms or less |
| Canvas against native PNG export | No visible difference; under 0.1% of pixels differ |
| Fallback chosen automatically | Yes. Time real frames at startup, because WebGL does not report that it is slow. |

### 4.4 Text layout

| Option | Notes |
|---|---|
| **Parley** (recommended) | Rust. Shaping, font fallback, bidirectional text, selection and editing. Same result in WebAssembly and native. |
| Skia's own paragraph module | Mature, used by Penpot. The fallback if Parley fails the test. |
| Browser text | Easiest editing, but differs between machines and from the export |

**Test S2:** English, Sinhala, Tamil, Arabic mixed with English, and Chinese. Compare shaping against Firefox, and check that the cursor moves correctly. Lines must break identically in both builds.

### 4.5 Storage, change detection and safe writing

**Files are the source of truth.** SQLite holds only a search index and thumbnails. It lives in `.forma/cache/`, is never shared, and can be deleted at any time.

**Writing safely:**

1. Write the new version to a temporary file and flush it to disk.
2. **Swap** it with the real file in one step, rather than overwriting. Linux and macOS have a system call for this; Windows can replace a file and keep a backup.
3. Check that the file swapped out was the one expected. If an agent wrote in the last instant, its version is now in hand and is merged rather than lost.

A plain check followed by a rename leaves a tiny window in which an agent's write disappears. The swap closes it. **Test S3** must prove this on all three systems, including a network folder.

**Detecting outside edits:** the `notify` library watches the folder, with a slow rescan as backup because watchers miss events on network drives. A file is read once its size and time have been stable for 150 ms.

### 4.6 Forma History: your "better Git"

**Recommendation: build it, but as a design-aware layer above Git, not a replacement.** Git is hard to beat at moving files between computers, and GitHub, sign-in and backups come with it. Where Git fails is understanding a design.

| Need | Git alone | Forma History |
|---|---|---|
| When it saves | When someone remembers to commit | Every finished action |
| Two people change different properties of one object | Depends on line layout; conflicted in our compact format | Merges |
| Two people each add an object to one frame | Conflicted in our test | Merges |
| What a change looks like | Lines of JSON | "Heading: size 48 to 64", with before and after pictures |
| Who made it | One name per commit | Person, agent or import, for every property |
| Remove one AI task from the middle | A revert that conflicts if nearby lines changed | Removes it and keeps later edits (section 4.7) |
| A conflict | Blocks the merge and writes markers that break JSON | The file stays valid; the choice waits in a list |
| Moving between computers | **Excellent** | Uses Git, or any shared folder |
| Source code, large teams, hosting | **Excellent** | Not attempted |

**Design**

```
.forma/
  history/                     shared through Git or a synced folder
    <device-id>/0001.jsonl     one transaction per line, only ever added to
    checkpoints/<id>.json      one small file per named checkpoint
  cache/                       never shared, can be rebuilt
```

1. **Each device writes only its own files.** Two computers never edit the same history file, so Git and Dropbox have nothing to conflict on. This idea comes from [Jujutsu's lock-free design](https://github.com/jj-vcs/jj/blob/4aa458e7c0afe2e0e2e48538ee99e0a769c6c440/docs/technical/concurrency.md).
2. **Each transaction records** its id, which earlier transactions it had seen, who made it, a label, the old and new value of every property it changed, and a fingerprint of the page files it produced.
3. **The current design is worked out from the set of transactions**, in an order every device calculates the same way. Each property takes its most recent change. If two devices changed it without seeing each other, a person's change beats an agent's, then the later one wins, and the other value is kept as an open conflict.
4. **The page file and history can disagree**, since anyone may edit the file. The file's content is then treated as a new outside edit and merged. The recorded fingerprint tells Forma when a changed file is just another device's save arriving.
5. **Git integration:** `forma` registers itself as Git's merge tool for `.forma` page files, so `git merge` and `git pull` merge by property. GitHub's website cannot run it, so its merge button may still show conflicts. Merge those on a computer.

**Alternatives considered**

| Alternative | Why not |
|---|---|
| Git commits as the only history | Too coarse; no authorship per property; needs Git installed for basic undo |
| Building on Jujutsu's library | Good ideas, but it merges lines of text and changes often |
| A co-editing library such as Loro or Automerge | Solves live typing, which is a non-goal. Agents edit plain files, so the compare step is needed anyway. |
| Replacing Git fully, with our own server and sync | Months of work on a solved problem, and it breaks the "no backend" rule |

**Cost:** in a test, 10,000 simple transactions took 2.0 MB, or 0.24 MB compressed. Old device files are compacted into checkpoints after 90 days by default, keeping named checkpoints.

**Limit to be honest about:** history sees the author the editor or command line reports. A plain file edit carries no signature, so Forma labels it "Outside edit" unless an agent session is open.

### 4.7 Undoing only the AI's work (tension 2)

**Rule: undo each property only if the AI task was the last to change it.**

| Situation | Result |
|---|---|
| AI changed a property; nobody touched it since | Old value returns |
| AI changed it; a person changed it later | Person's value stays; listed as "kept" |
| AI changed it; a later AI task changed it | Later value stays; listed as "kept" |
| AI created a node; nobody touched it | Node removed |
| AI created a node; a person edited it or put something inside | Node stays; Forma asks |
| AI deleted a node | Returns to its old place. If the parent is gone, to the nearest surviving parent, at the same spot on the page |
| AI moved a node; a person moved it later | Person's position stays |
| AI edited text; a person edited the same text later | Person's text stays; AI's version offered for comparison |
| AI changed a component used elsewhere | Same rules; the preview shows every instance affected |

The undo is itself a transaction, so it can be undone. A preview always comes first: "12 changes will be undone, 2 kept because you edited them later."

In 3,000 random simulated histories this rule never damaged a later edit.

### 4.8 Merging outside edits with unsaved work (tensions 1 and 3)

**Step 1: make unsaved work rare.** Every finished action is recorded in history immediately and written to the page file within half a second. Only the gesture in progress, such as a drag or an open text box, is unsaved.

**Step 2: turn a file edit into operations.**

1. Check the file against the schema, locks and limits. If it fails, keep showing the last good version, leave the agent's file alone, and write the reason to `.forma/cache/last-error.json` so the agent can fix it.
2. **Find what the agent started from.** It may have read an older version. Forma compares the new file with recent versions and picks the one with the fewest differences.
3. Compare the two and convert the differences into one transaction.
4. Merge it using the rules below.

**Step 3: merge or ask.**

| Person and agent changed | Rule |
|---|---|
| Different nodes | Merge silently |
| Same node, different property groups | Merge silently |
| Same property group, same value | Nothing to do |
| Same property group, different values | **Keep the person's value on the canvas and ask**, without blocking |
| Something the person is dragging or typing in now | Hold the agent's change to that node until the gesture ends, then apply this table |
| Agent deleted a node the person edited | Keep the node and ask |
| Person deleted a node the agent edited | Stay deleted and mention it |
| Both reordered layers | Merge the moves; if they contradict, keep the person's order and ask |
| Agent changed a locked property | Reject that change, accept the rest, and report it to both |
| Agent deleted more than 20 nodes, or over a quarter of a page | Hold the deletions for approval |
| Agent's change exactly restores an older value that a person has since changed | Ask, because this usually means the agent worked from an old copy |

**Test results for step 2.2:** in 2,000 simulated stale rewrites, two human edits out of about 16,000 would have been undone. Both were in the harshest case, an agent eight versions behind that changed most of the page. The last rule in the table exists to catch these. Agents that use the command line state their starting point, so no guess is needed.

### 4.9 Command line and SDK

The command line works directly on files. If the app is open, it hands the change to the app through a private local socket so it appears at once. **There is no server to start.** OP Studio's command line needs one running; OpenPencil's can also work directly on files.

```
forma new poster --size a3 --template event   Create a project
forma inspect [page] [--node id] [--depth 2]  Compact outline, JSON with --json
forma apply changes.json --label "Refine type" [--protect colour]
forma check [page]                            Design checks
forma render page --out preview.png           Picture for the agent to look at
forma export page --format pdf --bleed 3mm
forma log | diff | revert <id> | restore <id> | checkpoint "Client draft 1"
forma validate | skills list | skills sync
```

`forma apply` takes a list of operations and applies all or none. `--protect colour` refuses any change to colour, which covers the brief's "without touching the existing colour palette".

The SDK in release 1 is the Rust library behind the command line. Other languages call the command line with `--json`. A separate JavaScript package waits for a real user.

### 4.10 Skills and AI providers

**Skills.** The canonical copy lives in `.forma/skills/`. Agents look elsewhere, so `forma skills sync` generates copies:

| Agent | Skills | Instructions |
|---|---|---|
| Claude Code | `.claude/skills/` | `CLAUDE.md`, which points to `AGENTS.md` |
| Google Antigravity | `.agents/skills/` ([its default](https://antigravity.google/docs/skills.md)) | `AGENTS.md` |
| Codex and others | `.agents/skills/` where supported | `AGENTS.md` |

Generated copies carry a header and a fingerprint, so an edited copy is noticed rather than overwritten. Links between folders would be neater but are unreliable on Windows and in Git. Confirm each agent's folder at the start of phase 4, because these conventions change.

**Loading only what is needed** is already how these agents work: they read each skill's short description and open the full text when relevant. Forma's job is to write good descriptions and install only the set that matches the project type.

**Providers** are phase 6 and optional. One small interface, three adapters (Anthropic, Gemini, OpenAI-compatible), with Ollama covered by the last. Keys go in the operating system's keychain, never in the project.

### 4.11 Stack verdict

| Choice | Verdict |
|---|---|
| Rust core | **Keep.** One implementation serves the app, command line and WebAssembly canvas. |
| Tauri 2 | **Keep**, subject to test S1. Do not start on version 3 while it is alpha. |
| Svelte 5 and TypeScript | **Keep.** The interface holds no document logic. |
| SQLite | **Keep, for cache only** |
| wgpu | **Drop from release 1.** Revisit with Vello. |
| Skia | **Add** |
| Node.js or Python service | **None** at runtime. Node.js is a build tool only. |

## 5. Data model

### 5.1 Project folder (tension 7)

| Layout | For | Against |
|---|---|---|
| One file for everything, as in the brief's example | Simplest | Our 10-page test file was 886 KB. An agent changing one headline would load all of it, and two people always touch the same file. |
| **One file per page and per component** | An agent reads about 33 KB. People on different pages never collide. | Moving a node between pages touches two files, so both go in one transaction |
| One file per node | Smallest differences | Thousands of files; no one can read a design as a whole |

**Recommendation: one file per page and per component.** This refines the brief's section 4.1, which already shows separate `components/` and `styles/` folders.

```
event-poster/
  project.forma               name, format version, page order, defaults
  pages/front.forma
  components/logo-lockup.forma
  styles/tokens.json          colours, numbers, fonts (W3C token format)
  styles/styles.json          named text, fill and effect styles
  assets/images/  assets/fonts/
  exports/                    ignored by Git
  AGENTS.md  CLAUDE.md  .gitattributes  .gitignore
  .forma/
    config.json  skills/  references/  agent-context.md
    history/                  see section 4.6
    cache/                    ignored by Git
```

### 5.2 A page file

Forma writes **one node per line**. In our test this was 63% smaller than normal indented JSON, and a text search for a node returns all of it. Any valid JSON is accepted on reading, and Forma only rewrites the layout the next time it has a change to save.

```json
{"forma":1,"kind":"page","id":"pgfront2","name":"Front","canvas":{"unit":"mm","dpi":300},"children":[
 {"id":"k7m2q9xd","type":"frame","name":"Poster A3","role":"artboard","x":0,"y":0,"w":1122.52,"h":1587.402,"bleed":11.339,"fills":[{"id":"bg","type":"solid","color":"$color.paper"}],"children":[
  {"id":"p4t8w2ra","type":"image","name":"Hero photo","x":0,"y":0,"w":1122.52,"h":900,"asset":"assets/images/crowd.jpg","fit":"cover","focus":[0.5,0.3]},
  {"id":"h3n6c5ye","type":"text","name":"Headline","x":80,"y":960,"w":962,"h":220,"sizing":"auto-height","style":"$text.display","fills":[{"id":"f1","type":"solid","color":"$color.ink"}],"text":[{"t":"Open Day "},{"t":"2027","weight":800}]},
  {"id":"b9v5s3kg","type":"instance","name":"Logo","component":"logo-lockup","x":80,"y":1440,"w":240,"h":72,"lock":{"edit":"none","reason":"Brand mark"}}
 ]}
]}
```

There is **no revision number in the file.** It would change on every save and make every Git merge conflict. Revisions live in history.

### 5.3 Node types

Every node has: `id`, `type`, `name`, `x`, `y`, `w`, `h`, and optionally `rotation`, `flip`, `visible`, `opacity`, `blend`, `lock`, `constraints`, `meta`. Missing means default, which keeps files short.

| Type | Extra properties | Notes |
|---|---|---|
| `frame` | `role`, `clip`, `fills`, `strokes`, `effects`, `radius`, `layout`, `bleed`, `children` | `role: "artboard"` marks an export page. The brief lists Frame and Artboard separately; they behave alike, so one type with a role avoids duplicated code. |
| `group` | `children`, `mask` | Size follows its contents. `mask: true` uses the first child as a mask. |
| `rect`, `ellipse`, `polygon`, `line` | `fills`, `strokes`, `effects`; `radius`, `sides`, `star`, `arc` or `caps` as fits | |
| `path` | `paths`: list of points with handles, `winding` | Points have ids, so two people can move different points |
| `text` | `text` (runs), `style`, `sizing`, `align`, `direction`, `features`, `axes` | Each run may override the style |
| `image` | `asset`, `fit`, `focus`, `crop`, `adjust` | The original file is never altered |
| `instance` | `component`, `overrides`, `variant` | Overrides use the inner node's id and a property |

`document`, `page` and `component` are file kinds rather than nodes. An unknown type or property is kept, shown as a placeholder and saved back untouched, so a newer file survives an older app.

**Rules**

- **Ids** are 8 characters from an alphabet without look-alikes. They must be unique in the project. If an agent copies a node without changing its id, Forma gives the copy a new one and says so.
- **Lengths** are stored as pixels at 96 per inch, to three decimals. The interface converts to millimetres, inches or points.
- **Colours** are `#RRGGBB`, `#RRGGBBAA`, or a token such as `$color.ink`. Space is reserved for CMYK and Display P3 objects.
- **Order** in `children` is back to front.
- **List items** such as fills have short ids, so two people can edit different fills.

### 5.4 Property groups

The unit for merge, undo and locks. Position is one group because taking `x` from one person and `y` from another produces a place nobody chose.

| Group | Properties | Lock name |
|---|---|---|
| Position | `x`, `y` | `position` |
| Size | `w`, `h`, `sizing` | `size` |
| Rotation | `rotation`, `flip` | `position` |
| Parent and order | place in the tree | `structure` |
| Each fill, stroke or effect | by its id | `colour` or `style` |
| Text content | characters; edits in separate places merge | `text` |
| Text appearance | `style`, run overrides, `align` | `style` |
| Each path point | by its id | `shape` |
| Image source; crop | `asset`; `fit`, `focus`, `crop` | `image` |
| Everything else | one group per property | `style` |

### 5.5 Locks

`lock` on a node applies to it and its children:

| Value | Meaning |
|---|---|
| `{"edit":"none"}` | Nothing can change |
| `{"edit":["text","image"]}` | Only those groups can change |
| `{"edit":"all"}` | Opens a child inside a locked parent |

Anyone can remove a lock in the editor, with one confirmation. Agents cannot: a file edit that removes a lock is rejected. **This is protection from accidents, not security**, since anyone with the files can edit them in a text editor.

### 5.6 How things relate

| From | To | If the target is missing |
|---|---|---|
| Instance | Component file | Shows the last cached picture and a warning |
| Node | Token or style | Uses the last known value and a warning |
| Image | Asset file | Placeholder with the file name; "Locate" button |
| Text | Font | Nearest substitute, clearly marked, original name kept |
| Transaction | Nodes, by id | History still readable after deletion |

### 5.7 Versions and migration

- `forma: 1` is a whole number that rises only for breaking changes. New optional properties do not raise it.
- Each step from version N to N+1 is a small function on raw JSON, tested against saved example files that are never deleted.
- Before migrating, Forma takes a checkpoint. A file from a newer version opens read-only.
- The published JSON Schema ships inside the app, in `docs/`, and through `forma schema`, so agents can check their own work.

## 6. Feature specifications

These 31 features are the full Must list. Everything else is in Appendix A. "Size" is relative effort: S, M, L.

### F01 Projects and files

**Must · Phases 1 to 4 · Size M**

- **User and problem:** Both. Work must live on your own disk, open without an account, and start from something better than a blank page.
- **Behaviour:** Create from a size (A-series, social, screen, custom) or one of ten templates. Opens any project folder. Saves by itself. Works with no network.
- **Edge cases:**
  - Folder not empty: refuse unless it is already a project.
  - Read-only folder: open for viewing and say so.
  - Newer format: open read-only (5.7).
- **Approach, data and dependencies:** `forma-document`. Folder layout in 5.1. Sizes are a data file; templates are ordinary projects that get copied, with new ids. Core in phase 1, size picker in 2, templates in 4.
- **Accepted when:**
  - Create, close and reopen gives identical content.
  - Every step passes with networking disabled.
  - A project copied to another computer opens with all assets.
- **Source:** Brief 4.1, 12.1; requests 1 and 6

### F02 Operations and transactions

**Must · Phase 1 · Size L**

- **User and problem:** Both, and agents. A half-applied change corrupts work.
- **Behaviour:** All 14 operations in the brief's 4.3, plus token, style and lock changes. Several operations group into one transaction with an author and a label. All succeed or none do.
- **Edge cases:**
  - Moving a node into its own child: rejected.
  - Missing target: the error names the id.
  - Non-finite or huge numbers: rejected.
- **Approach, data and dependencies:** `forma-document`. Each operation checks, applies, and returns its reverse. Every interface, command and file edit uses it.
- **Accepted when:**
  - A failure at any step leaves the document byte-identical.
  - Random operations followed by their reverses return to the start, 10,000 times.
  - No public way to change a document outside this API.
- **Source:** Brief 4.3

### F03 Undo and redo

**Must · Phase 1 · Size S**

- **User and problem:** Both. People need to try things safely.
- **Behaviour:** Ctrl+Z undoes your own last action. A drag is one step. An agent task is one separate step in the activity panel, so Ctrl+Z never removes agent work by surprise.
- **Edge cases:**
  - Your action was built on by an agent: same rules as F05.
  - Redo is cleared by a new action, but history keeps everything.
  - Works after restarting.
- **Approach, data and dependencies:** Reads from F04; there is no second undo store. An in-memory list tracks your own steps.
- **Accepted when:**
  - 500 steps undo and redo exactly.
  - With agent and human edits mixed, Ctrl+Z only affects the person's.
  - Undo still works after a restart.
- **Source:** Brief 4.4

### F04 Forma History

**Must · Phase 1 · Size L**

- **User and problem:** Both. "What did this look like on Tuesday, and who changed it?"
- **Behaviour:** Every action is recorded with author and time. Name a checkpoint. Browse a timeline with pictures. Compare any two points. Restore the whole project, one page or one node.
- **Edge cases:**
  - Restoring adds a new entry; it never erases.
  - History deleted or damaged: the design still opens, and a new history starts.
  - Clock wrong: order uses counters, not time.
- **Approach, data and dependencies:** `forma-history`, design in 4.6. Needs F02. Comparison lists changes in words from property groups.
- **Accepted when:**
  - Any checkpoint restores to identical page files.
  - Two devices with the same transactions reach the same result in any order.
  - 10,000 transactions load in under 1 second.
- **Source:** Brief 11; your request; research gap 4

### F05 Undo one AI task

**Must · Phase 1 · Size M**

- **User and problem:** Both. An agent's change was wrong, but you have worked since.
- **Behaviour:** Pick any agent task and choose Undo. A preview shows what will be undone and what is kept. The result can itself be undone.
- **Edge cases:**
  - All cases are in the table in 4.7.
  - Nothing left to undo: say so and do nothing.
  - Undoing part of a task: tick boxes per node.
- **Approach, data and dependencies:** Finds the last author of each property group from F04. Also `forma revert <id> --dry-run`.
- **Accepted when:**
  - Each row of the 4.7 table has a test.
  - Random histories: no property last changed by someone else is altered.
  - Works weeks later and after a restart.
- **Source:** Brief 11; tension 2; research gap 2

### F06 Merging outside edits

**Must · Phase 2 · Size L**

- **User and problem:** Both. An agent saves the file while you are working.
- **Behaviour:** The canvas updates within a second. Selection and view stay put. Changed items are outlined briefly. True clashes go to a list and never block you.
- **Edge cases:**
  - All cases are in the tables in 4.8.
  - Half-written file: wait until stable.
  - Many files changed at once, such as a Git checkout: one transaction.
  - Page file deleted: ask, and offer to restore.
- **Approach, data and dependencies:** File watcher, schema check, starting-point detection, comparison, merge. Core logic is tested in phase 1; this adds the live app. Needs F02, F04, F20.
- **Accepted when:**
  - Editing by hand while a script rewrites the file 1,000 times loses no human change.
  - An invalid file never alters the canvas.
  - Selection survives if the node still exists.
- **Source:** Brief 6.4; tensions 1 and 3; research gap 1

### F07 Crash recovery

**Must · Phase 1 · Size M**

- **User and problem:** Both. A power cut must not cost work.
- **Behaviour:** Reopening after a crash restores everything up to the last finished action, with a short note.
- **Edge cases:**
  - Last history line cut off: drop only that line.
  - Page file older than history: rebuild it.
  - Disk full: keep working in memory, warn clearly, retry.
- **Approach, data and dependencies:** History is written and flushed before the page file. Safe swap from 4.5. Needs F04 and test S3.
- **Accepted when:**
  - 1,000 random kills: every project opens and no finished action is lost.
  - A full disk never damages the existing file.
- **Source:** Brief 4.4, 11, 18

### F08 Canvas

**Must · Phase 2 · Size L**

- **User and problem:** Both. A slow canvas makes everything unpleasant.
- **Behaviour:** Endless space with pan and zoom from 2% to 6,400%. Mouse, trackpad and keyboard. Sharp at every zoom.
- **Edge cases:**
  - Very large pictures: use reduced copies while zoomed out.
  - No GPU or a slow one: switch by itself, and allow choosing by hand.
  - Graphics context lost: redraw without losing state.
- **Approach, data and dependencies:** `forma-render`, choice in 4.3. Draws only what is visible, caches artboards as tiles, redraws only what changed.
- **Accepted when:**
  - Test S1 figures hold at 5,000 nodes.
  - Changing one property does not redraw other artboards.
  - Passes on X11 and Wayland.
- **Source:** Brief 5.3; request 2; tension 6

### F09 Select, transform, align and snap

**Must · Phase 2 · Size L**

- **User and problem:** Both. Neat layouts should not need arithmetic.
- **Behaviour:** Click, drag-select, Shift to add, double-click to go inside. Move, resize, rotate. Align and distribute. Snap to edges, centres, equal gaps, guides and margins, with visible lines. Rulers and column grids.
- **Edge cases:**
  - Hold Ctrl to turn snapping off.
  - Locked items: not selectable by dragging a box.
  - Rotated items snap by their outer box.
  - Overlapping items: right-click lists what is underneath.
- **Approach, data and dependencies:** Hit testing and snapping live in Rust so they match the drawing. Guides and grids are stored on the frame.
- **Accepted when:**
  - Snapping responds within one frame among 1,000 items.
  - Aligned items match to 0.001 pixels.
  - Every action also works from the keyboard.
- **Source:** Brief 5.1, 5.2

### F10 Pages and layers panel

**Must · Phase 2 · Size M**

- **User and problem:** Both. Find and organise things, including without a mouse.
- **Behaviour:** Tree with names, icons, show, hide and lock. Drag to reorder or nest. Rename in place. Filter by name. Add, reorder and duplicate pages.
- **Edge cases:**
  - 10,000 layers: only visible rows are built.
  - Dropping a parent inside its child: not allowed.
  - Selecting on canvas scrolls the list to it.
- **Approach, data and dependencies:** Svelte list over F02. Also the accessible route to the canvas (section 8).
- **Accepted when:**
  - Smooth scrolling with 10,000 layers.
  - Fully usable with a keyboard and screen reader.
  - Reordering shows as one history entry.
- **Source:** Brief 5.1

### F11 Properties panel

**Must · Phase 2 · Size M**

- **User and problem:** Both. Precise control without clutter.
- **Behaviour:** Shows only what applies to the selection. Fields accept sums such as `120/2` and units such as `10mm`. Drag a label to adjust.
- **Edge cases:**
  - Mixed values show "Mixed"; typing sets all.
  - Locked groups are greyed, with the reason.
  - Invalid input returns to the old value.
- **Approach, data and dependencies:** Svelte. A drag previews live and saves one transaction at the end.
- **Accepted when:**
  - Every property of every release 1 node can be edited here or on the canvas.
  - One drag is one undo step.
- **Source:** Brief 5.1

### F12 Frames and shapes

**Must · Phase 2 · Size M**

- **User and problem:** Both. The basic material of any design.
- **Behaviour:** Frame, rectangle, ellipse, polygon, star, line. Shift keeps proportions, Alt draws from the centre. Rounded corners, each adjustable. A frame can clip its contents or act as an artboard.
- **Edge cases:**
  - Zero size: a click makes a default-size shape.
  - Negative drag: flips.
  - Drawing over a frame places the shape inside it.
- **Approach, data and dependencies:** Types in 5.3. Needs F02, F08.
- **Accepted when:**
  - Each shape saves, reopens and exports the same.
  - Corner radius never exceeds half the shorter side when drawn.
- **Source:** Brief 4.2

### F13 Pen and path editing

**Must · Phase 3 · Size L**

- **User and problem:** Designers. Logos and custom shapes.
- **Behaviour:** Click for corners, drag for curves. Add, remove and move points. Switch between corner and smooth. Open and closed paths. Turn a shape into a path.
- **Edge cases:**
  - Closing on the first point.
  - Escape finishes an open path.
  - Deleting the last point removes the node.
  - Thousands of points: show only nearby handles.
- **Approach, data and dependencies:** `path` type with an id per point. Boolean operations follow in phase 5 through Skia.
- **Accepted when:**
  - A traced test logo matches within 0.5 pixels.
  - Every point edit can be undone.
  - A path exported to SVG and re-imported is unchanged.
- **Source:** Brief 2.3, 16

### F14 Text

**Must · Phase 2 · Size L**

- **User and problem:** Both. Most of a poster is type.
- **Behaviour:** Click for a single line, drag for a box. Mixed styles in one box. Family, weight, size, line height, spacing, alignment. Box sizes to its text or stays fixed. Any script, including right-to-left.
- **Edge cases:**
  - Missing font: substitute, mark clearly, keep the name.
  - Text too long for a fixed box: show an overflow mark and a check.
  - Empty text box: removed when you click away.
  - Pasted text: plain by default.
- **Approach, data and dependencies:** Parley inside `forma-render` (4.4). Input through a hidden browser text field, so keyboards for Sinhala or Chinese work. Needs test S2.
- **Accepted when:**
  - Test S2 passes for all listed scripts.
  - Line breaks are identical on canvas, in PNG and in PDF.
  - Typing stays under 50 ms in a 2,000-word box.
- **Source:** Brief 16; request 5

### F15 Images and cropping

**Must · Phase 2 · Size M**

- **User and problem:** Both. Drop in a photo and frame it well.
- **Behaviour:** Drag, paste or browse. PNG, JPEG, WebP. Fill or fit. Double-click to crop and move the photo inside its box. Replace while keeping the crop.
- **Edge cases:**
  - Phone photos stored sideways: turned upright.
  - Over 50 megapixels: warn and use a reduced preview.
  - Damaged file: message, nothing added.
  - Same picture twice: stored once.
- **Approach, data and dependencies:** Copied into `assets/images/`. The original is never changed. Crop is stored as numbers.
- **Accepted when:**
  - Export uses the original at full detail.
  - Replacing keeps box and focus point.
  - Resolution under 150 per inch at print size is reported by F25.
- **Source:** Brief 2.4, 10

### F16 Fills, strokes and effects

**Must · Phase 3 · Size L**

- **User and problem:** Both. Visual depth and polish.
- **Behaviour:** Several fills and strokes per item: solid, linear and radial gradient, image. Stroke width, position, dashes, ends. Shadow, inner shadow, layer blur, background blur. Opacity and blend modes.
- **Edge cases:**
  - Blur beyond the frame edge is clipped if the frame clips.
  - Effects that PDF or SVG cannot hold become pictures, and export says which.
  - Zero-width stroke: not drawn.
- **Approach, data and dependencies:** Lists of small objects with ids, so edits to different items merge. Skia draws all of them.
- **Accepted when:**
  - Each blend mode and effect matches approved pictures.
  - Reordering fills is one undo step.
  - Effects cost nothing when unused.
- **Source:** Brief 2.3, 2.4, phase 3

### F17 Groups, masks and clipping

**Must · Phase 3 · Size M**

- **User and problem:** Both. Treat things as one; show a photo inside a shape.
- **Behaviour:** Group and ungroup without anything moving. Use a shape or text as a mask. Frames clip.
- **Edge cases:**
  - Ungrouping a rotated or faded group keeps the look where possible, and says when it cannot.
  - Emptying a group removes it.
  - Mask inside mask works.
- **Approach, data and dependencies:** `group` with `mask`. Group size is worked out, not stored by hand.
- **Accepted when:**
  - Group then ungroup changes no pixel.
  - Masked photo exports correctly to PNG, SVG and PDF.
- **Source:** Brief 2.3, 4.3

### F18 Styles and tokens

**Must · Phase 3 · Size M**

- **User and problem:** Both. Change the brand colour once, everywhere.
- **Behaviour:** Named colours, numbers and fonts. Named text, fill and effect styles. Apply, edit, detach. The colour picker shows the project palette first.
- **Edge cases:**
  - Deleting something in use: list where, then replace or detach.
  - Token pointing to itself: rejected.
  - Renaming updates all uses in one transaction.
- **Approach, data and dependencies:** `styles/tokens.json` in the W3C format, `styles/styles.json`. References begin with `$`.
- **Accepted when:**
  - Changing one colour updates every use, on all pages, as one step.
  - Another tool that reads W3C tokens can open the file.
- **Source:** Brief 2.1, 5.1; competing tools

### F19 Simple components

**Must · Phase 3 · Size L**

- **User and problem:** Designers. A logo or footer used in twenty places.
- **Behaviour:** Turn a selection into a component. Place copies. Edit the original and all copies follow. Copies may change text, images, fills and visibility. Reset or detach.
- **Edge cases:**
  - Component containing itself: rejected.
  - Original deleted: copies keep the last look, with a warning.
  - Overridden part removed from the original: override is kept but inactive.
- **Approach, data and dependencies:** One file per component. Overrides stored by inner node id and property. Variants later; the field is reserved.
- **Accepted when:**
  - 100 copies update within 100 ms.
  - Overrides survive edits to the original.
  - An agent can place a copy with one line of JSON.
- **Source:** Brief 4.2, 4.3

### F20 Locks that bind everyone

**Must · Phase 3 · Size M**

- **User and problem:** Both. Colleagues and agents must not break the approved parts.
- **Behaviour:** Lock a node fully, or allow only some kinds of change such as text. Give a reason. The same rules apply in the editor, on the command line and to file edits.
- **Edge cases:**
  - Agent edit touches locked and open items: accept the open part, report the rest.
  - Agent removes a lock: rejected.
  - Unlocking is recorded in history.
  - Editing the original component of a locked copy: allowed, with a warning.
- **Approach, data and dependencies:** Rules in 5.5, checked inside F02 so no route can skip them. File format and checks exist from phase 1; controls arrive in 3.
- **Accepted when:**
  - A locked property survives 1,000 random agent edits.
  - The message says what was refused and why.
  - `--protect colour` leaves every colour unchanged.
- **Source:** Handoff position 4; brief 19; Canva's locks

### F21 Command line

**Must · Phases 1 and 4 · Size L**

- **User and problem:** Agents and developers. A quick, exact way to read and change a design.
- **Behaviour:** Commands in 4.9. Short output by default, `--json` for programs. Works with the app closed or open.
- **Edge cases:**
  - App open with unsaved work: merged, as in F06.
  - Bad input: exit code, message and a hint.
  - Large pages: `inspect` gives an outline and offers details by id.
- **Approach, data and dependencies:** `forma-cli` over the same crates. When the app is open it uses a private local socket, not a network port.
- **Accepted when:**
  - Every operation in F02 can be reached.
  - An outline of a 200-node page is under 15% of the file's size.
  - Runs on a machine without a display.
- **Source:** Brief 6.1 B

### F22 Skills and agent instructions

**Must · Phase 4 · Size L**

- **User and problem:** Agents, and so everyone. Generic AI output looks generic.
- **Behaviour:** A new project gets the skills that suit its type. Agent folders are generated. The 12 skills in the brief's folder plan, each with principles, choices, examples, mistakes and a checklist.
- **Edge cases:**
  - User edited a generated copy: keep it and ask.
  - Unknown agent: `AGENTS.md` and the file format guide are enough.
  - Project from someone else: ask before syncing (section 8).
- **Approach, data and dependencies:** Canonical text in `resources/skills`, copied to `.forma/skills/`. Mapping in 4.10. `forma skills validate` checks size, links and examples.
- **Accepted when:**
  - A poster project gets the poster set, a website project the web set.
  - Claude Code and Antigravity both find them without setup.
  - In a blind comparison of 20 briefs, the team prefers results with skills at least 14 times.
- **Source:** Brief 7

### F23 Reviewing agent changes

**Must · Phase 4 · Size M**

- **User and problem:** Both. See what the agent did before trusting it.
- **Behaviour:** The activity panel lists each task with a summary in words. Open it for before and after pictures. Keep, undo all, or undo some. Clashes and held deletions wait here.
- **Edge cases:**
  - Hundreds of changes: grouped by type and page.
  - Several agents: one row each.
  - Ignored clash: stays listed and never blocks export, but export mentions it.
- **Approach, data and dependencies:** Svelte over F04 and F05. Pictures come from F24.
- **Accepted when:**
  - Someone new can say what an agent changed within 30 seconds.
  - Every item leads to its node.
  - The panel stays closed unless there is something to decide.
- **Source:** Brief 5.1, 6.4

### F24 Preview rendering

**Must · Phase 4 · Size S**

- **User and problem:** Agents. An agent that cannot see its work cannot improve it.
- **Behaviour:** `forma render` makes a PNG of a page, frame or node at a chosen size. `--compare <id>` puts before and after side by side.
- **Edge cases:**
  - Missing font: rendered with the substitute and reported.
  - Huge size: limited, with a message.
- **Approach, data and dependencies:** `forma-render`, native build, no display needed.
- **Accepted when:**
  - Same picture as the canvas, within the S1 limit.
  - A normal poster renders in under 1 second.
- **Source:** Brief 6.1 B

### F25 Design checks

**Must · Phase 4 · Size M**

- **User and problem:** Both, and agents. Catch real mistakes before printing or posting.
- **Behaviour:** Eight checks: contrast, text overflow, missing font, missing asset, low image resolution, items in the bleed or unsafe margin, near-miss alignment, too many text styles. Each is marked Error, Warning or Suggestion.
- **Edge cases:**
  - Text over a photo: sample the picture; report as a warning since it is an estimate.
  - Deliberate choice: ignore for that node, stored in the file.
  - Print checks run only on print projects.
- **Approach, data and dependencies:** `forma-check`. No AI. Each result gives node id, reason and a fix where one is safe.
- **Accepted when:**
  - Each check has examples that should and should not trigger.
  - Fewer than 1 in 10 warnings are judged wrong on the team's own posters.
  - A 1,000-node page is checked in under 0.5 seconds.
- **Source:** Brief 8

### F26 Export PNG, JPEG and SVG

**Must · Phase 2 · Size M**

- **User and problem:** Both. Getting the work out.
- **Behaviour:** Export a page, artboard or selection. Scale or exact pixels. Transparent background for PNG, quality for JPEG. SVG with text as text or outlines.
- **Edge cases:**
  - Effects SVG cannot hold: turned into pictures and listed.
  - Several artboards: one file each, with clear names.
  - File exists: ask or number it.
- **Approach, data and dependencies:** `forma-convert` with Skia for pictures and our own SVG writer, since clean SVG matters.
- **Accepted when:**
  - PNG matches the canvas within the S1 limit.
  - SVG looks the same in Firefox, Chrome and Inkscape.
  - Same input always gives an identical file.
- **Source:** Brief 9.1, 16; tension 5

### F27 Export PDF

**Must · Phase 3 · Size M**

- **User and problem:** Both. Posters go to printers and by email.
- **Behaviour:** One or many pages. Real text and shapes, embedded fonts. Optional bleed and crop marks. Colours are RGB in release 1, and the export screen says so.
- **Edge cases:**
  - Font does not allow embedding: use outlines and say so.
  - Bleed set but artwork stops at the edge: check warns.
  - Unsupported effect: that area becomes a picture at 300 per inch.
- **Approach, data and dependencies:** Skia's PDF output, with page boxes for trim and bleed. Test early whether Skia lets us set those boxes; if not, add them afterwards with a PDF library.
- **Accepted when:**
  - Page size is exact to 0.1 mm.
  - Text can be selected and searched.
  - A local print shop accepts a test file.
- **Source:** Brief 9.1, 16; request 4

### F28 SVG import

**Must · Phase 3 · Size M**

- **User and problem:** Both. Logos and icons arrive as SVG.
- **Behaviour:** Drag, paste or browse. Becomes normal editable shapes, groups and text.
- **Edge cases:**
  - Scripts and outside links: removed.
  - Unsupported filter: turned into a picture and listed.
  - Huge or deeply nested file: refused with a reason.
  - No size given: use its view box.
- **Approach, data and dependencies:** usvg simplifies the file, then `forma-convert` builds nodes. usvg may split text into positioned pieces; keep simple text editable.
- **Accepted when:**
  - 50 real logos look the same after import.
  - A hostile file set causes no crash and no network request.
  - The import report lists every loss.
- **Source:** Brief 9.1

### F29 Assets and fonts

**Must · Phase 2 · Size M**

- **User and problem:** Both. A project must work on another computer.
- **Behaviour:** Assets panel with previews and search. Fonts can be copied into the project. Missing items are listed with Locate and Replace. Duplicates are stored once.
- **Edge cases:**
  - Font licence may forbid copying: show the font's own setting and let the user decide.
  - File removed outside: placeholder, never a crash.
  - Unused assets: offered for cleanup, never deleted by itself.
- **Approach, data and dependencies:** Plain files, fingerprinted to spot duplicates. Search index in the cache.
- **Accepted when:**
  - Copy the folder to a clean computer and it looks the same, or names what is missing.
  - Paths outside the project are refused.
- **Source:** Brief 10

### F30 Sharing a project

**Must · Phase 4 · Size M**

- **User and problem:** Both. Two or three people, one poster, no server.
- **Behaviour:** Through Git, or a synced folder such as Dropbox. Forma merges both people's work and shows who did what. A note says when another device saved recently.
- **Edge cases:**
  - Same property changed by both: later one wins, the other is kept as a clash to settle.
  - Sync tool makes a "conflicted copy": Forma spots it, merges it and offers to remove it.
  - Merging on GitHub's website: not supported; do it on a computer.
  - Files arrive in the wrong order: wait, then settle.
- **Approach, data and dependencies:** F04 on two devices, plus a Git merge tool set up by `forma git setup`. Names come from settings; no accounts.
- **Accepted when:**
  - Two computers edit the same page offline, then sync: both sets of changes are present.
  - `git merge` succeeds on different properties of one node.
  - Works with one Git repository and one synced folder, on real machines.
- **Source:** Tension 4; your request

### F31 Command search and shortcuts

**Must · Phase 2 · Size S**

- **User and problem:** Both. Find a tool by name; experts skip menus.
- **Behaviour:** Ctrl+K searches every command, with its shortcut. Shortcuts can be changed. Tooltips show them.
- **Edge cases:**
  - Shortcut already used: warn and offer to swap.
  - Command not available now: shown grey, with the reason.
  - Typing in text never triggers a shortcut.
- **Approach, data and dependencies:** One list of commands feeds menus, search, shortcuts and tooltips.
- **Accepted when:**
  - Every command appears in search.
  - Reset to defaults works.
  - No command is reachable only by mouse.
- **Source:** Brief 5.2

## 7. Interface

### 7.1 Screens

| Screen | Contents |
|---|---|
| **Home** | Recent projects, New (size or template), Open folder |
| **Editor** | The five regions below |
| **History** | Timeline, before and after pictures, undo and restore |
| **Export** | Format, pages, bleed, result of checks |
| **Settings** | Shortcuts, folders, agents, appearance |

### 7.2 Editor layout

```
+----------------------------------------------------------------+
| Name   Select Frame Shape Pen Text Image Hand    Checks Export |
+-----------+----------------------------------------+-----------+
| Pages     |                                        | Properties|
| Layers    |               Canvas                   | of what is|
| Components|                                        | selected  |
| Assets    |                                        |           |
+-----------+----------------------------------------+-----------+
| Activity: Claude is editing "Front"   12 changes    Review     |
+----------------------------------------------------------------+
```

- **The bottom panel is an activity and review panel in release 1.** It shows who changed what, the change summary, approvals and open conflicts. A prompt box appears there in phase 6, when providers exist. An empty chat box before then would mislead.
- Agent changes are outlined briefly on the canvas in a colour used for nothing else. The view never jumps to follow an agent.
- Comments, which the brief puts in the toolbar, arrive in phase 5.

### 7.3 Simple and advanced, one file

| | Simple (phase 6) | Full |
|---|---|---|
| Left side | Pages and allowed images | Pages, layers, components, assets |
| Click | Selects the nearest editable thing | Selects by layer |
| Right side | Only what the lock allows: text, photo, allowed colours | Everything |
| Locked items | Not selectable; a tooltip gives the reason | Shown with a lock icon |
| Checks | Plain sentences with a Fix button | Full list |

It is a view setting, never a different file or permission. Release 1 already helps beginners with short panels, "More" sections, templates and plain-language checks.

### 7.4 Main shortcuts

These follow Figma where possible, so designers have nothing to relearn. All can be changed.

| Key | Action | Key | Action |
|---|---|---|---|
| V | Select | Ctrl+Z / Ctrl+Shift+Z | Undo / redo |
| F | Frame | Ctrl+D | Duplicate |
| R / O / L | Rectangle / ellipse / line | Ctrl+G / Ctrl+Shift+G | Group / ungroup |
| P | Pen | Ctrl+K | Search commands |
| T | Text | Ctrl+S | Named checkpoint (saving is automatic) |
| Space + drag | Pan | Ctrl+Shift+H | History |
| Shift+1 / Shift+2 | Fit all / fit selection | Ctrl+Shift+E | Export |

On macOS, Ctrl becomes Cmd.

## 8. Quality targets

These are proposed targets, not measurements. The reference machine is Yasiru's Linux computer.

| Area | Target | How it is checked |
|---|---|---|
| Startup | Usable within 2 seconds | Automated, each release |
| Memory | Under 300 MB idle with one 1,000-node project | Automated, each release |
| Canvas | Test S1 figures at 5,000 nodes | Automated frame timing |
| Outside edit | Visible within 1 second of the file settling | Automated |
| Save | Never blocks drawing; page file written within 0.5 seconds | Automated |
| Install size | Under 60 MB | Each release. Skia makes this tight. |

**Reliability**

- Kill the app at random moments 1,000 times during saving. No project may fail to open or lose more than the gesture in progress.
- Generate random histories and check that every device reaches the same result. Throwaway versions of these tests already passed.
- Feed the reader broken and hostile files. It must report an error, never crash.

**Rendering:** compare about 200 example designs with approved pictures on every change, in both builds.

**Accessibility**

- Every command works from the keyboard. Panels have correct labels and focus order, and meet WCAG 2.2 AA contrast.
- The canvas is a picture to a screen reader, so the layers panel is the accessible route: it names, selects and edits every node.
- Respect reduced motion and 200% text size.

**Security**

| Threat | Protection |
|---|---|
| Damaging or malformed agent edit | Schema check, locks, deletion approval, history |
| File path escaping the project | Reject absolute paths, `..`, and links that lead outside |
| Hostile SVG, image or font | Strip scripts and external links; limits on size and nesting; readers written in Rust |
| **Instructions hidden in a shared project's skills or text** | On first opening a project from someone else, list its skills and instructions and ask before syncing them to agent folders |
| Project running commands | Forma never runs scripts from a project |
| Stolen keys | Operating system keychain only |

An outside agent has whatever access its own app gives it. Forma cannot limit that, and should say so.

**Privacy:** no account and no tracking. Update checks can be turned off. Nothing leaves the machine unless the user sets up a provider or shares the folder.

**Backup:** history is inside the project, so copying the folder is a full backup. Forma suggests connecting Git or a synced folder if a project has existed for a week with neither.

## 9. Phases

Export and agent work move earlier than in the brief (tension 5). Each phase ends with something usable.

| Phase | Delivers | Depends on | Finished when |
|---|---|---|---|
| **0. Research and tests** | This document. Tests S1 (canvas), S2 (text), S3 (safe writing). | Your approval | Each test has a pass or a chosen fallback |
| **1. Core and history** | F01 to F05, F07, first part of F21 | S3 | Every history and merge rule in section 4 passes from the command line. The brief's phase 1 criteria pass. |
| **Gate G1** | Decide whether to build the editor | A week using OpenPencil | Section 3.2 answered |
| **2. Workspace** | F06, F08 to F12, F14, F15, F26, F29, F31 | S1, S2, G1 | Someone who has never seen Forma makes a simple poster and exports PNG and SVG without help |
| **3. Editing** | F13, F16 to F20, F27, F28 | Phase 2 | A designer rebuilds one of the team's real posters, and a print shop accepts the PDF |
| **4. Agent loop: release 1** | F22 to F25, F30, rest of F21, templates | Phase 3 | The success test in section 1 passes with Claude Code and Antigravity |
| **5. Design systems** | Auto layout, constraints, variants, modes, comments, booleans | Release 1 in daily use | The team rebuilds one real interface screen |
| **6. Mixed team** | Simple mode, brand view, bulk creation, resizing, providers, Figma import, optional MCP | Phase 5 | A non-designer adapts a locked template correctly, unaided |
| **7. Interchange and web** | HTML export, prototypes, CMYK and PDF/X, PSD and PDF import | Phase 5 | Set per format |
| **8. Advanced** | Whatever still matters from the phase 8 rows of Appendix A | Demand | Decide then |

**Release 1 is phases 1 to 4.** It covers all 12 items in the brief's section 16.

**First repository structure**, for when you approve phase 1:

```
praxis-forma/
  apps/desktop/        Tauri shell and Svelte interface (phase 2)
  crates/              the six crates in section 4.2
  resources/           skills, templates, size presets
  schema/              published JSON Schema
  tests/               example projects, approved pictures, old file versions
  docs/                research.md and SPEC.md can move here
```

### 9.1 Feasibility of each format (tension 8)

1 is easy, 5 is very hard.

| Format | Import | Export | Plan |
|---|---|---|---|
| PNG, JPEG | 1 | 1 | Phase 2 |
| SVG | 3 | 2 | Export phase 2, import phase 3. Import keeps shapes and text; unusual filters become pictures. |
| PDF for screen and office | 5 | 2 | Export phase 3 through Skia. Import phase 7: PDF stores loose letters and lines, not paragraphs or layers. |
| PDF for print (CMYK, PDF/X) | n/a | 4 | Phase 7. krilla handles ICC colour but not PDF/X. Until then, finish print files in Affinity. |
| HTML and CSS | 4 | 3 | Phase 7, after auto layout |
| Figma `.fig` | 4 | 5 | Import phase 6 with the MIT Rust reader, plus a report of what was lost. The format is private and can change. Never export. |
| Penpot | 2 | 3 | Phase 7. Open ZIP and JSON. |
| Photoshop PSD | 4 | 5 | Phase 7, layers as pictures, text where readable. The one Rust reader checked has had no release since January 2024. |
| Canva | 5 | 5 | Never directly. No open format found. Exchange PDF, SVG or PNG. |

## 10. Risks and open questions

### 10.1 Risks

| Risk | Likelihood | Damage | Response |
|---|---|---|---|
| A free rival adds safe merging first. OpenPencil's [roadmap](https://openpencil.dev/development/roadmap) already mentions Git-friendly diffs, branches and merges. | **High** | High | Gate G1. Build history first, and make it usable without the editor. |
| Canvas is too slow on Linux | Medium | High | Test S1 first; native drawing as fallback |
| The editor takes far longer than expected | **High** | High | 31 Musts and no more. Something new goes in only if something comes out. |
| Agents write bad designs or invalid files | Medium | Medium | Schema, checks, previews, skills with real examples |
| Skia is hard to build or update | Medium | Medium | Pin a version; keep it behind one interface |
| Merge produces a valid but ugly result | Medium | Low | Highlight merged areas; one-click undo |
| Shared folders sync files in the wrong order | Medium | Medium | Fingerprints and one writer per history file; test with two real computers |
| Upstream projects change licence or stop | Low | Medium | Pin versions; keep copies of the licences |

### 10.2 The eight tensions

| # | Tension | Answer | Detail |
|---|---|---|---|
| 1 | File edits bypass the document API | Validate, compare with the version the agent started from, convert to operations | 4.8 |
| 2 | Undoing only the AI's changes | Undo a property only if the AI changed it last; otherwise keep and list it | 4.7 |
| 3 | Unsaved work against an agent's write | Save every action at once; merge by property group; on a true clash keep the person's value and ask | 4.8 |
| 4 | A team, but no cloud | Share through Git or a synced folder; property-level merge; no live cursors | 4.6, F30 |
| 5 | Export is needed for release 1 but scheduled last | PNG and SVG in phase 2, PDF in phase 3 | 9 |
| 6 | Canvas inside Tauri | Skia as WebAssembly, with native Skia drawing as fallback, decided by test S1 | 4.3 |
| 7 | One large JSON file | One file per page and component, one node per line | 5.1 |
| 8 | Formats differ widely in difficulty | Rated one by one | 9.1 |

### 10.3 Where this departs from the brief

The brief wins unless you approve these.

| Brief | Proposed | Why |
|---|---|---|
| wgpu for advanced drawing; prefer Rust | Skia, which is C++ | Rust options lack masks or panic on filters today |
| 13 crates | 6 to start | Fewer boundaries to get wrong early |
| One main `project.forma` document | A small `project.forma` plus one file per page | Size, clearer differences, fewer collisions |
| Separate Frame and Artboard types | One `frame` with an artboard role | They behave the same |
| Export in phase 7, skills in phase 4 | Export in 2 and 3, skills with the agent loop in 4 | Needed for release 1 |
| Prompt box in the bottom panel | Activity and review first, prompt in phase 6 | No provider exists to answer before then |
| Comments in the toolbar | Phase 5 | Not in the first release definition |
| PDF import, HTML export and Figma as Priority 1 | Phases 6 and 7 | Much harder than SVG or PNG, and not needed to prove the product |

### 10.4 Decisions for Yasiru

| # | Decision | Recommendation |
|---|---|---|
| 1 | Build the core first and hold the editor behind gate G1? | **Yes** |
| 2 | Is learning or ownership a goal in itself? | Your call. It changes how to read G1. |
| 3 | Accept Skia instead of a pure Rust renderer? | **Yes**, behind an interface |
| 4 | History above Git, not a Git replacement? | **Yes** |
| 5 | On a true clash, the person always wins and is asked? | **Yes** |
| 6 | Licence for Forma | Apache-2.0 for the core and format, which suits "open". Decide before outside contributions. |
| 7 | Systems for release 1 | Linux and Windows. Add macOS when someone can test it. |
| 8 | Does the team send work to professional printers? | If often, move CMYK and PDF/X from phase 7 to phase 5 |
| 9 | Which scripts must work on day one? | Sinhala, Tamil, Arabic and Chinese are in test S2. Correct the list. |

### 10.5 Coverage of the brief's first tasks

| Task in section 20 | Where |
|---|---|
| 1. Inspect environment and repository | The repository was empty. The desktop machine was not inspected; test S1 does that. |
| 2. Research existing technology | research.md |
| 3. Evaluate the stack | 4.11 |
| 4. Architectural risks | 10.1 |
| 5. Rendering options | 4.3 |
| 6. Figma and PSD | 9.1 |
| 7. Document schema | 5 |
| 8. Crate responsibilities | 4.2 |
| 9. Phased plan | 9 |
| 10. Minimum release | 6 and 9 |

## Appendix A: full feature catalogue

Every feature in the research matrix, plus ideas from the brief, users and this research. **54 Must, 70 Later, 21 Never.** Several Must rows map to one feature in section 6, whose number is in brackets.

"Never" means not planned under the current goals, not that it is a bad idea.

### Canvas and vector

| Feature | Priority | Phase | Reason | Found in |
|---|---|---|---|---|
| Infinite canvas, zoom, pan | Must | 2 | Nothing else works without it (F08) | Figma, Penpot, Sketch and 6 more |
| Basic shapes and frames | Must | 2 | Brief's initial release needs it (F12) | Figma, Canva, Penpot and 8 more |
| Pen tool and path editing | Must | 3 | Brief lists vector elements in the first release (F13) | Figma, Penpot, Sketch and 5 more |
| Boolean operations | Later | 5 | Common for icons, but a logo can be imported as SVG until then | Figma, Penpot, Sketch and 5 more |
| Freehand pencil and brushes | Later | 8 | Illustration depth; Inkscape and Affinity already do it for free | Figma, Canva, Sketch and 4 more |
| Groups and layers | Must | 2 | Basic structure (F09, F17) | Figma, Canva, Penpot and 9 more |
| Masks and clipping | Must | 3 | Photo-in-shape is routine in posters (F17) | Figma, Penpot, Sketch and 5 more |
| Blend modes | Must | 3 | Cheap with Skia, costly to retrofit into the schema (F16) | Figma, Penpot, Sketch and 6 more |
| Shadows and blur | Must | 3 | Expected in any poster or UI work (F16) | Figma, Canva, Penpot and 7 more |
| Noise, texture, glass and shader effects | Later | 8 | Fashion-driven; expensive to reproduce in PDF and SVG | Figma, OpenPencil, OP Studio |
| Linear and radial gradients | Must | 3 | In the brief's Phase 3 (F16) | Figma, Canva, Penpot and 9 more |
| Mesh gradients | Later | 8 | Few uses in the team's work | OpenPencil, Graphite |
| Stroke per side | Later | 5 | Requested at Penpot; needed for UI, not posters | Figma, Penpot, Doop |
| Layout grids, rulers, guides | Must | 2 | Margins and columns are how a poster is set out (F09) | Figma, Canva, Penpot and 9 more |
| Snapping and smart alignment | Must | 2 | Biggest help to non-designers (F09) | Figma, Canva, Penpot and 9 more |
| Text on a path | Later | 8 | Decorative; can be drawn as outlines elsewhere | Figma, Canva, Sketch and 4 more |
| Image tracing | Never | - | Inkscape does it free; import the SVG | Affinity, Inkscape |
| 3D objects and CAD drawing | Never | - | Different product; OP Studio shows how far it pulls scope | OP Studio |

### Layout

| Feature | Priority | Phase | Reason | Found in |
|---|---|---|---|---|
| Auto layout (stacks) | Later | 5 | Essential for UI work, not for a poster. Schema reserves it from version 1 | Figma, Penpot, Sketch and 3 more |
| Wrap | Later | 5 | Comes with stacks through Taffy | Figma, Penpot, Sketch and 3 more |
| Grid layout | Later | 5 | Comes with stacks through Taffy | Figma, Penpot, Framer and 2 more |
| Constraints (pin and stretch) | Later | 5 | Needed for resizing; schema reserves it from version 1 | Figma, Penpot, Sketch and 4 more |
| Minimum and maximum sizes | Later | 5 | Part of stacks | Figma, Penpot, Framer and 2 more |
| Breakpoints and responsive pages | Later | 7 | Only pays off with HTML export | Framer, Doop |
| Right-to-left layout wrap | Later | 5 | Still an open request at Figma; nearly free if direction is a stack property | OpenPencil, Doop |

### Text

| Feature | Priority | Phase | Reason | Found in |
|---|---|---|---|---|
| System and project fonts | Must | 2 | A design that reopens in another font is broken (F14, F29) | Figma, Canva, Penpot and 8 more |
| Rich text runs and paragraph styles | Must | 2 | Basic typography (F14, F18) | Figma, Canva, Penpot and 8 more |
| Variable fonts | Later | 5 | Schema stores axes from version 1; interface later | Figma, Sketch, Framer and 4 more |
| OpenType features | Later | 5 | Schema stores feature tags from version 1; interface later | Figma, Sketch, Affinity and 3 more |
| Complex scripts (Arabic, Sinhala, Tamil, Thai) | Must | 2 | Wrong shaping makes text unreadable, and it cannot be added on later (F14) | Figma, Canva, Penpot and 4 more |
| Right-to-left text | Must | 2 | Figma's was among its most-voted requests; Parley provides it (F14) | Figma, Canva, Penpot and 3 more |
| Lists | Later | 5 | Can be typed by hand at first | Figma, Canva, Penpot and 6 more |
| Find and replace | Later | 5 | Agents can do this through the CLI from day one | Figma, Canva, Penpot and 4 more |
| Spell check | Later | 8 | Use the operating system's checker when text editing is stable | Figma, Canva, Sketch and 3 more |
| Convert text to outlines | Later | 5 | Needed for some printers; requested at Penpot | Figma, Sketch, Affinity and 1 more |

### Design systems

| Feature | Priority | Phase | Reason | Found in |
|---|---|---|---|---|
| Components and instances | Must | 3 | In the brief's first node types; kept simple in release 1 (F19) | Figma, Canva, Penpot and 4 more |
| Variants | Later | 5 | Strongest need is in design systems, which come after posters | Figma, Penpot, Sketch and 2 more |
| Colour, text and effect styles | Must | 3 | Lets one change update everything (F18) | Figma, Canva, Penpot and 5 more |
| Variables and design tokens | Must | 3 | Colour, number and font tokens only (F18) | Figma, Penpot, Sketch and 3 more |
| Modes and theming | Later | 5 | File format allows modes; interface later | Figma, Penpot, Framer and 2 more |
| W3C token file format | Must | 3 | The token file is that format, so it costs nothing extra (F18) | Penpot, OpenPencil |
| Shared libraries | Later | 6 | First version: copy a component folder between projects | Figma, Canva, Penpot and 4 more |
| DESIGN.md import and export | Later | 6 | Emerging convention that agents already read | OpenPencil, OP Studio |

### Images and media

| Feature | Priority | Phase | Reason | Found in |
|---|---|---|---|---|
| Image placement and cropping | Must | 2 | Posters need photos (F15) | Figma, Canva, Penpot and 9 more |
| Brightness, contrast, saturation | Later | 5 | Non-destructive adjustments once the renderer is stable | Figma, Canva, Sketch and 3 more |
| Background removal | Later | 6 | Local model as an optional download, so it works offline | Figma, Canva, Affinity and 1 more |
| Generative image editing | Later | 6 | Allowed by the brief as an asset step, through a user's own provider | Figma, Canva, Affinity and 3 more |
| Painting and retouching | Never | - | Not a Photoshop replacement; Affinity does this free | Affinity |
| Video editing | Never | - | Separate product with heavy codecs and licences | Canva, Adobe Express, OP Studio |
| Audio | Never | - | Same as video | Canva, Adobe Express, OP Studio |
| Stock media library | Later | 6 | Open-licence search only, and off by default | Canva, Framer, Affinity and 1 more |

### Templates and brand

| Feature | Priority | Phase | Reason | Found in |
|---|---|---|---|---|
| Starter templates | Must | 4 | Ten good ones; a blank page is the hardest start for a non-designer (F01) | Figma, Canva, Penpot and 7 more |
| Large template marketplace | Never | - | Canva lists 3.6 million; a small team cannot compete on volume | Figma, Canva, Framer and 1 more |
| Brand kit | Later | 6 | Tokens and styles already hold it; a simple view comes later | Figma, Canva, Penpot and 3 more |
| Locked elements with edit rules | Must | 3 | Protects work from both agents and people (F20) | Canva, Adobe Express |
| Simple mode for template users | Later | 6 | The mixed-team feature; needs locks and components first | Canva, Adobe Express |
| Bulk creation from a table | Later | 6 | High value for certificates and event badges; small once text fields are named | Figma, Canva, Adobe Express |
| Resize to many formats | Later | 6 | Needs constraints; an agent can do it before then | Canva, Adobe Express |
| Approval before publishing | Later | 7 | Git review covers it for now | Canva |

### Prototyping and motion

| Feature | Priority | Phase | Reason | Found in |
|---|---|---|---|---|
| Click-through prototypes | Later | 7 | Brief places it in Phase 8; HTML export makes it more useful | Figma, Canva, Penpot and 4 more |
| Smart transitions | Later | 8 | Depends on prototypes | Figma, Canva, Sketch and 4 more |
| Timeline animation | Never | - | Several free tools already do this; revisit only if the team asks | Figma, Canva, Framer and 3 more |

### Collaboration

| Feature | Priority | Phase | Reason | Found in |
|---|---|---|---|---|
| Live multiplayer editing | Never | - | Brief non-goal. History format does not block adding it later | Figma, Canva, Penpot and 6 more |
| Asynchronous merge of two people's work | Must | 4 | How the team shares without a cloud (F06, F30) | Brief or research; no tool confirmed |
| Comments | Later | 5 | Toolbar item in the brief; needs identities from F30 first | Figma, Canva, Penpot and 5 more |
| Branches | Later | 5 | Git branches work from day one; a visual view comes later | Figma, OP Studio |
| Version history | Must | 1 | Core promise of the product (F04) | Figma, Canva, Sketch and 2 more |
| Version history for local files, no account | Must | 1 | Main opening found in this research (F04) | Brief or research; no tool confirmed |
| Undo one AI task after later human edits | Must | 1 | Not found in any tool checked (F05) | Brief or research; no tool confirmed |
| Merge an outside edit with unsaved human work | Must | 2 | Not found in any local-file tool checked (F06) | Brief or research; no tool confirmed |
| Permissions and roles | Never | - | Needs a server to mean anything; repository access covers it | Figma, Canva, Penpot and 5 more |

### Handoff

| Feature | Priority | Phase | Reason | Found in |
|---|---|---|---|---|
| Inspect measurements and CSS | Later | 7 | The file is readable JSON, so developers and agents can inspect it already | Figma, Penpot, Sketch and 4 more |
| HTML and CSS export | Later | 7 | Feasible once stacks exist; poor output without them | Penpot, OpenPencil, OP Studio and 1 more |
| Framework code (React, Svelte and others) | Later | 7 | Coding agents do this well from the file; do not build ten generators | OpenPencil, OP Studio |
| Links from components to code | Later | 8 | Metadata field is reserved | Figma, Framer |
| Developer API or SDK | Must | 4 | The CLI and its Rust library are the SDK in release 1 (F21) | Figma, Canva, Penpot and 8 more |

### AI

| Feature | Priority | Phase | Reason | Found in |
|---|---|---|---|---|
| Outside agent edits the real document | Must | 4 | The product's reason to exist (F06, F21, F22) | Figma, Canva, Penpot and 5 more |
| Agent edits plain files, no server running | Must | 4 | The simplest contract for any agent, and rarer than expected (F06) | Inkscape |
| Works without MCP | Must | 4 | Brief requirement (F21) | OpenPencil, Inkscape, Graphite |
| MCP server | Later | 6 | Thin optional wrapper over the CLI; every rival has one | Figma, Canva, Penpot and 6 more |
| Built-in chat with provider keys | Later | 6 | Brief Phase 6; external agents cover the need first | OpenPencil, OP Studio, Doop |
| Local models | Later | 6 | Any OpenAI-compatible address, which includes Ollama | Brief or research; no tool confirmed |
| Design skills shipped with the project | Must | 4 | Brief's defining feature (F22) | OpenPencil, OP Studio |
| Automatic design checks | Must | 4 | Gives an agent something objective to fix against (F25) | Canva, Adobe Express, OpenPencil and 1 more |
| AI changes reviewed before and after | Must | 4 | Human control, per brief section 1.2 (F23) | OpenPencil |
| Semantic asset search | Later | 8 | Name search is enough for one team's assets | Figma, Canva, Adobe Express |

### Other formats

| Feature | Priority | Phase | Reason | Found in |
|---|---|---|---|---|
| Slides and presenting | Later | 7 | Pages exported to PDF cover pitch decks at first | Figma, Canva, Adobe Express and 2 more |
| Whiteboard | Never | - | FigJam, Canva and paper already serve it | Figma, Canva, OpenPencil |
| Long documents | Never | - | Word processors do this better | Canva, Affinity |
| Print layout with many pages | Later | 7 | After single-page print is right | Affinity |
| Social media sizes | Must | 2 | Size presets are only a list (F01) | Figma, Canva, Penpot and 4 more |
| Website hosting and publishing | Never | - | Needs a cloud service; export instead | Figma, Canva, Framer and 1 more |

### Import and export

| Feature | Priority | Phase | Reason | Found in |
|---|---|---|---|---|
| SVG export | Must | 2 | First release requires it (F26) | Figma, Penpot, Sketch and 6 more |
| SVG import | Must | 3 | Logos and icons arrive this way (F28) | Figma, Canva, Penpot and 8 more |
| PNG and JPEG | Must | 2 | First release requires it (F26) | Figma, Canva, Penpot and 9 more |
| PDF export (screen and office print) | Must | 3 | First release requires it (F27) | Figma, Canva, Penpot and 6 more |
| PDF import | Later | 7 | Hard to do well; see feasibility table | Canva, Affinity, Adobe Express and 1 more |
| Figma .fig import | Later | 6 | Possible through MIT code; format can change without notice | Figma, Sketch, OpenPencil and 1 more |
| Figma export | Never | - | Writing a private format invites silent damage | Figma, OpenPencil |
| Sketch import | Later | 8 | Low demand on a Linux and Windows team | Figma, Sketch, OpenPencil |
| Photoshop import | Later | 7 | Layers as images and text as text; no layer effects | Canva, Affinity, Adobe Express |
| Penpot import | Later | 7 | Open ZIP and JSON, so among the easiest | Penpot |
| Canva import or export | Never | - | No open file format; use PDF or SVG in between | Canva, Affinity |
| CMYK and ICC colour | Later | 7 | Loudest print request; needs a second PDF writer | Affinity |
| Bleed and crop marks | Must | 3 | Geometry only, and every print shop asks (F27) | Canva, Affinity |
| PDF/X for print shops | Later | 7 | No Rust library checked writes it yet | Affinity |

### Platform

| Feature | Priority | Phase | Reason | Found in |
|---|---|---|---|---|
| Works fully offline with no account | Must | 1 | Brief principle (F01) | OpenPencil, OP Studio, Inkscape and 1 more |
| Linux desktop app | Must | 2 | Yasiru works on Linux; Affinity and Sketch do not run there (F08) | OpenPencil, OP Studio, Inkscape and 1 more |
| Open, documented file format | Must | 1 | Brief principle (F01) | Penpot, Sketch, OP Studio and 1 more |
| Third-party plugins | Later | 8 | CLI scripts come first; running others' code needs a sandbox | Figma, Canva, Penpot and 4 more |
| Self-hosted server | Never | - | There is no server to host | Penpot, OpenPencil, OP Studio and 1 more |
| Large-document performance | Must | 2 | Repeated complaint at Penpot and Figma (F08) | Sketch, Affinity, OpenPencil and 1 more |
| Accessible editor interface | Must | 2 | Keyboard and screen-reader labels from the first panel; see section 8 (F10) | Brief or research; no tool confirmed |
| Command search and shortcuts | Must | 2 | Brief requires it, and it keeps the toolbar small (F31) | Figma, Canva, Sketch and 5 more |
| Admin console and single sign-on | Never | - | No accounts exist to manage | Figma, Canva, Penpot and 3 more |
| Interface in several languages | Later | 8 | Keep strings in one file now, translate later | Figma, Canva, Penpot and 6 more |
| Mobile or tablet app | Never | - | Review through exported files; revisit after release 2 | Canva, Affinity, Adobe Express and 1 more |

### More ideas, from the brief, users and this research

| Feature | Priority | Phase | Reason | Source |
|---|---|---|---|---|
| Undo history kept after restart | Must (F03) | 1 | Falls out of storing history on disk | Brief 4.4 |
| Compare any two revisions, in words and pictures | Must (F04) | 1 | People cannot read JSON differences | Brief 11 |
| Protect a property for one task (`--protect colour`) | Must (F21) | 4 | The brief's own success story needs it | New idea |
| Safe swap when saving | Must (F07) | 1 | Closes the last gap where an agent's write could vanish | New idea |
| Finding the version an agent started from | Must (F06) | 2 | Agents often rewrite a file from an old copy | New idea |
| Duplicate id repair | Must (F02) | 1 | Agents copy nodes and forget to change the id | New idea |
| Import report listing what was lost | Must (F28) | 3 | The brief forbids claiming full compatibility | Brief 9.2 |
| Trust prompt for skills in shared projects | Must (F22) | 4 | Hidden instructions are a real route of attack on agents | New idea |
| Missing-asset detection and duplicates | Must (F29) | 2 | Projects must be portable | Brief 10 |
| Agent leaves a note explaining its choices | Later | 5 | Useful, but the summary covers it first | New idea |
| Agent offers three alternatives side by side | Later | 6 | Good for ideas; needs history branches | New idea |
| Visual branch and merge view | Later | 5 | Git branches work before then | Brief 4.4; Penpot |
| Remembered design decisions for agents | Later | 5 | `agent-context.md` holds them by hand at first | Doop |
| Export presets | Later | 5 | Convenience | Brief 2.2 |
| Diagram connectors | Later | 8 | Requested at Penpot; off the main path | Request 10 |
| Product mockups | Later | 8 | Needs perspective transforms | Brief 2.2 |
| Textures and advanced compositing | Later | 8 | The brief says to add raster work gradually | Brief 2.4 |
| Icon library search | Later | 5 | SVG import is enough at first | Brief 10 |
| Infographic charts from data | Later | 7 | Agents can draw them from shapes already | Brief 2.2 |
| Optical alignment and hanging punctuation | Later | 8 | Fine typography for experienced users | Brief 7.2 |
| Provider-side image generation as an asset step | Later | 6 | Permitted by the brief, never as the design itself | Brief 12.2 |
| Skill packs shared between projects | Later | 6 | Copy the folder until then | New idea |
| Usage or cost display for AI providers | Later | 6 | Answers the credit complaints | Request 3 |
| Automatic Git commits on checkpoint | Later | 5 | Easy once history is trusted | New idea |
| Live cursors over a local network | Never | - | Non-goal; adds a second kind of sync | OP Studio |
| Replacing Git or hosting projects | Never | - | Solved well by others; breaks the no-backend rule | Your request, narrowed |
| Training or running our own AI model | Never | - | Brief non-goal | Brief 17 |
| Flattened AI pictures as designs | Never | - | Brief non-goal | Brief 17 |
