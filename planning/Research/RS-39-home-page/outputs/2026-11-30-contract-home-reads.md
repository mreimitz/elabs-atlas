---
type: "Research Output"
title: "Home reads: draft contract"
description: "Draft of the reads behind Home: recent work on the server, what needs the person, what changed since their last visit, featured publications and the Home announcement, published-work figures, pins and setup facts, each with its fields, the stored data it is built from, its rules, its permission rule and how it reaches MCP. A draft: each item's first step confirms it against the platform contract before building."
tags: ["research", "output", "RS-39"]
timestamp: "2026-11-30T18:45:00Z"
status: "review"
---

# Home reads: draft contract

**Status: draft.** Written from a reading of the browser client, two migrations and the hosted deployment, not from the server's services. Paths, field names and the MCP shape are proposals. The first step of each item reads `docs/managed-platform-contract.md`, `docs/managed-mcp.md` and the services named below, corrects this draft where the server disagrees, and writes the confirmed text into the platform contract before any code. Where this draft and the platform contract differ, the platform contract wins.

## 1. Rules for every read

1. **One read per slot.** Home asks for each slot on its own, so one slow or failed read never blanks the page. No combined "home" answer.
2. **The server decides what the person may see**, at read time, with the same policy as the listing and document routes. A row whose document the person can no longer read is left out silently; no count reveals it.
3. **Bounded.** Each read has a hard limit and reads indexed columns only. None scans a person's whole history.
4. **No new tracking.** Each read is built from data the server stores today, except the three small stores named in sections 4, 6 and 7.
5. **MCP in the same item** unless the item's `mcp` field says otherwise, as a verb on an existing facade per "Facade convention" in `docs/managed-mcp.md`; the verb names here are defaults for the item to confirm.

## 2. Recent (DG-487)

`GET /api/v1/me/recent?limit=&kind=&by=&cursor=` (default limit 9, most 50).

What a person, or an assistant acting as them, worked on and opened last, newest first, one row per document.

| Field | Meaning |
| --- | --- |
| `documentId`, `kind`, `title`, `folderId`, `place` | The document and its place as the explorer words it |
| `lastAction` | `edited` (the person saved a revision), `assistant-edited` (a revision of kind `mcp` by one of the person's keys), `opened` (a view) |
| `at` | Time of that action |
| `unseen` | `true` when `lastAction` is `assistant-edited` and the person has not viewed the document in the web app since |
| `unpublishedChanges` | `true` when the person may publish it and the head is newer than its latest publication |
| `changedSinceVisit` | `true` when a publication the person reads is newer than their last view (the list form of `GET /documents/{id}/changed-since-visit`) |
| `owner` | Left out when the person is the owner |

- Built from `asset_views` (channel `user`, the person as viewer, own draft views included: they are excluded from counts, not from the person's own history) and from `revisions` the person or one of their keys saved, by `revision_kind`.
- Order: the newest of the two per document. `by=assistant` keeps rows whose last action is `assistant-edited`. `kind` is one asset kind.
- A view of a document embedded in another (`source` starting `embed:`) is not a visit and does not count.
- Replaces the browser list in `src/managed/recent.ts` and its account storage name `recent`. Every reader of that module moves to this read or is given what it needs another way: `managed-home.tsx`, `managed-landing.ts`, `document-view.tsx`, `document-index.ts`, `use-managed-compiled.ts`, `rename-effects.ts`, `delete-document.tsx`, `batch-dialogs.tsx`, `command-palette.tsx`.
- MCP: `activity`, verb `recent`.

## 3. Needs (DG-488)

`GET /api/v1/me/needs` (most 20 rows, plus `total`).

What still waits on the person. One row per cause. A row leaves when its cause is dealt with, never because it was read.

| Kind | Cause | Leaves when | Action |
| --- | --- | --- | --- |
| `review-request` | A proposal or folder publication waits for the person's decision | Decided | Review |
| `mention`, `reply` | An unresolved comment thread mentions the person, or replies to them on a thread they are in, with no answer from them since | They reply, or the thread is resolved | Reply |
| `takeover-request` | Someone asked to take over an edit lock the person holds | Released or declined | Open |
| `project-application` | An application to a project the person owns | Decided | Approve, Decline |
| `template-update` | A newer version of a template the person's stories follow or pin, **one row per template version** with the number of stories | Each story moved, or the row is dismissed | See what changes |
| `design-major` | A new major of a theme or document design that leaves the person's items behind, one row per version | As above | See what changes |
| `starter-content` | Administrator only: starter content is absent or unfinished and this person may add it | Complete | Finish adding |
| `orphaned-folders` | Administrator only: folders without an owner | None left | Open |

Fields per row: `id` (stable for the cause), `kind`, `actor` (when one person caused it), `count`, `document` or `project` or `template` (id, title), `excerpt` (comments only, plain text, cut by the server), `createdAt`, `action` (a key and a link).

- Built from the proposal and folder-publication listings, comment threads, locks, project applications, the inbox's `template-published` and design events, the starter-content state and the orphaned-folder listing.
- Grouping is by cause key, on the server. The six `template-published` inbox entries of one release are one row with `count: 6`.
- Order: rows that name a person first (mentions, replies, review and takeover requests), newest first; then the rest.
- Dismissing is offered only for `template-update` and `design-major`, and is stored with the inbox entries they come from.
- MCP: `inbox`, verb `needs`.

## 4. Since (DG-488)

`GET /api/v1/me/since?limit=` (default 5, most 20) and `POST /api/v1/me/home/seen`.

What changed around the person since their last visit to Home. Not actionable; the inbox keeps the full log.

- Kinds: a folder or document shared with the person; changes in a folder shared with them, **grouped per folder and person** with a count; a stage move or release of a project they follow; a new publication of a document they watch; a product update of this deployment (the release notes).
- Fields: `kind`, `actor`, `target` (id, title, link), `count`, `at`, `since` (the mark the answer was cut at).
- **The mark.** One timestamp per person, kept on the server (new store: one column or row). The read returns entries newer than the mark. Home sends `seen` once the slot has been on screen for five seconds; the server then moves the mark to the time of that request. The rows already on screen stay until the page is left.
- With nothing newer than the mark the answer is empty and carries `since`, so the page can say "Nothing changed since" with the date.
- MCP: `inbox`, verb `since`. The MCP read never moves the mark.

## 5. Featured and the Home announcement (DG-494)

- `GET /api/v1/home/featured` returns up to two publications in the listing's own item shape. `PUT /api/v1/admin/home/featured` sets the ordered list (administrators; everyone else 404). An entry whose publication is withdrawn or leaves Public is dropped by the read.
- New in Public is the existing library listing, newest first, limited to four, with the featured publications first and not repeated.
- An announcement (DG-312) gains "show on Home until" with a date. `GET /api/v1/home/announcement` returns the one current announcement or none: `id`, `text` (plain, one sentence, cut by the server), `link`. `POST /api/v1/home/announcement/{id}/dismiss` hides it for that person (new store: per person and announcement).
- MCP: administrators set and clear featured publications on the administration facade; reading them is part of the listing verbs. Announcements have no MCP tools today (platform contract, announcement emails), and the Home flag keeps to that.
- Showing an announcement on Home needs no email. On a server with email off the editor still offers it.

## 6. Pins (DG-493)

`GET /api/v1/me/pins`, `PUT /api/v1/me/pins` (the whole ordered list).

- A pin is a folder or a document: `type`, `id`. At most eight. The answer adds `title`, `kind`, `place`, `owner`.
- New store, per person. A pin whose target the person can no longer read, or that is in Trash, is left out of the answer and removed at the next write. A restored target does not come back by itself.
- MCP: verbs to read and set pins on the facade that holds the person's own settings.

## 7. Setup facts (DG-491)

`GET /api/v1/me/setup`, `POST /api/v1/me/setup/hide`.

- `signedIn` (always true), `hasKey` (the person has an unrevoked personal API key), `ownsAsset` (owns at least one document outside Trash), `follows` (follows a project, or watches a document or product), `hidden`.
- All four facts are derived at read time. Only `hidden` is stored (new store: one flag per person).
- The same answer carries the two facts the person-state rule needs (`ownsAsset`, and whether the recent read is empty is the browser's to combine).

## 8. Published work (DG-495)

`GET /api/v1/me/published?limit=` (default 3, most 10).

- The person's publications ordered by views in the last 30 days: `documentId`, `title`, `kind`, `views30d` (people, the statistics rules: own views excluded), `mcpReads30d`, `openComments`, `usedIn` (assets whose latest publication references it).
- Built from the statistics rollup, the comment threads and the used-in index. No new store.
- A person with no publication gets an empty list and the block is not drawn.

## 9. What this draft has and has not checked

Checked in the repository on 2026-11-30: the `asset_views` table and its channels, `revisions.revision_kind` with the value `mcp`, the browser client's method list (inbox, proposals, document watch, project follow, changed-since-visit, document views, library listing, starter content, orphaned folders, announcements, API keys), the readers of `recent.ts`, and the MCP facades `inbox`, `activity`, `find` and `people`.

Not checked: the services behind those routes, their indexes and cost, whether comment threads record the fields the `mention` and `reply` rules need, how locks record a takeover request, and whether following a product exists. Each item's first step settles its part.

# Citations

- `server/managed/migrations/041-asset-views.sql`, `server/managed/migrations/042-revision-kind-digest.sql`.
- `src/managed/client.ts`, `src/managed/recent.ts`, `src/managed/inbox.ts`, `src/managed/starter-content.tsx`, `src/stats/stats-client.ts`, `src/settings/announcements-client.ts`.
- `docs/managed-platform-contract.md`; `docs/managed-mcp.md` ("Tools", "Facade convention").
- Hosted deployment, the inbox and the library listing, as read on 2026-11-30.
- [Concept](./2026-11-30-home-concept.md); [build specification](./2026-11-30-home-build-spec.md).
