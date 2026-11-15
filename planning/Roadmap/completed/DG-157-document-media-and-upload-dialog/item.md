---
type: "Roadmap Item"
title: "Document Media folder and picture upload dialog"
description: "Every Markdown document has its own Media folder of pictures that appears when the document is expanded in the sidebar. An upload dialog, opened by the / Image command, uploads several pictures at once with visible progress, files them into sub-folders and inserts the chosen one at the caret. A pasted screenshot is still added at once, into the Media folder, with a notice while it uploads."
tags: ["roadmap", "DG-157", "v2", "V2", "documents"]
timestamp: "2026-10-18T09:43:40Z"
status: "done"
depends_on: ["DG-153"]
milestone: "V2"
release: "v2"
---

# Document Media folder and picture upload dialog

## Goal

Every Markdown document has its own Media folder of pictures that appears when the document is expanded in the sidebar. An upload dialog, opened by the / Image command, uploads several pictures at once with visible progress, files them into sub-folders and inserts the chosen one at the caret. A pasted screenshot is still added at once, into the Media folder, with a notice while it uploads.

## Why it matters

The owner tested picture upload on 2026-10-17 and found no feedback while a picture uploads, uploaded pictures invisible in the sidebar, and no way to upload several files, organise them and pick one later. Owner decisions on 2026-10-17: the pictures live in a Media folder inside their document (private to it, Promote makes one reusable; videos may join later); a paste stays instant; the work starts after the sidebar explorer (DG-153). Picture bytes stay in the server's asset store, never in the document text, which holds only an asset: link.

## Milestones

- [x] Design and contract: the Media folder model (sub-folders, pictures kept until deleted, deleted with their document, permissions that follow the document: readers see, writers upload, rename, move and delete) compared in at least two storage designs; the API in schema/managed-api.v1.json; filed pictures are exempt from the unused-upload cleanup DG-151 plans
- [x] Server: migration and routes to list a document's Media folder, upload several pictures, create, rename and delete sub-folders, and move and delete pictures; database tests including a reader refused every write and a picture deleted from Media that an older revision still shows
- [x] Upload dialog from / Image: choose or drop several files, per-file progress and the server's own refusal sentence (too large with the limit, unsupported type), choose or create the sub-folder, pick one picture already in Media or just uploaded and insert it at the caret; operable by keyboard and screen reader
- [x] Paste stays instant: a pasted picture is saved into the Media folder root and inserted; an Adding picture notice with a spinner shows from the paste until the link is placed and is replaced by the error if the upload fails
- [x] Sidebar and explorer (on top of DG-153): a document row expands to its Media folder and sub-folders, selecting a picture shows its preview, and the folder name and model leave room for other media later
- [x] Gates: pnpm check, the database tests, and new hosted browser walk steps for a several-file upload, a sub-folder, an insert, the paste notice and the expanded document at 1440 and on the phone in both themes

## Linked research

- [RS-13 Media folder concept](../../../Research/RS-13-document-media-folder/outputs/2026-10-17-media-folder-concept.md): storage designs compared (two new tables chosen), API contract draft, save and read rules, client design and the task split.
- [RS-13 owner decisions](../../../Research/RS-13-document-media-folder/notes/2026-10-17-owner-decisions.md): deleting a picture the saved text shows is refused; pictures already in documents are filed into Media; the dialog inserts only the pictures the person ticks; a copy's Media holds the pictures its text uses.
