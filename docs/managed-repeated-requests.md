# What a repeated write does

A write can arrive twice. A person presses again after an answer was lost, a proxy or a client
retries, or an MCP client calls a tool again after a timeout. This page records, for every write
operation of `schema/managed-api.v1.json`, what the second arrival does. It is the review of step
4 of DG-81 (2026-12-01). `scripts/tests/managed-repeated-requests.test.mjs` holds it to the
contract: every POST, PUT, PATCH and DELETE operation is either protected by a declared header or
listed below exactly once, so a new write cannot be added without saying what its repeat does.

## Protected by the contract

- **`Idempotency-Key`.** The operations that declare the header keep the first answer under the
  key and answer a repeat with it, so the write happens once: `submitFeedback`,
  `sendAnnouncement`, `saveHomeAnnouncement` (DG-494: the same key and draft answer the same
  Home announcement), `approveProposal`, `approveFolderPublication` and `promoteImage` require
  it; `sendShareEmail`, `sendDocumentShareEmail` and `sendInvitationEmail` take it optionally
  (DG-504 milestone 1, contract 1.47.0), and so do `createCommentThread`, `replyToCommentThread`,
  `createDocument`, `createStory` and `createFolder` (DG-504 milestone 2, contract 1.50.0; see below),
  `createWorkbook` (DG-587: the same key and body answer the first workbook again),
  `saveTableTemplate` (DG-587: the same key and body answer the first template again),
  `createFromTemplate` (DG-557: the same key and body answer the first document again, with no
  second set of charts) and
  `saveRevision` (DG-534, contract 1.72.0: the same key and body answer the first revision again,
  looked up before the `If-Match` check, so a retry after a lost answer is never a stale save),
  `addTableRows` (DG-584: the same key and rows answer the first rows again, under
  `table.rows.add`; a dry run keeps nothing) and `combineWhiteboardProposal` (DG-567: the same key
  and request answer the first combination again, looked up before the `If-Match` check; without
  a key the repeat is 412, because the first withdrew the stale proposal),
  `publishFolderDesignSystem` (DG-611: the same key and request answer the first published
  version again), `startTableImport` (DG-592: required; the same key and file answer the same
  unfinished import again, while it is kept), `commitTableImport` (DG-592: required; the same
  key and choices answer the same import, at work or done, while it is kept; another key or
  other choices are 409, so one import never makes two workbooks) and `sendFormAnswer` (DG-590:
  required; the same key and answers store one answer and say so again, also where a form takes
  several answers from one person and after the form closed; the kept result names no row). The test
  reads this list from the contract and compares it with this one. Every other route refuses the header (400), so a client cannot
  believe it is protected when it is not.
- **`If-Match`.** An operation that requires the resource's ETag (every edit, save, rename, move,
  trash, restore and grant change) answers a repeat with 412 `precondition-failed`, because the
  first arrival changed the ETag. The client reloads and sees the change already made. The test
  derives this group from the contract and does not list it here.
- **MCP.** Every hosted MCP write tool takes an optional `idempotencyKey` argument (DG-343,
  `server/managed/mcp/retry-keys.mjs`), except a tool or facade verb whose repeat is harmless
  (`retry: false` or `idempotent: true`); a repeat with the same key and arguments answers the first
  result again (with `replayed: true` for a generic key). The creates whose HTTP route takes a key
  pass theirs to the same service (see below). A tool call without a key is as unprotected as the
  HTTP operation it reaches. `docs/managed-mcp.md` lists the argument per tool.

### The optional key on the email writes (DG-504)

The sharing emails for a folder and for one document, and the invitation email, take an optional
`Idempotency-Key` (one UUID; any other value is 400). Without it each request sends again, as
listed below before contract 1.47.0. With it:

- The key is claimed (table `email_request_keys`, migration 119) in its own committed transaction
  after the caller's authorization and before any email leaves. Two servers see the claim at once.
- A repeat with the same key and the same request after the send finished answers the first answer
  again, after checking the caller may still send it. No email leaves and no audit row is written.
- The same key with another request is 409 `idempotency-conflict`.
- While the first request is still sending, a repeat is 409 `idempotency-in-progress`.
- **A claim stuck in sending.** If the server stops mid-send (a crash, a restart), or cannot store
  the answer after an email left, the claim stays in sending. A repeat with that key answers 409
  `idempotency-in-progress`, because Atlas cannot tell whether an email left. The claim frees 24
  hours after it was made; the next request with the key then sends again. A client that needs to
  send sooner uses a new key.
- A request that sent nothing (email not available, every recipient refused or limited, consent
  missing, or any refusal before the first email) gives its claim back, so the same key can be sent
  again at once.
- Every claim is deleted 24 hours after it was made: each new claim deletes up to 100 expired rows,
  and an expired row it did not delete is ignored and replaced. A claim may hold an invited
  person's email address in its stored answer, so no claim is kept longer.

The MCP tools that send these emails are owner exclusions (the sharing emails, DG-133; the
administration tools, RS-29 decision 4), so this key is HTTP only.

### The optional key on the creates (DG-504)

A new comment thread, a reply, a document (also one made from a template, `createFromTemplate`,
DG-557), a story and a folder take the same optional
`Idempotency-Key` (one UUID; any other value is 400). Without it each request creates again, as
before. With it:

- The answer is kept in the create's own transaction, in the shared `idempotency_results` store,
  scoped to tenant, person and operation: a thread's key under `comment.thread.create`, a reply's
  under `comment.reply`, a folder's under `folder.create`, and a document's or a story's under
  DG-343's `content.create`. It holds the created ids only (for a document
  made from a template also the publication it was made from; its charts are stored with it, so a
  repeat makes none), never comment text, titles, YAML or
  email addresses. There is no in-progress state: a concurrent repeat waits for the first on the
  key's lock, then replays it.
- A repeat with the same key and the same request answers the first item again, read as the caller
  now, in the same shape as the first answer. Nothing is created, notified or audited a second
  time.
- If the item was since deleted, or the caller can no longer read it, the repeat answers what a
  fresh read would: 404 `not-found` (a thread, reply, document or story the caller cannot see; a
  folder in the Trash).
- The same key with another request is 409 `idempotency-conflict`.

### The replay window (DG-521)

A kept answer in `idempotency_results` (the creates above, the keyed browser saves of
`saveRevision`, the required-key operations, and the hosted MCP keys, generic and
`content.create`) replays for at least 7 days. A daily job deletes
answers older than that, so an answer is gone at most about a day later; a repeat with its key is
then a new request, and the same key with another request no longer conflicts. A client that
retries later than 7 days after the first call must not count on a replay.

- The window is fixed in the database (migration 126). The one delete path is the function
  `prune_idempotency_results`: it deletes only answers older than 7 days, at most 1,000 per call.
  The server's role may run it but holds no `DELETE` on the table, and a trigger refuses deleting
  a younger answer for every role, the owner included. Updates and `TRUNCATE` stay refused.
- The job is `request-answers` among the daily jobs (`server/managed/request-answer-prune.mjs`),
  on the server's own timer or the run-due trigger (`runDueJobs`). One run deletes at most 100
  batches of 1,000, each its own transaction; the rest waits for the next run.
- DB suite `managed-mcp-request-keys` ("DG-521: an answer inside the 7-day window still replays
  after the prune; …") holds it.

The email keys above keep their own 24-hour expiry (`email_request_keys`).

**The same key over HTTP and MCP (DG-504 milestone 3, tool contract 4.21.0).** The hosted MCP
`folder_create`, `comment_create` and `comment_reply` pass their `idempotencyKey` to the same
services, under the same operations. A key sent with the HTTP header and repeated by the tool with
the same request (or the other way) answers the first folder, thread or reply, and creates nothing
more. The request is what reaches the service: for a folder, the tool's input completed as the New
folder dialog completes it (`accessMode` and the owners' `folder-owner` grants), for a comment the
document or thread, the anchor and the text. Whether the request came by HTTP or MCP is not part of
it; the first call's origin is the one stored. Over MCP, another request under the key answers
`conflict`, as every reused MCP key does.

`comment_reply` with `resolve: true` checks its key before it resolves the thread, so a repeat of
an answered reply neither resolves again nor is refused for a thread resolved since.

A document and a story stay keyed by the tool's own arguments under `content.create`
(`diagram_create`, `document_create`, and `story` verbs `create` and `from-document`, which move
there from the generic key in 4.21.0): a retry whose derived text would differ still replays. So
an HTTP key reused by one of these tools, or the reverse, is `conflict` (409
`idempotency-conflict` over HTTP), never a second item.

A whiteboard (DG-533, 4.35.0) follows the same two rules: `whiteboard` verb `create` keys the
content create by its own arguments under `content.create`, and verb `write` takes the generic
MCP key, so a `write` repeated after a dropped answer with the same key makes one revision and
answers the first call's ids and etag with `replayed: true`. Verb `restore` (DG-541) takes the
generic MCP key too: a repeat with the same key makes no second revision and brings nothing back
twice. Without a key the repeat is refused, because the first call moved the board's head.

A chart (DG-554, 4.36.0) follows them too: `chart` verb `create` keys the content create by its
own arguments under `content.create`, and verb `write` takes the generic MCP key, so a `write`
repeated after a dropped answer with the same key makes one revision and answers the first
call's ids and etag with `replayed: true`.

A key one of these tools kept before 4.21.0 (in `mcp.write`) still replays: the MCP layer looks a
caller's key up there first and answers the kept pins with `replayed: true`. A replay through the
services answers the full first answer, read as the person now, without `replayed`.

## Safe to repeat

A repeat leaves the same state, or only plans, reads or signs in again.

- `uploadThemeArtwork`: identical bytes are stored once; a repeat answers `created: false`.
- `uploadThemeFont`: identical bytes are stored once; a repeat answers `created: false` and writes no audit.
- `setDocumentTags`: sets the same tags.
- `setFolderTags`: sets the same tags.
- `resendFeedback`: makes the same submission due again; it is filed once.
- `sendFeedbackFixNotices`: a submission is emailed at most once (its emailed time is recorded
  first).
- `previewAnnouncement`: writes nothing.
- `retryAnnouncement`: sends only the batches that certainly failed or never started.
- `acquireDocumentLock`: extends the caller's own lock.
- `releaseDocumentLock`: a released lock answers 204 again.
- `requestDocumentLockTakeover`: the latest request replaces the earlier one.
- `takeOverDocumentLock`: confirms a lock already handed over.
- `markCommentThreadRead`: the thread stays read.
- `muteCommentThread`: sets the same muted state.
- `editCommentEntry`: sets the same text.
- `deleteCommentEntry`: the entry stays a placeholder.
- `changeFormAnswer`: writes the same whole answer (DG-590); once the form closed, a repeat is 409
  `form-closed`.
- `runDueJobs`: a second call the same day answers both lists empty.
- `putSetupOrganization`: stores the same value.
- `putSetupSignIn`: stores the same value.
- `putSetupMail`: stores the same value.
- `startSetupSignInTest`: starts the test sign-in again; nothing is stored.
- `putSignInSettings`: stores the same values; a save that changes nothing writes nothing and is
  not audited.
- `startSignInSettingsTest`: starts the test sign-in again; the new pending test replaces the
  earlier one and clears the last result.
- `setDesignDefault`: sets the same default.
- `setDesignSamples`: sets the same list; one that changes nothing writes nothing and is not audited.
- `moveSharedItem`: the same body gives the same placement.
- `previewFolderGrants`: writes nothing.
- `listDocumentUnreadableParts`: writes nothing.
- `previewfoldersMove`: writes nothing.
- `previewdocumentsMove`: writes nothing.
- `editRevisionSummary`: sets the same summary.
- `importMarkdownFolder`: the receipt is keyed by folder and path; an unchanged text appends no
  revision.
- `signOutUser`: the sessions and keys are already revoked.
- `bulkSignOutUsers`: the sessions are already revoked.
- `addStarterContent`: built to be sent again; a repeat resumes the caller's own run.
- `readReference`: writes nothing (target only).
- `validateYaml`: writes nothing (target only).
- `resolveCatalog`: writes nothing (target only).
- `logout`: the session is already ended.
- `betterAuthSignOut`: the engine session is already ended.
- `betterAuthSignInEmail`: signs in again.
- `betterAuthSignInSocial`: starts the sign-in again.
- `betterAuthSignInSso`: starts the sign-in again.
- `betterAuthPasskeySignIn`: signs in again with a fresh challenge; a used challenge is refused.
- `betterAuthPasskeyRegistrationOptions`: issues a new challenge; nothing is stored.
- `markAllInboxRead`: the entries stay read.
- `markInboxEntryRead`: an entry already read stays read.
- `claimHowToBuildVisit`: further claims return `firstVisit: false`. If the browser loses
  the first answer, it continues to Home and the guide stays available from the sidebar.
- `markHomeSeen`: moves the mark to the repeat's own time, never backwards.
- `hideMySetup`: the list stays hidden; the first `hidden_at` stays.
- `setDocumentWatch`: sets the same choice.
- `setNotificationSettings`: sets the same settings.
- `setMyPins`: a repeat writes the same whole ordered list; a ninth pin is refused either way.
- `visitDocument`: moves the visit mark; the repeat reports no changes.
- `previewFolderPublication`: writes nothing.
- `planTableDownload`: only reads and keeps nothing.
- `planWorkbookDownload`: only reads and keeps nothing.
- `sendTableImportPart`: the same bytes under the same number change nothing; other bytes are
  409 `conflict`.
- `putTableImportTransferPart`: as `sendTableImportPart`, over a link (DG-592).
- `finishTableImport`: the plan is worked out once; a repeat answers how far it is.
- `listTableDownloadRows`: only reads and keeps nothing; the same cursor asks for the same page.
- `continueFolderPublication`: a finished or stopped publication is answered as it is.
- `followProject`: following again changes nothing.
- `setHomeFeatured`: a repeat replaces the whole ordered list with the same list; a third
  publication is refused either way.
- `dismissHomeAnnouncement`: the dismissal is stored once per person and announcement (its primary
  key); a repeat answers 204 and changes nothing.
- `unfollowProject`: an unfollowed project stays unfollowed.
- `dismissTableOffer`: the refusal is stored once per column and other table (its primary key), so
  the repeat changes nothing.
- `queryTableRows`: writes nothing; a POST only because its filter is a body.
- `deleteTableRows`: the rows are already gone; a gone row is skipped, so the repeat deletes
  nothing and writes no change.
- `restoreTable`: with the dry run's `basedOn` (as the MCP restore takes it) the repeat is 409
  `cell-changed`, because the first restore moved the table on; without it the table is already
  in the state restored, unless someone changed it since, so the repeat changes nothing and
  writes no change (or is 429
  `capacity-exceeded` when the first restore's own changes put the target past the changes one
  restore may undo).
- `startWhiteboardMerge`: continues the merge already running from that source into the same
  target; its stages run once each, so the source is placed on the target once. After the merge
  finished, the source is in the Trash and the repeat is 404.
- `resumeWhiteboardMerge`: runs the same merge on; the references stage rewrites only the
  documents that still name the source. A done or abandoned merge is answered as it is.
- `abandonWhiteboardMerge`: a stopped merge is answered as it is.
- `scimReplaceUser`: sets the same values.
- `scimReplaceGroup`: sets the same values and members.
- `scimPatchUser`: the same operations set the same values.
- `scimPatchGroup`: members are a set, so adding a member already there or removing one already gone
  changes nothing.
- `setFolderDesignSystem`: names the same design system for the folder again.
- `clearFolderDesignSystem`: clearing a folder that names none changes nothing.
- `eraseTableRows`: erasing the same rows again erases 0 (a row this table does not hold counts 0
  and is no error); for someone limited to their own rows, a row already gone refuses the call
  with 403 and nothing is erased.
- `eraseAdminUserAnswers`: erases what is left of the person's answers; once none are left it
  erases 0.

## Refused when repeated

The first arrival changed the state the second one needs, so the repeat is a 4xx and writes
nothing. The client shows the refusal; the change was made once.

- `updateCommentThread`: resolving a resolved thread, or reopening an open one, is 409.
- `acceptCommentSuggestion`: a resolved suggestion is 409.
- `rejectCommentSuggestion`: a resolved suggestion is 409.
- `answerDocumentLockTakeover`: a request that is no longer pending is 409.
- `exchangeSetupToken`: the token works once.
- `completeSetup`: works once; afterwards every setup route is 404. A repeat that names the
  first administrator by email and password (contract 1.49.0) is the same 404 and creates no
  second owner account.
- `setTemplateReviewStories`: set once; a second choice is 409.
- `createMediaFolder`: the name is taken (409 `media-name-taken`).
- `createBlock`: the title is taken (409 `block-title-taken`).
- `inviteUser`: a person already invited is 409.
- `inviteEmail`: a second open invitation for the address is 409.
- `cancelEmailInvitation`: an already cancelled invitation is 404.
- `bulkSuspendUsers`: an already suspended person is 409.
- `betterAuthSamlAcs`: the request ID is consumed; a replayed assertion is refused.
- `betterAuthResetPassword`: the token works once.
- `betterAuthAcceptInvitation`: the link works once.
- `betterAuthPasskeyRegistration`: a used challenge is 400 and stores nothing.
- `revokeApiKey`: an already revoked key is 404.
- `stopTableImport`: the import is gone (404), and its key may start a new one. Stopped while the
  workbook is made, no workbook comes of it; stopped after that, the workbook stays.
- `revokeProvisioningToken`: an already revoked token is 404 and nothing is written.
- `scimCreateUser`: the `userName` is taken (409 `uniqueness`).
- `scimCreateGroup`: the `displayName` is taken (409 `uniqueness`).
- `scimDeleteUser`: the user is gone (404).
- `scimDeleteGroup`: the group is gone (404).
- `replaceComponentOccurrences`: the selection is stale after the first replace (409).
- `putDesignTransferFile`: an import link takes each file once; a file it already took is 409 and
  stores nothing.
- `submitProposal`: a revision is in at most one open proposal (409 `revision-already-proposed`); a design of a theme package is never proposed alone (409 `design-package-member`, DG-547); a legacy title over 512 characters or 2048 bytes is refused before anything is stored (400 `title-too-long`, DG-525).
- `createFolderPublication`: one open or publishing publication per folder (unique index); a
  direct publication that already finished in one call is planned and published again with the
  same content.
- `applyToProject`: a caller with an open application is 409.
- `decideApplication`: an application no longer open is 409.
- `changeTableRows`: each row names the version it was read at, and the first change raised it,
  so the repeat is 409 `cell-changed` and applies nothing.
- `undeleteTableRows`: the rows are live again, so the repeat is 409 `not-deleted` (reason `live`)
  and writes nothing.
- `eraseMyAnswers`: a named answer already erased is no longer my answer, so the repeat is 403
  `not-own-answer` and erases nothing; with `all` it erases only what is left (0 when none is).
- `importDesignSystem`: the first started a system under the name, so the repeat is 409 `conflict`
  and creates nothing.
- `confirmDesignChecks`: the marks are gone after the first confirm, so the repeat is 400
  `invalid-request` (409 `conflict` when it names the old head as `expectedRevisionId`) and saves
  nothing.

## Repeated: a second record or email

A repeat does the work twice. None of these takes a key today; the most harmful come first. The
three email writes that did (sharing a folder, sharing a document, inviting) take an optional key
since contract 1.47.0, and a new comment thread, a reply, a document, a story and a folder since
contract 1.50.0 (DG-504 milestone 2, above); without it they still happen again.

Emails a person receives twice:

- `betterAuthRequestPasswordReset`: a second reset email.
- `testFeedbackSettings`: a second test email to the administrator.
- `testAnnouncement`: a second test email to the administrator.
- `testSetupMail`: a second test email.

Records others see:

- `addTables`: adds another set of tables to the workbook or document on each request, up to
  20 in all.
- `makeLocalCopy`: creates another independent chart in the parent on each request.
- `uploadCommentPicture`: a second picture.
- `createProject`: a second project below the caller's Personal root; a Public slug is refused
  (409 `project-slug-taken`).
- `createProduct`: a second product below the caller's Personal root; a Public slug is refused
  (409 `product-slug-taken`).
- `createProductFromCatalog`: as `createProduct`; an entry a Public product binds is refused.
- `importStoryTemplate`: each call creates a new document.
- `importFile`: a second document.
- `uploadMedia`: a second picture, named with " (2)"; on a whiteboard the picture its Media
  already holds.
- `importMediaFromLink`: downloads the picture again, then as `uploadMedia`.

Records only the caller sees:

- `createDesignDraft`: a second draft of the design; a new theme's taken name is refused.
- `createPrivateCopy`: a second private copy.
- `copyWhiteboard`: a second private copy of the board, with its own pictures and charts.
- `createSharedArrangementFolder`: a second folder in Shared with me.
- `createApiKey`: a second key, up to five.
- `createProvisioningToken`: a second token, up to five active ones.
- `createExportRecord`: a second export record, for a document as for a table's or a workbook's
  download.
- `createWhiteboardExport`: a second file and a second export record.
- `createStoryPdf`: a second export record and PDF.
- `createExport`: a second export (target only).
- `authorizeExportDownload`: a second download authorization (target only).

Closing this group means an optional `Idempotency-Key` on these operations: a change to the HTTP
contract, its schema and the browser client, outside DG-81.
