---
type: "Research Output"
title: "Governed reuse, first release: a contract draft in six slices"
description: "A draft of the first-release contract for the moments concept and the Lineage modal, cut into six slices that each show in Atlas on their own. For every slice: what a person gets, where it sits on today's screens, what it builds on in the code, what the server and MCP answer, who may do it, acceptance criteria and the narrow checks. Starts with facts read from the real schema (all 180 migrations applied to a local PostgreSQL 16), which settle three points the concept had left unchecked. Comes with two measurement scripts that were run against that schema with synthetic data, and a working prototype of the Lineage modal. A proposal: nothing is allocated, nothing in docs/ is changed."
tags: ["research", "output", "RS-53"]
timestamp: "2027-01-01T19:00:00Z"
status: "review"
---

# Governed reuse, first release: a contract draft in six slices

1 January 2027. PROPOSAL throughout. It turns [Reuse people feel](2027-01-01-reuse-people-feel.md) and the [placement on today's screens](../notes/2027-01-01-reuse-in-the-current-ui.md) into something a coding agent can build with little room to guess. It leans on the [backend design](../notes/2027-01-01-lineage-backend-design.md) and the [performance design](../notes/2027-01-01-lineage-performance-design.md) and says where it departs from them.

Not decided here, because a project rule gives it to the owner: whether any of this goes on the roadmap, and whether slice 1 may start before the DG-647 trial.

## 1. Facts read from the real schema

All 180 migrations of `server/managed/migrations/` were applied to a local PostgreSQL 16 (each in its own transaction, as two of them require), and the tables were read. FACT for every row.

| # | Fact | Where | What it settles |
| --- | --- | --- | --- |
| F1 | A view records where it happened: `asset_views.source` is `viewer`, `presentation`, `review` or `embed:<asset id>`; `channel` is `user` or `mcp` | check constraint on `asset_views` | "Since you last showed it" can be read: the person's latest `presentation` view. "Shown 9 times as a part" can be read: `embed:` views. Both were "not checked" in the concept |
| F2 | A version records how it was made: `revisions.revision_kind` is `edit`, `autosave`, `restore`, `import` or `mcp` | check constraint on `revisions` | The reuse rate can be split into people and assistants |
| F3 | A publication can carry a version that lives in another asset: `publications.revision_document_id` beside `document_id` | columns of `publications` | The edge identity question of the backend design (N2) can be counted; measurement 1 does |
| F4 | An edge is one row per source, role, target and source object; it carries a target scope (`board`, `frame`, `object`, `layout`, `step`, `area`, `rect`, `scene`, `part`) but no version of the target and no start time | `reference_edges` and its constraints | Part-level lineage exists for some kinds; "used since" and "shows version 3" need new columns (backend design 3.1) |
| F5 | Edges exist for these target kinds: diagram, doc, image, project, story, product, whiteboard, chart, catalog entry, story template, theme, document design | kind check on `reference_edges` | Designs and templates must be left out of "reuse" counts, or every asset reuses something |
| F6 | Search keeps, per asset and per version, a folded title (`title_text`) and its parts with a label each (`document_search_parts.label`, `part_type`) | `document_search_text`, `document_search_parts` | "This already exists" can match on title and on part labels with what is indexed today |
| F7 | There is a trigram index on the whole search text, none on the title alone | indexes of `document_search_text` | A title lookup scans the published rows. Measurement 2 times it |
| F8 | A copy knows its origin (`copy_origins`), but nothing is indexed from the origin's side | indexes of `copy_origins` | "Use the original" works per copy; "3 copies" of an origin needs an index |
| F9 | An inbox entry can already name a part: `notification_entries.part_document_id`, with `event` | columns of `notification_entries` | Requests, the weekly note and "parts changed" fit the existing row |
| F10 | An asset has one owner (`documents.owner_id`), a publication has an author and an approver | columns | "The owner stays the author" has both people on record |

## 2. Rules for the whole release

1. **One switch per installation.** Off: Atlas is as today. On: all finished slices show. "Used in" stays reachable until the switch has been on for one release.
2. **Nothing names what the caller may not open.** Counts follow decision 1 of the lineage concept: true totals for owners and publishers, a rounded figure for readers.
3. **A count that was stopped says so** (`atLeast`), and no answer may read as "nothing exists" when it timed out.
4. **Every slice reaches MCP in the same item** (project rule): the tool or verb, its row in `docs/managed-mcp.md`, the skill reference, the contract version.
5. **People are offered; assistants are asked once.** Nothing in this release blocks a person.
6. **Whatever reaches other people can be taken back**, and says so.
7. **Words:** Lineage, follows, held, keeps a fixed copy, Confirm, Hold, Let go, Ask, Use in. Standing: Draft, Published, Confirmed, Needs review.
8. **Checks stay narrow:** per slice the unit files it touches, one database suite and one walk step. The full walk once, when the last slice lands.

## 3. The slices

What each slice can be built from, component by component, and the house rules for controls: [existing components inventory](../notes/2027-01-01-existing-components-inventory.md). Of 63 needs, 33 exist and fit, 24 exist and need extending, 6 are new.

### Slice 1. The mark, the Lineage modal and the list (read only)

| | |
| --- | --- |
| A person gets | On every asset: how much it is built from and how much builds on it; one press opens a large modal to walk it in both directions; the Details panel lists the same |
| On today's screens | The asset bar (`src/shell/asset-bar.tsx`, slot `tools`); a modal of the Explorer's size (`src/shell/dialog-shell.tsx`, as `src/explorer/`); the Details panel tab that is "Used in" today (`src/managed/details-panel.tsx`, `used-in-panel.tsx`); More › Lineage |
| Builds on | `reference_edges` and `used-in-services.mjs` (uses), the pin rows (parts), `copy_origins`, the existing access check per item |
| Server | `GET /api/v1/documents/{id}/lineage/summary`; `GET /api/v1/lineage/summaries?ids=` (1 to 100); `GET /api/v1/documents/{id}/lineage?side=parts|uses&limit=8&cursor=&among=` answering nodes with, for each, what is still behind both ends |
| MCP | Facade `lineage`, verbs `summary`, `upstream`, `downstream` (backend design 5.1) |
| New data | None required. Counts are taken at read with a cap and `atLeast`; the counter table of the backend design waits for its spike |
| Link state it may claim | "follows", "keeps a fixed copy" and "a newer version exists", from the kind and the pins. No holds yet |
| Who | Anyone who may read the asset; each neighbour is checked for the caller |

Acceptance:

1. The mark shows on every asset view and opens the modal by click and by the key L.
2. The modal opens from the mark, More, the Details list and a source line; Esc returns focus to where the person was.
3. Opened from Search, the Explorer or the Publish dialog, it takes that modal's place and returns to it.
4. Each end of a card shows what is still behind it; zero is a tick.
5. Opening an end adds at most eight cards and moves no card already shown; the map holds 60.
6. No asset appears twice; every reference between two shown assets is drawn.
7. Map and List show the same assets; everything works by keyboard.
8. The view has its own address; refresh and Back work.
9. An asset the caller may not open appears only in a number.
10. One opening is one request.

Target: [asset-lineage-modal.html](prototype/asset-lineage-modal.html). Before starting: measurement 1, for the edge identity count.

### Slice 2. "Already in Atlas", search by trust, and the one question to assistants

| | |
| --- | --- |
| A person gets | While typing a name in New asset: up to three assets that exist, best kept first, with Use it, Start from it, Ask the owner. Search and the reference picker rank the same way |
| An assistant gets | On create, once: what exists, and the call that uses it. It uses it, or repeats its call with what it looked at and why that does not fit |
| On today's screens | `src/home/create-dialog.tsx` (the preview pane above Name; "Start from" exists); `src/shell/search-modal/`; `src/managed/reference-picker/` |
| Builds on | F6 (titles and part labels are indexed); `server/managed/search-query.mjs` (ranking: `RECENCY_GAIN`, `PUBLISHED_GAIN`); the acknowledgements the create tools already take |
| Server | `GET /api/v1/similar?title=&kind=&labels=` answering at most three `{asset, owner, standing, usedIn, foundBy}`; the create routes take `acknowledgeSimilar: {lookedAt, reason}`; for a call with an API key and a strong match and no acknowledgement: `409 similar-exists` with the candidates and, for each, the call that places it |
| MCP | The same on `diagram_create`, `document_create`, the story and whiteboard creates; a `guide` rule "look first" for every kind |
| New data | One table of passed offers: the new asset, the candidates, the reason, who and through which key. It feeds the owner's requests in slice 5 |
| Who | Candidates only from what the caller, or the person behind the key, may open |

Acceptance:

1. A person can always create; no dialog step is added.
2. Candidates appear within 300 ms of a pause in typing and never show an asset the person may not open.
3. Each candidate says why it was found (the words, or "4 shared headings"). The word "identical" is never used.
4. An assistant is asked at most once per new asset; the answer contains a call it can send as is.
5. A reason is stored and can be read by the owner of the candidate.
6. Create gets at most 30 ms slower at p95 (target; measurement 2 gives the first figure).
7. Search rows show standing and use; a copy is listed under its origin.

Before starting: measurement 2. Rule for its result: if fewer than eight of ten pairs in buckets a and b are the same thing by eye, assistants get the offer without the question until the matching is better.

### Slice 3. Standing, Confirm and the source line

| | |
| --- | --- |
| A person gets | A stamp that says more than Draft: Published, Confirmed, Needs review. The owner confirms with one press. Every reused part shows its owner and standing where it is used |
| On today's screens | The header line of an asset ("Draft · Version 0.1" today); search rows; Explorer cards; under each embed (`src/managed/document-embeds-extension.tsx`, story slides); the Details tab of a folder for "Review every … days" |
| Builds on | F10; the folder tree and its owners |
| Server | `trust` verbs `confirm` and its take-back; a review interval on a folder, inherited downward, off until set; standing in every summary and listing |
| MCP | Facade `trust`, verb `confirm`; standing in `find`, `document_list`, `lineage` |
| New data | Confirmations and folder review rules (backend design 3.5). Standing is computed from them by comparing with the clock, never stored as a state |
| Who | Confirm: the owner. The interval: owners of the folder |

Acceptance:

1. An asset whose folder has no interval is never "Needs review".
2. Confirm is one press wherever the stamp is the owner's, and says when the next review is due.
3. Publishing counts as confirming only when the owner wrote or approved it (decision 4).
4. The source line shows under every reused part in documents, stories and boards, in reading and editing.
5. Approving no longer changes who owns an asset (the owner's decision). The four open points of that decision are settled in this slice's item: what the approver keeps, existing Public assets, a team as owner, which access rules read the owner.

### Slice 4. "Changed since you last showed it", a hold, and one readiness line

| | |
| --- | --- |
| A person gets | On a story they present: what changed in its parts since their last presentation, with a before and after; Hold all for today; at Play, one line on what is confirmed |
| On today's screens | The story's asset bar, where "3 embeds changed since this revision pinned them" and Update pins are today (`src/managed/stale-pins.ts`); Play; story readiness (`src/managed/story-readiness-model.ts`, `server/managed/story-readiness.mjs`); Home "Needs you" and "Since your last visit" |
| Builds on | F1 (the person's last `presentation` view); the pins; Compare |
| Server | `GET /api/v1/documents/{id}/parts-changed?since=last-presentation|last-visit`; `trust` verbs `hold` and `release` with an optional `until`; readiness gains the class "needs review" |
| MCP | `lineage` verb `changes`; `trust` verbs `hold`, `release` |
| New data | Holds (backend design 3.4), with an end time |
| Who | Hold and let go: editors of the using asset |

Acceptance:

1. The note counts from the person's own last presentation, or their last visit if they never presented.
2. "Hold all for today" ends by itself at the end of the day and says so; the note then returns.
3. A held part is drawn as held in the modal and the list, with its version.
4. Play is never blocked; the readiness line names the part that needs review and offers Ask.
5. For the kinds that follow, the pins notice and Update pins no longer show.

Before starting: the spike on holds in the real transactions (backend design S5) and a written answer on how a pinned publication meets "follows, with a hold" (S3). This is the slice with the most unknowns.

### Slice 5. The reach line, the receipt, requests and the weekly note

| | |
| --- | --- |
| A person gets | Before publishing: what the version reaches. After: where it went. Once a week: who built on their work, how often it was shown, who asked for something, what is due |
| On today's screens | The Publish dialog above "What changed" (`src/managed/publish-step.ts`); Home "Your published work" (`src/managed/home/published-slot.tsx`), which already says "used in 5 assets"; the Inbox (`src/managed/inbox-button.tsx`); "Needs you" |
| Builds on | F1, F9; the change notices; the daily jobs (`server/managed/daily-jobs.mjs`); comments and assigning |
| Server | `lineage` verb `impact` for a draft about to be published; the reach stored with the publication; `lineage` verb `journey`; a request is a comment on the asset assigned to its owner with a kind; the weekly note is an inbox entry written by a daily job on the person's day, only when something happened |
| MCP | `lineage` `impact`, `journey`; `trust` `ask-owner`; the inbox kinds |
| New data | The change record with a reach snapshot (backend design 3.7); a start time on an edge (3.1) for "new uses this week" |
| Who | The reach: whoever may publish. The note: the owner only; there is no ranking |

Acceptance:

1. The reach line is a report in this release; it never blocks (decision 5).
2. The receipt claims only: follows, holds, keeps a fixed copy.
3. Whoever asked is told when the owner publishes.
4. The weekly note can be turned off and is not written in a week without news.
5. A passed offer from slice 2 appears as a request, with the same reason counted once.

### Slice 6. The reuse rate

| | |
| --- | --- |
| Whoever runs the installation gets | The share of assets made in a month that build on at least one existing part, for people and for assistants, per installation and folder; with the three guard figures of the concept |
| On today's screens | The statistics page the Home slot links to |
| Builds on | F2, F5; the query of measurement 1, which already computes it |
| Server | A daily job stores the figures; `GET /api/v1/lineage/figures?folder=` |
| MCP | `lineage` verb `figures` |

Acceptance: the figure equals the count of measurement 1 for the same day; designs and templates are not counted as reuse; a folder a person may not open is not in their figure.

## 4. Order

| Step | What | Waits for |
| --- | --- | --- |
| 0 | Measurements 1 and 2 on the hosted installation | Someone with read access to its database |
| 1 | Slice 1 | Measurement 1 (edge identity) |
| 2 | Slice 2 | Measurement 2 (matching) |
| 3 | Slice 3 | The four ownership points |
| 4 | Slice 6 | Slice 1 |
| 5 | Slice 5 | Slices 2 and 3 |
| 6 | Slice 4 | The two spikes; slices 1 and 3 |

Slices 1, 2 and 6 only read what exists or add a table of their own. Slices 3, 4 and 5 change how references and ownership behave and are the ones the DG-647 trial protects.

## 5. Not in this release

The filter tree and paths to matches; the reach check as a gate; Replace; diagrams and tables that follow; live travel on other people's screens; the list of near-identical assets; a person's own saved views; the phone drill-down.

## 6. The two measurements

Files: [lineage-baseline.sql](spikes/lineage-baseline.sql) and [match-existing.sql](spikes/match-existing.sql). Both are read-only, create nothing (not even a temporary table) and end with a rollback.

| | Measurement 1 | Measurement 2 |
| --- | --- | --- |
| Answers | How thin and how deep is the graph; how much crosses owners; today's reuse rate, people and assistants; copies; assets with the same title; the edge identity count; presentations and embed views | For up to 500 assets of the last 90 days: was there a close published match, and was it referenced, copied or built beside; forty pairs to judge by eye; what one lookup costs |
| Gives back | One JSON value of counts. No id, title or name | Two result sets of counts and timings that can be shared; one with titles that stays inside the installation |
| Tested | On the schema of all 180 migrations, empty and with 300 synthetic assets, PostgreSQL 16: runs, and the figures match what was seeded | The same: runs; found the seeded look-alikes and the seeded references |
| Not tested | On real data, on the hosted PostgreSQL version, as the read-only role of the installation | The same. Its lookup scans titles (F7); on a large installation it may need the time limit raised |

## 7. The prototype

[asset-lineage-modal.html](prototype/asset-lineage-modal.html): the target for slice 1, with the actions of slices 3 and 4 working on sample data (Confirm, Hold at a version, Let go, Hold all for today, Ask, Use in, copy a link), a list view, the source line and the Details list as ways in, and the key L. Tested in Chrome on 1 January 2027: every action and its undo, Esc in three steps, focus kept inside and returned on close, the address, four widths in three themes; no console error. Not in it: Compare, Publish, Watch, Take back, Replace (the second prototype has the last four), Open in a tab. Not tested: a screen reader, other browsers, touch.

## 8. Limits

- The routes and verbs are proposals that follow the backend design's names; no route exists.
- The local database was PostgreSQL 16 with the migrations applied by hand; the table that records migrations was created by me, so nothing here depends on it.
- No latency figure was measured on real data. The 300 ms and 30 ms figures are targets.
- No slice has been reviewed by a second person or agent.

# Citations

- This topic: [Reuse people feel](2027-01-01-reuse-people-feel.md), [lineage concept](2027-01-01-lineage-concept.md), [reuse in the current UI](../notes/2027-01-01-reuse-in-the-current-ui.md), [explorer note](../notes/2027-01-01-lineage-explorer-design.md), [backend design](../notes/2027-01-01-lineage-backend-design.md) (3.1, 3.4, 3.5, 3.7, 5.1, 5.2, spikes S1, S3, S5), [performance design](../notes/2027-01-01-lineage-performance-design.md) (1.3, the query that measurement 1 extends).
- Schema: `server/managed/migrations/` 001 to 180, read after applying them; the constraints of `asset_views`, `revisions`, `reference_edges`, `documents`; the indexes of `document_search_text` and `copy_origins`.
- Code on main: `server/managed/used-in-services.mjs`, `search-query.mjs`, `story-readiness.mjs`, `daily-jobs.mjs`, `view-services.mjs`, `notification-services.mjs`; `src/shell/asset-bar.tsx`, `src/shell/dialog-shell.tsx`, `src/home/create-dialog.tsx`, `src/managed/details-panel.tsx`, `src/managed/stale-pins.ts`, `src/managed/publish-step.ts`, `src/managed/home/published-slot.tsx`.
- Files of this output: `planning/Research/RS-53-governed-reuse-trust-reuse/outputs/spikes/` and `outputs/prototype/asset-lineage-modal.html`.
