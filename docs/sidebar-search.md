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

In a hosted session the sidebar search, Home search and the command palette ask the server
(`GET /api/v1/search`, see `docs/managed-platform-contract.md`). The server matches the same
fields as local search except file names, paths and folders (a hosted document's name is its
title), and returns only documents the person may read: the current text for documents they may
author, the current publication for documents they may only read. Results render with the same
title highlight and evidence lines as local rows. While the answer for a query is pending (or
after a failure), the sidebar and Home match the titles of the documents already loaded; the
browser never filters by access itself. At most four pages of 50 hits load per query.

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
`indexed: false`. The web search gains no kind filter and no ranking: it keeps its order and,
like the tool, finds Markdown documents by body, headings and heading ids.

## Browser regression check

Start the app's Vite server on a dedicated port, then run `tests/sidebar-search.mjs` with
`DIAGRAM_URL` pointing to that server and Playwright available as `PLAYWRIGHT_MODULE` (package
specifier or module file URL). `SEARCH_EVIDENCE_DIR` optionally saves screenshots. The check
uses its own browser context and virtual workspace fixtures; it does not create or change
workspace files.

Coverage includes light/dark at 1440, 1280 and 390 pixels, folder depths one through three,
incremental typing/backspace, rail resizing, multi-field queries, very long descriptions,
long matched words, false-positive title evidence, no-results, keyboard focus and Escape,
plus the existing spec-check page. The output records the number of geometry checks and any
missing visible terms.
