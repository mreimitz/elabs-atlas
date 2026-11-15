---
type: "Roadmap Item"
title: "Document authoring aids and attached images"
description: "Authors insert references without typing ids: Atlas slash commands, an `@` and `[[` picker over everything the person can read, an embed inspector with step thumbnails and override state, resolved titles beside ids in the source, and image upload or paste attached to the document."
tags: ["roadmap", "DG-139", "v2", "V2", "documents"]
timestamp: "2026-10-16T07:52:18Z"
status: "done"
deferred_by: "V2 parallel authoring track (owner decision 2026-10-14, like RS-08); allocated 2026-10-14 from RS-10 in delivery order 4 of 13"
depends_on: ["DG-136", "DG-137"]
milestone: "V2"
release: "v2"
---

# Document authoring aids and attached images

## Goal

Authors insert references without typing ids: Atlas slash commands, an `@` and `[[` picker over everything the person can read, an embed inspector with step thumbnails and override state, resolved titles beside ids in the source, and image upload or paste attached to the document.

## Why it matters

Owner decisions D20 and D30: source editing with pickers and live preview first, on the public extension points of @elabs-ai/components-editor 6.0.0 (RS-10 §6, §8).

## Order and dependencies

Delivery order 4 of 13 in the document track (RS-10 §15); presales solution-design slice (D5). Depends on DG-136, DG-137.

## Assumptions (from RS-10 §6, §8 and decisions D20 and D30, not asked)

- **Source editor with Atlas aids, Atlas renderer.** The document editor stays the Monaco source editor and Atlas's own preview renderer that DG-136 and DG-137 built. The aids use only public extension points of `@elabs-ai/components-editor` 6.0.0 as installed: the Monaco `onMount`, `attachCompletionsMonaco` with an `EditorCompletionProvider`, `MonacoSlashMenu` with `SlashCommand`s, and Monaco decorations. Switching documents to the library's `MarkdownWorkspace` or `MarkdownPreview` is not part of this item; a needed library change is a flagged follow-up in the log.
- **Shared files get one hook.** The source pane gains one additive registration that hands the editor to Atlas's authoring module; every aid lives in new modules under `src/managed/authoring/`.
- **The picker is filtered by the server.** `@` and `[[` query only existing read routes (full-text search, the library, Personal and Shared lists, document and publication reads, the catalog read) with their existing permission checks; nothing a person cannot read reaches the client, and this item adds no listing or search endpoint. Fragments (story steps, headings, elements) come from reading the chosen target through the same authorized reads. Accepting an item inserts the directive (or, inside a directive's `ref`, the reference) with the resolved `ws/<uuid>`.
- **Titles beside ids.** Inline decorations show the title the DG-137 resolver returns for the last saved revision, plus titles the picker inserted since; a restricted reference shows "restricted" and never a title.
- **Attached images (D20).** An upload or paste is staged for the document by an author of it and inserted as `![alt](asset:<id>)`. On save the server derives the revision's `revision_assets` links from the `asset:` image references in the body (outside code), as DG-137 derives pins: an id must be staged for this document by the saver, or already linked to an earlier revision of the same document; any other id gets one diagnostic, identical for unknown and foreign ids. A client never sends `assetIds`; that stays 400 `invalid-request`. Copies and restores keep their images. Front-matter asset references (RS-10 §7) and promotion to an Image asset (DG-145) are not part of this item.
- **Validation (N5).** The server sniffs the bytes and accepts PNG, JPEG, WebP and SVG (the contract's `StagedAsset` types) only when the declared type matches; an SVG with script, event handlers, `foreignObject`, external references, `javascript:` URLs, a DOCTYPE or entities is refused, not rewritten. The size cap is the contract's existing `StagedAsset` bound of 16 MiB as a bounded technical default; the G-CAPACITY asset limit stays open. Bytes are served only after authorizing the owning revision, proposal or publication, with `nosniff`, a restrictive content security policy and private caching.
- **Storage (owner decision 2026-10-15).** Image bytes are stored in Atlas's database: migration 028 holds the staging records and the byte table. The server writes through a small byte-store interface, so a later move to Blob Storage swaps only its adapter; no Blob Storage work is planned in this item.
- **Inspector placement (owner decision 2026-10-15).** The embed inspector is a section in the existing document side panel, the one that shows the document's fields (DG-140), reusing its layout and tokens: no popover and no Monaco hover. Its step thumbnails and override state use DG-138's figure renderer.
- **Sanitisation review (risk 6).** It covers the preview pipeline as it stands after DG-137, DG-138 and this item; each finding is fixed with a test or recorded.

## Steps and checks

1. Atlas slash commands in a new authoring module, shown with the library's `MonacoSlashMenu` and the minimal source-pane hook: Insert diagram, Story step, Whole story, Element, Catalog entry, Section of a document, Diagram documentation and Internal block (Image arrives in step 6), each inserting its directive snippet and opening the reference completion. Check: unit tests for the command list and every inserted snippet, each parsing with DG-137's parser with no error once its reference is filled; the shared source-pane diff is additive only; DG-137's document tests still pass.
2. `@` and `[[` reference completion through `attachCompletionsMonaco` over the existing search and list reads, with fragment completion for `step=`, `section=` and `node=` and catalog entries from the existing catalog read. Check: unit tests with a fake client: only what the reads return is offered, the inserted text parses with DG-137's parser, a stale request is cancelled, and no new route is added (the contract route test is unchanged).
3. Inline title decorations from the resolver and the picker's insertions. Check: unit tests of the decoration model: positions per reference, a restricted reference shows no title, a reference inserted since the last save shows the picker's title, decorations follow edits and refresh after a save.
4. A pure server module for image validation: type sniffing, the declared type matching, the size cap and the SVG rules above, plus the response headers for serving bytes. Check: unit tests over a corpus: valid PNG, JPEG, WebP and SVG pass; a mismatched type, a polyglot, an empty or oversize file, and SVGs with `script` (any case or prefix), `on*` attributes, `javascript:` links, `foreignObject`, external `href`, a DOCTYPE or an entity are refused with their reason.
5. Shared seam, solo: staging and serving attached images. Migration 028 (staging records and the byte table); `POST /api/v1/documents/{documentId}/assets` for authors with the write checks every command has; `GET /api/v1/assets/{assetId}/content` and the proposal and publication content routes authorizing the owning revision; save, copy and restore deriving `revision_assets`; the contract operations move from `target-only` to `implemented`; data-handling and contract text. Check: a database test: an author uploads (201); a reader, a non-member and an unknown document get identical refusals; oversize is 413, a wrong or unsafe type 422, a missing CSRF or origin refused; a save links a staged image; another document's or an unknown id gives the same diagnostic; a reader of the document, the proposal or the publication reads the bytes with the safe headers and anyone else gets the same 404 as an unknown id; a copy and a restore keep their images; a fresh database reports schema version 28; every existing database suite passes.
6. Image upload and paste in the editor and attached images in the preview: an Image slash command opens the file chooser, pasting an image file uploads it, and both insert `![alt](asset:<id>)`; the preview draws only `asset:<uuid>` images, from the authorized content route of what is shown (revision, proposal or publication). Check: unit tests: a pasted image uploads and inserts once; a text paste is untouched; a failed upload leaves the text unchanged and shows the server's message; `javascript:`, `http:` and `data:` image URLs stay alt text.
7. After DG-138 is integrated: the embed inspector, as a section in the document side panel. Selecting a directive shows its resolved target, lens, a step picker with thumbnails, override state and "Open source". Check: unit tests of the inspector model: the directive at the cursor, a restricted target shows only "restricted", choosing a step rewrites only the `step` attribute and one undo reverts it.
8. After DG-138 is integrated: the sanitisation review (security, opus) of the preview pipeline for document text, covering the parser, every Markdown extension (DG-137 placeholders, DG-138 figures, cards and internal blocks, this item's images), links, raw HTML, attribute values, server-supplied titles and the source decorations. Check: the log records each path reviewed and each finding; a corpus test renders hostile documents (raw `<script>`, `<img onerror>`, `javascript:` links, directive attribute injection, `asset:` path tricks) and finds no element or attribute outside the renderer's allowlist; each fixed finding has a test that fails without its fix.
9. Shared seam, solo: hosted browser walk. Check: the walk inserts a diagram reference through the slash menu and the `@` picker, sees its title beside the id, pastes an image, saves, sees the image in the preview and after a reload, and finds that a reader cannot upload, with no page errors.

## Milestones

- [x] Slash commands and completion provider inserting directives
- [x] Embed inspector and inline title decorations
- [x] Attached images stored as revision assets with server-side validation
- [x] Sanitisation review of the preview pipeline for document text

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
