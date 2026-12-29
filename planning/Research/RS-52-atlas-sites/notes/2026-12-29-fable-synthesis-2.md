---
type: "Research Note"
title: "Atlas Sites: final strategy"
description: "Final strategy: sites are composed from owned assets and approved components, not generated. Ten reuse scenarios, the component library, the MCP tools, safety, positioning, a phased plan and the decisions that remain."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-29T16:01:27Z"
status: "review"
---

# Atlas Sites: final strategy

Date: 29 December 2026. Basis: the four research files and the owner's brief. This version replaces the first memo.

**Evidence key.** `[oss]` = oss.md, `[com]` = commercial.md, `[pain]` = pain.md, `[reuse]` = atlas-reuse.md. `T3` = ranked pain theme 3, `W2` = unmet wish 2, `MVP 7` = implication 7 in pain.md, `S3` = reuse scenario 3. "Brief" = the context in your requests. **J:** marks my own judgment.

**Settled direction.** On 2026-12-17 the owner decided (RS-44) that a page is a tree of components from the elabs component library plus the tables it reads and writes. It holds no HTML, style sheet or script `[reuse §0, §1.6]`. This memo treats that as fixed.

## Verdict

**J:** Yes, add Sites. A site is composed from owned assets and approved components. It is never a hosted HTML file.

- Publishing finished HTML over MCP is a crowded niche `[oss §4]` `[com 1f]`.
- No surveyed tool describes sites built from separately owned, linked assets `[oss §3]` `[com §4.2]`.
- Atlas already has most of the reuse machinery: references by id, pins, "Used in", one reviewed design system, shared review and publication `[reuse §0]`.
- Component-only pages make consistency a property of the format. In HTML hosts, "brand consistency depends on the agent" `[oss §3]`.

**The catch:** four building blocks are missing or unreleased. There is no page kind in the code. Tables are on main but not in 0.1.0-rc.5. Pin rules are unsettled. Atlas has no anonymous reader `[reuse §1.1, §1.3, §1.6, §1.8]`.

## 1. Landscape in one page

### Who owns which position

| Position | Who | What gets published | Source |
|---|---|---|---|
| Single vendor, hosted | Claude Artifacts, ChatGPT Sites, Gemini Canvas, Grok Build, Copilot Pages | Pages and small apps on the vendor runtime. Remix makes a copy. | `[com 1a, §2]` |
| Several models, one vendor product | Perplexity Computer, Replit, Notion | Same, inside that vendor's application | `[com §2]` |
| Any assistant via MCP, hosted | Lovable, v0, Framer, Webflow, Notion, Gamma, Mintlify, GitBook, plus Netlify, Vercel, Cloudflare | Apps, sites and docs in the vendor's format | `[com §2]` |
| Any assistant by design, hosted hubs | Spacesheep, Display, Dir, Stacktree, Tiiny Host | Mainly standalone HTML or Markdown pages | `[com 1f, §4.2]` |
| Any assistant, self-hosted, finished HTML | artifact-server, slashdocs, artifact-site, string-artifacts, pinwall, anvilnine, dada-page, pagecast, glance, coda0HQ | Finished HTML, folders, ZIPs | `[oss rows 2 to 11, §3]` |
| Any assistant, self-hosted, typed artifacts | openartifactsai/open-artifacts, Open Artifact, dada-page | Slides, docs, sheets, dashboards, pages. No cross-asset references described. | `[oss row 1, §3]` `[com 1f]` |
| Shared design libraries across sites, hosted builders | Webflow Shared Libraries, Framer shared components | Design components cascade to sites after acceptance. Framer has no HTML export. | `[reuse §2.1]` `[com 1d]` |
| Self-hosted deployment with MCP | Coolify, Dokploy, openberth, bex | Anything the agent deploys | `[oss rows 19 to 22]` |
| Data sites, static output | Observable Framework, Evidence, Quarto, marimo | Analytics reports and data apps | `[oss rows 23 to 26]` `[com 1e]` |

### Three kinds of reuse, and who has them

| Reuse of | Who does it today | Limit |
|---|---|---|
| Design components | Webflow, Framer, Figma libraries `[reuse §2.1]` | Hosted builders. Not tied to data assets or to AI publishing. |
| Content | Contentful and Sanity references, Notion synced blocks, Coda cross-doc tables `[reuse §2.1]` | Content systems, not AI site publishing |
| Data and visuals, live or version-locked | Observable imports `[reuse §2.1]`. Claude, ChatGPT Sites and LibreChat on their own runtime `[com 1a]` `[oss row 13]`. | Analytics-centered or bound to one vendor |
| All three, any assistant, on your server | None found `[oss §3]` `[com §4.2]` | The open space |

### What is taken

- "One link any AI can update" belongs to Spacesheep and Display `[com main finding]`.
- Self-hosted HTML publishing with versions and comments is converging `[oss §4]`.
- Cascading design libraries across sites belongs to Webflow and Framer `[reuse §2.1]`.
- MCP reach is table stakes `[com trend 2]`.

Caveat: these findings rest on READMEs and public pages. "Not described" does not prove absence `[oss method]` `[reuse conventions]`.

## 2. What to learn from: top 6

| # | Product | Mechanic to copy | Atlas adaptation | Source |
|---|---|---|---|---|
| 1 | Webflow Shared Libraries (with Framer) | Update the library once. Changes cascade to sites after they are accepted. Each designer can review and accept. | Design changes reach sites after one review with an impact list. Web-released sites accept major changes per site. | `[reuse §2.1]` |
| 2 | usestring/string-artifacts | Provenance per version (person, agent, model). Agent rights never exceed the sponsoring person. Share links with password, expiry and use limit. Secret scan on publish. | Atlas already acts as the person `[reuse §1.8]`. Add assistant and model to each revision, plus link limits. | `[oss row 5, §2.2]` |
| 3 | Framer MCP (with dada-page) | Agent changes stay unpublished, can be compared with main, and go live only when chosen. | Already the Atlas rule for Public: private copy, then `proposal_submit` `[reuse §1.8]`. Apply it to sites unchanged. | `[com §3.3]` `[oss row 8]` |
| 4 | razorpay/slashdocs (with pinwall) | Comments anchored to exact text or a chart spot. Approvals re-trigger on change. Agent pushes conflict instead of overwriting. | Anchor comments to page components. Re-open approval when an embedded asset changes (DG-632 re-approval card). | `[oss §2.4]` `[reuse §1.3]` |
| 5 | ChatGPT Sites | Private preview, private by default, admin approval for outside release. Anti-pattern: restore covers code only, and there is no combined backup. | Same ladder. Export covers site, assets, data and history. | `[com §3.2, §4.3]` |
| 6 | openartifactsai/open-artifacts (with Pagecast) | One install command per assistant. Agent rules to ask before DNS, public sharing or paid resources. Re-sync to the same URL. | Per-assistant installer. Ask-first rules in tool descriptions. One stable URL per site. | `[oss §2.1, §2.3]` |

Runners-up: Observable version locking for the live or pinned choice `[reuse §2.1]`. Sanity incoming references as "Used in" for content `[reuse §2.1]`. openberth for one-command HTTPS `[oss §2.5]`. Mintlify and GitBook for a read-only interface for AI readers `[com §3]`.

## 3. Where Atlas can do clearly better

| # | Differentiator | Ranked pain | Why others fall short | Atlas today and gap |
|---|---|---|---|---|
| 1 | **Same look from any model.** Sites are composed only from approved components and one design system. | T7 changes break working parts, T14 accessibility left to chance | Publishers accept arbitrary HTML `[oss §3]`. A 2026 survey reports 59% of design-system teams see UI that bypasses the system `[reuse §2.1]`. | Theme applies to every asset today `[reuse §1.5]`. Needs the page kind and three theme locks `[reuse §1.6]`. |
| 2 | **Sites made of owned assets and tables, by reference.** | T10 static snapshots | Publishers host finished HTML, folders or ZIPs `[oss §3]`. Hubs store standalone pages `[com §4.2]`. | References, pins and "Used in" exist `[reuse §1.2 to §1.4]`. Needs site embeds and table bindings. |
| 3 | **One reviewed change reaches every site, with impact shown first.** | T3 overwrites and lost history, T9 review across tools | Artifact hosts version whole pages. Design libraries cascade, but only inside hosted builders `[reuse S3, S5]`. | Design review with impact report is done (DG-326) `[reuse §1.5]`. Needs sites as a counted kind. |
| 4 | **Releasing a site checks what it embeds.** | T5 accidental exposure | No surveyed tool ties publishing to a linked-asset graph `[oss §3]`. Over 35,000 Grok-built apps were found open by link `[com §4.5]`. | Table publishing questions (DG-588) and brand checks (DG-610) are on main `[reuse §1.5, §1.7]`. Needs the site check. |
| 5 | **One working copy the next assistant continues, and you own it.** | T2 lock-in, T4 lost in chats | Vendor artifacts live in the vendor's product `[com §2]`. Publishers store opaque HTML `[oss §3]`. | Plain-text sources, history and compare exist `[reuse S9]`. Needs handoff context and more verified clients. |

**Not a differentiator today:** ease of self-hosting (T6). commercial.md calls setup "Atlas's own hurdle" `[com §4.8]`.

## 4. What people miss most

Ranking is **J**, built on pain.md's own ranking.

| # | Unmet need | Evidence (verbatim) | Source | Atlas answer |
|---|---|---|---|---|
| 1 | One store every assistant can use | "I've been looking for a provider-agnostic version of Claude Artifacts for a while." | HN, 2026-10-06 `[pain W1]` | The workspace itself |
| 2 | Publish from the chat to my own infrastructure | "I'd like the same workflow with everything stored on a machine I control." | r/ClaudeAI `[pain T6]` | Sites on the user's server |
| 3 | One stable link that survives updates | "now there is 2 links in his mailbox" | r/mcp `[pain T1]` | One URL per site, content updates in place |
| 4 | Private sharing with specific people | "the only native way to share one is a public link." | r/BuildWithClaude `[pain W9]` | Private by default, named people |
| 5 | Visible diffs, edits that do not destroy | "I wish I could see a sort of git differential" | X, 2025-05-28 `[pain W4]` | Revisions, compare, patch writes |
| 6 | Review by people who do not use the AI tool | "how do you get feedback from people who don't use Claude?" | r/ClaudeAI `[pain T9]` | Comments and proposals in Atlas |
| 7 | Find it again | "Last week I rebuilt a dashboard from scratch because I couldn't find the original." | r/ClaudeAI `[pain T4]` | A site is a searchable asset |
| 8 | Live data that can still be shared | "sounds amazing until you find out that you can't share it." | X @koomai `[pain T1]` | Table bindings plus the release check |

Caveat: pain.md calls its ranking qualitative and notes that many voices promote their own tools `[pain method]`.

## 5. The concept: composed, not generated

**Name:** Atlas Sites.

**Promise:** A website composed from your assets and your design system. Any assistant builds it, and it looks like yours every time.

### 5.1 The site model

A site has four parts and nothing else.

| Part | What it is | Status |
|---|---|---|
| **Component tree** | Pages, each a tree of approved components from the elabs catalog. Stored as short declarative text. No HTML, style sheet or script. | Decided in RS-44. No page kind in the code yet `[reuse §1.6]`. |
| **Embedded assets** | Charts, diagrams, illustrations, story scenes, document sections and whiteboard tiles, referenced by id. Each reference is pinned or following. | References and pins exist for documents and stories `[reuse §1.2, §1.3]`. Site embeds are new. |
| **Table bindings** | Views of tables that data components read. Later, forms that write rows. | Tables are on main, not in rc.5. Placing tables in other assets is planned (DG-593) `[reuse §1.7]`. |
| **Site frame** | Navigation, routes, page titles and descriptions, the resolved design system, visibility. | New `[reuse §3]`. |

Atlas draws the site from these parts. A theme change therefore reaches every page, old ones included `[reuse §1.6]`.

### 5.2 Who can change what

| Layer | Who changes it | Review | How it reaches sites |
|---|---|---|---|
| Component code | Library maintainers | Library release | With an Atlas release. Organization packs hold "data and styling only, never code" `[reuse §1.5]`. |
| Design system (colours, type, spacing, logo) | Design owners | Design proposal with impact report. An assistant cannot approve it `[reuse §1.1, §1.5]`. | Following sites redraw after approval |
| Patterns and site templates (saved arrangements of approved components) | Design owners. Anyone may propose. **J** | Same design review | Available to every site once approved |
| Page structure and content | Site owner, editors, and assistants acting as them `[reuse §1.8]` | Draft freely. Changes to a site in Public go through a proposal `[reuse §1.8]`. | On publication |
| Embedded assets | Each asset's owner | The asset's own review | Following embeds update. Pinned embeds show a stale notice with "Update pins" `[reuse §1.3]`. |
| Table rows | Table editors | Table rules | Live lists update. Charts stay fixed at publishing (DG-593) `[reuse §1.7]`. |
| Outside release and brand policy | Administrators | Release check | Decides what may leave the workspace (DG-610) `[reuse §1.5]` |

**J:** the rule in one line: site authors choose and arrange, and they never restyle.

### 5.3 How a brand change rolls out

1. A design owner drafts the change in the design system and submits a proposal.
2. The impact report counts the followers per kind, now including sites. It shows samples in light and dark and lists contrast pairs below threshold (DG-326) `[reuse §1.5]`.
3. Approve is enabled only after the report is opened. An assistant cannot approve `[reuse §1.1, §1.5]`.
4. After approval, Atlas redraws every following site. Nobody edits a site.
5. Approved content stays as approved, and sites can pin a design system version (DG-321) `[reuse §1.5]`.
6. Folder design systems based on the official one follow its updates. Partner sites inherit the change and keep their differences (DG-611) `[reuse §1.5]`.
7. **J:** for sites released outside the organization, minor changes follow automatically. Major changes wait for the site owner's acceptance, as Webflow does `[reuse §2.1]`.

### 5.4 How "Used in" spans sites

- Every embedded asset lists the sites and pages that show it. Site owners get the inbox note on a new version `[reuse §1.4]`.
- Every table lists the sites that read it. Deleting or taking back a table shows that list first (DG-593) `[reuse §1.4]`.
- The design system counts sites in its usage by version and kind (DG-603) `[reuse §1.5]`.
- The impact list answers questions across levels, such as table to chart to site (DG-632, planned) `[reuse §1.3]`.
- **J:** patterns and components get usage counts too. That is what makes deprecating one safe.
- **J:** the list marks sites released outside the organization, so owners see outside exposure before they change an asset.

### 5.5 Pinned or following

Atlas today pins embeds when the author saves. Authors see live content and a stale notice (DG-469). A general pin or follow rule with "a default by kind" is planned and waits on a trial (DG-632) `[reuse §1.3]`.

| Reference | Site inside the organization | Site released outside |
|---|---|---|
| Chart, diagram, illustration, story, document section | Today's rule: pinned at save, stale notice, "Update pins". Follow once DG-632 ships. | Pinned, shown as approved. Updating needs the site owner. **J** |
| Table shown as a list | Live, as DG-593 defines for documents `[reuse §1.7]` | Live only for columns cleared in the release check. **J** |
| Chart that reads a table | Fixed at publishing (DG-593) | Fixed at publishing |

### 5.6 States and visibility

In Atlas, "Public" means everyone signed in. It is the organization's library, not the internet, and "there is no anonymous actor" `[reuse §1.8]`. Sites therefore need one new level.

| Level | Readers | Status |
|---|---|---|
| Private | Owner and editors | Exists |
| Shared | Named people and groups | Access tools exist (`asset_access_*`, `folder_access_*`) `[reuse §1.9]` |
| Public | Everyone signed in | Exists, guarded by `editLive` and proposals `[reuse §1.8]` |
| **Web** | Invited outsiders, link holders, or anyone | New. Needs a visitor model, a content origin and the release check. |

Further rules:

- One stable URL per site. Withdrawing a web release is reversible and keeps the URL `[pain T1, MVP 4]`.
- Search indexing stays off unless the owner enables it `[pain MVP 6]`.
- Custom domains with automatic HTTPS arrive with web release `[pain MVP 12]` `[oss §2.5]`.
- Export: a static ZIP of the drawn site, and a full archive of site, assets, data and history `[pain MVP 10]` `[com §4.3]`.

## 6. The Atlas way: 10 reuse scenarios

Ordered by strength (**J**). Scenarios come from atlas-reuse.md §2.2. "Cannot" means not described in the surveys.

| # | Scenario | Pain solved | Why competitors cannot | What Atlas must build |
|---|---|---|---|---|
| 1 | **One design system, every site.** Any site is drawn with the workspace or folder design system, whichever model wrote it. `[S2]` | T7 regressions, T14 accessibility | Publishers accept arbitrary HTML, so the look depends on the agent `[oss §3]` | Page kind, v1 component set, the three theme locks |
| 2 | **A chart updated once updates 12 sites, under review.** Pinned sites keep their revision until the owner accepts. `[S3]` | T3 overwrites, W4 diffs, T1 stale links | Hosts version whole HTML pages. Design libraries review design, not data assets `[reuse S3]`. | Site embeds, stale list before release, pin or follow (DG-632) |
| 3 | **One linked table feeds a pricing page and three partner microsites.** A price changes once. `[S1]` | T10 static snapshots, T7 upkeep | No tool describes a page that references a separately owned table by id `[oss §3]` | Table bindings for page components, a release with tables, DG-593 |
| 4 | **Release checks what a site embeds.** Private assets, off-brand assets and tables with private answers are listed, with "nothing preselected". `[S8]` | T5 exposure | No tool ties publishing to a linked-asset graph `[oss §3]` | Site release check built on DG-588 and DG-610 |
| 5 | **A brand change rolled out across all sites with one review.** The impact report lists the sites. `[S5]` | T9 review across tools, T3 history | Webflow and Framer cascade only inside hosted builders `[reuse S5]` | Sites as a kind in the impact report and usage counts |
| 6 | **Any assistant continues a site by composing.** It reads the tree, the linked assets and the design system, then changes one part. `[S9]` | T7 "breaks two other things", T11 small edits | Most publishers store opaque HTML `[oss §3]` | `site` read and patch with revision checks, handoff context |
| 7 | **Partner microsites from one template, each with its folder design system.** `[S7]` | T7 upkeep, duplicated work | Multi-site libraries exist in Webflow, hosted. Not described for the open-source publishers `[reuse S7]`. | Site templates in the pack, folder copy with relinking (DG-631) |
| 8 | **The same diagram or story on a document, a story and a site.** One edit, every owner notified. `[S6]` | T4 lost work | Open Artifacts' site is a sharing host for artifacts `[oss §3]` | Embed components for each asset kind |
| 9 | **Impact before deletion or change.** Atlas lists affected sites across several levels. `[S10]` | T7 maintainability, T3 | Sanity offers incoming references, but not for AI-published sites `[reuse S10]` | "Used in" for sites and tables, impact list (DG-632) |
| 10 | **A form on one site writes a table that another site shows.** `[S4]` | T10 no durable state | String Artifacts keeps form data per page, not as a shared table `[oss row 5]` | Forms (DG-590) and outside respondents, both deferred |

## 7. The component library

### 7.1 What ships in v1

Atlas installs the elabs packages ai, charts, data, editor, flow, icons, tokens, ui and cli at 6.1.0. The catalog has 70 types `[reuse §1.6]`.

**J:** the list below is my proposal. The page contract must map each entry to a catalog type. An entry with no catalog type becomes a library request before the MVP starts.

| Group | MVP | Added in v1 |
|---|---|---|
| Frame | Site header with navigation, footer | Breadcrumb, in-page section menu |
| Layout | Page, section, columns, stack | Divider, tabs |
| Content | Hero, heading, text (Markdown subset), image, card, card grid, callout, call-to-action band, button | Gallery, quote, FAQ, steps, logo strip, badge |
| Data | Table as list, key figure, saved chart | Table as cards, pricing table |
| Asset embeds | Diagram, illustration, document section | Story scene or player, whiteboard tile |
| Later | | Form, poll (DG-590), search, language switch |

Site templates ship in the organization pack, which already carries starters and templates `[reuse §1.5]`. **J:** start with two (product page, partner microsite), then add pricing page, report and event page.

**J (outside the research files):** the component library has more packages than Atlas installs today. Check them for site sections before building any.

### 7.2 How the AI is constrained over MCP

1. **Discover first.** `site` `catalog` returns the approved components, patterns and templates with their property schemas and allowed values.
2. **Reuse order in the tool description.** Templates, then patterns, then components, then a library request. Diagrams already follow "components, then products, then catalog, then custom" `[reuse §1.2]`.
3. **Lock 1: storage only as components.** A write is a component tree or it is refused `[reuse §1.6]`.
4. **Lock 2: an allow list that refuses paint values.** Unknown components, unknown properties, literal colours, fonts, style attributes, HTML and script are refused `[reuse §1.6]`. Atlas already refuses off-system values on on-brand assets (DG-610) `[reuse §1.5]`.
5. **Refusals teach.** The answer names the path, the rule and the approved alternative. For foreign HTML, "it refuses the HTML and returns the catalog and templates" `[reuse §3.1]`.
6. **Lock 3: a drawn proof.** The server draws the page and fails it on any non-theme colour `[reuse §1.6]`.
7. **Same gate for people.** **J:** the editor in the interface uses the same validator as MCP.
8. **Provenance, not appearance.** "Atlas records which assistant made a piece. The look does not show it." `[reuse §3.1]`

### 7.3 Missing components: proposed, never one-off

RS-44 sets the rule: "Missing abilities are added to the library, never to one page." `[reuse §3.1]` **J:** two routes implement it.

| Route | When | Flow | Result |
|---|---|---|---|
| **Pattern proposal** | The need can be met by arranging approved components | The assistant or person saves the arrangement and proposes it to the design system. Design owners review it like any design change. | A named pattern every site can use, tracked in "Used in". Data only, no code. |
| **Library request** | The need cannot be composed | `site` `request-component` files the need, the page and a text sketch. The site ships with the closest approved fallback. | The component arrives in a library release with schema, allow-list entry and proof fixtures. |

Never allowed: a custom component stored in one site, or a raw HTML block.

**J:** show the request queue per workspace. Counting requests by component tells the library what to build next.

### 7.4 How consistency is verified

| Check | Runs | Catches | Status |
|---|---|---|---|
| Schema and allow list | Every write, MCP and interface | Unknown components, paint values, HTML | To build (locks 1 and 2) |
| Drawn proof | Preview, publication, after a design or library change | Non-theme colours, contrast failures | To build (lock 3) |
| Theme-lock regression fixtures | Every library upgrade | The five custom-colour holes from the RS-44 probe | To build. The library's own check "lets five kinds of custom colour through" `[reuse §1.6]`. |
| Brand status of embeds | Release | Off-brand assets and folder-design-system assets going to Public | On main (DG-610). Extend to sites. |
| Design impact report | Every design proposal | Sites affected, contrast drops | Done (DG-326). Extend to sites. |
| Cross-model proof | Every release | Three assistants build one brief. All proofs must pass. | New test **J** |
| Usage and health | Continuous | Sites on old design versions, unused patterns | DG-607 is active `[reuse §1.5]` |

**Holes that remain (J):** uploaded images are not theme-checked. An embedded asset can be switched to off brand. Wording and tone are not checked. The static export must carry the resolved tokens.

## 8. MCP tool surface

One new facade tool, `site`, in the style of `story`, `chart`, `table` and `design` `[reuse §1.9]`. Everything else reuses shared tools.

### New: `site`

| Verb | One line |
|---|---|
| `catalog` | List approved components, patterns and templates with property schemas and allowed values. |
| `create` | Create a draft site from a template or a page outline. Returns id, revision and preview link. |
| `read` | Return handoff context: purpose, page trees, embeds and their pins, table bindings, design system, open comments. |
| `write` | Patch one page or section against `expectedRevisionId`. Refusals name the rule and the approved alternative. |
| `embed` | Place, move or remove an asset reference by id, pinned or following. |
| `bind` | Connect a data component to a table view. |
| `repin` | Show what changed in stale embeds and update their pins. |
| `preview` | Draw the draft. Return the preview link, the drawn-proof result, a diff and broken references. |
| `check` | Run the release check: private or off-brand embeds, private answers, exposed columns, links, accessibility. |
| `export` | Produce the static ZIP or the full archive. |
| `request-component` | File a pattern proposal or a library request. Return the approved fallback. |
| `web` (v1) | Request or withdraw a web release. Report state and URL. Needs the owner's approval. |

### Reused unchanged

| Need | Existing tools `[reuse §1.8, §1.9]` |
|---|---|
| Review and publication | `proposal_submit`, `proposal_review`, `proposal_approve`, `publications_list`, `published_read` |
| History and restore | `history_*` |
| Comments | `comment*` |
| Where used | `activity` (Used in) |
| Search | `find` |
| Access | `asset_access_*`, `folder_access_*` |
| Design | `design` (`read`, `impact`, `preview`), `theme_read` |
| Data and visuals | `table`, `workbook`, `chart`, `diagram_*`, `story` |

Rules:

- The Public guard applies: no change to a site in Public without `editLive: true` `[reuse §1.8]`.
- **J:** every site action in the interface has an MCP equivalent, within the person's rights.
- **J:** keep the word "component" for one thing per tool. Diagram components already own `component_*` `[reuse §1.2, §1.9]`.

## 9. Safety and limits

### Safety

- **No foreign code.** Component-only pages mean "no foreign code runs" `[reuse §5]`. This removes most of the risk that HTML hosts carry `[oss §4]`.
- **Release check on embeds.** Each private asset, off-brand asset or exposed table column is asked about, with nothing preselected `[reuse S8, §1.7]`.
- **Permission-checked embeds.** On whiteboards, readers without access already see a placeholder without a name `[reuse §1.2]`. Site visitors get the same rule.
- **Separate content origin for web releases.** **J:** still worth it for cookies and uploaded media `[oss §4]`.
- **Scan text and table columns for secrets before a web release** `[oss §2.2]` `[pain MVP 8]`.
- **An honest boundary.** Self-hosting does not keep content away from a cloud model the user connects `[pain cross-LLM]`.

### What Sites will not do

- No HTML, style sheet or script in a site. Decided `[reuse §1.6]`.
- No one-off components `[reuse §3.1]`.
- No off-brand site in Public unless administrators allow it (DG-610) `[reuse §1.5]`.
- No server code, databases, secrets or build jobs `[com §4.6]`.
- No app or container deployment. Hand off through the static export `[oss §4]`.
- No AI credit layer and no built-in model `[pain cross-LLM]`.
- No forms for outside respondents until Atlas has a visitor model (DG-590) `[reuse §1.7]`.
- **J:** no import that hosts old HTML. An assistant rebuilds the content from the catalog instead.

## 10. Positioning

### The problem with the current claim

- Several hubs already pitch "any AI", and commercial.md finds that claim no longer distinctive `[com main finding]`.
- Atlas is verified with one client today (Brief).
- **J:** "THE platform for ALL LLMs" is the claim rivals can match and Atlas cannot yet prove.

### The defensible claim

Every assistant composes from the same owned assets and the same approved components. The result is consistent whichever model made it, and one reviewed change reaches every place it is used `[reuse §4]`.

- **Category:** the shared asset workspace where every assistant builds from the same parts.
- **Line:** Any assistant. Same assets, same components, same result. All yours.
- **Contrast line:** Other tools let any AI write a page. Atlas has every AI build from your assets and your design system.

Why it lands:

- Atlas already promises this for assets: "Whoever wrote it, person or model, it looks like it came from the same company" `[reuse §1.5]`.
- Design-system teams report the opposite elsewhere: "59% report UI bypassing the design system" `[reuse §2.1]`. Caveat: the survey covers design-system practitioners, not site owners `[reuse §5]`.

### Three proof points

1. **Same result from any model.** Three assistants build three partner sites from one table and one design system. The sites match `[reuse §4]`.
2. **Change once, review once.** One price change reaches every following site. One design change is approved once, with the sites in its impact list `[reuse §4]`.
3. **Yours, and safe to release.** The release check flags a private chart. Export takes site, assets, data and history. It runs on your server under Apache 2.0 `[reuse §4]` `[com §4.3]`.

### What must be true in the product

| Claim | Requirement | Today |
|---|---|---|
| Same components | Component-only page format, validated on the server, with the three locks | Decided, not built `[reuse §1.6]` |
| Same assets | Site embeds and table bindings by id, pinned or following | References exist. Tables are on main only. DG-593 planned `[reuse §1.7]`. |
| One reviewed change | Sites counted in impact reports and "Used in" | Review and impact exist for other kinds `[reuse §1.5]` |
| Any assistant | Compatibility matrix with at least three verified clients, one on local models `[pain cross-LLM]` | Claude Code only (Brief) |
| Safe to release | Release check on embeds, visitor model for outside readers | No anonymous reader today `[reuse §1.8]` |
| Yours | Export and import round-trip. Readers need no AI account `[com §4.7]`. | Asset export exists. Open export planned (DG-633) `[reuse §3]`. |

**J:** claim only what a released version does. Tables and pages are not in 0.1.0-rc.5.

## 11. Phased plan

Thresholds are **J**, proposed as starting points.

| Phase | Scope | Depends on | Success metrics |
|---|---|---|---|
| **0. Contract** | Page contract (component tree, allow list, formulas, table bindings) as RS-44 orders it. Site contract (frame, routes, embeds, pins). v1 component list mapped to the catalog. Fixtures, including the five colour probes. A compose trial with two more clients. | Nothing | All five probe holes refused. Two further clients complete one compose flow. Every listed component has a catalog type or a library request. |
| **MVP** proves: any assistant composes an on-brand site from owned assets | Page kind and site frame. MVP component set and two templates. Embeds of charts, diagrams, illustrations and document sections with today's pin rule. Table list and key figure. "Used in" for sites. Sites in design impact and usage. Private, Shared and Public levels through existing proposals. Static ZIP export. The `site` tool without `web`. | A release that contains tables. Phase 0. | Three assistants build one brief with zero non-theme values in the drawn proof. At least 60% of trial sites use an existing asset or table. One design change, approved once, shows on every following site. A second assistant continues a site without the original chat in 9 of 10 trials. |
| **v1** | Web release with a visitor model, content origin, release check, stable URL, custom domains. Pin or follow per reference with re-approval (DG-632). Multi-level impact. Patterns and library requests. Remaining v1 components. Comments on page components. Full archive export. One-command install per assistant. Public compatibility matrix. | DG-632 and its trial. DG-593. | Zero exposure incidents. Install to first released site in under 30 minutes without a terminal. At least 30% of sites edited by two different assistants. Median library request answered within two weeks. |
| **Later** | Forms and polls on sites with outside respondents (DG-590). Microsite copy with relinking (DG-631). MCP Apps and WebMCP `[oss §4]`. Read-only interface for AI readers `[com §3]`. Organization inventory and stale-site report `[pain MVP 15]`. Optional hosted edition. | Visitor model | Organizations with 20 or more live sites. Sites per shared table. Export round-trip success. |

## 12. Risks and kill criteria

### Risks

| # | Risk | Evidence | Mitigation |
|---|---|---|---|
| 1 | Tables are not in the published release | rc.5 has no tables. Main is 845 commits ahead `[reuse §0, §5]`. | Tie the MVP to the release that carries tables |
| 2 | Pin meaning is unsettled | "today the word pinned means five different things" `[reuse §1.3]` | Reuse the document rule in the MVP. Adopt DG-632 in v1. |
| 3 | Component-only sites feel limiting | "a page can do only what the library offers" `[reuse §5]` | Good templates, patterns, a fast library request route |
| 4 | The theme lock has holes | Five kinds of custom colour passed the library check `[reuse §1.6]` | Ship the three locks and the probe fixtures with Sites |
| 5 | No outside reader exists | "there is no anonymous actor" `[reuse §1.8]` | Organization sites plus static export first. Web release in v1. |
| 6 | A change propagates into a released site | Live embeds can change a page without review `[reuse §5]` | Pinned by default outside. Stale notices. Re-approval. |
| 7 | Permission leaks through embeds | Private assets or table rows on an outside site `[reuse §5]` | Release check built on DG-588 and DG-586 patterns |
| 8 | Competitors add libraries or references | Webflow and Framer already cascade design `[reuse §5]`. Open Artifacts ships fast `[oss row 1]`. | The edge is the combination: data assets, components, review, ownership |
| 9 | Vendors publish in one click | ChatGPT Sites, Grok Build, Perplexity Computer `[com §4.8]` | Do not compete on app runtime |
| 10 | Setup friction | Setup is Atlas's own hurdle `[com §4.8]` | One-command install. Target teams with IT, then consultants `[pain §3]`. |
| 11 | "All LLMs" is unproven | One verified client (Brief) | Compatibility matrix before the claim |
| 12 | Roadmap status lags the code | Items marked planned have code on main `[reuse §1.1]` | Plan Sites against the code, not item status |
| 13 | Thin evidence | Pain ranking is qualitative `[pain method]`. Gaps come from READMEs `[oss method]`. | Run the five validation flows before building past a prototype `[pain]` |

### Kill criteria

All **J**.

1. **Composition unused.** After the MVP trial, fewer than 40% of sites use an existing asset or table. Stop Sites as a type and offer export to hosts.
2. **Constraint too tight.** More than 40% of trial users abandon a site because the catalog lacks what they need. Fix the library first, or stop.
3. **Refusal loops.** A second or third client cannot finish a compose flow without repeated refusals after eight weeks of effort. Pause Sites and fix the contract.
4. **Lock cannot be closed.** The drawn proof still passes off-theme output after Phase 0. Do not ship, because the consistency claim would be false.
5. **Overtaken.** A rival ships live cross-asset references with governed components before Atlas v1. Drop the category claim and reposition on self-hosted governance.
6. **Scope pull.** More than half of Sites requests ask for backends, custom code or builds. Hold the line or stop.

## 13. Decisions that remain

Already decided by RS-44 and removed from this list: what a page is made of, raw HTML hosting, and where missing abilities go `[reuse §1.6, §3.1]`.

### Decision 1: Which claim leads from now on?

| Option | Pros | Cons |
|---|---|---|
| A. Keep "the shared artifact platform for all LLMs" | Big and simple. Matches stated demand `[pain W1]`. | Rivals claim the same `[com main finding]`. One verified client (Brief). |
| B. Lead with "same assets, same components, same result, all yours". Any assistant is a proof point. | Defensible with what Atlas has `[reuse §4]`. Answers a measured problem `[reuse §2.1]`. Keeps ownership central. | Needs a demo to land. Depends on the page kind shipping. |
| C. Lead with self-hosting alone | Clear audience `[pain §3]`. | Ten projects say the same `[oss §4]`. Makes setup the headline. |

**Recommendation: B.** Earn A later with the compatibility matrix.

### Decision 2: How far does the MVP reach?

| Option | Pros | Cons |
|---|---|---|
| A. Sites for signed-in readers, plus static export for outside use | Uses the existing permission and review model `[reuse §1.8]`. Proves composition and consistency early. Export covers clients in the meantime. | The top pain, sharing with outsiders, is only half answered `[pain T1]`. An exported site is a snapshot. |
| B. Web release in the MVP | Answers the top pain directly. Stronger launch story. | Needs the visitor model, content origin and release check first `[reuse §5]`. Highest exposure risk in the first version. |
| C. Signed-in readers only, no export | Smallest build. | No answer for consultants and agencies `[pain §3]`. Weak ownership story. |

**Recommendation: A.** Build the visitor model once, for all assets, and make Sites its first user in v1.

### Decision 3: One asset kind or two?

| Option | Pros | Cons |
|---|---|---|
| A. A `site` kind that contains its pages | One thing to explain and publish. One revision history. | A single page needs a site around it. Pages cannot be reused across sites. |
| B. A `page` kind as RS-44 defines it, plus a `site` kind that orders pages and holds the frame | Matches RS-44's order `[reuse §1.6]`. Mirrors workbooks over tables (DG-587) `[reuse §1.7]`. Pages can be reused and reviewed alone. | Two kinds to version and publish together. More rules for "Used in". |
| C. Pages only. A site is a folder of pages with a navigation file. | Least new machinery. Folder publishing exists `[reuse §1.8]`. | No single asset to release, export or roll back. |

**Recommendation: B.** It follows the decision already taken and reuses a pattern users will know from workbooks.

### Decision 4: Which pin rule do site embeds use?

| Option | Pros | Cons |
|---|---|---|
| A. Reuse today's document rule in the MVP, then adopt DG-632 in v1 | No sixth meaning of "pinned". Ships without waiting for the trial `[reuse §1.3]`. | Internal sites cannot follow live at first. |
| B. Wait for DG-632 before starting Sites | One clean rule from day one. | Sites depends on a trial that has not run `[reuse §1.3]`. |
| C. Sites follow live by default | Strongest "always current" demo. | A change can reach a released site without review `[reuse §5]`. |

**Recommendation: A.** Table lists stay live as DG-593 defines.

### Smaller decisions for the contract

- **Names.** "Component" already means a diagram component, and "Public" does not mean the internet `[reuse §1.2, §1.8]`. Pick distinct words for page components and for web release.
- **Patterns.** Confirm that saved arrangements may be approved inside the design system (section 7.3).
- **Major design changes on released sites.** Automatic, or accepted per site (section 5.3).
- **Hosted edition.** Defer, but note that non-technical founders may expect one `[pain §3]`.

## Changes against the first memo

- A site is now defined as component tree, embedded assets, table bindings and frame. The sandboxed HTML import block is gone.
- The old Decision 1 is settled by RS-44. Two new decisions replace it: MVP reach, and one kind or two.
- The MCP surface is one `site` facade plus Atlas's shared tools, instead of nine standalone tools.
- "Public" is now distinguished from web release, because Atlas has no anonymous reader.
- Positioning leads with consistency from shared parts. Ownership stays central.
- The plan starts with a contract phase and names its dependencies on tables, DG-593 and DG-632.

# Citations

- Filed on 29 December 2026 from `fable-synthesis-2.md`, in research topic [RS-52 Atlas Sites](../topic.md).
- `oss.md` in the text above is [Open-source landscape: AI artifact platforms and agent-driven website publishing](2026-12-29-oss.md).
- `commercial.md` in the text above is [Atlas: commercial landscape for AI-built artifacts and small websites](2026-12-29-commercial.md).
- `pain.md` in the text above is [User needs and pain: AI artifacts, canvases and AI-built websites](2026-12-29-pain.md).
- `atlas-reuse.md` in the text above is [How the Atlas way of working adds value to Sites: reuse of assets, tables and design systems](2026-12-29-atlas-reuse.md).
- External sources are linked or named where they are used above.
