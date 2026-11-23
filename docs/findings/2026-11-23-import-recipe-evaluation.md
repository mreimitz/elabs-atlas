# Import recipe evaluation: a PDF and a Word file through the guide alone (2026-11-23)

**Verdict: the recipe works.** A client that read only the served guide (`guide`, verb `write`,
kind `doc`, its `import` recipe) turned a 20-page text PDF and a Word file into documents whose
`##` and `###` headings match each source's contents in order and wording, and Atlas's document
inspection reports no diagnostic on either. The import also showed seven gaps in the recipe's
first wording; all seven are fixed in the served text. This is milestone 4 of DG-384 (import
recipe for AI clients).

## How it was run

- **Sources**, made for the test with generic content (no real handbook):
  - a 20-page PDF with a text layer: a cover with a subtitle, a contents page, a running header
    and a "Page N" footer on every page, 6 numbered chapters and 17 numbered sections (bold type
    at 20 pt and 14 pt, body at 10.5 pt), paragraphs split by page breaks, no PDF bookmarks, and a
    30-row three-column table that breaks across two pages with its header row repeated;
  - a Word file with a Title paragraph, 3 chapters and 7 sections in the built-in Heading 1 and
    Heading 2 styles, and one three-column table whose header row is not marked as one.
- **Client:** a separate agent with no access to the Atlas code, given only the guide's answer as
  served (26,043 bytes of JSON) and the two files.
- **Converters it chose from the recipe:** MarkItDown 0.1.9 for the Word file, pymupdf4llm 2.1
  (a layout-aware converter the recipe names) for the PDF.
- **Check:** `inspectDocument` (the inspection `document_validate` runs on a text, in
  `server/managed/document-inspection.mjs`) on each result, and the level-2 and level-3 heading
  texts compared in order with the contents the source generator wrote out.

| Result                     | PDF (handbook) | Word (agreement summary) |
| -------------------------- | -------------- | ------------------------ |
| Diagnostics                | none           | none                     |
| `##` / `###` headings      | 23 of 23 match | 10 of 10 match           |
| Tables                     | 1 (30 rows)    | 1                        |
| `source:` front matter     | present        | present                  |
| Cover, contents, furniture | dropped        | title moved to front     |

The client also joined the three paragraphs that page breaks split and merged the split table
into one with its header written once; a word-by-word comparison it ran against the PDF's body
text found nothing lost or duplicated.

## Gaps found, and what the recipe now says

1. MarkItDown's plain install refuses a `.docx`; it needs its format extras. The recipe now says
   `pip install 'markitdown[all]'`.
2. MarkItDown writes an empty header row for a Word table without a marked header row, pushing
   the real header into the body. The recipe now says the source's first row is then the header.
   This was the most likely silent defect.
3. The converters wrap headings and table header cells in bold. The recipe now says to remove it.
4. The recipe did not say whether to keep the source's heading numbers. Only the reference reader
   of the Web view numbers chapters and sections itself (`src/managed/document-web/web-archetypes.css`);
   a document without a kind reads as an article, which does not. The recipe now says to keep the
   numbers except under `reader: reference`.
5. The recipe did not say who writes heading ids. It now says to leave them out; `document_write`
   adds one to each heading. A test confirms the recipe's document shape is valid without ids.
6. "The rest of the front matter is the kind's" left a document without a kind unanswered. The
   recipe now says such a document needs only `title` and `source`.
7. "As step 2 of the steps says" read as the recipe's own step 2. It now names the document
   steps.

Not changed: a cover's subtitle has no place the recipe names; the client kept it as `subtitle:`
and the inspection accepted it without a diagnostic.

## Not verified

- The hosted `document_validate` tool itself was not called: the hosted Atlas MCP endpoint was
  unreachable from this session (401 and 502). The check used the same inspection function in
  the same code.
- The client was not run a second time against the fixed wording; the fixes are each checked by
  a test of the served text (`scripts/tests/managed-mcp-document-guide.test.mjs`).
- No scanned PDF, PowerPoint, Excel or HTML file was imported, and neither source had pictures,
  so the picture step was not exercised.
