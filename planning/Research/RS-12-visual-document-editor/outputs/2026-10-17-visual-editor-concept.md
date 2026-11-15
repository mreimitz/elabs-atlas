---
type: "Research Output"
title: "Visual document editor — concept"
description: "Research output of RS-12: how Atlas documents get a visual editing surface with a shared toolbar (fixed and floating), block structure, a reference picker dialog, a non-destructive media editor for pictures and embedded diagrams, and brand-ui blocks, with Markdown kept as the source of truth; the compared design options, the grammar additions, the acceptance criteria and the delivery order."
tags: ["research", "RS-12"]
timestamp: "2026-10-18T09:43:40Z"
status: "final"
---

# Visual document editor — concept

Status: concept written 2026-10-17 from the owner's request and decisions of the same day
([owner decisions](../notes/2026-10-17-owner-decisions.md)). Every claim about current code
cites a repository file.

## 1. What exists today

- A Markdown document (kind `doc`) is edited as **Monaco source beside a live preview**;
  view mode shows the preview alone
  ([markdown-document-workspace.tsx](../../../../src/managed/markdown-document-workspace.tsx)).
  There is no visual (in-place) editing surface in Atlas.
- The preview is Atlas's safe renderer over the package's mdast parse
  ([documentation-markdown.tsx](../../../../src/documentation/documentation-markdown.tsx)), with
  extensions that draw embeds, attached images, heading ids, guidance, bundle parts and
  document links ([document-embeds-extension.tsx](../../../../src/managed/document-embeds-extension.tsx),
  [document-asset-images-extension.tsx](../../../../src/managed/document-asset-images-extension.tsx)).
- The body grammar (directives, attributes, heading ids, parts) is one pure module shared by
  server and browser ([document-references.mjs](../../../../server/managed/document-references.mjs)).
  Known directives: `diagram`, `story`, `element`, `catalog`, `include`, `internal`, `guidance`,
  `part`; anything else is a warning.
- References are picked through Monaco's suggest widget fed by a flat candidate list
  ([authoring/items.ts](../../../../src/managed/authoring/items.ts),
  [authoring/provider.ts](../../../../src/managed/authoring/provider.ts)): no preview, no
  hierarchy, no dialog.
- Pictures are `![alt](asset:<uuid>)` links to the server's asset store
  ([authoring/images.ts](../../../../src/managed/authoring/images.ts)); a diagram embed is
  `::diagram{ref lens caption height}` drawn as one `<img>` of the figure's SVG
  ([figures/diagram-figure.tsx](../../../../src/managed/figures/diagram-figure.tsx)). Nothing
  crops, resizes or aligns either.
- PDF export paginates with paged.js and already uses CSS `break-*` rules for covers and
  figures ([document-export/print.css](../../../../src/managed/document-export/print.css)).
- `@elabs-ai/components-editor` 6.0.0 ships a Milkdown/ProseMirror visual editor
  (`MarkdownEditor`, `MarkdownWorkspace`) with a slash menu, brand directive views (card,
  callout, metric, timeline), a table toolbar and image paste, but no toolbar for the visual
  pane, no custom directive views, no floating toolbar, no block drag, no page break, no
  columns and no media editing (package source under `node_modules/@elabs-ai/components-editor/src`).
  DG-148 waits on upstream changes there, and the library is read-only from this repository
  ([update-brand-ui.md](../../../../.claude/commands/update-brand-ui.md)).

## 2. The target

One editor experience for documents that an author of a solution design expects from a modern
web rich-text editor, with the same toolbar shell on the diagram page carrying diagram tools:

1. **Two toolbar presentations.** A fixed toolbar above the editing surface, and a floating
   toolbar that appears over a text selection (formatting) or beside a selected block (block
   actions). The author chooses the presentation; both drive the same tool registry.
2. **Formatting and structure.** Headings, bold, italic, strikethrough, inline code, links,
   bullet, numbered and task lists, blockquote, code block, horizontal rule, table, undo and
   redo, and the insert menus for pictures, references, page breaks, column grids and blocks.
3. **Reorganising.** Every block has a handle: drag it to another place, or move it up and
   down with the keyboard.
4. **Page breaks.** A page break is a block; the preview shows it as a labelled rule and the
   PDF breaks the page there.
5. **Column grid.** A grid block with 2 to 4 columns, each column an editable region holding
   any blocks; optional column ratio.
6. **Reference picker dialog.** A dialog with a tree (mine by folder, library, catalog by
   vendor), full-text search, a kind filter, a preview of the selected item, and the embed
   choice (figure with lens, story step or whole story, element card, catalog card, include
   whole or section), inserting the directive at the caret.
7. **Media editor.** For a picture or an embedded diagram: crop (a rectangle over a preview),
   width, alignment, caption and text alternative, stored as attributes and applied in the
   editor, the preview, the published viewer and the PDF. Originals are never changed.
8. **brand-ui blocks.** Hero, charts, data table and more as directives with a form to edit
   them in place.
9. **Diagram page.** The same toolbar shell with a minimal diagram tool set (lens switch,
   layout, add node and edge, story); the full set is a later item (owner decision 2026-10-17).
10. **Paged view.** Besides today's continuous page, the viewer (and the preview) offer a
    paged view that shows the real pages as the PDF will cut them, page breaks included, with
    zoom in and out so several pages sit side by side (owner request 2026-10-17).

## 3. Design options compared

### 3.1 Where the engine lives

| Option | What | Verdict |
| --- | --- | --- |
| A. Upstream first | Build the generic editor in `@elabs-ai/components-editor` 7.x, release, adopt. | Best long-term home; blocks Atlas on a library release cycle and another repository. Deferred: the owner decided to build in Atlas now and lift later. |
| B. Atlas-owned engine (chosen) | `src/document-editor/` on `@milkdown/kit` and `@prosemirror-adapter/react`, the same libraries the package uses, pinned to its versions. The package stays for the Monaco source pane and the mdast parse. | Fastest to a working editor; nothing in `node_modules` is touched; the generic parts can move upstream as one package later. |
| C. Source-first toolbar | A toolbar over Monaco plus overlays on the preview. | No in-place editing, no drag, no crop in place; does not meet the target. Rejected. |

### 3.2 How new constructs are stored

Markdown stays the single source of truth (RS-10 decisions): every new construct is a
directive of the existing grammar, parsed identically by server and browser, and a document
that uses none of them is unchanged byte for byte.

| Construct | Markdown | Notes |
| --- | --- | --- |
| Page break | `::pagebreak` | Leaf, no attributes. |
| Column grid | `:::columns{ratio="1:2"}` … `:::column` … `:::` … `:::` | Container of 2–4 `column` containers; `ratio` optional (`n:m[:o[:p]]`, integers 1–12). |
| Picture figure | `::image{src="asset:<uuid>" alt="…" width="60%" align="center" crop="x,y,w,h" caption="…"}` | Leaf. `src` is `asset:<uuid>` or `ws/<uuid>` (DG-145). A plain `![alt](asset:…)` stays valid and is what the editor writes until the author opens the media editor. |
| Diagram figure | `::diagram{ref lens caption height width align crop}` | Existing leaf, three new optional attributes. `crop` is a fraction rectangle `x,y,w,h` in 0–1 of the drawn figure, so it survives a re-layout of the source. |
| Block | `::block{ref="blk/<uuid>"}` | Leaf. Every built-in block beyond plain Markdown — a chart, a data table, a pricing table, a feature comparison, a hero, a referenced and modified diagram view — is a **document block asset** (§3.8) and the body holds only this reference. |

A block is never written inline in the body (no CSV fence, no attribute soup): one form, one
place to edit it, and the body stays short for people and for LLM sessions. The plain
`::diagram` figure stays inline because it holds no content of its own; the moment an author
modifies it beyond its attributes (an override body, a crop, a styled sub-area meant to be
reused), the media editor turns it into a `diagram-view` block.

Attribute rules follow the grammar: values are written as the grammar reads them, no escapes;
`crop` and `ratio` are validated on parse with a warning diagnostic when malformed, never a
refusal. Unknown attributes keep the existing warning.

### 3.3 Round-trip strategy

The engine owns a ProseMirror schema with one node per Atlas directive (leaf and container)
whose attributes are the directive's attribute list verbatim (an ordered list of
`{key, value, quoted}`), so an untouched directive serialises byte for byte. Heading ids
(`{#id}`) are a heading attribute, written back at the end of the heading. Two tests guard
this: the compatibility corpus of existing documents round-trips with zero diff, and every
toolbar action on a fixture produces exactly the expected Markdown.

The alternative, re-parsing the whole text on every change (the preview's approach), was
rejected for the editor: it loses the caret and selection and cannot express a block drag.

### 3.4 Toolbar shell

One `ToolRegistry` of `ToolSpec { id, group, label, icon, kind: "button" | "menu" | "select",
isActive(ctx), isEnabled(ctx), run(ctx), items? }` with two surfaces: `FixedToolbar` (groups
in a row, overflow into a More menu by measured width) and `FloatingToolbar` (anchored to the
selection or the selected block, positioned with the existing floating-ui that brand-ui's
popovers use). The document page passes the document tool set; the diagram page passes the
diagram tool set over its canvas state. The shell is React and brand-ui only (Button,
Toggle, DropdownMenu, Select, Tooltip), so it lifts upstream unchanged.

### 3.5 Media editor

Non-destructive by rule: the stored picture bytes and the diagram's YAML never change. The
dialog shows the picture or the diagram figure at full size with a crop rectangle (eight
handles, aspect lock, numeric fields), a width slider (percent of the text width, or a
pixel value), alignment (left, centre, right, full width) and the caption and text
alternative. Rendering applies the crop with a clipped container and a scaled image
(`object-fit`/transform) in the editor, the preview, the published viewer and the PDF; the
same function draws all four.

### 3.6 Reference picker dialog

A dialog over the editor, opened by the toolbar, the slash menu and the typed trigger that
today opens the suggest widget. Left: a tree built from the reads the app already has
(`listDocuments` mine grouped by folder, `listLibrary`, the catalog by vendor and pack).
Top: full-text search with the kind filter. Right: a preview — a diagram's figure, a
document's first lines, a catalog entry's card — and the embed form (directive and its
attributes). Insert writes the directive at the caret; the autosave hold the suggest path
uses today ([picker-session.ts](../../../../src/managed/authoring/picker-session.ts)) is not
needed because the dialog commits a complete directive.

### 3.7 Paged view

The PDF export already lays the document out into pages with paged.js
([document-export/paged-layout.ts](../../../../src/managed/document-export/paged-layout.ts),
[print-view.tsx](../../../../src/managed/document-export/print-view.tsx)). The paged view
reuses that layout on screen: the same print stylesheet and page size, the pages drawn as
sheets on a grey desk, a zoom control (fit width, fit page, 25–200 %, pinch and Ctrl+wheel)
and a page counter. At small zoom several pages sit in a grid; at fit-width one page fills the
column. A `::pagebreak` ends a sheet in this view exactly as in the PDF, so what the author
sees is what prints. The continuous view stays the default; the choice sits in the View menu
and is remembered per person. The alternative, a second pagination on the screen renderer,
was rejected: two paginators would disagree.

### 3.8 Document block assets (owner decision D6)

A document owns a folder substructure: **Media** (pictures, DG-157) and **Blocks** (this
concept). A block asset is a small YAML definition of one kind — `chart`, `datatable`,
`comparison`, `pricing`, `hero`, `diagram-view` — stored and versioned with the document's
revisions, with the document's permissions (readers see, writers edit) and, later, Promote to
a reusable library asset as pictures have. Each block has:

- an id and a **deep link** (`#m/doc/<documentId>/block/<blockId>`) that opens it standalone:
  its own form on the left, its live drawing on the right, Save, and Back to the document;
- **MCP tools** (`document_block_list`, `document_block_get`, `document_block_put`) acting as
  the person, validated against the kind's schema, so an LLM session changes one chart's data
  or one comparison's rows without reading the document;
- a **sidebar row** under the document beside Media (DG-153 explorer), so a person finds and
  opens it without the editor.

In the editor the block is drawn live from its asset and edited either in the standalone
page (a link on the block) or in a side form that writes the same asset. The preview, the
viewer and the PDF draw the current asset; an export record (DG-141) pins the asset
revisions it used.

Two storage designs were compared: (a) a `document_blocks` table keyed by document and
block id, versioned by the document revision that last changed it; (b) blocks as rows of the
existing asset store (DG-145) with a `document` scope. (a) is chosen: a block is document
data, revisioned with the document, exported with it, and deleted with it; the asset store
stays for bytes. Promote copies a block into a library asset when the owner wants it reused.

## 4. Acceptance criteria

1. Opening any existing document in Visual mode and saving without a change produces no
   revision (the text is byte-identical); the compatibility corpus round-trips with zero diff.
2. Every tool in §2.2 works from the fixed toolbar, the floating toolbar and the keyboard,
   and writes the documented Markdown.
3. A block can be dragged to a new place and moved with Alt+Arrow; undo restores it.
4. `::pagebreak` renders in the editor and the preview and breaks the page in the PDF.
5. A column grid is inserted, edited inside each column, resized by ratio and removed; the
   preview, the viewer and the PDF lay the columns out the same way (stacked on a phone).
6. The reference picker shows the tree, searches, previews the selection and inserts every
   embed form the grammar knows.
7. The media editor crops, resizes and aligns a picture and a diagram figure; the result is
   identical in the editor, the preview, the viewer and the PDF; the stored bytes are unchanged.
8. Hero, chart, data table, comparison and pricing blocks are inserted, edited in a form and
   drawn in all four surfaces; each is a block asset that opens standalone by its deep link
   and is readable and writable through MCP without the document.
9. The diagram page shows the same toolbar shell with its minimal tool set.
10. The paged view shows the pages the PDF produces (same count, same breaks) and zooms from
    a multi-page grid to one page at fit width; the continuous view is unchanged.
11. Gates: `pnpm check`, the compatibility corpus, the hosted browser proof extended with a
    walk of the visual editor in both themes at 1440 and on the phone.

## 5. Delivery order

| Order | Item | Depends on |
| --- | --- | --- |
| 1 | DG-158 Visual editor engine and toolbar shell | DG-139 (done), DG-145 (done) |
| 2 | DG-159 Block structure: drag and move, page break, column grid | DG-158 |
| 3 | DG-165 Document block assets: folder, deep links and MCP | DG-158, DG-153 |
| 4 | DG-160 Reference picker dialog | DG-158 |
| 5 | DG-161 Media editor for pictures and diagram figures | DG-158, DG-165 |
| 6 | DG-162 brand-ui blocks: hero, chart, data table, comparison, pricing | DG-158, DG-165 |
| 7 | DG-163 Paged view with zoom in viewer and preview | DG-159 |
| 8 | DG-164 Diagram tool set for the toolbar shell | DG-158, the on-canvas editing decision of 2026-10-10 |

DG-148 is superseded by DG-158 (owner decision 2026-10-17); DG-157's upload dialog opens
from the toolbar's picture tool as well as from the slash command.

## 6. Open questions

- Underline, text colour and alignment of text are not Markdown; the editor offers none of
  them (a document stays portable). Confirm or decide a `::style` attribute form later.
- Whether the chart block reads live data from a referenced asset later (RS-10's reference
  concept) or stays inline CSV; inline CSV first.

# Citations

- [markdown-document-workspace.tsx](../../../../src/managed/markdown-document-workspace.tsx),
  [documentation-markdown.tsx](../../../../src/documentation/documentation-markdown.tsx),
  [document-embeds-extension.tsx](../../../../src/managed/document-embeds-extension.tsx),
  [document-asset-images-extension.tsx](../../../../src/managed/document-asset-images-extension.tsx),
  [document-references.mjs](../../../../server/managed/document-references.mjs),
  [authoring/items.ts](../../../../src/managed/authoring/items.ts),
  [authoring/provider.ts](../../../../src/managed/authoring/provider.ts),
  [authoring/images.ts](../../../../src/managed/authoring/images.ts),
  [authoring/picker-session.ts](../../../../src/managed/authoring/picker-session.ts),
  [figures/diagram-figure.tsx](../../../../src/managed/figures/diagram-figure.tsx),
  [document-export/print.css](../../../../src/managed/document-export/print.css),
  [update-brand-ui.md](../../../../.claude/commands/update-brand-ui.md),
  [DG-148](../../../Roadmap/DG-148-document-wysiwyg-editing/item.md),
  [DG-157](../../../Roadmap/completed/DG-157-document-media-and-upload-dialog/item.md),
  [RS-10 concept](../../RS-10-document-asset/outputs/2026-10-14-document-asset-concept.md).
- `@elabs-ai/components-editor` 6.0.0 package source as installed (`markdown-editor/`,
  `markdown-toolbar/`, `markdown-workspace/`); the package is a dependency in
  [package.json](../../../../package.json).
