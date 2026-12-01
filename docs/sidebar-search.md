# Workspace search

The sidebar searches file titles, file names, paths, ancestor folders, and diagram content.
Every query word must match somewhere in a file. Clearing the search restores the tree's
previous expanded state. `/` opens and focuses search; Escape clears it, then returns focus
on desktop or closes the phone sheet.

Titles keep their beginning visible. The tree measures every title highlight after changes
to the query and when its available width changes. Hidden title matches receive additional
evidence even when another field also matches. Each field receives its own explanation;
queries matching three or more fields are covered as well.

Evidence labels occupy their own line so nested folders cannot squeeze a match behind a long
label. Each distinct match has a bounded snippet: preceding text truncates from the start,
following text truncates from the end, and the matching word can wrap. Distant matches in a
long description get separate snippets. The full title and field values remain available to
assistive technology, and the full field value is available on hover.

## Hosted search

In a hosted session the search window (Cmd/Ctrl+K, which the sidebar field opens), the Home
library filter and the explorer's tree filter ask the server (`GET /api/v1/search`, see
`docs/managed-platform-contract.md`). The two filters narrow their list in place but ask the
search window's own question (objective `find`) and list its hits in its order, so all three
agree; folders and catalog entries the tree lists from loaded data follow the answer's hits.
The filters take the answer at whatever stage it reached (the last word read as a prefix while
typing, then `infix`, `corrected` or `any`) and show no notice of it, so a filter may narrow by a
corrected word, or by only some of the words, without saying so; the search window names the
stage. The server matches the same fields as local search except file names, paths and folders
(a hosted document's name is its title), and returns only documents the person may read: the
current text for documents they may author, the current publication for documents they may only
read. Results render with the same title highlight and evidence lines as local rows. While the
answer for a query is pending (or after a failure), the sidebar and Home match the titles of the
documents already loaded; the browser never filters by access itself. Home reads at most four
pages of 50 hits per query, the tree one page.

A Markdown document is found by its body text, its headings and its heading ids (`{#id}`), each
its own field, as well as its title. Front matter, link addresses and machine attributes of a
directive (such as `ref` and `icon`) are not searched; a directive's caption, title, label and
alt text are. Until the contract names Markdown fields, evidence shows a heading as a box title,
a heading id as an id and body text as a description.

The server narrows candidates with a trigram index of each document's searchable text. A
trigram needs three characters, so a query word shorter than three characters still matches
(every word must still appear), but the index cannot narrow by it: such a word is checked
against the candidates the other words select, and a query of only short words reads the whole
index table before the same per-document check. Results are identical either way; only the
cost differs.

The MCP `find` tool (verb `search`, DG-331) uses the same search with additions the web search
does not have: the kinds its `kind` takes are part of the candidate query, a title-only pass
runs first (every document whose title holds every word comes before every body hit), an
optional `folder` keeps the documents in that folder's tree, and each page is ranked (an exact
title or catalog name first, then a title, label or alias match, then a heading or other named
part, then body text), with matching catalog entries on the first page. When the server could
not use the index (for example before its backfill finished), the tool's result carries
`indexed: false`. The web search window and the two filters read the server's ranked answer
(objective `find`, DG-482) in its order and, like the tool, find Markdown documents by body,
headings and heading ids.

## Browser regression check

The local-mode browser check for this search was retired with that mode (2026-11-30). The hosted
search is covered by `scripts/tests/hosted-full-text-search.test.mjs`,
`scripts/tests/home-browser.test.mjs` and `scripts/tests/search-filter-answer.test.mjs` (the two
filters ask the search window's question, keep its order and stay bounded).
