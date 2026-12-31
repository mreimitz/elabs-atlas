---
type: "Research Note"
title: "elabs-components: change proposals for Atlas Sites"
description: "Sixteen proposed changes to elabs-components for Atlas Sites after a check of its repository, with a suggested order and the decisions left to the owner."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-29T16:01:27Z"
status: "review"
---

# elabs-components: change proposals for Atlas Sites

Date: 29 December 2026. Author role: product owner, Atlas Sites. Status: proposals for the owner's review. Nothing here has been filed, opened or changed in either repository.

Sources read through the GitHub connector, without cloning:
- **elabs-components** \`main\` at \`f327bf0c\` (7 October 2026, release 6.1.0). Unprefixed paths below are in this repository.
- **elabs-atlas** \`main\`. Atlas paths are prefixed \`elabs-atlas/\`. Atlas pins nine \`@elabs-ai/components-*\` packages at exactly 6.1.0 (ai, charts, data, editor, flow, icons, tokens, ui, and cli as a dev dependency). It does not install marketing, maps or viewer (\`elabs-atlas/package.json\`).
- Prior research: \`elabs-components.md\`, \`fable-synthesis-2.md\`, \`atlas-reuse.md\`, and \`elabs-atlas/planning/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-pages-always-on-theme.md\`.

**Fixed direction (owner, RS-44, 17 December 2026):** a page is a tree of elabs catalog components plus the tables it reads and writes. It holds no HTML, style sheet or script. Missing abilities are added to the library, never to one page. The Sites model in \`fable-synthesis-2.md\` §5.1 adds embedded assets, table bindings and a site frame.

**Labels.** **Exists** means the thing is in the repository today, at the path given. **New** means it does not exist and is proposed here. **Convert** means only a copy-own registry block exists (\`registry/blocks/\`), which RS-44 notes are copied code, not catalog types.

## 0. What the repository check changed

Five findings change or sharpen the earlier research. Each one is verified against 6.1.0 source.

1. **The five theme-lock holes are still open in 6.1.0.** RS-44 tested 6.0.0. In 6.1.0 the published schema \`packages/ai/schemas/a2ui-surface.v1.schema.json\` still lists \`Slider.thumbProps\` ("Escape hatch spread onto the thumb LAST — for \`data-*\`/\`style\`/etc") and \`Gauge.activeFill\` / \`Gauge.inactiveFill\` ("CSS color or \`url(#patternId)\`"). \`AutoChart.props.spec\` is typed as a plain \`"type": "object"\` with its shape only described in prose, so nothing inside a chart spec is checked, including annotation, series and shape colours. Cause: \`packages/cli/scripts/gen-a2ui-catalog.mjs\` builds each catalog entry from **all** of the component's manifest props, minus a fixed \`NEVER\` pattern (\`on*\`, \`render\`, \`as\`, \`asChild\`, \`children\`, \`className\`, \`style\`, \`ref\`, \`key\`, \`dangerouslySetInnerHTML\`) and the entry's own \`omit\` list. The hand-written props in \`packages/ai/src/a2ui/catalog.source.json\` are overrides, not an allow list. \`Gauge\` in the source lists 10 props; the generated charts catalog (\`packages/charts/src/a2ui/catalog.generated.ts\`) has 26, including both fills.
2. **The catalog cannot express links, images or site sections.** The catalog \`Button\` is "An action. Bind \`on.click\`" and has no link target (\`packages/ai/src/a2ui/core/catalog.generated.ts\`). \`Image\` (ui) is not a catalog type. No marketing component is a catalog type. A website needs links between pages, so this is an MVP gap.
3. **\`docs/CONSUMING.md\` says "\`…-marketing\` are server-renderable in full", but \`packages/marketing/src/logo-strip/logo-strip.tsx\` starts with \`"use client"\`** (it uses state, refs and effects for the marquee). \`Hero\`, \`TrustStrip\` and \`GatesBand\` carry no directive.
4. **Site primitives that exist as packaged components:** ui \`SiteShell\`, \`SiteShellHeader\`, \`SiteShellFooter\`, \`SiteShellMain\`, \`SkipLink\`, \`TopNav\`, \`NavigationMenu\`, \`Breadcrumb\`, \`TableOfContents\`, \`PageShell\`, \`SectionHeader\`, \`Image\`, \`Carousel\`, \`ProseBlockquote\`, \`ProseLink\`, \`Accordion\`, \`Timeline\`, \`SchemaForm\`; ai \`Gallery\`, \`MarkdownView\`; icons \`BrandLogo\`; data \`DataTable\`, \`DataTableCardList\`. **No packaged component is named** Footer, Section, PricingTable, FAQ, Testimonial, Quote, ContactForm, Navbar or Link (checked against every component list in \`brand-ui.manifest.json\`). Navbar, footer, pricing, FAQ, testimonials and contact exist only as registry blocks: \`marketing-navbar-01\`, \`marketing-footer-01\`, \`marketing-pricing-01\`/\`-02\`, \`marketing-faq-01\`, \`marketing-testimonials-01\`/\`-02\`, \`marketing-contact-01\`, plus the frame \`site-frame\`. All seven blocks I opened are token-only (no raw colours).
5. **\`GatesBand\` is specific to brand-ui itself.** It renders "a generated rule catalogue in place of testimonials" from \`gates.json\` (\`packages/marketing/src/gates-band/gates-band.tsx\`). It is not a general site section, so it should not be in the Sites subset.

Existing groundwork the proposals build on: the React-free validator \`packages/ai/src/a2ui/core/validate.ts\` (refuses unknown types, props and events, with a path per error); catalog extension through \`createA2uiCatalog\` and \`defineA2uiType\` (\`packages/ai/src/a2ui/ui-catalog.tsx\`); the \`a2ui\` MCP tool with \`catalog\`, \`schema\`, \`validate\` and \`example\` (\`packages/cli/lib/mcp.mjs\`); source-code audit rules in \`packages/cli/lib/audit.mjs\` (\`raw-hex\`, \`rgb-literal\`, \`arbitrary-color\`, \`arbitrary-radius\`, and others); \`deriveTheme\` in \`packages/tokens/src/derive-theme.ts\`, which turns one brand colour into an AA-safe token patch; DTCG-style token sources in \`packages/tokens/tokens/themes/*.tokens.json\`; lockstep versions, changesets and the deprecation policy (\`docs/RELEASING.md\`, \`docs/DEPRECATION.md\`); and charts \`StaticChartPreviewProvider\` for still drawings.

## 1. Summary of proposals

| # | Proposal | Area | Exists / new | Effort | Priority |
|---|---|---|---|---|---|
| 1 | Close the theme-lock holes in the generated catalog | a, d | Fix to existing generator | S | P0 |
| 2 | A \`site-safe\` catalog profile with a composition schema per component | a | New profile over existing A2UI | M | P0 |
| 3 | Links: a \`SiteLink\` type and link targets on buttons and cards | b | New | S | P0 |
| 4 | Site frame: \`SiteHeader\`, \`SiteNav\`, \`SiteFooter\`, \`Section\` | b | Convert blocks; \`SiteShell\` exists | M | P0 |
| 5 | Marketing sections as catalog types, plus Atlas installs marketing | b | Components exist; catalog types new | M | P0 |
| 6 | Image and restricted rich text | b | \`Image\`, \`MarkdownView\` exist; catalog types new | M | P0 |
| 7 | Missing site sections: FAQ, testimonials, pricing, steps, team, contact placeholder | b | Convert blocks; some new | M | P1 (contact P2) |
| 8 | Asset-embed slots that reference Atlas assets, pinned or following | c | New | L | P0 (story, whiteboard P1) |
| 9 | Table bindings for data components | c | \`Table\`, \`AutoGrid\`, \`MetricCard\` exist; bindings new | M | P0 |
| 10 | Token interchange in W3C Design Tokens 2025.10, and a brand theme as data | d | DTCG-style sources exist; 2025.10 conformance new | M | P1 |
| 11 | \`brand-ui audit --site\` for stored site trees | e | \`audit\` exists for source code; \`--site\` new | M | P0 |
| 12 | Static rendering and server rendering of site trees | f | Partly server-safe today | L | P0 |
| 13 | Page-level SEO and WCAG 2.2 AA checks | f | Component axe gates exist; page checks new | M | P0 (SEO), P1 (full AA page audit) |
| 14 | Manifest and MCP: list approved site components with usage guidance | g | Manifest and \`a2ui\` tool exist; site view new | M | P0 |
| 15 | Versioning and rollout: catalog versions, deprecation, impact report for library changes | h | Semver, changesets, deprecation exist; catalog compatibility and impact new | M | P1 |
| 16 | Upkeep: return Atlas's patches upstream and name a maintainer | h | Patches exist in Atlas | M | P1 |

---

## Proposal 1 — Close the theme-lock holes in the generated catalog

**Problem.** RS-44 found that the library check "lets five kinds of custom colour through": \`Slider.thumbProps\` with a style, \`Gauge.activeFill\`, a colour on a chart note, a colour on a chart series, and a stroke on a chart shape (\`elabs-atlas/planning/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-theme-lock-probe.mjs\`). The same paper asks for the holes to be closed in the library. They are still open in 6.1.0 (section 0, finding 1). Atlas's prototype lock (\`elabs-atlas/planning/Research/RS-45-user-tables/outputs/prototype/src/lock.mjs\`) is a deny list, which RS-44 says "is not enough to ship".

**Proposed change.**
1. Make the catalog generator treat the source entry as the allow list when the entry says so: add \`"propsMode": "listed"\` per entry, or a catalog-wide default. Props not listed in \`catalog.source.json\` and not a variant axis are dropped.
2. Until then, add explicit \`omit\` entries: \`Slider\`: \`thumbProps\`; \`Gauge\`: \`activeFill\`, \`inactiveFill\`, \`activeFillOpacity\`, \`inactiveFillOpacity\`, \`useGradient\`.
3. Give \`AutoChart.props.spec\` a real nested schema (a \`$ref\` to a \`ChartSpec\` definition) with \`additionalProperties: false\` at every level, and no colour, fill or stroke fields. Colour choices become roles: \`tone: "series-1"…"series-12" | "positive" | "negative" | "neutral"\`, resolved from chart tokens. This matches RS-44 lock 2: "Chart settings go through Atlas's own chart format, which names roles and not colours."
4. Add the RS-44 probe attacks as regression fixtures in the library.

**Affected.** \`packages/cli/scripts/gen-a2ui-catalog.mjs\`, \`packages/ai/src/a2ui/catalog.source.json\`, \`packages/ai/src/a2ui/core/catalog.generated.ts\`, \`packages/charts/src/a2ui/catalog.generated.ts\`, \`packages/ai/schemas/a2ui-surface.v1.schema.json\`, \`packages/ai/src/a2ui/core/validate.ts\` (nested object checks already exist for closed sub-objects).

**Effort.** S for the \`omit\` entries, M with the nested chart-spec schema. **Priority.** P0.

**Acceptance criteria.**
- The five RS-44 attacks are refused by \`validateA2uiSurface\` alone, with no Atlas lock, on the released version Atlas adopts.
- \`Slider.thumbProps\`, \`Gauge.activeFill\` and \`Gauge.inactiveFill\` are absent from the published schema and from \`brand-ui a2ui catalog\`.
- A chart spec with an unknown key, or any colour literal at any depth, fails validation with its path.
- Every existing catalog story and fixture still validates, or is migrated in the same release with a changelog note.
- Removing a prop from the agent catalog is a breaking change for stored surfaces, so it ships in a major, or stays accepted but ignored with a warning until the next major, following \`docs/DEPRECATION.md\`. The release notes say which.

## Proposal 2 — A \`site-safe\` catalog profile with a composition schema per component

**Problem.** The A2UI catalog is built for agent-designed screens inside a chat (D1, D2 in \`docs/DECISIONS.md\`). It includes form controls and actions (\`Input\`, \`Slider\`, \`Select\`, \`on.click\`) and has no notion of page structure, slots, links or asset references. Sites need a smaller, stricter subset that Atlas can validate on the server and hand to any assistant (\`fable-synthesis-2.md\` §7.2, locks 1 and 2).

**Proposed change.** Publish a named profile, \`site-safe\`, as data generated from the same sources as the A2UI catalog. It is a subset of catalog types plus Sites types (proposals 3 to 9), with a composition schema for each component. Sketch of one entry:

\`\`\`json
{
  "profile": "site-safe",
  "profileVersion": "1.0.0",
  "libraryVersion": "6.x.0",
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
        "media": { "accepts": ["Image", "AtlasEmbed"], "max": 1 }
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
\`\`\`

Rules the profile fixes:
- **Styling is tokens only.** No \`className\`, \`style\`, colour, font or arbitrary value anywhere. Every visual choice is an enum that maps to a token or variant.
- **Slots are named.** Today a node has only \`children\` (\`ELEMENT_KEYS\` in \`validate.ts\`). Sites components such as \`Hero\` take \`actions\` and \`media\` as React nodes, so the profile adds \`slots: { name: node | node[] }\` to the node shape, validated against \`slots.accepts\`.
- **Parents and children are declared**, so a \`SiteFooter\` cannot land inside a \`Card\`, and a page has exactly one \`h1\`.
- **Every prop schema is closed** (\`additionalProperties: false\`), including nested objects.
- The profile is validated by the existing React-free core, so the Atlas server, the CLI and MCP run the same check.

**Affected.** New \`packages/ai/src/a2ui/profiles/site-safe.source.json\` and a generated \`site-safe.schema.json\`; \`packages/cli/scripts/gen-a2ui-catalog.mjs\`; \`packages/ai/src/a2ui/core/{spec,validate,schema}.ts\`; \`packages/ai/package.json\` exports (for example \`./a2ui/profiles/site-safe.schema.json\`).

**Effort.** M. **Priority.** P0.

**Acceptance criteria.**
- \`brand-ui a2ui schema --profile site-safe\` prints a draft 2020-12 schema, and the same file ships in the package.
- Every component in the profile has declared props, slots, allowed children, allowed parents, rendering mode and guidance.
- A property test generates random trees: every tree the profile accepts contains no \`className\`, \`style\`, colour literal or unknown key at any depth.
- The validator runs in Node without React, as \`core\` does today, so Atlas can call it on the server.
- Atlas can narrow the profile further (organization allow list) but cannot widen it.

## Proposal 3 — Links: a \`SiteLink\` type and link targets on buttons and cards

**Problem.** The catalog \`Button\` is an action bound to \`on.click\`, with no \`href\` (\`packages/ai/src/a2ui/core/catalog.generated.ts\`). \`ProseLink\` exists in ui but is not a catalog type. A site is pages joined by navigation, calls to action and footer links, so the MVP cannot work without links. Earlier mapping: "its clicks are host actions, so links to pages need defining" (\`elabs-components.md\` §8).

**Proposed change.** New catalog type \`SiteLink\`, rendered with ui \`Button\` (\`asChild\`) or \`ProseLink\`:

\`\`\`json
{ "type": "SiteLink", "props": {
    "to": { "page": "pricing" },
    "variant": "default | secondary | outline | ghost | link",
    "label": "See pricing" },
  "children": ["See pricing"] }
\`\`\`

\`to\` is one of: \`{ "page": "<route id in this site>", "anchor"?: "<section id>" }\`, \`{ "asset": "<atlas asset id>" }\` (opens the asset's reader view), \`{ "external": "https://…" }\` (checked by the Atlas release check, shown with an external-link marker), or \`{ "mailto": "…" }\`. No free \`href\` string, no \`javascript:\`, no \`data:\`. \`Button\` in the profile gets an optional \`to\` with the same shape and drops \`on\` events.

**Affected.** New \`packages/ui/src/components/site-link/\` or a binding in the site catalog; \`catalog.source.json\`; profile from proposal 2.

**Effort.** S. **Priority.** P0.

**Acceptance criteria.**
- A link to a page that does not exist in the site is reported by validation with its path.
- \`javascript:\`, \`data:\` and raw \`href\` are refused.
- Links render as real \`<a href>\` in static output, so they work without JavaScript.
- Keyboard focus is visible, and the link text is never empty (WCAG 2.4.4, 2.4.7).

## Proposal 4 — Site frame: \`SiteHeader\`, \`SiteNav\`, \`SiteFooter\`, \`Section\`

**Problem.** The frame is one of the four parts of a site (\`fable-synthesis-2.md\` §5.1). \`SiteShell\`, \`SiteShellHeader\`, \`SiteShellMain\` and \`SiteShellFooter\` **exist** (ui, added in 6.0.0 per \`packages/marketing/CHANGELOG.md\`) and give landmarks and a skip link, but they are empty containers. The navbar and footer with content exist only as registry blocks \`marketing-navbar-01\` (client: mobile menu in a \`Sheet\`) and \`marketing-footer-01\` (server-safe), joined by \`site-frame\`. There is no \`Section\` component; pages compose \`Stack\` with \`SectionHeader\`.

**Proposed change.**
- **Convert** \`MarketingNavbar\` into a packaged \`SiteNav\` (ui or marketing): props \`brand\` (logo asset reference or \`BrandLogo\`), \`items\` (list of \`SiteLink\` targets, one level of groups), \`actions\` (up to two \`SiteLink\`), \`current\` set by the renderer from the route. Mobile menu keeps the accessible \`Sheet\`.
- **Convert** \`MarketingFooter\` into a packaged \`SiteFooter\`: \`brand\`, \`columns\` of link groups, \`legal\` links, \`note\`. Server-safe.
- **New** \`SiteHeader\`: \`SiteShellHeader\` plus \`SiteNav\`, with the skip link from \`SiteShell\`.
- **New** \`Section\`: a \`<section>\` with optional \`SectionHeader\` (exists), \`tone: "default" | "surface" | "muted" | "brand"\` (token roles only), \`width: "prose" | "content" | "wide"\`, \`spacing: "sm" | "md" | "lg"\`, and an \`id\` for anchors. It gives every band the same rhythm.
- Frame data lives in the site frame, not in each page: navigation and footer are defined once per site.

**Affected.** \`packages/ui/src/components/site-shell/\`; new \`site-nav\`, \`site-footer\`, \`section\`; \`registry/blocks/marketing-navbar-01\`, \`marketing-footer-01\`, \`site-frame\` (blocks can then re-export the packaged components); profile.

**Effort.** M. **Priority.** P0.

**Acceptance criteria.**
- Header, nav, main and footer render the landmarks \`banner\`, \`navigation\`, \`main\` and \`contentinfo\`, with one skip link (WCAG 2.4.1).
- The current page link carries \`aria-current="page"\`, as the navbar block already does.
- The mobile menu works by keyboard, closes on Escape and returns focus.
- \`SiteFooter\` renders on the server with no client JavaScript.
- Changing navigation once changes every page of the site.

## Proposal 5 — Marketing sections as catalog types, and Atlas installs marketing

**Problem.** The eight marketing components exist but none is in the A2UI catalog, and Atlas does not install \`@elabs-ai/components-marketing\` (\`elabs-atlas/package.json\`; \`elabs-components.md\` §3, §10). Their APIs take React nodes (\`Hero.actions\`, \`Hero.media\`, \`CTASection.actions\`, \`LogoStrip.logos\`, \`UseCaseCard.footer\`), which a data tree must express as slots.

**Proposed change.** Add catalog types for the profile, with data-only props and slots:

| Component | Status | Profile props and slots | Phase |
|---|---|---|---|
| \`Hero\` | Exists | \`eyebrow\`, \`title\`, \`description\`; slots \`actions\` (SiteLink, max 2), \`media\` (Image or AtlasEmbed) | MVP |
| \`FeatureGrid\` | Exists | \`columns: 2\|3\|4\`, \`ruled\`; items \`{ title, description, icon?: <icon name> }\` | MVP |
| \`StatsBand\` | Exists | \`stats: [{ value, label, binding? }]\`, values may bind to a table (proposal 9) | MVP |
| \`CTASection\` | Exists | \`title\`, \`description\`; slot \`actions\` | MVP |
| \`LogoStrip\` | Exists | \`caption\`, \`layout: "grid"\`; \`logos\`: image references with alt text. \`marquee\` off by default on sites | v1 |
| \`UseCaseCard\` | Exists | \`title\`, \`description\`, \`tag\`, \`icon\`; slot \`footer\` (SiteLink) | v1 |
| \`TrustStrip\` | Exists | \`facts: [{ id, label, to }]\` using proposal 3 targets instead of free \`href\` | v1 |
| \`GatesBand\` | Exists | Not in the profile: specific to brand-ui's own gates page | — |

Icons are chosen by name from \`@elabs-ai/components-icons\`, never passed as markup. \`animate\` is not exposed to authors; motion follows the theme's motion dial and reduced-motion preference. \`className\` is never exposed.

Atlas installs \`@elabs-ai/components-marketing\` at the same exact version as the other packages, and adds its \`@source\` line.

**Affected.** \`packages/ai/src/a2ui/catalog.source.json\` or a marketing catalog half (as charts and data have: \`packages/charts/src/a2ui/\`, \`packages/data/src/a2ui/\`); \`packages/marketing/src/*\`; \`elabs-atlas/package.json\` and its CSS entry.

**Effort.** M. **Priority.** P0 for the four MVP components, P1 for the rest.

**Acceptance criteria.**
- Each listed component validates in the profile with the props above and refuses \`className\`, \`animate\` and any colour.
- Slot contents are limited to the accepted types.
- Each renders identically in light and dark under three themes, with no change to the stored tree (repeat of the RS-44 theme test).
- Atlas builds with marketing at the pinned version, and the Tailwind output contains the marketing classes.

## Proposal 6 — Image and restricted rich text

**Problem.** \`Image\` (ui) exists with \`alt\`, \`fit\` and \`aspectRatio\`, but is not a catalog type. Catalog \`Text\` is plain text. Sites need images with alt text and simple formatting (bold, links, lists).

**Proposed change.**
- Catalog \`Image\`: \`src\` is an Atlas image reference (\`{ "asset": "<id>" }\` or an uploaded image id owned by the workspace), never an outside URL; \`alt\` required, with \`decorative: true\` as the only way to get an empty alt; \`aspectRatio\` required to avoid layout shift; \`fit\`.
- Catalog \`RichText\`: a restricted Markdown subset (paragraphs, emphasis, strong, lists, \`SiteLink\` targets), rendered by ai \`MarkdownView\` (exists) with raw HTML disabled. Headings stay in \`Heading\` so the outline is controlled.

**Affected.** \`packages/ui/src/components/image/\`, \`packages/ai\` Markdown rendering, profile.

**Effort.** M. **Priority.** P0.

**Acceptance criteria.**
- An image without alt text and without \`decorative: true\` is refused.
- Outside image URLs are refused.
- Raw HTML or script inside rich text is shown as text or refused, never rendered.
- Every image reserves its space before loading (no layout shift from missing dimensions).

## Proposal 7 — Missing site sections: FAQ, testimonials, pricing, steps, team, contact placeholder

**Problem.** Common website sections are missing as packaged components (section 0, finding 4). They exist as token-only registry blocks, which are copied code and cannot be stored in a page under RS-44.

**Proposed change.** Convert blocks into packaged components with data props, and add catalog types:

| Section | Status today | Proposal | Phase |
|---|---|---|---|
| FAQ | Convert: \`marketing-faq-01\` on ui \`Accordion\` (Accordion is in the catalog) | New packaged \`Faq\`: \`items: [{ question, answer: richtext }]\`, optional \`SectionHeader\` | P1 |
| Testimonials / quote | Convert: \`marketing-testimonials-01\`; ui \`ProseBlockquote\` exists | New packaged \`Testimonial\` and \`TestimonialGrid\`: quote, name, role, avatar image reference | P1 |
| Pricing table | Convert: \`marketing-pricing-01\`, \`-02\` | New packaged \`PricingTable\`: plans, features, highlighted plan; prices and features bound to an Atlas table (proposal 9) | P1 |
| Steps / process | ui \`Timeline\` (in catalog) and \`WizardSteps\` exist; block \`marketing-process-01\` | Pattern over \`Timeline\`, no new component unless the pattern falls short | P1 |
| Team | Convert: \`marketing-team-01\` | New packaged \`TeamGrid\` | P2 |
| Contact form | Convert: \`marketing-contact-01\`; ui \`SchemaForm\` exists | New \`FormPlaceholder\`: shows the form's title and fields from a future Atlas form (DG-590) and a note until forms ship; later binds to the form by id | P2 |
| Breadcrumb, in-page menu | ui \`Breadcrumb\`, \`TableOfContents\` exist | Catalog types | P1 |
| Logo strip, trust strip, use-case card | Exist in marketing | Proposal 5 | P1 |

Patterns (saved arrangements of approved components) can cover some of these before a packaged component exists, as \`fable-synthesis-2.md\` §7.3 proposes.

**Affected.** \`packages/marketing/src/\` (new folders), registry blocks as sources, profile.

**Effort.** M overall. **Priority.** P1, contact placeholder P2.

**Acceptance criteria.**
- Each converted component renders the same as its source block in light and dark, checked by screenshot comparison.
- Each has a profile entry, a story that passes axe, and guidance text.
- \`PricingTable\` shows values from a bound table and updates when the table changes, within the pin rules.
- \`FormPlaceholder\` never posts data anywhere until Atlas forms exist.

## Proposal 8 — Asset-embed slots that reference Atlas assets, pinned or following

**Problem.** No catalog type refers to an Atlas asset by id. A2UI charts take inline data (\`elabs-components.md\` §8). Sites are meant to be made of owned assets: "Change one asset. The others follow." (\`fable-synthesis-2.md\` §5.1, §6 scenarios 2 and 8). Atlas already has references by id, pins, stale notices and "Update pins" for documents (DG-469), and reference pins are planned (DG-632).

**Proposed change.** A library-side frame component plus Atlas-side reference types:
- **New** ui \`AssetFrame\`: a presentational frame with \`caption\`, \`source\` line, \`aspectRatio\`, \`state: "ready" | "loading" | "unavailable" | "not-permitted"\`, and an optional "as of <revision>" note for pinned embeds. It draws only tokens and knows nothing about Atlas storage.
- **New** Atlas catalog types, added with \`createA2uiCatalog\`: \`AtlasChart\`, \`AtlasDiagram\`, \`AtlasIllustration\`, \`AtlasDocumentSection\` (MVP); \`AtlasStoryScene\`, \`AtlasWhiteboardTile\` (v1). Common props:

\`\`\`json
{ "type": "AtlasChart", "props": {
    "ref": { "asset": "chart_123", "revision": "pinned | following", "revisionId": "rev_9" },
    "frame": "card | plain",
    "caption": "Pass rate per run",
    "alt": "Bar chart of pass rate per run, all above 95%" } }
\`\`\`

- Rendering reuses what Atlas already draws for each kind. Charts use Atlas's deterministic SVG (\`elabs-atlas/src/document-editor/blocks/chart-svg.tsx\`) or the chart package inside \`StaticChartPreviewProvider\`, so static output is stable.
- Pin rule: MVP reuses the document rule (readers see pinned revisions), as \`fable-synthesis-2.md\` Decision 4 recommends.
- The library owns the frame and its accessibility; Atlas owns resolving ids, permissions and revisions.

**Affected.** New \`packages/ui/src/components/asset-frame/\`; Atlas catalog extension and renderers; profile slot rules (\`Hero.media\`, \`Section\`, \`Card\` accept embeds).

**Effort.** L. **Priority.** P0 for chart, diagram, illustration and document section; P1 for story scene and whiteboard tile.

**Acceptance criteria.**
- An embed stores only an asset id, a revision rule and presentation enums. No copied asset content.
- A pinned embed whose source has a newer revision is reported as stale, with the same meaning as in documents.
- An embed the reader may not see renders the \`not-permitted\` state and never leaks content.
- Every embed has a text alternative.
- Static export draws embeds as static SVG or HTML with no client JavaScript needed to see them.

## Proposal 9 — Table bindings for data components

**Problem.** Catalog \`Table\`, \`AutoGrid\`, \`MetricCard\` and \`MetricGrid\` show inline data. Sites need components that read an Atlas table view by id, so one table can feed several sites (\`fable-synthesis-2.md\` §6 scenario 3). Tables are on Atlas \`main\` but not in rc.5, and placing tables in other assets is planned (DG-593) (\`atlas-reuse.md\`).

**Proposed change.** Add an optional \`binding\` to data components in the profile:

\`\`\`json
"binding": { "table": "tbl_42", "view": "published", "columns": ["plan", "price", "period"],
             "sort": [{ "column": "price", "dir": "asc" }], "limit": 12,
             "format": { "price": "currency:EUR" } }
\`\`\`

Applies to \`Table\` (list), \`DataTableCardList\` (cards, v1), \`MetricCard\` / \`StatsBand\` (single value or aggregate), and \`PricingTable\` (P1). Formatting uses named formats, never custom templates. Table lists stay live as DG-593 defines.

**Affected.** Profile; \`packages/data\` catalog half; Atlas binding resolver.

**Effort.** M. **Priority.** P0 for table list and key figure; P1 for cards and pricing.

**Acceptance criteria.**
- A binding to a column that does not exist, or that the release check marks private, is refused with its path.
- Inline \`rows\` and \`binding\` cannot both be set.
- Bound values are escaped as text.

## Proposal 10 — Token interchange in W3C Design Tokens 2025.10, and a brand theme as data

**Problem.** Token sources use DTCG-style \`$type\` and \`$value\`, but colours are CSS strings such as \`"oklch(0.985 0.002 257)"\` (\`packages/tokens/tokens/themes/light.tokens.json\`), and \`style-dictionary.config.mjs\` says values are opaque strings. The 2025.10 colour format wants an object with \`colorSpace\` and \`components\`. A code search for "2025.10" found nothing (\`elabs-components.md\` §4). Atlas plans design tokens JSON export (DG-628) and design system import (DG-609). Counts differ: 241 names in \`THEME_TOKEN_NAMES\`, 312 CSS variables in the manifest.

**Proposed change.**
1. **New** export and import in the tokens package: \`brand-ui tokens export --format dtcg-2025.10\` and \`brand-ui tokens import <file>\`, with colours as 2025.10 colour objects, aliases as \`{group.token}\`, and round-trip fidelity for the existing CSS strings.
2. **New** \`brand-theme.schema.json\`: an organization brand theme as data, holding token overrides limited to contract names, light and dark values, font files by reference, logo references, and the density, motion and decoration dials. This matches what Atlas already stores (\`elabs-atlas/server/managed/theme-schema.mjs\`: brand-ui token names plus Atlas extension groups).
3. Reuse \`deriveTheme\` to produce a full AA-safe theme from one brand colour, and report contrast pairs that fall below threshold.
4. Publish a mapping table between the 241 contract names and the 312 manifest variables.

**Affected.** \`packages/tokens/scripts/\`, \`packages/tokens/tokens/\`, \`packages/cli\` (\`tokens\` verb), new schema file.

**Effort.** M. **Priority.** P1.

**Acceptance criteria.**
- Export then import then export gives identical token values.
- The export validates against the 2025.10 format definitions for every token type used.
- Import refuses unknown token names and values that are not valid for their type.
- A derived theme passes the existing contrast tests (\`packages/tokens/src/themes-contrast.test.ts\`).

## Proposal 11 — \`brand-ui audit --site\` for stored site trees

**Problem.** \`brand-ui audit\` lints source files for raw colours, arbitrary values and anti-patterns (\`packages/cli/lib/audit.mjs\`: \`raw-hex\`, \`rgb-literal\`, \`arbitrary-color\`, \`arbitrary-radius\`, and others). It reads code, not stored component trees, and \`audit\` is not hosted over MCP (\`packages/cli/README.md\`). Atlas plans \`brand-ui audit --strict\` as the definition of done for document web presentation (\`elabs-components.md\` §7).

**Proposed change.** New mode \`brand-ui audit --site <file.json> [--profile site-safe] [--json]\` that checks a stored site or page tree:
- \`site-unknown-component\`: type not in the profile.
- \`site-unapproved-component\`: type in the library but not approved for sites.
- \`site-raw-colour\`: any colour literal or paint key at any depth, including chart specs.
- \`site-arbitrary-class\`: \`className\`, \`style\`, Tailwind arbitrary values.
- \`site-raw-markup\`: HTML elements, \`dangerouslySetInnerHTML\`, script.
- \`site-slot-violation\`, \`site-parent-violation\`, \`site-heading-order\`.
- \`site-link-target\`: broken or unsafe link.
- \`site-missing-alt\`.
- \`site-deprecated-component\`: warning with replacement.

It reuses the proposal 2 validator, so CLI, MCP and the Atlas server give the same result. Output is \`path rule message fix\`, and the fix names the approved alternative. Also offer it as a \`site\` verb of the local MCP \`audit\` tool.

**Affected.** \`packages/cli/lib/audit.mjs\`, \`packages/cli/bin/brand-ui.mjs\`, \`packages/cli/lib/mcp.mjs\`, fixtures.

**Effort.** M. **Priority.** P0.

**Acceptance criteria.**
- Exit code 1 on any error; warnings never fail.
- The five RS-44 attacks and an unapproved component each produce their rule id and path.
- Running it on the same tree in the CLI and through the validator library gives identical findings.
- Every refusal names an approved alternative.

## Proposal 12 — Static rendering and server rendering of site trees

**Problem.** Published bundles carry \`"use client"\`, and \`A2uiSurface\` is a client component (\`packages/ai/src/a2ui/a2ui-surface.tsx\`). Only icons and, per the docs, marketing are server-renderable in full, plus a few server-safe entry points (\`docs/CONSUMING.md\`). \`LogoStrip\` contradicts that claim (section 0, finding 3). The MVP includes a static ZIP export (\`fable-synthesis-2.md\` §5). Charts animate unless stilled, which is why Atlas draws its own SVG for documents (\`elabs-atlas/docs/brand-ui-updates.md\`).

**Proposed change.**
1. **New** server entry \`@elabs-ai/components-ai/a2ui/static\`: \`renderSurfaceToHtml(tree, { profile, theme, catalog })\` that renders a validated site tree to HTML with \`react-dom/server\`, with no hydration needed for pages without interactive parts.
2. Mark which profile components are static-safe. Interactive ones (mobile nav, FAQ accordion, tabs, marquee) ship a small, shared progressive-enhancement script owned by the library, or use native elements (\`<details>\` for FAQ) so content is readable without JavaScript. Site authors never add script.
3. Still charts in static output through \`StaticChartPreviewProvider\`, once the upstream fix for Atlas's charts patch lands (proposal 16).
4. Write the resolved theme CSS, including the organization's overrides, into the export, so a static site looks the same offline (\`fable-synthesis-2.md\` §7.4, "The static export must carry the resolved tokens").
5. Correct the \`docs/CONSUMING.md\` statement about marketing, or make \`LogoStrip\` server-safe in grid layout.

**Affected.** \`packages/ai/src/a2ui/\`, \`packages/ai/package.json\` exports, \`packages/marketing/src/logo-strip/\`, \`docs/CONSUMING.md\`, charts static preview.

**Effort.** L. **Priority.** P0 for static export of MVP components; P1 for interactive enhancement.

**Acceptance criteria.**
- Every MVP profile component renders to HTML in Node without a browser.
- With JavaScript off, all text, images, links and embeds are visible and usable.
- Static HTML for the same tree, theme and library version is byte-identical across runs.
- The exported CSS contains the resolved organization tokens.

## Proposal 13 — Page-level SEO and WCAG 2.2 AA checks

**Problem.** Every story runs axe as a blocking check, and themes meet AA contrast (\`README.md\`, \`docs/GATES.md\`). Component checks do not guarantee an accessible composed page, and uploaded images are not theme-checked (\`elabs-components.md\` §5, §10; \`fable-synthesis-2.md\` §7.4). Pages also need titles, descriptions and metadata for link previews.

**Proposed change.**
- Page metadata in the site frame: \`title\`, \`description\`, \`lang\`, social preview image (Atlas image reference), \`noindex\` default for non-public releases.
- Library rules that make pages accessible by construction: one \`h1\` per page (the \`Hero\` or first \`Heading\`), heading levels that do not skip, landmarks from the frame, visible focus, target size, reduced motion.
- **New** \`checkSitePage(html)\` that runs axe with WCAG 2.2 AA tags on the rendered page, checks heading order, link text, alt text and colour contrast of the resolved theme, and returns findings with node paths. Atlas runs it in \`site\` \`check\` before release.

**Affected.** New check module in \`packages/cli\` or \`packages/ai\`; frame components; profile \`a11y\` fields.

**Effort.** M. **Priority.** P0 for metadata, alt text, headings and landmarks; P1 for the full rendered-page AA audit.

**Acceptance criteria.**
- Every shipped site template passes axe WCAG 2.2 AA in light and dark.
- A page with two \`h1\` elements or a skipped heading level is reported.
- Each page has a title and \`lang\`.
- Keyboard users can reach every link and control, with visible focus (WCAG 2.4.7, 2.4.11).

## Proposal 14 — Manifest and MCP: list approved site components with usage guidance

**Problem.** Assistants can read the library through the CLI, the MCP server at elabs-ai.com/mcp and \`brand-ui.manifest.json\`. The manifest's component entries are \`name\`, \`kind\` and \`module\`; intent text (purpose, pairsWith, antiPatterns) exists per component. The \`a2ui\` MCP tool lists catalog types. None of these says which components are approved for sites, how they compose, or which Atlas references they accept. \`fable-synthesis-2.md\` §7.2 asks \`site\` \`catalog\` to return approved components, patterns and templates with schemas, and §8 gives the reuse order.

**Proposed change.**
1. Add a \`sites\` section to \`brand-ui.manifest.json\`: profile version, approved components with phase, status (\`approved\`, \`deprecated\`, \`planned\`), slots, parents, and guidance.
2. Extend the MCP \`a2ui\` tool with \`profile: "site-safe"\` on \`catalog\`, \`schema\` and \`validate\`, and add \`validate\` output that names the approved alternative.
3. Guidance per component: when to use it, when not to, a minimal valid example, and composition rules ("one Hero per page", "CTA at the end").
4. Atlas \`site\` \`catalog\` serves this profile, narrowed by the organization's approved patterns and templates, so every assistant sees the same list.

**Affected.** \`scripts/gen.mjs\` or the manifest generator, \`brand-ui.manifest.json\`, \`packages/cli/lib/mcp.mjs\`, \`packages/cli/lib/a2ui.mjs\`.

**Effort.** M. **Priority.** P0.

**Acceptance criteria.**
- An assistant can fetch the full site-safe list with schemas and guidance in one MCP call.
- The manifest, the schema and the validator agree on the approved set, checked by a test.
- Each approved component has guidance and one valid example that passes validation.

## Proposal 15 — Versioning and rollout of component and token changes

**Problem.** Versions are lockstep, changesets record patch, minor and major, and deprecations land in a minor and are removed in the next major (\`docs/RELEASING.md\`, \`docs/DEPRECATION.md\`). Atlas pins exact versions, so a library change reaches sites only with an Atlas release (\`elabs-atlas/docs/brand-ui-updates.md\`). Design-token changes follow Atlas design review with an impact report (DG-326). There is no machine-readable statement of what a catalog change breaks in stored site trees, and no impact report for library changes.

**Proposed change.**
1. Version the \`site-safe\` profile separately (\`profileVersion\`, semver) and record the library version it was built from.
2. **New** \`brand-ui a2ui diff <from> <to> --profile site-safe --json\`: lists added, deprecated, changed and removed components, props and enum values, and marks each as compatible or breaking.
3. **New** migration notes per breaking change, and codemods where a stored tree can be rewritten safely.
4. Atlas impact report for a library upgrade: count sites and pages per affected component (the "Used in" idea extended to components, \`fable-synthesis-2.md\` §5.4), re-run \`audit --site\` and the drawn proof on each, and show samples before and after. Released sites move only after review.
5. Deprecation in the profile: a deprecated component stays valid with a warning and names its replacement, as the A2UI validator already does for deprecated props.

**Affected.** \`packages/cli\`, profile generator, changelogs; Atlas upgrade flow.

**Effort.** M. **Priority.** P1.

**Acceptance criteria.**
- The diff between two released versions lists every breaking catalog change, checked against the changelogs.
- A stored site using a removed component is reported before upgrade, never silently redrawn.
- The impact report lists every affected site and page.

## Proposal 16 — Upkeep: return Atlas's patches upstream and name a maintainer

**Problem.** Atlas carries local patches for the editor and charts packages at 6.1.0, including still drawings inside \`StaticChartPreviewProvider\` (\`elabs-atlas/docs/brand-ui-updates.md\`). The library's last commit on \`main\` is 7 October 2026 (\`elabs-components.md\` §6). Sites would add new catalog, marketing and static-rendering work on top.

**Proposed change.** Upstream the chart and editor fixes, especially still rendering, which static export needs. Name who maintains the library and agree a release rhythm for the Sites work.

**Affected.** \`packages/charts\`, \`packages/editor\`; Atlas \`patches/\`.

**Effort.** M. **Priority.** P1.

**Acceptance criteria.**
- A released library version passes Atlas's patch tests without the patches, so Atlas can drop them.
- A named maintainer and release plan exist for proposals 1 to 15.

---

## 2. Suggested order

1. **Before the Sites MVP:** proposals 1, 2, 3, 4, 5 (MVP components), 6, 8 (MVP embeds), 9 (list and key figure), 11, 12 (static MVP), 13 (P0 part), 14.
2. **Sites v1:** proposals 5 (rest), 7 (P1), 8 (story, whiteboard), 9 (cards, pricing), 10, 13 (full AA), 15, 16.
3. **Later:** contact form binding once Atlas forms ship, team grid, maps.

## 3. Decisions for the owner

1. Ship the catalog fix (proposal 1) in a minor as "accepted with warning", or wait for the next major? Recommendation: refuse paint props in the \`site-safe\` profile now, and deprecate them in the general A2UI catalog until the next major.
2. Put the new site primitives in \`marketing\` or \`ui\`? Recommendation: frame components (\`SiteNav\`, \`SiteFooter\`, \`Section\`) in ui next to \`SiteShell\`; content sections in marketing.
3. Who maintains elabs-components, and when is the next release (proposal 16)?

# Citations

- Filed on 29 December 2026 from `elabs-components-proposal.md`, in research topic [RS-52 Atlas Sites](../topic.md).
- `atlas-reuse.md` in the text above is [How the Atlas way of working adds value to Sites: reuse of assets, tables and design systems](2026-12-29-atlas-reuse.md).
- `elabs-components.md` in the text above is [elabs-components: what the owned component library adds to Atlas Sites](2026-12-29-elabs-components.md).
- `fable-synthesis-2.md` in the text above is [Atlas Sites: final strategy](2026-12-29-fable-synthesis-2.md).
- External sources are linked or named where they are used above.
