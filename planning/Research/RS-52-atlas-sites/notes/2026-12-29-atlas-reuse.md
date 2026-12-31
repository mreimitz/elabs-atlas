---
type: "Research Note"
title: "How the Atlas way of working adds value to Sites: reuse of assets, tables and design systems"
description: "Shows with evidence from the repository which reuse mechanisms Atlas has today, how they give Sites its value, which building blocks are missing, and the risks."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-29T16:01:27Z"
status: "review"
---

# How the Atlas way of working adds value to Sites: reuse of assets, tables and design systems

Research for Atlas (https://github.com/mreimitz/elabs-atlas), 29 December 2026. Owner's question (29 Dec, 12:3x CET): *"deep research how the atlas way of working will add value here. Reusing tables and other assets, reuse the standard component library to ensure UI consistency across all sites etc."*

Inputs: the Atlas repository, read through the GitHub tools on `main` and at the 0.1.0-rc.5 commit `f539e646` (not cloned); the earlier reports `oss.md`, `commercial.md` and `pain.md` in this folder; and public web pages on reuse in design systems, CMS and site builders.

Conventions:
- **Repo paths** are paths in `mreimitz/elabs-atlas` on `main` unless marked rc.5.
- **Judgment** marks my own analysis rather than a sourced fact.
- **Competitor limits** are read from the earlier reports. "Not described" means the report did not find the feature; it does not prove the feature is missing.

---

## 0. Summary

1. **Atlas already has most of the reuse machinery a Sites asset would need.** Assets name each other by id (`ref: ws/<id>`). Embeds in documents and stories are pinned to a revision when saved, and stale pins are shown to the author with an "Update pins" action. A "Used in" list and inbox notes track where an asset appears. One reviewed design system (theme package) styles every asset, and approved content stays "as approved". Proposals, review and publication are shared by every kind.
2. **Shipped status differs by version.**
   - **0.1.0-rc.5** (the published candidate) has diagrams, documents, charts, illustrations, stories and whiteboards, plus themes and design review. It has **no tables**: `docs/table-format.md` and `schema/table.v1.json` are absent from its tree.
   - **main** (845 commits ahead of rc.5, last push 23 Dec 2026) adds tables, linked tables (links, lookups, rollups), workbooks and table publishing, all marked done. It also adds much of the design-system work.
   - **Still planned:** forms and polls (DG-590), tables placed in documents, stories, charts and whiteboards (DG-593), and "pins on every reference" (DG-632).
3. **The owner already decided how pages should work.** On 2026-12-17 the owner decided that a page is "a tree of catalog components (A2UI surface, shipped in `@elabs-ai/components-ai`), plus the tables it reads and writes … It holds no HTML, style sheet or script" (`planning/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-pages-always-on-theme.md`). That decision is the natural base for Sites. No `page` kind exists in the code yet.
4. **The distinctive value is composition under governance, not hosting.**
   - One table, chart or diagram can feed many sites.
   - Every site is built only from approved components and the design system, so the look does not depend on which model wrote it.
   - One reviewed change reaches every site that uses it, and "Used in" shows the impact first.
   - Publishing checks what a site embeds.
5. **Outside evidence supports this.**
   - Webflow Shared Libraries, Framer shared components, Contentful and Sanity references, Notion synced blocks, Coda cross-doc tables and Observable imports all sell "change once, update everywhere".
   - zeroheight's 2026 AI survey reports that **59% of design-system teams see UI that bypasses the design system**, and 50% say other teams' AI use is creating problems.
   - None of the AI site publishers in the earlier reports describes sites composed from separately owned, linked assets (`oss.md` §3, `commercial.md` §4.2).

---

## 1. Atlas reuse primitives today, with evidence

### 1.1 Version baseline

| Baseline | Evidence | What it contains for reuse |
|---|---|---|
| 0.1.0-rc.5 (published candidate) | `README.md` ("The current published candidate is 0.1.0-rc.5"); `docs/releases/0.1.0-rc.5/release-manifest.json` (commit `f539e646…`, schema 137) | Diagrams, documents, charts as assets, illustrations, stories, whiteboards. Chart placement in documents, stories and whiteboards. Design read and write for design owners; an assistant cannot approve a design proposal (`docs/releases/0.1.0-rc.5/release-note.md`). No table format or table schema in the rc.5 tree. |
| main | GitHub compare rc.5 → main: 845 commits ahead, 0 behind, 20–23 Dec 2026 | Adds table row store, editor, linked tables, workbooks, table publishing (migrations 149–174 include `149-table-row-store.sql`, `150-table-kind.sql`, `171-table-links-back.sql`, `173-workbooks.sql`, `174-table-publishing.sql`). Adds design packages (`138-design-packages.sql`), folder design systems (`168-folder-design-systems.sql`), design copy sources (`169-design-copy-sources.sql`) and brand settings (`170-brand-settings.sql`). Adds `server/managed/design-export.mjs`, `design-md.mjs`, `design-import*.mjs`, `brand-mode.mjs`, `folder-design-system-services.mjs`, `mcp/table-tools.mjs`, `mcp/workbook-tools.mjs`. |
| Planned | Roadmap items listed below | Forms and polls, tables in other assets, pins on every reference, and the page kind from RS-44. |

Note: several design-system items still carry `planned` or `active` in their front matter although main already contains their code and migrations. Examples are DG-610 (`status: "planned"`, but `brand-settings.sql` and `brand-mode.mjs` exist) and DG-611 (`status: "planned"`, but `168-folder-design-systems.sql` exists). Treat the roadmap status as lagging the code. Whether each item is complete was not verified.

### 1.2 References between assets

- **Reference by id.** "Every place names the same diagram by its id … so there is one copy to keep right, not three that drift apart." Examples:
  - document: `::diagram{ref=ws/<id> lens=visual}`
  - story scene: `ref: ws/<id>`
  - diagram node link: `links: [{ to: ws/<id> … }]`

  Source: `README.md`, section "Maintain once, reuse everywhere".
- **Charts are reused the same way** "in documents and on story slides, and a whiteboard shows diagrams, charts, documents, stories and images side by side" (`README.md`). A saved chart is placed with `::chart-asset{ref=ws/<id>}`, "pinned to its revision at save" (`docs/managed-mcp.md`, version notes, contract 4.38.0, DG-554).
- **Whiteboards in documents.** `::whiteboard{ref="ws/<id>" scope="…"}` is "pinned to the board's revision at the save" (`docs/managed-mcp.md`).
- **Whiteboard tiles** "show the latest or the approved version. Readers without access see a placeholder without a name" (`docs/releases/0.1.0-rc.5/release-note.md`).
- **Diagram components.** Reusable diagram parts are published as stable releases: "consumers continue to resolve the last release". Occurrences can be replaced in reviewed batches (`docs/component-lifecycle.md`). The authoring skill makes reuse mandatory, in this order: "components, then products, then catalog, then custom" (`mcp/skills/atlas/references/shared-workflow.md`).
  - Note: in Atlas, "component" today means a reusable **diagram** component, not a UI component.

### 1.3 Live versus pinned

- **The author's view is live; readers of a publication see pins.** DG-469 (done) records an owner report: "the author view resolves embeds live and shows each diagram's head, while readers of the published document get the pinned revisions". Pins are "derived when a document is saved (`server/managed/document-pins.mjs`, `block-pins.mjs`)". The author sees "1 embed changed since this revision pinned it" and can press **Update pins**. MCP offers the same through `document_write` with `repin` (`planning/Roadmap/completed/DG-469-stale-embed-pins/item.md`; `docs/managed-mcp.md`, `document_write` row).
- **The word "pinned" is not yet one rule.** DG-632 "Pins on every reference" (planned, depends on the DG-647 trial) says: "today the word pinned means five different things". It proposes that every reference carries pin or follow, with "a default by kind". It also proposes an "as approved" switch, a re-approval card when a part changes, and that "Used in" also lists whiteboards and tables, plus "an impact list [that] answers everything affected by a change across several levels" (`planning/Roadmap/DG-632-reference-pins/item.md`).
- **Judgment:** the brief's phrase "change a chart and live views in documents/stories follow; saved views keep their revision" matches the author-live / reader-pinned split above. For a published site, the default today would be pinned-at-save unless the site explicitly follows. A per-embed "live or pinned" choice for sites depends on DG-632 or on a Sites-specific rule.

### 1.4 Usage tracking ("Used in")

- "When you publish a new version, the owners of the documents and stories that use it get a note in their inbox, and the diagram's **Used in** list shows every place it appears" (`README.md`).
- MCP exposes Used in through the `activity` facade and its Used in adapter (`docs/managed-mcp.md`, around the activity/trash facades).
- Stories have a `used-by` verb that returns `StoryConsumers` (`docs/managed-mcp.md`, `story` row).
- Tables: DG-593 (planned) adds "the table's Used in panel lists every document, story, chart and board that reads it" and "Deleting or taking back a table that others read shows the list first" (`planning/Roadmap/DG-593-table-in-other-assets/item.md`).

### 1.5 Themes and design systems

- **One design across every asset.** "The organization's theme, fonts, logo and document designs apply to every diagram, document and story automatically. Whoever wrote it, person or model, it looks like it came from the same company" (`README.md`).
- **Theme resolution.** One rule resolves content → design → theme → parent → base, "with pins and same-major follow", with "as-approved theme records". A reviewed theme change "reaches all following content predictably and approved content stays as approved" (`planning/Roadmap/completed/DG-321-theme-resolution-versions/item.md`).
- **Design review with impact.** Themes, story designs and document designs go through draft, proposal, review and publication. There is an impact report per kind: it "count[s] followers per kind and show[s] up to three samples per kind in light and dark, and list[s] every contrast pair that drops below threshold". Approve is enabled only after the report is opened (`planning/Roadmap/completed/DG-326-design-review-impact/item.md`).
- **Design system as one package.** DG-603 (done) shows "each DG-547 design package as one design system", with usage counts by version and kind. DG-606 (done) adds Slides, Documents and Diagrams pages inside the design system (`planning/Roadmap/completed/DG-603-design-system-overview/item.md`, `…/DG-606-design-system-slides-documents-diagrams/item.md`).
- **Folder design systems (DG-611).** A design system becomes an asset kind in folders. Resolution is: the asset's own choice, else the nearest folder's design system, else the workspace default. Folder systems can be "based on an official one and follow its updates". The motivating case is "customer folders with their own design system" (`planning/Roadmap/completed/DG-611-design-system-in-folders/item.md`). Code is on main (`server/managed/folder-design-system-services.mjs`, migration 168).
- **On brand by default (DG-610).** "Every asset stays on its design system's colours and fonts by default." An author can switch one asset to off brand. Administrators decide whether off-brand assets, and assets drawn with a folder design system, may be published to Public; the proposed default is "not allowed". "Writes to an on-brand asset with off-system values are refused" over MCP (`planning/Roadmap/DG-610-design-system-restrictions/item.md`). Code is on main (`server/managed/brand-mode.mjs`, `brand-public.mjs`, migration 170).
- **Exports and imports.**
  - DG-607 (active) covers usage, health and DESIGN.md export.
  - DG-609 (active) covers import from DESIGN.md, PowerPoint or PDF.
  - DG-628 (planned) covers CSS variables, design tokens JSON and a brand pack.
  - DG-629 (planned) records a copy's source.

  On main, the MCP `design` read already lists "part design-md, css or tokens-json" and "part brand-pack" (`docs/managed-mcp.md`, `design` row).
- **Organization packs.** "An organization changes its theme and seed content and nothing else." A pack holds "data and styling only, never code" (`README.md`, "Make it yours"; `docs/organization-pack.md`; `pack/README.md`). An edition is "a pack plus a declaration that pins one released Atlas" (`docs/edition-repository.md`). Packs carry starters and templates, for example `pack/neutral/workspace/templates/*.story.md` and `corporate.story-template.yaml`.

### 1.6 Component library

- Atlas builds its interface on `@elabs-ai/components-*` 6.1.0: ai, charts, data, editor, flow, icons, tokens, ui and cli (`package.json`). The pack theme declares "every token of the `@elabs-ai/components-tokens` contract" (`docs/organization-pack.md`, Theme).
- **Owner decision on pages (2026-12-17):** "The elabs component library is the source for every kind of web page; an agent builds with its components and templates." A page "holds no HTML, style sheet or script. Atlas draws it, so a theme change reaches every page, old ones included." The catalog "has 70 types".
- **The library's own check is not enough.** A probe found it "lets five kinds of custom colour through". The paper proposes three locks:
  1. storage only as components;
  2. an allow list that refuses paint values;
  3. a drawn proof that fails on non-theme colours.

  Source: `planning/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-pages-always-on-theme.md`.
- The same paper's changed order starts with a "Page contract: the component tree, the allow list, formulas, table bindings", then a "`page` kind: read, draw, edit, compare, publish, MCP tool with catalog and templates". No `page` kind or A2UI page storage was found in the main tree (file-name search for `a2ui` and page kinds). The earlier coverage paper had proposed hosting raw HTML pages, and decision D1 withdrew that (`planning/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-artifact-type-coverage.md`, lines 12 and 21–25).

### 1.7 Tables, linked tables, workbooks, forms

| Item | Status in repo | What it gives reuse | Source |
|---|---|---|---|
| DG-584 row store and table kind | done (main, not rc.5) | Kind `table`, rows API, rights, measured at one million rows | `planning/Roadmap/plans/2026-12-18-user-tables-plan.md`; `planning/Roadmap/completed/DG-584-table-row-store/item.md` |
| DG-586 links, lookups, rollups, colour | done (main) | `link` (with `many`), `lookup`, `rollup`; "a lookup, rollup, formula or link name from a table the reader cannot open is absent for that reader" | `planning/Roadmap/completed/DG-586-table-links-and-colour/item.md`; `docs/table-format.md` |
| DG-587 workbooks and templates | done (main) | Several tables as one workbook with tabs, a map of connections and shared choices; templates | `planning/Roadmap/completed/DG-587-table-workbooks-and-create/item.md`; `docs/table-format.md` |
| DG-588 table publishing | done (main) | "private data becomes visible only after one explicit question, nothing preselected"; a personal table moves, a shared one goes as a fixed copy; "A table that holds private form answers cannot go to Public" | `planning/Roadmap/completed/DG-588-table-publishing/item.md` |
| DG-593 tables in other assets | planned | `::table-asset{ref=ws/<id> view=<view id>}` in documents; "a list in a document is live, a chart fixed at publishing"; story slides show a table view "fixed at publishing like a chart"; charts read a table through `data.table`; calculations read tables; Used in for tables | `planning/Roadmap/DG-593-table-in-other-assets/item.md` |
| DG-590 forms and polls | planned | "A form is a door to a table … Atlas writes each answer into the table on the form's behalf, and the person who answers never gets a right on the table." Respondents outside the organization are out of scope ("later, with sharing with outsiders for all assets") | `planning/Roadmap/DG-590-table-forms-and-polls/item.md`; form format in `docs/table-format.md` |
| DG-595 launch acceptance | planned | Five-person test and integrated proof | `planning/Roadmap/DG-595-table-launch-acceptance/item.md` |

The plan document still says "Nothing here is shipped; every item is `planned`", but its links point to `completed/` for DG-583 to DG-589, DG-594 and DG-596. The item files are the better status source.

The connected-tables research states the reuse goal: "Three charts read one table, each filtered and summed its own way … one cell change reaches all that use it" (`planning/Research/RS-45-user-tables/outputs/2026-12-17-connected-tables.md`).

### 1.8 Permissions, publishing and review

- **Assistants act as the person.** An assistant "acts as you, with exactly your permissions, and every change it makes is recorded under your name, with the key that made it" (`README.md`).
- **Public is the organization's library, not the internet.** Public is read by "everyone signed in", and "there is no anonymous actor" (`docs/managed-policy.md`, "Public area (DG-126)" and "Everyone signed in").
- **Public is production.** "no MCP tool changes Public unless the call says `editLive: true`", passed only after the person confirmed. Otherwise writes go to a private copy that is suggested back with `proposal_submit` (`docs/managed-mcp.md`, "Public is production (DG-315)").
- **Review flow.** Proposals, reviews and publications are shared tools: `proposal_submit`, `proposal_review`, `proposal_approve`, `publications_list`, `published_read`, `folder_publish_preview`, `folder_publish` (`docs/managed-mcp.md`, tool table).
- **Judgment:** publishing a site to people outside the organization, or to the open web, is new. Atlas today has no anonymous reader.

### 1.9 MCP tool surface relevant to Sites

From the `docs/managed-mcp.md` tool table on main:
- **Assets:** `diagram_*`, `document_*`, `story`, `chart`, `whiteboard`, `table`, `workbook`.
- **Design:** `design` (verbs include `read` with parts overview, usage, design-md, css, tokens-json and brand-pack; `impact`; `preview`; `import`), `theme_read`/`theme_write`.
- **Diagram components:** `component_*`.
- **Review and publishing:** `proposal_*`, `folder_publish*`, `publications_list`.
- **Access:** `asset_access_*`, `folder_access_*`.
- **History:** `history_*`.
- **Other:** `activity` (Used in), `comment*`, `find`.

There is no site or page tool.

### 1.10 Roadmap mentions of sites

A search of `planning/Roadmap/roadmap.md`, `plans/current.md`, `PRODUCT.md` and `DESIGN.md` found no roadmap item for websites or a Sites asset. The only related planning found is the RS-44 page research above. Judgment: Sites would be a new roadmap track, and it should start from the RS-44 page decision.

---

## 2. The "Atlas way" value model for Sites

### 2.1 External evidence that reuse is valuable

| Evidence | What it shows | Source |
|---|---|---|
| Design Tokens specification 2025.10, first stable version (28 Oct 2025) | Tokens are "the single source of truth for colors, typography, spacing, and other design decisions". Teams "often juggle dozens or even hundreds of token files manually, leading to drift, errors, and maintenance overhead". Supports "theming and multi-brand". | https://www.w3.org/community/design-tokens/2025/10/28/design-tokens-specification-reaches-first-stable-version/ |
| zeroheight, State of AI in Design Systems 2026 | "59% report UI bypassing the design system". "Half of teams say other parts of the org are using AI without involving the design system. 44% simply tolerate it." 48% already run an MCP server. 82% use AI. | https://zeroheight.com/resources/state-of-ai-in-design-systems |
| zeroheight, Design Systems Report 2026 | "Adoption remains the existential challenge. For the fifth consecutive year, driving adoption … top the list." Buy-in satisfaction fell from 42% to 32%. | https://zeroheight.com/resource/design-systems-report-2026/ |
| zeroheight, Design Systems Report 2025 | Token coverage rose "from 56% to 84%". | https://zeroheight.com/blog/design-systems-report-2025-an-overview/ |
| Sparkbox Design Systems Survey 2022 | 98% include typefaces, colours and styles; 95% components; 69% design tokens. "Just 44% had governance models". Only 16% tracked metrics. | https://designsystemsurvey.sparkbox.com/2022 |
| Webflow Shared Libraries | "share components, variables, and assets across multiple sites". "Update your Shared Library just once — after the changes are accepted, Webflow will cascade them across all your sites." "Each designer can review and accept updates". Agency quote: "ship new projects 15% faster". Marketers "use pre-approved components and templates to create new pages". | https://webflow.com/feature/shared-libraries |
| Framer sharing components | Components added to a library are "available across all your projects in a Workspace". Instances "can pull the latest updates", with an Update button and undo. | https://www.framer.com/help/articles/sharing-components/ |
| Figma libraries | "This instance will receive any updates made to the main component." | https://help.figma.com/hc/en-us/articles/360041051154-Guide-to-libraries-in-Figma |
| Storybook | "the single source of truth for your UI … making it easy for your team to find and reuse existing UI patterns". Pages are assembled from components. | https://storybook.js.org/docs/get-started/why-storybook |
| Contentful references | "you can reuse content instead of recreating it". "any edits you make to a referenced entry propagate to all the entries in which it is reused". Cross-space references update "multiple spaces". | https://contentful.com/help/references/ |
| Sanity references | References are indexed "in both directions", so you can find "every document that references a given document" (incoming references, the CMS form of "Used in"). | https://www.sanity.io/docs/studio/connected-content |
| Notion synced blocks | "sync content across pages or workspaces … more reusing and less manual editing". | https://www.notion.com/help/synced-blocks |
| Coda cross-doc sync tables | Pull a table into several docs instead of "manually copying and pasting it every time there is an update". One-way by default, optional two-way. | https://help.coda.io/hc/en-us/articles/39555763704461-Set-up-Cross-doc-sync-tables |
| Observable imports | Imported cells can "stay up-to-date with the most recent version … or choose to import from a specific notebook version using version locking". This is the same live/pinned choice as Atlas. | https://observablehq.com/documentation/notebooks/imports |
| Evidence custom components | A markdown component "can be called from any page like a built-in", for "parameterised widgets … you want to reuse with different data". | https://docs.evidence.dev/core-concepts/custom-components |
| AI output going off brand (agency blog) | "An AI tool fills them with defaults". "every one of them reads the brand from scratch". "A design system outlasts the tool you use it with." | https://www.atakinteractive.com/blog/why-ai-designs-off-brand |
| Multi-brand website drift (vendor guide, secondary) | Brand sites built independently drift. "Every shared asset, legal disclaimers, product specifications, component libraries, navigation patterns, gets rebuilt per brand site." Repeats the widely cited "23% revenue" consistency figure and "85% of businesses have brand guidelines. Only 30% use them regularly", without a primary source. Treat both numbers as secondary. | https://www.anyday.inc/articles/multi-brand-website-management |

Judgment: the pattern across these tools is consistent. Reuse pays off in three ways: consistency, one change reaching many places, and knowing where something is used. The tools that do this well add review before updates cascade: Webflow lets each designer accept updates, and Framer has an Update button. Atlas already has that review step for design changes (DG-326) and for stale pins (DG-469).

### 2.2 Reuse scenarios for Sites

Each scenario names the user pain it addresses (from `pain.md`) and which competitors cannot do it, or do not describe it (from `oss.md` and `commercial.md`). All scenarios are proposals (judgment) built on the primitives in section 1.

| # | Scenario | Atlas primitives used | Pain solved (pain.md) | Who can't do it (oss / commercial) |
|---|---|---|---|---|
| S1 | **One linked table feeds a pricing page and three partner microsites.** Each site places a view of the same price or partner table. A price change is made once. | Tables and linked tables (DG-586, done on main); table views; tables in other assets (DG-593, planned, defines live lists vs fixed charts); Used in | #10 static snapshots: "most apps are not on live data"; #7 maintenance of generated sites | Publishing servers "host finished HTML, folders or ZIPs"; none "describes a page that references a separately owned chart, diagram or table by id" (`oss.md` §3). Cross-model hubs "mainly store HTML or Markdown pages" (`commercial.md` §4.2). |
| S2 | **A design-system asset that every site, story and document inherits.** A site is drawn with the workspace design system, or with a folder design system for a customer or partner. | Theme resolution and same-major follow (DG-321); design packages (DG-603/606); folder design systems (DG-611); on-brand rules (DG-610) | #7 "breaks two other things"; #14 accessibility left to chance (theme contrast checks, `README.md`) | "The site builders and publishers accept arbitrary HTML, so brand consistency depends on the agent" (`oss.md` §3). zeroheight: 59% see UI bypassing the design system. |
| S3 | **A chart updated once updates 12 sites, under review.** Sites embed the chart by id. Published sites keep the pinned revision until the owner accepts the update, or follow live if the embed says so. Stale embeds are listed before publishing. | Chart placement pinned at save; stale-pin notice and Update pins (DG-469); inbox notes; pin/follow per reference (DG-632, planned) | #3 AI edits overwrite work; wish #4 visible diffs; #1 "2 links in his mailbox and of course he open the old one" (one stable site whose content updates) | Framer and Webflow review library updates, but per design library, not per data asset. Artifact hosts version whole HTML pages (`oss.md` rows 3–6). |
| S4 | **A form on a site writes into a table, and the table is shown on another site.** For example, event sign-ups land in a table, and a partner page shows counts through a rollup. | Forms (DG-590, planned: answers written into the table, respondent gets no right on the table); rollups (DG-586) | #10 "does not retain the states"; "need shared durable state but not big enough to justify Postgres" | String Artifacts "pages can keep saved form data" (`oss.md` row 5), but per page, not as a shared table other assets read. ChatGPT Sites has databases per site (`commercial.md` 1a). |
| S5 | **A brand change rolled out across all sites with review.** The design owner proposes new colours or a logo. The impact report counts sites among the followers, with light and dark samples. After approval, following sites update and approved snapshots stay as approved. | Design review and impact report (DG-326); as-approved records (DG-321); design usage by version and kind (DG-603) | #9 teams cannot review across AI tools; #3 history | Webflow and Framer cascade library updates with acceptance, but only inside their hosted builders, and Framer has "No HTML export for self-hosting" (`commercial.md` 1d). AI publishers have no shared design asset across sites (`oss.md` §3). |
| S6 | **The same diagram or story reused on a site.** A product architecture diagram appears in a document, a story and the product's website. One edit, and every place is notified. | Reference by id; Used in; inbox notes (`README.md`) | #4 "I rebuilt a dashboard from scratch because I couldn't find the original"; #7 lost reasoning | Open Artifacts has typed artifacts, but "its site is a sharing host for those artifacts" (`oss.md` §3). |
| S7 | **Partner or customer microsites from one template, each with its own folder design system.** A partner folder holds a design system based on Corporate that follows its updates. Sites in that folder inherit it. | Folder design systems based on an official one (DG-611); workbook and table templates (DG-587); folder copy with relinking (DG-631, planned) | #7 maintenance; duplicated work across sites (Anyday, secondary) | Multi-site libraries exist in Webflow, but hosted. Not described for the OSS publishers (`oss.md`). |
| S8 | **Publishing checks what a site embeds.** Before a site goes public, Atlas lists embedded assets that are private, off brand, or tables holding private form answers, and asks about each, nothing preselected. | Table publishing questions (DG-588); brand checks for Public (DG-610); DG-593 publish window covering tables | #5 accidental exposure: "indexed en-masse by Google"; commercial §4.5 on link-shared apps | "None ties publishing to a linked-asset graph, for example warning that a public site embeds a private chart" (`oss.md` §3). |
| S9 | **Any assistant continues a site by composing, not rewriting.** The next assistant reads the site's component tree, its linked assets and its design system, and changes one part. | Plain-text declarative sources (`README.md`); history and compare; optimistic pins (`etag`, `expectedRevisionId`) | #7 "it guesses what went wrong, breaks two other things"; #11 micro edits; #3 dropped sections | Most publishing tools "store opaque HTML" (`oss.md` §3). |
| S10 | **Impact before deletion or change.** Before a table, chart or design system is changed or removed, Atlas lists the sites and other assets affected, across several levels. | Used in; DG-632 impact list (planned); DG-593 "Deleting … shows the list first" | #7 maintainability; #3 | Sanity offers incoming references for editors, but not for AI-published sites. Not described for artifact hosts. |

---

## 3. Building blocks and gaps

| Building block | Exists today | On the roadmap | New for Sites |
|---|---|---|---|
| Reference by id across kinds | Yes: diagrams, charts, whiteboards in documents and stories (`README.md`, `docs/managed-mcp.md`) | Tables in other assets (DG-593) | Site → asset embeds (chart, diagram, table view, story scene, document section, form) |
| Live vs pinned per embed | Pinned at save; author sees live; stale-pin notice and Update pins (DG-469) | Pin or follow on every reference, "as approved" switch, re-approval card (DG-632, gated on the DG-647 trial) | A default for site embeds. Judgment: public sites default to pinned or approved, internal sites may follow live. |
| Used in / impact | Used in list, inbox notes, story `used-by` | Used in for whiteboards and tables, multi-level impact (DG-632); table Used in (DG-593) | Sites listed in Used in of every embedded asset and of the design system |
| Design system | Theme packages, resolution, review with impact, as-approved (DG-321, DG-326, DG-603, DG-606) | Folder design systems (DG-611), on-brand rules (DG-610), usage and DESIGN.md (DG-607), import (DG-609), export formats (DG-628) | Site-level layout components styled by the design system; site templates in the pack |
| Component library for pages | `@elabs-ai/components-*` 6.1.0 installed; RS-44 decision and probe (research only) | Page contract, `page` kind, templates (RS-44 "Changed order", no DG numbers allocated) | Site = pages of component trees; navigation, routes, SEO metadata; approved-component catalogue |
| Tables as data sources | Tables, links, lookups, rollups, workbooks, publishing (main) | Tables placed in documents, stories, charts (DG-593) | Table views rendered by site components (list, cards, pricing table) |
| Forms | Format defined; nothing stores one (`docs/table-format.md`) | DG-590; outside respondents explicitly later | Embedding a form in a public site needs outside respondents, which DG-590 defers |
| Review and publishing | Proposals, review, Public as production, `editLive` guard, table publishing questions | Brand checks for Public (DG-610) | Site publish states (private preview, invited, public), stable URL, rollback; outside or anonymous readers (none today) |
| Permissions on embeds | Readers without access see placeholders (rc.5 note); unreadable parts (`asset_parts_unreadable`); hidden columns for unreadable tables (DG-586) | — | Permission-checked embeds for site visitors who are not Atlas users |
| Export | Self-contained HTML, SVG, PNG (`README.md`); design exports (main) | Open export (DG-633, planned) | Static export of a site together with the assets it uses |
| MCP | `table`, `workbook`, `design`, `chart`, `story`, `whiteboard`, proposals | Form tools (DG-590) | A small `site` tool: create, read, compose, preview, request publish |

### 3.1 Component-library concept for Sites (judgment, grounded in RS-44)

**Definition.** A site is a set of pages. Each page is a tree of approved components, stored as short declarative text, with no HTML, CSS or script. This follows the owner decision of 2026-12-17 (RS-44 "Pages always on theme").

**Two kinds of building block:**
1. **Design-system components.** Layout and UI pieces from the elabs component catalog: sections, navigation, hero, cards, buttons, lists, tables, forms, footers. They take their colours, type and spacing only from the resolved design system. The RS-44 locks apply: component-only storage, an allow list that refuses paint values, and a drawn proof.
2. **Embeddable Atlas assets.** Charts, diagrams, illustrations, story scenes, document sections, table views and, later, forms, referenced by id with a pin or follow mode. They are rendered by Atlas in the same design system.

**Rules:**
- **AI composes only from approved components.** A component or template that is not in the approved catalogue is refused, and the refusal names what to use instead. RS-44 already proposes this for foreign HTML: "it refuses the HTML and returns the catalog and templates".
- **Missing abilities go into the library, not into one site.** RS-44: "Missing abilities are added to the library, never to one page."
- **Brand rules apply to sites.** DG-610's on-brand default and the admin setting for Public extend to sites.
- **Provenance is recorded, the look is not.** RS-44: "Atlas records which assistant made a piece. The look does not show it."

**Why this matters for consistency (judgment):** if a site can only be a composition of approved components and referenced assets, then consistency is enforced by the format rather than by prompting. That is the difference from HTML hosts, where "brand consistency depends on the agent" (`oss.md` §3).

---

## 4. Why this makes "the shared artifact platform for all LLMs" defensible

- **The problem with "any LLM" alone.** Publishing from chat is standard, and several cross-model hubs already claim any AI (`commercial.md`, main finding). So cross-model access is necessary but not distinctive.
- **The defensible claim (judgment):** *every assistant composes from the same owned assets and the same approved components, so the result is consistent whichever model made it, and one change reaches every place it is used.*
  - Spacesheep, Display and the OSS publishers let any AI write the next version of a page (`commercial.md` 1f, `oss.md` rows 2–6). They do not describe shared data or components across pages.
  - Atlas already promises that an asset "looks like it came from the same company", whoever wrote it (`README.md`). Sites extend that promise from assets to websites.
- **Proof points that can be demonstrated:**
  1. Three different assistants build three partner sites from one table and one design system, and the sites match.
  2. One price change in the table updates every site that follows it, and pinned sites show "newer data available".
  3. A design change is proposed, its impact lists the sites, and it is approved once.
  4. A public-publish check flags a private chart embedded in a site.
- **What must be true (judgment):**
  - The page/site format is component-only and validated on the server.
  - Embeds carry pin or follow.
  - Used in covers sites.
  - Publishing checks embedded assets.
  - Outside readers are supported without an Atlas account.
  - Compatibility is labelled per client by what has been verified (`pain.md` §4, cross-LLM requirements).

---

## 5. Risks

1. **Tables are not in the published release.** rc.5 has no tables. The data-reuse story (S1, S4) depends on main-only work, and on DG-593, which is still planned. Demoing it needs a main build or a later release.
2. **Pin semantics are unsettled.** DG-632 says "pinned" means five different things, and it waits on the DG-647 trial. Sites need a clear default before launch.
3. **Component-only sites limit expression.** RS-44 accepts that "a page can do only what the library offers". Users who want free-form AI websites may see this as restrictive. Judgment: offer site templates and a path to add components to the library, not raw HTML.
4. **Theme lock has holes.** The library check let five kinds of custom colour through (RS-44 probe). The allow list and drawn proof must ship with Sites.
5. **Outside readers and forms.** There is no anonymous actor today (`docs/managed-policy.md`). Public sites and public forms need a visitor model, and DG-590 defers outside respondents.
6. **Propagation can break published sites.** A live embed can change a public page without review. Mitigation: pinned by default for public sites, stale notices, and review before updates cascade, as Webflow and Framer do for libraries.
7. **Permission leaks through embeds.** A public site could expose a private asset or private table rows. DG-588's explicit questions and DG-586's hidden columns are the patterns to reuse.
8. **Security of published content.** If arbitrary HTML were ever allowed, sites would need an isolated origin (`oss.md` §4). Component-only sites reduce this risk (RS-44: "no foreign code runs").
9. **Scope creep into a website builder or PaaS.** `oss.md` §4 warns against becoming a deployment platform. Judgment: keep Sites to composed static pages plus controlled embeds and forms.
10. **Competitors can add libraries.** Webflow Shared Libraries and Framer shared components already cascade design updates across sites. Atlas's edge is combining that with linked data assets, review, self-hosting and ownership, not design libraries alone.
11. **Roadmap status lags code.** Several design-system items are marked planned while their code is on main. Planning for Sites should check the code, not only item status.
12. **Evidence limits.** The 23% and 85%/30% brand statistics come from a secondary vendor guide. The zeroheight figures are survey results from design-system practitioners, not site owners.

---

## Sources

**Atlas repository (`mreimitz/elabs-atlas`, main unless noted):**
- `README.md`
- `PRODUCT.md`, `DESIGN.md`, `package.json`
- `docs/releases/0.1.0-rc.5/release-note.md`, `docs/releases/0.1.0-rc.5/release-manifest.json`
- `docs/managed-mcp.md`, `docs/managed-policy.md`
- `docs/table-format.md`, `docs/component-lifecycle.md`, `docs/organization-pack.md`, `docs/edition-repository.md`, `docs/story-envelope.md`
- `mcp/skills/atlas/references/shared-workflow.md`
- `pack/README.md`
- `planning/Roadmap/plans/2026-12-18-user-tables-plan.md`, `planning/Roadmap/plans/current.md`, `planning/Roadmap/roadmap.md`
- `planning/Roadmap/DG-590-table-forms-and-polls/item.md`, `DG-593-table-in-other-assets/item.md`, `DG-595-table-launch-acceptance/item.md`
- `planning/Roadmap/completed/DG-607-design-system-usage-design-md/item.md`, `DG-608-design-system-editor/item.md`, `DG-609-design-system-import/item.md`, `DG-610-design-system-restrictions/item.md`, `DG-611-design-system-in-folders/item.md`, `completed/DG-628-design-system-export-formats/item.md`, `DG-629-design-system-copy-source/item.md`, `DG-632-reference-pins/item.md`
- `planning/Roadmap/completed/DG-584-table-row-store/item.md`, `DG-586-table-links-and-colour/item.md`, `DG-587-table-workbooks-and-create/item.md`, `DG-588-table-publishing/item.md`, `DG-603-design-system-overview/item.md`, `DG-606-design-system-slides-documents-diagrams/item.md`, `DG-469-stale-embed-pins/item.md`, `DG-326-design-review-impact/item.md`, `DG-321-theme-resolution-versions/item.md`
- `planning/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-pages-always-on-theme.md`, `planning/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-artifact-type-coverage.md`
- `planning/Research/RS-45-user-tables/outputs/2026-12-17-connected-tables.md`

**Prior research in this folder:** `oss.md`, `commercial.md`, `pain.md`.

**External:** URLs are given inline in section 2.1.

# Citations

- Filed on 29 December 2026 from `atlas-reuse.md`, in research topic [RS-52 Atlas Sites](../topic.md).
- `oss.md` in the text above is [Open-source landscape: AI artifact platforms and agent-driven website publishing](2026-12-29-oss.md).
- `commercial.md` in the text above is [Atlas: commercial landscape for AI-built artifacts and small websites](2026-12-29-commercial.md).
- `pain.md` in the text above is [User needs and pain: AI artifacts, canvases and AI-built websites](2026-12-29-pain.md).
- External sources are linked or named where they are used above.
