---
type: "Research Output"
title: "Document asset — concept"
description: "Research output of RS-10: how a governed Markdown Document that references and pulls in diagrams, story steps, elements, catalog entries, documents, sections and images fits Atlas's store, reference resolution, rendering, editor, MCP and export, with the shared asset-kind spine the slide deck will reuse, and the delivery order."
tags: ["research", "RS-10"]
timestamp: "2026-11-24T08:22:34Z"
status: "final"
---

# Document asset — concept

Status: concept for owner review, written 2026-10-14 from the owner interview
([D1–D33](../notes/2026-10-14-owner-interview.md)). Nothing here is implemented. Where this text
says "today" it describes the repository at `a5f1351`.

## 0. Summary

A **Document** is a new governed Atlas asset: Markdown with front matter, stored as exact text
revisions like a diagram's YAML, living in the same folders, private copies, proposals,
publications and history. Inside the Markdown, **reference directives** pull in other assets:
a diagram as a static figure, one story step or a whole story as figures with their text, an
element or catalog card, a diagram's documentation, another document or one of its sections
(seamlessly, headings re-levelled), and images. The document always shows each part's **latest
publication** (D7), while every saved revision records the exact versions it was built from, so a
published document is a live page with an **as-approved record** (D8).

Three design choices carry the rest:

1. **One reference-and-embed layer, many thin asset kinds.** References, resolution, access
   filtering, embed rendering and export live in one shared layer; the Document, the coming slide
   deck (D1) and the Image asset (D20) are thin kinds on top. Step zero is replacing today's
   hard-coded three-kind lists with an asset-kind registry.
2. **Follow publications, record pins.** Unlike diagram references today (pinned at save, moved
   only by `component_replace`), document references follow the target's current publication at
   read time. Saves and publications still record pins, so history, compare, restore, exports and
   the as-approved view are exact.
3. **Atlas owns expansion; the elabs editor renders.** Atlas resolves references into an expanded
   document tree (with provenance, placeholders and overrides) on the client, and renders it
   through `MarkdownPreview` extensions. Editing starts as source + live preview (D30); WYSIWYG
   with live blocks follows two upstream changes.

The first usable slice is the presales solution design (D5): document spine, references, figures
and cards, a solution-design template, branded PDF.

## 1. What Atlas has today, and where a Document fits

| Area | Today | Consequence for documents |
| --- | --- | --- |
| Stored entities | One `documents` table; `kind IN ('diagram','component','catalog-entry')`, immutable after create (`server/managed/migrations/001-foundation.sql`). Diagram kinds live in YAML (`kind:` root, `src/spec/dialect/types.ts`). Templates/examples are diagrams whose role comes from the folder slot (`src/managed/library-collections.ts`). | Add kinds `doc` and `image`. The document *kind* (solution design …) lives in front matter, mirroring diagrams. Document templates come free through the Templates slot. |
| Kind lists | Repeated in the `kind` checks (`001`, `004-workflow-read-models.sql`), dependency-target checks (`003-catalog-manifests.sql`, `server/managed/source-selection.mjs`), the content inspector (`server/managed/content-compatibility.mjs`), `src/managed/guards.ts`, the API contract `schema/managed-api.v1.json`, policy rules and the MCP tool array (`server/managed/mcp/tools.mjs`). | Two new kinds now and a deck later: replace the lists with one asset-kind registry first (§12). |
| Revisions | Immutable exact bytes, content hash, diagnostics, review base; etag from `documents.version` (`001`). | Reused unchanged: a document revision is its exact Markdown bytes. |
| References | `ref: ws/<uuid>` / `catalog/<pack>/<entry>`, resolved through **pins recorded per revision** (`revision_dependencies`, `publication_dependencies`); a newer publication repins nobody; `component_replace` moves pins (`docs/dialect-v1.md` §2, `src/managed/hosted-references.ts`, `server/managed/component-services.mjs`). Pins may only target `diagram`/`component` (`003:10`). | Documents need a different *resolution policy* (follow) on the same *pin storage*; widen pin targets to `doc` and `image`. |
| Reverse lookups | None: no index on the pin target; replacements scan writable documents page by page (`component-services.mjs`). | "Used in", notifications and reader marks need a reverse index (§9). |
| Stories | `story.steps[]` with `title`, `targets`, `text`, `duration`, `callouts`; steps have no id (`ArchStoryStep` in `src/spec/dialect/types.ts`); camera fits the union of target bounds (`src/story/resolve-story.ts`, `src/story/frame-math.ts`). | A step figure = the diagram framed to that step's targets. Steps need a stable `id` (D13–D14). |
| Long-form text | Root `documentation:` Markdown on diagrams and catalog entries, at most 100 KB (`src/documentation/document-text.ts`); edited with `MarkdownWorkspace` locked to source mode (`src/documentation/documentation-editor.tsx`); read through Atlas's own safe renderer (`src/documentation/documentation-markdown.tsx`). | A diagram's documentation becomes an includable part. The Document editor grows out of the documentation editor. |
| Rendering | Browser only by decision; the server never runs a browser. Export materialises in the person's browser (`src/io/export.ts`: SVG/PNG). `diagram_render` is a plain layout sketch (`src/layout/layout-sketch.ts`). Viewer snapshots strip private notes (`src/viewer/manifest.ts`). | Figures and PDFs are produced in the browser (§10). |
| MCP | Flat tool array per adapter (`tools.mjs`, `authoring-tools.mjs`, `component-tools.mjs`). | Add a `document_*` tool family on the same services (§11). |
| Prior plans | Nothing logged for a document asset; nearest are the untracked "narrative export" gap (RS-03 G10) and DG-116 (diagram-in-diagram frames). | No conflicting decision to reopen. |

### Place in the Atlas model

```
catalog parts ─┐
components ────┼─► diagrams ──► documents (narrative layer)   ─┐
images ────────┘        │              ▲                       ├─► exports, guest links (later)
                        └── stories ───┘                       │
                                         slide decks (later) ──┘
```

Diagrams stay the source of truth for architecture; documents and decks *tell* it. Every arrow is
a reference resolved by the same layer, governed by the same folder rights and publications.

## 2. The file format

A document is UTF-8 Markdown (CommonMark + GFM) with a YAML front-matter block. Reference
directives use the generic directive syntax the elabs Markdown suite already parses and
round-trips (`::name{…}` leaf, `:::name{…}` container; `remark-directive` in
`@elabs-ai/components-editor/markdown`).

```markdown
---
kind: solution-design
title: Acme — analytics modernisation on Analytics Cloud
customer: Acme Corp
customerLogo: asset:7c1e…          # attached image (D20)
author: the maintainer
version: "1.2"
audience: customer                  # internal | customer
---

# Executive summary {#s-4k2}

Acme moves 140 LegacyView apps …

::diagram{ref="ws/0f3c…" lens=visual caption="Target architecture"}

## How data reaches the tenant {#s-9fa}

::story{ref="ws/0f3c…" step=st-2m1}

:::story{ref="ws/0f3c…" step=st-7q0}
For Acme the gateway runs in their Frankfurt DMZ.     ← local text override (D21)
:::

::element{ref="ws/0f3c…" node=tenant.qca}
::catalog{ref="catalog/<org>/org-answers"}

## Security {#s-1zz}

::include{ref="ws/9ab1…" section=s-7c3}     ← a section of the PM's reference document
::include{ref="ws/0f3c…" part=documentation}

:::internal
Pricing assumptions for the deal team only.               ← dropped from customer output (D22)
:::

![Current landscape](asset:52d0…)
```

### Directives

| Directive | Pulls in | Rendered as |
| --- | --- | --- |
| `::diagram{ref lens? caption? height?}` | A diagram or component (current publication) | Static figure in the chosen lens (technical default, D17), caption, "Open in Atlas" (D16) |
| `::story{ref step?}` | One step, or the whole story when `step` is absent | One step: figure framed to the step's targets with highlight and callouts, then title and text. Whole story: one figure + text per step, as a chapter (D15) |
| `::element{ref node}` | A node, zone or qualified inner id (`tenant.qca`) | Card: icon, title, subtitle, description, docs link, from the resolved element (incl. catalog fallbacks, `docs/dialect-v1.md` §2.2) |
| `::catalog{ref}` | A catalog entry | Product card plus the entry's documentation |
| `::include{ref section? part?}` | A document, one of its sections, or a diagram's `documentation` | Seamless prose; headings re-levelled under the current heading; provenance on hover (D18) |
| `:::internal` | — | Marks content internal-only (D22) |
| Image syntax with target `asset:<id>` (attached) or `ws/<image-id>` (Image asset) | Attached image / governed Image asset | Image with alt and caption |
| Link syntax with target `ws/<id>#<fragment>` | Any asset or fragment | Link with the shared hover card (DG-114's card) |

A container form of any embed directive carries a **local override**: its body replaces the
source's text (step text, element description, caption) while the figure stays live (D21).

### Reference grammar

Hosted references are `ws/<document uuid>` exactly as diagrams write them today
(`src/managed/hosted-references.ts`); catalog references are unchanged. Fragments are carried as
directive attributes (`step`, `node`, `section`, `part`) and, in links, as `#step:st-2m1`,
`#node:tenant.qca`, `#section:s-7c3`, `#documentation`, and for a part of a multi-part research
bundle (§13) `#part:notes/x`, combinable as `#part:notes/x/section:s-7c3`. The reference itself
never grows a path: anything after the UUID is an attribute or a fragment. Editors never type UUIDs: pickers insert
them and the source pane shows the resolved title inline (§8).

## 3. Stable ids (D13, D14)

| What | Id carrier | Written by |
| --- | --- | --- |
| Story step | New optional `id:` key on `story.steps[]` (pattern `st-[a-z0-9]{3,8}`), a dialect change | The editor's write-back on save when a step lacks one; MCP writes likewise. Existing diagrams get ids lazily on their next save; a reference to an id-less step is refused with a fix-it ("save the diagram once to give its steps ids"). |
| Document heading | `{#s-xxx}` heading attribute | The document editor on save, for every heading, levels 1–6. |
| Elements | Existing authored node/zone ids | Already stable; renaming an id is a deliberate edit and breaks references with a positioned diagnostic. |

The elabs Markdown parser derives heading ids by slugging text (`src/lib/markdown/slugify.ts` in
the package) and does not read `{#id}` attributes; Atlas strips and applies them in its own remark
step until the package supports heading attributes (upstream ask U3, §8).

## 4. Resolution and freshness

### 4.1 Read time: follow the current publication (D7)

For each reference the resolver asks the server for the target's **current publication** and
renders that revision. Drafts of other people are never shown. The author's own unpublished items
render while editing, marked "draft — readers will not see this", and approval refuses the
document until every referenced item is published (D11), the same rule as approving a diagram
with a pin to an unpublished draft today (`docs/managed-server.md`).

### 4.2 Save time: record pins

Every save records, per reference, the publication it resolved to — the existing
`revision_dependencies` rows, with `kind` widened to `doc`/`image`. A published target is recorded
with publication authority. An author's own unpublished target (§4.1) is recorded as an exact
draft revision pin with no publication authority (the existing
`source_publication_id IS NULL` form), so history stays exact; approval refuses while any pin
lacks publication authority (D11). That gives four things for free:

- **As-approved view (D8):** a document publication renders from its sealed pins
  (`publication_dependencies`), showing exactly what the approver saw. The normal view is live;
  a banner on the published page says "N parts updated since approval", linking to the
  as-approved view and to each part's own history compare.
- **History, compare and restore** stay exact (N12's "historical publications pin references").
- **Withdrawn parts (D10):** when a target is trashed or loses its publication, the resolver falls
  back to the last pinned publication and draws it with a "withdrawn" marker; the owner is
  notified. Access rules still apply to the fallback.
- **Exports** record the pins they rendered (§10).

### 4.3 Access (D9)

Resolution runs through the server's existing folder checks for the *reader*, not the author. A
part the reader cannot see returns only `{status: "restricted"}`: no title, owner or size. The
placeholder never reveals what is missing. A document therefore never widens access to its parts,
and a copy (D12) keeps live references, so a revoked right removes the part from every copy too.

### 4.4 Limits

Transclusion depth 3 (the elabs preview's own cap); cycles reported as positioned errors and drawn
as a placeholder; at most 60 embeds and 2 MB of resolved Markdown per document; one diagram
rendered once per (revision, lens, step) and reused. The server-side render closure
(`server/managed/snapshot-assembly.mjs`) is extended with a document closure under the same
budget style.

### 4.5 Why not reuse diagram pins as-is

| Option | Pros | Cons |
| --- | --- | --- |
| A — Follow publications at read, record pins at save (recommended, matches D7/D8) | Documents stay current without author action; history and as-approved stay exact; drafts never leak | Two views of a publication (live and as approved) to explain in the UI |
| B — Pin at save like diagrams, update with an explicit replace | One rule across Atlas | Contradicts D7; every PM publish would require every presales to update every document |

## 5. Embed rendering

All rendering happens in the browser on Atlas's existing renderer (no server rendering).

- **Static figures.** The figure is the same canvas the diagram page draws, mounted non-interactive,
  laid out off-screen, and serialised to SVG through the export path (`src/io/export.ts`
  `pictureOfCanvas` / `svgBlob`). Figures render lazily as they near the viewport and are cached per
  (revision, lens, step). A step figure applies the story's camera fit (`frame-math.ts`) as a
  crop, keeps the step's highlight and callouts, and dims the rest. Clicking a figure opens the
  diagram (`#m/doc/<id>&step=n&lens=…`).
- **Cards.** Element and catalog cards reuse the shared hover/detail card planned in DG-114.
- **Seamless includes.** Atlas expands includes itself rather than through the preview's
  `![[…]]` transclusion: it parses the target, cuts the section, re-levels headings, rewrites the
  target's own relative references, and inserts the nodes tagged with provenance. Hover shows
  source title, owner, publication number and "Open"; printing drops the hover.
- **Overrides.** A local override is shown; when the source text changes after the override was
  written (hash recorded in the override's pin), the editor flags "source changed since your
  override" with a diff.
- **Internal marks (D22).** `:::internal` blocks, embeds with `internal=true`, and diagram
  elements carrying a new `audience: internal` key are drawn with an internal badge for internal
  readers and removed from customer output. For diagram elements removal means omission, not
  redaction: the element, its incident flows and any zone left empty are dropped before layout and
  the figure is laid out again, so neither its existence, position nor topology shows; a story step
  whose targets are all internal is dropped from customer output (PDF with `audience: customer`, flattened Markdown,
  later guest links). This extends the viewer's existing private-note stripping
  (`src/viewer/manifest.ts`).

## 6. Images (D20)

- **Attached image (default).** Upload or paste stores the bytes in object storage
  (`asset_objects`) and links them to the document's revision (`revision_assets`), referenced as
  `asset:<id>`. Size and type are validated server-side (N5).
- **Promote to Image asset.** One action creates a governed `image` document (small descriptor:
  title, alt, caption, credit, asset hash) in a library folder of the person's choosing; the
  document's reference becomes `ws/<image-id>`. Image assets follow publications like any other
  part and show "Used in". They are not catalog entries: the catalog stays the architecture
  vocabulary (icons, parts).

## 7. Kinds, front matter and templates (D26–D29)

Kinds ship with Atlas (D29). Each kind defines suggested sections with guidance, required front
matter, and an export style. Missing sections never block publishing (D28); missing required front
matter is a validation error on the document, like a diagram's schema diagnostics.

| Kind | Required front matter | Suggested sections | Export style |
| --- | --- | --- | --- |
| `solution-design` | `title`, `customer`, `audience` | Executive summary, Current landscape, Target architecture, Data flows, Security and governance, Delivery approach, Next steps | Customer cover with logo, TOC, page numbers |
| `reference-architecture` | `title`, `product` | Overview, Components, Deployment options, Data flows, Security, Limits, Related | Internal reference style |
| `product-description` | `title`, `product`, `audience` | What it is, Who it is for, Capabilities, How it fits, Requirements | Customer brochure style |
| `research` | OKF fields (`type`, `title`, `description`, `tags`, `status`) | Objective, Why now, Scope in/out, Deliverable, Success criteria (topic part) | Internal report style |

**Templates** are ordinary documents in Public/Templates (existing governance, folder owners
maintain them). Creating from one copies its text and embeds and turns `{{customer}}`-style
placeholders into fields: the editor lists unfilled placeholders, guidance text written as
`:::guidance` disappears from output once its section has content, and no link to the template
remains (D29). Anyone can draft a template in Personal and propose it to Public/Templates.

The create dialog (`src/home/create-dialog.tsx`, hosted wrapper
`src/managed/managed-create-dialog.tsx`) gains an asset step before kinds: Diagram · Document
(later Slide deck). Choosing Document shows the four kinds with illustrations and the templates
for that kind, then name and description, as the owner asked for diagram kinds.

## 8. Editor (D30)

**Now:** a document page with the Markdown source on the left and the expanded live preview on
the right, built from `@elabs-ai/components-editor/markdown`:

- `MarkdownWorkspace` in `source` mode, as the documentation editor uses it today, with Atlas
  **slash commands** (Insert diagram, Story step, Whole story, Element, Catalog entry, Section of a
  document, Diagram documentation, Image, Internal block) and an **`@` / `[[` completion
  provider** that searches what the person can read and inserts the directive with the resolved
  UUID. Both are public extension points in 6.0.0 (`SlashCommand`, `EditorCompletionProvider`).
- `MarkdownPreview` with `extensions.directives` rendering Atlas's embeds and `headingActions` for
  "copy link to section". The outline rail comes from `DocumentOutline`.
- An **embed inspector**: selecting a directive in the source shows its resolved target, lens,
  step picker with thumbnails, override state and "Open source".
- Inline decorations in the source show each reference's title next to its UUID.

This replaces Atlas's own `documentation-markdown.tsx` renderer for documents only after a
sanitisation review: the preview's sanitize schema must not admit raw HTML from document text
(N5).

**Upstream asks to elabs-components** (separate repository, not built here):

- **U1** — a public way to register custom node views in `MarkdownEditor` (e.g.
  `directiveViews: Record<name, Component>`); today unknown directives render an "unknown block"
  chip (`src/markdown-editor/directive-views.tsx` in the package).
- **U2** — split mode forwards `extensions`, `resolveTransclusion` and `resolveWikilink` to its
  preview (it currently renders a bare preview).
- **U3** — heading attribute ids (`{#id}`) in parse, outline and `scrollToHeading`.

With U1–U3 released, WYSIWYG mode with live embeds becomes a follow-up item.

## 9. Change awareness (D23–D25)

- **Reverse index.** A new `reference_edges` table (source document, source revision, target
  document, fragment, `is_head`/`is_publication`) maintained on save and publication, indexed by
  target. It is backfilled from existing diagram `revision_dependencies` and maintained for
  diagram saves and publications too, so "Used in" is complete from day one; the
  diagram-replacement scan may switch to it later.
- **Used in.** Every asset's detail and the hover card list documents and diagrams (and later decks) that reference it, filtered by what the viewer may see.
- **Owner notifications.** When a referenced part gets a new publication, is withdrawn, or the
  source of a local override changes, each affected document's owner gets an in-app inbox entry
  (default on). Email per change and a daily digest are per-user settings, both off by default
  (D24). Delivery reuses the event stream (DG-124) and the mail service (DG-133).
- **Reader marks.** Atlas stores, per reader and document, the pin set they last viewed; on the
  next visit changed parts carry a subtle "updated" marker and the page offers a "What changed"
  list linking to each part's compare (D25).
- **Node docs to document sections.** A diagram node's `docs:` may hold `ws/<doc>#section:<id>`;
  the node's detail card opens the section in place (D23).

## 10. Export (D31)

Exports are produced in the browser, like diagram exports today.

**Branded PDF.** Two options:

| Option | Pros | Cons |
| --- | --- | --- |
| A — Paged-media layout in the browser (Paged.js-style polyfill on a print view), then the browser's own "Save as PDF" or a client PDF writer (recommended) | Real page numbers in the TOC, running headers/footers, cover, page breaks per kind style; no server browser; works offline | Adds a paged-media dependency; output varies slightly between browsers (Chrome/Edge as the supported target) |
| B — Plain print CSS and the browser print dialog | No dependency | No TOC page numbers, weak headers/footers, inconsistent pagination |

The solution-design style gives a cover (title, customer, author, date, version, customer logo
next to the organization mark), a generated TOC with page numbers and numbered pages (D31).
`audience: customer` exports drop internal content.

**Flattened Markdown.** Every reference resolved into Markdown: includes inlined, figures as
exported SVG/PNG files beside the `.md` (zip), cards as short Markdown blocks, story steps as
figure + text, restricted parts as a one-line note.

**Export record.** Each export writes a row (the existing `exports` table, extended with format,
audience and the pin set rendered) so "what did customer X receive" is answerable. This is an
audit record, not control: downloads stay ungoverned (PRODUCT.md §3).

## 11. MCP (D32)

Atlas still calls no model; external sessions do the drafting. New tools on the same services:

| Tool | Purpose |
| --- | --- |
| `document_read` | Raw Markdown, etag, revision, publication, and the resolved reference table |
| `document_read_flattened` | The whole document with every reference resolved into text: diagrams as title + kind + summary + elements and flows, story steps as title + text + targets, cards as text, includes inlined; restricted parts omitted with a note |
| `document_create` / `document_write` | Create from scratch or from a template id; write with etag and expected revision; validation diagnostics like `diagram_write` |
| `document_validate` | Front matter, directives, references, ids, placeholders |
| `reference_search` | Find diagrams, story steps, elements, documents, sections, catalog entries and images the person can read, returning insertable directives |
| `template_fields` | List and fill a template's placeholders |

"Draft from diagrams" is then a guided flow in `spec_guide`-style document guidance: read the
chosen diagrams flattened, pick a kind and template, write sections with embeds, validate.

## 12. Asset-kind spine (shared with the slide deck)

Replace the scattered kind lists (§1) with a registry, server and client, keyed by asset kind:

```
AssetKind {
  id: "diagram" | "component" | "catalog-entry" | "doc" | "image" | later "deck"
  mediaType, maxBytes
  inspect(bytes) → { valid, diagnostics, title?, kind? }          // content-compatibility
  references(bytes) → Reference[]                                  // pins + reverse index
  fragments(bytes) → Fragment[]                                    // steps, sections, nodes
  referenceable: boolean, canPublish: boolean
  flatten(bytes, resolved) → Markdown                              // MCP + export
  ui: { page, editor, createCard, icon }                          // client side
}
```

The database keeps a `kind` check but the services and contract derive their behaviour from the
registry. The slide deck later adds one entry and reuses references, embeds, export and MCP.

## 13. OKF research bundles (D33)

| Option | Pros | Cons |
| --- | --- | --- |
| A — One `doc` revision holding several parts (`topic.md`, `notes/*.md`, `outputs/*.md`, `sources/*.md`) with front matter `kind: research`; parts addressable as `ws/<id>` with `part="notes/x"` or `#part:notes/x` (§2) (recommended) | "Reviewed and published as one unit" is the existing single-document proposal; history and compare already per revision | A multi-part content format and a per-part compare view |
| B — A folder of separate documents plus a new multi-document proposal | Each part is a normal document | Multi-document proposals are new platform machinery across policy, review and restore |

Option A's validator applies the OKF rules Atlas's own planning bundle uses (front-matter fields,
`# Citations` in notes and outputs, one topic per bundle). No Git sync (D33).

## 14. Risks and open questions

1. **Live pages surprise approvers.** A publication's live view can differ from what was
   approved. Mitigated by the "updated since approval" banner and as-approved view; confirm the
   banner wording with a pilot user.
2. **Figure fidelity and cost.** Thirty figures mean thirty off-screen layouts. Lazy rendering and
   caching should hold; measure against N4's budgets with a 30-figure document.
3. **Restricted placeholders in exports.** A PDF made by someone missing access to a part prints a
   placeholder. Proposal: warn before exporting a document with restricted parts.
4. **Override drift.** An override can silently go stale in content even when flagged; owners get
   an inbox entry when the source changes.
5. **Heading-id noise.** Auto-written `{#s-xxx}` ids appear in the source; acceptable per D14 but
   the editor should dim them.
6. **Sanitisation.** The preview pipeline must be proven not to admit raw HTML from document text.
7. **Open:** the PDF writer library choice under option A; whether the reverse index also
   replaces the diagram-replacement scan now or later. (Internal diagram elements are omitted and
   the figure relaid out, §5; settled in review of 2026-10-14.)

## 15. Delivery

Allocated 2026-10-14 as DG-136…DG-148, a parallel authoring track in the V2 backlog (D3), in this order. Items
1–6 make up the presales solution-design slice (D5).

1. DG-136 — Asset-kind spine and the Document kind (store, contract, create flow, page, source editor and preview, history/publication reuse).
2. DG-137 — Document references and resolution (directives, follow-publication resolver, pins, access placeholders, withdrawn fallback, budgets, story step and heading ids).
3. DG-138 — Figures and cards (diagram figure, story step and whole story, element and catalog cards, diagram documentation include, overrides, internal marks).
4. DG-139 — Authoring aids (slash commands, pickers, embed inspector, attached images).
5. DG-140 — Document kinds, front matter and templates with placeholders.
6. DG-141 — Branded PDF and flattened Markdown export with export records.
7. DG-142 — Seamless document and section includes with provenance.
8. DG-143 — Used in, owner notifications and reader change marks (reverse index).
9. DG-144 — Document MCP tools and drafting guidance.
10. DG-145 — Image asset (promote attachments).
11. DG-146 — OKF research bundles.
12. DG-147 — Node docs links to document sections.
13. DG-148 — WYSIWYG document editing (after upstream U1–U3).

# Citations

- [Owner interview, 2026-10-14](../notes/2026-10-14-owner-interview.md) (D1–D33).
- Store and kinds: `server/managed/migrations/001-foundation.sql`, `003-catalog-manifests.sql`,
  `004-workflow-read-models.sql`; `server/managed/content-compatibility.mjs`,
  `server/managed/source-selection.mjs`, `src/managed/guards.ts`, `schema/managed-api.v1.json`,
  `src/managed/library-collections.ts`.
- References and pins: [docs/dialect-v1.md](../../../../docs/dialect-v1.md) §2 and Stories,
  [docs/managed-storage.md](../../../../docs/managed-storage.md),
  [docs/managed-platform-contract.md](../../../../docs/managed-platform-contract.md),
  [docs/managed-server.md](../../../../docs/managed-server.md),
  `src/managed/hosted-references.ts`, `server/managed/component-services.mjs`,
  `server/managed/snapshot-assembly.mjs`, `src/spec/compose/resolver.ts`.
- Stories and documentation: `src/spec/dialect/types.ts` (`ArchStoryStep`, `documentation`),
  `src/story/resolve-story.ts`, `src/story/frame-math.ts`, `src/documentation/document-text.ts`,
  `src/documentation/documentation-editor.tsx`, `src/documentation/documentation-markdown.tsx`.
- Rendering and export: `src/io/export.ts`, `src/viewer/manifest.ts`, `src/layout/layout-sketch.ts`.
- MCP: `server/managed/mcp/tools.mjs`, `authoring-tools.mjs`, `component-tools.mjs`.
- Create flow: `src/home/create-dialog.tsx`, `src/managed/managed-create-dialog.tsx`.
- Product policy: [PRODUCT.md](../../../../PRODUCT.md) §3 and §5 (N4, N5, N8, N12).
- Related items: [DG-114](../../../Roadmap/completed/DG-114-reference-parity-connections-cards/item.md),
  [DG-116](../../../Roadmap/completed/DG-116-inline-expansion-other-kinds/item.md),
  [DG-124](../../../Roadmap/completed/DG-124-live-event-feed/item.md),
  [DG-133](../../../Roadmap/completed/DG-133-sharing-email/item.md),
  [DG-129](../../../Roadmap/completed/DG-129-catalog-as-governed-documents/item.md),
  [RS-03 persona gap review](../../RS-03-persona-gap-review/topic.md).
- `@elabs-ai/components-editor` 6.0.0 package source as read from the npm tarball (the
  `./markdown` entry: `MarkdownWorkspace`, `MarkdownPreview` extensions, `SlashCommand`,
  `EditorCompletionProvider`, `directive-views.tsx`, `slugify.ts`, the transclusion depth cap);
  the package is a dependency in [package.json](../../../../package.json).
