---
type: "Research Output"
title: "Artifact type coverage: what Atlas lacks to hold the work of Claude, ChatGPT and Gemini"
description: "Eighteen families of artifact compared. Atlas covers six natively, four in part and six not at all; two are out of reach by design. The largest hole is the self-contained web page. Recommended: three new kinds (page, file, sheet), one intake path outside the model's context, and converters into the native kinds. A browser probe shows how to run such pages safely on Atlas's own host."
tags: ["research", "output", "RS-44"]
timestamp: "2026-12-17T17:00:00Z"
status: "review"
---

# Artifact type coverage

> **Decision D1 was answered no on 2026-12-17.** Every asset follows the applied theme. [Pages always on theme](2026-12-17-pages-always-on-theme.md) replaces the "contained" and "stored" tiers, the `page` and `file` kinds of section 4.2, section 5 and items 2, 3, 4 and 7 of section 6.

> **Superseded in part on 2026-12-17.** The owner pointed out that lists, polls, forms and calculations share one data layer, and that it comes first. [RS-45](/Research/RS-45-user-tables/outputs/2026-12-17-user-tables-concept.md) replaces the `sheet` kind (sections 4.2 and 6, item 8) and decisions D4 and D5 below.

Date: 2026-12-17. Atlas read at commit c82d733f84 and through its live MCP server (tool contract 4.57.0). Vendor facts and their evidence grades: [sources](../sources/2026-12-17-vendor-artifact-types.md). Nothing outside this topic was changed and no gate was run.

## 1. Answer in short

- The vendors' artifacts fall into **18 families**. Atlas covers **6 natively, 4 in part, 6 not at all**. Two (hosted full-stack apps, phone widgets) only work on the vendor's platform and should stay out.
- **The hole that matters is the web page.** All three vendors use HTML, CSS and JavaScript as the general form for whatever has no type of its own: calculators, prototypes, infographics, quizzes, simulations, hand-made dashboards. Atlas has no kind for it and its security headers stop it from running. In the owner's own Claude account, 30 of 39 artifacts are hand-built pages (25) or design canvases (5).
- Eighteen kinds are not needed. **Three new kinds close all six missing families:** `page` (a contained web page), `file` (any file, kept as it is, with a preview) and `sheet` (a table as an asset).
- **Getting work in matters as much as holding it.** Today a model would have to write a whole page through its context to hand it over. An upload link outside the model is needed first; DG-551 already specifies one for themes.
- **It can be done safely on Atlas's own host.** A browser probe (section 5) ran an interactive page that could reach neither Atlas, its session nor the network. It needs its own route and headers: the obvious approach, `srcdoc`, does not run at all.
- **One decision comes first (D1).** A stored page does not follow the company theme, which is a promise Atlas makes for every asset. The proposal is to accept pages as a second tier, labelled "as made", with a way up into a native kind.

## 2. Where the vendors stand

Three changes in 2026 make older comparisons wrong:

1. **ChatGPT's canvas is gone.** It left the default models on 28 May 2026. Work now sits in writing and code blocks, in **Space** (pages, slides, images, files) and in **Sites** (hosted web apps).
2. **Claude's artifacts became typed.** Since 16 September 2026 there are editors for Docs, Slides, Design, Data, Sheets, Whiteboards and Motion, beside the free web page.
3. **Google has two places.** Gemini's Canvas makes docs, slides, apps and pages; Gemini Notebook (the former NotebookLM) makes audio, video, mind maps, infographics, quizzes and data tables. Since April 2026 Gemini also hands over ordinary files.

| | Claude | ChatGPT | Gemini |
| --- | --- | --- | --- |
| How an artifact is held | Typed editors; content as files, database records or in a document service | Blocks in the chat; Space; a hosted application for Sites | Canvas in the chat; Workspace files in Drive; Studio outputs in a notebook |
| Interactive pages | Yes, with storage, connected apps, model calls | Preview in a code block; Sites with database and sign-in | Canvas apps with storage and model calls |
| Best way out | A connected session reads the files; exports per type | Copy the code; slides to PowerPoint or PDF. No documented export for Space pages or Sites | Docs, Slides, Sheets, Office files, PDF |
| What stays behind | Anything a page does through the vendor's host: shared data, connected apps, model calls | A site's database and sign-in | A Canvas app's shared data and model calls |

The lesson for Atlas: **content can leave each vendor, behaviour tied to the vendor's host cannot.** Atlas should promise the first and say so plainly about the second.

## 3. Coverage matrix

"Yes" under a vendor means a person can make it there today. Atlas verdicts rest on `server/managed/asset-kinds.mjs` (13 kinds) unless another file is named.

| # | Family | Claude | ChatGPT | Gemini | Atlas | What is missing |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Written document | Docs | Writing block, Space page | Canvas doc, Docs, report | **Native** (`doc`) | Word export (PDF and Markdown exist); no rendering of formulas or Mermaid fences, no code colouring found |
| 2 | Slides | Slides | Space slides | Canvas slides, Slides, Slide Deck | **Native** (`story`) | An imported `.pptx` becomes a document, not a story; no PowerPoint export (DG-40, postponed) |
| 3 | Diagram | In a page or board | Mermaid | Mind map; in a page | **Native** (7 diagram kinds) | Mermaid import |
| 4 | Chart | In Data, a page | Vega, Vega-Lite | In a page, Sheets | **Native** (`chart`, 41 buildable forms) | Vega-Lite import |
| 5 | Whiteboard | Whiteboards | none found | none found | **Native** (`whiteboard`) | Table object, embedded live page, import |
| 6 | Picture | SVG, uploads | Image, SVG | Image, infographic PNG | **Native** (`image`) | GIF |
| 7 | Data dashboard | Data | Site; page that updates itself | Canvas app | **Part** | Charts and 12 key-figure cards exist; no board of them, no live query |
| 8 | Video | Motion (MP4) | not checked | Video Overview | **Part** | A story plays a video from an outside address; nothing is stored (`docs/story-envelope.md`) |
| 9 | File as it is (PDF, Office, CSV, text) | Files | Files in Space | 11 formats | **Part** | PDF and Office files are turned into a document and the source is kept beside it; the file is no asset. Other types are refused (`file-import-services.mjs`) |
| 10 | Design system | Design System | none found | none found | **Part** | `theme`, `story-template`, `document-design` cover the purpose; no import of design tokens |
| 11 | **Web page, small app** | Hand-built page | HTML and React preview | Canvas app, web page, simulation | **None** | The kind, a place to run it |
| 12 | **Design canvas, mockup** | Design | In a page | In a page | **None** | The kind; several screens side by side |
| 13 | **Spreadsheet, table** | Sheets | not confirmed in Space | Sheets, `.xlsx`, CSV, Data Table | **None** | The kind. A table lives only inside a document (10,000 rows) or a chart (5,000) |
| 14 | **Code file** | Code | Code block | Canvas code | **None** | The kind or a file preview |
| 15 | **Audio** | none found | not checked | Audio Overview | **None** | Storage and a player |
| 16 | **Quiz, flashcards** | In a page | In a page | Quiz, Flashcards (CSV) | **None** | Covered once pages exist |
| 17 | Hosted full-stack app | Page with database | Sites | Canvas app with shared data | **Out** | Link to it; do not host it |
| 18 | Phone widget | iPhone, Android | none found | none found | **Out** | Bound to one phone app |

Where Atlas is ahead: diagrams with meaning, reuse across assets, review before publication, history with compare, and one theme. None of the three stores offers work to a person using another vendor's model under the same permissions and history. That is the opening.

## 4. Recommendation

### 4.1 Three tiers, so that nothing is refused

| Tier | What it means | Families |
| --- | --- | --- |
| **Native** | Atlas's own source: themed, reusable part by part, compared line by line | 1 to 6, 10 |
| **Contained** | Runs or shows as made, inside a sealed frame; versioned, shared, commented, reviewed, embedded like any asset; does not follow the theme | 7, 11, 12, 16 as `page` |
| **Stored** | Kept byte for byte with a preview where one is possible | 8, 9, 13, 14, 15 as `file`; 13 later as `sheet` |

Each lower tier offers the step up when a converter exists: Mermaid to a diagram, Vega-Lite to a chart, `.pptx` to a story, a table to a `sheet` or chart. The original stays as the first revision.

### 4.2 The three kinds

**`page`**: one HTML entry file and its pictures, styles, scripts and fonts as one revision.

- Pages from all three vendors, prototypes, infographics, quizzes, simulations and frozen dashboards. A design canvas is a page with several named screens.
- Any model must be able to *maintain* it, not only replace it: the MCP tool reads the source in parts and edits it by exact replacement against the latest revision.
- Checked on the way in, with a report: outside addresses, calls only the vendor's host answers (for example `claude.use`), browser storage, uncompiled React. In this repository's own 18 AI-made pages, 8 load fonts from Google and 16 carry inline script.
- A still picture is made on save, for thumbnails, search results, PDF and stories.

**`file`**: one file kept as it is. Preview for PDF, text, code with colouring, CSV, audio and MP4; a card with a download for the rest. It gives families 8, 9, 14 and 15 a home at once.

**`sheet`**: columns with types, rows, and the formulas the chart format already has. Its reason to exist is reuse: one table feeding a chart, a document table and a story. Until it exists, `.xlsx` and CSV live as `file`.

### 4.3 Intake

1. **Upload links.** The session asks for a short-lived, single-use link and sends the file by plain HTTP. Without it a page travels through the model's output: the median page here is 98 KB, by rule of thumb 25,000 to 30,000 tokens, and 5 of 18 are over 200 KB. One is 3.2 MB, above today's 2 MB source limit. DG-551 describes this for themes; make it general and build it once.
2. **One entry point.** "Import file" in the app and one MCP tool take anything, name the kind they chose and offer the alternatives.
3. **Origin.** Every import records vendor, product, address and date, so people can see where a piece came from and whether the vendor's copy is now the old one.
4. **Paste.** ChatGPT's code blocks leave by copy, so pasting HTML, SVG, Mermaid or Vega-Lite into the Create window must work.

### 4.4 Back into the chat

MCP Apps lets a server show an interface inside the conversation. With it, an Atlas diagram, chart or page appears drawn in Claude and other supporting clients, and the tool result stays plain text elsewhere. Atlas offers no MCP resources today (`server/managed/mcp/protocol.mjs` answers an empty list). This makes Atlas visible where people work; it does not widen coverage, so it comes after the kinds.

## 5. Can such a page run safely? Browser probe

[The probe](2026-12-17-active-page-probe.mjs) serves a parent page with Atlas's shipped security policy (`server/managed/http.mjs`) and an interactive page that tries to reach out. Chromium, 2026-12-17.

| How the page is shown | Runs? | What it reached |
| --- | --- | --- |
| `srcdoc` in a sandboxed frame | **No.** It inherits Atlas's policy, which blocks inline script | nothing |
| Own route with today's global headers | **No.** Framing refused | nothing |
| Own route, own policy, `X-Frame-Options: DENY` left on | **No.** Framing refused | nothing |
| **Own route with a `sandbox allow-scripts` policy, no network** | **Yes** | Not Atlas's page, cookies, browser storage, API, network, pop-ups or the top window |
| The same, when the frame forgets its `sandbox` attribute | **Yes** | The same nothing: the header alone holds |
| The same, opened directly in a tab | **Yes** | The same nothing |
| The same, when the page redirects its own frame | **Yes** | **An outside `https:` address, taking the page's content along**, because Atlas may frame any `https:` site |
| **The same, inside a thin Atlas shell frame that may frame Atlas only** | **Yes** | Nothing. The redirect is blocked |
| No containment | **Yes** | The Atlas API with the reader's session, and the outside |

So: a route of its own, a sandbox in the **header**, no network, and the shell frame. Opened directly in a tab a page has no shell around it, so "open in a new tab" must open the shell. The sandbox keeps the page in an origin of its own, so Atlas's CSRF and cookie rules stay as they are.

Consequences to accept: files a page needs must be packed into it or handed out by signed address, because the session cookie does not go with requests from a sealed page; browser storage does not work; fonts and libraries from a CDN must be packed on import.

Not proven: Firefox and Safari; a page built to exhaust the reader's processor; real artifacts from each vendor. A phishing-style page inside Atlas is not a technical problem: the "as made" label and the review before publication are the answer.

## 6. Order and draft items

Sizes are judgement, not estimates from a plan. No numbers are allocated.

| Order | Item | Closes | Depends on | Size |
| --- | --- | --- | --- | --- |
| 1 | **Upload links for every kind**: single-use, checked by hash, with origin recorded | Intake | Take out of DG-551 | M |
| 2 | **`page` kind, read and run**: bundle, checks, route, shell frame, still picture, search, comments on the whole page | 11, 16, most of 7 | 1 | L |
| 3 | **`page` editing over MCP and in the app**: read in parts, exact replacement, compare | 11 | 2 | M |
| 4 | **`file` kind** with previews | 8, 9, 14, 15, first half of 13 | 1 | M |
| 5 | **Pages and files inside documents, stories and boards** | Reuse | 2, 4 | M |
| 6 | **Converters**: Mermaid (flowchart, sequence, ER, mind map), Vega-Lite, `.pptx` to story | 2, 3, 4 | none | M each |
| 7 | **Several screens in one page**, shown side by side | 12 | 2 | M |
| 8 | **`sheet` kind**, feeding charts and document tables | 13 | 4 | L |
| 9 | **Atlas assets drawn in the chat** (MCP Apps) | Reach | 2 | M |
| Later | Formulas and code colouring in documents, Word and PowerPoint export, design tokens, board tables | 1, 2, 5, 10 | none | S to M |

After items 1 to 4 nothing a vendor lets you take out has to be refused. Items 1 and 2 alone would house 30 of the owner's 39 artifacts, the 5 canvases among them without the side-by-side view.

Each new kind is one entry in the registry, but also touches the Create window, search, sharing, comments, history and compare, export and backup, the MCP tools and the guide. DG-533 (whiteboards) and DG-554 (charts) are the models to copy.

## 7. Decisions for the owner

| # | Question | Recommendation |
| --- | --- | --- |
| D1 | May Atlas hold pages that do not follow the company theme? `README.md` promises one design across every asset. | Yes, labelled "as made". Refusing them leaves the largest family locked in with the vendors, which is the problem Atlas exists to solve. |
| D2 | Same host with the sealed route, or a second host name for pages? | Same host with the shell frame, so self-hosting stays one address. Leave a setting for a second host for organizations that ask for it. |
| D3 | May a page load from the internet? | No. Pack fonts and libraries on import; report what could not be packed. |
| D4 | Support pages that store shared data, call connected apps or a model? | Not now. Show the page, state what no longer works. `CLAUDE.md` says Atlas calls no model, and shared data would be a product of its own. |
| D5 | Build `sheet` right away? | No. `file` with a table preview first; build `sheet` when people upload tables and want to reuse them. |
| D6 | Audio and video: bytes are database rows today, at most 16 MiB an object, and no other storage adapter exists. | Start with 16 MiB. That holds short clips. Decide on object storage when real files hit the limit. |

## 8. Limits of this research

- OpenAI's release notes could not be read directly, only as a search extract; whether Space has spreadsheets is reported both ways.
- "None found" means no mention in the pages read, not proof of absence. ChatGPT's own video and audio making was not looked into.
- The owner's artifact count covers one Claude account and shows his mix, not that of a company. Presales or finance colleagues may weigh slides and sheets higher.
- Vendor limits and beta labels change monthly. Recheck section 2 before the items are specified.

# Citations

- [Vendor facts S1 to S22](../sources/2026-12-17-vendor-artifact-types.md)
- [Browser probe](2026-12-17-active-page-probe.mjs)
- Atlas: `server/managed/asset-kinds.mjs`, `server/managed/asset-validation.mjs`, `server/managed/file-import-services.mjs`, `server/managed/block-kinds.mjs`, `server/managed/byte-store.mjs`, `server/managed/http.mjs`, `server/managed/story-html.mjs`, `server/managed/mcp/protocol.mjs`, `src/spec/chart-schema.mjs`, `src/managed/document-export/export-actions.ts`, `docs/story-envelope.md`, `docs/managed-mcp.md`, `README.md`
- [DG-40](/Roadmap/DG-40-pptx-export/item.md), [DG-551](/Roadmap/completed/DG-551-design-bulk-upload-bundle/item.md), [DG-533](/Roadmap/completed/DG-533-whiteboard-asset-kind/item.md), [DG-554](/Roadmap/completed/DG-554-chart-asset-kind/item.md)
- [RS-31](/Research/RS-31-outside-pages-that-refuse-embedding/topic.md), [RS-34](/Research/RS-34-user-feedback-solutions/topic.md), [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
