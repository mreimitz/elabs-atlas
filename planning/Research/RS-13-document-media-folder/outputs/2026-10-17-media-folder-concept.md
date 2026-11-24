---
type: "Research Output"
title: "Document Media folder — concept"
description: "Research output of RS-13: today's picture storage, three storage designs for a per-document Media folder compared with a recommendation, the API contract draft, the save and read rules for filed pictures, the client upload transport, dialog, paste notice and sidebar and explorer design, the owner decisions applied, and the task split for DG-157."
tags: ["research", "RS-13"]
timestamp: "2026-11-24T06:16:16Z"
status: "final"
---

# Document Media folder — concept

Owner decisions are in [the decision note](../notes/2026-10-17-owner-decisions.md) and are
referred to below as decisions 1 to 8.

## 1. Today's picture storage (DG-145)

- **Bytes and records.** Every upload creates one `asset_objects` row, one `asset_bytes` row
  (bytea, at most 16 MiB) and one `asset_uploads` row
  ([001-foundation.sql](../../../../server/managed/migrations/001-foundation.sql),
  [028-document-asset-uploads.sql](../../../../server/managed/migrations/028-document-asset-uploads.sql)).
  All three are immutable (trigger `immutable_record`); nothing deletes bytes.
- **Staging.** `asset_uploads` holds the document, the uploader, `expected_revision_id NOT NULL`
  and `expires_at` at most 24 hours after creation (`STAGED_IMAGE_TTL_MS` in
  [asset-services.mjs](../../../../server/managed/asset-services.mjs)). Only the uploader reads a
  staged picture, only while staged.
- **Linking.** A save derives the linked pictures from the `asset:<id>` references in the text
  and accepts an id that is staged by the saver and unexpired, linked to the head or inherited
  revision, or linked to an earlier revision the saver may read; anything else is refused as
  `ref-missing`, and the check repeats at commit. The result is written to the immutable
  `revision_assets`, so an older revision keeps its pictures. A document links at most 500.
- **Upload route.** `POST /api/v1/documents/{documentId}/assets`
  ([routes/assets.mjs](../../../../server/managed/routes/assets.mjs)) requires `If-Match` on the
  document and an `expectedRevisionId` equal to the head, and locks the document row
  `FOR UPDATE` ([repositories/content.mjs](../../../../server/managed/repositories/content.mjs)).
  An upload never bumps the document version, but any save during a batch makes later uploads
  fail, which is why the client holds autosave while uploading
  ([images.ts](../../../../src/managed/authoring/images.ts)).
- **Limits.** Picture cap `min(16 MiB, maxClosureBytes)` = 12,000,000 bytes
  ([asset-validation.mjs](../../../../server/managed/asset-validation.mjs),
  [facts.mjs](../../../../server/managed/facts.mjs)); a whole request times out after 15 seconds
  ([app.mjs](../../../../server/managed/app.mjs)). The multipart reader accepts an exact field
  set and never stores the original file name
  ([multipart.mjs](../../../../server/managed/routes/multipart.mjs)).
- **Reads.** `GET /api/v1/assets/{assetId}/content` serves a picture through a revision that
  links it; a picture in no revision is readable only by its uploader for 24 hours
  ([policy.mjs](../../../../server/managed/policy.mjs)).
- **Trash and copy.** Trash is a soft delete that hides the document and so its pictures; a
  permanent purge is refused today. Copying a document lives in
  [content-services.mjs](../../../../server/managed/content-services.mjs).
- **Client transport** is `fetch` ([client.ts](../../../../src/managed/client.ts)), which reports
  no upload progress.

## 2. Storage designs compared

**(a) Two new tables: document folders and Media items.** `document_folders(id, document_id,
root, parent_id, name, version, …)` with `root` limited to `media` now (DG-165 adds `blocks`),
and `document_media_items(id, document_id, folder_id, asset_id, kind, name, version, …)` with
`kind` limited to `picture` now. Composite foreign keys keep every parent and folder inside the
same document; `asset_id` references `asset_objects` with `ON DELETE RESTRICT`; names are unique
per folder ignoring case. The text keeps referencing `asset:<assetId>`, never the item id, so
renaming or moving never touches the text.

**(b) Reuse the workspace `folders` table** with a document-scoped kind, plus an items table.

**(c) A path column on `asset_uploads`.**

| | (a) | (b) | (c) |
| --- | --- | --- | --- |
| Migration | Two tables, indexes, grants, backfill | Alter `folders` and review every folder constraint and trigger, plus an items table | Must lift 028's immutability trigger and 24-hour check, so a new table anyway |
| Keeping pictures alive | Foreign key blocks DG-151's cleanup structurally; independent of expiry | Same | Clashes with the 24-hour expiry |
| Rename or move a sub-folder | One row | One row, but through folder services, move previews and policy | Rewrite every row under the prefix; no empty folders |
| Permissions | The owning document's read and write; no new policy action | Folder grants and policy revisions would apply to folders that must never have grants | As (a) |
| Older revision shows a deleted picture | Yes | Yes | Yes |
| DG-165 Blocks | Same folder table, `root = 'blocks'` | Blocks land in workspace folders too | No folder entity |
| Video later | Widen `kind`; bytes need another store | Same | Tied to image staging |

**Chosen: (a).** (b) would ripple through every folder consumer (navigation, explorer, move
previews, areas, backup, MCP); (c) breaks the immutable staging model and cannot hold empty
folders.

## 3. Rules

- **Who may do what.** Listing needs `document.read` on the document; uploading needs
  `asset.write`; folder and item writes need `document.write`. Readers see Media read-only and
  only the pictures the published version they read shows, with the folders that hold them
  (owner decision 9); someone who reads only a publication does not see Media. No new policy
  action, so the session contract is unchanged.
- **Saving.** A save also accepts a picture filed in this document's Media, rechecked at commit.
  Promote follows the same rule, so any writer can promote any Media picture. A save that shows a
  picture this document may link but its Media no longer holds files it again at the top level as
  "Picture N" in the same transaction (owner decision 10).
- **Reading.** Without a `revisionId`, the content route also serves a picture filed in the Media
  of a document the person may write. This makes an unsaved picture visible to every writer and
  gives the explorer its preview; a reader sees a picture only through the revision that shows it
  (decision 9).
- **Deleting a picture in use is refused** (decision 5) with `409 media-in-use` while the head
  revision links it. A non-empty folder cannot be deleted (`folder-not-empty`).
- **Keeping.** A filed picture is kept until deleted from Media; DG-151's cleanup must leave it
  alone (the foreign key enforces this). Deleting it from Media removes only the Media row; older
  revisions keep showing it through `revision_assets`.
- **Backfill** (decision 6). The migration files every picture the head revision of each Markdown
  document links into that document's Media top level, named "Picture 1", "Picture 2" in upload
  order.
- **Copy** (decision 8). A copy's Media holds the pictures its text links, at the top level.
- **Bounds.** At most 1000 items and 100 folders per document; folders nest at most 4 deep;
  names 1 to 100 characters. A name taken on upload gets " (2)" appended; a rename or move into a
  taken name is refused with `409 media-name-taken`.

## 4. API contract draft

All routes sit under `/api/v1/documents/{documentId}/media` and follow the existing order:
session (401), services present (503), Origin and CSRF (403), identifiers and empty query (400),
`Idempotency-Key` refused on the upload (400), If-Match rules, policy, body.

| Route | Request | Success | Refusals |
| --- | --- | --- | --- |
| GET `/media` | — | 200 listing, `no-store` | 400, 401, 404, 429 |
| POST `/media/items` | multipart `file`, `contentType`, `name`, optional `folderId`; no If-Match | 201 item + ETag | 400, 401, 403, 404, 409 `conflict`, 409 `media-full`, 413, 422, 429 |
| PATCH `/media/items/{itemId}` | `{name?, folderId?}`, If-Match on the item | 200 item + ETag | 400, 401, 403, 404, 409 `media-name-taken`, 412, 428 |
| DELETE `/media/items/{itemId}` | If-Match | 204 | 401, 403, 404, 409 `media-in-use`, 412, 428 |
| POST `/media/folders` | `{name, parentId}` | 201 folder + ETag | 400, 401, 403, 404, 409 `media-name-taken`, 409 `media-full`, 422 |
| PATCH `/media/folders/{folderId}` | `{name?, parentId?}`, If-Match | 200 | as items, plus 409 `media-move-invalid` |
| DELETE `/media/folders/{folderId}` | If-Match | 204 | 409 `folder-not-empty`, 412, 428 |

The listing returns `{documentId, canWrite, limits: {maxPictureBytes, maxItems, maxFolders,
maxDepth}, folders: [{id, parentId, name, createdAt, etag}], items: [{id, folderId, name, kind,
assetId, contentType, byteLength, contentHash, createdAt, createdBy, linkedInHead, etag}]}`.
Whether a reader's refused write is 403 or 404 follows the existing document write routes and
is confirmed while building the routes.

**One request per file, one file at a time.** The 15-second request timeout and the 16 MiB body
cap rule out several large files in one request; per-file requests give per-file progress,
failure, retry and audit; parallel requests split the bandwidth and make timeouts likelier.

**No document If-Match on a Media upload.** The server reads the head inside the transaction and
records it in `asset_uploads` (so the old reader path keeps working), and locks the document
`FOR SHARE`, so uploads do not block each other while saves (`FOR UPDATE`) still exclude them.
Autosave no longer needs holding during an upload. Folder moves lock the document's folder rows
so two moves cannot race into a cycle.

**The old upload route** keeps its contract and also files each upload into the Media top level,
so Media lists every picture. A paste uses the new route with no folder.

## 5. Client

- **Transport.** An upload transport over `XMLHttpRequest` reports upload progress and can be
  cancelled; tests fall back to `fetch` without progress. It reuses the client's CSRF token,
  one retry on `csrf-invalid` and error parsing. At 100 % sent a file shows "Checking" while the
  server validates; a dropped connection reads "The upload took too long or the connection
  dropped."
- **Upload dialog** (decisions 1 and 7), opened by / Image (insert mode) and from the explorer
  (filing only). Built from the design system's dialog, file drop zone and file list: choose or
  drop several files, a per-file row with progress, status and the server's own refusal sentence,
  retry and remove; a target folder picker that can create a sub-folder; a list of the pictures
  already in Media. Uploading only files pictures; nothing starts ticked. Insert places the
  ticked pictures at the saved caret, in order, separated by blank lines. Closing during uploads
  cancels the waiting files; files already added stay in Media. The hosted walk's
  `document-image-input` marker stays on an always-mounted element.
- **Keyboard and screen reader.** Focus is trapped in the dialog; Escape closes; the drop zone
  works with Enter and Space; each file row has its name, a status sentence, a progress bar and
  Retry and Remove buttons; one polite status region announces each file's start, success or
  failure and a final "3 of 4 pictures added"; the Media picture list is a multi-select list box
  with arrow, Home and End keys, Space to tick and Enter to insert; focus returns to the editor at
  the caret.
- **Paste notice** (decision 3). A loading notice "Adding picture…" from the paste until the link
  is placed, replaced in place by the error if the upload fails.
- **Sidebar.** A Markdown document row gains the same chevron as a folder row; expanding shows
  Media, its sub-folders and its pictures, loaded on expand. Choosing a picture opens the
  explorer on its folder with the picture selected. Library entries do not expand.
- **Explorer.** Media folders and pictures are explorer items. A picture's detail card previews
  it and offers Promote, Rename, Move and Delete; the background menu offers New folder and
  Upload pictures. Grids show icons, not thumbnails; only the selected picture is previewed.

## 6. Task split for DG-157

Each task ends in a commit; no file belongs to two tasks; the migration and the contract run
solo and first.

1. **Database** (opus): migration 031 with the tables and the backfill, schema version, role
   grants, migration expectations. Database tests.
2. **Contract and routes** (opus): `schema/managed-api.v1.json`, the platform contract document,
   preconditions for the new ETag kinds, the Media routes (503 until services exist), optional
   multipart fields, new refusal codes. Route tests.
3. **Media services** (opus): the service and repository, the shared lock, composition, data
   handling and storage documents. Database tests: a reader, a non-member, a publication-only
   reader and a trashed document refused every write with nothing written; parallel uploads with
   a concurrent save; stale ETag; name suffix; non-empty folder; cycle and depth; caps; delete in
   use refused.
4. **Save, read, copy** (opus): the save rule, the content read rule, the old route filing into
   Media, the copy rule, and a readable size sentence. Database tests: an older revision shows a
   picture deleted from Media; a second writer saves with a picture the first uploaded; a save
   racing a delete is refused; preview for a direct reader and 404 for a publication-only reader;
   Promote of a Media picture; a copy's Media.
5. **Client data** (sonnet): the client methods, the upload transport, Media parsers and a
   per-document cache. Unit tests with a fake request object.
6. **Dialog and paste** (sonnet): the dialog, its upload queue, the paste notice, the / Image
   command. Unit tests.
7. **Explorer** (sonnet): Media items, detail cards, menus and actions in the explorer.
8. **Sidebar** (sonnet): the document row's expansion.
9. **Hosted walk** (sonnet, solo, last): several-file upload with per-file status, a sub-folder,
   insert, the paste notice in both outcomes, sidebar and explorer with a loaded preview, rename,
   move, delete in use refused, a reader refused writes, an older revision showing a deleted
   picture, at 1440 and phone width in both themes.

## 7. Risks

- 15 seconds is short for a 12 MB picture on a slow uplink (below about 6.4 Mbit/s); raising it
  is a server-wide change outside this item.
- Storage grows with no per-document byte quota.
- Video needs larger files, longer requests and another byte store.
- DG-151 must relax the asset immutability triggers to delete anything and must skip Media.
- DG-154 and DG-158 will touch the same explorer and editor files; whichever lands second
  rebases.

# Citations

- [001-foundation.sql](../../../../server/managed/migrations/001-foundation.sql),
  [028-document-asset-uploads.sql](../../../../server/managed/migrations/028-document-asset-uploads.sql),
  [030-image-asset.sql](../../../../server/managed/migrations/030-image-asset.sql).
- [asset-services.mjs](../../../../server/managed/asset-services.mjs),
  [asset-validation.mjs](../../../../server/managed/asset-validation.mjs),
  [image-asset-services.mjs](../../../../server/managed/image-asset-services.mjs),
  [content-services.mjs](../../../../server/managed/content-services.mjs),
  [policy.mjs](../../../../server/managed/policy.mjs),
  [facts.mjs](../../../../server/managed/facts.mjs),
  [app.mjs](../../../../server/managed/app.mjs),
  [routes/assets.mjs](../../../../server/managed/routes/assets.mjs),
  [routes/multipart.mjs](../../../../server/managed/routes/multipart.mjs),
  [repositories/content.mjs](../../../../server/managed/repositories/content.mjs).
- [client.ts](../../../../src/managed/client.ts),
  [images.ts](../../../../src/managed/authoring/images.ts),
  [authoring-aids.tsx](../../../../src/managed/authoring/authoring-aids.tsx),
  [navigation.tsx](../../../../src/managed/navigation.tsx).
- [managed-api.v1.json](../../../../schema/managed-api.v1.json).
- [DG-157](../../../Roadmap/completed/DG-157-document-media-and-upload-dialog/item.md),
  [DG-151](../../../Roadmap/completed/DG-151-attached-image-housekeeping/item.md),
  [DG-165](../../../Roadmap/completed/DG-165-document-block-assets-folder/item.md),
  [RS-12 concept](../../RS-12-visual-document-editor/outputs/2026-10-17-visual-editor-concept.md).
