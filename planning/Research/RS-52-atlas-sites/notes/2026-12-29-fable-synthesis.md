---
type: "Research Note"
title: "Atlas Sites: strategy memo"
description: "First strategy memo: the verdict, the landscape, six products to learn from, where Atlas can do better, the Sites concept, a phased plan, the risks and three decisions for the owner."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-29T16:01:27Z"
status: "review"
---

# Atlas Sites: strategy memo

Date: 29 December 2026. Basis: the three research files only.

**Evidence key.** `[oss]` = oss.md, `[com]` = commercial.md, `[pain]` = pain.md. `T3` = ranked pain theme 3, `W2` = unmet wish 2, `MVP 7` = implication 7 in pain.md. "Brief" = the context in your request. **J:** marks my own judgment.

## Verdict

**J:** Yes, add Sites. Build it as a composition layer over linked Atlas assets, not as another HTML host.

- A plain "publish HTML over MCP" site would not stand out. At least ten open-source projects already do that `[oss §4]`. One directory lists 22 tools that publish what any AI makes `[com 1f]`.
- The open position is a site made of live, linked, permission-checked assets on the user's own server `[oss §3]` `[com §2]`.
- **J:** Sites also forces three foundations the positioning needs anyway: external sharing, revision provenance and proof on more than one assistant.

## 1. Landscape in one page

### Who owns which position

| Position | Who | What gets published | Source |
|---|---|---|---|
| Single vendor, hosted | Claude Artifacts, ChatGPT Sites, Gemini Canvas, Grok Build, Copilot Pages | Pages and small apps on the vendor runtime. Remix makes a copy. | `[com 1a, §2]` |
| Several models, one vendor product, hosted | Perplexity Computer, Replit, Notion | Same, inside that vendor's application | `[com §2]` |
| Any assistant via MCP, hosted | Lovable, v0, Framer, Webflow, Notion, Gamma, Mintlify, GitBook, plus Netlify, Vercel, Cloudflare | Apps, sites and docs in the vendor's format, or whatever the agent brings | `[com §2]` |
| Any assistant by design, hosted hubs | Spacesheep, Display, Dir, Stacktree, Tiiny Host | Mainly standalone HTML or Markdown pages | `[com 1f, §4.2]` |
| Any assistant, self-hosted, finished HTML | artifact-server, slashdocs, artifact-site, string-artifacts, pinwall, anvilnine, dada-page, pagecast, glance, coda0HQ | Finished HTML, folders, ZIPs | `[oss rows 2 to 11, §3]` |
| Any assistant, self-hosted, typed artifacts | openartifactsai/open-artifacts (local-first, site is a sharing host), Open Artifact (fair-code), dada-page (early) | Slides, docs, sheets, dashboards, pages. No cross-asset references described. | `[oss row 1, §3]` `[com 1f]` |
| Self-hosted chat platforms | LibreChat, Open WebUI | Saved artifacts outside a chat, with versions. LibreChat adds live MCP data. | `[oss rows 13, 14]` |
| Self-hosted deployment with MCP | Coolify, Dokploy, openberth, bex | Anything the agent deploys | `[oss rows 19 to 22]` |
| Data sites, self-hostable static output | Observable Framework, Evidence, Quarto, marimo | Analytics reports and data apps | `[oss rows 23 to 26]` `[com 1e]` |

### Finished HTML versus live assets

- **Finished pages:** the hosted hubs and the self-hosted publishers. artifact-site states it "hosts finished files" `[oss §3]`.
- **Live data, vendor runtime:** Claude artifacts (connectors, storage), ChatGPT Sites (databases), LibreChat (MCP data), Hex, Evidence and Observable (analytics) `[com 1a, 1e]` `[oss row 13]`.
- **Live linked assets with owner and permissions, across asset kinds:** none found in either survey `[oss §3]` `[com §4.2]`.

### What is taken

- "One link any AI can update" belongs to Spacesheep and Display `[com main finding]`.
- Self-hosted HTML publishing over MCP, with versions and comments, is a converging feature set `[oss §4]`.
- Breadth of typed artifacts belongs to Claude and to Open Artifacts `[com §3.1]` `[oss §4]`.
- MCP reach is table stakes `[com trend 2]`.

### The open space

Any assistant, self-hosted by default, and a site composed of reusable owned assets. commercial.md says few products combine all three `[com §2]`. oss.md found no publishing tool where a page references a separately owned chart by id and follows its changes `[oss §3]`.

Caveat: both findings rest on READMEs and public pages. oss.md notes that "not stated" does not prove absence `[oss method]`.

## 2. What to learn from: top 6

| # | Product | Mechanic to copy | Atlas adaptation | Source |
|---|---|---|---|---|
| 1 | usestring/string-artifacts | Provenance per version (person, agent, model). Agent rights never exceed the sponsoring person. Share links with password, expiry and use limit. Secret scan on publish. Separate sandboxed host. | Copy all five. Record person, assistant and model on every revision of every asset. | `[oss row 5, §2.2]` |
| 2 | Framer MCP (with dada-page) | Agent changes stay unpublished, can be compared with main, and go live only when chosen. dada-page: the agent proposes, a person confirms. | Every MCP write lands in a draft and returns a preview URL plus a diff. | `[com §3.3]` `[oss row 8]` |
| 3 | razorpay/slashdocs (with pinwall) | Comments anchored to exact text or a chart spot. Approvals re-trigger on change. Agent pushes conflict instead of overwriting human edits. A wait call returns feedback. Comments stay tied to their version. | Base-revision writes and anchored comments over MCP. **J:** also re-trigger approval when an embedded asset changes. That twist is Atlas-specific. | `[oss §2.4]` |
| 4 | ChatGPT Sites | Private preview, private deploy by default, admin approval for public release. Anti-pattern: no combined backup, and restore covers code only. | Same state ladder. Restore and export must cover site, assets, data and history. | `[com §3.2, §4.3]` |
| 5 | openartifactsai/open-artifacts | One skill plus per-app plugins, so install is one command per assistant. "Send to agent" comment loop. Explicit agent rules to ask before DNS, public sharing or paid resources. | Per-assistant installer. Put the ask-first rules into the tool descriptions. | `[oss row 1, §2.1]` |
| 6 | Pagecast with openberth | Unlisted by default, password and expiry, re-sync to the same URL, versions and rollback. One command yields a live HTTPS URL with automatic TLS, and a pull command returns the source. | "Publish this" returns one stable URL with automatic HTTPS. Export is the pull. | `[oss §2.3, §2.5]` |

Runners-up: Display and Spacesheep for the stable link and per-version AI attribution `[com §3.4]`. Mintlify and GitBook for a read-only interface for AI readers `[com §3]`. Netlify for draft versus production deploys and one-click rollback `[com §3.5]`.

## 3. Where Atlas can do clearly better

| # | Differentiator | Ranked pain | Why others fall short | Atlas today and gap |
|---|---|---|---|---|
| 1 | **Sites made of live or pinned assets, by reference** | T10 static snapshots, T7 regressions | Publishers host finished HTML, folders or ZIPs `[oss §3]`. Hubs mainly store standalone pages `[com §4.2]`. | Has id references, "Used in" and change notifications `[oss baseline]`. Needs the site type and a per-embed mode. |
| 2 | **Publishing that knows the asset graph** (a public site cannot expose a private chart) | T5 security and privacy | No surveyed tool ties publishing to a linked-asset graph `[oss §3]`. A report found over 35,000 Grok-built apps open by link `[com §4.5]`. Claude artifacts were indexed by search engines `[pain T5]`. | Needs a publish check, server-side enforcement and a recheck when an embedded asset changes. |
| 3 | **One working copy the next assistant can edit** (source stays editable, not re-uploaded) | T2 lock-in, T4 lost in chats, T9 review across tools | Vendor artifacts are authored in the vendor's product `[com §2]`. Self-hosted publishers store opaque HTML `[oss §3]`. | Has plain-text sources any MCP client can read and write `[oss baseline]`. Needs handoff context, provenance and verified clients. Spacesheep already offers any-AI updates, so this is necessary, not sufficient `[com §4.1]`. |
| 4 | **Reversible publishing, full history, complete export** | T1 publishing, T3 overwrites | "unpublishing is permanent" `[pain T1]`. Versions exist but owners cannot open them `[pain T3, claude-code #96718]`. Exports are partial at ChatGPT Sites, Webflow, Framer and Claude `[com §4.3]`. | Needs stable URL, unpublish and republish, diff, restore, and an archive of site, assets, data and history. |
| 5 | **Constrained, themed, static by design** | T7 maintainability, plus T5, T8, T13, T14 | Site builders accept arbitrary HTML, so brand consistency depends on the agent `[oss §3]`. API keys end up in client code `[pain T5]`. Small fixes burn credits `[pain T8]`. | Has declarative sources and one theme for every asset `[oss baseline]`. Needs page sections, server-rendered HTML and built-in checks. No credit layer. |

**Not a differentiator today:** ease of self-hosting (T6). commercial.md calls setup "Atlas's own hurdle" `[com §4.8]`.

## 4. What people miss most

Ranking is **J**, built on pain.md's own ranking.

| # | Unmet need | Evidence (verbatim) | Source | Atlas answer |
|---|---|---|---|---|
| 1 | One store every assistant can use | "I've been looking for a provider-agnostic version of Claude Artifacts for a while." | HN, 2026-10-06 `[pain W1]` | The workspace itself |
| 2 | Publish from the chat to my own infrastructure | "I'd like the same workflow with everything stored on a machine I control." | r/ClaudeAI `[pain T6]` | `site_publish` on the user's server |
| 3 | One stable link that survives updates and takedowns | "now there is 2 links in his mailbox" | r/mcp `[pain T1]` | Same URL across versions, reversible unpublish |
| 4 | Private sharing with specific people | "the only native way to share one is a public link." | r/BuildWithClaude `[pain W9]` | Private by default, named people |
| 5 | Visible diffs and edits that do not destroy | "I wish I could see a sort of git differential" | X, 2025-05-28 `[pain W4]` | Immutable revisions, diff, patch writes |
| 6 | Review by people who do not use the AI tool | "how do you get feedback from people who don't use Claude?" | r/ClaudeAI `[pain T9]` | Comments without an AI account, readable over MCP |
| 7 | Find it again | "Last week I rebuilt a dashboard from scratch because I couldn't find the original." | r/ClaudeAI `[pain T4]` | Site is a searchable asset, independent of any chat |
| 8 | Live data that can still be shared | "sounds amazing until you find out that you can't share it." | X @koomai `[pain T1]` | Live embeds plus the publish check |

Also asked for: custom domains `[pain W3]`, small manual edits `[pain T11]`, bring-your-own subscription `[pain W13]`, runtime errors sent back to the assistant `[pain W10]`.

Caveat: pain.md calls its ranking qualitative and notes that many voices are builders promoting their own tools `[pain method]`.

## 5. The Atlas Sites concept

**Name:** Atlas Sites.

**Promise:** A website made of your assets. Any assistant builds it, your server publishes it, and all of it stays yours.

### Core model

| Element | Design | Basis |
|---|---|---|
| What a site is | A first-class asset with id, owner, title and tags. It holds navigation plus pages. It appears in search and in "Used in" lists. | `[pain MVP 1]` `[oss §3]` |
| Pages | Themed sections plus embedded assets, written declaratively and readable by any MCP client. **J:** reuse the document web presentation as the page renderer. This assumption is outside the three files and needs your confirmation. | `[oss §3, declarative gap]` |
| Embeds | Reference by asset id. Mode `live` follows the asset's latest published revision. Mode `pinned` fixes one revision. Each embed shows its last update time. | `[pain MVP 3]` `[com §4.5]` |
| Default embed mode | **J:** live inside the workspace. At public release the owner confirms live or pinned per embed. | Judgment |
| Versions | Every human or AI write creates an immutable revision with person, assistant and model. Writes carry the base revision. Conflicts are reported, never overwritten. | `[oss §2.2, §2.4]` `[pain cross-LLM]` |
| States | Draft, Preview (private URL), In review, Published. Unpublish is reversible and keeps the URL. A failed build leaves the last published version online. | `[pain MVP 4, 15]` |
| Visibility | Private by default. Then named people, workspace, link with password and expiry, public. Search indexing is off unless enabled. All active shares are listed and revocable. | `[pain MVP 6]` `[oss §2.2]` |
| Publish check | Lists every embedded asset and what viewers will see. Blocks release, or shows a placeholder, when a private asset would be exposed. Reruns when an embedded asset changes. | `[pain MVP 7]` `[oss §3]` |
| Custom domain | In v1. Guided DNS, automatic HTTPS, several sites under one domain by path. | `[pain MVP 12]` `[oss §2.5]` |
| Export | Static ZIP of self-contained HTML that states which live parts freeze. Full archive of site, assets, data and history. | `[pain MVP 10]` `[com §4.3]` |
| Output quality | Complete HTML before JavaScript runs. Per-page titles, social previews and sitemap. Accessibility checks. No required external CDNs. | `[pain MVP 2, 11]` |

### MCP tool surface

Nine tools, kept compact because users complain about tool overhead `[pain cross-LLM]`. Discovery uses the existing Atlas search.

| Tool | One line |
|---|---|
| `site_create` | Create a draft site from title, purpose and page outline. Returns id and preview URL. |
| `site_read` | Return handoff context: purpose, page tree, embeds and modes, current revision, recent changes, open comments. |
| `site_patch` | Apply scoped page or section changes against a base revision. Conflicts come back to the caller. |
| `site_embed` | Add, switch or remove an embedded asset by id, as live or pinned to a revision. |
| `site_preview` | Build the draft. Return the private preview URL, a diff against the published version, build errors and broken embeds. |
| `site_check` | Run publish checks: embedded-asset permissions, secrets scan, links, accessibility. Returns blocking and non-blocking findings. |
| `site_publish` | Publish, unpublish or change visibility when scope and policy allow. Otherwise file a request for the owner. |
| `site_history` | List revisions with person, assistant and model. Restore any revision as a new draft. |
| `site_export` | Produce the static ZIP or the full archive. |

Comments: **J:** reuse one platform-wide comment tool for all assets instead of a site-specific one.

Rule: an assistant can do what its person can do, within the scope that person granted. Public release, visibility changes, domain changes and deletion need explicit owner approval `[pain cross-LLM]` `[oss §2.1]`.

### Safety

- **Separate content origin.** Serve sites from their own domain, one subdomain per site, with a Content Security Policy. Glance, Artifact Server and Dada Page all isolate content this way `[oss §4, row 8]`.
- **Secrets scan before publish,** with findings in plain language `[oss §2.2]` `[pain MVP 8]`.
- **Permission-checked embeds,** enforced on the server and rechecked when an embedded asset changes `[pain MVP 7]`.
- **Scoped assistants.** Read, edit draft or publish, never above the sponsoring person, with an audit trail `[oss §2.2]` `[pain cross-LLM]`.
- **Bundled, pinned dependencies.** No third-party CDN requests `[pain MVP 2, T6]`.
- **An honest boundary.** Self-hosting does not keep asset contents away from a cloud model the user connects `[pain cross-LLM]`. Say so in the product.

### What Sites will not do

- No server-side code, databases, secrets or build jobs `[com §4.6]`.
- No app or container deployment. Hand off to Coolify, Dokploy, openberth or any static host through export `[oss §4]`.
- No arbitrary off-theme HTML as the main path. **J:** allow imported HTML only as a sandboxed, flagged block in v1.
- No AI credit layer and no built-in model. Users bring their own assistants `[pain cross-LLM]`.
- No visitor forms or stored visitor data until Atlas tables and forms ship `[com suggested first release]`.
- **J:** no visual site builder, CMS or shop.

## 6. Repositioning

### The problem with the current claim

- Spacesheep, Display, Dir and Open Artifact already pitch "any AI" `[com main finding, 1f]`. Open Artifacts calls itself agent-agnostic `[oss row 1]`.
- commercial.md concludes that "works with any LLM" alone is no longer distinctive `[com main finding]`.
- Atlas is verified with one client today, Claude Code (Brief).
- **J:** "THE platform for ALL LLMs" is the one claim rivals can match and Atlas cannot yet prove.

### Sharper category line

**Category:** the linked asset workspace for AI work.

**Line:** Every assistant works on the same linked assets. You own them.

**Contrast line:** Others host the pages your AI made. Atlas keeps the assets those pages are made of.

**J:** keep "shared artifact platform for all LLMs" as the ambition. Stop using it as the differentiator.

### Three proof points

1. **Change once, current everywhere.** Edit a chart, and the document, story and site follow. Saved views keep their revision. "Used in" shows where `[oss baseline]` (Brief).
2. **Start in one assistant, continue in another.** No original chat needed. Every revision records person, assistant and model. Demo it with three assistants building one site `[com §4.2]`.
3. **Leave with everything.** Apache 2.0, your server, full export of site, assets, data and history. Rivals export partially `[com §4.3]` and products get withdrawn `[com §4.4]`.

### What must be true in the product

| Claim | Requirement | Today |
|---|---|---|
| Any assistant | Public compatibility matrix with at least three verified clients, one on local models (LibreChat or Open WebUI) `[pain cross-LLM]` | Claude Code only (Brief) |
| Linked | References work across every shipped type, including sites. Live or pinned per embed. | References, "Used in" and notifications exist `[oss baseline]` |
| Continue anywhere | Handoff context, base-revision writes and provenance on every asset | To build |
| You own them | Export and import round-trip. Readers need no AI account `[com §4.7]`. | Self-contained HTML, SVG, PNG export exists `[oss baseline]` |
| Safe to publish | Private by default plus the graph-aware publish check | To build |
| Easy to start | One install command per assistant `[oss §2.1]`. One-step publish with automatic HTTPS `[com §4.8]`. | To build |

## 7. Phased plan

Thresholds are **J**, proposed as starting points.

| Phase | Scope | Success metrics |
|---|---|---|
| **MVP** proves: a site made of live owned assets, edited by two assistants, that cannot leak | Site type with themed multi-page layout. Embeds of charts, diagrams, documents and stories, live or pinned. Draft, preview, publish, reversible unpublish at one URL. Private, password link, public. Revisions with provenance and restore. Publish check. Separate content origin and secrets scan. Static ZIP export. All nine tools. Two more clients verified. | The five flows in pain.md's validation section completed by 4 of 5 non-technical testers. A second assistant continues a site without the original chat in 9 of 10 trials. 100% of seeded private-embed leaks blocked. A chart change shows in the published site within 1 minute. |
| **v1** | Anchored comments over MCP for reviewers without an AI account. Approval that re-triggers on site or embed change. Visual diff. Click-to-edit text without a model call. Custom domains with automatic HTTPS. Named-people sharing and expiring links. Full archive export and import. Sandboxed HTML import. One-command install per assistant. | At least 60% of sites embed one or more existing assets. At least 30% of sites edited by two different assistants. Install to first published site in under 30 minutes without a terminal. Zero exposure incidents. |
| **Later** | Forms and visitor data on Atlas tables. MCP Apps rendering and WebMCP `[oss §4]`. Read-only interface for AI readers `[com §3]`. Organization inventory, ownership transfer, stale public site report `[pain MVP 15]`. Hand-off connectors to static hosts. Optional hosted edition. | Organizations with 20 or more live sites. Export and import round-trip success rate. Outside contributors to the repository. |

## 8. Risks and kill criteria

### Risks

| # | Risk | Evidence | Mitigation |
|---|---|---|---|
| 1 | Sites is seen as one more HTML host | At least ten converging projects `[oss §4]` | Open every demo with an embed and a change that propagates |
| 2 | Open Artifacts overlaps the asset range | 2,271 stars, release on the research day, covers slides, sheets, dashboards, docs, pages `[oss row 1, §4]` | **J:** it is local-first with a sharing site. Move first on references and governance. Watch its releases. |
| 3 | Vendors publish in one click | ChatGPT Sites, Grok Build, Perplexity Computer `[com main finding, §4.8]` | Do not compete on app runtime. Compete on reuse and ownership. |
| 4 | Setup friction | Setup is Atlas's own hurdle `[com §4.8]`. Founders may expect hosted setup `[pain §3]`. | Target business teams with IT, then consultants `[pain §3]`. One-command install. |
| 5 | Security burden of agent-written content | Atlas inherits it if sites share the Atlas domain `[oss §4]` | Separate origin, constrained format, secrets scan |
| 6 | Scope creep into deployment platform or app builder | Coolify, Dokploy, openberth and bex already deploy with MCP `[oss §4]` | Hold the will-not-do list. Hand off. |
| 7 | "All LLMs" is unproven | One verified client, version 0.1.0-rc.5 (Brief) | Publish the compatibility matrix before the claim |
| 8 | A constrained format feels limiting | **J:** assistants write free HTML well, and rivals accept it | Rich sections plus the sandboxed HTML block |
| 9 | Live embeds change a public site unexpectedly | Owners should choose live or pinned `[com §4.5]` | Live follows published revisions only. Approval re-triggers. |
| 10 | Thin evidence | Pain ranking is qualitative `[pain method]`. Gaps come from READMEs `[oss method]`. | Run the five-flow validation before building past a prototype `[pain]` |

### Kill criteria

All **J**.

1. **Differentiator unused.** After the MVP trial, fewer than 40% of created sites embed an existing asset. Stop Sites as a type and ship export to hosts instead.
2. **Cross-assistant fails.** Two further clients cannot complete the five flows after eight weeks of effort. Pause Sites and fix the platform claim first.
3. **Setup wall.** Non-technical testers cannot get from install to a private published site in 30 minutes. Limit the audience to self-hosters, or pause.
4. **Overtaken.** Open Artifacts or a hosted hub ships live cross-asset references with permission-aware publishing before Atlas v1. Drop the category claim and reposition on governance.
5. **Scope pull.** More than half of Sites requests ask for backends, databases or builds. Hold the static line or stop.
6. **Isolation impractical.** A typical self-hosted install cannot provide a separate content origin without expert setup. Then offer export only, with no public publishing from Atlas.

## 9. Three decisions for the owner

### Decision 1: What is a Site made of?

| Option | Pros | Cons |
|---|---|---|
| A. Composition only: navigation plus themed pages built from sections and embedded assets | Unique position `[oss §3]`. Always on theme. Smallest security surface `[com §4.6]`. Source stays editable by the next assistant. | Less creative freedom. No path for existing HTML. |
| B. Free HTML host, like the ten existing projects | Every assistant writes HTML well. Easy import `[pain MVP 10]`. Fast adoption. | Enters the crowded niche `[oss §4]`. Off theme. Full security burden. Opaque source `[oss §3]`. |
| C. Option A in the MVP, plus a sandboxed, flagged HTML import block in v1 | Keeps the differentiator. Gives users a reason and a way to move. | Two paths to maintain. Needs clear rules for public release of imported blocks. |

**Recommendation: C.** Ship A first. Add the import block only after embeds prove their value.

### Decision 2: Which claim leads from now on?

| Option | Pros | Cons |
|---|---|---|
| A. Keep "the shared artifact platform for all LLMs" | Big and simple. Matches stated demand `[pain W1]`. | Rivals claim the same `[com main finding]`. One verified client (Brief). Hard to defend. |
| B. Lead with "linked asset workspace you own", with any-assistant as a proof point | Defensible with features Atlas already has `[oss baseline]`. Matches the open space. Honest today. | Needs a demo to land. Sounds smaller at first. |
| C. Lead with self-hosting alone | Clear audience `[pain §3]`. | Ten projects say the same `[oss §4]`. Makes the setup hurdle the headline `[com §4.8]`. |

**Recommendation: B.** Earn option A later with the compatibility matrix.

### Decision 3: What gates the Sites launch?

| Option | Pros | Cons |
|---|---|---|
| A. Build the Sites MVP now and announce when done | Fastest visible progress. | Launches an "any LLM" feature proven on one client. Builds sharing and publishing plumbing for sites only. |
| B. Foundations first, Sites as their first consumer: verify two more clients, then build sharing, publish states and provenance once for all assets | The positioning proof arrives with the feature. No site-only plumbing. Every asset type benefits. | One step slower. Less to show in the short term. |
| C. Defer Sites until tables and forms ship | Sites could be interactive at launch `[pain T10]`. | The window narrows: Open Artifacts ships fast `[oss row 1]` and vendors are moving in `[oss §4]`. The differentiator does not need tables. |

**Recommendation: B.** Run client verification in parallel with the Sites contract and fixtures.

### Smaller decisions to settle in the spec

- Default embed mode on public sites: live on published revisions, or pinned.
- Hosted edition: defer, but note that non-technical founders may expect one `[pain §3]`.

# Citations

- Filed on 29 December 2026 from `fable-synthesis.md`, in research topic [RS-52 Atlas Sites](../topic.md).
- `oss.md` in the text above is [Open-source landscape: AI artifact platforms and agent-driven website publishing](2026-12-29-oss.md).
- `commercial.md` in the text above is [Atlas: commercial landscape for AI-built artifacts and small websites](2026-12-29-commercial.md).
- `pain.md` in the text above is [User needs and pain: AI artifacts, canvases and AI-built websites](2026-12-29-pain.md).
- External sources are linked or named where they are used above.
