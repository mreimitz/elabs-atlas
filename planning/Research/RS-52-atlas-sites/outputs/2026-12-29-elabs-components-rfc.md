---
type: "Research Output"
title: "RFC: elabs-components support for Atlas Sites"
description: "Draft request for comments to elabs-components: what the library must provide for Atlas Sites, as P0 and P1 proposals with an order and open questions. Carries the owner decisions of 29 December 2026. A draft in the planning bundle: not filed with the library and not proposed to it; the owner requires a full design mockup before any public proposal."
tags: ["research", "output", "RS-52"]
timestamp: "2026-12-29T16:01:27Z"
status: "review"
---

# RFC: elabs-components support for Atlas Sites

> **Revised 29 Dec 2026 after review round 3.** Changes in this revision:
> - Leaner P0 adopted: 1, 2, 3, 4, 5 (four sections: Hero, FeatureGrid, CTASection, StatsBand), 6, 8 (frame only), 12, the manifest part of 14, plus the drawn proof (new L3).
> - #11 `audit --site` CLI moves to P1; the MCP half of #14 is out; #9 defines only the binding shape and a resolver interface and moves to v1 with bindings; `FormPlaceholder` is cut; #10 becomes a separate RFC.
> - #12: "byte-identical" relaxed; the enhancement script stays P1 and is noted as conflicting with "no author code" unless it is library-owned and optional. Where axe contrast checks run is decided.
> - Under-scoped items added: L3 drawn proof with owner, maintainer as precondition, reserved host namespace, validator context argument, `profileVersion` stamp from the MVP, renderer parity test, responsive acceptance criteria, and proposals for callout, columns, stack, card, heading and text (new #17).
> - Id format aligned to `ws/<id>`; dates and owners added.

Date: 29 December 2026. Owner of this document: product owner, Atlas Sites. Status: draft RFC for review by Manuel Reimitz, who maintains elabs-components (owner decision, 29 December 2026). Filed on 29 December 2026 in the Atlas planning bundle as an output of research topic RS-52; not filed with the library and not proposed to it. A full design mockup is required before any public proposal, and that includes proposing this RFC.

Repository: `mreimitz/elabs-components`, `main` at `f327bf0c` (7 October 2026, release 6.1.0). Atlas pins nine `@elabs-ai/components-*` packages at exactly 6.1.0 and does not install `marketing`.

This RFC turns the 16 proposals in `elabs-components-proposal.md` into one reviewable document. File paths and findings come from that proposal, which checked them against 6.1.0 source. Review findings come from `fable-review-3.md`.

Owners in the tables are "Manuel" or "TBD". Dates are "TBD" unless a source gives one.

## Summary

Atlas Sites builds websites only from approved elabs blocks (owner decision RS-44, 17 December 2026: "Pages always on theme"). The pieces a page is built from are called **blocks** in Sites: a block is one approved component of this library's catalog, placed in a page's block tree. The word is "block" because "component" already means a diagram component in Atlas; the owner confirmed the term on 29 December 2026. A page is a tree of catalog blocks, with embedded Atlas assets and a site frame; from v1 it also reads tables. It holds no HTML, style sheet or script written by an author or assistant ("no author code").

The library already has most of the parts: the A2UI catalog and its React-free validator, token-based themes, `SiteShell`, marketing sections, `Image`, `MarkdownView`, data components and `audit`. It lacks a strict site profile, links, frame and section blocks as catalog types, asset references, and static rendering of site trees. Five theme-lock holes found by RS-44 in 6.0.0 are still open in 6.1.0.

**Launch scope (product-owner decision, 29 December 2026):** the launch MVP is the rebrand wedge. Table bindings move to v1, so tables and DG-593 leave the launch path. Launch ships about 12 blocks.

## Precondition

| Item | Date | Owner |
|---|---|---|
| A release plan for elabs-components for the Sites work, agreed before Sites Phase 0. The maintainer is decided: Manuel maintains the library (owner decision, 29 December 2026). This was part of proposal 16 (P1); it is now a precondition, not later work. | Before Phase 0 | Manuel |

## Owner decisions (Manuel, 29 December 2026)

These are decided by the owner. Where older wording in this RFC differs, these win.

- **Maintainer.** Manuel maintains elabs-components. The release plan for the Sites work is still to set; it is the precondition above.
- **Design mockup.** A full design mockup is required before any public proposal. Proposing this RFC in public is such a proposal, so the mockup comes first; until then it stays a draft in the planning bundle.
- **Term.** "Blocks" is the term for the pieces a page is built from, explained on first use.
- **Sign-in for assistants.** OAuth "Sign in to Atlas" is the general way every MCP client connects (P0); personal API keys stay as the fallback. That is Atlas work (LB-1 in the product spec), not library work.
- **Open:** the sign-in for outside testers (recommended: GitHub sign-in). It does not touch the library.
- **Noted at filing:** dashboards (v1, product spec §6.6) need filter blocks, which this RFC does not propose yet.

## Product-owner decisions applied in this RFC

1. **Paint props:** refuse them in the `site-safe` profile now. In the general A2UI catalog, deprecate them and keep them accepted with a warning until the next major, following `docs/DEPRECATION.md`.
2. **Package placement:** frame blocks (`SiteNav`, `SiteFooter`, `Section`, and `SiteHeader`) go in `ui`, next to `SiteShell`. Content sections (FAQ, testimonials, pricing and the marketing sections) go in `marketing`.
3. **Leaner P0** as listed below (review round 3, adopted 29 December 2026).
4. **Host namespace:** Atlas may add its own block types only inside a reserved host namespace, under the same closed-schema rules as the profile. This resolves the earlier contradiction between "Atlas cannot widen the profile" (#2) and "Atlas adds six types" (#8).

## Priorities

| # | Proposal | Priority | Needed by | Date | Owner |
|---|---|---|---|---|---|
| 1 | Close the theme-lock holes in the generated catalog | P0 | Launch | TBD | TBD |
| 2 | A `site-safe` catalog profile with a composition schema per block, reserved host namespace, context argument, `profileVersion` | P0 | Launch | TBD | TBD |
| 3 | Links: `SiteLink` and link targets on buttons and cards | P0 | Launch | TBD | TBD |
| 4 | Site frame: `SiteHeader`, `SiteNav`, `SiteFooter`, `Section` | P0 | Launch | TBD | TBD |
| 5 | Marketing sections as catalog types; Atlas installs `marketing` | P0 (Hero, FeatureGrid, CTASection, StatsBand), P1 (rest) | Launch / v1 | TBD | TBD |
| 6 | Image and restricted rich text; SVG sanitized or drawn through `<img>` | P0 | Launch | TBD | TBD |
| 7 | Missing site sections: FAQ, testimonials, pricing, steps | P1 (team later; `FormPlaceholder` cut) | v1 | TBD | TBD |
| 8 | Asset-embed frame `AssetFrame` | P0 (frame only) | Launch | TBD | TBD |
| 8a | Atlas host types `AtlasChart`, `AtlasDiagram`, `AtlasIllustration`, `AtlasDocumentSection` in the reserved namespace (Atlas work) | P0 | Launch | TBD | TBD |
| 8b | `AtlasStoryScene`, `AtlasWhiteboardTile` (Atlas work) | P1 | v1 | TBD | TBD |
| 9 | Binding shape and resolver interface for data blocks | P1 (bindings moved to v1) | v1 | TBD | TBD |
| 10 | Token interchange in W3C Design Tokens 2025.10, and a brand theme as data | Separate RFC | Later | TBD | TBD |
| 11 | `brand-ui audit --site` CLI | P1 (Atlas calls the validator library directly) | v1 | TBD | TBD |
| 12 | Static and server rendering of site trees, renderer parity | P0 (static), P1 (interactive enhancement script) | Launch / v1 | TBD | TBD |
| 13 | Page metadata and accessibility by construction | P0 (metadata, alt, headings, landmarks), P1 (full AA page audit) | Launch / v1 | TBD | TBD |
| 14 | Manifest: approved site blocks with guidance | P0 (manifest). The MCP half is out: assistants talk to Atlas, not to the library's MCP | Launch | TBD | TBD |
| 15 | Versioning and rollout of block and token changes (diff tool) | P1; the `profileVersion` stamp itself is P0 in #2 | v1 | TBD | TBD |
| 16 | Upkeep: return Atlas's patches upstream, especially still charts | P0 for still charts (needed by #12), P1 for the rest. The release plan is the precondition above; the maintainer is decided (Manuel) | Launch / v1 | TBD | TBD |
| 17 | Profile entries for callout, columns, stack, card, heading and text | P0 for the launch blocks among them | Launch | TBD | TBD |
| L3 | Drawn proof (lock 3): render a site and fail on non-theme colours and contrast failures | P0 | Launch | TBD | TBD |

---

## P0 proposals

### 1. Close the theme-lock holes in the generated catalog

**Problem.** RS-44 found that the library check "lets five kinds of custom colour through". In 6.1.0 the published schema still lists `Slider.thumbProps` ("Escape hatch spread onto the thumb LAST — for `data-*`/`style`/etc") and `Gauge.activeFill` / `Gauge.inactiveFill`. `AutoChart.props.spec` is a plain object, so nothing inside a chart spec is checked. Cause: `packages/cli/scripts/gen-a2ui-catalog.mjs` builds each entry from all manifest props minus a fixed `NEVER` pattern and the entry's `omit` list; the source entries are overrides, not an allow list.

**Change.**
- Add explicit `omit` entries now: `Slider`: `thumbProps`; `Gauge`: `activeFill`, `inactiveFill`, `activeFillOpacity`, `inactiveFillOpacity`, `useGradient`.
- Add `"propsMode": "listed"` so a source entry becomes the allow list.
- Give `AutoChart.props.spec` a nested `ChartSpec` schema with `additionalProperties: false` at every level and no colour, fill or stroke fields. Colours become roles: `tone: "series-1"…"series-12" | "positive" | "negative" | "neutral"`.
- Add the RS-44 probe attacks as regression fixtures.

**Decision applied.** The `site-safe` profile refuses these props from its first release. The general A2UI catalog marks them deprecated and keeps accepting them with a warning until the next major, when they are removed.

**Acceptance criteria.**
- The five RS-44 attacks are refused by `validateA2uiSurface` in the `site-safe` profile, with no Atlas lock.
- `Slider.thumbProps`, `Gauge.activeFill` and `Gauge.inactiveFill` are absent from the `site-safe` schema, and reported as deprecated with a warning in the general catalog.
- A chart spec with an unknown key, or any colour literal at any depth, fails validation with its path.
- Every existing catalog story and fixture still validates, or is migrated in the same release with a changelog note.
- The release notes state the deprecation and the planned removal in the next major.

### 2. A `site-safe` catalog profile with a composition schema per block

**Problem.** The A2UI catalog targets agent-designed screens in a chat. It includes form controls and actions and has no notion of page structure, slots, links or asset references. Sites need a smaller, stricter subset that Atlas validates on the server and hands to any assistant.

**Change.** Publish a named profile, `site-safe`, generated from the same sources as the A2UI catalog.

```json
{
  "profile": "site-safe",
  "profileVersion": "1.0.0",
  "libraryVersion": "6.x.0",
  "hostNamespace": "atlas:",
  "components": {
    "Hero": {
      "status": "approved",
      "phase": "mvp",
      "source": "@elabs-ai/components-marketing",
      "props": {
        "eyebrow": { "type": "text", "maxLength": 60 },
        "title": { "type": "text", "required": true, "maxLength": 120 },
        "description": { "type": "richtext", "subset": "site-markdown-1" }
      },
      "slots": {
        "actions": { "accepts": ["SiteLink", "Button"], "max": 2 },
        "media": { "accepts": ["Image", "atlas:AtlasEmbed"], "max": 1 }
      },
      "children": false,
      "parents": ["Page", "Section"],
      "heading": "h1-owner",
      "styling": "tokens-only",
      "rendering": "server",
      "a11y": { "landmark": "region", "requiresAltIn": ["media"] },
      "guidance": { "use": "Top of a landing page, once.", "avoid": ["Two heroes on one page"] }
    }
  }
}
```

Rules: styling is tokens only; slots are named and validated against `slots.accepts`; parents and children are declared, so a page has exactly one `h1`; every prop schema is closed; the existing React-free core validates the profile.

**Reserved host namespace (new).** Host types such as `atlas:AtlasChart` live under a reserved prefix. They declare props, slots, parents, rendering and guidance exactly like profile blocks, with closed schemas and tokens-only styling. A host cannot add or loosen anything outside that namespace, and cannot add paint props inside it.

**Context argument (new).** `validateA2uiSurface(tree, { profile, context })`, where `context` carries the site's pages and routes, the anchors on each page, and which referenced assets exist. Checks that need more than one tree, such as a link to a missing page, use it.

**Version stamp (new).** Every stored tree records the `profileVersion` it was written against, from the MVP. The diff tool (#15) can come later.

**Acceptance criteria.**
- `brand-ui a2ui schema --profile site-safe` prints a draft 2020-12 schema, and the same file ships in the package.
- Every block in the profile declares props, slots, allowed children, allowed parents, rendering mode and guidance.
- A property test generates random trees: every accepted tree has no `className`, `style`, colour literal or unknown key at any depth.
- The validator runs in Node without React.
- Atlas can narrow the profile (organization allow list) but cannot widen it outside the reserved host namespace; host types in that namespace pass the same property test.
- A link to a page missing from `context` is reported with its path.
- A stored tree without `profileVersion` is refused or stamped on its next write.

### 3. Links: `SiteLink` and link targets on buttons and cards

**Problem.** The catalog `Button` is "An action. Bind `on.click`" and has no link target. A site is pages joined by navigation, calls to action and footer links.

**Change.** New catalog type `SiteLink`, rendered with ui `Button` (`asChild`) or `ProseLink`:

```json
{ "type": "SiteLink", "props": {
    "to": { "page": "pricing" },
    "variant": "default | secondary | outline | ghost | link",
    "label": "See pricing" } }
```

`to` is one of `{ "page": "<route id>", "anchor"?: "<section id>" }`, `{ "asset": "ws/<id>" }`, `{ "external": "https://…" }` (checked by the Atlas release check, shown with an external-link marker) or `{ "mailto": "…" }`. No free `href`, no `javascript:`, no `data:`. Profile `Button` gets the same optional `to` and drops `on` events.

**Acceptance criteria.**
- A link to a page that does not exist in the site is reported with its path, using the context argument.
- `javascript:`, `data:` and raw `href` are refused.
- Links render as real `<a href>` in static output.
- Keyboard focus is visible, and link text is never empty (WCAG 2.4.4, 2.4.7).

### 4. Site frame: `SiteHeader`, `SiteNav`, `SiteFooter`, `Section`

**Problem.** `SiteShell`, `SiteShellHeader`, `SiteShellMain`, `SiteShellFooter` and `SkipLink` exist in ui but are empty containers. Navbar and footer with content exist only as registry blocks (`marketing-navbar-01`, `marketing-footer-01`, `site-frame`), which are copied code. There is no `Section`.

**Change (frame blocks in `ui`).**
- Convert `MarketingNavbar` into packaged `SiteNav`: `brand`, `items` (link targets, one level of groups), `actions` (up to two links), `current` set from the route; accessible mobile menu in a `Sheet`.
- Convert `MarketingFooter` into packaged `SiteFooter`: `brand`, `columns`, `legal`, `note`. Server-safe.
- New `SiteHeader`: `SiteShellHeader` plus `SiteNav`, with the skip link.
- New `Section`: `<section>` with optional `SectionHeader`, `tone: "default" | "surface" | "muted" | "brand"` (token roles), `width: "prose" | "content" | "wide"`, `spacing: "sm" | "md" | "lg"`, `id` for anchors.
- Navigation and footer live in the site frame, once per site.

**Acceptance criteria.**
- Header, nav, main and footer render `banner`, `navigation`, `main` and `contentinfo`, with one skip link (WCAG 2.4.1).
- The current page link carries `aria-current="page"`.
- The mobile menu works by keyboard, closes on Escape and returns focus.
- `SiteFooter` renders on the server with no client JavaScript.
- Changing navigation once changes every page of the site.
- **Responsive (new):** at phone width the navigation collapses into the mobile menu, footer columns stack, and no frame element causes horizontal scrolling; checked at the widths used by the library's own viewport stories.

### 5. Marketing sections as catalog types; Atlas installs `marketing`

**Problem.** The eight marketing components exist, but none is a catalog type, and Atlas does not install `@elabs-ai/components-marketing`. Their APIs take React nodes, which a data tree must express as slots.

**Change (content sections in `marketing`).** P0 is four sections.

| Block | Profile props and slots | Phase |
|---|---|---|
| `Hero` | `eyebrow`, `title`, `description`; slots `actions` (max 2), `media` (Image or embed) | P0 |
| `FeatureGrid` | `columns: 2\|3\|4`, `ruled`; items `{ title, description, icon? }` | P0 |
| `StatsBand` | `stats: [{ value, label }]`; `binding` added in v1 with #9 | P0 |
| `CTASection` | `title`, `description`; slot `actions` | P0 |
| `LogoStrip` | `caption`, `layout: "grid"`; logos with alt text; marquee off by default | P1 |
| `UseCaseCard` | `title`, `description`, `tag`, `icon`; slot `footer` | P1 |
| `TrustStrip` | `facts: [{ id, label, to }]` with proposal 3 targets | P1 |
| `GatesBand` | Not in the profile: specific to brand-ui's own gates page | — |

Icons are chosen by name. `animate` and `className` are not exposed. Atlas installs `marketing` at the same exact version as the other packages and adds its `@source` line.

**Acceptance criteria.**
- Each listed block validates in the profile and refuses `className`, `animate` and any colour.
- Slot contents are limited to the accepted types.
- Each renders with the same structure in light and dark under three themes, with no change to the stored tree.
- **Responsive (new):** `FeatureGrid` and `StatsBand` drop to one column at phone width; `Hero` stacks its media below its text.
- Atlas builds with `marketing` at the pinned version, and the Tailwind output contains the marketing classes.

### 6. Image and restricted rich text

**Problem.** `Image` (ui) is not a catalog type, and catalog `Text` is plain text.

**Change.**
- Catalog `Image`: `src` is an Atlas image reference or a workspace-owned upload, never an outside URL; `alt` required unless `decorative: true`; `aspectRatio` required; `fit`.
- **SVG (new):** an SVG image or illustration is sanitized on upload and on render, or drawn through `<img>`, so it cannot run script.
- Catalog `RichText`: restricted Markdown (paragraphs, emphasis, strong, lists, link targets), rendered by ai `MarkdownView` with raw HTML disabled. Headings stay in `Heading`.

**Acceptance criteria.**
- An image without alt text and without `decorative: true` is refused.
- Outside image URLs are refused.
- Raw HTML or script in rich text is shown as text or refused, never rendered.
- An SVG carrying script, event handlers or outside references renders without executing anything.
- Every image reserves its space before loading.
- **Responsive (new):** images scale to their container and keep their aspect ratio at phone width.

### 8. Asset-embed frame (frame only in the library)

**Problem.** No catalog type refers to an Atlas asset by id. Sites are meant to be made of owned assets, so one change can reach every site that shows it.

**Change.**
- **Library, P0:** new ui `AssetFrame`: presentational frame with `caption`, `source`, `aspectRatio`, `state: "ready" | "loading" | "unavailable" | "not-permitted"`, and an optional "as of <revision>" note. Tokens only; knows nothing about Atlas storage. The library owns the frame and its accessibility.
- **Atlas, P0:** Atlas registers host types in the reserved namespace: `atlas:AtlasChart`, `atlas:AtlasDiagram`, `atlas:AtlasIllustration`, `atlas:AtlasDocumentSection` (launch); `atlas:AtlasStoryScene`, `atlas:AtlasWhiteboardTile` (v1). Atlas owns ids, permissions and revisions.

```json
{ "type": "atlas:AtlasChart", "props": {
    "ref": { "asset": "ws/<chart id>", "revision": "pinned | following", "revisionId": "ws/<revision id>" },
    "frame": "card | plain",
    "caption": "Pass rate per run",
    "alt": "Bar chart of pass rate per run, all above 95%" } }
```

- Rendering reuses Atlas's deterministic chart SVG or the chart package inside `StaticChartPreviewProvider`.
- Launch uses the document pin rule.

**Acceptance criteria.**
- An embed stores only an asset id, a revision rule and presentation enums.
- A pinned embed whose source has a newer revision is reported as stale, with the same meaning as in documents.
- An embed the reader may not see renders `not-permitted` and never leaks content.
- Every embed has a text alternative.
- Static export draws embeds as static SVG or HTML.
- **Responsive (new):** embeds fit the container width at phone width without horizontal scrolling.

### 12. Static and server rendering of site trees

**Problem.** Published bundles carry `"use client"`, and `A2uiSurface` is a client component. `docs/CONSUMING.md` says marketing is server-renderable in full, but `LogoStrip` starts with `"use client"`. Charts animate unless stilled.

**Change.**
- New server entry `@elabs-ai/components-ai/a2ui/static`: `renderSurfaceToHtml(tree, { profile, theme, catalog })` with `react-dom/server`.
- Mark static-safe blocks. Launch uses native elements where interaction is needed (for example `<details>`).
- **Enhancement script (P1):** one small shared script owned by the library. It conflicts with "no author code" only if it is mistaken for author code: it is library code, never authored per site, and static output must stay usable without it. Until that is settled it stays out of launch.
- Still charts in static output through `StaticChartPreviewProvider`. This needs the still rendering that Atlas patches locally, so that part of #16 moves to P0 (priority inversion noted in review round 3).
- Write the resolved theme CSS, including organization overrides, into the export.
- Correct the `docs/CONSUMING.md` statement or make `LogoStrip` server-safe in grid layout.

**Acceptance criteria.**
- Every launch profile block renders to HTML in Node without a browser.
- With JavaScript off, all text, images, links and embeds are visible and usable.
- **Relaxed:** static HTML for the same tree, theme and library version is equivalent across runs: same DOM structure, text, links and attributes, ignoring generated ids and attribute order. Byte-identical output is not required.
- **Renderer parity (new):** for every launch block and each site template, the editor surface and the static renderer produce the same structure and text, checked by a test.
- The exported CSS contains the resolved organization tokens.

### 13. Page metadata and accessibility by construction

**Problem.** Component-level axe gates do not guarantee an accessible composed page, and pages need metadata for link previews.

**Change.** Page metadata in the site frame (`title`, `description`, `lang`, social preview image, `noindex` default for releases not on the web). Rules by construction: one `h1` per page, no skipped heading levels, landmarks from the frame, visible focus, target size, reduced motion. `checkSitePage(html)`, which runs axe with WCAG 2.2 AA tags on the rendered page, is P1.

**Where contrast checks run (decided).** Axe contrast checks need a real browser, a heavy dependency for a self-hosted server. So: token contrast is checked by the library's existing contrast tests when a theme or design system is built or approved; the drawn proof (L3) checks rendered colours in its browser; axe page audits run in library and Atlas CI, not inside the self-hosted server.

**Acceptance criteria.**
- A page with two `h1` elements or a skipped heading level is reported.
- Each page has a title and `lang`.
- Keyboard users reach every link and control with visible focus (WCAG 2.4.7, 2.4.11).
- P1: every shipped site template passes axe WCAG 2.2 AA in light and dark, in CI.

P0 covers metadata, alt text, headings and landmarks; the full rendered-page AA audit is P1. The Atlas MVP `check` promises only the P0 part.

### 14. Manifest: approved site blocks with guidance

**Problem.** The manifest does not say which blocks are approved for sites, how they compose, or which Atlas references they accept.

**Change.**
- A `sites` section in `brand-ui.manifest.json`: profile version, approved blocks with phase, status (`approved`, `deprecated`, `planned`), slots, parents, guidance.
- Guidance per block: when to use it, when not to, a minimal valid example, composition rules.
- Atlas `site` `catalog` serves this profile, narrowed by the organization's patterns and templates, in two levels (names first, schemas on request).
- **Out:** `profile: "site-safe"` on the library MCP `a2ui` tool. Assistants talk to Atlas.

**Acceptance criteria.**
- Atlas reads the full site-safe list with schemas and guidance from the manifest.
- Manifest, schema and validator agree on the approved set, checked by a test.
- Each approved block has guidance and one valid example that passes validation.

### 17. Profile entries for callout, columns, stack, card, heading and text (new)

**Problem.** The earlier roadmap listed 21 MVP blocks. Callout, columns, stack, card, heading and text had no proposal and no stated catalog type in this RFC.

**Change.** Add `site-safe` entries that reuse existing catalog types (`elabs-components.md` §8):

| Block | Catalog type | Notes |
|---|---|---|
| Columns | A2UI `Grid` (1–4 columns, collapses on narrow screens) | Responsive by the existing type |
| Stack | A2UI `Stack` | Gap as a spacing enum |
| Card | A2UI `Card` and its subparts | Slots accept text, image, embeds, links |
| Callout | A2UI `Alert`, `AlertTitle`, `AlertDescription` | Tone as a token role |
| Heading | A2UI `Heading` | Level controlled so the outline never skips |
| Text | Restricted Markdown through ai `MarkdownView` (#6) | A2UI `Text` is plain text |

Which of these are in the launch set of about 12 is fixed in Phase 0; entries for blocks not in launch can ship in the same release.

**Acceptance criteria.**
- Each entry is closed, tokens only, and passes the property test in #2.
- Columns and card grids collapse to one column at phone width.
- Each renders to static HTML and passes the renderer parity test.

### L3. Drawn proof (lock 3) (new)

**Problem.** Locks 1 and 2 check the stored tree. Only a rendered check catches colours that come from rendering, such as an embedded asset or a theme combination. The PRD and roadmap depend on the drawn proof, but no proposal or owner existed, and it needs a browser.

**Change.** A library or Atlas routine renders a site in a browser, reads computed colours of text, backgrounds, borders and SVG fills and strokes, and fails when a colour is not a resolved theme token or a contrast pair is below threshold. It runs at preview, publication, export, publish snapshot and after a design or library change. It runs where a browser is available (CI or a rendering worker), not in the request path of the self-hosted server, unless the implementation shows otherwise.

**Acceptance criteria.**
- A site that passes locks 1 and 2 but renders a non-theme colour fails the drawn proof, with the element named.
- The five RS-44 attacks fail before rendering; the drawn proof is the backstop.
- Contrast pairs below threshold are reported with the pair and the page.

| Item | Date | Owner |
|---|---|---|
| L3 drawn proof: decide library or Atlas ownership, and where the browser runs | Phase 0 | TBD |

---

## P1 proposals

### 7. Missing site sections

**Problem.** FAQ, testimonials, pricing and team exist only as token-only registry blocks.

**Change (content sections in `marketing`).**

| Section | Proposal | Phase |
|---|---|---|
| FAQ | Packaged `Faq` on ui `Accordion`: `items: [{ question, answer: richtext }]` | v1 |
| Testimonials / quote | `Testimonial`, `TestimonialGrid`: quote, name, role, avatar image reference | v1 |
| Pricing table | `PricingTable`: plans, features, highlighted plan; bound to an Atlas table | v1 |
| Steps / process | Pattern over ui `Timeline` | v1 |
| Breadcrumb, in-page menu | Catalog types for ui `Breadcrumb`, `TableOfContents` | v1 |
| Team | `TeamGrid` | Later |
| Contact form | Cut: `FormPlaceholder` showed a form that posts nowhere. Revisit when Atlas forms ship (DG-590) | — |

**Acceptance criteria.**
- Each converted block renders the same as its source block in light and dark, by screenshot comparison.
- Each has a profile entry, a story that passes axe, and guidance.
- `PricingTable` shows bound table values and follows the pin rules.

### 9. Binding shape and resolver interface for data blocks (v1)

**Problem.** Catalog `Table`, `AutoGrid`, `MetricCard` and `MetricGrid` show inline data. Sites need blocks that read an Atlas table view by id. Table bindings moved to v1.

**Change.** The library defines only the `binding` shape and a resolver interface that the host implements:

```json
"binding": { "table": "ws/<table id>", "view": "<view id>", "columns": ["plan", "price", "period"],
             "sort": [{ "column": "price", "dir": "asc" }], "limit": 12,
             "format": { "price": "currency:EUR" } }
```

Private columns, permissions and the release check are Atlas logic, not library logic. Named formats only.

**Acceptance criteria.**
- The binding shape is a closed schema in the profile.
- Inline `rows` and `binding` cannot both be set.
- Resolved values are escaped as text.

### 11. `brand-ui audit --site` for stored site trees

**Problem.** `brand-ui audit` lints source files, not stored block trees.

**Change.** `brand-ui audit --site <file.json> [--profile site-safe] [--json]` with rules `site-unknown-component`, `site-unapproved-component`, `site-raw-colour`, `site-arbitrary-class`, `site-raw-markup`, `site-slot-violation`, `site-parent-violation`, `site-heading-order`, `site-link-target`, `site-missing-alt`, `site-deprecated-component` (warning). It reuses the proposal 2 validator. Atlas calls the validator library directly, so the CLI is P1.

**Acceptance criteria.**
- Exit code 1 on any error; warnings never fail.
- The five RS-44 attacks and an unapproved block each produce their rule id and path.
- CLI and validator library give identical findings.
- Every refusal names an approved alternative.

### 15. Versioning and rollout of block and token changes

**Problem.** There is no machine-readable statement of what a catalog change breaks in stored site trees, and no impact report for library changes.

**Change.** `brand-ui a2ui diff <from> <to> --profile site-safe --json`, using the `profileVersion` stamped since the MVP (#2); migration notes and codemods; an Atlas impact report for a library upgrade that counts sites and pages per affected block, re-runs the validator and the drawn proof, and shows before and after samples; deprecated blocks stay valid with a warning and name their replacement.

**Acceptance criteria.**
- The diff between two released versions lists every breaking catalog change, checked against the changelogs.
- A stored site using a removed block is reported before upgrade, never silently redrawn.
- The impact report lists every affected site and page.

### 16. Upkeep: return Atlas's patches upstream

**Problem.** Atlas carries local patches for the editor and charts packages at 6.1.0, including still drawings inside `StaticChartPreviewProvider`. The library's last commit on `main` is 7 October 2026.

**Change.** Upstream the chart and editor fixes, especially still rendering (P0, needed by #12). Agree a release rhythm for the Sites work with the maintainer (Manuel, owner decision of 29 December 2026).

**Acceptance criteria.**
- A released library version passes Atlas's patch tests without the patches.

### Separate RFC: 10. Token interchange

Token interchange in W3C Design Tokens 2025.10 and a brand theme as data (`brand-ui tokens export/import`, `brand-theme.schema.json`, `deriveTheme`, the mapping between the 241 token names and the 312 CSS variables) move to a separate RFC. Sites launch does not depend on it.

---

## Order

| Step | Items | Date | Owner |
|---|---|---|---|
| 0. Precondition | Release plan for the Sites work (maintainer decided: Manuel) | Before Phase 0 | Manuel |
| 1. Before launch | 1, 2, 3, 4, 5 (four sections), 6, 8 (frame only), 8a (Atlas), 12 (static), 13 (P0 part), 14 (manifest), 16 (still charts), 17 (launch blocks), L3 | TBD | TBD |
| 2. v1 | 5 (rest), 7, 8b, 9, 11, 12 (enhancement script), 13 (full AA), 15, 16 (rest) | TBD | TBD |
| 3. Separate RFC | 10 | TBD | TBD |
| 4. Later | Contact form binding once Atlas forms ship, team grid, maps | TBD | TBD |

## Open questions

| # | Question | Date | Owner |
|---|---|---|---|
| 1 | When is the next elabs-components release? Manuel maintains the library (owner decision, 29 December 2026); the release plan is the precondition before Phase 0. | Before Phase 0 | Manuel |
| 2 | Should the `site-safe` profile ship in the next minor release, with the general-catalog deprecations in the same release? | TBD | TBD |
| 3 | Does the drawn proof (L3) live in the library or in Atlas, and where does its browser run? | Phase 0 | TBD |

# Citations

- Filed on 29 December 2026 from `elabs-components-rfc.md`, in research topic [RS-52 Atlas Sites](../topic.md).
- `elabs-components.md` in the text above is [elabs-components: what the owned component library adds to Atlas Sites](../notes/2026-12-29-elabs-components.md).
- `elabs-components-proposal.md` in the text above is [elabs-components: change proposals for Atlas Sites](../notes/2026-12-29-elabs-components-proposal.md).
- `fable-review-3.md` in the text above is [Atlas Sites: review round 3](../notes/2026-12-29-fable-review-3.md).
- Roadmap item: [DG-648 Atlas Sites](/Roadmap/DG-648-atlas-sites/item.md).
- Product spec: [Atlas Sites: product requirements](2026-12-29-sites-prd.md).
- External sources are linked or named where they are used above.
