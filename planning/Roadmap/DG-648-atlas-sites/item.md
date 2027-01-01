---
type: "Roadmap Item"
title: "Atlas Sites: websites composed from owned assets and approved blocks"
description: "Pages and sites as asset kinds in Atlas. A site is the front page of a folder; a page is sections of approved elabs blocks, stored as YAML, with lists, records and forms that read a table. Each has a draft and a publication, a record of what every change reaches with a way back, and a static export. An assistant builds and publishes one over MCP within its key's scope. Built from the shared editor parts."
tags: ["roadmap", "DG-648"]
timestamp: "2027-01-01T16:30:00Z"
status: "planned"
milestone: "R2-B"
depends_on: ["DG-676", "DG-677", "DG-678", "DG-679"]
mcp: "in-item"
---

# Atlas Sites: websites composed from owned assets and approved blocks

Filed on 29 December 2026 as DG-648. The pieces a page is built from are called **blocks**: a block is one approved component from the elabs catalog, placed in a page's block tree. The owner confirmed the term on 29 December 2026.

> **Revised 29 Dec 2026 after review round 3.** Changes in this revision:
> - Launch MVP cut to the rebrand wedge: table bindings, tables and DG-593 leave this item's launch scope and `depends_on`; about 12 blocks; a named elabs-components maintainer is a precondition (decided since: Manuel maintains the library; see the owner decisions below).
> - "Publish snapshot" and a basic full-archive export added to launch, so the promise and "All yours" hold at launch.
> - Design-change rule for sites on the web written as fixtures DS-1 to DS-7; "update pins across sites" listed for v1.
> - Human-only actions stated as the exception to parity; export treated as a release; terms set to "blocks" and "on the web".
> - Launch blockers moved out into separate items (listed below) with owners; dates and owners added to every list.

Companion documents, filed under research topic [RS-52](/Research/RS-52-atlas-sites/topic.md): the [product spec (PRD)](/Research/RS-52-atlas-sites/outputs/2026-12-29-sites-prd.md), the [elabs-components RFC](/Research/RS-52-atlas-sites/outputs/2026-12-29-elabs-components-rfc.md) and the [launch kit](/Research/RS-52-atlas-sites/outputs/2026-12-29-launch-kit.md). The owner decisions of 29 December 2026 are in "Owner decisions (2026-12-29)" below.

## Goal

A person or any AI assistant builds a website in Atlas from assets the workspace already owns and from approved blocks of the elabs component library. A site is never a hosted HTML file.

Owner decision RS-44 of 2026-12-17 ("Pages always on theme"): a page is a tree of catalog blocks (A2UI surface, shipped in `@elabs-ai/components-ai`), plus the tables it reads and writes. It holds no HTML, style sheet or script. Atlas draws it, so a theme change reaches every page, old ones included.

Owner decisions of 2026-12-29: a `page` kind plus a `site` kind, like workbooks over tables; embeds are pinned in the MVP and take the DG-632 pin rule in v1.

Product-owner decisions of 2026-12-29 after review round 3: launch scope is the rebrand wedge; "publish snapshot" is in launch scope (Atlas serves the checked static export at a stable URL on a separate content origin, no visitor model); a basic full-archive export is in launch scope; table bindings move to v1; page components are "blocks" and public internet release is "on the web".

Lead claim: "Any AI. Same assets, same components, same result. All yours." (footnote: "Same result" means the same components, data and brand, not identical pages). Promise: "A website made of your assets. Any assistant builds it, your server publishes it, and all of it stays yours."

## Why it matters

Publishing finished HTML over MCP is crowded, and several cross-model hubs already say "any AI". No surveyed tool describes sites built from separately owned, linked assets on the user's own server. Atlas already has references by id, pins, "Used in", one reviewed design system and shared review and publication. Sites extend them to websites, so one reviewed brand change reaches every following site, and the site and its assets stay with the owner. zeroheight's 2026 survey reports that 59% of design-system teams see UI that bypasses the design system.

## Milestones

Rewritten on 1 January 2027. The milestones of 29 December 2026 were written before the owner's decisions of 31 December and 1 January (D1 to D88) and disagreed with them: about 12 blocks where the launch now has 23 kinds, "release" where Atlas says "publish", and acts for a person only, which D75 overruled. They are in the item's history and in the [product spec of 29 December](/Research/RS-52-atlas-sites/outputs/2026-12-29-sites-prd.md).

The target is the [spec, second edition](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-spec.md): its section 14 holds the acceptance, and the milestones below follow the items it proposes in section 16. None of them is an item of its own yet; date and owner are open for each.

The sections after this one ("Launch blockers", "Scope", "Dashboards", "Assistant parity", "Acceptance", "To settle at the start") are of 29 December. They hold only where the spec and the [decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md) do not say otherwise.

### Carried over from 29 December

- [ ] A release plan for elabs-components for the Sites work; Manuel maintains the library (owner decision, 2026-12-29)
- [ ] Interviews: five design-system leads and five business/IT pairs, before build lock
- [ ] Compose trial with two clients besides Claude Code

### Before the page editor

- [ ] The shared editor parts this item is built from are retired: [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md), [DG-677](/Roadmap/DG-677-shared-editor-parts-table-editor/item.md), [DG-678](/Roadmap/DG-678-shared-editor-parts-documents/item.md), [DG-679](/Roadmap/DG-679-shared-editor-parts-pages/item.md) ([plan](/Roadmap/plans/2027-01-01-shared-editor-parts-plan.md))
- [ ] Contracts: the page language, the site file, the record design, changes by id with refusals, rights and the record of changes, with fixtures and budgets. Drafts exist: the [page contract](/Research/RS-52-atlas-sites/outputs/2026-12-31-page-contract-draft.md) and the [rights and record contract](/Research/RS-52-atlas-sites/outputs/2026-12-31-rights-and-record-contract-draft.md)
- [ ] Library: seventeen new kinds of block with static forms

### Pages and sites

- [ ] Page and site on the server: stored as documents with publications and rights, and the `site` tool over MCP. Needs [DG-659](/Roadmap/DG-659-live-editing-contract/item.md) and [DG-632](/Roadmap/DG-632-reference-pins/item.md)
- [ ] Reading in Atlas: the front page of a folder, one bar, the full view, search, the source line
- [ ] The canvas: sections and blocks, the command menu, the edit dialog, the catalog, the YAML toggle. Needs DG-659
- [ ] Comments on blocks, and live editing on the draft. Needs [DG-660](/Roadmap/DG-660-live-documents/item.md)

### Records on a page

- [ ] Lists and key figures that read a table; blocks that fill themselves; block states. Needs [DG-593](/Roadmap/DG-593-table-in-other-assets/item.md)
- [ ] The record on a page: reading, changing, adding, deleting, undo and comments on a record. The modal itself, and its use in the table editor, is DG-677
- [ ] The form on a page, the window, and the table owner's notice and consent. Needs [DG-590](/Roadmap/DG-590-table-forms-and-polls/item.md)
- [ ] The record modal designer and a table's buttons, each with a draft and a publication
- [ ] A page made from a table, in the interface and over MCP

### What reaches others

- [ ] The record of changes, what a change reaches, the way back and the hold; the administrator's screen. Needs DG-632; the hold is DG-690 and covers every use of an asset on the page, not one block (owner decision 2027-01-01); the record's row is DG-679
- [ ] Notices to people
- [ ] Export: drawing on the server, the static ZIP, the full archive, the export plan. Needs [DG-591](/Roadmap/DG-591-table-downloads/item.md)

### Launch

- [ ] Accessibility: alternative text, headings, focus and announcements, and the audit
- [ ] Launch acceptance and the five measures of the spec

## Launch blockers: separate items

These are not part of this item. Each is to be filed as its own roadmap item; none is filed yet, and the planning tool assigns the IDs.

| Item | Blocker | Date | Owner |
| --- | --- | --- | --- |
| LB-0 | Release plan for elabs-components for the Sites work (precondition). The maintainer is decided: Manuel (owner decision, 2026-12-29) | Before Phase 0 | Manuel |
| LB-1 | OAuth 2.1 for MCP (own P0 item). Decided by the owner on 2026-12-29: OAuth "Sign in to Atlas" is the general way every MCP client connects; personal API keys stay as the fallback | TBD | TBD (build) |
| LB-2 | Codex CLI, Claude Desktop (through `mcp-remote`) and LM Studio verified, each in an unedited run | TBD | TBD |
| LB-3 | One chat app verified through a remote connector | TBD | TBD |
| LB-4 | Automatic sign-in only for loopback requests without forwarding headers; tested `/mcp`-only tunnel recipe | TBD | TBD |
| LB-5 | Non-Entra sign-in for outside testers. Open; recommended: GitHub sign-in | TBD | Manuel |
| LB-6 | Scoped keys, before any outside tester | TBD | TBD |
| LB-7 | Human-only actions enforced | TBD | TBD |
| LB-8 | Export treated as a release | TBD | TBD |
| LB-9 | SVG sanitized; Content Security Policy | TBD | TBD |
| LB-10 | VS Code docs moved to the portable `mcpServers` file (`~/.copilot/mcp-config.json` or root `.mcp.json`), with a key route that does not use `${input:...}` prompts | TBD | TBD |
| LB-11 | Private three-field tester form as default | TBD | TBD |
| LB-12 | Publish snapshot live; demo sites viewable without sign-in | TBD | TBD |
| LB-13 | Theme lock closed | TBD | TBD |
| LB-14 | Sites in a published release | TBD | TBD |

## Scope

In: the above. Out: HTML, style sheets or scripts in a site; one-off blocks; server code, databases or builds for a site; app or container deployment; table bindings (v1); dashboards (v1); forms for outside respondents (later, with DG-590 and the visitor model); hosting imported HTML; the hosted edition (deferred).

**Size:** L: more than two weeks. The earlier draft sized the whole programme this way; the launch scope is now the rebrand wedge, but it still includes two new kinds, three locks, a static renderer and publish snapshot. Split it at the start: contract, launch, v1.

**Needs:** the precondition (the elabs-components release plan; Manuel maintains the library); the elabs-components lean P0 in the [elabs-components RFC](/Research/RS-52-atlas-sites/outputs/2026-12-29-elabs-components-rfc.md) (1, 2, 3, 4, 5 with four sections, 6, 8 frame only, 12, the manifest part of 14, and the drawn proof). v1 needs a published release with tables, [DG-593](/Roadmap/DG-593-table-in-other-assets/item.md) for table bindings, and [DG-632](/Roadmap/DG-632-reference-pins/item.md) Pins on every reference.

## Dashboards (v1)

Not in launch. Added at filing on the owner's instruction (2026-12-29); the [product spec](/Research/RS-52-atlas-sites/outputs/2026-12-29-sites-prd.md) carries the same section (§6.6).

A dashboard is a Sites page layout, not a separate asset. It is a page whose block tree arranges charts, key figures, table lists and filter blocks. It has no kind of its own and follows the page and site rules of this item.

It needs:

1. **Table bindings (v1).** The charts, key figures and table lists on the page read their data from tables the workspace owns.
2. **Shared metric definitions.** A metric is defined once and reused by every chart and key figure that shows it, like a master measure in a business-intelligence (BI) tool.
3. **Filter blocks with one shared selection.** A filter block sets a selection, and that one selection applies to all charts on the page, not one selection per chart.

Open, to settle before the v1 work starts:

- Where a metric definition lives and who may change it.
- Whether a change to a metric definition is reviewed like a design change.
- Whether a block follows the latest definition or a pinned one.
- Whether key figures and table lists follow the selection as charts do.
- How filters and bound data behave in the static export and in a published snapshot.

## Assistant parity

What a person does in this item: Create a site from a template, add and arrange pages, place an asset, update pins, preview, run the release check, publish through a proposal, export, publish a snapshot; in v1 bind a table and update pins across sites.

| In the UI | Over MCP |
| --- | --- |
| Browse approved blocks and templates | `site` `catalog` |
| Create a site | `site` `create` |
| Open a site, see its pages and links | `site` `read` |
| Edit a page | `site` `write` with `expectedRevisionId` |
| Place an asset | `site` `embed` |
| Update pins (one site) | `site` `repin` |
| Preview and drawn proof | `site` `preview` |
| Release check | `site` `check` |
| Submit a site for publication | `proposal_submit`, `proposal_review` |
| Approve a proposal | Human-only when it is the approver's own proposal: confirmed in the UI, refused from API-key sessions |
| Approve a design change | Human-only: confirmed in the UI, refused from API-key sessions |
| Publish a snapshot on the web, or withdraw it | `site` `publish-snapshot` requests it; a human confirms it in the UI |
| Change access | Human-only: confirmed in the UI, refused from API-key sessions |
| Used in | `activity` (Used in) |
| History and restore | `history_*` |
| Export | `site` `export` |
| Bind a table (v1) | `site` `bind` |
| Update pins across sites (v1) | `site` `repin` across sites |

Skill: Creates `references/sites.md` in the served skill (catalog, reuse order, refusals, embeds, release check, human-only actions, untrusted content) and adds the `site` tool to `references/tools.md`.

## Acceptance (pass/fail)

Launch: three assistants that each passed an unedited run build one brief, and the drawn proof finds no non-theme values in all three sites; the five RS-44 probe attacks are refused with their paths; one design change, approved once, shows on every following site under the design-change rule; a second assistant continues a site without the original chat; the static export opens offline with the organization's tokens; the basic full archive contains the site, its assets, data and history; a published snapshot opens at its stable URL on the content origin without sign-in; a reader without access to an embedded asset sees a placeholder without its name; each human-only action is refused from an API-key session; a blind test records whether a design lead can tell which assistant built which site.

Design-change fixtures:

| Fixture | Given | When | Then | Date | Owner |
| --- | --- | --- | --- | --- | --- |
| DS-1 | Three following sites, one on the web | A design owner proposes a change | It is a proposal; the impact report lists all three sites and their pages and marks the one on the web | TBD | TBD |
| DS-2 | Impact report not opened | Someone tries to approve | **Approve** is disabled | TBD | TBD |
| DS-3 | DS-1, minor change | One human approves | All three sites show the new design; no site was edited | TBD | TBD |
| DS-4 | DS-1, major change | One human approves | The two sites not on the web change; the site on the web keeps its published design and shows an acceptance request | TBD | TBD |
| DS-5 | DS-4 | The owner of the site on the web accepts | That site changes; its snapshot changes only with a new snapshot | TBD | TBD |
| DS-6 | A proposal | An API-key session, or the proposal's author, tries to approve | Refused, with the reason | TBD | TBD |
| DS-7 | A site pinned to a design system version | A change is approved | The pinned site does not change | TBD | TBD |

Launch blockers: each separate item is checked and recorded in its own log.

## Owner decisions (2026-12-29)

Manuel, 29 December 2026. Where older wording in this item differs, these win.

- **Sign-in for assistants.** OAuth "Sign in to Atlas" is the general way every MCP client connects (P0). Personal API keys stay as the fallback. This changes the owner decision of 2026-10-04, under which an external AI session connects only with a personal API key. The work is the separate blocker item LB-1. Until it ships, Atlas accepts only personal API keys.
- **Maintainer.** Manuel maintains elabs-components. The release plan for the Sites work is still to set (precondition, LB-0).
- **Design mockup.** A full design mockup is required before any public proposal.
- **Term.** "Blocks" is the term for the pieces a page is built from, explained on first use.
- **Open.** The sign-in for outside testers (LB-5). Recommended: GitHub sign-in.
- **Messaging rule, kept.** Never frame anything as files versus database. What matters is that the user owns the assets.
- **Noted at filing, not decided.** The human-only actions are written as "refused from API-key sessions". LB-1 settles how that rule applies to assistant sessions signed in through OAuth.

## Owner decisions (2026-12-31)

Manuel, 31 December 2026.

- **Blocks.** Sites builds from elabs blocks only, for now. A company's own component library is not accepted. This confirms the scope above ("Out: one-off blocks") after the [review](/Research/RS-52-atlas-sites/notes/2026-12-31-concept-review.md) and the [market comparison](/Research/RS-52-atlas-sites/notes/2026-12-31-governed-composition-market.md) showed that eight rivals take a company's own components. A customer's brand reaches Sites through the design system and its import ([DG-609](/Roadmap/completed/DG-609-design-system-import/item.md)).

- **One block system.** Document Blocks ([contract](../../../docs/managed-platform-contract.md), DG-165) and the blocks of a site are one catalog with one set of editor parts. The term "blocks" was confirmed on 29 December before this collision was on the table; it now means one thing.
- **Editor for people.** A new page-builder canvas with drag and drop. Not the document editor reused, and not source with preview first.
- **Website basics in the launch.** Search basics (sitemap, robots rules, social cards, canonical address) and visitor numbers (privacy-friendly page counts for a snapshot). An own domain and several languages stay later.
- **Page language.** The stored page is short YAML block definitions, like Document Blocks; the library tree is generated for drawing only. This rewords the RS-44 decision quoted under "Goal" ("a page is a tree of catalog blocks"): no HTML, style sheet or script and always on theme stay; the stored form changes.
- **Snapshots without script.** A snapshot draws interactive blocks in static forms: accordions as native `details` elements, tabs with all panels in order.
- **Decision record.** All decisions of this day, 36 with 19 approved defaults, are in the [decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md). Among them: a page is its own kind; blocks inline and shareable from the workspace; sections with named layouts; every asset a potential block, documents and stories as link cards; all 19 block kinds and one complete launch; live editing and comments from the start; server-side drawing; an unlisted address first; human-only actions always confirmed in Atlas; no interviews; contract and spikes now, build later.
- **Not yet applied.** The milestones, scope and acceptance above do not carry the decisions of this day yet; until they are rewritten, the decision record wins. The code findings behind them are in the [code, format and static drawing note](/Research/RS-52-atlas-sites/notes/2026-12-31-code-format-and-static-drawing.md).

- **After the concept challenge (D37 to D43):** Sites is built first for hubs for a known audience. The launch is for signed-in readers only; publishing a snapshot on the web, its content host, the search switch and counting by that host move to v1. One complete launch stays. Internal hubs first. A hub owner sees Atlas's own view statistics. A site exports as a full archive and as a static HTML ZIP, so server-side drawing stays in the launch. No outsiders for now, so LB-5, LB-11 and LB-12 are not needed for this launch. Milestones, scope and acceptance below are not yet rewritten for this. See [section 10 of the decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md).

- **Records on a page (D44, D45):** in v1, with table bindings, a page can change table rows through list, record and form blocks bound to an Atlas table; a record opens in a modal over the page. Permissions come from the table. The v1 milestone below does not carry this yet. See [section 11 of the decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md).

- **Site inside Atlas (D48) and the record modal (D46, D47):** inside Atlas a site is shown with one bar (the tab's toolbar carries the site's name, menu and main button) and a Full view on demand; the header is drawn as part of the page only in an export and, from v1, on the web. Applications are built without code. The record modal is designed on the canvas and its design belongs to the table. Milestones below do not carry this yet. See [section 11 of the decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md) and the [records plan](/Research/RS-52-atlas-sites/outputs/2026-12-31-records-on-a-page-plan.md).

- **After the five reviews (D49 to D52):** every section and block carries a short id in the stored YAML, with one spelling; edits are a draft and a person releases the page; inside Atlas a page follows its assets and an export fixes them; the launch has 21 block kinds (people, link list, updates and dates in; logo strip and quote later). Milestones below do not carry this yet. See [section 12 of the decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md) and the [five reviews](/Research/RS-52-atlas-sites/notes/2026-12-31-five-reviews.md).

- **After the second review round (D53 to D56):** changes that reach other people's pages are previewed, released and recorded in one installation-wide record with a way back; a table's owner is told when a page reads the table and asked for a form, a wider audience and an export; all data blocks (list, record modal, form, key figures from a table, modal designer) ship at launch, which puts DG-593 and DG-590 on the launch path; WCAG 2.2 AA for reading and editing, every canvas action as a named command, an audit before launch. Milestones below do not carry this yet. See [section 13 of the decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md) and the [second round](/Research/RS-52-atlas-sites/notes/2026-12-31-second-review-round.md).

- **Consolidated spec (D57 to D60):** the copy to build from is the [consolidated spec](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-spec.md), written from D1 to D60. It proposes sixteen roadmap items in place of this item's milestones; they are not allocated. Until they are, the milestones, scope and acceptance of this item are out of date.
- **Contracts (D61 to D69):** two drafts with checked fixtures exist for the roadmap items the spec proposes: the [page contract](/Research/RS-52-atlas-sites/outputs/2026-12-31-page-contract-draft.md) (stored form, changes by id, refusals; D61 to D63) and the [rights and record contract](/Research/RS-52-atlas-sites/outputs/2026-12-31-rights-and-record-contract-draft.md) (live window, the table owner's yes, exports, the record of changes and the hold; D64 to D69). Neither is built, and neither is a current contract of Atlas.
- **After the plan audit (D70 to D78):** a site is the front page of a folder (D73); assistants may publish sites and no act is for a person only (D74, D75); "published" is the word everywhere (D72); the name stays Sites (D76); all in-app editors are built from one shared set of parts, built first (D70, D71, D78); the audit's twenty-one rules are approved (D77). The [consolidated spec](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-spec.md) is in its second edition and proposes seventeen roadmap items, not allocated. This item's milestones, scope and acceptance are still out of date.
- **After the inventory of editor parts (D79, D80, 1 January 2027):** a block is edited in the one shared dialog in documents and on pages, and chart, slides and whiteboard keep their docked panel; a record has one view, the modal, also in the table editor. The [inventory](/Research/RS-52-atlas-sites/notes/2027-01-01-editor-parts-inventory.md) lists the parts the shared set takes from the editors that have them.

## Test / gate

`pnpm gate`, `pnpm gate --db` (sites suite), walk steps `sites-compose`, `sites-brand-rollout`, `sites-export`, `sites-publish-snapshot`.

## To settle at the start

| Question | Status | Date | Owner |
| --- | --- | --- | --- |
| Words for page components and for web release | "Blocks": confirmed by the owner (2026-12-29), explained on first use. "On the web": settled by PO | 2026-12-29 | Manuel (review of "on the web") |
| Saved block patterns approvable inside the design system | Settled by PO: yes, v1 | 2026-12-29 | Manuel (review) |
| Major design changes on sites on the web | Settled by PO: per-site acceptance; minor changes automatic | 2026-12-29 | Manuel (review) |
| Who maintains elabs-components, and when it releases | Maintainer decided by the owner (2026-12-29): Manuel. Release plan open; precondition | Before Phase 0 | Manuel |
| OAuth for MCP | Decided by the owner (2026-12-29): OAuth "Sign in to Atlas" is the general way every MCP client connects (P0); personal API keys stay as the fallback | 2026-12-29 | Manuel |
| Outside tester sign-in | Open; recommended: GitHub sign-in | TBD | Manuel |
| Full design mockup before any public proposal | Required by the owner (2026-12-29); not made yet | Before any public proposal | Manuel |
| A company's own component library in Sites | Decided by the owner (2026-12-31): elabs blocks only, for now | 2026-12-31 | Manuel |
| Where shared metric definitions for dashboards live, and who may change them | Open; v1 (see "Dashboards (v1)") | Before the v1 work starts | TBD |
| How the human-only actions apply to assistant sessions signed in through OAuth | Open; settle in LB-1 | TBD | TBD |

## MCP

The `site` facade and its verbs; sites in `activity` (Used in), the design impact report and the release check.

## Linked research

- [RS-52](/Research/RS-52-atlas-sites/topic.md)
- [RS-44](/Research/RS-44-artifact-type-coverage/topic.md)
- RS-52 outputs: the [product spec (PRD)](/Research/RS-52-atlas-sites/outputs/2026-12-29-sites-prd.md), the [elabs-components RFC](/Research/RS-52-atlas-sites/outputs/2026-12-29-elabs-components-rfc.md) and the [launch kit](/Research/RS-52-atlas-sites/outputs/2026-12-29-launch-kit.md). The strategy and research notes behind them are listed in the RS-52 topic.
- RS-52 notes of 31 December 2026: the [review](/Research/RS-52-atlas-sites/notes/2026-12-31-concept-review.md) and the [market comparison](/Research/RS-52-atlas-sites/notes/2026-12-31-governed-composition-market.md).
- RS-44 output: [Pages always on theme](/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-pages-always-on-theme.md)
