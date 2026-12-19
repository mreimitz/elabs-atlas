---
type: "Research Output"
title: "Design home — concept"
description: "Research output of RS-27, revised for H6 to H10: themes are the brand basics (the shipped code theme as base 1.0.0, stored themes as reviewed overrides plus an Atlas extension for logos, artwork, slide, document, diagram and illustration roles); one Design area with named design owners; draft, review and publish for themes, story designs and document designs (artwork included, replacing DG-178's live edit); every story, document, diagram and illustration reads its theme; the visual design editor; a binding UI and UX quality bar with a high-fidelity prototype gate; migration; options; ten ordered items (DG-320 to DG-329) and the owner's remaining questions."
tags: ["research", "RS-27", "concept"]
timestamp: "2026-12-19T13:51:19Z"
status: "final"
---

# Design home — concept

Decisions are cited as H-numbers from [the owner decisions note](../notes/2026-11-07-owner-decisions.md)
(H1–H10), P-numbers from RS-18. Revised on 2026-11-07 for H6–H10 and the owner's UI and UX quality
requirement (§6): the separate "brand basics" asset of the first draft is replaced by **theme plus
extension**, and diagrams and illustrations read their theme now.

## 1. Problem and owner decisions

Atlas keeps the company look in five places that do not know about each other:

| Concept | Where it lives today | How a change reaches content |
| --- | --- | --- |
| **Application theme** | Code: `pack/<org>/theme/` (`org-light.css`, `org-dark.css`, `org-fonts.css`, `theme.ts`), the 241 brand-ui tokens per scheme, registered in `src/main.tsx` | A release |
| **Story template** (kind `story-template`) | YAML manifest in Public › Templates (`corporate` 1.1.0, `schema/story-template.v1.json`) with its own `tokens` and `fonts` | Semver publication; follow or pin (DG-228) |
| **Artwork** | `catalog/design.yaml`, `public/icons/design/*`, tenant overrides (migrations 035, 050) | Live, administrators, no approval (DG-178) |
| **Document designs** | Code: `src/managed/document-export/designs/` (`plain`, `whitepaper`) | A release |
| **Diagram and illustration looks** | Code: `pack/<org>/style/org-marketecture.yaml` (hex values), `src/illustration/kit/tokens.mjs` and `src/illustration/inline/tokens.ts` (seven tokens, light and dark) | A release |

The brand green, navy and grey are written in four role vocabularies (§3.3), and both document
covers draw a hard-coded `OrgLogo` (`plain.tsx`, `whitepaper.tsx`). A story has no design picker:
`story-starters.ts` takes the first readable template.

The owner set the target (full wording in the note): a **Design** area beside Explorer and Reviews,
readable by everyone (H1); every change a reviewed, versioned draft, artwork included (H2); shared
basics under many designs, an admin default, author choice (H3); a visual editor that edits and adds
layouts (H4), now (H5); self-approval after the impact report (H6); named design owners, optionally per
section (H7); document design settings now, page layout a fixed family (H8); and **themes are the
brand basics** — the application theme plus an Atlas extension, edited under review, new themes
overriding only what differs, read by every story, document, diagram and illustration (H9, H10).

Out of scope: PPTX export, live data on slides, a free drawing tool, MCP write access to designs
(refused by DG-227; reads stay), and any change inside brand-ui (another repository, §9).

## 2. Information architecture

### 2.1 Where the area sits

The Design area is a **fourth curated tree** beside Public and Catalog, built like DG-299's Catalog
area (migration `064-catalog-area.sql`, `src/managed/areas.ts`): a root slot `design-root` ("Design")
with three child slots `design-themes`, `design-stories`, `design-documents`, using the slot checks
migration 064 extended. Artwork is a section of the navigation but is stored inside each theme
(§3.1), so its owners are the theme owners. A "Design" entry sits next to "Reviews" (`NAV_LABELS` in
`src/managed/nav-labels.ts`, `src/managed/navigation.tsx`) with a managed route `{ kind: "managed";
view: "design"; section?; id? }` in `src/routes/use-hash.ts`. The Catalog's Design shelf
(`src/catalog/design-shelf.tsx`) becomes a read-only view with "Open in Design".

Starters stay in Public › Templates and name a design (P31: look, kind and content stay apart).

### 2.2 Screens

| Screen | Content | Design owners also see |
| --- | --- | --- |
| **Overview** | Four cards: Themes (default badge, version, open draft, proposals), Artwork (pieces), Story designs and Document designs (thumbnail, version, theme, "Default", how much content follows) | New draft, Set as default, New theme |
| **Themes** | Per theme: Colours (each role: swatch light and dark, value, inherited or overridden, contrast per surface, "used by"), Fonts, Logos, Artwork, a preview strip (slide, document page, diagram, illustration), Versions | Theme editor (§5) |
| **Artwork** | The default theme's pieces on page and slide thumbnails (family, anchor, tone); a theme switcher shows another theme's overrides | Add, replace, retire, into that theme's draft |
| **Story designs** | Master, Layouts, Colours and fonts (overrides of the theme only), Preview (`src/managed/template-preview.tsx`), Source, Versions | Story design editor, Duplicate design |
| **Document designs** | Family, Cover, Page art, Colours and fonts, Preview (sample document in the Pages view), Source, Versions | Document design editor |
| **Review** | The Reviews page (`src/managed/reviews-view.tsx`); a design proposal shows its diff plus an impact tab (§4.2), extending `template-proposal-review.tsx` | Approve, decline |

### 2.3 Who sees, who edits (H7)

- **Read:** everyone signed in.
- **Design owners:** named by an administrator with the existing Access dialog, as owners or co-owners
  of the Design root (whole area) or of one section (for example a document team on Document designs).
  This reuses `folder-owner` grants and `reviewer(ctx, target)` in `server/managed/policy.mjs`; no new
  role.
- **Everyone else** may propose: a proposal from a non-owner is reviewed by the section's owners.
- **Administrators** keep their authority and set defaults; **authors** pick and switch, never change.

### 2.4 Picking a design, and the defaults

- **Create.** The story chooser (DG-228's starters) and the document create dialog gain a "Design"
  choice preselected to the tenant default, with thumbnails. The flow writes the name into the front
  matter (`template:` for a story, `design:` for a document), so the text stays the truth.
- **Switch later.** Properties › Template (`src/managed/story-template-panel.tsx`) is renamed "Design";
  documents get the same panel (follow or pinned, what changed, Pin, Switch, Compare, Open design).
  A standalone diagram or illustration gets a "Theme" choice in Properties (`theme:` front matter).
- **Defaults.** One default theme, one default story design and one default document design per
  tenant. Content without a name renders with the default and shows the information diagnostic "Uses
  the default design". `story-starters.ts` stops taking the first readable template.

## 3. Data model

### 3.1 Theme = shipped base + stored overrides + extension

A theme has two parts:

- **Base tokens**: the 241 brand-ui tokens (`THEME_TOKEN_NAMES` of `@elabs-ai/components-tokens`
  6.0.0), each with a light and a dark value.
- **Atlas extension**: what brand-ui has no token for, in role groups:
  - `brand`: the role palette (§3.3);
  - `fonts`: brand `display` and `body`;
  - `logos`: `primary` and `inverse`, keys into the artwork set;
  - `artwork`: the set `design/<slug>` resolves in, pictures by content hash, stored as revision
    assets as the `image` kind does (migration `030-image-asset.sql`);
  - `slide`, `document`, `diagram` and `illustration`: consumer roles.

  Every extension role has a **default that references a base token or another role**, defined once
  in code. So a theme that overrides nothing is the application theme, and diagrams and illustrations
  are "derived from the application theme by default" (H9).

Three layers resolve in order:

1. **Shipped base** — the code theme `pack/<org>/theme/` plus the extension defaults, named `base`,
   **version 1.0.0**, read-only, changed only by a release. `theme.ts` gains its version; a build step
   extracts both CSS blocks into a generated, React-free token table (proposed
   `pack/<org>/theme/tokens.generated.json`) so the server, the PDF and the published viewer read values
   without a DOM. A brand-ui upgrade that renames tokens is a base major.
2. **Tenant default theme** — a stored theme (`corporate` after migration) with `extends: base`. Design
   owners edit it under review (H2).
3. **Other themes** (for example `event`) — `extends: corporate`; they write only what differs.

```yaml
theme: event                    # the name content refers to; code names no company (P44)
version: 1.0.0
extends: corporate              # base, or one stored theme that extends base (depth at most 2)
label: Event
tokens:                         # base-token overrides, by scheme
  light: { --primary: "oklch(0.55 0.2 300)" }
  dark:  { --primary: "oklch(0.72 0.16 300)" }
brand:                          # extension roles; a bare value applies to both schemes
  accent: { light: "#7B2D8E", dark: "#B784C6" }
artwork:
  streak-light: { image: sha256:…, family: streak, anchor: right-middle, bleed: true, size: 0.75, tone: light }
```

A stored theme holds **overrides only**, never a copy of 482 values: every unwritten key keeps
following its parent. Validation refuses keys outside `THEME_TOKEN_NAMES` and the extension schema,
the same rule brand-ui's `tokenOverrides` enforces.

**Story design** (`story-template`, label "Story design"): today's manifest plus `theme:` and optional
`theme-version:`; with `theme:` set, `tokens`, `fonts`, `logo` and `artwork` become optional overrides.
**Document design** (new `document-design`, H8): `design`, `version`, `theme`, `family: plain |
whitepaper` (the fixed code layout), `label`, `contents`, overrides, and the cover and page-art zones
(§3.4). Running headers and footers belong to the family.

The kind id `story-template` stays (migration 078 just renamed it; about 150 files cite it). `theme` and
`document-design` follow the `story-template` entry in `server/managed/asset-kinds.mjs`.

### 3.2 How a theme reaches what people see

- **Scoped, never global.** A renderer sets the resolved theme on its **content root** (story stage,
  document page, diagram root, illustration root) as `data-atlas-theme="<name>"` plus inline custom
  properties: overridden base tokens under their brand-ui names, extension roles as
  `--atlas-brand-<group>-<role>` (the existing `--atlas-brand-*` prefix; brand-ui's `--brand-*`
  namespace is left to brand-ui). The CSS module that emits them lives in `src/spec/` and is React free.
- **Light and dark.** Each override carries a light and a dark value (a bare value means both). On
  screen the content root takes the page's scheme; print, PDF and paged views take light, as today
  (`paged-view.tsx` sets `org-light`). A dark band inside a light page keeps its nested `data-theme`.
- **Which theme.** A story or document takes its design's theme. A diagram or illustration **embedded**
  in a story or document takes its host's theme, so a deck stays one look; a standalone one takes its
  own `theme:` or the tenant default. The published viewer embeds the resolved values (N12).
- **The app shell** (navigation, toolbars, dialogs) stays on the shipped base. Recommendation, and Q1:
  the shell's contrast is proven by `scripts/tests/theme-contrast-pairs.test.mjs` and DG-285's surface
  ladder; letting a reviewed theme repaint the shell would make one approval able to break every
  screen's contrast. A theme therefore governs content, not chrome.

### 3.3 The four vocabularies on one role set

The `brand` group carries the P39 role set; each default points at a base token, and the corporate
column is what the migration writes as overrides (values today; "=" means the default already matches).

| `brand` role | Default (base token) | Corporate override | Story template | Whitepaper | Illustration kit | Style profile |
| --- | --- | --- | --- | --- | --- | --- |
| `surface` | `--card` | `#FFFFFF` = | `surface` | page | `paper` | — |
| `surface-alt` | `--surface-muted` | `#F6F7F8` | `surface-alt` | — | `wash` (`#EEF2F1`) | — |
| `surface-dark` | `--chart-5` | `#19416C` | `surface-dark` | `--atlas-brand-navy` | — | `roles.other.fill` (`#1E4E78`) |
| `surface-dark-deep` | `surface-dark` | `#0F2D4F` | `surface-dark-deep` | — | — | `ground.fill` (`#0E2340`) |
| `ink` | `--foreground` | `#545659` | `ink` | body | `ink` | — |
| `ink-strong` | `surface-dark` | `#19416C` | `ink-strong` | navy ink | — | — |
| `ink-inverse` | `--chart-ink-on-dark` | `#FFFFFF` | `ink-inverse` | on brand | — | `typography.text` |
| `muted` | `--muted-foreground` | `#A9B3B6` | `muted` | muted ink | `ink-faint` | `typography.muted` |
| `accent` | `--primary` | `#009845` | `accent` | `--atlas-brand-green` | `accent` | `zones.accents.vendor-cloud` |
| `accent-strong` | `--primary-hover` | `#007A38` | — | — | — | `roles.hero.fill` |
| `accent-2` | `--chart-1` | `#006580` = | `accent-2` | `--atlas-brand-teal` | `accent-2` (`#0A8F8B`) | — |
| `accent-2-ink` | `accent-2` | `#1C758D` | — | `--atlas-brand-teal-ink` | — | — |
| `highlight` | `--chart-2` | `#10CFC9` = | `highlight` | — | — | `pills.fill`, zone accents |
| `contrast` | `--chart-3` | `#93579C` | `contrast` | — | — | `customer-managed` |
| `rule` | `--rule` | — | — | rule | `shade` (`#E3E8E7`) | — |
| `link`, `link-visited` | `--link` | `#19406C`, `#2D3543` | same | link | — | — |

The consumer groups map their own names onto these roles, so each keeps its vocabulary:

- **`slide`**: the template's token names, one to one (the renderer's `--pr-*` stays an alias).
- **`document`**: `heading-2: accent`, `heading-3: ink-strong`, `table-header: accent`, `bullet: accent`,
  `band: surface-dark`; `whitepaper-blocks.css` reads only these variables and its four literal
  declarations are deleted; the dark branch keeps reading base tokens (`--primary`, `--chart-5`).
- **`diagram`**: `ground`, `hero`, `other`, `zone`, `pill`, `pill-ink`, `typography`, `muted` and the
  five zone accents. `org-marketecture.yaml` replaces every hex with `var(--atlas-brand-diagram-…)`
  (the profile format already accepts `var()`, as `atlas-clean.yaml` shows); `followTheme: false` keeps
  its meaning ("dark ground whatever the page").
- **`illustration`**: the kit's seven tokens. `src/illustration/inline/tokens.ts` and `print-tokens.ts`
  read the resolved theme instead of their constants; `tokens.mjs` keeps only geometry (stroke, grid,
  cell), which is craft, not brand. The kit's dark values become the corporate theme's dark overrides.

Where a consumer's value differs from the brand role today (bracketed values), the corporate theme
writes it as an override **in that consumer's group**, so nothing changes visually; a brand owner may
later drop it.

### 3.4 One placement model

A **zone** is one schema definition (`$defs/zone`) shared by the story-design and document-design
schemas: `content` (`{ art }`, `{ logo }` or `{ text }`), `on` (`cover`, `chapter`, `every`,
`layout:<name>`), `rect` (canvas px for a slide at 1920 × 1080, page shares for a document), `anchor`
(nine anchors plus `full`), and `size`, `bleed`, `flip`, `every`, `alternate` as today. Fixed zones
convert one to one; a DG-178 placement converts to `anchor` plus `size`, or `rect` when moved by hand.
Both renderers read zones through one `src/spec/` module, so editor, preview, PDF and viewer agree.

### 3.5 Versions, pins and resolution

All three kinds use the existing semver machinery (`server/managed/story-template.mjs`:
`compareVersions`, `requiredBump`, `checkPublication`; `story-templates.mjs`: `resolveTemplate`),
generalised:

- **Content → design → theme → parent theme → base.** Content names `template:`/`design:` (pins
  `template-version:`/`design-version:`); a design names `theme:` (pins `theme-version:`); a diagram
  may name `theme:`.
- **Rule.** Each link resolves to the pinned version, else the highest readable publication **with
  the same major** as recorded when the referrer was approved. A theme major never reaches a design
  until a design owner publishes a version accepting it; a minor or patch reaches all followers at
  once. Merge is key by key, nearest layer wins; `artwork` merges by slug.
- **Bump on the effective manifest.** `requiredBump` compares resolved manifests, so moving the
  template's tokens into the theme is a patch. A removed artwork slug or role override that changes a
  value is minor, a removed extension role major.
- **As-approved records.** Approval records what it resolved (079's `story_publication_templates`
  stays; new rows record theme publications for stories, documents, diagrams and designs). The
  as-approved view resolves those; only the live view follows. Resolution is cached per publication
  id (publications are immutable).

### 3.6 Schemas and migrations

- New `schema/theme.v1.json` and `schema/document-design.v1.json`; `schema/story-template.v1.json`
  gains optional `theme`, `theme-version`, `$defs/zone` and conditional requirements (additive,
  `schemaVersion` stays `"1"`); the diagram front matter gains optional `theme`; `schema/managed-api.v1.json`
  gains the Design routes.
- Migrations (next free numbers at build time, each additive): **kinds and slots** (`theme`,
  `document-design` in the kind checks of 078; the three slots; the Design root per tenant);
  **defaults and records** (`design_defaults`, append-only per tenant and kind; `content_theme_publications`
  and `document_publication_designs`, sealed like 079's tables; review targets widened for documents,
  diagrams and designs); **freeze DG-178** (after the fold in §7, triggers refuse inserts into
  `hosted_design_art`, `hosted_design_layouts`, `hosted_design_pieces`; rows stay as history, N8).

## 4. Governance

### 4.1 Draft, review, publish (H2, H6, H7)

Themes, story designs and document designs use Atlas's one flow: private draft → immutable proposal →
reviewer approval → publication. The reviewer is an owner of the target section. **Approve is enabled
only once the impact report has loaded** and been opened; a design owner may then approve their own
proposal (H6). `checkPublication` refuses a version without the bump its effective change needs, in
plain words (`refusalSentences`).

**Artwork joins this flow.** Adding, replacing or retiring a piece edits a theme draft. The write
routes under `/api/catalog/design` (`server/managed/routes/catalog.mjs`) and the Edit-mode controls of
`src/managed/design-edit-layer.tsx` stop writing live and answer "Design changes now go through
Design"; read routes stay, answering from the default theme's published artwork. Undo becomes "start a
draft from an earlier version". DG-178's open milestone is delivered by the editors under review; DG-178
is then retired with a note that H2 replaced its live-edit decision of 2026-10-19.

### 4.2 Impact report

Reuse the template proposal review (`server/managed/template-review-services.mjs`,
`template-proposal-review.tsx`, migration 079), widened by kind:

- **Story design:** unchanged (up to five stories, per-slide problems, both versions).
- **Document design:** up to five documents drawn in the Pages view under both versions.
- **Theme:** counts per kind (designs, stories, documents, diagrams, illustrations that would follow),
  then up to three samples per kind side by side in light and dark, and every contrast pair that drops
  below its threshold. A major lists who stays on the old major.
- **Majors** run `templateMigrationReport` and its document counterpart; inbox events worded per kind.

Fan-out is capped (the 500-story cap of `story-templates.mjs`, per kind) and lookups are batched:
one production MCP call already costs about a thousand queries.

## 5. Visual design editor (H4, H8)

### 5.1 Editors

- **Theme editor.** Role list grouped as Brand, Slides, Documents, Diagrams, Illustrations; each role
  shows light and dark swatches, "Inherited from corporate" or "Overridden", a `ColorPicker` and a hex
  field, and "Reset to parent". Each surface/ink pair shows its contrast ratio against 4.5 (3 for
  large text and lines) with a text label. Fonts limited to fonts Atlas ships with confirmed rights
  (N6). Logos from the artwork set. A live preview panel: one slide on each surface, one document
  page, one diagram and one illustration, switchable light/dark. "New theme" copies nothing: it creates
  an empty override set extending the default.
- **Story design editor.** A 1920 × 1080 canvas scaled to the pane. *Master*: fixed zones (logo,
  footer, page number, confidentiality, art) as boxes to drag and resize. *Layouts*: the list (thumbnails
  from `src/story-editor/layout-picker.tsx`); regions to move and resize; "Duplicate layout" adds
  `<name>-copy` after it. *Colours and fonts*: theme values with override per key. *Preview*: every
  layout with sample content (`template-preview.tsx`). *Source*: YAML split beside the preview.
- **Document design editor (H8).** A sample document in the Pages view: family chooser (fixed list),
  colours and fonts as overrides, logo and cover art and page art moved with the retargeted design edit
  layer; running headers and the page layout are not editable (the family's).

### 5.2 Reuse

| Part | From | Change |
| --- | --- | --- |
| Drag, resize, snap, nudge | `src/story-editor/box-layer.tsx`, `snap-lines.tsx`, `region-outlines.tsx` | Extract a frame-agnostic rectangle layer with `onCommit(rect)`; `box-layer.tsx` becomes its adapter, tests unchanged |
| `x y w h` fields | `src/story-editor/geometry-fields.tsx` | Unit-aware (px or page shares) |
| Page art drag | `src/managed/design-edit-layer.tsx` | Writes the draft's zone, not the live log |
| Preview | `src/managed/template-preview.tsx` (sandboxed, no script) | Takes the resolved manifest |
| Exact write-back | `setFlowKeys`, `setEntryKeys` (`src/spec/dialect/write-back.ts`) | None |

### 5.3 Source stays the model

The editor never re-serialises. Each action is one span-scoped splice (DG-225's rule): a drag rewrites
only the changed numbers of one flow mapping (one line; comments, key order and equal values keep
their bytes); a colour rewrites one scalar; an override adds one key line; "Duplicate layout" inserts
one block. Where a splice is impossible it falls back to `setEntryKeys`, else refuses and offers
Source. Every action is one undo step, and the edited span is checked against what was read (DG-286's
snapshot rule) so a concurrent edit is never overwritten. Tests: byte-identical open-and-save on the
corporate template; one changed line per drop; a comment fixture surviving twenty mixed actions.

## 6. UI and UX quality bar (binding, owner 2026-11-07)

The owner requires a flawless, premium UI. These rules are acceptance criteria of every UI item (§10).

- **Components.** Only brand-ui (`@elabs-ai/components-ui`: `Card`, `Tabs`, `ColorPicker`, `Select`,
  `Combobox`, `ToggleGroup`, `Slider`, `Dialog`, `Sheet`, `Tooltip`, `Badge`, `Alert`, `Skeleton`,
  `EmptyState`, `Breadcrumb`, `Kbd`, `ResizablePanelGroup`, `Toaster`) and existing Atlas components
  (`PersonAvatar` wherever a person appears, the source editor, `template-preview.tsx`, the box layer,
  the Reviews page). No hand-rolled control where a component exists; a missing component is a brand-ui
  follow-up (§9), not a local replica. Every item passes `brand-ui audit --strict` and a reuse audit.
- **One visual language.** The area reads as part of Atlas: Explorer's grid and list rhythm, the
  Reviews page's proposal anatomy, the story studio's canvas, rail and inspector. Tinted surfaces for
  depth on the RS-24 surface ladder, never flat white on white; one density; one icon set.
- **Every state designed:** empty (no themes yet, no artwork, no proposals: a sentence plus the one
  action), loading (`Skeleton` in the final shape, no spinners over content), error (what failed, what
  to do, Retry), restricted ("Only design owners can change this", with who they are), conflict (the
  draft changed elsewhere: show both, never overwrite), and read-only (phone, readers, published
  versions: same layout, controls absent rather than disabled).
- **Themes, sizes, input.** Light and dark everywhere (the app's themes, and the preview's own
  scheme switch); a 390 px phone (read-only editors, full reading and review); every action reachable
  by keyboard with visible focus (`--ring`), arrows nudge 1 (Shift 10), Alt + arrows resize, Escape
  cancels; contrast WCAG AA for text, 3:1 for controls and focus; colour never alone (N11).
- **Motion.** brand-ui's gated durations only: `--t-fast` (160 ms) for hover, press, swatch and focus;
  `--t-base` (260 ms) for tabs, popovers and panel swaps; `--t-slow` (380 ms) for sheets and dialogs.
  Easing `--ease-standard` for moves, `--ease-entrance` and `--ease-exit` for appear and leave.
  Dragging follows the pointer with no easing. With reduced motion every transition becomes the
  `--motion-min` floor (brand-ui's motion gate); nothing pulses or loops.
- **Copy.** Plain, short, sentence case, the owner's words ("Theme", "Story design", "Follows latest",
  "Overridden"), never code names (`story-template`, slot ids) or blame; buttons say the outcome
  ("Publish version 1.2"), refusals say why and what to do.
- **Latency budgets (measured).** A colour or font edit repaints the live preview in **under 100 ms**
  (95th percentile, measured from input to the next painted frame on the preview root, in the
  browser test); a drag tracks at 60 fps on the 1920-px canvas; switching a layout or the scheme
  under 150 ms; opening a section's first view under 1 s on the seeded tenant. Preview updates write
  CSS variables on the preview root, never re-render the document; the source splice may follow
  debounced.
- **Prototype gate.** Before any Design UI item builds, a high-fidelity interactive prototype from
  the real components (DG-322) is approved by the owner and the design critic; its screenshot set is
  the reference every later item's screenshots must match.

## 7. Migration of today's assets

No code may name a company or a brand colour (P39, P44); afterwards brand values live only in stored
themes, the release seed and starter content. A unit test scans `src/managed/document-export/`,
`src/managed/blocks/`, the story renderer, `src/style/profiles/` and `src/illustration/inline/` for
colour literals and the company name (the code theme `src/themes/` is the one allowed place).

| Today | Becomes | How |
| --- | --- | --- |
| Code theme `pack/<org>/theme/` | Shipped base `base` 1.0.0 | Version in `theme.ts`, generated token table, extension defaults module |
| (none) | Theme `corporate` 1.0.0, tenant default, `extends: base` | Overrides from the template's tokens and fonts, the whitepaper literals, the illustration palette (light and dark), the marketecture hex values (§3.3), logos, and the **tenant's current** artwork (replacements and retirements kept) |
| `corporate` story template 1.1.0 | Story design `corporate` 1.1.1 in Design › Story designs | Moved (history kept); drops `tokens`, `fonts`, logo and artwork for `theme: corporate`; effective manifest equal, so patch |
| Catalog design section and DG-178 logs | `corporate`'s artwork set | One-time fold per tenant, then freeze; `catalog/design.yaml` stays the fresh-tenant seed |
| `whitepaper`, `plain` (code) | Document designs `whitepaper` 1.0.0 and `plain` 1.0.0 (default), `theme: corporate` | Placements and the tenant's stored layout become zones; `WHITEPAPER_PALETTE` maps to roles; `DOCUMENT_DESIGN_IDS` in `server/managed/document-kinds.mjs` checks published names |
| `OrgLogo` in both covers | The cover's `logo` zone from `logos.primary` | Remove the import from `plain.tsx` and `whitepaper.tsx` |
| Marketecture profile, illustration tokens | Read `--atlas-brand-diagram-*` and `-illustration-*` | Values move to `corporate`; code keeps names and geometry |

Content text does not change. The day-one check is visual parity: the pilot story, the whitepaper
template, a plain document, a marketecture diagram and a kit illustration, each in light and dark,
before and after, pixel-compared in the editor, the Pages view, the PDF and the published viewer.

## 8. Options compared

**8.1 Where brand properties brand-ui lacks live.**
(A, recommended) an Atlas extension inside the theme asset, emitted as `--atlas-brand-*` on content
roots: works now, one versioned asset. (B) Add the roles to brand-ui's token contract: right long term
for generic roles (logos, artwork), but brand-ui is another repository and its 241-token contract
binds every consumer; flagged as follow-up. (C) A separate brand-basics asset (the first draft): two
assets and two resolution chains for one look; H10 rejects it.

**8.2 What a stored theme stores.**
(A, recommended) overrides over its parent: small diffs, review shows exactly what changed, new base
tokens arrive with a release. (B) A full copy of all values: self-contained, but every brand-ui upgrade
needs a migration of every theme and diffs drown in unchanged values.

## 9. Follow-ups in brand-ui (another repository, not planned here)

- A token for a brand **logo per scheme** usable on content roots (today `--brand-logo-*` exist but
  are `initial` in the organization theme); Atlas uses its own extension until then.
- An exported JSON of each theme's resolved values, so Atlas need not parse the CSS at build time.
- If the editors find a missing control (for example a font-family picker with licence notes), it is
  requested from brand-ui, never replicated locally.

## 10. Ordered items

Order: DG-320 first and alone; then DG-321 and DG-322 in parallel; then DG-323; then DG-324 and DG-325;
then DG-326 and DG-329; then DG-327; then DG-328. Every UI item depends on DG-322 (the prototype).

| Item | DG | Title | Depends on | Effort | Owner-gated |
| --- | --- | --- | --- | --- | --- |
| A | [DG-320](../../../Roadmap/completed/DG-320-design-theme-seams/item.md) | Theme and design seams: schemas, kinds, slots, migrations, routes | DG-228 | M | No |
| B | [DG-321](../../../Roadmap/completed/DG-321-theme-resolution-versions/item.md) | Theme resolution, light and dark, versions across content | DG-320, DG-228 | M | No |
| P | [DG-322](../../../Roadmap/completed/DG-322-design-area-prototype/item.md) | Design area high-fidelity prototype | — | M | Yes (owner and design critic approve) |
| C | [DG-323](../../../Roadmap/completed/DG-323-migrate-to-themes/item.md) | Migrate the template, artwork and document designs onto the corporate theme | DG-320, DG-321 | L | Yes (values, parity) |
| D | [DG-324](../../../Roadmap/completed/DG-324-diagrams-illustrations-read-theme/item.md) | Diagrams and illustrations read their theme | DG-321, DG-323 | M | Yes (parity shots) |
| E | [DG-325](../../../Roadmap/completed/DG-325-design-area-screens/item.md) | Design area: navigation, overview and read screens | DG-320, DG-321, DG-322 | M | Yes (design review) |
| F | [DG-326](../../../Roadmap/completed/DG-326-design-review-impact/item.md) | Drafts, review and impact report for themes and designs | DG-321, DG-325, DG-322, DG-228 | M | Yes (design review) |
| G | [DG-327](../../../Roadmap/completed/DG-327-theme-story-design-editor/item.md) | Visual editor I: theme editor and story design master and layouts | DG-325, DG-326, DG-322, DG-225 | L | Yes (design review) |
| H | [DG-328](../../../Roadmap/completed/DG-328-document-design-artwork-editor/item.md) | Visual editor II: document design settings and artwork | DG-323, DG-327, DG-322 | M | Yes (design review) |
| I | [DG-329](../../../Roadmap/completed/DG-329-design-picker-defaults/item.md) | Design and theme picker, defaults, Properties › Design | DG-321, DG-325, DG-322, DG-228 | M | Yes (design review) |

Scope, reuse and acceptance criteria are in each item. Every UI item (P, E, F, G, H, I) carries the
five binding checks of §6: a light, dark and phone screenshot set matching the approved prototype, a
design-critic PASS, a brand-ui reuse audit, an accessibility check (keyboard, focus, contrast) and its
named browser test.

## 11. Open questions for the owner

H6–H10 settled the earlier questions. Two remain; each changes the design.

- **Q1. Does the app shell follow the default theme?** *Recommend:* no. Themes govern content
  (stories, documents, diagrams, illustrations); the shell stays on the shipped base, whose contrast
  is tested once per release. A later item could let the shell take only the default theme's logo. *Owner decision 2026-11-07 (H11): as recommended.*
- **Q2. May an embedded diagram keep its own theme inside a story or document?** *Recommend:* no; it
  takes its host's theme, so a deck and a document read as one look. Its own `theme:` applies when it
  stands alone. *Owner decision 2026-11-07 (H12): as recommended.*

## 12. Risks

- **Parity.** The published viewer must embed resolved theme values; DG-323 and DG-324 pixel-compare
  the four views.
- **Fan-out.** A theme reaches every kind through up to four levels in a query-bound runtime: batch,
  cap and cache by publication id.
- **Base drift.** A brand-ui upgrade changes the base under every theme; `/update-brand-ui` must run
  the parity check and treat a renamed token as a base major.
- **Preview latency.** Previews write CSS variables only; the 100 ms budget is measured, not assumed.
- **Fonts.** N6: only fonts Atlas ships with confirmed rights.
- **Concurrent story work.** DG-327 extracts the rectangle layer after DG-225 settles.
- **DG-178 rule change.** Instant artwork edits end; self-approval (H6) keeps urgent fixes fast.
- **Authors and two levels.** Properties shows one line ("Design corporate 1.4 · Theme corporate 1.2 ·
  following latest"), never a theme pin; editors move rectangles of existing zone kinds only.

# Citations

- [RS-27 topic](../topic.md) and [owner decisions H1–H10](../notes/2026-11-07-owner-decisions.md);
  the owner's UI and UX requirement of 2026-11-07, relayed by the story lead.
- [RS-18 presentation concept](../../RS-18-presentation-asset-governed-slide/outputs/2026-10-24-presentation-concept.md) (P10, P26, P31) and [template contract](../../RS-18-presentation-asset-governed-slide/outputs/2026-10-24-template-contract.md) (canvas units, role tokens P39, fixed zones).
- [RS-14 gap analysis](../../RS-14-document-designs/outputs/2026-10-18-gap-analysis.md): document designs as data.
- Roadmap items: [DG-178](../../../Roadmap/completed/DG-178-editable-design-parts/item.md), [DG-225](../../../Roadmap/completed/DG-225-editors-source-split-and/item.md), [DG-228](../../../Roadmap/completed/DG-228-kinds-starters-template-pin/item.md), [DG-222](../../../Roadmap/completed/DG-222-brand-template-asset-manifest/item.md), [DG-166](../../../Roadmap/completed/DG-166-document-designs-print-styles/item.md), [DG-168](../../../Roadmap/completed/DG-168-design-elements-catalog-artwork/item.md).
- [PRODUCT.md](../../../../PRODUCT.md): principle 3, N6, N8, N11, N12, V1 gate 3.
- Theme code read at base `4539b0951`: [theme.ts](../../../../src/themes/app-theme.ts), org-light.css (in the source repository), org-dark.css (in the source repository), theme README (in the source repository), [main.tsx](../../../../src/main.tsx), theme contrast test (in the source repository); `@elabs-ai/components-tokens` 6.0.0 (`THEME_TOKEN_NAMES`, `defineTheme`, `tokenOverrides`, motion tokens), read in `node_modules`.
- Other code: [asset-kinds.mjs](../../../../server/managed/asset-kinds.mjs), [policy.mjs](../../../../server/managed/policy.mjs), [story-template.mjs](../../../../server/managed/story-template.mjs), [story-templates.mjs](../../../../server/managed/story-templates.mjs), [routes/catalog.mjs](../../../../server/managed/routes/catalog.mjs), [document-kinds.mjs](../../../../server/managed/document-kinds.mjs), migrations [064](../../../../server/managed/migrations/064-catalog-area.sql), [078](../../../../server/managed/migrations/078-story-kinds.sql), [079](../../../../server/managed/migrations/079-template-versions.sql); [whitepaper.tsx](../../../../src/managed/document-export/designs/whitepaper.tsx), [plain.tsx](../../../../src/managed/document-export/designs/plain.tsx), [whitepaper-blocks.css](../../../../src/managed/blocks/whitepaper-blocks.css), [story-starters.ts](../../../../src/managed/story-starters.ts), [story-template-panel.tsx](../../../../src/managed/story-template-panel.tsx), [template-proposal-review.tsx](../../../../src/managed/template-proposal-review.tsx), [design-edit-layer.tsx](../../../../src/managed/design-edit-layer.tsx), [box-layer.tsx](../../../../src/story-editor/box-layer.tsx), [write-back.ts](../../../../src/spec/dialect/write-back.ts), [areas.ts](../../../../src/managed/areas.ts), [illustration kit tokens](../../../../src/illustration/kit/tokens.mjs), [inline illustration tokens](../../../../src/illustration/inline/tokens.ts), style profile (in the source repository), [atlas-clean profile](../../../../src/style/profiles/atlas-clean.yaml), corporate template (in the source repository), [catalog/design.yaml](../../../../catalog/design.yaml).
