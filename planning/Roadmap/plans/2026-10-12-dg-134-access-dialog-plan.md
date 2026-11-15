---
type: "Roadmap"
title: "DG-134 one access dialog and Public co-owners — implementation plan"
description: "Task-by-task build plan for DG-134: the browser offers a Public folder's management to its co-owners, and one fixed-size Access dialog replaces the Access and Share dialogs everywhere, with name search, roles, remove and the existing save confirmations."
tags: ["roadmap", "plan"]
timestamp: "2026-10-12T06:31:36Z"
status: "active"
---

# DG-134 One Access Dialog and Public Co-owners Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The owner asked for this plan to be written and built in one session (2026-10-12); it is executed natively by the session that wrote it.

**Goal:** Every Access… and Share… entry opens one fixed-size dialog in which the people who manage a folder search for colleagues, add them, change their role and remove them; inside Public the managers are the administrators and the folder's own co-owners, and a co-owner gets the folder actions there that an administrator gets.

**Architecture:** The server rule is already in place (milestone 1, commit `c696aec5`: a person's co-owner grant on an ordinary Public folder ranks them folder-owner for it and everything below; only person co-owner grants may be set below the Public root). The browser gains two pure helpers (`coOwnsPublicFolder` in `library-collections.ts`, `managesFolder` in `session.ts`) that decide who manages a folder, a pure row model (`access-model.ts`) for the people list, and one dialog (`access-dialog.tsx` shell and load/save, `access-people.tsx` add row and rows) that replaces `ShareFolderDialog`. The sidebar resolves the actions of each Public folder through a new `FolderActions.within` hook, so a co-owner's folder and its subtree get the administrator's action set.

**Tech Stack:** TypeScript, React 19, `@elabs-ai/components-ui` (`Dialog`, `DialogBody`, `Input`, `Select`, `Badge`, `Button`, `Checkbox`, `Alert`, `StatePanel`, `Text`), Node's test runner with Vite `runnerImport`, Playwright in the hosted browser proof.

**Spec:** [DG-134](/Roadmap/completed/DG-134-access-dialog-public-co-owners/item.md) (owner decisions 2026-10-12). Builds on `c696aec5` on branch `wp/access-dialog`.

## Global Constraints

- Work in the worktree `.claude/worktrees/access-dialog` on branch `wp/access-dialog`. Nothing outside this repository changes.
- Server unchanged except MCP tool descriptions (copy only). The policy of `c696aec5` is the authority; the browser only decides what to offer.
- One component per screen: one `AccessDialog` serves folder and diagram targets, in Personal, Shared and Public. `ShareFolderDialog` is removed. Nothing else in the UI changes look or behaviour.
- Fixed size: `DialogContent` `h-[600px] max-w-[640px]` with the library's own `max-h-[calc(100dvh-2rem)]` cap; header, add row and footer never move; only the people list scrolls; search results open in a panel over the list.
- Inside Public only the Co-owner role is offered and saved; the Public root and the five fixed folders stay read-only for everyone in the browser (administrators manage them by role, nobody edits their people).
- User-visible strings come from `ACCESS_LABELS`, `SHARE_LABELS`, `ROLE_LABELS` and `OWNER_LABELS`; new strings are added to `ACCESS_LABELS` only.
- The save keeps every existing safeguard: at least one co-owner, the confirmation before leaving ownership or changing the restricted setting, the `If-Match` ETag, the stale-change Reload, the "Sharing saved" toast and the sharing email to every person added (DG-133).
- Exports other code and tests use stay: `loadSharing`, `saveSharing`, `grantsInput`, `shareErrorMessage`, `SEARCH_*`, `searchText`, `searchRefusal`, `searchColleagues`, `useColleagueSearch`, `colleagueStatus`, `ColleagueResults`, `SHARE_LABELS`, `ROLE_LABELS` (share-dialog.tsx); `AccessTarget`, `ACCESS_LABELS`, `OWNER_LABELS`, `ownerChangeRefusal`, `canChangeOwner`, `OwnerState`, `changeDocumentOwner`, `AccessLoad`, `AccessBody`, `ChangeOwner` (access-dialog.tsx).
- Unit test: `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/<file>`. Full gate: `pnpm check` and `pnpm format:check`; DB suite `node scripts/test-managed-db.mjs --areas-only` (needs `node scripts/build-managed-engine.mjs` once per worktree); `pnpm planning:check`.
- The hosted browser proof (`node scripts/tests/managed-e2e-browser.mjs`) takes about 12 minutes: run it in the background and post a status line every few minutes.
- Commit after each task; stage paths explicitly; never bare `git stash`; each commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push, deploy or release.

## Review Focus

1. A co-owner of a Public folder opens Access… on a sibling Public folder: the dialog is read-only and Save is absent — pinned in Task 4 (render) and Task 6 (browser).
2. A Public folder still carries an older reader, contributor or group grant: the row says it has no effect there, and Save drops it instead of being refused — pinned in Task 3.
3. The search returns 20 people while the list holds 30: the dialog's outer box keeps its size and only the list scrolls — pinned in Task 6 (bounding box before and after).
4. An administrator who is also a listed co-owner removes their own co-owner row in Public: no "you can no longer manage this folder" warning, because the role still manages it — pinned in Task 3.
5. Escape while the results panel is open closes the panel, not the dialog; a second Escape closes the dialog — pinned in Task 6.

## File map

| File | Responsibility | Task |
|---|---|---|
| `src/managed/library-collections.ts` | `coOwnsPublicFolder`; `sharingOffered(folder)` (fixed folders only) | 1 |
| `src/managed/session.ts` | `managesFolder(session, folder, folders)` | 1 |
| `scripts/tests/managed-library-collections.test.mjs` | Helper tests | 1 |
| `src/managed/navigation.tsx` | `FolderActions.within`; Public actions per folder; Share… opens Access | 2, 4 |
| `src/managed/folder-tile-menu.tsx` | Tile menu uses `managesFolder`; Share and Access open the one dialog | 2, 4 |
| `scripts/tests/managed-ui-render.test.mjs`, `managed-folder-access-ui.test.mjs` | Menus for a Public co-owner | 2 |
| `src/managed/access-model.ts` (new) | Pure row model: rows from grants, inert rows in Public, rows to save, roles offered, leaving check | 3 |
| `scripts/tests/managed-access-model.test.mjs` (new) | Row model tests | 3 |
| `src/managed/access-people.tsx` (new) | Add row (search, role, results panel, by-ID fallback, Everyone) and person rows | 4 |
| `src/managed/access-dialog.tsx` | One dialog: load, title, layout, save | 4 |
| `src/managed/share-dialog.tsx` | Helpers only; `ShareFolderDialog`, `GrantRow`, `AddPeople`, `AddById` move or go | 4 |
| `src/managed/document-view.tsx` | Both Access entries open the one dialog | 4 |
| `src/managed/publish-to-public.tsx`, `server/managed/mcp/tools.mjs` | Copy: co-owners review and manage too | 5 |
| `scripts/tests/managed-e2e-browser.mjs` | Updated selectors and the co-owner walk | 6 |
| `scripts/tests/settings-browser.mjs` | Updated Share selectors (mocked browser test, not in CI) | 6 |
| `docs/managed-policy.md`, `docs/managed-platform-contract.md`, DG-56 and DG-134 items | Rules, contract and amendment | 7 |

---

### Task 1: Who manages a folder

**Files:**
- Modify: `src/managed/library-collections.ts:116-138`
- Modify: `src/managed/session.ts:38-45`
- Test: `scripts/tests/managed-library-collections.test.mjs`

**Interfaces:**
- Produces: `coOwnsPublicFolder(subjectId: string | null, folderId: string, folders: readonly Pick<ManagedFolder, "id" | "parentId" | "slot" | "ownerIds">[]): boolean` — true when the walk from the folder up to the Public root passes an ordinary (slotless) folder whose `ownerIds` list the subject; false outside Public, for slot folders' owners and when the walk breaks before the root.
- Produces: `sharingOffered(folder: Pick<ManagedFolder, "slot">): boolean` — `folder.slot === undefined`.
- Produces: `managesFolder(session, folder, folders): boolean` — outside Public `ownsFolder`; inside Public `isAdministratorSession(session) || coOwnsPublicFolder(session.subject.id, folder.id, folders)`.

- [ ] **Step 1: Failing tests** in `managed-library-collections.test.mjs`: give the fixture an `ownerIds` field (`folder(id, name, parentId, slot, ownerIds = [])`), add `folder("pd1", "Team", "pd", undefined, ["carol"])` and `folder("pd2", "Deeper", "pd1")` and `folder("pd3", "Sibling", "pd")`, and assert:

```js
test("a person co-owns a Public folder through an ordinary folder at or above it", () => {
  assert.equal(coOwnsPublicFolder("carol", "pd1", areas), true);
  assert.equal(coOwnsPublicFolder("carol", "pd2", areas), true);
  assert.equal(coOwnsPublicFolder("carol", "pd3", areas), false);
  assert.equal(coOwnsPublicFolder("carol", "pd", areas), false);
  assert.equal(coOwnsPublicFolder(null, "pd1", areas), false);
  // The provisioning administrator recorded on a fixed folder counts for nothing.
  const fixedOwner = areas.map((f) => (f.id === "pd" ? { ...f, ownerIds: ["erin"] } : f));
  assert.equal(coOwnsPublicFolder("erin", "pd2", fixedOwner), false);
  // Outside Public an owner is not a Public co-owner.
  assert.equal(coOwnsPublicFolder("carol", "ex", areas.map((f) => (f.id === "ex" ? { ...f, ownerIds: ["carol"] } : f))), false);
});
```

and change the `sharingOffered` test to one argument: `pt1` (ordinary, in Public) becomes `true`; `pt`, `pub`, `md` stay `false`.

- [ ] **Step 2:** run, see the new test fail (`coOwnsPublicFolder` is not a function).
- [ ] **Step 3:** implement both helpers (walk with `byId`, depth cap 64 as `inPublicTree`) and `managesFolder` in `session.ts` (imports `isAdministratorSession` from `../settings/settings-tabs` and the helpers from `./library-collections`).
- [ ] **Step 4:** run, see it pass; update the callers' arguments (`sharingOffered(load.folder)`) so typecheck passes.
- [ ] **Step 5:** commit.

### Task 2: Folder menus for a Public co-owner

**Files:**
- Modify: `src/managed/navigation.tsx` (FolderActions, publicActions, FolderNode)
- Modify: `src/managed/folder-tile-menu.tsx` (`tileMenuItems`)
- Test: `scripts/tests/managed-ui-render.test.mjs`, `scripts/tests/managed-folder-access-ui.test.mjs`

**Interfaces:**
- Consumes: `coOwnsPublicFolder`, `managesFolder` (Task 1).
- Produces: `FolderActions.within?: (folder: ManagedFolder, known: readonly ManagedFolder[]) => FolderActions` — the actions for this folder and its subtree. `FolderNode` uses `own = actions.within?.(folder, known) ?? actions` for `owned`, the menu, drop, drag and `FolderContents`.
- Produces: `tileMenuItems(session, folder, personal, folders)` with `share` offered when `folder.manage` is offered and the folder is outside Public and not fixed, and `owned = managesFolder(session, folder, folders)`.

- [ ] **Step 1: Failing tests.** In `prepareAreas` give `architecture` `ownerIds: [SUBJECT]` in a variant (`prepareAreas({ coOwner: true })`) and add a sibling `folder({ name: "Integration", parentId: publicChildren[0].id })`. Assert for the non-administrator session: `menuOf(html, "Architecture") === "new-diagram import-yaml new-folder access rename move delete"`, `menuOf(html, "Integration") === "access"`, `menuOf(html, "Templates") === "access"`, Architecture draggable, Integration not. In `managed-folder-access-ui.test.mjs` assert `tileMenuItems(s, coOwned, false, known)` equals `["new-folder", "access", "rename", "move", "delete"]` and the sibling `["access"]`; the administrator's lists stay as they are.
- [ ] **Step 2:** run, see them fail (Architecture reads `access`).
- [ ] **Step 3:** implement `within` (reader actions return the owned Public set when `coOwnsPublicFolder(session.subject.id, folder.id, known)`), and `tileMenuItems` with `managesFolder`.
- [ ] **Step 4:** run both files; all pass, including the unchanged administrator and reader assertions.
- [ ] **Step 5:** commit.

### Task 3: The people list as data

**Files:**
- Create: `src/managed/access-model.ts`
- Test: `scripts/tests/managed-access-model.test.mjs`

**Interfaces:**
- Consumes: `Grant`, `FolderRole`, `EVERYONE_SIGNED_IN` (`./guards`).
- Produces:
  - `interface AccessRow { key: string; principal: Grant["principal"]; role: FolderRole; saved: boolean; inert: boolean }` — `inert`: inside Public, a grant that is not a person's co-owner grant; it counts for nothing there and the next save drops it.
  - `accessRows(grants: readonly Grant[], inPublic: boolean): AccessRow[]`.
  - `rowsToSave(rows: readonly AccessRow[]): AccessRow[]` — every row that is not inert.
  - `rolesFor(type: Grant["principal"]["type"], inPublic: boolean): FolderRole[]` — inside Public `["folder-owner"]` for a person and `[]` otherwise; outside: everyone `["reader"]`, group `["reader", "contributor"]`, person all three.
  - `addRoles(inPublic: boolean): FolderRole[]` — `["folder-owner"]` inside Public, all three outside.
  - `newRow(principal, role): AccessRow` — `key` `new:${type}:${objectId}`, `saved: false`, `inert: false`.
  - `leavingWarning(leaving: boolean, inPublic: boolean, administrator: boolean): boolean` — an administrator inside Public never leaves management by removing their own row.

- [ ] **Step 1: Failing tests:** a Public folder's grants `[person co-owner, person reader, group reader, everyone reader]` give one live row and three inert rows; `rowsToSave` keeps the co-owner only; `grantsInput("inherited", rowsToSave(rows))` validates against `SetGrants` and lists one owner; outside Public no row is inert; `rolesFor` and `addRoles` as above; `leavingWarning(true, true, true) === false`, `leavingWarning(true, true, false) === true`, `leavingWarning(true, false, true) === true`.
- [ ] **Step 2:** run, see it fail (module missing).
- [ ] **Step 3:** implement.
- [ ] **Step 4:** run, see it pass.
- [ ] **Step 5:** commit.

### Task 4: One fixed-size Access dialog

**Files:**
- Create: `src/managed/access-people.tsx`
- Modify: `src/managed/access-dialog.tsx`, `src/managed/share-dialog.tsx`, `src/managed/navigation.tsx`, `src/managed/folder-tile-menu.tsx`, `src/managed/document-view.tsx`
- Test: `scripts/tests/managed-folder-access-ui.test.mjs`, `scripts/tests/settings-ui.test.mjs`, `scripts/tests/helpers/settings-ui-entry.ts`

**Interfaces:**
- Consumes: Tasks 1-3; `loadSharing`, `saveSharing`, `shareErrorMessage`, `useColleagueSearch`, `colleagueStatus`, `ColleagueResults`, `ownershipChange`, `addedPeople`, `emailAddedPeople`.
- Produces: `AccessDialog({ target, onOpenChange })` (the `onShare` prop is gone); after a save it calls `managedNavActions.refreshAll()` itself. `AccessLoad` `ready` gains `editable: boolean`, `inPublic: boolean`, and the sharing state (`accessMode`, `etag`) when grants were read. `AccessBody` keeps its props and renders the read-only content (document facts, owners line, locked rows in Public, read-only rows) for any `ready` load with `editable: false`.

The dialog, top to bottom (data-slots in brackets):

1. Header: title (a document: "Access to “title”"; a folder that is editable outside Public: "Share “name”"; any other folder: "Access to “name”"), description (document, editable folder or read-only folder sentence).
2. Add row (editable only) [`share-add`]: left column — label "Find a colleague by name", search input [`share-search`], status line reserving two lines [`share-search-status`, `data-state`]; right column — the role select ("Role"), Co-owner only inside Public, and the role hint. The results [`share-search-results`] open in a panel positioned under the search, over the list, at most `min(16rem, 40dvh)` tall and scrolling; each result has Add, or a Has access / Added badge. Escape in the panel closes it and keeps the dialog open (`onEscapeKeyDown` prevents the dialog's close while the panel is open); focus leaving the add row closes it; Add keeps focus in the search.
3. Scrolling body (`DialogBody`): document facts and Change owner (document targets); "People with access"; inside Public two locked rows [`managed-grant-locked`]: Everyone signed in (Reader, from Public) and Administrators (Co-owner, by role); the person rows [`managed-grant`] with name, You / Group / Not saved yet badges, the role select (when more than one role is offered) or a role badge, and Remove; inert rows read "No effect in Public; removed when you save"; outside Public the Restricted folder checkbox [`share-restricted`] and "Add everyone signed in to Atlas (Reader)" [`share-add-everyone`]; "Add by directory ID" [`share-add-by-id`] only when the server has no name search [`share-search-unavailable`].
4. Alerts: confirmation [`share-confirm`] and errors with Reload when stale.
5. Footer: editable — Cancel and Save ("Confirm and save" while confirming); read-only — Close.

- [ ] **Step 1: Failing render tests:** `AccessBody` with a Public ordinary folder load (`inPublic: true`, `editable: false`, grants `[co-owner Bea]`) shows "Everyone signed in", "Administrators" and "Bea Author" with "Co-owner"; with `grants: null` it shows the owners-only sentence. A document target keeps today's sentences (`settings-ui.test.mjs` unchanged and passing).
- [ ] **Step 2:** run, see the Public render test fail.
- [ ] **Step 3:** build `access-people.tsx` (`AddPeople`, `PersonRow`, `LockedRows`, `AddById` moved from share-dialog) and rewrite `AccessDialog`; remove `ShareFolderDialog` and its row and add components from `share-dialog.tsx`; open the one dialog from Share… and Access… in the sidebar, the tile menu and the document view.
- [ ] **Step 4:** run the four UI test files and `pnpm typecheck`; all pass.
- [ ] **Step 5:** commit.

### Task 5: Copy

**Files:** `src/managed/publish-to-public.tsx:3,37`; `server/managed/mcp/tools.mjs` (`workspace_tree`, `public_area`, `proposal_submit`, `proposal_approve` descriptions, and `folder_access_set` / `folder_create` if they say Public is administrators only).

- [ ] **Step 1:** "An administrator reviews this draft…" becomes "An administrator or a co-owner of that folder reviews this draft…"; the MCP descriptions say that administrators and the folder's co-owners change a Public folder and approve proposals into it, and that only person co-owner grants may be set below the Public root.
- [ ] **Step 2:** run `managed-mcp*.test.mjs` and the publish tests that pin these strings; update pinned copies.
- [ ] **Step 3:** commit.

### Task 6: Hosted browser proof

**Files:** `scripts/tests/managed-e2e-browser.mjs`; `scripts/tests/settings-browser.mjs`.

- [ ] **Step 1:** update selectors: the diagram Access dialog's rows read `managed-grant` (line ~1101); the Public Access dialog checks (lines ~5432-5443, ~5496-5506) assert that an administrator's dialog for an ordinary Public folder is editable (search box present, Co-owner the only role) and a reader's is read-only (no search box, no Save); the doc comment at the top names the one dialog.
- [ ] **Step 2:** add `publicCoOwnerWalk`: the administrator creates a Public folder under Diagrams and a sibling, opens Access…, measures the dialog box, searches the second test person, adds them as Co-owner, measures again (same width and height within 1 pixel), presses Escape once (panel closes, dialog stays), saves; the second person sees rename/new folder on that folder and Access only on the sibling, creates a subfolder in it, and opening Access… on the sibling shows no search box. Then the dialog at 390x844 (no horizontal scroll, footer visible), in dark theme (the dialog's computed background differs from light), and keyboard-only (Tab from the search reaches the first Add, Enter adds, focus returns to the search).
- [ ] **Step 3:** run the proof in the background; all checks pass.
- [ ] **Step 4:** update `settings-browser.mjs` (Share… and Access… open the one dialog; directory ID only without search). Not part of CI; run it if a dev server is free, otherwise disclose.
- [ ] **Step 5:** commit.

### Task 7: Docs, gates and delivery

- [ ] **Step 1:** `docs/managed-policy.md` "Public area (DG-126)": design-note row "Who manages a Public folder" and the co-owner rule; `docs/managed-platform-contract.md` "Public area (DG-126)" and "Proposals into Public folders (DG-128)": co-owners manage and review; DG-56 item: amendment that Share and Access are one dialog.
- [ ] **Step 2:** `pnpm check`, `pnpm format:check`, `node scripts/test-managed-db.mjs --areas-only`, `pnpm planning:check`.
- [ ] **Step 3:** tick DG-134 milestones; move live-only steps to DG-123; `/complete-roadmap DG-134 --no-task-board` when every milestone is met.
- [ ] **Step 4:** recheck `main`, merge once, report.

## Acceptance coverage

| Milestone | Where |
|---|---|
| Policy | `c696aec5` (unit tests 17-19, DB subtest) |
| One fixed-size Access dialog | Tasks 3, 4, 6 |
| Reviews and folder actions reach a co-owner | DB subtest (reviews, approval); Tasks 1, 2, 6 (folder actions) |
| Hosted browser proof | Task 6 |
| Docs | Task 7 |
