---
type: "Research Note"
title: "Review evidence of 2026-11-30: what search does today"
description: "The measurements and observations behind the RS-38 findings: what the index holds per kind, how the palette lists a content hit, what the hosted MCP find returns for five queries, and the response times of the local search route."
tags: ["research", "note", "RS-38"]
timestamp: "2026-11-30T11:30:00Z"
status: "draft"
---

# Review evidence of 2026-11-30: what search does today

Read-only review at commit `f34815a8`. Nothing in the product was changed.

## 1. What the index holds

Run against the built content engine (`.managed/content-engine.mjs`, `searchIndexText`):

| Source | Stored kind | Source characters | Index characters | Index content |
| --- | --- | --- | --- | --- |
| `templates/demo-story.story.md` (starter content) | `story` | 1,184 | 52 | `sc-demo`, the demo address and title, `rt-main`, `main`: the envelope only |
| the same text | `doc` | 1,184 | 537 | every slide's heading and text |

A story is Markdown slides (`server/managed/asset-kinds.mjs`), but `searchFieldsOfText` reads
every kind except `doc`, `project` and `product` as YAML, so only the front matter's `story:`
envelope yields fields.

Text by YAML key in the three starter diagrams (`examples/*.yaml`), 4,249 characters in strings:
`title` 733, `ref` 641, `text` 473, `subtitle` 461, `description` 418, `id` 288, `label` 154,
`icon` 99. Indexed keys hold 2,640 characters. `text` (story step narration) and `label` (flow
labels) are not indexed: 627 characters, 15 percent.

## 2. The palette, local instance

Signed in as the test user Bea Author on `pnpm dev`, query "warehouse":

- Group order on screen: Catalog (warehouse, Snowflake Warehouse, Data warehouses, Warehouse
  target, Data warehouse), then "Matches in content".
- "Matches in content": "Icons: aws" (a catalog file's description), "Lakehouse on AWS with
  Databricks and Snowflake" (Box: Snowflake warehouse), "Parts: connectivity" and "Parts:
  generic" (catalog files, by an icon name).
- The list is 420 px high inside a 768 by 498 px dialog; its content is 524 px, so the last rows
  need a scroll.
- Selecting the diagram hit and pressing Enter opens the diagram; the route carries no element.

## 3. The search route, local instance

`GET /api/v1/search?limit=50`, two calls each, as the signed-in browser:

| Query | Hits | Milliseconds |
| --- | --- | --- |
| warehouse | 4 | 103, 88 |
| lakehouse | 1 | 44, 46 |
| snowflake warehouse | 1 | 49, 67 |
| wharehouse | 0 | 26, 17 |
| escalation | 0 | 19, 23 |
| data | 21 | 321, 439 |
| a | 44 | 539, 401 |

About 10 to 15 ms per hit. This is the development server on a small seed tenant; the shape (cost
grows with hits) follows from the code: per candidate a folder facts load, a head or publication
facts load and `matchDocumentText` over the parsed source.

The palette waits 150 ms (`SEARCH_DEBOUNCE_MS`), then sends the title search (up to 10 pages) and
the whole search (up to 4 pages of 50).

## 4. The MCP find, hosted instance

| Query | Result |
| --- | --- |
| sovereign | 8 documents whose titles do not hold the word (content hits work), no snippet or part in any item |
| soverign | no items |
| architectures | 3 documents; documents titled "… architecture" are missing |
| disaster recovery | first a catalog entry (Cloudendure Disaster Recovery), then documents in id order: "Technical Architecture: …", "RISK REGISTER", "STAKEHOLDER REGISTER", …; the same document from Personal and from Public as separate items |
| how does disaster recovery work in hybrid deployments | no items |

Each item: `source`, `id`, `kind`, `title`, `folderId`, `folderPath`, `reference`, `directive`.

## 5. Not checked

- Search at scale on the hosted database.
- The comment search's own timing (reported in DG-216: 31 ms with comments against 22 ms without,
  under load).
- The reference picker in the browser (read in code only: `searchPicks`, `chooseSearch`).

# Citations

- Code: `src/spec/search-fields.ts` (`BOX_KEYS`, `searchFieldsOfText`, `searchIndexText`), `src/spec/markdown-search-fields.ts`, `server/managed/asset-kinds.mjs` (kind `story`), `server/managed/read-services.mjs` (`search`), `src/managed/full-text-search.ts`, `src/shell/command-palette.tsx`, `src/shell/palette-model.ts`, `server/managed/mcp/document-tools.mjs` (`rankedPage`, `documentRank`).
- [DG-216](/Roadmap/completed/DG-216-comment-search/item.md), acceptance note on timing.
- [Search concept](../outputs/2026-11-30-search-concept.md).
