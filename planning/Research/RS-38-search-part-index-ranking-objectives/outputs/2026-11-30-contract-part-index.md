---
type: "Research Output"
title: "Contract 1: the part index"
description: "The binding rules for what Atlas indexes for search: the parts of each kind and their ids, the field weights, the two vectors of a document row, the parts table, the lexicon for corrections, when rows are written, how they are rebuilt, and what a search must never read."
tags: ["research", "output", "RS-38"]
timestamp: "2026-11-30T11:30:00Z"
status: "review"
---

# Contract 1: the part index

Binding for the index items (WP1, WP2). Fixtures: `tests/fixtures/search/corpus.json`.
Reference rules: `scripts/spikes/rs38/search-reference.mjs` (`SCHEMA`, `indexSource`,
`lexiconWords`).

## 1. Scope

In: `src/spec/search-fields.ts`, `src/spec/markdown-search-fields.ts`, a new story extractor,
`server/managed/search-text.mjs`, `server/managed/repositories/search-text.mjs`, one migration.
Out: the query (contract 2), comments (they keep migration 046's index), the catalog's in-memory
lookup.

## 2. Parts

A part is a piece of a document that a reader can be sent to and that `find` verb `parts`
already names. The extractor answers, per revision, an ordered list of parts:

`{ type, id, label, identifiers, body }`

| Kind | Part types (in document order) | `id` | `label` | `identifiers` | `body` |
| --- | --- | --- | --- | --- | --- |
| Diagram, component (YAML) | `element` (a node, a zone, a v1 reference) | its `id` | `title`, else the reference's last segment | `id`, `ref`, `component`, `icon` | `subtitle`, `description`, badges |
| | `flow` | `<from> -> <to>` as the dialect writes it | `label` | the two ids | `description` when present |
| | `step` (a story step of the diagram) | the step id | the step `title`, else its first sentence | | `text` |
| | `root` (one per document) | none | | | the root `description` |
| Markdown document (`doc`) | `section` (an ATX heading and the blocks under it, up to the next heading of any level) | the heading id (`{#id}`), else none | the heading text | the heading id | the blocks' text as `markdownSearchFields` reduces it today |
| | `lead` (text before the first heading) | none | | | that text |
| Story (`story`) | `slide` | the slide id | the slide name (`story-slide-name.mjs`) | the slide id | the slide's text and its speaker notes |
| | `scene`, `section`, `route` (the envelope) | their ids | their `title` | their ids, a scene's `ref` | a scene's `explanation`; a route's `audience` |
| Project, product | `card` | none | the name | `slug` | the fields `projectSearchFields` and `productSearchFields` list today |
| Image | `card` | none | the title | | `alt`, `caption`, `credit` |
| Any other kind | as a diagram (read as YAML) | | | | |

Rules:

- R1. A part's `body` is cut into rows of at most 1,200 characters at a block boundary (a
  paragraph, a list item, a table row); each row keeps the part's `type`, `id` and `label`. A
  search row therefore never holds more than one screen of text.
- R2. A revision yields at most 2,000 part rows; past that the remaining text joins the last row
  of its part type and the document row records `truncated`.
- R3. Text is stored as written (for display) and folded for matching by `normalizeText`
  (unchanged). Control characters are replaced as `storable` does today.
- R4. Template placeholders (`{{name}}`) are text like any other.
- R5. The extractor is pure, tolerant and shared by the server and the tests, as today: any text
  yields parts, a mistake in the source only changes which words a part holds.

Case: the starter story must yield a `slide` part per slide whose `body` holds the slide's
sentences (finding F1); the starter diagrams must yield their step `text` and flow `label`
(finding F2).

## 3. The document row

`document_search_text` (migration 044) stays: at most two rows per document (`head`,
`publication`), written in the saving transaction. It gains:

| Column | Content |
| --- | --- |
| `head_tsv tsvector` | the title with weight A, every part `label` with weight B, every part's `identifiers` with weight C |
| `tsv tsvector` | `head_tsv` plus every part `body` with weight D |
| `truncated boolean` | rule R2 applied |

Each text enters a vector twice: as exact tokens (`to_tsvector('simple', folded)`) and as word
forms of the deployment's search language (`to_tsvector(<language>, folded)`), concatenated. A
query word therefore matches exactly, as a prefix, or by its stem (contract 2, section 3).

`title_text` and `search_text` stay as they are (`search_text` serves the fragment stage and the
trigram index stays). Indexes: GIN on `head_tsv`, GIN on `tsv`.

`head_tsv` is small and is ranked for every candidate; `tsv` is large and is ranked for a bounded
set only (contract 2, section 4).

## 4. The parts table

`document_search_parts`: primary key (`document_id`, `source`, `ordinal`); `part_type`,
`part_id` (null when the part has none), `label` and `body` as written, `tsv` (label B,
identifiers C, body D, both token sets). `revision_id` equals the document row's. Index: GIN on
`tsv`. Rows are deleted with their document.

It serves two readers: the evidence of a hit (the best parts of one document, by primary key)
and the reference lookup (parts by name, by the GIN index).

## 5. The lexicon

`search_lexicon(word text primary key)` with a trigram index: every folded token of 4 to 40
letters that any indexed text holds. Words are added on write and never removed (a stale word is
harmless: contract 2, section 6 accepts a correction only when the caller gets a hit with it).
The table holds no document id.

## 6. Writing

- W1. The `search.text` revision hook writes the head row and its part rows; `indexPublication`
  writes the publication's. Both replace all part rows of that document and source in the same
  transaction as the save or the publication. A rename rewrites the head row's `title_text` and
  both vectors.
- W2. A save never fails for the index: without the content engine the row keeps the lower-cased
  title, no parts, `extracted` false, and the start-up repair rewrites it (as today).
- W3. Move, trash and restore write nothing: a search joins `documents` for the folder and
  `deleted_at` (as today).
- W4. Save time: the index adds at most 15 ms to the median `content.save` of a 20-part document
  in the database suite (today's index adds its own row write only; the suite prints both).

## 7. Rebuilding

The migration marks every row `extracted = false`; the existing start-up backfill (advisory
lock, batches of 50, resumable) rewrites each with the new columns and part rows. While a row
waits it is found by its title and its old `search_text` (the fragment stage), never lost. A
change of the search language marks every row the same way.

`search_index_state` gains `parts_built_at`; a search uses the ranked query only once it is set
and otherwise answers as today with `indexed: false`.

## 8. What a search never reads

A search reads `documents`, `document_search_text`, `document_search_parts`, `search_lexicon`
and the folder role map. It never reads `revisions.source_bytes`, never loads the content engine
and never parses a source. The statement counter of the database suite asserts it.

## 9. Acceptance

- The corpus `tests/fixtures/search/corpus.json` lists parts as the extractor must answer them.
  The item adds one real source per kind beside it (a diagram, a Markdown document, a story, a
  product, an image) and asserts the extractor yields those parts from it.
- A story slide's sentence and a diagram's step text are in `tsv`; a heading id is in
  `head_tsv`.
- Two rows per document at most; part rows of a superseded head are gone after the save's
  transaction.
- The rebuild on a copy of a populated database ends with no `extracted = false` row and is safe
  to interrupt and to run on two replicas.
- Rule W4's number.

# Citations

- [Search concept](./2026-11-30-search-concept.md), decisions D1, D5, D10.
- [Ranking proof](./2026-11-30-ranking-proof.md): the schema of the reference rules.
- Code: `server/managed/migrations/044-search-index.sql`, `085-markdown-search-text.sql`, `server/managed/search-text.mjs` (`searchTextOf`, `backfillSearchText`), `src/spec/search-fields.ts` (`BOX_KEYS`, `candidatesOf`, `projectSearchFields`, `productSearchFields`), `src/spec/markdown-search-fields.ts`, `server/managed/story-parts.mjs`, `server/managed/document-sections.mjs`, `server/managed/document-pins.mjs` (`elementIdsOf`).
