---
type: "Research Output"
title: "Contract 3: search API and MCP"
description: "The binding shapes of a search for its four objectives (jump, find, reference, agent): the request arguments, the answer and its hits with evidence parts, where a hit opens, what the MCP find returns and how many tokens it may cost, and the hint an empty answer carries."
tags: ["research", "output", "RS-38"]
timestamp: "2026-11-30T12:45:00Z"
status: "review"
---

# Contract 3: search API and MCP

Binding for WP3 (HTTP), WP4 (MCP find) and WP6 (reference lookup). It rests on
[contract 2](./2026-11-30-contract-ranking-and-query.md).

## 1. Objectives

One index, four jobs. The objective chooses the stages, the result unit and the defaults; it
never changes who may find what.

| Objective | Caller | Unit | Stages | Defaults |
| --- | --- | --- | --- | --- |
| `jump` | the modal with a short query while typing, Home and sidebar fields | document | named only (tiers 0 to 2) | `typing: true`, limit 8 per kind tab |
| `find` | the modal's results, the HTTP default | document with evidence parts | the ladder | `typing: true` from the modal, limit 20 |
| `reference` | the reference picker, the modal's insert mode, MCP `find` with `partTypes` | part (or whole document) | named parts, then part text | published before draft, limit 20 |
| `agent` | MCP `find` verb `search` | document with evidence parts | the ladder, or `mode: "any"` | `typing: false`, limit 10, snippets on |

`jump` is the first statement of `find`; the modal sends one `find` request and shows the named
hits as they are the head of the same answer. No second request.

## 2. Request

`GET /api/v1/search` keeps `query`, `kinds`, `withinFolderId`, `limit` (1 to 50), `cursor`, and
gains:

| Argument | Values | Meaning |
| --- | --- | --- |
| `objective` | `find` (default), `jump`, `reference` | section 1 |
| `mode` | `all` (default), `any` | contract 2, section 6 |
| `literal` | `true` | stop the ladder after the fragment stage |
| `typing` | `true` | the last word is a prefix |
| `partTypes` | 1 to 8 of `element`, `flow`, `step`, `section`, `slide`, `scene`, `route`, `card`, `asset` | objective `reference` only; `asset` asks for whole documents of the kinds a reference may point at (`diagram`, `component`, `doc`, `project`, `product`, `story`) and images, each one item without `part`, matched on its named text (amended by DG-515) |
| `target` | a document id | objective `reference` only, any other objective is `invalid-input` (DG-515): the document the found part is written into. The answer never holds the target's own parts or whole row, nor a document that already includes the target through `reference_edges` (a head's or current publication's pins), directly or through other documents. A target the caller cannot read (missing, deleted or denied, decided as a search candidate is) answers as if no document matched |
| `area` | `public`, `shared`, `personal` | narrows the scope to that area's folders |
| `tags` | 1 to 8 tags | documents that carry every tag, compared ignoring case; the same as `tag:` terms in `query`, and counted together with them towards the 8 |
| `dateField` | `updated` (default), `created` | which date `from` and `to` narrow, and which date `sort: "updated"` orders by |
| `from`, `to` | RFC 3339 dates, either or both | the range of that date, inclusive |
| `titleOnly` | `true` | kept: tiers 0 and 1 only |
| `sort` | `relevance` (default), `updated` | contract 2, section 5 |

`withoutTitleHits`, `excludeIds` and `withoutComments` stay for one contract version for the old
MCP path and are removed with it. `folderPaths` stays.

Typed terms in `query` narrow the same way and are removed from the words: `tag:` (exists),
`kind:<kind>`, `in:<area>`. An unknown term is a word.

## 3. Answer

```
{
  items: SearchHit[],
  stage: "all" | "infix" | "corrected" | "any" | "none",
  corrected?: string,          // the query that ran, stage "corrected" only
  capped?: true,               // a stage ranked its newest 1,000 matches only
  partial?: true,              // the time budget ended the search early
  counts?: { all: number, byKind: Record<kind, number> },   // first page only
  timeline?: {                                               // first page only
    unit: "week" | "month" | "quarter",
    start: string, end: string,                              // the axis
    updated: number[], created: number[]                     // matches per bucket, oldest first
  },
  tagCounts?: { tag: string, count: number }[],              // first page only, at most 50
  comments?: CommentSearchHit[],                             // first page only, as today
  nextCursor: string | null,
  indexed: boolean
}
```

`counts` are the hits of the stage that answered, inside the bound; with `capped` a count of
1,000 reads "1,000+". They let the modal label its tabs without a request per tab.

`timeline` is contract 2's count per bucket for both dates, before the date range and after
every other filter (kinds, area, title only). It carries both dates so that the modal's switch
between them draws at once; choosing a range, or a tab, sends the search again.

`tagCounts` is contract 2's count per tag: the tags the matches carry, most frequent first, each
with the number of matches left when it is added to the filters in force. `tag` is the label as
first written on one of the matches. A hit's own `tags` stay as today.

A search answers at most 250 hits over its pages; past that `nextCursor` is null and `capped` is
true. The cursor is sealed and binds the query, the arguments, the stage and the position.

`SearchHit` keeps `id`, `title`, `kind`, `folderId`, `source`, `tags`, and gains:

| Field | Content |
| --- | --- |
| `tier` | 0 to 3; 4 for `any`; 5 for `infix` |
| `updatedAt` | when the matched source was written |
| `createdAt` | when the document was created |
| `owner` | `{ id, displayName }` of the document's owner (`documents.owner_id`), as listings give a person; absent when the caller may not see people |
| `state` | `published`, `draft`, or `copy` (a Personal document copied from a published one) |
| `titleRanges` | kept |
| `missing` | stage `any`: the query words the document lacks |
| `parts` | at most 3 evidence parts, best first: `{ type, id, label, labelRanges, snippet: { text, ranges }, link }` |
| `more` | the number of further matching parts not listed |

`matches` (the field evidence of today) stays for one contract version, filled from `parts`.

Objective `reference` answers the same envelope with `items` of
`{ id, title, kind, folderId, state, updatedAt, createdAt, owner, part?: { type, id, label, labelRanges, snippet }, reference, directive, usedIn }`:
one item per part, or per whole document when it has no `part`. `directive` is the line the
picker writes, built by the existing `directiveLine`; `usedIn` is the count of reference edges
pointing at the document.

Amended by DG-515: `directive` inserts the part itself, in the bytes the reference picker's
`directiveLine(directiveFor(…))` writes for the same choice. An `element` writes `::element` with
`node` (an id without a dot: a dot reads as a path into an embedded component); a diagram story
`step` writes `::story` with `step`; a doc's `section` writes `::include` with `section`, a story's
`::section` with `section`; a `scene` writes `::scene` with `scene`. A `flow`, `card`, `route` and
`slide` have no form of their own and write the document's line, as a whole document does: a
diagram or component `::diagram`, a doc `::include`, a story `::section`, a project `::project`, a
product `::product`, an image its Markdown image. A part whose own line cannot be written (no id, or
a value the grammar refuses) carries no `directive`. The MCP `find` builds the same line with the
same function.

## 4. Where a hit opens

`link` of a part is the app route to it, built by the server from routes that exist:

| Part | Route |
| --- | --- |
| `element`, `flow` | the diagram with `&focus=<id>` (DG-206) |
| `step` | the diagram's story at that step |
| `section` | the document with `&section=<id>`; a section without a heading id opens its nearest heading above that has one |
| `slide`, `scene`, `route` | the story link of that part (the story link grammar of DG-287) |
| `card`, `lead`, `root`, no part | the document |
| a comment | the thread link (DG-207), as today |

The modal's Enter opens `parts[0].link` for tiers 2 to 5 and the document for tiers 0 and 1.

Every link may carry `&find=<words>`: the question's folded words, joined by `+`, URL-encoded, at
most 200 characters and 16 words. The route keeps it (`use-hash.ts`, beside `focus` and
`section`); the destination marks those words and shows the find bar (contract 4 section 6a). A
malformed or over-long `find` is dropped and the link still opens. `find` is read on the client
only: it is part of the hash, the server never sees it, and it grants nothing.

## 5. MCP `find`

Verb `search` keeps its arguments and gains `mode` (`all`, `any`), `partTypes`, `dateField`,
`from`, `to`, `area`, `tags` (1 to 8, as section 2), `snippets` (default true) and `timeline` (default false: with it the answer
carries `timeline` as section 3 defines it, for a question such as "how much about X changed per
month"). Its answer:

```
{
  verb: "search",
  stage, corrected?, capped?,
  items: [{
    source, id, kind, title, folderId, folderPath, reference, directive,   // as today
    state, updatedAt, createdAt, owner?: string,                            // the owner's display name
    tags?: string[],
    match: "title" | "named" | "text" | "partial" | "fragment",
    missing?: string[],
    parts?: [{ type, id, title, snippet, directive? }]                      // at most 2
  }],
  hint?: string,
  nextCursor
}
```

- `parts[].id` is the id that `find` verb `parts` lists and that `document_block_get`, a
  `::include … part=` and a diagram `focus` take, so an agent can go from a hit to the passage in
  one call.
- Token budget: a snippet is at most 160 characters; an item with two parts stays under 120
  tokens; ten items under 1,500. `snippets: false` returns today's size.
- `hint` is present whenever `items` is empty or the stage is not `all`. It says what ran and
  what to change, in one sentence: "No document holds every word; these hold most of them."
  "Nothing matches. Tried a corrected spelling (none found). Use fewer or different words, or
  `mode: \"any\"`." "The result is the best of the newest 1,000 matches; narrow with `kind`,
  `folder` or a date range (`from`, `to`)." Hints are fixed strings chosen by stage; they never contain a
  word the caller did not send, except `corrected`.
- Catalog entries keep their own stream and their share of the page (DG-331). They are ranked
  after a document of the same tier, never before it.
- Amended 2026-12-02 by DG-516: the modal's Catalog and Icons views (contract 4 section 7)
  read the whole catalog in the browser (`/api/catalog/all`, the read the catalog tree already
  makes) and rank it there; they send no search request, and objective `reference` gains no
  catalog stream. MCP: n/a, an agent already finds catalog entries with `find` verb `catalog`.
- Verb `search` with `partTypes` is objective `reference`: items are parts with their
  `directive`. It takes `target` (amended by DG-515), only together with `partTypes`, with the
  meaning of section 2; with `kind` any, the reference search also covers stories.
- The tool contract version rises by a minor step (new optional arguments and fields); the
  guide's `find` step and the skill reference describe `mode`, `parts` and `hint`.

## 6. Acceptance

- Contract test: the schemas above in `schema/managed-api.v1.json` and the MCP tool schema.
- `tags` keeps exactly the matches that carry every tag, whatever their case; each `tagCounts`
  entry equals the number of hits the search returns when that tag is added.
- A date range on `updated` and on `created` keeps exactly the matches inside it; `timeline`
  sums to `counts.all` for each date and does not change when only the range changes.
- For each case of `tests/fixtures/search/cases.json`: the HTTP answer's first hit, `stage`,
  `corrected` and first part are the case's; the MCP answer agrees and carries a `hint` exactly
  when the stage is not `all`.
- An MCP call cost test (as `managed-mcp-call-cost.test.mjs`): `find` verb `search` runs at most
  8 statements.
- A hit's `link` opens the part in the hosted browser proof for a section, an element and a
  slide.

# Citations

- [Search concept](./2026-11-30-search-concept.md), decisions D6, D8, D9.
- [Contract 2](./2026-11-30-contract-ranking-and-query.md), [contract 4](./2026-11-30-contract-search-modal.md).
- Code: `schema/managed-api.v1.json` (`SearchHit`), `server/managed/mcp/document-tools.mjs` (`findFacade`, `rankedPage`, `directiveLine`), `src/routes/use-hash.ts` (`focus`, `section`), `src/comments/deep-link.ts`, `docs/managed-mcp.md` (the `find` row, tool contract 4.15.0).
