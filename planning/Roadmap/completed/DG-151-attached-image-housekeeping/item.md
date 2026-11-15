---
type: "Roadmap Item"
title: "Attached image housekeeping: backup export, unused uploads and read limits"
description: "Images attached to documents are covered by the nightly backup export, uploads that no document uses are kept by owner decision, image reads cannot exhaust the server, and an explicit save waits for an upload in flight."
tags: ["roadmap", "DG-151", "v2", "V2", "documents"]
timestamp: "2026-11-05T13:17:43Z"
status: "done"
deferred_by: "V2 parallel authoring track; follow-up of DG-139 recorded by the orchestrator from its review and gates on 2026-10-16"
depends_on: ["DG-139"]
milestone: "V2"
release: "v2"
---

# Attached image housekeeping: backup export, unused uploads and read limits

## Goal

Images attached to documents are covered by the nightly backup export, uploads that no document uses are kept (owner decision 2026-11-02), image reads cannot exhaust the server, and an explicit save waits for an upload in flight.

## Why it matters

DG-139 stores attached image bytes in the database but leaves four gaps its review recorded: the nightly backup export writes each document's text without its images, staged uploads that no revision links stay forever, the image content route reads a whole image into memory with no per-person limit on concurrent reads, and Cmd/Ctrl+S during an upload can still race it.

## Milestones

- [x] The nightly backup export writes each live document's attached images beside its text, read through the backup role with grants limited to linked images
- [x] Dropped by owner decision 2026-11-02: every upload is kept, so nothing removes staged uploads that no revision links; the immutability triggers and the runtime grants stay unchanged (was: remove such uploads after a bounded age)
- [x] Image content reads stream the bytes and enforce a per-person concurrent read limit
- [x] An explicit save during an image upload waits for the upload, as autosave does

## Supervisor decisions

- Supervisor decision overnight 2026-11-02, owner to confirm: one person may have 4 image reads in progress at once. A read past that waits for a free slot instead of failing, because the browser asks for every image on a page together and a refused read shows as a broken image. Up to 500 reads may wait per person, and each waits at most 60 seconds; past either, the read is refused with 429 `capacity-exceeded`. The limit holds per server process. Each read streams the image in 1 MiB chunks.
- Supervisor decision overnight 2026-11-02: the fourth milestone (an explicit save waits for an upload in flight) changes editor behaviour and stays out of the overnight batch.
- Supervisor decision 2026-11-02, after the overnight batch: the fourth milestone is built. An image upload now holds every save, not only autosave (`holdSaves` in `src/managed/editing/managed-editing.ts`, taken by `attachImage`). A Cmd/Ctrl+S, Done or leaving the document during the upload shows "saving" and waits, with no time limit of its own, then saves once, the image's Markdown included; a failed upload releases the hold and the save goes with the existing messages. Opening another document drops the hold and the waiting save sends nothing. The reference picker keeps its autosave-only hold, so an explicit save still goes while it is open (DG-139).

## Owner decisions

The supervisor declined both of these on 2026-11-02 as owner calls; the owner decided them the same day.

- Owner decision 2026-11-02: uploads that no document uses are kept, with their bytes. The unused-upload cleanup (a `SECURITY DEFINER` purge function, a relaxed immutability trigger on `asset_objects`, `asset_bytes` and `asset_uploads`, a runtime EXECUTE grant and a daily job) is not built. The second milestone is dropped; the immutability triggers and the runtime grants stay unchanged.
- Owner decision 2026-11-02: the backup role may read which revision links which image. Migration `069-backup-document-images.sql` and `infra/azure/sql/30-backup-role.sql` add exactly this grant, nothing wider:

```sql
GRANT SELECT (revision_id, asset_id) ON public.revision_assets TO atlas_backup;
```

The backup writes each image the head revision of a live document links to `document-images/<documentId>/<assetId>.<ext>`, once per document, and lists it in the manifest's `documentImages` section with its document and the document's own path; the manifest's `scope.assets` is `"head-revision-images"`. Bytes are fetched by object key after the snapshot and checked for hash and length. Images only older revisions link, images of deleted documents and unlinked uploads are not exported. The backup DB test now asserts the role is denied INSERT and DELETE on `revision_assets` instead of SELECT. Finding images by scanning each head's Markdown for `asset:` references was rejected: it would export references the revision does not link and miss image documents. The migration needs DG-240's `068` to land first.

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
