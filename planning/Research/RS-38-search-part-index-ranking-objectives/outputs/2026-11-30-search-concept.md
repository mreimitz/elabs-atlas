---
type: "Research Output"
title: "Search concept: findings, decisions and order of work"
description: "What the 2026-11-30 review of Atlas search found (code, local instance, hosted MCP), how market leaders solve the same job, the decisions that follow (a part index, ranking in the database, a ladder for queries that match nothing, four objectives on one index, one search modal), the target numbers, the proposed work packages and the points the owner still decides."
tags: ["research", "output", "RS-38"]
timestamp: "2026-11-30T12:45:00Z"
status: "review"
---

# Search concept: findings, decisions and order of work

Verdict the owner agreed with on 2026-11-30: Atlas search is a safe substring filter, not yet a
search engine. The foundation stays (PostgreSQL as the one store, index writes in the save
transaction, authorization on the server, one field extractor). What changes is what is indexed
(parts, not only documents), where ranking happens (in the database), what happens when nothing
matches (a ladder), and how many jobs one pipeline is asked to do (four objectives, each with
its own contract).

The binding rules are in the three contracts next to this paper. This paper explains why.

## 1. What was reviewed

- Code at commit `f34815a8`: `src/spec/search-fields.ts`, `src/spec/markdown-search-fields.ts`,
  `server/managed/search-text.mjs`, `server/managed/read-services.mjs` (`search`),
  `server/managed/repositories/read-models.mjs` (`searchScope`), `server/managed/comment-search.mjs`,
  `server/managed/mcp/document-tools.mjs` (`find`), `src/managed/full-text-search.ts`,
  `src/shell/command-palette.tsx`, `src/shell/palette-model.ts`, migrations 044, 046, 085.
- The local instance (`pnpm dev`, test user Bea Author): the palette and `GET /api/v1/search`.
- The hosted instance through the MCP `find` tool.

The measurements are in [the review evidence note](../notes/2026-11-30-review-evidence.md).

## 2. Findings

| # | Finding | Evidence |
| --- | --- | --- |
| F1 | Story slides are not searchable. A story (stored kind `story`, Markdown slides) is read as YAML, so only its envelope ids and titles are indexed. | The starter story `demo-story.story.md` indexes to 52 characters; the same text read as a document indexes to 537. |
| F2 | Diagram narration is not searchable. The extractor keeps `id`, `title`, `subtitle`, `description`, `icon`, `ref`, `component`; story step `text` and flow `label` are skipped. | 627 of 4,249 text characters in the three starter diagrams sit in `text` and `label`. |
| F3 | Content hits are buried in the palette. They list in "Matches in content" after ten kind groups; catalog entries list before them; catalog and design files appear as content hits. | "warehouse" on the local instance: five catalog icons first; the one diagram that holds the word is below the fold, beside "Parts: connectivity". |
| F4 | A hit opens the top of the asset. A match carries a field name and a snippet, never a part id, although the routes exist (`&focus=`, `&section=`). | `PaletteRowEntry.open` is `runOpen(path)`. |
| F5 | Content hits are not ranked. The server returns candidates in document id order; the palette ranks only by title tier; the MCP ranks by four coarse ranks and then by id. | "disaster recovery" over MCP: a catalog icon, then "RISK REGISTER" and "STAKEHOLDER REGISTER"; a Personal and a Public copy of one document as two hits. |
| F6 | Matching is brittle. Every word must occur as typed: no word forms, no typo tolerance, stop words are required. | "soverign": 0 hits. "architectures": 3 hits. "how does disaster recovery work in hybrid deployments": 0 hits. |
| F7 | Cost grows with the number of hits. Each candidate is authorized, its source is parsed again and matched again in the server process, per query. | Local seed tenant: 20 to 100 ms for selective queries; "data" (21 hits) 321 to 439 ms; "a" (44 hits) 401 to 539 ms. The palette adds a 150 ms wait and sends two requests of up to ten and four pages. |
| F8 | A long result is cut without a word. The palette reads at most 200 hits (`complete: false`) and shows nothing about it. | `command-palette.tsx` never reads `complete`. |
| F9 | The MCP `find` returns no evidence. Items carry title, folder, reference and directive; no snippet, no matched part, no date, no state; an empty result is a bare empty list. | An agent must read every candidate to judge it, and gets no hint what to change after zero hits. |
| F10 | One pipeline serves four jobs. The palette, the reference picker and the MCP all call the same document search and differ only in how they filter its answer. | `searchPicks`, `chooseSearch`, `rankedPage`, `useHostedSearch`. |

What works and stays: authorization before any text is matched; the index written in the save
transaction, two rows per document (head, publication); accent folding; `kind` and folder narrowing
in the candidate query; comment search; `tag:` terms; highlight ranges on the original text.

## 3. How market leaders do it

- Hybrid retrieval. Linear replaced its keyword index in 2025 with keyword matching plus
  embeddings, fused and re-ranked, and reports a median of 13 ms on its engine. Notion runs a
  lexical index for the search bar and a separate vector index for its assistant.
- Ranking is a product decision, not an accident: Notion's default order favours titles over
  body text and recent edits over old ones.
- Tolerance is on by default: dedicated engines (Meilisearch, Typesense) answer in under 50 ms
  and treat a typo as a ranking signal, not as a miss.
- Filters sit in the search window: title only, creator, team space, parent page, date range.
- Results are passages with a place: a breadcrumb, the heading, a snippet, and a click that
  lands on the passage.
- Agent tools return evidence and a next step: a bare "no results" makes a model guess or stop.
- PostgreSQL can host lexical ranking, vectors and rank fusion in one query. On Azure Flexible
  Server pgvector is available; the BM25 extension pg_textsearch is not and has no date.

## 4. Decisions

Each names what it replaces. Open points for the owner are in section 8.

**D1. Index parts, not only documents.** One row per section, element, flow, story step, slide,
scene, route, card and attached image text, with the part id that `find` verb `parts` already
lists. The document row stays for candidate selection. This one change fixes F1, F2, F4 and
gives the reference picker and agents something to rank. Contract 1. Extends DG-245 and DG-331;
replaces the walk in `search-fields.ts` as the definition of "what is searchable" with a per-kind
part extractor.

**D2. Rank in the database.** PostgreSQL full-text search with weights (title, part names,
identifiers, body), tiers that keep a title match ahead of any body match, a recency and a
published boost, and a deterministic order. The server no longer parses a revision to answer a
query. Contract 2. Replaces the per-candidate `matchDocumentText` in the query path (DG-111 step
6); the matcher stays as the index writer's extractor. Keeps DG-284 Q7 (title hits first) as a
tier instead of a second request.

**D3. A ladder instead of an empty answer.** Every word; then word fragments (today's
behaviour, as a fallback); then one corrected spelling; then most words. The answer says which
step answered. Contract 2, section 6. New.

**D4. The scope decides in SQL; the policy decides the page.** The caller's readable folders
and draft scope select the candidates (as `searchScope` does today). The policy engine then
authorizes only the hits of the page, in sets, and a hit whose indexed revision is not the
authorized one is dropped. Evidence comes from the stored part of that revision. Contract 2,
section 8. Replaces the per-candidate facts load for every match (the cost of F7); the rule
"every snippet is text the caller may read" stays.

**D5. Bounded work.** A ranked stage looks at the 1,000 most recently updated matches of the
caller's scope, an exact title is never cut, and the answer says when the bound applied. This
keeps a word that is in every document from costing more than a rare one. Contract 2, section 4.
New. Replaces the 2,000,000 character match budget per page.

**D6. Four objectives, one index.** Jump to (titles, recents, actions), find in content (ranked
passages, filters, opens at the match), reference lookup (parts by name for the picker and MCP,
answers a directive), agent retrieval (most-words mode, evidence, hints). Contract 3. Replaces
"one search, filtered by each caller".

**D7. One search modal.** Kind tabs with counts instead of twelve stacked groups; one ranked
list in three sections (titles and headings, in the text, comments); catalog entries after the
assets; a preview that shows the passage in its place and the outline; filters in the window, the
time range as a bar chart of the matches over time with a range to drag and a switch between
last update and creation; tags as a filter beside the scope and on the preview; the owner's
avatar on every row; a second mode for inserting a reference. [Contract 4](./2026-11-30-contract-search-modal.md)
and the [prototype](./search-modal-prototype.md). Reverses for search results the layout of
DG-192 (groups of five with "Show all", owner decision 2026-10-24) and DG-284 Q9 ("Matches in
content" after every kind group, 2026-10-31); keeps DG-192's preview pane, actions, key hints
and Escape contract.

**D8. One request per query, a shorter wait.** One ranked request replaces the title request
plus the whole search; the wait before a request drops from 150 ms to 60 ms; recents and
actions need no request. Replaces DG-284's two shared requests.

**D9. No model call.** `PRODUCT.md` says Atlas calls no model and stores no model key. Embeddings
would break that, so this track ships no vector leg. Agents get the most-words mode, word forms,
corrections and evidence instead; they can also send several phrasings. If recall on the agent
fixtures is still short after that, a vector leg is a separate owner decision (section 8, O2).

**D10. The engine stays PostgreSQL.** No external search service: it would add a second system
to keep in step and a second place where permissions must hold. The index sits behind the
repository functions of contract 1, so a deployment could swap an engine in later.

## 5. Targets

Measured in the database suite on the real schema, one search service call, 20 hits, a caller
who reads half of the folders:

| | Today (local seed tenant) | Target at 20,000 documents, 200,000 parts |
| --- | --- | --- |
| Typical query (one to three words) | 20 to 100 ms, grows with hits | 20 ms median |
| Worst case (a word in every document, a two-letter prefix) | 400 to 540 ms at 44 hits | 80 ms |
| A query that needs the ladder (typo, question) | 0 hits | an answer in 120 ms |
| Requests per keystroke pause | 2, up to 14 pages | 1 |
| Cut-off results | silent at 200 | stated |

The [ranking proof](./2026-11-30-ranking-proof.md) ran the reference rules on PostgreSQL 19:
7 to 20 ms for one to three words, 54 to 66 ms for the worst cases and 96 ms for a question at
20,000 documents on an untuned server. These are the spike's numbers on generated text, not the
product's; the target is checked again on the real schema with the policy step included.

## 6. What the owner sees when it is done

- Typing "disaster recovery" lists the document whose heading it is first, with the passage, and
  Enter opens that section.
- "soverign" answers "Showing results for sovereign".
- A slide's sentence finds the story and opens the slide.
- "warehouse" lists the diagram with the element outlined before any catalog icon.
- The reference picker finds "Standby region" as an element, a component and a section, and
  shows the line it will write.
- An agent asking a whole question gets the three best documents, each with its section id, a
  snippet and the words it lacks.

## 7. Proposed work packages

Not allocated. The numbers are placeholders until the owner approves and the tool allocates
`DG` items.

| | Package | Depends on | Delivers | MCP |
| --- | --- | --- | --- | --- |
| WP1 | Index what is missing | none | Story slides and notes, diagram step text and flow labels, image descriptions enter today's index; catalog and design files leave content results unless asked for. Fixes F1, F2 and part of F3 on the current table, with a rebuild through the existing `extracted` mark. | n/a: no new capability |
| WP2 | Part index | WP1 | Contract 1: the two vectors, the parts table, the lexicon, the writer in the revision hook, the rebuild. No reader yet. | n/a |
| WP3 | Ranked query | WP2 | Contract 2 and the HTTP half of contract 3: tiers, boosts, the ladder, the bound, scope in SQL and policy on the page, evidence with part ids, the timing suite. `GET /api/v1/search` answers the new shape; the old fields stay for one contract version. | follow-up WP4 |
| WP4 | MCP find with evidence | WP3 | The MCP half of contract 3: `mode`, evidence parts, `stage`, `corrected`, `hint`, dates and state; guide and skill text; contract version. | in-item |
| WP5 | Search modal | WP3 | Contract 4: the modal replaces the palette's result list and the sidebar and Home search callers; opens at the match. | n/a |
| WP6 | Reference lookup | WP3 | Objective `reference` in the picker and in `find` (`partTypes`); the insert mode of the modal. | in-item |
| WP7 | Comments in the ranked list | WP3 | Comment hits use the same grammar, ladder and evidence shape; they keep their own index and policy. | in-item |

Order: WP1, WP2, WP3, then WP4 and WP5 in parallel, then WP6, then WP7. WP1 is worth shipping on
its own: it is small and removes the "stories are not searched" defect at once.

## 8. Open points for the owner

| | Point | Recommended |
| --- | --- | --- |
| O1 | Language of word forms. Stems need a language; exact words and prefixes work in every language. | A deployment setting, default `english`; a pack may list more (`english`, `german`). Changing it rebuilds the index. |
| O2 | A vector leg for agents. | Not in this track (D9). Revisit with recall numbers from WP4. |
| O3 | Kind tabs replace the kind groups in results (reverses DG-192 and DG-284 Q9). | Yes, as in the prototype. |
| O4 | Catalog entries in results. | Their own tab; in "All" after the assets, never before. |
| O5 | A Personal copy of a Public document. | Both listed, the published one first, the copy labelled "Your copy". Folding copies into one row later. |
| O6 | The bound of 1,000 newest matches per stage, with a notice. | Yes. |
| O7 | Word fragments ("rehou" finds "warehouse") only when no whole word matches. | Yes. It keeps today's behaviour reachable and stops fragments from diluting ranked results. |
| O8 | Kinds left out of content results by default: `catalog-entry` files, `theme`, `document-design`, `story-template`. | Yes; each stays findable by its tab or `kind`. |

# Citations

- [Review evidence](../notes/2026-11-30-review-evidence.md).
- [Contract 1: part index](./2026-11-30-contract-part-index.md), [contract 2: ranking and query](./2026-11-30-contract-ranking-and-query.md), [contract 3: search API and MCP](./2026-11-30-contract-search-api-and-mcp.md), [contract 4: search modal](./2026-11-30-contract-search-modal.md), [ranking proof](./2026-11-30-ranking-proof.md).
- Earlier decisions named: [DG-192](/Roadmap/completed/DG-192-workspace-command-palette/item.md), [DG-216](/Roadmap/completed/DG-216-comment-search/item.md); DG-111 step 6, DG-245, DG-284, DG-319 and DG-331 as cited in the code comments of `server/managed/read-services.mjs` and `src/shell/palette-model.ts`.
- `PRODUCT.md` and `.claude/CLAUDE.md` ("Atlas calls no model and stores no model key").
- Linear, new search (2025-04-10): https://linear.app/changelog/2025-04-10-new-search
- turbopuffer, Linear customer page (hybrid search, rank fusion, 13 ms p50): https://turbopuffer.com/customers/linear
- Notion help, Search (best matches, sort and filters): https://www.notion.com/help/search
- Notion, Two years of vector search at Notion: https://www.notion.com/blog/two-years-of-vector-search-at-notion
- Notion, Rebuilding Notion's lexical search reindexer: https://www.notion.com/blog/rebuilding-notions-lexical-search-reindexer
- Meilisearch, typo tolerance internals: https://www.meilisearch.com/docs/resources/internals/typo_tolerance
- AWS, MCP tool design: practical approaches and tradeoffs: https://aws.amazon.com/blogs/machine-learning/mcp-tool-design-practical-approaches-and-tradeoffs/
- Microsoft Q&A, pg_textsearch extension support on Azure Database for PostgreSQL: https://learn.microsoft.com/en-us/answers/questions/5760513/pg-textsearch-extension-support-on-azure-database
- Microsoft, What's new with Postgres at Microsoft, 2026 edition: https://techcommunity.microsoft.com/blog/adforpostgresql/whats-new-with-postgres-at-microsoft-2026-edition/4526963
