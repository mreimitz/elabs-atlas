---
type: "Research Output"
title: "Product page: editorial composition and finished mockup"
description: "A single-page product composition using Atlas components and organization themes, superseding the earlier tabbed card layout for the owner's 31 October design review."
tags: ["research", "RS-22"]
timestamp: "2026-11-01T17:14:15Z"
status: "draft"
---

# Product page: editorial composition and finished mockup

## Design intent and status

A product should read as one coherent publication: identify it, explain it, show it, then connect the reader with its people and related products. The content creates the visual interest. The page supplies a quiet, precise structure.

The owner's 31 October requirements supersede the older **tabs and default-asset cards** proposal in the product-page roadmap and earlier research. This output is the reviewable replacement concept. It does not change the product schema, land the page, restart editing work, or supersede settled catalog/foundation behavior. The old roadmap is intentionally not silently rewritten by this concept task; re-planning it follows design review.

[Open the finished interactive mockup](./product-page-concept.html). Its frame controls are outside the proposed product page and are not product tabs. The four frames are Full · Light, Full · Dark, Sparse, and Phone · 390. All people, prose, diagrams, slide content and usage counts are illustrative. The product icon is Atlas's existing Analytics Cloud artwork, adapted only to semantic theme colors. No real employee information is used.

## Firm requirements represented

| Owner requirement | Exact representation |
| --- | --- |
| One page; no tabs or card grid | A single page flow. No Overview/People/Assets tabs, no dashboard tiles, no boxed default-asset cards. |
| No duplicated assets | Icon appears once in the identity header. The illustration, document and presentation each occupy their natural content position. |
| Documentation rendered directly | Ordinary headings, paragraphs and lists in the wide column, without a card, preview border or internal scroll container. |
| Use every default asset | Icon in header; illustration as a figure; documentation as prose; presentation as an inline slide viewer. |
| Wide main / narrow right facts | One wide content track plus a 264px supporting track, separated by whitespace and one vertical rule. |
| Six sub-products, Show all | Six text rows followed by “Show all (8)” in the sample; expansion adds the remaining two in place. |
| Every person has an avatar | Two fictional managers and three fictional specialists, each with a real design-system initials Avatar and adjacent name. |
| Atlas components and themes only | Actual installed Button, Heading, Text, Avatar, Breadcrumb, Dialog and Input components; current organization light/dark stylesheets and Source Sans 3. No new popup or control framework. |
| Phone is one column | All content then the same facts section; wrapped labels and vertically stacked gallery pictures. No sideways page scrolling. |
| Other product decisions preserved | Home, Explorer, Create menu and assistant lookup order are outside this page study and unchanged. |

## Recommended page anatomy

### 1. Header: identity, not a second dashboard

Above the header, show the parent breadcrumb **Public › Products**, then intermediate folders/products for descendants. The current product's name is the H1; do not repeat it in another breadcrumb line inside the page. Parent paths can collapse intermediate ancestors into the existing breadcrumb overflow on narrow widths. Retain accessible full path navigation. The surrounding Atlas tab/chrome is unchanged and intentionally omitted from this page mockup.

The header has the default product icon, the quiet type label **Product**, and a strong name. The desktop icon is 64px, phone 48px. Use the existing display-large heading role for the H1. The summary follows as lead text across the header's content track. Do not force 1,000 characters into one visual line: “one line” describes the stored plain-text value. Wrap naturally, including long unbroken values, with no horizontal overflow or silent ellipsis. Do not impose a short synopsis that the schema does not provide.

Only **Edit product** and **Copy reference** sit in the header. Edit appears only when permitted. Present belongs to the inline presentation, where the reader can see what will be presented. Owners are not repeated here: product managers and specialists have one home in the right column. Last update is quiet secondary metadata at the top right, omitted from the sparse sample because it supplies only name and summary. Never imply that this date describes every linked asset; production must label product-file versus asset freshness accurately.

These choices are proposals among the owner's open header options. The mockup is not approval to change existing authorization or asset reference syntax. Its Copy action copies an explicitly labeled sample, not a fabricated production reference.

### 2. Illustration: an actual figure

The illustration starts the main column and shares its exact left and right edges with the prose and slide. Preserve the asset's intrinsic aspect ratio and full bounds. No crop-to-fill, giant empty preview box, asset-kind label or repeated icon. A one-line caption and the existing Expand affordance sit immediately below.

Use the existing Atlas figure renderer and lightbox in production. A dense diagram on a phone remains an overview with an explicit expand/zoom path; do not secretly rearrange an authored image or diagram. The sample's vector artwork is illustrative content, not a new UI component or a suggested replacement diagram renderer.

### 3. Documentation: the page's main narrative

Render the default Markdown document directly through Atlas's existing document renderer and sanitization policy. Its headings and prose are the content, not a preview of content elsewhere. Retain authored sections, illustrations, includes and links; do not flatten a rich document into the sample's simple prose.

The mockup uses Overview as a quiet lead-in, then a real document heading. The same-track rule governs all blocks. The product container allocates the main track once; the embedded document must inherit it rather than add a second centered gutter or nested page-width calculation. Honor authored layouts inside that available width. Breakout blocks are bounded to the main track, not allowed to cover the facts column.

Avoid mechanically suppressing a document H1 if it carries unique meaning. An identical document title/cover that merely repeats the product header should be omitted through an explicit embedding presentation option; the standalone document is unchanged. The mockup's documentation deliberately has a distinct heading.

### 4. Presentation: useful inline, ready to present

After the document, a modest separator introduces the presentation title and one primary **Present** action. Display the actual first slide in a stable, intrinsic-ratio viewer, with Previous/Next, current slide number and the deck's total. Selecting a slide changes the inline content; Present starts with the currently selected slide. Do not convert the deck into a generic file card or replace the slide with a slideshow icon.

The sample uses three authored example slides and working previous/next controls. The production page must consume the existing presentation renderer and its keyboard, media, loading and permissions behavior. Preserve the authored slide ratio on phones; the sample's compact slide re-composition illustrates a readable layout, not authorization to rewrite a real deck. The design handoff requires the final viewer to fit the actual slide and expose its existing full-screen path.

### 5. Gallery: images, without asset-management furniture

Show gallery pictures after the deck, with restrained captions and no card outlines or duplicated file metadata. The sample has three pictures in a desktop strip and a vertical stack on phone. Each expands through the existing figure/lightbox pattern. For larger galleries, show the first three with **View all (N)** opening the existing ordered gallery/lightbox; all up to 64 remain accessible without rendering 64 large pictures up front. Preserve authored order and asset captions. This is an explicit proposal for large-gallery presentation.

### 6. Facts column: human context and navigation

Order: **People → Product facts → Sub-products → Used in**. Keep the entire column in the normal page scroll. Do not force a tall sticky sidebar with its own scrollbar.

People use category headings and compact avatar/name rows. Managers precede specialists; custom categories follow stored order and use identical styling. No made-up category icons, ownership badges or role-based access implication. In production, use Atlas PersonAvatar, including profile pictures, initials and consistent person colors. The isolated mockup uses its underlying Avatar/AvatarFallback with fictional initials and no profile service.

Attributes use a plain definition list with muted keys and normal values. The sample includes GA, capacity, EU · US · APAC · Gov, 400, Yes and a help link. These are illustrative facts supplied for the mockup, not verified the organization commercial claims. Wrap long values and URLs. Do not transform every fact into a colored pill or force free-form attributes into a fixed product schema. The optional catalog binding appears once here as a link and its target, not a second product icon.

Sub-products are a compact list of names with a directional affordance. The first six are visible. **Show all (N)** expands in place; keep the list header/trigger in view and focus stable. At the maximum 256, use the existing virtualized list/search pattern for the expanded region while retaining keyboard access and the same count semantics. Selecting a child opens this same page composition with an updated ancestor breadcrumb, retaining the complete hierarchy. Do not render the full recursive tree on every product page.

Used in shows authorized diagram/document counts, two representative diagram links and one document link, then **View all**. Production grouping, sort and totals must come from the existing reference index and catalog-binding work, not from client-side guesses. Restriction/missing handling must not reveal inaccessible titles, existence or counts. The sample dialog demonstrates a list/filter; it is not a new Used-in service.

## Responsive geometry and visual treatment

| Role | Desktop | Compact / phone |
| --- | --- | --- |
| Product content container | max 1400px including horizontal padding | 100% available pane width |
| Page padding | 56px sides; 36px top; 64px bottom | 32px compact; 20px at 390px |
| Main/facts tracks | minmax(0, 1fr) + 264px; gap 48px | 240px facts and 32px gap below 1100px; one column below 880px |
| Facts separation | 1px rule + 24px inset | Top rule and 28px top space; no side border |
| Header/body spacing | 36px below header rule | 28px |
| Major content separation | 40–44px | 28–32px |
| Controls | Existing standard/small sizes | 44px touch targets for principal controls |
| Text and color | Existing semantic type roles and current the organization tokens | Same tokens; wrap rather than shrink essential text |

The breakpoint follows the **available product pane**, not the whole screen. Atlas's library, tabs and side panels must be accounted for before this layout is evaluated.

On phone: header → a text link to People and product facts → content → full facts. This proposal intentionally replaces the suggested duplicated short facts summary with a jump link, honoring “nothing shown twice.” It preserves early access to contacts without duplicating people or facts. No product section tabs, sideways gallery, nested document viewport or sticky editing toolbar inside the reading page.

Composition supplies the premium quality: distinct title scale, a full-width figure, measured whitespace, direct prose and quiet supporting information. Use current organization green for the primary action and authored emphasis; links keep the existing link color. Light/dark styles are the real Atlas theme files, not a new palette. Rules separate sections; shadows belong to actual overlays, not every content area.

Motion is the existing component behavior, immediate content navigation and unobtrusive disclosure. No entrance choreography, parallax, new hover physics or decorative looping animation. Keep reduced-motion support. This page should feel settled while a person reads.

## Sparse, loading and unavailable content

**Reader, truly absent assets:** show nothing for absent illustration, document, presentation, gallery, people or attributes; collapse unused section spacing and the empty facts track. Name and summary remain a valid page. Do not show four empty cards, a completion percentage or a large “nothing here” illustration.

**Maintainer, absent defaults:** one quiet line per missing default, placed at its intended content location, with the existing Set default action. The sparse frame includes an external review switch to demonstrate these hints; this switch is not product UI. Editing itself remains a later build.

**Loading is not absence.** Reserve the known asset ratio where possible and use existing Skeleton/StatePanel patterns. A failed asset remains a local error with Retry; do not silently pretend it was never set. Restricted references follow existing concealment rules. A failed document must not hide the whole product or present stale content under the wrong product name. Stop offscreen deck playback and lazy-load gallery images; do not preload the maximum gallery or children list.

## Editing handoff, explicitly a proposal

Keep this same composition. Edit turns name/summary into local fields and reveals the existing Set default/Change actions at the appropriate asset locations. People/category and attribute controls remain in their facts sections. Gallery and sub-product organizers are existing workflows accessed locally. Reuse the product draft lock, presence, validation, Save/Discard and source/comment-preservation contracts; do not create a new transaction model from this mockup.

The optional editing frame was not required and is not presented as a finished form. Edit product in the mockup opens an explanatory design-system dialog. It does not pretend to save a product.

## Component and integration map

| Need | Reuse |
| --- | --- |
| Basic actions/type/navigation | Installed Button, Heading, Text and Breadcrumb |
| People | Production PersonAvatar; underlying Avatar/AvatarFallback in isolated sample |
| Illustration/gallery | Existing figure renderer, FigureLightbox/ExpandDialog and gallery |
| Documentation | Existing Markdown/Web rendering and shared-column embedding |
| Inline deck/Present | Existing presentation renderer and controls |
| Asset changes | Existing scoped reference picker and upload workflows |
| Sub-product navigation | Existing Atlas routes/folder/product identity |
| Used in | Existing reference index and UsedInSection behavior |
| Overlays | Existing design-system Dialog; no custom focus/dismissal framework |

## Review and acceptance

Required frames: full light, full dark, sparse light, actual 390px phone light. Check header/illustration/prose/slide/gallery edges, six-to-eight expansion, every avatar, nested child navigation affordance, inline slide changes, figure expansion, readable focus and no horizontal page overflow. Add implementation tests for long names and 1,000-character summaries, 256 children, 64 pictures, custom categories, slow/failed/restricted assets and revoked write access. Preserve existing renderer, draft and authorization tests.

Concept quality judgment: composition 8.5/10, typography 8/10, color/atmosphere 8/10, details 8/10; motion is intentionally restrained and not scored as a live-product achievement. Reaching the full premium bar requires real authored assets, in-shell integration, long-content cases, rendered contrast measurements and production keyboard/performance proof. These are design judgments, not an accessibility certification or a claim about the currently deployed page.

## Verification boundary

The mockup builds using the repository's installed components. The static component/token audit passes. Browser evidence and limitations are recorded in the companion verification output. No application source or product worktree was changed. Data, links, permissions, saving, real presentation rendering and reference counts remain illustrative or delegated to existing product integrations.

# Citations

- [Products research topic](../topic.md).
- [Current product-page roadmap, containing the superseded tab/card design](../../../Roadmap/completed/DG-257-product-page/item.md).
- [Product contract](./contract.md).
- [Product foundation](../../../Roadmap/completed/DG-256-products-foundation/item.md) and [catalog binding](../../../Roadmap/completed/DG-258-product-catalog-binding/item.md).
- organization light theme (in the source repository), organization dark theme (in the source repository), font license (in the source repository).
- [Shared person avatar, replaced by the one face with DG-664](../../../../src/managed/person-face.tsx).
- [Web column contract in the implementation](../../../../src/managed/document-web/web-grid.css).
- [Existing figure lightbox](../../../../src/managed/figures/figure-lightbox-dialog.tsx).
- [Finished mockup](./product-page-concept.html).
