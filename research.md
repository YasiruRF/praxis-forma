# Praxis Forma: research

31 December 2026. Companion to [SPEC.md](SPEC.md).

**How to read the evidence.** Web pages were read through search excerpts, not in full. Open-source projects were checked in their own source code at a fixed commit, which is stronger evidence. Reddit and Hacker News could not be opened directly, so anything about them comes from secondary sources and is marked weak. Section 6 lists what is still unverified.

## 1. Key findings

1. **Much of the brief already exists, free and open source.** Two unrelated MIT-licensed projects have both used the name OpenPencil:
   - [OpenPencil](https://github.com/open-pencil/open-pencil) is a Tauri 2 desktop app. It opens and writes Figma files, and has a command line, agent skills, design checks and support for Claude Code, Codex and Antigravity.
   - [OP Studio](https://github.com/ZSeven-W/op-studio), formerly the other OpenPencil, is written in Rust with a native GPU canvas, a JSON file format, a command line, built-in design skills and Git support.

   "AI-native, local-first and open" is therefore no longer a difference on its own.

2. **The gap is safe shared editing, not AI generation.** When a file changes outside OpenPencil while you have unsaved work, it offers two choices, and its own text says: "Replacing it discards those changes; reloading discards yours" ([source][op-msg]). OP Studio's agent server refuses the edit and says to reopen the document ([source][os-ver]). Neither merges the two.

3. **Undoing only the AI's work is also unsolved in the tools checked.** OpenPencil's "Revert changes" works while the AI's edits are "the newest on the undo stack" and is lost when the document closes ([source][op-undo]). Its version history is only for files on its cloud service ([source][op-figma]).

4. **This is where your "better Git" idea fits.** A history that understands design properties can merge what Git cannot, and can undo one AI task weeks later. It should sit on top of Git, not replace it. See SPEC section 4.6.

5. **Canvas rendering on Linux is the largest technical risk.** Tauri's own guide says WebGL can silently fall back to a slow path on Linux, with no error to detect ([source][tauri-linux]). This needs a measured test before any editor work.

6. **Offline work, AI cost and print are the strongest user complaints.** Figma's CMYK thread has 33 replies and about 53,000 views ([source][cmyk]).

7. **The mixed-team idea is good but not new.** Canva already has [template locks](https://www.canva.com/help/brand-template-locks/) that also restrain its AI. No local, open tool checked offers it.

**Recommendation:** build a small core yourselves (document, history, merge, command line), reuse mature libraries for drawing and text, and keep the first editor narrow. Try OpenPencil for a week first. If it already covers the team's daily work, build the history layer for it instead of a whole editor.

## 2. Feature matrix

| Mark | Meaning |
|---|---|
| **Y / P / N** | Yes, partial or no, supported by something read for this research |
| y / p / n | The same, from background knowledge and not re-checked |
| ? | Unknown |
| $ | Needs a paid plan |

Of 1404 cells, 470 were checked, 707 are background knowledge and 227 are unknown. Treat lowercase marks as a starting point, not a fact to quote. Each tool's sources are in section 3.

"OpenPencil" means open-pencil/open-pencil. "OP Studio" means ZSeven-W/op-studio. Skia, wgpu and Tauri are libraries, not design tools, so they are assessed in section 3.3 instead.

### Canvas and vector

| Feature | Figma | Canva | Penpot | Sketch | Framer | Affinity | Adobe Express | OpenPencil | OP Studio | Doop | Inkscape | Graphite |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Infinite canvas, zoom, pan | y | p | y | y | y | p | n | Y | Y | Y | y | y |
| Basic shapes and frames | Y | y | Y | Y | y | y | y | Y | Y | p | y | Y |
| Pen tool and path editing | y | p | Y | y | p | y | n | Y | Y | n | y | Y |
| Boolean operations | Y | n | Y | y | n | y | n | Y | Y | n | Y | Y |
| Freehand pencil and brushes | y | y | ? | y | n | y | y | Y | ? | ? | y | p |
| Groups and layers | y | y | Y | y | y | y | y | Y | Y | Y | y | Y |
| Masks and clipping | Y | p | Y | y | p | y | p | Y | Y | ? | y | Y |
| Blend modes | Y | n | Y | y | y | y | y | Y | ? | ? | y | y |
| Shadows and blur | Y | y | Y | y | y | y | y | Y | ? | ? | y | Y |
| Noise, texture, glass and shader effects | Y | ? | ? | ? | ? | ? | ? | Y | Y | ? | p | p |
| Linear and radial gradients | y | y | y | y | y | y | y | Y | y | y | y | Y |
| Mesh gradients | ? | ? | ? | ? | ? | ? | ? | Y | ? | n | p | Y |
| Stroke per side | Y | n | Y | ? | ? | n | n | ? | ? | y | n | n |
| Layout grids, rulers, guides | Y | y | Y | y | y | y | y | Y | Y | Y | y | y |
| Snapping and smart alignment | y | y | Y | y | y | y | y | Y | Y | Y | y | Y |
| Text on a path | Y | y | ? | y | n | y | y | Y | ? | n | Y | p |
| Image tracing | ? | ? | ? | ? | n | y | ? | P | ? | ? | y | p |
| 3D objects and CAD drawing | P | ? | ? | n | p | n | ? | n | Y | n | n | n |

### Layout

| Feature | Figma | Canva | Penpot | Sketch | Framer | Affinity | Adobe Express | OpenPencil | OP Studio | Doop | Inkscape | Graphite |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Auto layout (stacks) | Y | n | Y | Y | y | n | n | Y | Y | p | n | n |
| Wrap | Y | n | Y | y | y | n | n | Y | ? | y | n | n |
| Grid layout | Y | n | Y | ? | y | n | n | Y | ? | y | n | n |
| Constraints (pin and stretch) | Y | n | Y | y | y | p | n | Y | Y | y | n | n |
| Minimum and maximum sizes | Y | n | Y | ? | y | n | n | Y | ? | y | n | n |
| Breakpoints and responsive pages | p | n | n | n | Y | n | n | p | ? | y | n | n |
| Right-to-left layout wrap | N | ? | ? | ? | ? | ? | ? | Y | ? | y | n | n |

### Text

| Feature | Figma | Canva | Penpot | Sketch | Framer | Affinity | Adobe Express | OpenPencil | OP Studio | Doop | Inkscape | Graphite |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| System and project fonts | y | y $ | Y | y | y | y | y | Y | y | y | y | P |
| Rich text runs and paragraph styles | y | y | Y | y | y | y | y | Y | y | y | y | p |
| Variable fonts | y | ? | ? | y | y | y | ? | Y | ? | y | y | ? |
| OpenType features | Y | n | ? | y | p | y | n | Y | ? | y | y | ? |
| Complex scripts (Arabic, Sinhala, Tamil, Thai) | Y | y | y | y | y | p | ? | P | ? | y | y | p |
| Right-to-left text | Y | y | Y | ? | ? | p | ? | Y | ? | y | y | ? |
| Lists | y | y | Y | y | y | y | y | Y | ? | y | n | n |
| Find and replace | Y | y | Y | y | ? | y | ? | Y | P | ? | y | n |
| Spell check | y | y | ? | y | ? | y | y | ? | ? | ? | y | n |
| Convert text to outlines | y | n | ? | y | n | y | n | ? | ? | n | y | ? |

### Design systems

| Feature | Figma | Canva | Penpot | Sketch | Framer | Affinity | Adobe Express | OpenPencil | OP Studio | Doop | Inkscape | Graphite |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Components and instances | Y | Y $ | Y | Y | y | p | n | Y | Y | ? | p | n |
| Variants | Y | n | Y | Y | y | n | n | Y | ? | n | n | n |
| Colour, text and effect styles | Y | Y $ | Y | y | y | y | y $ | P | Y | ? | p | n |
| Variables and design tokens | Y | n | Y | Y | y | n | n | Y | Y | ? | n | n |
| Modes and theming | Y $ | n | Y | ? | y | n | n | Y | Y | ? | n | n |
| W3C token file format | p | n | Y | P | ? | n | n | Y | ? | ? | n | n |
| Shared libraries | Y | y $ | Y | Y | y | ? | y | Y | P | ? | n | n |
| DESIGN.md import and export | ? | ? | ? | ? | ? | n | n | Y | Y | P | n | n |

### Images and media

| Feature | Figma | Canva | Penpot | Sketch | Framer | Affinity | Adobe Express | OpenPencil | OP Studio | Doop | Inkscape | Graphite |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Image placement and cropping | Y | y | Y | y | y | y | y | Y | Y | y | y | Y |
| Brightness, contrast, saturation | Y | y | ? | y | p | y | Y | Y | ? | ? | p | p |
| Background removal | y $ | Y $ | n | ? | ? | Y $ | Y $ | n | ? | n | n | n |
| Generative image editing | Y $ | Y $ | n | ? | p | Y $ | Y $ | Y | P | Y | n | n |
| Painting and retouching | n | p | n | n | n | Y | p | n | n | n | n | p |
| Video editing | P | Y | n | n | p | n | Y | n | Y | ? | n | n |
| Audio | n | Y | n | n | n | n | Y | n | Y | ? | n | n |
| Stock media library | p | Y | ? | n | y | Y $ | Y | ? | P | ? | p | n |

### Templates and brand

| Feature | Figma | Canva | Penpot | Sketch | Framer | Affinity | Adobe Express | OpenPencil | OP Studio | Doop | Inkscape | Graphite |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Starter templates | y | Y | y | y | y | y | Y | P | Y | y | y | p |
| Large template marketplace | Y | Y | p | ? | y | ? | Y | P | P | n | n | n |
| Brand kit | y | Y | Y | ? | ? | Y | Y $ | P | P | Y | n | n |
| Locked elements with edit rules | p | Y | P | ? | ? | p | Y $ | P | P | ? | p | p |
| Simple mode for template users | P | Y | n | n | p | n | Y | n | n | n | n | n |
| Bulk creation from a table | Y | Y | n | n | p | p | Y $ | n | n | n | n | n |
| Resize to many formats | p | Y $ | n | n | n | n | Y $ | n | n | n | n | n |
| Approval before publishing | ? | Y $ | ? | ? | P | ? | ? | ? | n | ? | n | n |

### Prototyping and motion

| Feature | Figma | Canva | Penpot | Sketch | Framer | Affinity | Adobe Express | OpenPencil | OP Studio | Doop | Inkscape | Graphite |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Click-through prototypes | Y | y | Y | Y | y | n | n | N | Y | Y | n | n |
| Smart transitions | Y | y | ? | Y | y | n | n | Y | Y | y | n | n |
| Timeline animation | Y | y | ? | ? | y | n | y | Y | Y | ? | n | p |

### Collaboration

| Feature | Figma | Canva | Penpot | Sketch | Framer | Affinity | Adobe Express | OpenPencil | OP Studio | Doop | Inkscape | Graphite |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Live multiplayer editing | Y | y | Y | Y | Y | n | y | Y | Y | Y | n | p |
| Asynchronous merge of two people's work | P $ | N | n | ? | ? | n | n | N | P | N | n | p |
| Comments | Y | y | Y | y | y | n | y | Y | ? | Y | n | n |
| Branches | Y $ | ? | N | ? | P $ | n | n | P | Y | n | n | n |
| Version history | Y | Y | P | Y | y | p | P $ | P | P | y | n | P |
| Version history for local files, no account | N | n | n | ? | n | p | n | N | P | N | N | p |
| Undo one AI task after later human edits | ? | ? | ? | ? | ? | ? | ? | N | ? | ? | n | n |
| Merge an outside edit with unsaved human work | n | n | n | ? | n | ? | n | N | N | ? | n | n |
| Permissions and roles | Y | y $ | Y | y | y | n | y $ | Y | P | Y | n | n |

### Handoff

| Feature | Figma | Canva | Penpot | Sketch | Framer | Affinity | Adobe Express | OpenPencil | OP Studio | Doop | Inkscape | Graphite |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Inspect measurements and CSS | Y | n | Y | Y | y | n | n | Y | y | y | n | n |
| HTML and CSS export | P | n | Y | P | N | n | n | Y | Y | Y | n | n |
| Framework code (React, Svelte and others) | P | n | n | n | N | n | n | Y | Y | P | n | n |
| Links from components to code | Y $ | n | n | n | y | n | n | P | ? | ? | n | n |
| Developer API or SDK | Y | y | Y | Y | y | Y | y | Y | Y | Y | y | p |

### AI

| Feature | Figma | Canva | Penpot | Sketch | Framer | Affinity | Adobe Express | OpenPencil | OP Studio | Doop | Inkscape | Graphite |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Outside agent edits the real document | Y | Y | Y | P | Y | Y | ? | Y | Y | Y | ? | n |
| Agent edits plain files, no server running | N | n | n | n | n | n | n | P | N | N | y | N |
| Works without MCP | n | ? | ? | ? | ? | ? | N | Y | N | n | y | y |
| MCP server | Y | Y | Y | Y | Y | Y | ? | Y | Y | Y | ? | n |
| Built-in chat with provider keys | p | p | ? | n | P | n | P | Y | Y | Y | n | n |
| Local models | n | n | n | n | n | n | n | P | ? | ? | n | n |
| Design skills shipped with the project | P | ? | P | ? | ? | ? | ? | Y | Y | P | n | n |
| Automatic design checks | P | Y $ | ? | ? | ? | p | Y $ | Y | Y | P | n | n |
| AI changes reviewed before and after | P | ? | ? | ? | ? | ? | ? | Y | ? | P | n | n |
| Semantic asset search | y | Y | ? | ? | ? | ? | y | ? | ? | ? | n | n |

### Other formats

| Feature | Figma | Canva | Penpot | Sketch | Framer | Affinity | Adobe Express | OpenPencil | OP Studio | Doop | Inkscape | Graphite |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Slides and presenting | Y | Y | n | p | n | n | Y | Y | Y | n | n | n |
| Whiteboard | Y | y | ? | n | n | n | p | Y | ? | N | n | n |
| Long documents | N | Y | N | n | n | Y | n | P | n | n | n | n |
| Print layout with many pages | N | p | n | n | n | Y | n | n | P | n | p | n |
| Social media sizes | Y | Y | y | y | n | y | Y | ? | Y | ? | n | n |
| Website hosting and publishing | Y | Y | n | n | Y | n | Y | n | n | ? | n | n |

### Import and export

| Feature | Figma | Canva | Penpot | Sketch | Framer | Affinity | Adobe Express | OpenPencil | OP Studio | Doop | Inkscape | Graphite |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| SVG export | Y | P $ | Y | Y | y | y | P | Y | Y | ? | Y | y |
| SVG import | y | y | Y | y | y | y | y | Y | Y | ? | Y | Y |
| PNG and JPEG | Y | Y | Y | Y | y | y | Y | Y | Y | Y | y | y |
| PDF export (screen and office print) | Y | Y | Y | Y | n | Y | y | Y | Y | n | Y | P |
| PDF import | n | y | n | ? | n | y | Y | n | n | n | Y | n |
| Figma .fig import | Y | n | P | Y | ? | ? | n | Y | Y | ? | n | n |
| Figma export | Y | N | ? | ? | n | n | n | Y | ? | n | n | n |
| Sketch import | y | n | P | Y | ? | ? | n | Y | ? | n | n | n |
| Photoshop import | n | y | n | n | n | y | Y | n | n | ? | n | n |
| Penpot import | n | n | Y | n | n | n | n | ? | ? | n | n | n |
| Canva import or export | n | y | n | n | n | Y | ? | n | n | n | n | n |
| CMYK and ICC colour | N | P $ | N | ? | n | Y | ? | N | N | n | P | p |
| Bleed and crop marks | N | y | ? | ? | n | y | ? | N | N | n | p | n |
| PDF/X for print shops | n | ? | n | n | n | y | ? | N | N | n | p | n |

### Platform

| Feature | Figma | Canva | Penpot | Sketch | Framer | Affinity | Adobe Express | OpenPencil | OP Studio | Doop | Inkscape | Graphite |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Works fully offline with no account | N | P | N | P | n | P | n | Y | Y | P | Y | Y |
| Linux desktop app | n | n | p | N | n | N | n | Y | Y | ? | Y | Y |
| Open, documented file format | N | n | Y | y | n | n | n | P | Y | p | Y | P |
| Third-party plugins | Y | y | Y | Y | y | p | y | P | P | P | y | P |
| Self-hosted server | N | N | Y | n | N | n | n | Y | Y | Y | n | n |
| Large-document performance | P | p | P | y | ? | y | ? | Y | Y | ? | p | p |
| Accessible editor interface | p | ? | P | ? | ? | ? | ? | P | ? | ? | ? | p |
| Command search and shortcuts | y | y | ? | y | y | y | ? | Y | Y | ? | y | p |
| Admin console and single sign-on | Y $ | Y $ | Y | Y $ | y $ | n | Y $ | P | n | ? | n | n |
| Interface in several languages | y | Y | Y | Y | ? | y | Y | Y | Y | ? | y | p |
| Mobile or tablet app | P | Y | n | P | n | Y | Y | P | ? | Y | n | n |

### Paid-plan limits

| Tool | Price seen | Limits that matter to a small team |
|---|---|---|
| Figma | Organization $55 per full seat a month, billed yearly; Enterprise $90 ([pricing](https://www.figma.com/pricing/), [copy dated 18 September](https://www.withorb.com/pricing-atlas/figma)) | Free: 3 team files and 30 days of history. Branching starts at Organization ([plans][fig-plans]). Free, Dev, Collab and View seats get 500 AI credits a month ([credits](https://help.figma.com/hc/en-us/articles/33459875669015)). |
| Canva | Pro $18 a month or $180 a year on the newest copies seen; another copy showed $144 a year ([pricing](https://www.canva.com/en_gb/pricing/), [other copy](https://www.canva.com/pricing?afsrc=1)) | Free: one brand kit with three colours, 5 GB, about 20 AI uses. |
| Penpot | Hosted and self-hosted free options | Version history kept up to 7 days in the plan its guide describes ([guide][pp-guide]). |
| Sketch | $12 per editor a month, billed yearly; one-time Mac-only licence $120 ([pricing](https://sketch.com/pricing), [review](https://ai-cmo.net/tools/sketch)) | The one-time licence excludes collaboration. Mac only. |
| Framer | Free; Basic $10; Pro $30 a month per site, billed yearly ([checked October](https://siter.io/framer-pricing)) | Priced per site; editors and AI credits cost extra. |
| Affinity | Free, with a free Canva account to activate ([report](https://www.cgchannel.com/2025/10/check-out-canvas-new-perpetually-free-affinity-software/)) | Generative AI needs a paid Canva plan. |
| Adobe Express | Free; Premium $9.99 a month ([pricing](https://www.adobe.com/ara/express/pricing?tab=2)) | Brand kits and resizing need Premium. Template locking is a Teams feature. |
| OpenPencil, OP Studio, Inkscape, Graphite | Free | OpenPencil's cloud service has paid credits. |
| Doop | Free to self-host | AGPL licence. |

Prices vary by country. Check the official page before relying on one.

## 3. Strengths and weaknesses

### 3.1 Commercial tools

**Figma.** The strongest for interface design: layout, components, variables and handoff. In 2026 it added a motion timeline, shaders and a canvas agent ([release notes](https://www.figma.com/release-notes/?title=Improvements+to+File+Browser)). Its [plugin type definitions][fig-api] confirm grid layout, OpenType features, text on a path and video fills, and contain no CMYK. It is weak offline: staff have said there are [no plans for a full offline mode](https://forum.figma.com/ask-the-community-7/plans-for-an-supporting-offline-figma-29688).

**Canva.** The easiest for non-designers, with millions of templates, bulk creation, brand kits and template locks. Offline mode now exists but [cannot create new designs](https://www.canva.com/help/set-up-offline-access/), and its help pages disagree on whether the limit is [7 days](https://www.canva.com/help/manage-offline-designs/) or 14. Weak on precise vector work.

**Sketch.** A native Mac app that works fully offline, with stacks, component variants and a [local MCP server](https://www.sketch.com/blog/9-reasons-to-choose-sketch-in-2026/). It does not run on Linux or Windows.

**Framer.** Best for publishing websites from a canvas, with agents and an MCP server. You [cannot export the site's source code](https://emergent.sh/learn/framer-review), and it is not a graphic design tool.

**Affinity.** Free professional vector, photo and page layout, and it [works offline once activated](https://tidbits.com/?p=72234). It exports CMYK PDF and added scripting. It is the best free choice for print today. It has no Linux version and needs an online account to start.

**Adobe Express.** A Canva-like tool tied to Adobe's assets, with bulk resizing and [template locking for teams](https://adobe.com/express/pricing/plans). Its AI assistant is in beta. Little here is relevant beyond templates and brand control.

### 3.2 Open-source editors

| Project | Licence | 2026 activity | Strengths | Weaknesses for us |
|---|---|---|---|---|
| **OpenPencil** | MIT; its cloud part is Apache-2.0 | 4,647 commits since February; one person wrote about 3,700 of them; 133 contributors | Tauri 2, runs on Linux, reads and writes `.fig`, command line, checks, skills, right-to-left text | Core is TypeScript, not Rust. No click-through prototypes yet. History needs its cloud. The outside-edit choice loses one side. |
| **OP Studio** | MIT | 4,301 commits since February, nearly all under two author names | Rust, native GPU canvas, JSON `.op` files, Git with per-node conflicts, checks and skills | 1.3 million lines of Rust now spanning 3D, CAD, video and audio. Uses its own interface toolkit, not Tauri or Svelte. Its command line talks to an MCP server. |
| **Graphite** | Apache-2.0 or MIT | 3,688 commits since 2020; 40 contributors this year | Rust with a Svelte interface, non-destructive node graph, well-argued [history format design][gr-rfc] | Built around a node graph, so files are hard for a person or agent to edit. No auto layout or components. PDF export and local fonts still in progress. |
| **Penpot** | MPL-2.0 | 26,254 commits since 2015; about 250 contributors this year | Mature. Flex and grid layout, tokens, variants, comments, an open ZIP and JSON format | Needs a server and database. Clojure, not Rust. Offline is a long-standing request. |
| **Doop** | AGPL-3.0 | 1,297 commits since August; mostly one author | Artboards are real HTML; agents and people edit live | Server based and MCP based. The AGPL means its code should not be copied into a permissively licensed product. |
| **Inkscape** | GPL | 1.4.4 is stable; [1.5 alpha](https://phoronix.com/news/Inkscape-1.5-Alpha) came out in December | Deep SVG and path editing. The alpha adds a new [PDF engine and CMYK-capable colour](https://www.linuxcompatible.org/story/inkscape-15-alpha-now-open-for-testing-after-twoyear-development/) | GTK and C++, hard to embed. No components or auto layout. |

Activity was counted from each project's Git history on 31 December 2026.

### 3.3 Building blocks

| Library | Licence | Verdict | Evidence |
|---|---|---|---|
| **Skia**, through `skia-safe` | MIT bindings; Skia itself is BSD | **Use for drawing.** The most complete choice, and the engine behind both Penpot and OpenPencil. | Penpot's canvas is Rust and Skia compiled to WebAssembly, with PDF and SVG output enabled ([source][pp-cargo]) |
| **Vello GPU** | Apache-2.0 or MIT | Watch, do not use yet. | Its readme says masks "are not yet supported" ([source][vello-gpu]) |
| **Vello CPU** | Apache-2.0 or MIT | Watch. | Complex filters are unsupported and will panic ([source][vello-cpu]) |
| **wgpu** | MIT or Apache-2.0 | Not needed directly in release 1. | It is a GPU layer, not a drawing library. Shapes, text and effects would all be ours to write. |
| **Tauri 2** | MIT or Apache-2.0 | **Use.** Version 3 is only at alpha. | Uses WebKitGTK on Linux, with [known graphics problems][tauri-linux] |
| **Parley** | Apache-2.0 or MIT | **Use for text**, after a test. | Shaping, font fallback, bidirectional text and editing helpers ([source][parley]) |
| **Taffy** | MIT | **Use for layout** later. | OpenPencil and OP Studio both use it |
| **usvg** | Apache-2.0 or MIT | **Use for SVG import.** | Simplifies SVG into a small, clean tree |
| **krilla** | MIT or Apache-2.0 | Candidate for print PDF. | Handles ICC colour, but its own notes say PDF/X is not supported |
| **`open-pencil-fig`** | MIT | **Use for Figma import.** | A Rust `.fig` reader that needs no editor ([source][op-fig-crate]) |
| **`psd`** | MIT or Apache-2.0 | Weak. | Last release January 2024; covers only part of the format |
| **jj-lib** (Jujutsu) | Apache-2.0 | Borrow the ideas, not the code. | Operation log, stored conflicts, no lock files ([source][jj]). It merges text files, not design nodes. |
| **Loro, Automerge, Yjs** | MIT | Not needed in release 1. | Built for live co-editing. Plain JSON files edited by agents would still need our own diff step. |

## 4. Gaps

"None" means none of the twelve tools in the matrix, as far as this research could check.

| Gap | State today | Strength of evidence |
|---|---|---|
| Merge an agent's file edit with a person's unsaved work | None found. OpenPencil asks which side to lose. OP Studio's agent server refuses the edit. | Strong for these two (source code); not tested in the commercial tools |
| Undo one AI task after later human edits | None found. OpenPencil needs the AI edits to be the newest. | Strong for OpenPencil; unknown for the closed tools |
| Merge two people's changes to the same object | OP Studio reports a conflict whenever both sides touched one node, even different properties. It also reports nodes added on the other side as conflicts ([source][os-merge]). Figma merges branches, on Organization plans and up. | Strong for OP Studio |
| Full version history for a local file, without an account | None found as a built-in feature. OP Studio relies on Git commits; Graphite has it in progress. | Medium |
| Locks that bind people and outside agents alike, in an open file | Canva's locks bind its own AI. Nothing found for local files. | Medium |
| Print-ready output from an open, agent-friendly tool | Affinity does print but is closed. OpenPencil, OP Studio and Doop show no CMYK or bleed support in their docs. | Medium |

### What the measurements showed

I tested the ideas behind the spec with small throwaway scripts. No application code was written. The document was synthetic: 10 pages and 2,010 nodes.

| Test | Result |
|---|---|
| One file, normal indented JSON | 885,719 bytes |
| Same content, one node per line | 330,573 bytes, 63% smaller |
| One page of ten, one node per line | 33,074 bytes, which is all an agent needs to read |
| Git merge, two people change different properties of one node | Clean with indented JSON; conflict with one node per line |
| Git merge, two people each add a node to the same frame | Conflict in both layouts |
| Property-level merge, all of the above | Clean every time; conflicts only when both change the same property |
| 3,000 random three-device histories | Same final state in every delivery order. No human edit was overridden by a concurrent agent edit. |
| 3,000 random AI reverts | No later edit was damaged |

This supports the design but does not prove an implementation. Real documents will be messier.

## 5. Ranked requests

Ranked by how often a request recurs and how much it blocks work. "Fit" is how much it matters to a small mixed team.

| # | Problem | Who | Recurrence and sources | Already solved by | Fit | Evidence |
|---|---|---|---|---|---|---|
| 1 | Work stops, or files are out of reach, without internet | Both | Many separate Figma threads from 2021 to 2026: [one with 4,512 views](https://forum.figma.com/suggest-a-feature-11/offline-mode-would-be-great-to-access-design-files-33210), [unstable regions](https://forum.figma.com/report-a-problem-6/reliable-offline-export-for-designers-in-unstable-internet-regions-50159), [sensitive work](https://forum.figma.com/ask-the-community-7/plans-for-an-supporting-offline-figma-29688). Repeated by [Penpot users](https://community.penpot.app/t/help-us-what-issues-or-enhancements-matter-most-to-you/6763) | Sketch, Affinity, Inkscape, OpenPencil | High | Strong |
| 2 | Large files become slow | Designers | Several people in Penpot's [priorities thread](https://community.penpot.app/t/help-us-what-issues-or-enhancements-matter-most-to-you/6763); a [review summary](https://www.tryorbye.com/products/figma) reports the same for Figma | Partly, by native apps | High | Medium |
| 3 | AI credits run out and are costly | Both | A [multi-page thread](https://forum.figma.com/share-your-feedback-26/figma-make-ai-credit-limits-not-feasible-51713/index4.html) and [others](https://forum.figma.com/report-a-problem-6/frustration-with-token-based-pricing-52572) from March 2026 on | Tools that use your own AI subscription | High | Strong |
| 4 | Print output: CMYK and resolution | Designers | [33 replies, about 53,000 views](https://forum.figma.com/suggest-a-feature-11/export-to-cmyk-36522/index4.html), open since 2021 | Affinity, Canva on paid plans | High if you print | Strong |
| 5 | Right-to-left and complex scripts | Both | [84 replies, about 18,600 views](https://forum.figma.com/suggest-a-feature-11/launched-add-support-for-rtl-languages-34566/index1.html), since launched. [Right-to-left wrapping](https://forum.figma.com/suggest-a-feature-11/add-auto-layout-wrap-from-right-to-left-7535/index3.html) is still requested | Figma mostly | High if you set Sinhala or Tamil | Strong |
| 6 | Price rises, and basics behind a paywall | Non-designers | [Fortune](https://www.fortune.com/2024/09/03/canva-hiking-teams-subscription-prices-ai-features) on Canva Teams; common in [G2 reviews](https://www.g2.com/products/Canva/reviews) | Affinity, open source | High | Strong |
| 7 | Moving existing Figma, Sketch or XD files | Designers | Penpot thread: [15 replies, 7,098 views](https://community.penpot.app/c/help-us-improve-penpot/feature-requests/14?page=2) | OpenPencil, Sketch | Medium | Medium |
| 8 | A real desktop app | Both | Described as the most requested option in [Penpot's vote](https://community.penpot.app/t/your-vote-can-shape-penpot-s-future/7559) | Native tools | High | Medium |
| 9 | Safe batches of design-system changes | Designers | A [candidate on Penpot's plan](https://community.penpot.app/t/not-a-roadmap-but-whats-coming-in-penpot-june-2026/10628) | Figma, on Organization plans | Medium | Medium |
| 10 | Stroke on one side only; connectors | Designers | Penpot: [17 replies and 2,414 views; 9 replies and 2,652 views](https://community.penpot.app/c/help-us-improve-penpot/feature-requests/14) | Figma; Penpot now has one-sided strokes | Medium | Medium |
| 11 | Canva lacks precise layer control | Designers | A [review summary](https://www.tryorbye.com/products/canva) citing Reddit | Any vector editor | Medium | Weak |
| 12 | Colleagues break the brand layout | Both | Vendors sell the fix ([Canva](https://www.canva.com/design-school/resources/how-to-design-unbreakable-brand-templates/), [Adobe](https://adobe.com/express/pricing/plans)). No direct user threads found | Canva, Adobe Express | High | Weak |
| 13 | AI images cannot be edited afterwards | Both | [G2 reviews](https://www.g2.com/products/Canva/reviews) praising Canva's fix | Canva, and any tool that generates real layers | High | Weak |
| 14 | Agents forget design decisions between sessions | Designers | [One comment](https://producthunt.com/products/doop) at Doop's launch | Doop, DESIGN.md files | High | Weak |

View counts are attention, not votes, and they grow with a thread's age.

## 6. Not verified

- **Reddit and Hacker News.** Direct pages could not be searched. The subreddits named in the handoff were not read first-hand. An hour of reading there would be worthwhile before the feature list is final.
- **707 matrix cells** are background knowledge and 227 are unknown.
- **Closed tools' behaviour in a conflict.** I did not test how Figma, Canva or Affinity behave when an agent and a person edit the same object.
- **Performance claims.** No tool was installed or benchmarked. Both OpenPencil projects' speed claims are their own.
- **Contributor counts** include AI-assisted commits and may count one person under two names.
- **Figma's full per-plan price table.** The page returned an old copy, so only the figures seen in newer excerpts are given.
- **Canva and Adobe Express import limits**, and Sketch's and Framer's right-to-left support.
- **Legal position on reading `.fig` files.** Two open-source projects do it. This is not legal advice; check before selling a product that depends on it.

[op-msg]: https://github.com/open-pencil/open-pencil/blob/3cc82fc2dea89924462f92b77a5aff1c7a82d51d/packages/vue/src/i18n/messages/files.ts#L53-L57
[op-undo]: https://github.com/open-pencil/open-pencil/blob/3cc82fc2dea89924462f92b77a5aff1c7a82d51d/packages/docs/development/ai-chat.md
[op-figma]: https://github.com/open-pencil/open-pencil/blob/3cc82fc2dea89924462f92b77a5aff1c7a82d51d/packages/docs/user-guide/coming-from-figma.md
[op-fig-crate]: https://github.com/open-pencil/open-pencil/tree/3cc82fc2dea89924462f92b77a5aff1c7a82d51d/packages/fig/crate
[os-ver]: https://github.com/ZSeven-W/op-studio/blob/8ce1aee64fa38519cfc7b72e2cb54a10fb620744/crates/op-host-services/src/mcp_serve/file_version.rs#L67
[os-merge]: https://github.com/ZSeven-W/op-studio/blob/8ce1aee64fa38519cfc7b72e2cb54a10fb620744/crates/op-opmerge/src/lib.rs
[gr-rfc]: https://github.com/GraphiteEditor/Graphite/blob/00fdc5440a6202f0a60ab4a380b571dfe642bcd5/node-graph/rfcs/document-format.md
[pp-cargo]: https://github.com/penpot/penpot/blob/1c868a6bf3bff543d555206f5776f910f1efaeb1/render-wasm/Cargo.toml
[pp-guide]: https://github.com/penpot/penpot/tree/1c868a6bf3bff543d555206f5776f910f1efaeb1/docs/user-guide
[vello-gpu]: https://github.com/linebender/vello/blob/b14c41d4efb5aa1127c8509366185559cbd08720/vello_gpu/README.md
[vello-cpu]: https://github.com/linebender/vello/blob/b14c41d4efb5aa1127c8509366185559cbd08720/vello_cpu/README.md
[tauri-linux]: https://github.com/tauri-apps/tauri-docs/blob/dcd81885c12761f03d0395144ae91c2aa104f282/src/content/docs/develop/Debug/linux-graphics.md
[parley]: https://github.com/linebender/parley/blob/157e10478bea7aea35a2220aa4c0c3d519fb56ca/README.md
[jj]: https://github.com/jj-vcs/jj/blob/4aa458e7c0afe2e0e2e48538ee99e0a769c6c440/docs/technical/concurrency.md
[fig-api]: https://github.com/figma/plugin-typings/blob/6ae17129b72a124c5be23eec052b9d655dd7f05a/plugin-api.d.ts
[fig-plans]: https://help.figma.com/hc/en-us/articles/360040328273-Compare-Figma-plans-and-features
[cmyk]: https://forum.figma.com/suggest-a-feature-11/export-to-cmyk-36522/index4.html
