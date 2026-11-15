---
type: "Research Output"
title: "Presentation MCP contract — tools, edit operations, spec_guide text and the authoring skill"
description: "Research output of RS-18: the LLM-facing contract of the Presentation asset — the presentation_* MCP tools with their arguments, results and refusals in the conventions of the document tools, the edit-operation vocabulary, the diagnostic shape, the spec_guide kind presentation text, and the outline of the atlas-presentation authoring skill; brand-agnostic by design (P39, P44)."
tags: ["research", "RS-18", "mcp", "contract", "skill"]
timestamp: "2026-10-24T20:40:00Z"
status: "draft"
---

# Presentation MCP contract

What Claude (or any MCP client) reads and calls. It follows the document tools in
`server/managed/mcp/document-write-tools.mjs` and `document-tools.mjs` argument for argument
(`documentId`, `etag`, `expectedRevisionId`, `text`, `summary`, `reviewBasePublicationId`,
`dryRun`; results `{valid, diagnosticCount, diagnostics, meanings}`), so a client that knows
documents knows presentations. Nothing here names a company or a colour (P44); the template is
data the client reads with `presentation_contract`.

Decisions cited as P-numbers from [the owner interview](../notes/2026-10-24-owner-interview.md);
rules L-xxx from [the template contract §8](2026-10-24-template-contract.md).

## 1. Asset kind and reading

- Kind id `presentation` in the asset-kind registry (concept §1); `workspace_tree`,
  `document_list` and `folder_list` list it with `kind: "presentation"`; `diagram_read`,
  `document_read` and `diagram_write` refuse it with the usual kind refusal naming
  `presentation_read` / `presentation_write`.
- `presentation-template` (hyphen, as the registry, the item and the concept name it) is a second
  kind (the brand template asset); it is read with `presentation_contract`. Until DG-227 settles a
  template write tool, every MCP write tool refuses it ("change it in Atlas"): the brand team edits
  its manifest and layout parts as text in Atlas; approval is a person's act in Atlas.

## 2. Tools

| Tool | Kind | Purpose |
| --- | --- | --- |
| `presentation_contract` | read | The template contract a presentation renders with: tokens (roles and values), type scale, canvas, fixed zones, layouts with slot schemas, primitives with attribute schemas, class vocabulary, icon sets, transitions, animations, kinds with their outlines. The first thing a client reads. |
| `presentation_read` | read | The presentation, its etag, head revision and exact source; optional `flatten: true` returns the source with every embed resolved to text (as `document_read_flattened`). |
| `presentation_create` | write | Create in a folder: from blank, from a kind's outline, from a starter, from a document (one-off draft, P19) or from a given source. |
| `presentation_write` | write | Save a new revision: whole `text` **or** a list of `operations` (P46). Every save validates; errors refuse the save (as documents). |
| `presentation_validate` | read | Check a text or a saved presentation without saving: structural, brand, reference rules (L-0xx, L-1xx, L-3xx). |
| `presentation_render` | read | Render one slide or all slides to PNG server-side (P45) and run the measured rules (L-2xx) on the rendered DOM; returns image references and diagnostics. |
| `presentation_from_document` | write | Shorthand for `presentation_create` with `from: {kind: "document", …}`. |
| `reference_search` | read | Existing tool; gains `kinds: ["presentation"]` and returns slides and sections of presentations as parts (`::slide` directives) (P29). |

Existing tools that apply unchanged: `proposal_submit` / `proposal_get` (approval by a person),
`history_*`, `folder_*`, `deleted_*`, `publication_read`, `published_read`.

### 2.1 `presentation_contract`

```json
{
  "name": "presentation_contract",
  "properties": {
    "documentId": "uuid — the presentation whose template to describe (its pinned or latest version)",
    "template":   "string — a template name instead, e.g. the default of the deployment",
    "version":    "string — a template version instead of the latest publication",
    "sections":   ["tokens","scale","canvas","fixed","layouts","primitives","classes","icons","motion","kinds"]
  },
  "required": [],
  "returns": {
    "template": {"name": "corporate", "version": "1.4.0", "publishedAt": "…", "default": true},
    "canvas": {"width": 1920, "height": 1080},
    "tokens": {"surface": "#FFFFFF", "surface-dark": "#19416C", "accent": "#009845", "…": "…"},
    "scale": {"title": 64, "subtitle": 48, "body": 36, "card-title": 32, "card-body": 28, "…": "…"},
    "surfaces": ["dark", "light"],
    "fixed": [{"zone": "contrail", "x": 345, "y": 0, "w": 1575, "h": 119, "anchor": "right", "flip": true}, {"zone": "logo", "…": "…"}],
    "layouts": [{
      "id": "title-content", "description": "…", "density": ["light","medium","heavy"], "surface": "dark",
      "regions": [{"name": "title", "type": "inline", "required": true, "max": 60, "lines": 2, "mark": "key-phrase"},
                  {"name": "subtitle", "type": "inline", "max": 90},
                  {"name": "content", "type": "blocks", "required": true, "positionable": true, "allow": ["markdown","primitives","embeds","html","box"], "maxBoxes": 8}]
    }],
    "primitives": [{"id": "card", "directive": ":::card", "attributes": {"title": {"type": "string", "max": 40}, "icon": {"type": "icon"}, "tone": {"enum": ["accent-2","accent","contrast","neutral"], "default": "accent-2"}}, "body": {"max": 220, "bullets": 5}, "parent": ["card-row", "columns", "box", "content"]}],
    "embeds": ["diagram","story","element","image","chart","datatable","hero","include","slide","catalog"],
    "classes": {"pattern": "^(t-|u-|ic-|pr-)[a-z0-9-]+$", "issued": ["t-title","t-body","u-ink-accent","u-row","u-gap-3","pr-surface-dark","…"]},
    "icons": {"sets": ["org-generic","org-product"], "count": 612, "search": "catalog_search"},
    "motion": {"transitions": ["none","fade","slide","zoom"], "animations": ["appear","slide-up","grow"]},
    "kinds": [{"id": "customer-pitch", "fields": ["customer"], "outline": ["cover","agenda","section","title-content","…","end"], "keyPhrase": "accent"}]
  }
}
```

Size: the full contract is ~20–40 kB; `sections` lets a client fetch only what it needs. The
contract is cached per template version; the result carries an `etag`.

### 2.2 `presentation_read`

```json
{
  "properties": {
    "documentId": "uuid",
    "revisionId": "uuid — default the head",
    "flatten": "boolean — resolve embeds to text (default false)",
    "slides": "string[] — only these slide ids (source and flatten)"
  },
  "required": ["documentId"],
  "returns": {"document": {"id","title","folderId","kind":"presentation","visibility","headRevisionId","publicationId","template":{"name","version","pinned":false}}, "etag": "…", "revision": {"id","summary","createdAt","text": "…"}, "slides": [{"id":"s-k2m9","index":3,"layout":"title-2-content","title":"…","hidden":false,"steps":3}]}
}
```

`slides` is the slide index every client needs for operations and for `reference_search`
results; it is cheap because the compiler produces it on save.

### 2.3 `presentation_create`

```json
{
  "properties": {
    "folderId": "uuid — a folder the person may edit",
    "title": "string",
    "kind": "string — a kind id from presentation_contract.kinds",
    "template": "string — default the deployment's default template",
    "from": {"oneOf": [
      {"kind": "blank"},
      {"kind": "outline"},
      {"kind": "starter", "starterId": "uuid — a presentation in Public/Templates"},
      {"kind": "document", "documentId": "uuid", "sections": "string[] (optional)"},
      {"kind": "text", "text": "the whole source"}
    ]},
    "fields": {"customer": "…"},
    "dryRun": "boolean"
  },
  "required": ["folderId", "title", "kind"],
  "returns": "the document; presentation_read gives its etag"
}
```

`from: document` builds one slide per top-level section (cover from the front matter, section
slides from `#` headings, `title-content` slides from `##` with the section's figures as embeds,
an `end` slide), once; afterwards the texts are independent and embeds stay live (P19).

### 2.4 `presentation_write`

```json
{
  "properties": {
    "documentId": "uuid",
    "etag": "string — from your latest presentation_read",
    "expectedRevisionId": "uuid — the head your change is based on",
    "text": "string — the whole source (give text OR operations)",
    "operations": "Operation[] — applied in order against the head (give text OR operations)",
    "summary": "string — shown in history",
    "reviewBasePublicationId": "uuid|null — as document_write",
    "render": "boolean — also render changed slides and return their PNGs and measured diagnostics (default false)",
    "dryRun": "boolean"
  },
  "required": ["documentId", "etag", "expectedRevisionId"],
  "returns": {"revision": {"id","summary"}, "etag": "…", "valid": true, "diagnosticCount": 0, "diagnostics": [], "slides": "[…] the slide index after the save", "renders": "[{slideId, imageUrl, width, height}] when render"}
}
```

A save with errors is refused with the diagnostics and nothing is written (as `document_write`);
warnings save and are returned. Fixed chrome cannot be addressed by any operation (L-110).

#### Edit operations (P46)

| `op` | Arguments | Effect |
| --- | --- | --- |
| `slide.insert` | `after: slideId|null`, `layout`, `header?` (attributes), `body?` (Markdown) | new slide with a generated id, returned in `slides` |
| `slide.delete` | `slideId` | removes the slide (comments keep their anchor as "deleted slide") |
| `slide.move` | `slideId`, `after: slideId|null` | reorders |
| `slide.setHeader` | `slideId`, `set: {layout?, transition?, surface?, hidden?, uncounted?, internal?, autoAnimate?, footnote?, artwork?}`, `unset?: string[]` | rewrites header attributes only; `layout` re-assigns regions by name and reports L-003 for orphans |
| `slide.setNotes` | `slideId`, `text` | replaces the `::notes` block |
| `slot.set` | `slideId`, `region`, `body` (Markdown blocks or inline per the region type) | replaces one region's content |
| `slot.append` | `slideId`, `region`, `body` | appends to a `blocks` region |
| `box.set` | `slideId`, `boxId`, `set: {x?, y?, w?, h?, z?, reveal?, only?, animate?}` | geometry/build attributes only (the editor's drag uses the same op) |
| `box.insert` | `slideId`, `region`, `attributes`, `body?` | new positioned box with a generated id |
| `box.delete` | `slideId`, `boxId` | |
| `embed.set` | `slideId`, `embedId`, `set: {mode?, lens?, step?, caption?, override?}` | embed attributes only; `ref` changes go through `embed.replace` |
| `embed.replace` | `slideId`, `embedId`, `directive` (a full directive line, as `reference_search` returns it) | |
| `frontmatter.set` | `set: {title?, customer?, template?, templateVersion?, surface?, defaults?}`, `unset?` | `templateVersion: null` returns to "following latest" |

Each operation is a span-scoped splice on the source keyed by stable ids (contract §7.8); the
result is identical to what the editor would write. Unknown ids fail the whole save with
`invalid-request` and the list of known ids of that slide.

### 2.5 `presentation_validate`

```json
{
  "properties": {"text": "string", "documentId": "uuid — check as a save of this presentation", "folderId": "uuid — check as new in this folder", "template": "string", "version": "string"},
  "required": ["text"],
  "returns": {"valid": false, "diagnosticCount": 3, "diagnostics": [
      {"severity": "error", "code": "L-103", "stage": "brand", "slide": "s-k2m9", "region": "right", "element": null, "range": {"line": 14, "column": 6}, "message": "Literal colour #2D7F1D in custom HTML", "fix": {"description": "use class u-ink-accent", "operations": [{"op": "slot.set", "…": "…"}]}},
      {"severity": "warn", "code": "L-004", "stage": "structure", "slide": "s-k2m9", "region": "right", "message": "feature-list has 6 items, layout allows 5"}
    ], "meanings": {"L-103": "…", "L-004": "…"}, "slides": "[…]"}
}
```

Stages: `structure` (L-0xx), `brand` (L-1xx), `references` (L-3xx); `measured` (L-2xx) only from
`presentation_render`. A `fix` carries operations when a deterministic fix exists, so a client
can apply it with `presentation_write` without composing text. Unfilled `{{placeholders}}` are
listed as information (as documents).

### 2.6 `presentation_render`

```json
{
  "properties": {"documentId": "uuid", "revisionId": "uuid", "text": "string — render an unsaved text instead", "slides": "string[] — default all", "step": "\"first\"|\"last\"|number — build state (default last)", "width": "integer — PNG width, default 960 (max 1920)"},
  "returns": {"renders": [{"slideId": "s-k2m9", "step": "last", "imageUrl": "…/renders/<hash>.png", "width": 960, "height": 540}], "valid": true, "diagnosticCount": 1, "diagnostics": [{"severity": "warn", "code": "L-201", "stage": "measured", "slide": "s-k2m9", "region": "left", "message": "Content overflows the region by 11 px"}], "meanings": {}}
}
```

Renders are produced by the server-side Playwright pass (P45) that also makes the PDF and the
thumbnails, keyed by slide-content hash and template version, so repeated calls are cache hits.
Image URLs are signed and short-lived, like figure exports. An MCP client with image input reads
the PNG; one without reads the measured diagnostics, which are the part that matters (reference
study: measure first, inspect second).

### 2.7 Refusals and limits

- Kind refusals as for documents: a presentation refused by `diagram_write`/`document_write`
  names `presentation_write`; a template asset refused by `presentation_write`.
- Source size limit as documents (`MCP_BODY_BYTES`); at most 200 slides; at most 64 operations
  per write; at most 30 renders per call.
- Rate: `presentation_render` cost 6, `presentation_write` with `render: true` cost 8, others as
  their document counterparts.

## 3. `spec_guide kind presentation`

Served from a `presentation-guide.mjs` like `document-guide.mjs`: pure data, every directive
example checked by the parser in a test. The text, to be kept under ~3,000 tokens:

> **A presentation is Markdown.** Front matter (`kind`, `template`, `title`, the kind's fields),
> then slides separated by `---` on its own line; a slide may start with a header
> `--- {#id layout=… transition=…}`. Read `presentation_contract` first: it lists the layouts
> with their regions and budgets, the primitives with their attributes, the embeds, the class
> vocabulary and the icon sets; nothing outside it renders.
>
> **Fill regions, don't draw.** The first `#` heading is the title (mark the key phrase
> `==like this==`), the first `##` the subtitle; everything else fills the layout's main region,
> or name regions with `::slot{name=left}`. Pick the layout by its description and density; keep
> text inside the budgets (`presentation_validate` tells you when not).
>
> **Primitives before HTML.** `:::card-row{cols=3}` with `:::card{title= icon=}` children,
> `::stat{value= label=}`, `:::feature-list`, `:::quote-panel`, `:::comparison`, `:::badge-list`,
> `::logo-grid`, `:::step-list`, `:::timeline`, `:::columns{ratio=}`, `:::callout`, `::band`.
> Custom HTML is allowed inside content regions with the issued classes only — no `style`, no
> colours, no fonts, no inline SVG; every icon is a catalog id (`icon=org-generic/lightbulb-insights`,
> find ids with `catalog_search`).
>
> **Embeds are live.** `::diagram{ref=… lens=visual mode=figure|live}`, `::story{ref=… step=all
> mode=figure|stepping|expand|live}`, `::element`, `::image`, `:::chart`, `:::datatable`, `::include{ref=…
> section=…}` for a document section, `::slide{ref=… n=…}` for a slide of another presentation.
> Copy the directive exactly as `reference_search` returns it. Embeds show the latest
> publication; a draft blocks approval.
>
> **Position only where allowed.** `:::box{#id x= y= w= h=}` (per cent of the region) in
> positionable regions; never move the header, footer, logo, page number or artwork — they are
> the template's.
>
> **Builds and notes.** `reveal="2-"` keeps space, `only="3"` does not; `{.fragment}` on list
> items; `::notes … ::` with `[click]` markers for the presenter.
>
> **Loop.** `presentation_validate` → fix (apply the returned `fix.operations` when given) →
> `presentation_write` (`render: true`) → read the measured diagnostics and, if you can see
> images, the PNGs → fix overflow by shortening text or choosing a lighter layout, not by
> shrinking type. Stop after two rounds and report what remains.

Followed by one complete worked example (the pilot's first three slides from the template
contract §9) and the directive list with one example each, all parser-checked.

## 4. The `atlas-presentation` authoring skill (outline)

A deployment-level skill like `atlas-illustration` and `atlas-diagram`; brand-agnostic text that
reads the contract at run time (P44). Sections:

1. **Start**: ask what the presentation is for (kind), for whom, how long; read
   `presentation_contract` (`sections: ["layouts","primitives","kinds"]`); read the source
   assets flattened (`document_read_flattened`, `diagram_read`) before writing a slide.
2. **Outline first**: one line per slide with layout and the embed it carries; agree it, then
   write (PPTAgent: outline removal costs coherence).
3. **Composition rules that the linter cannot see**: one message per slide; the key phrase is
   the slide's claim; stats need a source in the footnote; cards 2–4, never 5; a story is
   stepped on one slide when the talk walks through it and expanded when each step needs its own
   argument; the `freeform` layout only when no layout fits; light surface for sections that
   contrast with the deck's rhythm.
4. **Density**: pick `light`/`medium`/`heavy` by the audience; customer decks lighter.
5. **Validate → write → render → inspect**, two rounds, report.
6. **Never**: literal colours, inline styles, hand-drawn SVG, text in images, moving fixed
   chrome, changing the template, leaving `{{placeholders}}`.
7. **Hand-over**: summarise slides, embeds that follow publications, open warnings, and what the
   human should check in Slides view.

The skill ships with the deployment and its wording may mention the deployment's brand only in
an optional "house rules" section that the brand team maintains (P44).

## 5. Acceptance for the implementing agent

1. `presentation_contract` output validates against a JSON Schema kept in `schema/presentation-contract.v1.json`; the schema is part of the managed API contract.
2. Every operation in §2.4 has a fixture: source before, operation, source after (byte-exact), diagnostics.
3. `presentation_validate` on the template contract's §9 example returns `valid: true`; on each linter fixture it returns exactly the expected code.
4. `presentation_write` with `operations` and with `text` yield identical revisions for the same change.
5. `spec_guide kind presentation` examples are parser-checked in a test, as the document guide's are.
6. A Claude session with only the MCP tools and the skill drafts the pilot deck's slides 1–5 from the §9 outline with zero errors after at most two rounds (the owner's fidelity review is separate, P32).

# Citations

- `server/managed/mcp/document-write-tools.mjs`, `document-tools.mjs`, `document-guide.mjs`, `document-flatten-tool.mjs` in the repo — the conventions mirrored here (argument names, result shapes, kind refusals, parser-checked guide examples).
- [Template contract](2026-10-24-template-contract.md) — layouts, primitives, dialect, linter rules the tools expose.
- [Owner interview](../notes/2026-10-24-owner-interview.md) — P19, P22, P29, P32, P39, P44, P45, P46.
- [Reference study](2026-10-24-reference-study.md) and [AI deck generators note](../notes/2026-10-24-ref-ai-deck-generators.md) — Presenton's typed slot contract, PPTAgent's edit operations and bounded retries, PPTC's multi-turn drift.
