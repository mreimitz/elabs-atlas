---
type: "Research Note"
title: "Atlas Sites: market position after the turn to hubs"
description: "A second market comparison on 31 December 2026, made because the concept changed: Sites is now hubs for signed-in readers with rows of tables on the page, not a website builder. Reads thirteen rivals in four groups (workspaces with databases, intranets, app builders on tables, open-source wikis and builders) from their own documentation, compares fourteen capabilities, and says where Atlas would stand alone, where it trails, what to claim and what to drop. Read from sources, not tried by hand."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-31T22:46:44Z"
status: "review"
---

# Atlas Sites: market position after the turn to hubs

The [first comparison](2026-12-31-governed-composition-market.md) measured Sites against page and website builders. Since then the owner turned the concept: hubs for a known audience (D37), signed-in readers only (D38), rows of tables on the page (D44, D55), a table owner's consent (D54, D64) and a record of changes (D53). The rivals are now different ones. This note reads them again. Facts were read on 31 December 2026 from the sources in "Citations"; nothing was tried by hand.

## 1. Who a hub competes with

| Group | Read here | What they are for |
| --- | --- | --- |
| Workspaces with databases | Notion, Superhuman Docs (Coda until July 2026), Confluence | Pages and tables in one place, written by everyone |
| Intranets | SharePoint, Staffbase | The company's official pages, news and answers |
| App builders on tables | Airtable, Softr, Retool | Working screens over data, with rights by role |
| Open source, self-hosted | Baserow, Budibase, Outline | The same, on one's own server |

## 2. What they ship today

**Notion.** A database can be shared so that people edit entries but not its structure. Access can be set per row from a person column or the creator, and per column on the Business and Enterprise plans. A synced block shows its content only to someone who may read the page that holds the original. A page can be marked verified for a time, and the owner is told when that ends. Custom Agents shipped on 24 February 2026: each has its own permissions, every run is logged and can be undone, and administrators decide who may create them. Its MCP server gained auditing and approved tools in April 2026. "Notion Sites" is its name for publishing pages on the web.

**Superhuman Docs.** Coda carries this name since 8 July 2026. A page can be synced into another doc with access control, view-only so far; administrators see the synced pages going in and out of a doc and can revoke one, and the actions are in the audit log. Rights per page were put off by its engineers as too complex. Its new databases separate the right to edit data from the right to edit the structure. An MCP server is in public beta since April 2026.

**Confluence.** A database, one entry or one value can be embedded in a page. Users ask for an embed that is read-only; permissions are set for "pages and databases" together. Atlassian's MCP server lets outside assistants read, create and update pages, live docs, whiteboards and databases with the person's permissions, and an organisation's administrator can switch reading, writing and searching on and off. A user reported in July 2026 that it reads a database only as a whole table.

**SharePoint.** A page has drafts and published versions, and a site owner can require an approval before a page is published. Copilot in SharePoint builds sites, pages and lists from a description and rolled out as a preview to every tenant with a Copilot licence from mid-June 2026; since October 2026 it can also store generated HTML as a page. Microsoft's own argument: SharePoint content grounds Copilot and agents, so its quality matters.

**Staffbase.** An intranet for large companies, more than 1,500 by its own count. Its "AI Quality Layer" of April 2026 answers employees from maintained content, and a dashboard flags pages not updated for a year, broken links, duplicates and pages that contradict each other.

**Airtable.** A person can be given an interface without the base under it: they see only the fields and records the builder put there, and may edit them if allowed. Airtable itself warns that a filter is not access control. Its MCP server is on every plan, mirrors the person's permissions, and since 2026 builds interfaces and automations, not only records. Portals for people outside the organisation are an add-on.

**Softr.** Became a full builder in 2025 with its own databases and workflows. Its AI builder creates the database, the pages, the roles and the logic from a description; an MCP server lets an outside assistant do the same. It also builds on more than 17 other sources.

**Retool.** Apps, agents and workflows for technical teams, also self-hosted, with roles per object.

**Baserow.** Open source, in the cloud or on one's own server. Its MCP server lets an assistant read and build databases, rows, automations, dashboards and the pages of its application builder, and read the audit log where the licence has it. Self-hosting it with sign-in needs version 2.4.3 or newer.

**Budibase.** Open source; apps, automations and agents on one's own models and data. The self-hosted plan has no limit on users.

**Outline.** An open-source wiki with an official MCP server since February 2026.

## 3. Fourteen capabilities

"Yes" means a source read here says so. "Not found" means the sources read do not show it, not that it does not exist.

| Capability | Who has it | Atlas Sites as planned |
| --- | --- | --- |
| 1. Content reused by reference, access kept at the source | Notion, Superhuman Docs, Confluence | Yes (D5, D8) |
| 2. Parts that are assets of their own kind with owner, version and review (diagram, chart, illustration, story) | Not found | Yes: the reason for Atlas |
| 3. Rows of a table on a page | All but Outline and Staffbase | Yes (D55) |
| 4. Seeing data through a page without access to its source | Airtable, Softr, Superhuman Docs (view-only) | Yes: the window (D64) |
| 5. The data's owner is asked when someone else builds on it | Not found: where read, the builder is the one who controls the data | Yes (D54) |
| 6. Rights per row and per column | Notion; Airtable in part | In part: a window's columns; `@me` views |
| 7. Draft and approval before readers see a page | SharePoint | Yes (D50) |
| 8. A record of changes with a way back | Notion (agent runs), Superhuman Docs and Baserow (audit) | Yes, with what a change reaches (D53) |
| 9. A page says when it is out of date | Notion, Staffbase | **No** |
| 10. An assistant inside the product builds pages or apps | Notion, SharePoint, Airtable, Softr, Baserow, Budibase, Retool | No, by decision: Atlas calls no model |
| 11. An official MCP server for outside assistants | Notion, Atlassian, Airtable, Softr, Superhuman Docs, Baserow, Outline | Yes |
| 12. Runs on one's own server | Baserow, Budibase, Retool, Outline | Yes |
| 13. Automations on a change of a row | Airtable, Softr, Baserow, Budibase, Retool | **No**: buttons and notices only |
| 14. A page cannot leave the design system | Not found here; see the first comparison | Yes (D1, D3) |

## 4. What changed since the first comparison

1. **"Any assistant" is no longer a claim.** Seven of the thirteen read here ship an official MCP server, two of them self-hosted. In the first comparison it was one of the five things that set Sites apart.
2. **The assistant moved inside the product.** Seven rivals build pages, lists or whole apps from a description, with their own model. Atlas leaves that to the assistant a customer already has.
3. **Rights on data got finer.** Notion sets them per row and per column; Airtable shows data through an interface alone. The window is not new as a mechanism.
4. **Intranets now argue with the quality of what assistants read.** Staffbase and Microsoft both say an assistant's answer is only as good as the maintained page behind it.

## 5. Where Atlas would stand alone, and where it trails

**Alone, and only together:**

- **The hub shows the originals.** A diagram with its lenses, a chart, an illustration, a story and a table are assets with an owner, a version and a review, and the page follows them. The workspaces reuse text and tables; none read here has typed, reviewed parts.
- **Consent between owners.** Where a rival lets data be seen through a page, the builder is the one who controls the data. Atlas asks the table's owner when someone else builds on the table, lists the page on the table, and asks again when the page widens. This matters where data has owners: large companies.
- **A person at every door, with the reach shown first.** A release, an export and a consent are a person's act, each recorded with what it reached and a way back.

**Trails:**

1. It does not exist. All thirteen ship.
2. No assistant of its own, by decision. Good for cost and for choice; a buyer who compares demos sees a rival build a hub in a minute.
3. No automations. "Applications without code" (D46) against Airtable, Softr or Baserow is a claim Atlas loses.
4. One source of data: Atlas tables. Softr builds on more than 17, Retool on any database.
5. Nothing says a page is old (capability 9).
6. No readers from outside at launch (D40), where Airtable and Softr sell portals.
7. Rights per row only through a window on an `@me` view.

**Threats, ranked:**

1. **Notion.** Pages, databases, rights per row and column, verification, agents and an MCP server, in one product most teams know. It lacks typed reviewed assets, a design lock and a server of one's own.
2. **Baserow.** The nearest in shape for the working pages: open, self-hosted, tables with an application builder, and an MCP server that builds its pages.
3. **SharePoint**, wherever Microsoft 365 is already paid for: approval, lists, and Copilot building the pages.
4. **Airtable and Softr** for a team that wants a working app, not a hub.

## 6. The position

**For teams that already keep their diagrams, documents, charts and tables in Atlas: one front page that stays true because it shows the originals, built by a person or by any assistant, released by a person, on the company's own server.**

- **It is a reason to keep more in Atlas, not a product that wins a category.** Nobody will choose Atlas over Notion for its hubs, or over Softr for its working pages. A team with its architecture and its documents in Atlas gets a hub that no other tool can fill with those originals.
- **Lead with** the originals on the page, then the person at every door, then the server of one's own. Keep the design lock and the small page format as proof, as the first comparison concluded.
- **Drop** "any assistant" as a headline, "applications without code" as a headline, and "sites" and "websites" as words: Notion Sites is web publishing, and a SharePoint site is something else again. "Hubs" says what D37 decided.
- **One opening the market hands over:** the hub as the maintained source that assistants read. Atlas already plans a maintainer and a date on every block, released pages only, and other people's text marked as data, for any assistant over MCP. A "review by" date on a page would complete it (the [audit](2026-12-31-plan-audit.md), G16).

## 7. Proposed follow-ups (not decided)

1. Rewrite "What it is" in the spec and "Why it matters" in DG-648 against section 6.
2. Decide the name.
3. Add page freshness (audit, G16).
4. Say plainly in the spec that automations are out of scope, or plan them with the tables track.
5. Try three rivals by hand with the partner-hub brief of the prototype: Notion, Baserow's application builder over MCP, SharePoint with Copilot.

Decided on 31 December 2026, after this note: the name stays Sites (D76); page freshness is in (D77); automations are out of scope and the spec says so; the position of section 6 is in the spec as proposed wording. Follow-ups 1 and 5 are open.

## 8. Limits

Read from vendors' own help pages, release notes and blogs, and from four community posts; marketing pages say what a vendor wants said. Prices and plan limits were not compared. Not read: Google Sites, Power Pages, LumApps, Simpplr, Unily, Appsmith, ToolJet, NocoDB, Grist, Glide, Fibery, monday, ClickUp. Whether any of them asks a data owner for consent is unknown.

# Citations

- Notion: [custom database permissions and page-level access](https://www.notion.com/help/guides/assign-custom-database-permissions); [database property access](https://www.notion.com/en-gb/help/database-property-access); [synced blocks](https://www.notion.com/help/synced-blocks); [page verification](https://www.notion.com/help/guides/verify-knowledge-your-teammates-can-trust-with-page-verification); [release 3.3, Custom Agents, 24 February 2026](https://www.notion.com/releases/2026-02-24); [Notion Agents](https://www.notion.com/product/agents); [release of 14 April 2026](https://www.notion.com/releases/2026-04-14); [publish a Notion Site](https://www.notion.com/help/public-pages-and-web-publishing).
- Superhuman Docs: [Coda is now Superhuman Docs](https://help.superhuman.com/hc/en-us/articles/46210093285773); [sync page access control](https://connect.superhuman.com/t/launched-sync-page-access-control-view-only/49592); [page-level permissions update](https://connect.superhuman.com/t/feature-request-update-page-level-permissions/60617); [databases](https://blog.superhuman.com/databases-the-foundation-for-your-data/); [news list with the MCP beta](https://connect.superhuman.com/c/news-from-coda/10).
- Confluence: [share databases, entries or values](https://support.atlassian.com/confluence-cloud/docs/share-databases-entries-or-values/); [read-only embedding, community](https://community.atlassian.com/forums/Confluence-Databases-discussions/Database-Read-Only-Embedding/td-p/2580856); [Rovo MCP server](https://developer.atlassian.com/cloud/rovo-mcp/); [MCP server permissions](https://support.atlassian.com/security-and-access-policies/docs/configure-atlassian-mcp-server-permissions/); [MCP v2 preview, community](https://community.atlassian.com/forums/Atlassian-Remote-MCP-Server/Preview-Atlassian-Rovo-MCP-v2/bc-p/3255820).
- SharePoint: [approval flow for modern pages](https://support.microsoft.com/en-us/SharePoint/sites-pages/approval-flow-for-modern-pages); [lifecycle of a modern page](https://support.microsoft.com/en-us/SharePoint/sites-pages/management-and-lifecycle-of-a-sharepoint-modern-page); [agentic building, 2 March 2026](https://techcommunity.microsoft.com/blog/spblog/introducing-new-agentic-building-in-sharepoint-and-more-updates/4497987); [Copilot in SharePoint preview, MC1311968](https://mc.merill.net/message/MC1311968); [what's new, October 2026](https://techcommunity.microsoft.com/blog/spblog/whats-new-in-copilot-in-sharepoint-october-2026/4535423); [content creation for the modern intranet](https://techcommunity.microsoft.com/blog/spblog/sharepoint-showcase-ai-forward-content-creation--curation-for-the-modern-intrane/4515947).
- Staffbase: [Staffbase and Unily](https://staffbase.com/blog/staffbase-vs-unily); [AI at Staffbase](https://staffbase.com/ai); [intranet](https://staffbase.com/intranet).
- Airtable: [Interface Designer permissions](https://support.airtable.com/docs/en/interface-designer-permissions); [using the MCP server](https://support.airtable.com/articles/9897799762-Using-the-Airtable-MCP-server); [MCP builds interfaces and automations](https://www.airtable.com/articles/mcp-server-interfaces-automations); [portals](https://support.airtable.com/using-airtable-portals-for-external-collaborators).
- Softr: [2025 in review](https://softr.io/blog/softr-2025-year-in-review); [home page](https://www.softr.io/); [for companies](https://www.softr.io/for-companies).
- Retool: [documentation](https://docs.retool.com); [object permissions](https://docs.retool.com/changelog/object-permissions).
- Baserow: [official MCP server](https://glama.ai/mcp/servers/baserow/baserow-mcp); [self-hosted requirements](https://mcpservers.org/servers/baserow/baserow-mcp); [home page](https://baserow.io).
- Budibase: [repository readme](https://raw.githubusercontent.com/Budibase/budibase/master/README.md); [agents beta](https://budibase.com/blog/updates/ai-agents-beta/).
- Outline: [archived community server naming the official one](https://github.com/mmmeff/outline-mcp-server); [guide to both servers](https://mcp.directory/blog/outline-mcp-complete-guide-2026).
- This topic: [first comparison](2026-12-31-governed-composition-market.md); [decision record](../outputs/2026-12-31-sites-decision-record.md); [plan audit](2026-12-31-plan-audit.md).
