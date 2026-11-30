---
type: "Roadmap Item"
title: "Home reads: recent work kept on the server"
description: "One read returns what a person or their assistant worked on and opened last, from the views and revisions the server already records, on any device, with an MCP tool for the same answer; the browser-only recent list is retired."
tags: ["roadmap", "DG-487"]
timestamp: "2026-11-30T23:08:06Z"
status: "done"
mcp: "in-item"
release: "unscheduled"
---

# Home reads: recent work kept on the server

## Goal

One read returns what a person or their assistant worked on and opened last, from the views and revisions the server already records, on any device, with an MCP tool for the same answer; the browser-only recent list is retired.

## Why it matters

Home's recent list lives in one browser's storage, capped at 12: a new laptop shows nothing, and an asset an assistant created through MCP never appears until it is opened by hand.

## Milestones

- [x] The read of contract section 2 answers from asset views and revisions, filtered to what the person may still read
- [x] Assistant edits are marked, with whether the person has seen them since
- [x] The MCP verb returns the same answer and is documented
- [x] Home, the command palette and every other reader of the browser list use the read; the list and its storage name are removed

## Linked research

- [RS-39](/Research/RS-39-home-page/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run. Browser checks are named walk steps at the end, not after every step.

1. **Read first, in this order.** The [draft contract](../../../Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md) sections 1, 2 and 9; `docs/managed-platform-contract.md` on asset views (DG-205), personal activity (DG-217) and changed-since-visit (DG-379); `server/managed/migrations/041-asset-views.sql` and `042-revision-kind-digest.sql`; the services that write and read views and revisions (find them from the routes `POST /documents/{id}/visit` and `GET /me/activity`); `src/managed/recent.ts` and its readers (`grep -rl 'managed/recent\|"./recent"' src`); `docs/managed-mcp.md`, "Tools" and "Facade convention".
2. **Confirm the contract.** Correct draft section 2 where the services disagree (how a key's revisions name the person, what `own` means for the person's own history, the cursor). Write the confirmed section into `docs/managed-platform-contract.md`. Decide the index the newest-per-person read needs and add it as one additive migration if `asset_views_dedup` does not serve it; state the query plan in the item's finding.
3. **Service and route.** `GET /api/v1/me/recent` with `limit`, `kind`, `by`, `cursor`. One row per document, the newer of the person's last view and the last revision they or their keys saved. Permission at read time with the listing's policy. DB suite, new or extended and named in READY: own views and edits appear; another person's do not; a row disappears when access ends and returns when it is given back; a view with an `embed:` source does not count; `kind` and `by=assistant` filter; the limit holds.
4. **Flags.** `lastAction`, `unseen`, `unpublishedChanges`, `changedSinceVisit` as the contract defines them, each with a DB test that fails without the rule.
5. **MCP.** The verb on the `activity` facade (default name `recent`) with the same answer and limits; its row in `docs/managed-mcp.md`; the skill reference; the contract version bump the working agreement asks for.
6. **Client.** `listRecent` on the managed client with its guard; one store that replaces `useRecentManaged`. Move every reader found in step 1 to it or give it what it needs another way (the rename and delete effects no longer patch a local list; they invalidate the read). Today's "Recently opened" band keeps its look and reads the new source. Delete `src/managed/recent.ts` and remove the stored `recent` value at the next sign-in. Unit tests that covered the local list (`scripts/tests/managed-landing.test.mjs` and any other that imports it) move to the new store or are deleted with the code; none is weakened.
7. **End checks.** `pnpm gate`; the DB suites named above; one walk step: the same account in two browser contexts, a document opened in the first appears in the second's Home without a reload of storage, and a revision saved through the MCP endpoint shows as an assistant edit.

## Inputs

- [draft contract](../../../Research/RS-39-home-page/outputs/2026-11-30-contract-home-reads.md) sections 1, 2, 9; [concept](../../../Research/RS-39-home-page/outputs/2026-11-30-home-concept.md) sections 1 and 4.
- `server/managed/migrations/041-asset-views.sql`, `042-revision-kind-digest.sql`; `src/managed/recent.ts`; `src/managed/client.ts`.

## Decisions already taken

- The contract is a draft. Step 2 confirms this item's section against the server and writes the confirmed text into `docs/managed-platform-contract.md` before any code; where the two differ, the platform contract wins.
- No new tracking: the read is built from views and revisions the server already stores.
- Recent is per person across devices; the 12-entry cap goes.
- An embedded view is not a visit.

## Boundaries

- Home's layout does not change in this item; DG-489 rebuilds the page.
- No change to what statistics count.
- Hosted mode only; nothing may work only in the retiring local mode.

## Stop conditions

1. The newest-per-person read cannot meet the route's time budget on the pilot data without a new table: stop and report the plan and the numbers.
2. A revision of kind `mcp` does not record whose key saved it: stop; the assistant mark cannot be built without it.

## Delivery track

[Home: order and how one orchestrator runs it](../../plans/2026-11-30-home-plan.md).
