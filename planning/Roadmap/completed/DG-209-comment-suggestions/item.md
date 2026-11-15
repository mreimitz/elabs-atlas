---
type: "Roadmap Item"
title: "Suggest a change: comment patches with Accept and Reject"
description: "A comment in Suggest mode carries a patch (Markdown text replacement, or a YAML change for diagrams) shown as a tracked change; Accept writes a new revision linked to the thread, Reject resolves it."
tags: ["roadmap", "DG-209"]
timestamp: "2026-10-27T16:35:21Z"
status: "done"
---

# Suggest a change: comment patches with Accept and Reject

## Goal

On documents, a commenter can propose replacement text as a suggestion thread; the page shows it as a strike-and-insert preview; an editor accepts it (a new revision written as the accepting editor) or rejects it (the thread resolves with a note).

## Why it matters

Plan §11 row 2 (`.review/comments/PLAN-comments.md`): reviewers of whitepapers want to propose wording, not only describe it, and authors want one click to apply it.

## Problem

Plan §11 row 2 specifies a *Suggest a change* mode: a comment with a patch (a Markdown text replacement, or a YAML hunk for diagrams), rendered inline as a tracked change, resolved by Accept or Reject; Accept writes a revision whose digest links the thread. The plan leaves conflict handling open; this item refuses a stale patch. Owner decision 2026-10-24 (this session): suggestions ship for documents only; diagrams keep Comment and Question until a later item. Prototype: comments prototype scene 2 (Suggest tab in the composer, the inline preview and Accept).

## Design

- Patch shape: `{ blockId, quote, prefix, suffix, replacement }`, stored on the thread created through [DG-203](../DG-203-comments-core/item.md)'s create route with `mode: "suggestion"`.
- Server: `server/managed/suggestion-services.mjs` and `routes/comment-suggestions.mjs`: `POST /api/v1/comments/{threadId}/accept` and `POST /api/v1/comments/{threadId}/reject { note }`. Accept requires edit permission on the asset, finds the quote in the current draft, replaces it, and writes a revision through the normal content service (so the lock from [DG-204](../DG-204-draft-lock-presence/item.md) and the digest from [DG-212](../DG-212-history-digest-compare-server/item.md) apply) with the summary "Accepted suggestion by <name>"; the thread resolves with `resolved_revision_id` set. If the quote is no longer present, accept returns 409 `suggestion-stale` and the thread stays open. Reject resolves with the note.
- Client: `src/comments/suggest-mode.tsx` adds the Suggest mode to the composer for text targets (pre-filled with the selected text); `src/document-editor/engine/suggestion-marks.ts` shows the strike-and-insert preview as decorations; editors see Accept and Reject on the card and the thread view. A "Suggest a change" action is registered in the context menu registry for text selections in documents.

## Design update 2026-10-24: hand-drawn marks replace pins

The owner replaced numbered comment pins with hand-drawn marks on 2026-10-24. The UI contract is the marker prototype `.review/comments/atlas-marker-concept.html` (kept on the owner's machine and ignored by git, so cited as text; a light-theme board).

- Suggestion state: a pen strike through the old text, the hand-written replacement above it, and the chip shows Accept and Reject. It uses [DG-207](../DG-207-diagram-comments/item.md)'s shared mark and chip components and [DG-208](../DG-208-document-comments/item.md)'s document adapter.

## Acceptance criteria

Checked in the hosted browser proof with two test sign-ins unless stated otherwise.

- A Reader selects "four regions", chooses Suggest a change, types "five regions" and posts; the page shows "four" struck and "five" inserted; the owner clicks Accept; the draft now reads "five regions", the history shows a revision by the owner summarised "Accepted suggestion by <Reader>", and the thread is resolved.
- A database test: if the quoted text was edited before Accept, Accept returns 409 `suggestion-stale` and changes nothing.
- A database test: a Reader cannot accept; Reject with a note resolves the thread and leaves the draft unchanged.
- A database test: Accept while another person holds the draft lock is refused with 409 `locked`.
- Diagrams show no Suggest mode.

## Milestones

- [x] Accept and reject services and routes with contract entries and database tests.
- [x] Suggest mode in the composer and the context action for document text (the right-click entry came in the second commit, after DG-272).
- [x] Inline preview decorations; Accept and Reject on card and thread (the struck and inserted words in the text came in the second commit).
- [x] Browser proof steps.

## Files to touch

New (owned by this item):

- `server/managed/suggestion-services.mjs`, `server/managed/routes/comment-suggestions.mjs`
- `src/comments/suggest-mode.tsx`, `src/document-editor/engine/suggestion-marks.ts`
- `scripts/tests/managed-comment-suggestions.test.mjs`

Changed: none outside the shared registration files. The composer from [DG-207](../DG-207-diagram-comments/item.md) takes modes as plugins, and the editor plugin list in [markdown-visual-pane.tsx](../../../../src/managed/markdown-visual-pane.tsx) gains one entry through [DG-208](../DG-208-document-comments/item.md)'s `document-comments.tsx`, which this item extends by registration, not by editing.

Shared (additive): [routes/index.mjs](../../../../server/managed/routes/index.mjs), [managed-api.v1.json](../../../../schema/managed-api.v1.json), [managed-platform-contract.md](../../../../docs/managed-platform-contract.md), [managed-contract.test.mjs](../../../../scripts/tests/managed-contract.test.mjs), [managed-e2e-browser.mjs](../../../../scripts/tests/managed-e2e-browser.mjs).

Source areas: `server/managed`, `server/managed/routes`, `src/comments`, `src/document-editor`.

## Dependencies

[DG-203](../DG-203-comments-core/item.md), [DG-206](../DG-206-canvas-text-context-menu/item.md), [DG-207](../DG-207-diagram-comments/item.md), [DG-208](../DG-208-document-comments/item.md). Uses [DG-204](../DG-204-draft-lock-presence/item.md)'s lock if it has merged; the lock test is skipped until then.

## Parallel work

- [DG-201](../DG-201-markdown-folder-import/item.md): must rebase for the contract document only.
- Independent of every other item in DG-186 to DG-202 (its client files are new; its blocked-by edges come through DG-206 and DG-208).

## Gates

- `pnpm check`, `pnpm format:check`.
- The database test suite.
- The hosted browser proof (CI job `managed-e2e`) with the steps above, light and dark.

## Out of scope

Suggested changes on diagrams (owner decision 2026-10-24: a later item, not yet numbered); multi-block suggestions. Plan-wide exclusions: no realtime sync; no comments in exports (decision 10); no audit or GDPR screens (decision 11); no visible "via MCP" badge (decision 9).

## Decisions needed

- Decided 2026-10-24 by the owner: documents only in v1.
- Decided 2026-10-27 by the owner (through the coordinating session): only plain words. Suggest is offered only when the selected words are plain text in the source; a selection that crosses bold, italic or a link offers Comment and Question only, and Accept changes exactly the shown words. A test proves that a selection crossing markup offers no Suggest (`scripts/tests/comments-store.test.mjs`), and the server refuses such a suggestion (400).

## Delivery notes 2026-10-27

- The services and routes live in the existing comment files (`server/managed/comment-services.mjs`, `server/managed/routes/comments.mjs`), not in new `suggestion-services.mjs` and `routes/comment-suggestions.mjs`: accept and reject share the thread visibility, resolve and audit code there. The plain-words finder and the replacement are in `server/managed/document-sections.mjs`, shared by the server and the browser.
- The database test is `scripts/integration/managed-comment-suggestions.test.mjs` (suite `managed-comment-suggestions`); the source rules are unit-tested in `scripts/tests/managed-comment-suggestions-source.test.mjs`.
- The composer offers Suggest inside the existing composer (`src/comments/comment-composer.tsx`), and the change shows struck and inserted on the thread card and in the thread view, where Accept and Reject replace Resolve. The page registers the Markdown it shows with the comments store, which decides plainness.
- The browser proof is walk step `documentSuggestionsWalk` (step 37, light and dark): a reader suggests on plain words in View mode, gets no Suggest on words across italic, and the owner accepts in the editor (41 of 41 checks against its own hosted server). The thread's author may also withdraw it with Reject, as for Resolve.
- Second commit (milestones 2 and 3, after DG-272): the right-click menu offers "Suggest a change" on plain words (`suggest-document-change` in `src/comments/document-comments.tsx`, opening the composer on Suggest), and an open suggestion is drawn in the document text itself, in the read view and the editor: the pen strikes the old words and the new ones are written above them (mark kind `strike` in `src/comments/marks/comment-mark.tsx`). The marks reuse the shared mark layer rather than a new `suggestion-marks.ts`. Walk step 37 checks both, light and dark (48 of 48 against its own hosted server). MCP comment tools stay Comment and Question only.

## Linked research

- [RS-17](../../../Research/RS-17-collaboration-comments-history-reviews-views/topic.md), Collaboration: comments, history, reviews, views.
