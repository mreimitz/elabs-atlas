---
type: "Roadmap Item"
title: "Branded PDF and flattened Markdown export"
description: "Export a document as a branded PDF (cover with title, customer, author, date, version and customer logo; TOC with page numbers; numbered pages; kind style; customer audience drops internal content) and as flattened Markdown with figures beside it, and record each export with the versions of every part it contained."
tags: ["roadmap", "DG-141", "v2", "V2", "documents"]
timestamp: "2026-10-17T04:19:27Z"
status: "done"
deferred_by: "V2 parallel authoring track (owner decision 2026-10-14, like RS-08); allocated 2026-10-14 from RS-10 in delivery order 6 of 13"
depends_on: ["DG-138", "DG-140"]
milestone: "V2"
release: "v2"
---

# Branded PDF and flattened Markdown export

## Goal

Export a document as a branded PDF (cover with title, customer, author, date, version and customer logo; TOC with page numbers; numbered pages; kind style; customer audience drops internal content) and as flattened Markdown with figures beside it, and record each export with the versions of every part it contained.

## Why it matters

Owner decision D31: customers receive PDFs; Atlas must answer what a customer received while downloads stay ungoverned (RS-10 §10).

## Order and dependencies

Delivery order 6 of 13 in the document track (RS-10 §15); presales solution-design slice (D5). Depends on DG-138, DG-140.

## Notes

PDF approach settled by the owner on 2026-10-16: paged-media layout in the browser (RS-10 §10 option A). Downloads stay ungoverned; the export record is audit only.

## Owner decisions (2026-10-16)

1. PDF: a contents page with page numbers and running headers and footers, through Paged.js at exactly version 0.4.3, loaded only when exporting. Its licence and its helpers' licences are checked, and the contract text states the download size and that Chrome and Edge give the best result.
2. Look: one shared branded layout for every kind. The cover shows only the fields a document has; the internal kinds (`internal-reference`, `internal-report`) say "Internal" in the footer.
3. Export records stay readable by operators only, with no list in the app.
4. Image assets (DG-145): DG-145 leaves the export of `ws/` image references to this item. The check waits for DG-145 on main; if it is not there when this item reaches it, it is recorded as a follow-up and does not block.

## Assumptions (from RS-10 §5, §10, §14 and decisions D22, D28, D31, not asked)

- Exports are produced in the browser (RS-10 §10). The Markdown export stays in the browser because its figures need the browser's layout; it reuses DG-144's flattening rules (`server/managed/document-flatten.mjs`: notes, escaping, include expansion, cards) through a small additive hook instead of a second copy.
- The audience of an export is the document's front matter `audience`; a missing value means `internal`. No new choice is added to the menu.
- An export covers what the page shows: the last saved revision in the editor, or the publication on the reading page.
- Cover fields: title and customer from the front matter; author is the front matter `author` when present, otherwise the document owner's name; version is the front matter `version` when present, otherwise the publication number or "Draft"; date is the export date. The customer logo is the front matter `customerLogo` attached image (DG-139); the organization mark is the existing brand logo.
- Before exporting a document with restricted parts, the person is warned (RS-10 §14.3); the export prints the existing one-line restricted note.
- Guidance blocks follow DG-140's reading-page rule in exports.
- In the Markdown zip, each figure is written as both SVG and PNG; the Markdown links the PNG.
- The export record is written before the file is handed over. The server resolves the document again as the person and stores its own pin set; if it differs from what the browser rendered (a part was republished in between), it answers 409 and the browser renders again. If the record cannot be written, no file is produced. Records are readable by operators (database and backups); no list in the app (owner decision 3).
- A customer export is refused, with a message, when any internal mark would still be visible in it, including the internal syntax shown in a code sample; the filter fails closed rather than guessing (step 3 review, 2026-10-17).
- A customer export's record lists every part the person's resolution gives, internal-marked parts included: the resolver does not expose the internal mark, and what the customer file left out can be recomputed from the immutable revisions the record names (step 1 review, 2026-10-17).
- The Markdown file's front matter holds only the cover fields the document has (title, customer, author, version, date), never its other stored keys.
- The customer logo has no source yet (DG-139 shipped document images but no logo field): the cover draws a logo only when one is passed, and its source is a follow-up.
- The PDF is saved through the browser's own "Save as PDF" from the paged print view; Chrome and Edge are the supported targets (RS-10 §10).

## Steps and checks

1. Shared seam, solo: the export record. Migration 029 extends the `exports` table (RS-10 §10) with format (`pdf` or `markdown`), audience, view (revision or publication), publication id, the customer named in the front matter, and a creation time; `expires_at` becomes optional for these rows; one child row per rendered part holds its document, revision and publication ids and its status (a restricted part keeps no ids). Both are immutable and granted like the other record tables, and every record writes an audit row in the same transaction. A new additive operation `POST /api/v1/documents/{documentId}/export-records` uses the existing `export.create` policy (acknowledged as ungoverned, read scope as the person), resolves the document with the DG-137 resolver as the person, and compares the part set with the one the browser sends. New modules `server/managed/export-records.mjs` and `server/managed/routes/export-records.mjs`, minimal hooks in the route registry and the contract, a typed client method. Check: database tests (new `--document-exports-only` suite) for a record of each format, audience and view with its parts; a restricted part stored without ids; an unreadable document answering 404 with no row; a differing part set answering 409 with no row; update and delete refused; refused while the session is read-only; grants in `--db-roles-only`; the contract test and `pnpm check` pass.
2. Small additive change to DG-144's flattening (`server/managed/document-flatten.mjs`, `server/managed/safe-yaml.mjs`): `flattenDocument` takes an optional slot renderer for diagram, story, element and catalog slots, and the YAML byte budget is counted with `TextEncoder` so the module runs in the browser. Without the renderer the output is byte for byte unchanged. Check: every existing flatten unit test and the `--mcp-documents-only` database suite pass unchanged; a new unit test replaces a diagram slot through the renderer; the production build contains no `Buffer` reference in the browser bundle; a security review of the change (MCP surface).
3. Customer filter for document text (new module under `src/managed/document-export/`): for a customer export, every `:::internal` container and every embed marked `internal=true` is removed from the document and from the text of each included document. The Markdown export removes them from DG-144's flattening plan after the includes are expanded, so the resolver's directive numbering is never shifted; the print view draws the existing internal marks as nothing for a customer export. Figures are drawn with `audience: customer` (DG-138, `src/viewer/customer-omission.ts`). Text whose internal marks cannot be removed safely (such as an unclosed container) refuses the customer export with a message. Check: unit tests for an internal container, an internal embed, internal text inside an included document and inside a section include, an internal node in a figure, nested containers, and the refused unclosed container; an internal export keeps all of them.
4. Flattened Markdown zip (new modules under `src/managed/document-export/`, a stored zip writer `src/io/zip.ts` with CRC-32 and no new dependency): one `.md` built through step 2 with includes inlined; figures and story steps as SVG and PNG files beside it (a story step as its figure plus its step text); cards as short Markdown blocks; documentation includes as their Markdown; attached images as files with rewritten links; restricted parts as the one-line note. Check: unit tests that the zip verifies with the system `unzip -t` and matches known CRC-32 values; that every directive kind produces its expected Markdown and file; that file names are safe (no `..`, no absolute paths); and that a customer export of a fixture holding an internal sentence contains it nowhere in the zip.
5. Print view with kind styles (new modules under `src/managed/document-export/`, reusing the off-screen figures of DG-138 and the brand logo): a cover with title, customer, author, date, version and the customer logo next to the organization mark; a contents page built from the headings, including those of included documents; the body with figures as SVG; page breaks; one shared branded layout for every kind (owner decision 2), where the cover shows only the fields the document has and the kinds whose `exportStyle` is `internal-reference` or `internal-report` say "Internal" in the footer. Check: unit tests (static render) of the cover for each kind showing only the fields present, the logo shown only when `customerLogo` is set, "Internal" in the footer for exactly the two internal styles, the contents entries in heading order, and no internal text in a customer export.
6. Paged layout and save (owner decision 1): Paged.js pinned to exactly `0.4.3` in `package.json` (no range), imported dynamically so it loads only when a PDF is exported; the print view is laid out into pages with page numbers on every page after the cover, the contents page with each entry's page number, and a running header (document title) and footer (page number, plus "Internal" for the internal styles); then the browser's "Save as PDF". Dependency scripts that do not need to run at install are kept from running. Check: the lockfile resolves `pagedjs@0.4.3`; the licence of every package it brings in is listed and none is copyleft, recorded in a dated finding for DG-59's notices; the production build puts Paged.js only in a chunk loaded on export, and the size of that chunk is recorded; a browser probe in Chromium prints the view to PDF with more than one page, every page after the cover numbered, and each contents entry's number equal to the page its heading is on.
7. The export items on the document page, reusing the existing Export menu and its compact submenu: "PDF" and "Markdown (zip)" for a document; the diagram items and "Export YAML" stay as they are; the restricted-parts warning before exporting; the record written before the file is handed over, with one fresh attempt on a 409. Check: unit tests for the entries of a document and of a diagram (unchanged), the warning shown only when a part is restricted, and the record request; the existing export menu tests pass.
8. Shared seam, solo: contract text. "Document exports (DG-141)" in `docs/managed-platform-contract.md` and a "Document exports (DG-141)" section in `docs/managed-server.md` (placed before "Personal and Shared areas"), stating the record, the customer filter, the Markdown zip layout, the paged PDF, the download size of the paging library (from step 6) and that Chrome and Edge give the best result. Check: `pnpm format:check` passes, every link resolves, and the size and browser statements are present.
9. Shared seam, solo, last before the bundle step: hosted browser walk, step 21o (`documentExportWalk`). An administrator writes a customer solution design with a customer logo, an internal paragraph, a figure of a published diagram holding an internal node, a story step and a part a reader cannot read; exports the Markdown zip and the PDF; the zip holds the `.md` and the figure files and none of the internal text; the print view shows the cover fields, the numbered contents and none of the internal text; each export's record answer names the format, the audience and the parts. Check: a slice run of 21o together with documentWalk, documentTemplateWalk, documentReferencesWalk and documentIncludesWalk passes.
10. After DG-146 is on main: export of a research bundle. The parts are exported in the order of `bundlePartsInReadingOrder` (`server/managed/research-bundle.mjs`), each under its title, with the parts' own front matter not printed; one `.md` and one PDF. Check: a unit test of the order for a bundle three levels deep; step 21o extended with one bundle export.
11. After DG-145 is on main: image assets in exports. A document that references an Image asset (`ws/<id>`, DG-145) exports that image: as a file beside the `.md` with its link rewritten, and drawn in the PDF; an Image asset the person cannot read prints the restricted note. If DG-145 is not on main when this step is reached, it is recorded in log.md as a follow-up and does not block the item. Check: unit tests that an Image asset reference becomes a file and a rewritten link, and that an unreadable one becomes the restricted note; step 21o exports one document with an Image asset.
12. Move to DG-123 (pilot acceptance): the owner reviews a real customer PDF in Chrome and Edge; DG-59 serves the notices of any new dependency.

## Milestones

- [x] Paged print view with kind styles, produced in the browser
- [x] Flattened Markdown zip export
- [x] Export record with format, audience and pins
- [x] Customer-audience exports verified to exclude internal content

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
