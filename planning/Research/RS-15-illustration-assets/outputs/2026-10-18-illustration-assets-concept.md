---
type: "Research Output"
title: "Illustration assets — concept and proposed items"
description: "Research output of RS-15: the illustration asset contract (tokens, hairline strokes, named parts, declared hover, no scripts), how it fits the existing SVG upload rules, the design standard, the storage tiers and reuse references, the authoring skill and its parametric kit with 2D and isometric cameras and audits, the hover and story runtime, the free-layout illustration kind, the fixtures, the options compared, and the proposed roadmap items in order."
tags: ["research", "RS-15"]
timestamp: "2026-10-18T15:08:20Z"
status: "draft"
---

# Illustration assets — concept and proposed items

The reference figures and the owner's decisions are in
[the reference note](../notes/2026-10-18-reference-figures.md). The document side (designs,
print styles, blocks, decorations in the catalog) is RS-14; this output covers the figures
and illustrations themselves: what an asset is, where it lives, how it is made so the look is
the same whoever makes it, how it moves, and the diagram kind that composes assets into
figures.

## 1. What exists today

- **SVG uploads are already strictly validated**
  ([asset-validation.mjs](../../../../server/managed/asset-validation.mjs)): one `svg` root,
  an allow-list of elements and attributes, no `script`, `style` element, `foreignObject`,
  `image`, animation elements or `on*` attributes, attribute values without schemes, `url(#id)`
  only, a closed list of value functions (`url`, `rgb`, `rgba`, `hsl`, `hsla`, `matrix`, …),
  unique ids, size and nesting limits. Served with a content security policy that runs and
  loads nothing. Two consequences for this concept: `var(--token)` and `data-*` attributes are
  refused today, and an uploaded SVG is shown through `<img>`
  ([image-view.tsx](../../../../src/document-editor/views/image-view.tsx)), so the page's
  colours cannot reach it and its parts cannot react to hover.
- **Image assets** (DG-145): a stored asset kind `ws/<id>` with revisions, publication,
  Promote and permissions, referenced from documents by `::image{ref=…}`.
- **The catalog** holds vendor icons and node parts; RS-14 adds a `design/` family of
  decorative artwork. Icons: 552 `org-generic` line icons
  (public/icons/org-generic (in the source repository)), the same drawing style
  as the whitepaper figures.
- **Hairline design**: Atlas's chrome uses hairline rules and crop marks
  ([index.css](../../../../src/index.css), `--hairline-weight`, `--hairline-ink-strong`); the
  canvas has `atlas-clean` and `org-marketecture` style profiles
  ([src/style/profiles](../../../../src/style/profiles)).
- **Stories** target nodes, tiles, arrows and messages by id in every kind
  ([src/story](../../../../src/story)); a story step can emphasise an element.
- **Marketecture** has regions (band, column, row, grid, stack, hub), tiles with catalog
  icons, captions, badges and arrows, laid out by the lane-grid family; no free positions.
- **Atlas calls no model**: anything an LLM draws is drawn in the author's own session and
  arrives through MCP or the upload route.

## 2. The asset contract

An illustration asset is one SVG file written to a contract Atlas can validate, style,
animate and reuse:

| Rule | Why |
| --- | --- |
| Colours only through tokens: `--ink`, `--ink-faint`, `--paper`, `--wash`, `--accent`, `--accent-2` | Atlas supplies the organization palette and the theme; one file is right on white, on a dark band, in both app themes and in print |
| Strokes `1` (hairline) or `1.5` (emphasis), `vector-effect="non-scaling-stroke"` | the hairline stays a hairline at every size, as the crop marks do |
| Every part is a `g` with `data-part="<id>"` and `data-role="slab\|prop\|label\|connector\|group"` | hover, stories, properties and the audit all address parts |
| Hover declared per part: `data-hover="lift\|tint\|glow\|float\|none"`; optional `data-axis` for the lift direction in isometric | motion is data; Atlas plays it; nothing in the file runs |
| Slots declared: `data-slot="label\|icon\|accent"` on the parts a reference may override | "reusable to a certain degree": a document sets a label, an icon or the accent, nothing else |
| `<metadata>` (or a sidecar YAML in the catalog): `projection: 2d\|iso`, `family`, `parts`, `slots`, `hover`, `anchor`, `bleed`, `source` | the catalog page, the picker and MCP search read it without parsing the drawing |
| No `script`, `style` element, external reference, raster, animation element; the existing upload rules in full | security; the validator extends the existing one, it never relaxes it |
| Size cap (proposal: 256 KiB) and element cap | a figure is composed, not traced |

Validator: the existing tokenizer plus an allow-list extension (`data-part`, `data-role`,
`data-hover`, `data-axis`, `data-slot`; `var(--…)` with the token names above and nothing
else; `class` from a fixed list). An asset that passes is **drawn inline** (sanitised DOM,
never `innerHTML` of the raw upload) so tokens and hover work; an SVG that is a plain picture
keeps the `<img>` path. Tokens resolve from the style profile and the theme; print resolves
them to the design's print palette.

## 3. The design standard

A short contract document, `docs/illustration-standard.md`, cited by the skill, the
validator and the reviewers: ink and paper, when the accent is allowed (one subject per
figure; green first, teal second, navy for bands), the two stroke weights, corner radius,
the 2D grid, the isometric camera (true isometric, 30°; stacks explode along the vertical
axis; slabs have a fixed thickness), dotted-surface texture, label typography (the body font,
no bold except the subject), what a label leader looks like, no gradients, no shadows except
the slab's one-step drop, and the hover vocabulary. Written once, versioned, and the fixtures
of §8 are its pictures.

## 4. Storage and reuse

Two tiers, both existing models:

| Tier | Model | For |
| --- | --- | --- |
| Brand library | the catalog `design/` family of RS-14 (`catalog/design.yaml`, files under `public/icons/design/`), git-versioned and curated | slabs, props, decorations, icon-like spot illustrations shared by every tenant |
| Custom illustrations | Image assets (`ws/<id>`): revisions, publication, Promote to a library folder, permissions follow the folder | a figure drawn for one customer or one document |

Both are validated by the contract on the way in (the catalog by `pnpm lint`-time checks, the
asset by the upload route). Reuse references:

- documents: `::image{ref=… label="…" accent="teal" highlight="layer-3"}` (the existing
  directive gains the slot attributes);
- diagrams: `art: design/<slug>` or `art: ws/<id>` on a marketecture tile and an
  architecture node (drawn instead of the icon, same supply precedence as `icon`);
- the illustration kind: a placed element referencing an asset (§7).

Option compared: catalog only (no custom uploads). Rejected: a customer-specific figure
would have to go through git; the Image asset path already exists and keeps the permission
and publication story.

## 5. The authoring skill and its kit

The skill `atlas-illustration` runs in the author's LLM session (Claude Code, the Atlas MCP
server connected). Consistency comes from two things, not from prose:

1. **A parametric kit** the skill composes from (`kit/`, plain Node, no dependencies):
   - cameras: `flat` (orthographic 2D) and `iso` (true isometric, 30°), `fit(points, width,
     height)`;
   - primitives in both cameras: `slab`, `stack` (exploded by `gap`), `card`, `screen`,
     `cube`, `cylinder`, `disc stack`, `pipe`/`connector` (orthogonal, with arrowheads,
     double and dotted variants), `leader` (a label line ending on a dot), `dotted surface`,
     `hexagon`, `ring` (segments), `badge` (circled letter), `icon` (a `org-generic` icon
     placed flat or sheared onto a slab face);
   - a depth sort for the isometric painter, and an outline renderer that writes the contract
     (tokens, two stroke weights, parts, slots, hover);
   - audits: overlaps and clearances, loose line ends ("every line ends on a stroke, a dot or
     an outline"), stroke weights and tokens, size; headless-Chromium captures in both themes
     at desktop and phone width for the author to look at before uploading.
2. **The workflow in SKILL.md**: read the standard; write the parts list (5 to 30 parts; a
   figure is direct, never a metaphor); compose from primitives, freehand only for a prop the
   kit cannot make; run the audits to zero; capture and inspect both themes; upload through
   MCP (`asset_put` with the contract check) or file it in the catalog; record the asset's
   metadata.

A published isometric drawing skill with a parametric kit, depth-sorted painting, audits and
captures was looked at as the baseline for this method (reference note). Its drawing style
(solid parts in four tones), its concept (invent a machine for an idea, 40 to 150 parts,
hours per figure), its card framing, WebGL and 3D modes are not wanted. The kit here is
written fresh to the Atlas contract; if any file of that project is ever copied rather than
rewritten, its MIT notice travels with the copy.

Option compared: prose-only skill (a style guide the model follows). Rejected: the look
would vary with the model and the session; the whitepaper figures and the isometric
references are reproducible from primitives, and the audits make the result checkable.

## 6. Hover and story runtime

Atlas owns the motion; an asset only declares it. In the canvas, the document preview, the
paged view and the published viewer, an inline asset's parts get CSS transitions for the
declared effect: `lift` (translate along the declared axis, 6 px, with the slab's shadow
growing), `tint` (fill to `--wash`, stroke to `--accent`), `glow` (a soft accent halo),
`float` (a slow idle offset, still under `prefers-reduced-motion`). Hover on the whole asset
plays the parts marked `hover`; hover on a part plays that part. A story step that targets an
asset part (`targets: [figure.layer-3]`) plays the same effect and holds it, so the
interactive layer pile is a story over one asset. Print draws the rest state. Keyboard: a
focused asset steps through its parts with the arrow keys and announces the part's label.

## 7. The illustration kind

`diagram: "2"`, `kind: illustration`: a free layout on a sheet, for the figures the owner
wants (flat and isometric) that no derived lens can produce.

- Vocabulary: marketecture's entries (tile, caption, badge, region, arrow, catalog `ref`,
  stories) plus the primitives of §5 as elements (`slab`, `stack`, `hexagon`, `ring`, …),
  placed assets (`art:`), and `projection: flat | iso` at the root.
- Position: every element carries `at`; in `flat` it is `[x, y]` on a 8 px grid, in `iso` it
  is `[col, row, level]` in grid cells, so an LLM writes it without arithmetic and snapping is
  trivial. A stack is one element with `layers:` and `gap`.
- Emphasis: `emphasis: subject` on one element (the accent); `highlight` as a story target.
- What it reuses: the schema and completion machinery, `spec_guide`, stories, publishing, the
  offline viewer, the document `::diagram` embed with RS-14's `frame="card"`.
- Not a derived view: an illustration is drawn by hand or by an LLM, never generated from a
  technical diagram. The Visual lens keeps its job (grouping a technical diagram) and gets the
  whitepaper style profile so a technical figure in the same document looks consistent.

Option compared: extend marketecture with manual positions. Rejected: marketecture's point is
that it lays itself out; free positions would fight its roles and sheets, and the isometric
projection does not fit the lane grid at all.

## 8. Fixtures

Acceptance is a set of figures reproduced from the references, each a fixture in the repo
and a page in the hosted walk:

- flat: the five whitepaper figures (fragmented, centralized, federated, anatomy, RAG);
- isometric: the five-layer interactive pile, the three-slab SaaS diagram (clinic → platform
  → insurer with props), the exploded product stack;
- assets: a slab, a disc stack, a screen card, a cube, a hexagon hub, a ring, one freehand
  prop; each in both themes and in print.

## 9. Proposed items (delivery order)

1. **Illustration asset contract, validator and standard** (§2, §3): the standard document,
   the validator extension of the upload rules, inline drawing of a contract asset with
   tokens, unit tests with accepted and refused files, no visible feature yet beyond an
   uploaded asset drawing with the page's colours.
2. **Authoring skill and kit** (§5): `.claude/skills/atlas-illustration` with the kit (flat
   and iso cameras, the primitives, the renderer, the audits, the captures), SKILL.md, and the
   asset fixtures of §8 produced with it and filed in the catalog `design/` family.
3. **Reuse references** (§4): slot attributes on `::image`, `art:` on tiles and nodes,
   catalog page and MCP search for the `design/` family (shared with RS-14's decoration item;
   one of the two owns the family's catalog plumbing).
4. **Hover and story runtime** (§6): canvas, preview, paged view, viewer; story targets on
   asset parts; keyboard and reduced motion; the walk hovers and steps a story on the layer
   pile.
5. **Illustration kind, flat projection** (§7): vocabulary, positions, schema, completions,
   compiler, drawing, `spec_guide`, the five whitepaper figures as fixtures.
6. **Illustration kind, isometric projection**: the iso camera on the canvas, cells, stacks,
   the three isometric fixtures.
7. DG-164's tool set then adds drag-to-place on the kind.

Items 1 and 2 can run in parallel with RS-14's document items; 3 shares the catalog family
with RS-14's decoration item, so whichever starts first owns the plumbing; 4 waits for 1; 5
and 6 wait for 2 and 4.

## 10. Open decisions for the owner

- Custom illustrations through the normal Image-asset upload (recommended) or the catalog
  only.
- Stroke weights fixed at 1 px and 1.5 px (recommended) or a single hairline.
- Isometric positions as grid cells (recommended) or pixels.

# Citations

- [Reference figures and owner decisions](../notes/2026-10-18-reference-figures.md).
- [RS-14 gap analysis](../../RS-14-document-designs/outputs/2026-10-18-gap-analysis.md) (designs, blocks, the `design/` catalog family, full bleed).
- [asset-validation.mjs](../../../../server/managed/asset-validation.mjs), [image-view.tsx](../../../../src/document-editor/views/image-view.tsx), [index.css](../../../../src/index.css), [src/style/profiles](../../../../src/style/profiles), [src/story](../../../../src/story).
- [docs/dialect-v2.md §8 (marketecture)](../../../../docs/dialect-v2.md), [docs/managed-platform-contract.md](../../../../docs/managed-platform-contract.md).
- [DG-145](../../../Roadmap/completed/DG-145-image-asset/item.md), [DG-162](../../../Roadmap/completed/DG-162-brand-ui-blocks-hero/item.md), [DG-164](../../../Roadmap/DG-164-diagram-tool-set-for/item.md).
