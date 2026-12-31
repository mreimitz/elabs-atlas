---
type: "Research Note"
title: "elabs-components: what the owned component library adds to Atlas Sites"
description: "Describes the elabs-components library (framework, license, inventory, tokens, accessibility, maturity), how Atlas uses it today, and how the proposed Sites components map to it."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-29T16:01:27Z"
status: "review"
---

# elabs-components: what the owned component library adds to Atlas Sites

Research date: 29 December 2026. Read through the GitHub connector, without cloning.
Main source: https://github.com/mreimitz/elabs-components at `main`, commit `f327bf0c` (7 October 2026).
Unprefixed paths are in elabs-components. Atlas paths are prefixed with `elabs-atlas/`. Workbench paths are prefixed with `elabs-ai-workbench/`.
**Judgment** marks analysis or a recommendation.

## 1. What it is

- `elabs-components` is **brand-ui**, "a source-owned, token-driven React component system" for dashboards, data grids, AI chat clients, node canvases, maps, code editors and marketing pages. Every component renders through one semantic token system, so rebranding is "a stylesheet change — never a component change". (`README.md`)
- The README also says it is a presentation layer, **not** "a finished, single-brand visual identity or a locked component library": components are source people may read and edit (`README.md`, "Scope"; `docs/DECISIONS.md` D5). Atlas adds the organization brand, the review and the lock on top.
- Two ways to consume it: import stable versioned packages, or copy blocks from a shadcn-compatible registry and edit the copy (`README.md`; `docs/DECISIONS.md` D4).
- Agents can read it through the `brand-ui` CLI, a hosted MCP server at `https://elabs-ai.com/mcp`, a local MCP server (adds `audit`), `https://elabs-ai.com/llms.txt`, and the generated `brand-ui.manifest.json`. Documentation and live examples are at https://elabs-ai.com and https://elabs-ai.com/storybook (`README.md`).

## 2. Framework and license

- Framework: React 19, TypeScript, Tailwind CSS v4, Radix UI, Storybook 10, Vitest, pnpm + Turborepo (`README.md`). The README asks consumers for React 19 and `react-dom`; the generated manifest records a wider peer range for ai, react `^18.2.0 || ^19.0.0` (`brand-ui.manifest.json`).
- Dependencies flow one way: tokens → ui/icons → everything else, enforced by `pnpm check --rule dep-direction` (`README.md`).
- License: **MIT**, copyright 2026 Manuel Reimitz (`LICENSE`, matching all fourteen published `packages/*/package.json`). The two private config packages are marked UNLICENSED. Third-party material is credited in `ATTRIBUTION.md`. Atlas is Apache-2.0 and records elabs as MIT material (`elabs-atlas/package.json`, `elabs-atlas/NOTICE`). Atlas credits shadcn/ui and Radix UI as the library's UI foundation (`elabs-atlas/README.md`).
- Browser floor: Chrome/Edge 119, Safari 16.4, Firefox 128 (`README.md`, `docs/BROWSER-SUPPORT.md`).

## 3. Component inventory

The README counts **475 components across 13 packages**: tokens 2, icons 32, ui 141, data 16, ai 75, flow 23, maps 18, charts 105, marketing 8, editor 7, viewer 5, terminal 17, process 26. The fourteenth published package is the CLI (`README.md`).

| Package (`@elabs-ai/components-*`) | Contents | Atlas installs it |
|---|---|---|
| tokens | Semantic tokens, themes, `ThemeProvider`, density/motion/decoration dials | Yes, 6.1.0 |
| ui | Application components: buttons, forms, navigation, tables, shells, `SiteShell`, `PageShell`, `TopNav`, `Breadcrumb`, `Image`, `Carousel`, `ProseBlockquote` | Yes, 6.1.0 |
| icons | Icons and `BrandLogo` | Yes, 6.1.0 |
| data | `DataTable`, `AutoGrid`, `DataTableCardList`, filters | Yes, 6.1.0 |
| ai | Chat and agent surfaces, A2UI renderer, `MarkdownView`, `Gallery`, `Artifact`, `AssetPreview` | Yes, 6.1.0 |
| flow | React Flow canvas | Yes, 6.1.0 |
| charts | 105 chart components per README, including spec-driven `AutoChart` | Yes, 6.1.0 |
| editor | Monaco code editor, Markdown editor and parser | Yes, 6.1.0 |
| cli | `brand-ui` CLI and MCP server | Yes, 6.1.0 (dev) |
| marketing | `Hero`, `FeatureGrid`, `StatsBand`, `CTASection`, `LogoStrip`, `TrustStrip`, `UseCaseCard`, `GatesBand` | **No** |
| maps | Token-driven MapLibre maps | **No** |
| viewer, terminal, process | Document viewer, terminal surfaces, process mining | **No** |

Sources: `README.md`, `brand-ui.manifest.json`, `packages/marketing/src/`, `elabs-atlas/package.json`.

There are three different levels of availability:

1. **Packaged React components**: the 475 components developers import as code.
2. **A2UI catalog**: the subset an agent may emit as JSON data. `packages/ai/src/a2ui/catalog.source.json` has **71 types**: 64 base types (layout `Stack` and `Grid`, plus ui) and 7 separate chart/data types (6 charts, 1 data) that an app merges with `createA2uiCatalog`. `apps/docs/stories/Generative-UI-A2UI.mdx` lists the 64. Atlas RS-44 recorded 70 types on library 6.0.0; the current list was not diffed against 6.0.0, so the reason for the difference is unverified.
3. **Registry blocks**: 245 copy-own blocks and 9 templates (`brand-ui.manifest.json`, `registry/blocks/`). These include many website blocks: `site-frame`, `landing-page`, `product-landing-page`, `pricing-page`, `marketing-navbar-01`, `marketing-footer-01`, `marketing-pricing-01`, `marketing-pricing-02`, `marketing-faq-01`, `marketing-testimonials-01`, `marketing-process-01`, `media-gallery-01`. They are copied code, not catalog types (`elabs-atlas/planning/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-pages-always-on-theme.md`).

### A2UI

An agent writes JSON naming catalog types; `<A2uiSurface>` validates and renders it with real components. The validator refuses unknown types and props, and never accepts `className` or `style`. Actions go back to the host app. Its core validator contains no React, and the CLI and hosted MCP use the same validator (`packages/ai/src/a2ui/core/index.ts`, `docs/DECISIONS.md`). An app can add its own types with `createA2uiCatalog` and `defineA2uiType` (`apps/docs/stories/Generative-UI-A2UI.mdx`). The same docs name `JSXPreview` as a more flexible, less safe escape hatch; Sites should not expose it (judgment).

## 4. Design tokens and theming

- Tokens are "the brand contract". They cover surfaces, text, brand and status colours, borders and focus, navigation, flow, chat, twelve chart colours plus ordered chart ramps, and radii (`docs/TOKEN_GUIDELINES.md`, `packages/tokens/src/themes.css`).
- Counts differ by definition: the README says the theme token contract `THEME_TOKEN_NAMES` has **241 tokens**; `brand-ui.manifest.json` lists **312** CSS variables (`tokens`). Atlas uses the 241-token contract (`elabs-atlas/pack/neutral/theme/tokens.generated.json`, `elabs-atlas/server/managed/theme-schema.mjs`).
- A theme is a `[data-theme]` block covering the contract, registered with `defineTheme` and `ThemeProvider`. The set is open. Built-in reference themes are light and dark. Three independent dials: density (compact, comfortable, spacious), motion (system, reduced, full) and decoration (0–10) (`README.md`, `packages/tokens/src/theme-provider.tsx`, `docs/ADR/0029-open-theme-registry.md`).
- Eight additional theme families are in `themes/`: ClickHouse, Graphite, Heap, Claude, Ocean, Salesforce, Snowflake and one named after a business-intelligence vendor (its name is left out here: the organization-words guard, `pnpm words:check`, keeps it out of core files). They are copied into an app and are not published with the npm packages (`themes/README.md`).
- **W3C Design Tokens:** token sources use DTCG JSON with `$type`, `$value` and `$description` (`packages/tokens/tokens/themes/light.tokens.json`, `packages/tokens/scripts/extract-tokens.mjs`) and Style Dictionary v5 builds them into CSS (`packages/tokens/style-dictionary.config.mjs`, which says values are opaque CSS strings). Colours are stored as CSS strings such as `"oklch(0.985 0.002 257)"`. The W3C 2025.10 Color Module requires an object with `colorSpace` and `components` (https://www.designtokens.org/TR/2025.10/color/), and aliases use `{token}` references (https://www.designtokens.org/TR/2025.10/format/). A code search for "2025.10" in the repository returned nothing. **Conclusion:** partial alignment; the naming convention is DTCG, but full 2025.10 conformance is not shown. Atlas roadmap item DG-628 plans CSS variables, design tokens JSON and a brand pack export (`atlas-reuse.md`).

## 5. Accessibility

- Every Storybook story runs axe in a real browser as a blocking check, against a baseline that can only shrink (`README.md`). The README reports 294 unit test files and 254 browser story files; these were not rerun.
- Contrast: WCAG AA body text (4.5:1) and 3:1 non-text contrast per theme (`README.md`, `docs/TOKEN_GUIDELINES.md`, `packages/tokens/src/themes-contrast.test.ts`).
- Motion honours reduced-motion preferences (`README.md`, `packages/tokens/src/use-reduced-motion.test.tsx`). `SiteShell` renders a skip link for keyboard users, citing WCAG 2.4.1 (`packages/ui/src/components/site-shell/site-shell.tsx`).
- Judgment: component-level tests do not guarantee that a whole composed page is accessible, so Sites still need their proposed release check.

## 6. Maturity

- Created 16 August 2026. Public. Version **6.1.0**: root `package.json` and all fourteen published packages. Latest GitHub release `@elabs-ai/components-process@6.1.0`, published 7 October 2026, 14:40 CEST.
- Last commit on `main`: `f327bf0c`, 7 October 2026, 14:11 CEST, merge of PR #634 (release). Other listed branches checked (`feat/pages-section-and-blocks`, `agents/wave-1`, `claude/charming-faraday-s7ahro`) last changed in September 2026.
- GitHub reports 1 star and 151 open issues and pull requests combined. The README says the API is not frozen and breaking changes go out as majors.
- Judgment: substantial in code, tests and documentation, but the library has had no commit to `main` for almost three months, while Atlas has continued to change. Atlas adopted 6.1.0 on 20 December 2026.

## 7. How Atlas consumes it today

- Atlas installs nine exact-pinned 6.1.0 packages from public npm: ai, charts, data, editor, flow, icons, tokens, ui, and cli as a dev dependency (`elabs-atlas/package.json`). Atlas README calls it Atlas's "shared interface" (`elabs-atlas/README.md`).
- An upgrade reaches users only when Atlas changes the pinned version and ships a release. Design-token changes are different: those live in Atlas design systems and follow Atlas's own review (`elabs-atlas/docs/brand-ui-updates.md`, `elabs-atlas/server/managed/theme-schema.mjs`).
- Atlas carries two local patches, for the editor and charts packages, plus a compatibility layer in `src/compat/`. The 6.1.0 release fixed none of the chart patch's issues (`elabs-atlas/docs/brand-ui-updates.md`, `elabs-atlas/src/compat/README.md`).
- Documents use shared brand blocks: `DataTable` for data tables and `MetricCard` for metrics, drawn the same way in the editor, preview, published view and print (`elabs-atlas/src/document-editor/blocks/brand-block-views.tsx`). Stories import the same ui package, for example `Text` in `elabs-atlas/src/story/story-markdown.tsx` and `StatePanel` in `elabs-atlas/src/story-player/adapters/scene-stage.tsx`.
- Atlas document charts draw a deterministic in-house SVG with the brand chart tokens, because the published chart components measure their container and animate, giving different drawings in editor, paged view and PDF (`elabs-atlas/docs/brand-ui-updates.md`, `elabs-atlas/src/document-editor/blocks/chart-svg.tsx`).
- Atlas themes store overrides limited to the brand-ui token names plus Atlas extension groups (`elabs-atlas/server/managed/theme-schema.mjs`, `elabs-atlas/pack/neutral/theme/tokens.generated.json`).
- Atlas already plans document web presentation from brand-ui only, with `brand-ui audit --strict` as the definition of done. That page also mentions the marketing package (`elabs-atlas/planning/Research/RS-20-web-document-presentation-role/outputs/2026-10-25-web-document-presentation-concept.md`).
- RS-44 (owner decision, 17 December 2026): pages are trees of elabs catalog components as A2UI surfaces, plus tables and formulas. A test page followed three themes unchanged. The library refused inline styles, class names, HTML elements and inner HTML, but let five kinds of custom colour through (`Slider.thumbProps`, `Gauge.activeFill`, chart notes, and two chart cases). Atlas therefore needs its own three locks (`elabs-atlas/planning/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-pages-always-on-theme.md`). Searching Atlas for `A2uiSurface` found it only in research and a research prototype, not in a shipped page type.

### elabs-ai-workbench

- https://github.com/mreimitz/elabs-ai-workbench is a separate local tool for testing MCP servers and Agent Skills across multiple LLM providers (`elabs-ai-workbench/README.md`). Last commit 6 November 2026. GitHub reports no repository license.
- It relates as a **second consumer** of brand-ui: it pins `@elabs-ai/components-cli` 6.1.0 (`elabs-ai-workbench/package.json`), carries generated brand-ui context (`elabs-ai-workbench/docs/brand-ui-context.md`), and recorded upstream issues that earlier library releases fixed, such as contrast failures (`elabs-ai-workbench/docs/BRAND-UI-UPSTREAM-ISSUES.md`).
- Judgment: it could later host the cross-model test in which several assistants build the same Atlas site. No code search result links Atlas to this repository.

## 8. Mapping proposed Atlas Sites components to elabs-components

Statuses are a mapping judgment: **Available** = in the A2UI catalog now; **Expose** = packaged component exists but is not in the catalog; **Convert** = only a copy-own registry block exists; **Adapt** = visual component exists but needs an Atlas-specific binding; **New** = Atlas must add an asset-reference type.

| Atlas Sites component | Phase | elabs source | Status |
|---|---|---|---|
| Site header with navigation | MVP | ui `SiteShell`, `SiteShellHeader`, `TopNav`, `NavigationMenu`; registry `marketing-navbar-01`, `site-frame` | Expose, and bind to site routes |
| Footer | MVP | ui `SiteShellFooter`; registry `marketing-footer-01` | Expose |
| Breadcrumb | v1 | ui `Breadcrumb` | Expose |
| In-page section menu | v1 | ui `TableOfContents` | Expose |
| Page | MVP | ui `PageShell`, `SiteShell` | Expose |
| Section | MVP | A2UI `Stack` + `SectionHeader` | Compose; no general `Section` type in the catalog |
| Columns | MVP | A2UI `Grid` (1–4 columns, collapses on narrow screens), `BentoGrid` | Available |
| Stack | MVP | A2UI `Stack` | Available |
| Divider | v1 | A2UI `Separator` | Available |
| Tabs | v1 | A2UI `Tabs` and its subparts | Available |
| Hero | MVP | marketing `Hero` | Expose; Atlas does not install marketing |
| Heading | MVP | A2UI `Heading` | Available |
| Text (Markdown subset) | MVP | A2UI `Text` is plain text; ai `MarkdownView`, ui `ProseText` and `ProseLink` | Adapt for a restricted Markdown subset |
| Image | MVP | ui `Image` | Expose, and bind to Atlas images |
| Card | MVP | A2UI `Card` and its subparts | Available |
| Card grid | MVP | A2UI `Grid` or `BentoGrid` with `Card` | Available by composition |
| Callout | MVP | A2UI `Alert`, `AlertTitle`, `AlertDescription` | Available |
| Call-to-action band | MVP | marketing `CTASection` | Expose; Atlas does not install marketing |
| Button | MVP | A2UI `Button` | Available; its clicks are host actions, so links to pages need defining |
| Gallery | v1 | ai `Gallery`; ui `Carousel`; registry `media-gallery-01` | Expose |
| Quote | v1 | ui `ProseBlockquote`; registry `marketing-testimonials-01` | Expose |
| FAQ | v1 | A2UI `Accordion` and its subparts; registry `marketing-faq-01` | Available by composition; a dedicated FAQ would be a conversion |
| Steps | v1 | A2UI `Timeline`; ui `WizardSteps`; registry `marketing-process-01` | Partial: compose or convert |
| Logo strip | v1 | marketing `LogoStrip` | Expose; Atlas does not install marketing |
| Badge | v1 | A2UI `Badge`, `StatusBadge` | Available |
| Table as list | MVP | A2UI `Table`, `AutoGrid` | Adapt to reference an Atlas table by id |
| Key figure | MVP | A2UI `MetricCard`, `MetricGrid` | Available; adapt to read Atlas data |
| Saved chart | MVP | A2UI `AutoChart`, `ChartCard` take inline data; Atlas has its own chart SVG | New Atlas reference type; reuse existing Atlas chart rendering |
| Table as cards | v1 | data `DataTableCardList` | Expose and adapt |
| Pricing table | v1 | registry `marketing-pricing-01`, `marketing-pricing-02`, `pricing-page` | Convert and bind to an Atlas table |
| Diagram, illustration, document section, story scene or player, whiteboard tile | MVP / v1 | No A2UI type references an Atlas asset by id | New Atlas reference types via `createA2uiCatalog` |

Templates: the library has a `marketing` starter template and registry pages `product-landing-page`, `landing-page` and `pricing-page`, which can be converted into Atlas templates. No dedicated partner microsite, report or event template was identified under those names.
Later additions: maps (`components-maps`), form controls (many are already in A2UI, plus ui `SchemaForm`) and search (ui `Command`, data filters) exist as building blocks.

## 9. What it adds to Sites (judgment based on the above)

- **An owned component library any AI composes from.** Atlas does not need to build a website component set from scratch. The A2UI format already lets any assistant describe a page as data, and MCP already serves the real props to assistants. Atlas adds asset ownership, review and publishing, which the presentation-only library does not provide.
- **One change applied everywhere.** Changing a semantic token changes every component that reads it, in every theme mode. Atlas's reviewed design system (DG-326), folder design systems (DG-611) and on-brand rules (DG-610) decide when and where that change reaches users. Component code fixes reach all sites through an Atlas release.
- **Consistency across sites, documents and stories.** Atlas documents and stories already use these packages and the same token contract. Sites extend that contract to the web.
- **Shared accessibility and branding checks.** Sites inherit the library's component tests, contrast gates and focus rules.

## 10. Gaps to close

1. **Expose more of the library to AI.** Marketing components are entirely absent from the A2UI catalog, as are `SiteShell`, images, breadcrumbs and galleries. Add a curated, token-only set.
2. **Install the marketing package** in Atlas, or decide to rebuild its parts from installed packages, at the same pinned version.
3. **Convert registry blocks** such as pricing, FAQ and landing pages into approved catalog patterns. Copying block code into individual pages would contradict RS-44.
4. **Add Atlas asset and table references.** Existing A2UI charts and grids receive inline data. Sites need nodes that name an Atlas asset or table by id, with pin or follow.
5. **Server-side checks.** Reuse the React-free validator on the Atlas server, add the RS-44 allow list and drawn proof, and remove the paint-capable settings from the library catalog as RS-44 proposes.
6. **Static export and server rendering.** Most published bundles carry `"use client"`; only icons and marketing are server-renderable in full, plus a few server-safe entry points (`docs/CONSUMING.md`). Static sites and exports need a tested rendering path, including Atlas's deterministic chart SVG.
7. **Token interchange.** Add an export and import that conforms to W3C Design Tokens 2025.10, aligned with Atlas DG-628.
8. **Library maintenance.** Return Atlas's local editor and chart patches upstream, and decide who maintains the library before Sites depends on new marketing and catalog work.
9. **Accessibility of whole pages and uploaded images.** Atlas notes that uploaded images are not checked against the theme (`fable-synthesis-2.md`). Test composed pages, not only components.

## 11. Comparison with alternatives

| Alternative | What it offers | Difference from elabs-components + Atlas |
|---|---|---|
| Webflow Shared Libraries | Shares components, variables and assets across sites; updates cascade after designers accept them. https://webflow.com/feature/shared-libraries | Strong on design reuse, but inside Webflow's hosted product. Webflow code export omits CMS content, forms, search and localization (`commercial.md`). elabs is MIT-licensed code; Atlas adds references to owned data assets and review across asset kinds. |
| Framer shared components | Library components are available across a workspace's projects, with an Update button and undo. https://www.framer.com/help/articles/sharing-components/ | Vendor-hosted and has no HTML export for self-hosting (`commercial.md`). |
| shadcn/ui | Open code distribution platform: developers copy component code into their app and modify it. https://ui.shadcn.com/docs | elabs itself builds on shadcn/ui and Radix UI and offers a compatible registry. It also ships versioned packages and an agent-readable data catalog. Judgment: independently edited copies can drift; versioned packages give Atlas one common source for every site. |
| Storybook-based design systems | Storybook documents and tests components in isolation, with interaction, accessibility and visual tests. https://storybook.js.org/docs/get-started/why-storybook | elabs already uses Storybook 10 for this. Storybook is complementary tooling for developers; by itself it does not define an agent-writable page format, link content assets or publish sites (judgment). |

## 12. Positioning implication (judgment)

On the design-system axis, Atlas Sites belongs at the top because three layers owned together work as one: the elabs component library, the reviewed Atlas design system, and referenced Atlas assets. Webflow and Framer remain high on design reuse. The comparison should credit Open Artifacts, which also describes design systems. This position describes the proposed Sites feature; the page type and the mapping above are not built yet.

# Citations

- Filed on 29 December 2026 from `elabs-components.md`, in research topic [RS-52 Atlas Sites](../topic.md).
- `commercial.md` in the text above is [Atlas: commercial landscape for AI-built artifacts and small websites](2026-12-29-commercial.md).
- `atlas-reuse.md` in the text above is [How the Atlas way of working adds value to Sites: reuse of assets, tables and design systems](2026-12-29-atlas-reuse.md).
- `fable-synthesis-2.md` in the text above is [Atlas Sites: final strategy](2026-12-29-fable-synthesis-2.md).
- External sources are linked or named where they are used above.
