---
type: "Research Output"
title: "Ranking proof: the reference rules on PostgreSQL"
description: "A spike that runs the proposed index and ranked query as plain SQL against 25 fixture cases on two PostgreSQL engines, shows for each rule the case that fails without it, and times the query on 5,000 and 20,000 generated documents; with what the spike does not cover."
tags: ["research", "output", "RS-38"]
timestamp: "2026-11-30T11:30:00Z"
status: "review"
---

# Ranking proof: the reference rules on PostgreSQL

The spike answers one question before any product code is written: do PostgreSQL full-text
search and pg_trgm, used as contracts 1 and 2 say, give the ranking and the tolerance the
fixtures ask for, at a cost that does not grow with the result?

Files: `scripts/spikes/rs38/search-reference.mjs` (schema, index writer, `search`,
`searchParts`), `scripts/spikes/rs38/ranking-proof.mjs` (runner), `tests/fixtures/search/corpus.json`
(16 documents in five folders), `tests/fixtures/search/cases.json` (25 cases).

Run: `node scripts/spikes/rs38/ranking-proof.mjs` with `ATLAS_SPIKE_DB_URL` set to an empty
PostgreSQL database that allows pg_trgm (the runner creates and drops its own schema `rs38`).
Add `--time` for the timings (`ATLAS_SPIKE_DOCS`, default 5,000). Without the variable the
runner uses PGlite when that package can be imported; it is not a dependency of the repository.

## 1. Result

25 of 25 cases pass on both engines used on 2026-11-30:

- PostgreSQL 19.0, x86_64 Linux, native build, default configuration;
- PostgreSQL 19.0 compiled to WebAssembly (PGlite 0.6.1).

## 2. What the cases cover

| Finding or rule | Cases |
| --- | --- |
| F1, F2: slide text, flow labels and step text are found and name their part | 3 |
| F5: title before headings before body; close words before scattered; published before a Personal copy; recent before slightly better old text; newer wins a tie | 5 |
| F6: word forms both ways, a corrected typo, a question that relaxes, `mode: "any"` | 5 |
| Authorization: unreadable text is never found, never joins a result, never names a correction; a reader matches the publication, not the head | 4 |
| Kept behaviour: accents, `kinds`, a word fragment, an identifier, the prefix of the word being typed | 5 |
| Reference lookup: an element, a section and a slide by name | 3 |

## 3. Each rule has a case that fails without it

Each line is one change to the reference rules or the corpus, and the cases that then fail:

| Change | Failing cases |
| --- | --- |
| published boost set to 0 | "title beats body, published beats a personal copy"; "an agent's question relaxes instead of failing" |
| recency gain set to 0 | "a recent document beats an old one that is slightly ahead on text" |
| tiers removed from the order | "a title match beats any number of heading and body matches" |
| search language `simple` (no word forms) | "plural query finds singular text" |
| no prefix on the last word | "the last word matches as a prefix while typing" |
| no correction stage | "a typo is corrected, not answered with nothing" |
| no most-words stage | "an agent's question relaxes instead of failing" |
| no fragment stage | "a word fragment still matches (today's behaviour)" |
| the secret folder made readable | six cases, among them all four authorization cases |

## 4. Timings

Native PostgreSQL 19.0 in a shared cloud container, default configuration (128 MB shared
buffers), one connection, median of 15 runs, a caller who reads 20 of 40 folders, 20 hits. Text
is generated: ten parts per document, each with three label words and sixty body words from
6,000 syllable words on a steep frequency curve. The time is the whole reference `search`: the
word compiler, the ranked statements, the ladder where it runs, and the evidence statement.

| Query | 5,000 documents, 50,000 parts | 20,000 documents, 200,000 parts |
| --- | --- | --- |
| a word in 5 to 15 percent of documents | 7 ms | 9 ms |
| two words | 11 ms | 15 ms |
| three words | 13 ms | 19 ms |
| a rare word (the page needs the body stage) | 11 ms | 27 ms |
| a word in every document (bound applied) | 34 ms | 54 ms |
| a two-letter prefix (bound applied) | 32 ms | 66 ms |
| a typo, corrected | 20 ms | 36 ms |
| a seven-word question, most-words stage | 74 ms | 96 ms |

Four times the documents cost 1.3 to 2.5 times the time; the bound keeps the worst cases from
growing with the number of matches. Index size at 20,000 documents: 438 MB for the document rows
with both vectors and the trigram index, 480 MB for the part rows.

What changed the cost during the spike, and is therefore in contract 2:

- Ranking every match of a common word read every large vector: 223 ms at 5,000 documents. The
  bound of the newest 1,000 matches brought it to 34 ms.
- A second, small vector for titles, labels and identifiers lets the usual query end without
  touching body vectors.
- Selecting candidates in their own step (index only) and ranking after it avoided plans that
  walked every document.
- The fragment stage is the slow one (the trigram index is not selective for short fragments):
  it runs only when no whole word matches and has a time budget.

## 5. What the spike does not cover

- The policy step on the hits of a page, the folder role map and draft scope as the product
  computes them (the spike takes two folder lists).
- The real part extractor: the corpus lists parts by hand.
- Cursors, `counts`, `sort`, `literal`, `partial`, tags, comments.
- A second language: only `english` and `simple` were run.
- Concurrent searches and writes, and a server tuned like the hosted one.
- Real text. Generated words have fewer distinct trigrams than prose, which makes the fragment
  stage and the lexicon look slower than they should be, and have no real stop words.

The numbers are therefore an upper frame for the design, not the product's measurements; contract
2, section 9 sets the numbers the database suite must print on the real schema.

# Citations

- `scripts/spikes/rs38/search-reference.mjs`, `scripts/spikes/rs38/ranking-proof.mjs`, `tests/fixtures/search/corpus.json`, `tests/fixtures/search/cases.json`.
- [Contract 1](./2026-11-30-contract-part-index.md), [contract 2](./2026-11-30-contract-ranking-and-query.md).
- PostgreSQL documentation, text search (ranking, `ts_rank_cd`, `websearch_to_tsquery`, `ts_filter`) and pg_trgm: https://www.postgresql.org/docs/current/textsearch-controls.html and https://www.postgresql.org/docs/current/pgtrgm.html
