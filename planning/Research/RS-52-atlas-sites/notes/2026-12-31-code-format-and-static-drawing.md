---
type: "Research Note"
title: "Atlas Sites: what the code already has, the page format against A2UI 1.0, and the static drawing probe"
description: "First gap-closing round of 31 December 2026. Atlas already ships Document Blocks with their own editor parts, which the Sites spec never mentions; nothing in the app draws the library's surface format yet; that format shares only its name with the A2UI 1.0 standard; and a probe shows a page tree draws to static HTML in milliseconds, but tabs, accordions and collapsibles lose their hidden content without script. Also measures the YAML block form against the tree and HTML, and carries the five owner decisions of that day."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-31T18:09:16Z"
status: "review"
---

# Atlas Sites: what the code already has, the page format against A2UI 1.0, and the static drawing probe

First round of closing the gaps named in the [review](2026-12-31-concept-review.md). Read from the code on main at `a5d21f29a` on 31 December 2026, with the installed library at 6.1.0.

## 1. What the code already has

| Finding | Evidence |
| --- | --- |
| **Atlas already has blocks.** Documents ship Document Blocks (DG-165) of six kinds: chart, data table, comparison, pricing table, diagram view, hero. Each block has revisions, each document revision pins the block revisions it shows, and a block has its own page at `#m/doc/<documentId>/block/<blockId>`. | [contract, "Document Blocks"](../../../../docs/managed-platform-contract.md), [block kinds](../../../../server/managed/block-kinds.mjs), [block page model](../../../../src/managed/block-page-model.ts) |
| **Blocks already have editor parts.** A block handle, a slash menu, an insert dialog, a block panel, a form editor per kind and brand blocks in the document editor. | [block handle](../../../../src/document-editor/block-handle.tsx), [slash menu](../../../../src/document-editor/slash-menu.tsx), [insert dialog](../../../../src/managed/block-insert-dialog.tsx), [block form](../../../../src/managed/block-form.tsx), [brand blocks](../../../../src/document-editor/blocks/brand-blocks.ts) |
| **The Sites documents do not mention them.** The product spec, the RFC and DG-648 define "blocks" as catalog types of the library. The only trace is one sentence in the first strategy memo, which proposes the document web presentation as the page renderer and marks it as an unconfirmed assumption. | [first strategy memo](2026-12-29-fable-synthesis.md) |
| **Nothing in the app draws the surface format.** No file under `src/` or `server/` names `A2uiSurface` or `a2ui`. The format is installed, not used. | search of `src/` and `server/` |
| **Atlas has no drawing on the server.** No file under `src/`, `server/`, `mcp/` or `services/` uses `react-dom/server`. Pictures and PDFs come from the render service (DG-226), which runs a browser. | search; [render service client](../../../../server/managed/render-service-client.mjs) |

What follows: the word "blocks" was confirmed on 29 December without this collision on the table, and Sites as specified would have added a second block system, a second editor and a first server-side renderer next to what documents have.

## 2. The page format against A2UI 1.0

The library calls its format "A2UI surface v1 (brand-ui)". A2UI 1.0 is the standard released on 11 November 2026. They share the name and the idea, not the format.

| | Library surface format (6.1.0) | A2UI 1.0 |
| --- | --- | --- |
| Shape | One document: `{ "a2ui": "1", "title", "root" }` | A stream of messages, one JSON object per line |
| Tree | Nested: a node is `{ type, id, props, on, children }`, text is a plain string child | Flat: a list of components with ids, one of them `root`; `{ id, component: "Text", ... }` |
| Messages | None; the whole surface is validated at once | `createSurface`, `updateComponents`, `updateDataModel`, `deleteSurface`; 1.0 adds `actionResponse` and `callFunction` |
| Version mark | `"a2ui": "1"` | `"version": "v1.0"` in every message |
| Catalog | 71 types in a generated JSON Schema, checked per type | A catalog named by address (`catalogId`); several catalogs may mix on one surface |
| Data | Props hold values; `on` binds events to host actions | A data model per surface with bound paths |
| Reach | Drawn by the library's own React surface | Renderers for React, Angular, Lit, Flutter and SwiftUI; shown in Claude and Gemini through MCP Apps |

What follows:

- A page stored in the library format cannot be shown by an A2UI renderer, and an A2UI message stream cannot be stored as a page, without a converter. None exists.
- For a stored page the nested tree is the better fit: it is one short text that compares line by line, which is what review and history need. A2UI is built for agents answering inside apps.
- The shared name invites the wrong expectation. Either the Sites documents stop calling the page format A2UI, or a converter to A2UI 1.0 is planned so that an Atlas page can appear inside an assistant.

## 3. Static drawing probe

[Probe](evidence/2026-12-31-static-drawing-probe.mjs); run from the repository root with `node planning/Research/RS-52-atlas-sites/notes/evidence/2026-12-31-static-drawing-probe.mjs`. It reads the installed library and writes nothing.

| Check | Result |
| --- | --- |
| Import the surface in plain Node | Refused: the bundles import style sheets (`ERR_UNKNOWN_FILE_EXTENSION`). With style sheets stubbed, as a bundler handles them, the import works |
| Draw a page tree (heading, text, two cards in a grid, a button) to static HTML | Works: 7 ms, 2,342 bytes, real `h1` and `button` elements, no script in the output |
| Tabs without script | Only the open panel is in the HTML; the second panel's text is missing |
| Accordion without script | The question is in the HTML; the answer is missing |
| Collapsible without script | The trigger is in the HTML; the collapsed text is missing |
| Inline style attributes | Written by Checkbox, RadioGroup, Slider and Switch |
| Chart types of the library | Not in the default catalog, and the chart package does not import in plain Node |

What follows:

1. **Static drawing is feasible and fast**, but it needs a build step for the library and a server-side drawing path Atlas does not have. The alternative is to let the render service's browser draw the page and keep its HTML.
2. **The output needs a style sheet.** The HTML carries utility classes that the app's build generates; the app's built sheet is 760 KB. A site export needs its own compiled sheet with only the classes its pages use, plus the resolved tokens.
3. **"Visible without JavaScript" fails for three interactive types.** The acceptance line in DG-648 holds only if launch blocks avoid tabs, accordions and collapsibles, or if those get static forms (all panels shown, or `details` elements), or if a snapshot ships the library's own script.
4. **A strict content security policy** without inline styles would break four form types. They are not launch blocks, so this binds only when forms arrive.
5. **Charts come from Atlas, not from the library**, as the spec already says (embeds by id). The probe confirms the library's chart types are not a shortcut.

## 4. Owner decisions, 2026-12-31

Asked with the findings of section 1, the owner decided:

1. **One block system.** Document Blocks and the blocks of a site are one catalog with one set of editor parts. A hero is the same in a document and on a site.
2. **A new page-builder canvas** is the editor for people: drag and drop, built for layout. Not the document editor reused, and not source with preview first.
3. **Search basics and visitor numbers are in the launch.** Search basics: sitemap, robots rules, social cards, canonical address. Visitor numbers: privacy-friendly page counts for a snapshot. An own domain and several languages stay later.

What these change, as notes and not as decisions:

- "Blocks" keeps its name, and now means one thing. The page contract must say how the six Document Block kinds and the library's catalog types become one catalog, and which side each launch block comes from.
- The canvas is a new editor to design. The owner's standing rules apply to it: reuse what exists (block handle, insert dialog, form editor per kind), icons with tooltips, and a full design mockup before any public proposal.
- Visitor numbers need a privacy position before they are specified: what is counted, where it is kept, and whether a consent notice is needed.

## 5. Keeping the short YAML language

The owner asked on 31 December 2026 how Sites can keep the same cheap YAML definition language, which he sees as a real cost advantage. The Sites spec had dropped it: it stores a page as a nested tree of low-level library types. Document Blocks keep it: a hero is a few YAML keys (`title`, `lead`, `links`) checked by one schema per kind ([block kinds](../../../../server/managed/block-kinds.mjs)).

One small page measured three ways (a heading, a text, two cards, a button; 138 characters of content):

| Form | Characters |
| --- | --- |
| YAML block definitions, written in the style of today's hero block (a sample, not an existing schema) | 272 |
| The library tree as the spec stores it, compact JSON | 638 |
| The static HTML of the probe, without a style sheet | 2,342 |

On this one sample the YAML form is about 2.3 times shorter than the tree and about 8.6 times shorter than HTML. One sample is not a benchmark; rule 7 below turns it into a test.

Proposed rules for the page contract (proposals, except where section 6 records a decision):

1. **YAML is the source; the tree is generated.** A page is a list of YAML block definitions. The server compiles them to the library tree for drawing, as it compiles diagram YAML to a layout. Nobody writes or stores the tree.
2. **Blocks are semantic, not structural.** `hero`, `cards`, `pricing`; never a card inside a grid inside a stack.
3. **No look in the language.** No key for colour, size, spacing or class exists. The brand lock and the cost saving are then the same rule, and the allow list has nothing paintable to refuse.
4. **Defaults carry the rest.** Layout comes from the block kind and the design system.
5. **References, not copies.** A chart, diagram or document section is one `ref` line.
6. **Edits are patches.** An assistant reads an outline first, then one block, and changes one block by path.
7. **A budget under test.** Each block kind's starter definition and the three demo sites have a character budget in the contract fixtures; a change that makes the language longer fails.

One detail to settle with the one block system: today's hero block has `tone` values `light`, `dark` and `teal`. A colour name as a value does not fit rule 3 or the rule that names stay generic.

## 6. Decisions on the page language and on snapshots, 2026-12-31

4. **The stored page is YAML block definitions; the library tree is generated for drawing only.** This rewords the RS-44 decision of 17 December 2026 ("a page is a tree of catalog components"): what RS-44 protects stays (no HTML, style sheet or script; always on theme), the stored form changes. Not chosen: the library tree as the stored form, and YAML with the tree allowed inside as an escape.
5. **A snapshot draws interactive blocks in static forms.** An accordion becomes native `details` elements, tabs show all panels in order. No script on a published site. Not chosen: shipping the library's script, and leaving these blocks out of the launch.

What these change, as notes:

- The question whether the page format keeps the name A2UI is settled for storage: the page format is Atlas YAML. The library's surface is the drawing layer. A converter to A2UI 1.0, to show a page inside an assistant, becomes a later option and no longer touches the contract.
- The RFC to the library changes shape: Sites needs the library to draw block kinds, with static forms for accordion, tabs and collapsible, more than it needs a strict profile of 71 low-level types.
- Rule 1 needs a compiler from block definitions to the tree and one schema per block kind. Both follow the pattern of the block kinds module.

## 7. Open after this round

- How the six Document Block kinds and the launch blocks become one catalog, kind by kind.
- Where static drawing runs: a server-side drawing path with a build step, or the render service's browser.
- The privacy position for visitor numbers.
- The canvas editor concept with its mockup.

# Citations

- Code: [managed platform contract](../../../../docs/managed-platform-contract.md), [block kinds](../../../../server/managed/block-kinds.mjs), [block page model](../../../../src/managed/block-page-model.ts), [render service client](../../../../server/managed/render-service-client.mjs).
- Library, read from `node_modules/@elabs-ai/components-ai` 6.1.0: `schemas/a2ui-surface.v1.schema.json`, `dist/a2ui/`.
- A2UI 1.0, makers' pages read as search extracts on 31 December 2026: <https://a2ui.org/specification/v1.0-a2ui/>, <https://a2ui.org/specification/v1.0-evolution-guide/>, <https://a2ui.org/reference/messages/>, <https://developers.googleblog.com/en/a2ui-1-0-generative-ui>. The two new messages of 1.0 and the flat component shape are from third-party pages: <https://mintlify.wiki/a2ui-project/a2ui/specification/v1-0>, <https://cdn.jsdelivr.net/npm/@ant-design/x-skill@2.9.0/skills/x-card/reference/COMMANDS.md>.
- This topic: [review](2026-12-31-concept-review.md), [market comparison](2026-12-31-governed-composition-market.md), [product spec](../outputs/2026-12-29-sites-prd.md), [first strategy memo](2026-12-29-fable-synthesis.md). [DG-648](/Roadmap/DG-648-atlas-sites/item.md).
