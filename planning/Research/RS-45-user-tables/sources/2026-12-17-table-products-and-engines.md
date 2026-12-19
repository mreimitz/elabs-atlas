---
type: "Source Reference"
title: "Open-source table products, spreadsheet engines and how others store user tables, December 2026"
description: "Paraphrased facts behind the RS-45 comparison, with address and evidence grade."
tags: ["research", "source", "RS-45"]
timestamp: "2026-12-17T16:00:00Z"
status: "captured"
---

# Table products, engines and storage models

Read on 2026-12-17. Grades: **A** the maker's own page or repository, read directly; **B** the maker's own page, read as a search extract; **C** a third party. Licences are listed as facts, not as advice.

## Products

| Product | Facts | Grade | Source |
| --- | --- | --- | --- |
| NocoDB | Left AGPL-3.0 for the Sustainable Use License in January 2026: internal use allowed, commercial redistribution not; no longer OSI open source | C | P1, P2 |
| Baserow | Core MIT, premium and enterprise folders proprietary; roles, single sign-on and audit logs are paid, also self-hosted | C | P1, P3 |
| Baserow | Every user table is a real PostgreSQL table; a fresh install with its templates made over 1,000 of them | B | P4, P5 |
| Baserow | Embedding is by iframe of a publicly shared view | B | P6 |
| Teable | AGPL-3.0 apps with extra brand terms, MIT packages; every table a real PostgreSQL table; NestJS and Next.js | C | P1, P7 |
| Grist | Core Apache-2.0; one SQLite database per document; row and column access rules; Python formulas; sign-in by forwarded header in all editions | B, C | P8, P9 |
| Grist | Best under 100,000 rows or about 20 MB as CSV; embeds as a view-only iframe; using it directly as the backend of a web app is not supported yet | A | P10 |
| Mathesar | GPL-3.0; works on real PostgreSQL tables with PostgreSQL roles; Django and Svelte | B | P11 |
| Directus | Own licence with revenue and size thresholds | C | P12 |
| PocketBase | MIT; one Go program with embedded SQLite, own accounts and admin screen; moved from GitHub to Codeberg | B, C | P13, P14 |
| Univer Workspace | Apache-2.0 repository; self-hosted workspace for people and AI agents with sheets, docs, slides, boards and relational tables, an MCP server and review of changes; outside localhost it needs a paid Univer SDK licence; password, GitHub, Discord or OAuth sign-in | A | P15 |

## Engines and libraries

| Library | Facts | Grade | Source |
| --- | --- | --- | --- |
| Univer core | Apache-2.0; editor and formulas; Excel import and export, collaboration, charts and pivots are in the paid layer | C | P16 |
| HyperFormula | Formula engine; licensed separately for commercial use | B | P17 |
| IronCalc | MIT or Apache-2.0; spreadsheet engine in Rust and WebAssembly with Excel files; its roadmap asks to expect things to be broken before version 1.0 | B | P18, P19 |
| SurveyJS | Form Library (shows forms from JSON) MIT; its visual Creator is commercial | C | P20 |
| Formbricks | AGPLv3 core; a survey product of its own | B | P20 |

## How others model it

| Fact | Grade | Source |
| --- | --- | --- |
| Notion keeps user databases in two shared PostgreSQL tables: the column definitions as JSONB on one, each row's values as JSONB on the other. Large collections are answered by a service that builds indexes and caches when needed; small ones go whole to the client. Told by a commenter writing as Notion staff. | C | P21 |
| Notion turns a simple table into a database on request, so people start light. | A | P22 |
| A Notion form writes each answer as a row of its database; people can answer without seeing the database. | C | P23 |
| Google Forms can create a spreadsheet for its responses, and has a role "Responder" apart from viewer and editor. | B | P24 |
| Confluence databases live in the content tree beside pages, with permissions set per space, and are shown inside pages by link. | B | P25 |
| Claude's artifact database offers documents in collections and rules per path: who may read, add, change; "everyone reads, each person writes their own" is a documented pattern; personal paths are private from the owner. | A | P26 |
| ChatGPT Sites gives each site its own relational database of up to 10 GB. | A | P27 |
| PostgreSQL with 20,000 tables: one connection's catalogue cache grew from about 4 MB to 221 MB. | C | P28 |
| PostgreSQL bug report: above a few tens of thousands of tables, automatic cleaning slows radically (version 9.4). | B | P29 |

# Citations

- P1: https://miget.com/blog/airtable-alternatives-self-hosted
- P2: https://www.bitdoze.com/self-hosted-airtable-alternatives/
- P3: https://dceniac.com/oss/baserow/
- P4: https://baserow.io/blog/how-baserow-lets-users-generate-django-models
- P5: https://community.baserow.io/t/working-with-underlying-postgres-db/10584
- P6: https://baserow.io/faq
- P7: https://repocloud.io/details/?app_id=273
- P8: https://www.getgrist.com/product/self-hosted/
- P9: https://hivebook.wiki/wiki/grist-self-hosted-spreadsheet-database-hybrid
- P10: https://support.getgrist.com/FAQ/
- P11: https://github.com/mathesar-foundation/mathesar
- P12: https://aicoolies.com/comparisons/directus-vs-pocketbase
- P13: https://github.com/pocketbase/pocketbase
- P14: https://www.promptzone.com/quinn_saito/pocketbase-moves-off-github-what-it-means-for-developers-4m38
- P15: https://github.com/dream-num/univer-workspace
- P16: https://inoryva.blogspot.com/2026/11/univer-open-source-office-sdk-with.html
- P17: https://univer.ai/compare/
- P18: https://github.com/ironcalc/IronCalc
- P19: https://github.com/ironcalc
- P20: https://formbricks.com/blog/best-open-source-survey-software
- P21: https://news.ycombinator.com/item?id=42182146
- P22: https://www.notion.com/help/guides/simple-tables-vs-databases
- P23: https://www.lilachbullock.com/notion-forms/
- P24: https://support.google.com/a/users/answer/9303072?hl=en
- P25: https://support.atlassian.com/confluence-cloud/docs/get-started-with-confluence-databases/
- P26: the `db` capability text of Claude's artifact service, runtime contract 0.2.110, read live on 2026-12-17. No public address.
- P27: https://learn.chatgpt.com/docs/sites
- P28: https://daily.dev/posts/too-many-tables-are-bad-for-you-vppcbovr4
- P29: https://postgrespro.com/list/thread-id/1235152
