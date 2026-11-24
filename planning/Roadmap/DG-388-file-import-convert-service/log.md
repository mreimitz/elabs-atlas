# File import in the app through a convert service Update Log

## 2026-11-24

* **Built: what Atlas does after any engine (third milestone, not ticked)**: `server/managed/convert-import.mjs` `importedDocument` turns a checked convert answer into a draft's text, title, pictures and report. It is pure; nothing calls it yet.
  * Page numbers and running headers and footers are removed, by rules that read only the text and the page count (written in `docs/convert-protocol.md`, "After the engine"). Fenced code, headings, tables, lists, quotes and pictures are never furniture.
  * Lines the document grammar would read as directives get a backslash, so a file's `::` or `:::` lines stay its text.
  * `picture:<id>` references become `asset:<id>`, one asset id per picture, chosen by the caller.
  * One front matter line `imported-from: { file, sha256, engine, version }`.
  * Heading ids as a save gives them (`addMissingHeadingIds`); a later save adds none.
  * The report adds the engine, the hash, the heading count and the removed lines to the engine's pages, tables, figures and uncertain pages.
* **Why not ticked**: "pictures as the document's media" is met as a text transformation only. The pictures are stored as the draft's media by the import route, which is the fourth milestone. D2 (keep the source file) stays open.
* **Checks**: `node --test scripts/tests/managed-convert-import.test.mjs` 7/7. Mutation proof, one at a time and restored after each; every mutation turns tests red:
  * no furniture removal: 2 fail;
  * no running-line rule: 2 fail;
  * no directive escape: 1 fails;
  * no asset references: 2 fail;
  * no heading ids: 3 fail;
  * a shared asset id allowed: 1 fails;
  * page numbers removed in a one-page file: 1 fails;
  * the half-the-pages rule dropped: 1 fails.

* **Started**: Status `active` for the second milestone only (the convert protocol contract with fixtures, its configuration on the render service's pattern, `convert-unavailable` as not retryable, readiness independent). No engine, bake-off, UI or MCP tool in this step; D2 of RS-34 stays open.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
