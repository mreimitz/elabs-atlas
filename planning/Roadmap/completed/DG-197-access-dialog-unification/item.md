---
type: "Roadmap Item"
title: "One Access dialog with Publish and Submit steps"
description: "Folders, diagrams, documents and components share one Access dialog: add people with a role, a people list with a real role select per row and inherited rows marked and locked, owner change inside the dialog, a change summary on Done; Publish to Public and Submit for approval open as steps of the same dialog with a searchable folder picker and the named reviewers."
tags: ["roadmap", "DG-197"]
timestamp: "2026-10-26T15:42:47Z"
status: "done"
---

# One Access dialog with Publish and Submit steps

## Goal

Folders, diagrams, documents and components share one Access dialog: add people with a role, a people list with a real role select per row and inherited rows marked and locked, owner change inside the dialog, a change summary on Done; Publish to Public and Submit for approval open as steps of the same dialog with a searchable folder picker and the named reviewers.

## Why it matters

The folder dialog's role is a chip that hides a select, inherited rows look editable, the item dialog is a read-only paragraph with a focus ring and two Close buttons when changing owner, and Publish to Public is a 25-row radio tree without search ([29], [54], [55], [59], [60]).

## Problem

- Folder Access [29]: the role is a chip-looking button that is really a select, its explanation runs under it at 11 px, list rows have only a chip and a trash icon; Everyone and Administrators rows look editable.
- Diagram Access [59]: a read-only paragraph, owners as plain text, a non-clickable chip that looks clickable, a thick focus ring; Change owner expands inline with its own Cancel next to the dialog's Close [60].
- Submit for approval [54] does not say which revision or who reviews; when the submitter is the owner it self-approves without saying so.
- Publish to Public [55]: 25 radio rows, no search, Figures sub-folders offered as targets.

Code: [access-dialog.tsx](../../../../src/managed/access-dialog.tsx), [access-model.ts](../../../../src/managed/access-model.ts), [access-people.tsx](../../../../src/managed/access-people.tsx), [share-dialog.tsx](../../../../src/managed/share-dialog.tsx), [publish-to-public.tsx](../../../../src/managed/publish-to-public.tsx), [proposals.tsx](../../../../src/managed/proposals.tsx), [folder-picker.tsx](../../../../src/home/folder-picker.tsx).

[DG-134](../DG-134-access-dialog-public-co-owners/item.md) (completed) delivered one Access dialog for Public and co-owners; [DG-56](../DG-56-sharing-permissions-ui/item.md) keeps the open folder-access proof and owner-name reads. This item changes the dialog's layout and adds the steps; permissions stay enforced on the server as today.

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- The same dialog component opens for a folder, a diagram and a document (Node test on the component used by each entry point).
- Each person row has a role select listing Reader, Contributor and Co-owner with a one-line explanation per option.
- Inherited rows show their source and cannot be edited; Manage opens the folder's dialog.
- Adding a contributor and pressing Done shows "+1 contributor" and the server's access list then includes the person; Cancel writes nothing.
- While changing owner exactly one Cancel and no Close are visible.
- Publish to Public: typing part of a folder name filters the picker; the default selection is the mirror of the source folder.
- Submit for approval names the revision and the reviewers; as an owner the primary button reads Publish now.
- On an item that has a Public copy, General access names the Public folder; on one that has none, it offers Publish to Public… only to people allowed to propose.

## Milestones

- [x] Dialog body shared by folder and item: add row (person search, role select, Add), people list with role select per row, inherited rows greyed with their source and a Manage link, owner marked.
- [x] Change owner inside the same dialog without a second Cancel or Close ([60]); remove or demote confirms inline on the row.
- [x] General access section: "Only people listed above" with Publish to Public…, or "Everyone signed in, via Public" with the Public location once published.
- [x] Done applies with a one-line change summary; nothing is written before Done.
- [x] Publish to Public step: the shared folder picker with search and the suggested mirror folder; What changed note; reviewers named.
- [x] Submit for approval step: shows the revision proposed and the reviewers; when the person can approve their own change, says so and labels the button Publish now.
- [x] Hosted browser proof steps for adding a contributor, changing a role, the inherited row being locked, and publishing to a searched folder.

## Files to touch

- [access-dialog.tsx](../../../../src/managed/access-dialog.tsx)
- [access-people.tsx](../../../../src/managed/access-people.tsx)
- [access-model.ts](../../../../src/managed/access-model.ts)
- [share-dialog.tsx](../../../../src/managed/share-dialog.tsx)
- [publish-to-public.tsx](../../../../src/managed/publish-to-public.tsx)
- [folder-picker.tsx](../../../../src/home/folder-picker.tsx)

If naming reviewers or the proposed revision needs data the client does not have, the read is added under `server/managed/` with its permission check, and the contract in `docs/managed-platform-contract.md` is updated.

## Dependencies

[DG-188](../DG-188-dialog-shell-workspace-dialogs/item.md) (dialog shell); [DG-187](../DG-187-shared-item-folder-menus/item.md) (Share group entries open the steps).

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.
- Server tests for any new read, including a permission-denied case.

## Out of scope

Link sharing or anonymous access (PRODUCT.md does not allow them); groups beyond the existing roles; pending invitations in the share list (the Users item owns invitations).

## Decisions needed

- Decided 2026-10-24 by the owner: General access points to Public: it says who can see the item now (only the people listed, or everyone signed in via Public with the Public location) and offers Publish to Public… where the person may.
- Decided 2026-10-24 by the owner: Changing the owner happens inside the Access dialog, with one Cancel and one Done.

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
