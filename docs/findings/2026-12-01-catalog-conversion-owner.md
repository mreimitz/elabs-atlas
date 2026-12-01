# An administrator's Home counts converted catalog entries as their own work (2026-12-01)

While the DG-492 reader steps of the browser walk were being ordered, the walk showed that a
person who was an administrator when the repository catalog was converted owns those catalog
documents. Home then treats that person as an author: the converted entries sit in Continue and
Earlier as "Catalog entry · Folder tree — You edited it", although the person never opened or
edited them. This file records the evidence. No product code changed for it; a later item
decides who should own converted catalog documents and whether Home should count them.

## What was read

- `server/managed/composition.mjs`, the composition note on `convertCatalog({ actor })`: it "turns
  the catalog files without a Public/Catalog document into published documents once (DG-129) when
  `actor` is an administrator; … an administrator's first Public area read does it on a hosted
  server". The read service wires it to every administrator's Public read ("a few seconds per
  read", DG-220).
- `server/managed/catalog-publisher.mjs`, `ensureConverted` and `createPublished(actor, …)`: each
  converted entry is created, proposed and approved as that administrator, so they own it.
- `server/managed/view-services.mjs`, `recentItem`: the recent work read sets `item.owner` only
  when `row.owner_id !== actor.id`, so an entry the person owns comes back without `owner`.
- `server/managed/composition.mjs`, `listDocuments`: the `mine` view lists only private documents
  the person wrote (`visibility: "private", authorId: actor.id`). Converted catalog entries are
  shared, so they never appear there.
- `src/managed/home/page-model.ts`, `ownsDocumentFrom`: the person owns a document when a recent
  entry has no `owner`, or the `mine` listing has any. The first branch is what a converted entry
  trips.

## What the walk showed

Walk run of 2026-12-01 at 15:45 UTC (`pnpm gate --walk -- --only homeReaderUpdatedSinceWalk,…`,
branch `wp/home-reader-walk-order`, log `2026-12-01T15-45-02-926Z-walk.log` lines 154 and 155).
The reader steps then ran after the handover step, by which time Dana Reviewer had become an
administrator and had read the Public area. The setup check that the reader owns nothing failed:

```text
FAIL Setup: Dana Reviewer owns no document (…) (200 mine none; recent without owner Folder tree)
```

The `mine` listing was empty and the recent read held "Folder tree" (a catalog part from
`catalog/parts/generic.yaml`) without an owner. The failure screenshot of the same step on the
supervisor's stack shows Dana's Home as the author's page with "Catalog entry · Folder tree — You
edited it" under Continue.

## Consequence

- An administrator who triggers the conversion never sees the reader's Home (DG-492), even if they
  wrote nothing, and their Continue starts with catalog entries they did not touch.
- The walk now runs the reader steps before the handover step, with a setup check that the reader
  owns nothing, so the walk no longer depends on this behaviour.

## Open questions for a later item

1. Should converted catalog documents belong to the administrator who triggered the conversion, or
   to a system owner or the Catalog folder's owners?
2. Should a recent entry count as the person's own work when they never opened or edited it, only
   owned it through the conversion?
