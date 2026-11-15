---
type: "Roadmap Item"
title: "Used in, owner notifications and reader change marks"
description: "A reverse reference index powers a Used in list on every asset, in-app inbox entries for document owners when a referenced part is republished or withdrawn or an override's source changes (email and the daily digest moved to a follow-up item, owner decision 2026-10-15), and per-reader updated-since-your-visit markers."
tags: ["roadmap", "DG-143", "v2", "V2", "documents"]
timestamp: "2026-10-16T07:52:16Z"
status: "done"
deferred_by: "V2 parallel authoring track (owner decision 2026-10-14, like RS-08); allocated 2026-10-14 from RS-10 in delivery order 8 of 13"
depends_on: ["DG-137"]
milestone: "V2"
release: "v2"
---

# Used in, owner notifications and reader change marks

## Goal

A reverse reference index powers a Used in list on every asset, in-app inbox entries for document owners when a referenced part is republished or withdrawn or an override's source changes (email and the daily digest moved to a follow-up item, owner decision 2026-10-15), and per-reader updated-since-your-visit markers.

## Why it matters

Owner decisions D23–D25; Atlas has no reverse dependency index today (RS-10 §9).

## Order and dependencies

Delivery order 8 of 13 in the document track (RS-10 §15). Depends on DG-137.

## Notes

Delivery channels: in-app inbox by default; email per change and daily digest are per-user settings, off by default (D24). Uses the event stream of DG-124 and the mail service of DG-133 where available; the inbox must also work by refresh without DG-124. Owner decision 2026-10-15: this item builds the inbox only and sends no email; email per change, the daily digest and their two per-person settings move to a follow-up item.

## Assumptions (from RS-10 §9 and decisions D23–D25, not asked)

- **Index.** `reference_edges` holds each live edge once: the source document, its role (`head`: the source's head revision pins the target; `publication`: its current publication pins it), the pinning revision or publication, the target document and the pin kind (`diagram` or `doc`). Catalog pins are not indexed: a `catalog/` reference names a catalog entry, and DG-137 records no pin for `::catalog`. Fragments (step, node, section) are not stored: Used in lists documents, and notifications and reader marks work per part. The store writes the index in the same transaction as every change of a head or a current publication (create, save, restore, copy, import, component replacement, approval) and migration 027 backfills it from the current heads and publications; nothing else writes it. The diagram-replacement scan keeps its page scan (RS-10 §14 item 7 leaves that for later).
- **Used in.** An asset's Used in lists the live (not trashed) diagrams, components and documents whose head or current publication pins it and that the viewer may read now (the head for a head edge, the publication for a publication edge): one entry per document with its title, kind and whether its draft, its publication or both use the asset. A viewer who cannot read the asset gets the same 404 as for an unknown id, and sources the viewer cannot read are neither listed nor counted. Long lists page with the shared cursor.
- **Where Used in shows.** Atlas has no single asset-details panel; the document page's File menu is where a document's details live (Access, History, Publications). A "Used in" entry beside "Publications" opens a sheet modelled on the Publications panel, for every kind. The shared hover card (DG-114) shows the same list for a `ws/` target.
- **Owner notifications.** When a part gets a new publication (its first included) or moves to the trash (withdrawn, D10), the owner of each live document of kind `doc` whose head or current publication pins the part gets one inbox entry per document and event; the person who caused the change gets none. Diagram owners get none: diagrams pin and do not follow publications. Restoring a part from the trash adds none. The override-source trigger follows DG-138, which owns the override and its recorded source hash.
- **Inbox reads.** Every entry is checked again whenever it is listed or counted: it shows only while the recipient may read the document and the part (a republished part: its current publication; a withdrawn one: the resolver's withdrawn rule), otherwise it is withheld, so a revoked right hides it and nothing of the part leaks. Entries can be marked read, one or all; an unread count is available; at most 500 entries are kept per person (oldest out first). The inbox is read on demand (refresh), since DG-124 is not built.
- **Email settings.** Moved out: to a follow-up item, owner decision 2026-10-15. This item stores no email settings, shows no email switches or Notifications settings section, and sends no email.
- **Reader marks.** Opening a document page records, for that reader and document, the identity of each part the live view showed them (part document, revision, publication, status) and returns the parts whose identity changed since the reader's previous visit. A changed part's embed carries a small "Updated" marker and the page lists what changed (part title, from and to publication number) with a way to compare the two versions, or to open the part when the reader may not read its history. A first visit records without markers; a part the reader cannot read now is never listed or marked.

## Steps and checks

1. Shared seam, solo: migration 027 (renumbered from 026 when DG-138 took 026) creates `reference_edges` (indexed by target), backfills it from every live document's head pins and current publication pins (`diagram` and `doc` kinds), and the store keeps it exact on every change of a head or a current publication. Check: a database test proves the backfill on a database that already holds diagram, component and document pins, including a published document whose publication pins differ from its head; after a create, a save that drops a reference, a save that adds one, a copy, a revision restore, an import, a component replacement and an approval, the table equals a recomputation from the pins; a fresh database reports schema version 27; every existing database suite passes.
2. Shared seam, solo: the Used in service and route (`GET /api/v1/documents/{id}/used-in`), its contract model and the contract text. Check: a database test covers a component used by a diagram's head and by a document's publication only, a viewer who may read only one of them seeing only that one, the owner seeing both with their roles, an unknown and an unreadable target giving the same 404, a trashed source not listed, and paging with the cursor; the contract tests pass.
3. Shared seam, solo: owner inbox on the server: tables in migration 027, entries written in the approval and trash transactions, the access-checked list, unread count, mark read (one, all), the 500-entry cap, routes and contract (no settings: owner decision 2026-10-15). Check: a database test covers republishing a part used by Ann's document (one entry for Ann, none for the publisher's own document), trashing it (a withdrawn entry), restoring it (no entry), Ann losing read access to the part or to her document (the entry withheld and the count lower), another person unable to read or mark Ann's entries, and the 501st entry dropping the oldest.
4. Shared seam, solo: reader marks on the server: a table in migration 027 and the visit route, which returns the parts changed since the reader's previous visit and records the current view, with its contract. Check: a database test covers a first visit returning nothing, a second visit after a part's republication returning that part with its from and to publication numbers, a third returning nothing, a withdrawn part returned as changed, a part the reader cannot read now never returned, and one reader's visits not changing another's.
5. Used in in the hosted UI: client calls, the File menu entry and sheet for every kind, and the hover card's section for a `ws/` target. Check: unit tests of the list model (empty, draft, publication and both labels, paging) and of the rendering; the card shows the section only for a `ws/` target.
6. After DG-137 lands (its document workspace is frozen until then): reader marks in the hosted UI. Opening a document records the visit, a changed part's embed carries a small "Updated" marker (a minimal hook in the embed placeholder, which DG-138 owns), and the page header lists what changed with compare or open. Check: unit tests of the marker model and the list; no marker on a first visit; a restricted part never marked.
7. Owner inbox in the hosted UI (owner decision 2026-10-15): a bell in the top bar, beside the theme switcher, with an unread badge; clicking it opens a small popover listing the entries, with "mark read" for one entry and "mark all read". No left-rail entry, no full page and no email settings; it reuses the existing popover and menu components and tokens and adds no other UI. The inbox is read on page load and when the popover opens (refresh, no event stream). Check: unit tests of the badge (hidden at zero, the count, the over-100 case) and of the popover list (entries linking to the document, mark one, mark all, empty and error states).
8. Moved out: to a follow-up item, owner decision 2026-10-15. Email per change, the daily digest and their two per-person settings are not built in this item.
9. After DG-138 lands: an inbox entry when an override's source changes (a new publication of the part whose overridden text differs from the source hash the override recorded). Check: a database test covers an override written against publication 1, publication 2 changing the overridden text (an "override source changed" entry for the owner) and publication 3 leaving it unchanged (no such entry).
10. Shared seam, solo: hosted browser walk. Check: the walk opens a component's Used in sheet and a hover card's Used in section, republishes a part and sees the "Updated" marker and the What changed list on the reader's next visit, and the owner's bell badge and inbox entry, with no page errors.

## Milestones

- [x] `reference_edges` index backfilled from existing diagram dependencies and maintained on document and diagram save and publication
- [x] Used in on asset details and hover cards, filtered by access
- [x] Owner inbox entries (email and digest settings moved to a follow-up item, owner decision 2026-10-15)
- [x] Reader last-viewed pin sets and change markers

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
