---
type: "Roadmap Item"
title: "Markdown file and folder import"
description: "A person can replace a document's content from one Markdown file, and import a whole folder of Markdown files (for example an OKF planning bundle): each sub-folder becomes an Atlas folder, each `.md` file a document, relative links between the files become Atlas references, and front matter is kept; a dry-run review lists what will be created, updated and skipped, and importing the same folder again updates documents at the same path as new versions."
tags: ["roadmap", "DG-201"]
timestamp: "2026-10-27T14:19:29Z"
status: "done"
---

# Markdown file and folder import

## Goal

A person can replace a document's content from one Markdown file, and import a whole folder of Markdown files (for example an OKF planning bundle): each sub-folder becomes an Atlas folder, each `.md` file a document, relative links between the files become Atlas references, and front matter is kept; a dry-run review lists what will be created, updated and skipped, and importing the same folder again updates documents at the same path as new versions.

## Why it matters

Owner request 2026-10-24: documents offer Import YAML, which does not fit them, and there is no way to bring an existing Markdown knowledge base (such as this repository's own planning bundle) into Atlas.

## Problem

- Documents offer Import YAML in their title menu ([64]); there is no Markdown import.
- The server already has a dry-run-first YAML import into one managed folder ([import-services.mjs](../../../../server/managed/import-services.mjs)) with a reference review on the client ([import-review.tsx](../../../../src/managed/import-review.tsx), delivered by DG-131). Markdown and folder trees are not covered.
- Document reading and links: [document-references.mjs](../../../../server/managed/document-references.mjs), [document-front-matter.ts](../../../../src/managed/document-front-matter.ts); zip reading on the client: [zip.ts](../../../../src/io/zip.ts).

## Acceptance criteria

Each criterion is checked by a step in the hosted browser proof unless it names another test.

- Importing the OKF fixture folder into Personal creates the same folder tree and one document per content `.md` file (no `index.md` or `log.md` documents); the review step's counts match the fixture.
- A relative link between two imported files opens the target document in Atlas after import.
- A link to a PDF in the fixture is listed as broken in the review and left as text.
- Importing the fixture again after changing one file creates exactly one new revision and changes nothing else.
- Front matter and `{#id}` anchors of every imported document are byte-identical to the source files (server test).
- Replace from Markdown on a document asks for confirmation and then writes a new revision with the file's text.
- A person with read-only access to the target folder cannot import into it (403 from the server).

## Milestones

- [x] Server: extend the dry-run-first import service to Markdown documents: plan (folders, documents, link rewrites, updates versus new) without writing, then apply each item in its own transaction with a receipt; permission checks on the target folder; contract and API schema updated.
- [x] Link mapping: a relative link to another imported `.md` file becomes an Atlas reference; links to files outside the import or to non-Markdown files are listed in the review as broken; `{#id}` anchors and front matter are preserved byte for byte.
- [x] Re-import: a document at the same path gets a new revision when its text changed, unchanged ones are left, new files are added, nothing is deleted.
- [x] Client: Import folder… in the folder menu (drop a folder or a .zip), a review step with counts (new, updated, unchanged, skipped, links to fix) and Import; Replace from Markdown… for one document with a confirmation.
- [x] Only `.md` files are imported, except generated `index.md` and `log.md`; every skipped file is listed in the review.
- [x] Tests: server import tests with a small OKF-shaped fixture (nested folders, index.md, log.md, cross-links, a link to a PDF), including a second import that updates one file and a person without write access getting 403; hosted proof step importing the fixture.

## Files to touch

- [import-services.mjs](../../../../server/managed/import-services.mjs)
- [document-references.mjs](../../../../server/managed/document-references.mjs)
- [import-review.tsx](../../../../src/managed/import-review.tsx)
- [zip.ts](../../../../src/io/zip.ts)
- [navigation.tsx](../../../../src/managed/navigation.tsx)
- [managed-platform-contract.md](../../../../docs/managed-platform-contract.md)

Source areas: `server/managed`, `schema/` (API contract), `src/managed`, `src/io`. The MCP gets a matching tool only if the owner asks.

## Dependencies

[DG-187](../DG-187-shared-item-folder-menus/item.md) (folder menu and document title menu entries); [DG-188](../DG-188-dialog-shell-workspace-dialogs/item.md) (review dialog on the shell).

## Gates

- `pnpm check` (typecheck, ESLint, Node tests, production build).
- `pnpm format:check`.
- The hosted browser proof `scripts/tests/managed-e2e-browser.mjs` (CI job `managed-e2e`) with the new steps listed under Acceptance criteria, run against `pnpm dev`, light and dark themes.
- Server tests with the PostgreSQL suite, including the permission-denied and re-import cases.

## Out of scope

Importing images, PDFs or other assets (owner decision: Markdown only); deleting documents that disappeared from the source; export back to a folder; YAML diagram import changes.

## Decisions needed

- Decided 2026-10-24 by the owner: folders are mirrored, links become references, front matter is kept.
- Decided 2026-10-24 by the owner: only `.md` files are imported; everything else is skipped and listed.
- Decided 2026-10-24 by the owner: a second import updates documents at the same path as new versions and adds new ones; nothing is deleted.
- Decided 2026-10-24 by the owner: generated overview files (`index.md`) and change logs (`log.md`) are skipped and listed in the review; only content files become documents.
- Decided 2026-10-27 by the owner: an import holds up to 1,000 Markdown files and 50 MB of Markdown in total.
- Decided 2026-10-27 by the owner: the Import folder dialog has a drop area (a folder or a .zip file) and a "Choose .zip file…" button; no folder-picker button.
- Decided 2026-10-27 by the owner: a document's title is its front matter `title`, else its first `#` heading, else the file name without `.md`.
- Decided 2026-10-27 by the owner: a file whose front matter is broken is imported as a private draft and listed as needing fixing.
- Decided 2026-10-27 by the owner: relative links to imported files become Atlas references (a link with `#anchor` goes to that place); a plain link to an Atlas document opens that document in the reader (approved reader change); links that cannot be resolved stay as written and are listed under links to fix.
- Decided 2026-10-27 by the owner: on re-import the file wins; an edit made in Atlas since the last import stays in history and is flagged in the review; a trashed document is not recreated; a published document gets a new draft; a moved or renamed document is still found through its import receipt.
- Decided 2026-10-27 by the owner: Replace from Markdown… takes over Import YAML in a document's title menu; diagrams keep theirs.
- Decided 2026-10-27 (design, approved by the owner through the supervisor): a server route with preview and apply guarded by a plan digest, the upload is one .zip (a dropped folder is zipped in the browser), receipts in the existing audit table (no migration), no MCP tool, no new dependency.

## Linked research

- [RS-16](../../../Research/RS-16-ui-ux-consistency-review/topic.md), UI/UX consistency review 2026-10-24.
