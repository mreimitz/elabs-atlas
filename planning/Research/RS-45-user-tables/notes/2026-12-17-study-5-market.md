---
type: "Research Note"
title: "Study 5: market facts"
description: "What Airtable, Notion, Coda, Baserow, NocoDB, SmartSuite and others do about links, private data and publishing."
tags: ["research", "note", "RS-45"]
timestamp: "2026-12-17T17:50:00Z"
status: "review"
---

# Market facts: linked tables, personal data, publishing, review (agent 5)

Fetched 2026-12-17 from official pages and user reports. VERIFIED = I read the page this session (URL given). REPORTED = a user or third party says so. JUDGEMENT = mine. I did not read the repository; contradictions with the brief are judged against the brief text only.

## Verdict (read this first)

1. Every product models a link as an id reference shown through a display field, with an optional mirror field on the other side. Lookup and rollup are read-only columns computed from a link. Atlas's `{table, where, group, sort}` reference plus a link column fits this; nothing contradicts it.
2. The market is weak exactly where Atlas's questions sit. No product I checked documents how a link behaves when one side is private, or when a private table is published inside another asset. Atlas will have to invent those rules and can do better than the products that tried.
3. The one repeated failure is that permissions stop at the link. A reader who cannot open the linked table still sees its display value (Dataverse, SmartSuite), a public form lists every linked row's display value (Airtable, Coda), or a hidden-column check is skipped on a side path (NocoDB, two CVEs in 2026). The rule for Atlas: resolve links per reader on the server, and at publish time freeze the resolved values; never resolve a published page's links at view time.
4. Live publishing is the market default. Pinned numbers (the brief's proposal) are rarer and better, so the market gives no evidence against it.

## Three patterns the market agrees on

1. **Link, mirror, then derived columns.** Airtable creates the reverse field automatically and calls the link bi-directional. Baserow, SmartSuite, NocoDB and Grist (opt-in) do the same; Notion is one-way by default with an opt-in mirror. Lookup and rollup need an existing link first (Baserow, Airtable, NocoDB, Notion). Notion refuses a rollup of a rollup. (VERIFIED, rows below.)
2. **Hard caps on computed columns and on row counts, per plan.** SmartSuite 30/50/100 linked, lookup and rollup fields per table; Dataverse 50 rollups per table, 200 per environment; Airtable record limit counted across all tables of a base; Notion 250,000 rows per database; Grist rows per document. Every vendor documents slowdown well before the cap. (VERIFIED.)
3. **Sharing is a live, read-only, unguessable link; hidden fields stay hidden; structure review is separate and rare.** Airtable, Baserow, Notion Sites, SmartSuite all serve live data. Structure review exists in only two forms: Airtable app sandbox (paid) and dbt contracts and versions (code). (VERIFIED.)

## Three things done badly that Atlas can do better

1. **Links leak display values across permission lines.** Dataverse documents it as a rule: "Anyone who can access the record that contains the lookup column can view the primary name value, even if they don't have permission to view the related record." SmartSuite: a shared view shows a Lookup of a field "that nobody can view in the linked table". Airtable public form: all primary values of the linked table are scrapeable (REPORTED). Coda form with "Include all relation columns": one user extracted 12 tables including a 1,002-row personal-data table from the published form's client file (REPORTED, disputed by Coda staff). Atlas: a link cell carries an id plus a server-resolved label; the label is omitted when the reader cannot read the target, and the cell shows a plain "hidden link" chip.
2. **Links break silently.** Airtable sync: when a record leaves the synced view, links to it are cleared, "Airtable doesn't keep the old value, so lookups and rollups go blank too". NocoDB: deleting a link field leaves a text field with display values. SmartSuite: deleting the field breaks every link and the other table keeps text. Nobody shows "what will break" before the change. Atlas: delete, move, unshare and publish each get a dry-run list of dependants (Atlas already has `asset_parts_unreadable` and publish-with-parts refusing and naming the part, which is the same idea; JUDGEMENT).
3. **Automatic link suggestion is AI-gated and unexplainable.** Airtable "Deep Match" needs AI turned on with OpenAI or Amazon models, returns up to 20 suggestions per record, cannot be limited to exact matches and is unavailable in automations. Everything else is exact match on the primary field (Airtable paste, Grist text-to-reference). Atlas calls no model (project instructions), so suggestions must be deterministic and explained ("same value in Name"), or come from the MCP client as an ordinary edit the person sees. (JUDGEMENT on the design; the Airtable facts are VERIFIED.)

## Contradictions with the brief's proposals

- **"A table that belongs to a document is read only inside that document."** Holds only if every link and lookup is checked per reader. SmartSuite shows the opposite for public shares; Google IMPORTRANGE shows the opposite for copies: once access is granted, "any editor on the destination can pull from any part of the source" until the grantor is removed. A document-owned table whose values are copied into a chart in the Library, or into a published page, leaks the value even though the table stays private. The rule must cover derived values, not just the table.
- **"Two ties only (HOME and USE)."** Links between tables are a third relation: a row-to-row reference, with its own delete and publish behaviour. Every product treats the link as a field with a target table, and cross-container links are the hard part: Airtable and NocoDB cannot link across bases at all (Airtable copies via sync and then links the copies; NocoDB "Links are limited to tables in the same database"). Only SmartSuite links across solutions, and only to ones the user can access. Recommendation: a link target must be a table in the same home, or in the Library; a link from a Library table to a document-owned table is refused.
- **"Data moves up the ladder (chart -> document -> library)."** In Airtable, moving a table to another base needs a re-sync and loses true links (community thread, REPORTED, not opened by me; title only: "How to move a table to a new base and preserve linked records"). Moving up must keep the table id and rewrite only the home, or links break. The brief does not say the id is stable; it must be.
- **"Publishing fixes the numbers."** Not contradicted, but no product does it. Notion Sites update live; Baserow shared views "update in real-time"; Coda cross-doc is the nearest (scheduled snapshot, "instant or real-time syncs are not supported"). So there is no market behaviour to copy for the pinned change number, and the case "a private table is read inside a published document" is unanswered by all of them.
- **"Rows change live without review."** Compatible, but note Grist suggestions: cell-value suggestions get owner review and apply to the original, and they do not support documents with access rules or forms. A live-row design is the simpler one, and Atlas chose it.

## Facts by product

Rows are marked V (VERIFIED, page read) unless noted R (REPORTED).

### Airtable
| Topic | Fact | URL |
|---|---|---|
| Link creation | "Link to another record"; reciprocal field created; each link bi-directional (V) | https://support.airtable.com/docs/linking-records-in-airtable |
| Limits | Per cell up to 100,000 links (Team 50,000, Free 1,000), per the page; one link if multiple off (V) | same |
| Paste/convert | Pasted text matched on primary field, exact match; unmatched can create new records; commas split values (V) | same |
| Suggestions | "Top matches" by Deep Match: up to 20, needs AI on, no exact-only mode, not in automations (V) | same |
| Picker | "Limit selection to a view" restricts the picker only; does not stop linking records outside it (V) | same |
| Record limits | Free 1,000, Team 50,000, Business 125,000 per base, cumulative across tables; 500 fields/table, 1,000 tables/base (V) | https://support.airtable.com/docs/airtable-plans |
| History | Free 2 weeks; Team and Business 1 year (V) | same |
| API | 5 requests/s per base; 50/s per token; wait 30 s after 429 (V) | https://airtable.com/developers/web/api/rate-limits |
| Performance | Computed fields recalc on each change; "remove unnecessary lookups, rollups"; integration traffic can matter more than record count (V) | https://support.airtable.com/docs/troubleshooting-airtable-base-performance |
| Performance report | 330k-record base slow, support said a base can struggle before the limit; one record linking to tens of thousands slowed config changes (R) | https://community.airtable.com/base-design-9/base-limits-number-of-records-vs-thin-fact-rows-47416 |
| Cross-base | No direct links; sync one-way copies (real-time between bases), two-way sync only Business+; 10 synced tables (Team), 20 (Business); linked fields arrive as text unless their tables are synced too (V) | https://support.airtable.com/docs/getting-started-with-airtable-sync |
| Sync deletes | Record leaves the view -> links cleared, lookups blank; hidden fields not sent (V) | same |
| Shared view | Hidden fields hidden even when expanded, except grouping, calendar date, cover and kanban stack fields (V) | https://support.airtable.com/docs/hidden-fields-in-view-share-links |
| Shared view and links | Expanding a link shows only the primary field; linked table data not visible (R) | https://community.airtable.com/other-questions-13/expanding-linked-records-in-shared-views-16360 |
| Forms | Anyone-on-web is allowed on all plans; password and domain limits are paid; legacy anonymous links keep working until changed; "See who submitted" forces login (V) | https://support.airtable.com/docs/form-permissions |
| Form leak | Public form with a link field exposes primary values of the whole linked table; scrapeable (R) | https://community.airtable.com/other-questions-13/forms-linked-field-security-20566 |
| Interfaces | Interface-only users see interfaces without base access (V); field- and record-level rules not on the overview page (not verified) | https://support.airtable.com/docs/permissions-overview |
| Structure review | App sandbox: one per base, Business and Enterprise only; copies structure, never records; "Review changes", pick, "Apply changes"; production structure changes blocked while sandbox exists; applying can push others' unfinished work (V) | https://support.airtable.com/docs/app-sandbox-in-airtable |
| Personal tables | None found. Not verified. | - |

### Notion
| Topic | Fact | URL |
|---|---|---|
| Relations | One-way by default; "Show on" makes it two-way; limit 1 page or none; no rollup of a rollup (V) | https://www.notion.com/help/relations-and-rollups |
| Delete, cross-teamspace, no-access view | Not covered by the page (V, gap) | same |
| Limits | 250,000 rows per database; two-way relation stops mirroring after 10,000 references to the same page; filtering or sorting on rollups slows load (V) | https://www.notion.com/help/optimize-database-load-times-and-performance |
| API | 600/min (Business), 180/min other; relation writes replace the whole array, 100 per request (V) | https://developers.notion.com/reference/request-limits |
| Private vs shared | Moving a shared page to Private removes everyone else's access to it; inviting a person to a Private page moves it to Shared (V, R for second via guide) | https://www.notion.com/help/sharing-and-permissions ; https://thomasjfrank.com/notion-sharing-permissions-the-ultimate-guide/ |
| Relations across that line | Not documented; community reports relation search finds nothing and the property greys out without edit rights (R) | https://wisechecker.com/notion-relation-search-cannot-find-page-fix-steps/ |
| Column rules | Property access: Business and Enterprise, max 20 properties; "a rollup, formula, automation, or button may stop working for someone who can't see a column" (V) | https://www.notion.com/help/database-property-access |
| Publish | Publishing a page publishes subpages; databases inside can be switched between views; site is live; page cannot be password protected; contributor names, photos and emails can show (V) | https://www.notion.com/help/public-pages-and-web-publishing |
| Leak | Public pages let anyone resolve editor ids to emails and photos through an unauthenticated endpoint; reported 2022, unchanged in April 2026 test (R) | https://cyberinsider.com/notion-pages-have-leaked-user-data-via-an-unauthenticated-api-since-2022/ |

### Coda
| Topic | Fact | URL |
|---|---|---|
| Limits | Free: 1,000 rows per shared doc; sync tables 100 rows (Free), 10,000 (paid); 125 MB cross-doc source limit; API reads 100 per 6 s, writes 10 per 6 s; history 7 days (Free), 30 (Pro), unlimited (Team) (V) | https://help.coda.io/en/articles/9524803-overview-doc-limits |
| Cross-doc | A copy refreshed manually, daily or hourly, "instant or real-time syncs are not supported"; viewers of the destination see the data without access to the source; hidden columns and rows are not transferred (V) | https://help.coda.io/en/articles/3416442-crossdoc |
| Reports | "Failed to get cross doc table metadata"; slow sync as tables grow (R) | https://connect.superhuman.com/t/issues-with-cross-doc-errors-performance-and-sync-limits/50977 |
| Form leak | "Include all relation columns" in a public form: staff say respondents cannot reach other columns; a user says he extracted 12 tables from the form's client file (R, conflicting) | https://connect.superhuman.com/t/how-much-data-is-exposed-when-selecting-include-all-relation-columns-in-form-view/39006 |

### Baserow
| Topic | Fact | URL |
|---|---|---|
| Link | "Create related field" on by default; without it the other side cannot look up back; deleting a row removes its links; paste of primary names is matched; link cannot be the primary field (V) | https://baserow.io/user-docs/link-to-table-field |
| Limits | Cloud rows per workspace: Free 3,000, Premium 50,000, Advanced 250,000; 10 concurrent API requests; field-level permissions on Advanced and Enterprise (V) | https://baserow.io/user-docs/pricing-plans |
| Public sharing | Live; hidden fields hidden even when expanded; export is off by default; optional password; new URL kills the old link; link and lookup handling not stated (V) | https://baserow.io/user-docs/public-sharing |

### NocoDB
| Topic | Fact | URL |
|---|---|---|
| Links | Has-Many, Belongs-to, Many-to-Many, One-to-one; reverse field added automatically; same database only; deleting a link field leaves a text field (V) | https://nocodb.com/docs/product-docs/fields/field-types/links-based/links |
| Link limit by view or filter | Does not stop changes by API or paste (V) | same |
| Leak 1 | CVE-2026-47378: public shared views exposed hidden columns by groupBy, by filter and sort (one true/false answer at a time), and via related-data lists; fixed in 2026.04.1 (V) | https://osv.dev/vulnerability/CVE-2026-47378 |
| Leak 2 | CVE-2026-47279: anyone with a share id could read links from any link column of the table, hidden ones included; fixed in 2026.05.1 (V) | https://nvd.nist.gov/vuln/detail/CVE-2026-47279 |

### Grist
| Topic | Fact | URL |
|---|---|---|
| References | Stores the row id; display column chosen; typing a missing value marks it invalid; "+" creates a row in the target; text-to-reference auto-matches and flags unmatched; two-way reference is opt-in (V) | https://support.getgrist.com/col-refs/ |
| Limits | Rows per document: Free 5,000, Pro 100,000, Business 150,000; document size = rows x 2 KB; 10 concurrent API requests (V) | https://support.getgrist.com/limits/ |
| Access rules | Column rules first, then table, then default; row rules use `rec`; references appear only as numeric ids; "formula calculations are not limited by access rules" for users with structure permission; link keys give row access to anyone with the code (V) | https://support.getgrist.com/access-rules/ |
| Suggestions | Experimental; cell values only; every viewer may propose; each contributor gets a temporary copy; owner accepts or rejects; not supported with access rules or forms (V) | https://www.getgrist.com/blog/spreadsheet-suggestions/ |
| Copies | "As Template" copy keeps structure, no data; copying tables from another document can create structure-only tables; skipping a table drops references to it (V) | https://support.getgrist.com/copying-docs/ |
| Forms | Only owners publish; anonymous submission, edit-own-response, choice exposure: page silent (V, gap) | https://support.getgrist.com/widget-form |

### SmartSuite
| Topic | Fact | URL |
|---|---|---|
| Limits | Records per table: Team 5,000, Pro 50,000, Enterprise 125,000; 30/50/100 each of linked, lookup, rollup fields per table; API 429 with 30 s retry (V) | https://help.smartsuite.com/en/articles/4759983-smartsuite-limits |
| Links | Two-way for other tables; no limit per cell; deleting the field keeps text on the other side; Recycle Bin 14 to 60 days; cross-solution links only to solutions you can access; permissions of the linked table apply on every link (V) | https://help.smartsuite.com/en/articles/4604028-linked-record-field |
| Shared view | Linked, lookup and count values show even if the linked table is not shared; "A Lookup still shows a field that nobody can view in the linked table"; fix is to hide the field or set field permission to Nobody (V) | https://help.smartsuite.com/en/articles/16140868-how-do-linked-records-behave-in-shared-views-in-smartsuite |

### Microsoft Lists, SharePoint, Dataverse
| Topic | Fact | URL |
|---|---|---|
| Lookup | Restrict delete or cascade delete choice; same site only; default 12 lookup joins; view threshold 5,000 items; 30 million items per list (V) | https://support.microsoft.com/en-US/SharePoint/lists/data-and-lists/create-list-relationships-by-using-lookup-columns ; https://support.microsoft.com/office/overview-of-large-lists-and-libraries-e2ea4d5d-ec23-4171-95c4-c7f5b5dbfd8a |
| Dataverse lookup | Many-to-one; primary name visible to anyone who can read the row holding the lookup, "even if they don't have permission to view the related record. Don't store sensitive information in a primary name column" (V) | https://learn.microsoft.com/en-us/power-apps/maker/data-platform/types-of-fields |
| Dataverse rollup | 50 per table, 200 per environment; asynchronous; first run 12 h after creating; online recalculation limited to 50,000 related rows and hierarchy depth 10; business rules use the last calculated value (V) | https://learn.microsoft.com/en-us/power-apps/maker/data-platform/define-rollup-fields |
| Dataverse security | Ownership type chosen at creation, cannot change; row access from roles, business units, teams, shares; column security per column via profile and does not grant row access (V) | https://learn.microsoft.com/en-us/power-platform/admin/wp-security-cds |

### Smartsheet and Google Sheets
| Topic | Fact | URL |
|---|---|---|
| Smartsheet | Up to 100 cross-sheet references per sheet; viewers of the source can reference it; editors insert references; display "without sharing the underlying sheet" is a stated use (V) | https://help.smartsheet.com/articles/2476606-formulas-reference-data-from-other-sheets |
| IMPORTRANGE | Grant is per source and lasts until the granter is removed; any editor of the destination can pull any part of the source; 10 MB per request; export blocked when the source disables download (V) | https://support.google.com/docs/answer/3093340 |
| Sheets tables | Named ranges with typed columns (dropdown, etc.); no reference column type (V) | https://support.google.com/docs/answer/14239833 |
| Sheets API | 300 reads and 300 writes per minute per project, 60 per user (V) | https://developers.google.com/sheets/api/limits |

### Data catalogs and versioned datasets
| Topic | Fact | URL |
|---|---|---|
| dbt versions | A contract fixes names, types, nullability; breaking changes go into a new version; several versions live at once; `ref` unpinned resolves to latest, `v=2` pins; `deprecation_date` notifies consumers (V) | https://docs.getdbt.com/docs/mesh/govern/model-versions |
| dbt access | private (same group), protected (same project), public; checked at parse, a bad `ref` fails before anything runs; `run-operation` does not enforce it (V) | https://docs.getdbt.com/docs/mesh/govern/model-access |
| OpenMetadata | Glossary approval workflow exists; the page I fetched did not describe it (gap) | https://docs.open-metadata.org/latest/how-to-guides/data-governance/glossary |

## Cases for Atlas (JUDGEMENT, built from the facts above)

- **Bea's personal table "My leads" gets a link to Cyril's shared table "Accounts".** Allowed: a link from private to shared reads only what Bea can read. Reverse: a link from shared to private is refused (market has no precedent; Notion silently greys it). Dataverse and SmartSuite show why: Cyril's colleagues would see Bea's row labels.
- **Bea shares her personal table to the folder.** It becomes a table with a HOME. Links from it to other personal tables of hers become broken by definition; list them in the dry-run (pattern 2 above) and make her choose: move them too, or turn the link cells into plain text.
- **Ada's document owns "Findings" (private doc, draft) and publishes.** Publish with parts already refuses and names a part. Add: the published table is a frozen copy at the pinned change number, link cells are resolved to plain labels at that moment, and links to rows outside the published set become plain text. Notion's "publish a page, publish its databases" and Baserow's live links are the behaviour to avoid.
- **Dan opens a public page whose chart reads a document-owned table.** He gets numbers only. No row ids, no hidden columns, no share-id side paths (the NocoDB CVEs are exactly that: groupBy, filter, sort and related-list endpoints that skipped the visibility check). Public pages must read a published snapshot, not the live table with a filter.
- **Eva deletes the Library table that two charts and one document use.** Restrict delete (Microsoft Lists name for it) by default, listing users; trash with restore as SmartSuite does (14 to 60 days).
- **Daily scale.** Caps worth copying: links per cell, lookups per table, rollup depth 1 (Notion), and compute rollups on read with an index, not on a delay as Dataverse does (12 h first run, last calculated value for rules). Airtable's own page admits computed fields are what slow bases down. (JUDGEMENT)

## Decisions only the owner can make

1. Link direction: allow private-to-shared links only, and refuse shared-to-private? Recommendation: yes. It is the only rule that cannot leak.
2. Reverse (mirror) links: automatic like Airtable, or opt-in like Notion and Grist? Recommendation: opt-in per link; one fewer thing to delete and share by accident.
3. When a table is published inside a document, what happens to links to rows that are not published? Recommendation: plain text label, no id, shown as such.
4. Automatic link suggestion without a model: exact and normalised value match with the reason shown, accepted by one click, never applied silently? Recommendation: yes.

## Not proven

- Link behaviour on delete in Notion and Airtable (ordinary records): their pages are silent; I did not test the products.
- What Notion shows for a relation to a database the reader cannot open: only indirect community reports.
- Airtable field-level and record-level permission details, SmartSuite record-level rules, OpenMetadata approval workflow, Smartsheet delete-source behaviour, Microsoft Lists view of an unreadable lookup: pages fetched did not say.
- The Airtable per-cell link figures (100,000 / 50,000 / 1,000) come from the fetch summary and look odd against the 1,000-record Free base cap; recheck before quoting.
- The Coda form extraction claim and the Airtable form scraping claim are forum posts; I did not reproduce them.
- No product's personal-table publish behaviour was found; all of section "Cases for Atlas" is design judgement.
- Google Sheets: no data on what a viewer without source access sees in an IMPORTRANGE cell; the page is silent.


# Citations

- [One concept](../outputs/2026-12-17-one-concept.md), which this study feeds and which decides where studies disagree.
- Links to outside pages stand beside the statements they support.
