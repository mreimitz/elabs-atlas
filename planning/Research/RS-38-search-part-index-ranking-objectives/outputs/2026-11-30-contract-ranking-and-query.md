---
type: "Research Output"
title: "Contract 2: ranking and query"
description: "The binding rules for answering a search from the part index: how a query becomes words, how a word matches, the two ranked stages and their bound, tiers and score, the ladder when nothing matches, the evidence of a hit, authorization, and the numbers a test checks."
tags: ["research", "output", "RS-38"]
timestamp: "2026-11-30T12:45:00Z"
status: "review"
---

# Contract 2: ranking and query

Binding for the ranked query item (WP3). Fixtures: `tests/fixtures/search/cases.json` over
`corpus.json`. Reference rules: `scripts/spikes/rs38/search-reference.mjs` (`search`,
`searchParts`); run them with `scripts/spikes/rs38/ranking-proof.mjs`. Every rule below has a
case that fails without it ([ranking proof](./2026-11-30-ranking-proof.md), section 3).

## 1. Scope

In: `server/managed/read-services.mjs` (`search`), `server/managed/repositories/read-models.mjs`
(the candidate statements), a new `server/managed/search-query.mjs`. Out: the HTTP and MCP shapes
(contract 3), comment search (its own index; it adopts sections 2, 3 and 6 in WP7).

## 2. Words

- The query is folded by `normalizeText` and split on whitespace; a repeated word counts once;
  at most 16 words, as today.
- `tag:` terms are taken out first and select by tag, as today (DG-319).
- A word that is a stop word of the search language ("how", "does", "in") is dropped, unless
  every word is one.
- A query of no words (after tags) lists by tag alone, as today.

## 3. How a word matches

A word matches a text when the text holds:

1. the word itself (exact token), or
2. a word form of it under the search language ("architectures" and "architecture"), or
3. for the last word of a query the caller marks as being typed (`typing`, the modal sets it),
   a token that starts with it ("sover" and "sovereign"). Only a word made of letters and digits
   is treated as a prefix.

Accents and case never matter. Cases: "plural query finds singular text", "singular query finds
plural title", "the last word matches as a prefix while typing", "accents fold both ways", "an
identifier matches".

## 4. Stages and the bound

Stage `all` requires every word and runs two statements at most:

1. **Named.** Documents whose title, part labels and identifiers together hold every word
   (`head_tsv`). Tiers 0 to 2.
2. **Body.** Only when the page still has room: documents that hold every word but needed body
   text (`tsv`, not `head_tsv`). Tier 3.

The bound: each statement ranks the 1,000 most recently updated matches of the caller's scope
(`CANDIDATES`). An exact title is ordered ahead of recency inside the bound, so it is never cut.
When a statement met the bound the answer carries `capped: true`. The index decides a match; a
vector is read only for the bounded set that is ranked.

Case for the split: "a title match beats any number of heading and body matches".

**Dates.** A search may keep a range of one of two dates: `updated`, when the matched source was
written (`document_search_text.updated_at`: the head's last save, or the publication's time for a
reader), or `created` (`documents.created_at`). The range is a condition of the candidate
statements, ahead of the bound, so the bound holds the newest matches inside the range.

**Timeline.** The first page counts the matches per time bucket, for both dates, over the
candidates of the stage that answered (inside the bound), with every filter applied except the
date range: at most 36 buckets; months, quarters once the span passes 30 months, weeks under 120
days; the axis runs from the oldest match (at least eleven months back) to the current month. One
aggregate statement over the candidate ids. With `capped`, the counts describe the bound.

**Tags.** Tags narrow in the candidate statements through the tag key indexes, as the `tag:`
terms do today (DG-319): a document must carry every tag asked for, a project file also through
its folder's tags. The first page counts, per tag, the candidates of the stage that answered
that carry it, with every filter applied (the chosen tags and the date range too): each count is
what remains when that tag is added. At most 50 tags, most frequent first; one aggregate
statement.

## 5. Tiers and score

Order of a page: tier, then score descending, then `updated_at` descending, then document id.
The order is total: the same input gives the same page.

| Tier | When |
| --- | --- |
| 0 | the folded title equals the folded query |
| 1 | the title holds every word |
| 2 | the title, part labels and identifiers hold every word between them |
| 3 | body text was needed |

Score: `ts_rank_cd` with weights D 0.1, C 0.2, B 0.4, A 1.0 (cover density: words close
together score higher), on `head_tsv` for tiers 0 to 2 and on `tsv` for tier 3, multiplied by

- recency: `1 + 0.2 × exp(−age in days / 180)`,
- published: `× 1.1` when the matched source is the current publication of a document in a
  readable folder (a draft or a Personal copy gets no boost).

Cases: "title beats body, published beats a personal copy", "a heading and close words beat
scattered words", "a recent document beats an old one that is slightly ahead on text", "newer
wins a tie".

A caller may ask for `sort: "updated"`: the same matches and tiers are computed, the page is
ordered by `updated_at` descending.

## 6. The ladder

When stage `all` finds nothing, the server tries, in this order, and answers with the first
stage that finds something. The answer names the stage.

| Stage | What it does | Limits |
| --- | --- | --- |
| `all` | section 4 | |
| `infix` | today's test: every word occurs as a fragment anywhere in the folded text (`search_text LIKE '%word%'`, the trigram index) | newest first, no score; a budget of 150 ms, past which the stage is skipped |
| `corrected` | one word of at least 4 letters that the lexicon does not hold is replaced by its nearest lexicon word (trigram similarity at least 0.45, length within 2); stage `all` runs again | at most 5 candidates per word, one word at a time; a correction is kept only when the caller gets a hit with it; `corrected` carries the query that ran |
| `any` | most words: a document must hold at least half of the words; ordered by the number of words held, then score | only for 3 or more words after stop words; the newest 1,000 matches; each hit lists the words it lacks |
| `none` | nothing matched | the answer carries a hint (contract 3, section 5) |

A caller may ask for `mode: "any"` directly (agents). `mode: "all"` (the default) walks the
ladder. `literal: true` stops after `infix` (the modal's "Search for … instead").

The correction rule protects a secret: the lexicon holds words of documents the caller may not
read, so a correction that finds nothing for this caller is never shown or named.

Cases: "a word fragment still matches (today's behaviour)", "a typo is corrected, not answered
with nothing", "a correction never names a word only unreadable text holds", "an agent's
question relaxes instead of failing", "mode any can be asked for directly".

## 7. Evidence

For the hits of the page, one statement reads the best parts of each (at most 3, by the same
rank on the part's vector, then document order): `{ type, id, label, body }` of the matched
source. The server cuts each to a snippet of at most 160 characters around the first match with
the existing `snippetOf`, and computes highlight ranges on the original text with the existing
matcher extended by word forms. A hit of tier 0 or 1 may carry no part.

The first part is where the hit opens (contract 3, section 4). Cases: `bestPart` in "story slide
text is searchable", "diagram flow label is searchable", "diagram step narration is searchable",
"a heading and close words beat scattered words".

## 8. Authorization

- A1. The scope is computed once per search from the folder role map (`folderRoles` with
  `asSearch`, `readScope`): the draft scope (the caller matches the head) and the readable
  folders (the caller matches the current publication). The candidate statements filter by it,
  as `searchScope` does today, so a document outside it never joins a statement, a count or a
  bound.
- A2. The hits of the page, and only they, are then decided by the policy engine exactly as
  today (`folder.read`, then `document.read` with the authoring rule or `publication.read`),
  with their facts loaded in sets. A denied hit is dropped silently; any other policy state
  fails the search closed.
- A3. A hit whose indexed `revision_id` is not the revision the policy authorized (a save or a
  publication landed in between) is dropped; the next request finds it.
- A4. Evidence is read from the parts of the authorized source only. A reader of the publication
  never sees head text. Cases: "a reader matches the publication, not the head", "text in an
  unreadable folder is never found", "an unreadable document never joins a result".
- A5. A tenant past `ROLE_MAP_FOLDERS`, or an index that is not built, answers through today's
  path with `indexed: false`. That path is removed by its own item, not by this one.
- A6. Dropped hits may leave a page short. The server over-fetches by 5 and never refills by
  running a stage again.

## 9. Cost

- At most 8 statements for a search that stage `all` answers: the role map (cached per
  transaction as today), the word compiler, named, body, evidence, the hits' tags, and on a first
  page the timeline and the tag counts. No source bytes, no content engine (contract 1, section 8).
- Database suite, 20,000 documents and 200,000 parts generated as the proof generates them, a
  caller who reads half of the folders, 20 hits, median of 15: one to three words at most 20 ms;
  a word in every document and a two-letter prefix at most 80 ms; a typo and a question at most
  120 ms. The policy step for 25 hits is inside these numbers.
- The search statements run with a statement timeout of 250 ms (as today's cap for comments);
  past it the search answers what it has with `partial: true`.

## 10. Acceptance

- `scripts/spikes/rs38/ranking-proof.mjs` cases pass against the service (the item ports the
  runner to call `search` of `read-services.mjs` on a seeded test tenant; the reference SQL is
  the starting point, not the deliverable).
- The existing authorization tests of `scripts/integration/managed-search.test.mjs` and
  `managed-search-index.test.mjs` pass unchanged where they assert who may find what; tests that
  assert id order or the title pass are replaced by the cases.
- Section 9's numbers, printed by the suite.

# Citations

- [Search concept](./2026-11-30-search-concept.md), decisions D2 to D5.
- [Contract 1](./2026-11-30-contract-part-index.md).
- [Ranking proof](./2026-11-30-ranking-proof.md).
- Code: `server/managed/read-services.mjs` (`search`, `folderRoles`, `readScope`, `SEARCH_MATCH_BUDGET`), `server/managed/repositories/read-models.mjs` (`searchScope`, `EXCLUDE_IDS_MAX`), `src/spec/search-fields.ts` (`queryWords`, `snippetOf`, `SEARCH_MAX_WORDS`), `server/managed/tag-text.mjs` (`searchTagTerms`).
