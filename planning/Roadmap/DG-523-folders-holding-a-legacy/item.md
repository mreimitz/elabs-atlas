---
type: "Roadmap Item"
title: "Folders holding a legacy over-long title answer unavailable"
description: "A folder, view or search result that holds a document whose stored title is longer than Atlas now writes (over 512 characters or 2048 bytes, written before the cap) lists and opens instead of answering unavailable, in the browser and through MCP."
tags: ["roadmap", "DG-523"]
timestamp: "2026-12-02T08:59:45Z"
status: "active"
mcp: "n/a: no new hosted capability; MCP shares the fixed read services"
---

# Folders holding a legacy over-long title answer unavailable

## Goal

A folder, view or search result that holds a document whose stored title is longer than Atlas now writes (over 512 characters or 2048 bytes, written before the cap) lists and opens instead of answering unavailable, in the browser and through MCP.

## Why it matters

The read services validate every listed title against the API schema (maxLength 512) and the projection's 2048-byte title check, so one legacy title makes its whole folder listing fail with unavailable. DG-519 made migration 108 install on such databases; their folders stay unreadable until this is fixed. Found by session 8e on 2026-12-02 while proving DG-519.

## Milestones

- [x] A DB test with a legacy title over 512 characters and one over 2048 bytes in a folder, red on today's read services
- [x] A decided fix (for example, show the title shortened to the contract's bound with a marker, or shorten stored legacy titles once in an add-only migration) that keeps the API schema and the page position (the title's first 512 characters) consistent
- [x] The test is green, and the folder, view, search and MCP listings of that document work

## Decided fix

Decided by the supervisor on 2026-12-02 (option A2); no contract change, so no owner question.

- **Shown shortened at read time.** A stored title over 512 characters (code points) is answered as its first 511 characters followed by "…" (512 in all, at most 2048 bytes), by one shared helper (`server/managed/shown-title.mjs`). Every read surface uses it: folder and view listings, opening the document, search, a review proposal's `submittedTitle`, a publication's display title and the library, the Trash, Home pins, and MCP, which shares the same read services. A model already within the contract passes unchanged; only one that fails solely on a long title is shortened.
- **The stored value is untouched.** Reading never writes. A rename that sends the shown form back keeps the stored title; an unrelated save leaves it byte for byte. Request input stays exact: a rename still caps at 512 characters.
- **The position stays `sort_title`** (`left(title, 512)`), so the shown title differs from a listing's position only in its last character.
- **Writes work too (W1, decided by the supervisor on 2026-12-02).** The mutation header (`server/managed/repositories/content.mjs`, the DG-342 bound) refused any document whose title is over 512 characters or 2048 bytes, so such a document could be read but not saved, renamed, proposed or moved to the Trash. Its title bound alone is widened, to a fixed `HEADER_TITLE_BYTES` (64 KiB of UTF-8); every other header field keeps its bound, and a title past the ceiling is still refused (`read-budget-exceeded`) without being read. Nothing creates a new over-long title: a rename to a changed title caps at 512 characters, and only the stored title's exact echo passes through.
- **Proposing such a document is refused (P2).** The proposal's captured title must equal the document's (migration 071) and fit 512 characters and 2048 bytes (migration 004), so the proposal answers 400 `invalid-request` and records nothing. Renaming the document to a title within the cap lets it be proposed.
- **Rejected: B**, shortening stored legacy titles once in a migration. It destroys the author's text, and a rollback could not restore it.
- **Rejected: C**, relaxing the read contract (`maxLength`) for legacy titles. It changes the published API for every client to serve a few old rows.
- **Rejected: W2**, keeping writes refused in this item and moving them to a follow-up. The author could not even rename the document to fix its title.
- **Rejected: P1**, widening the two display-metadata CHECKs (migration 004) so a proposal stores the whole legacy title. It changes two database constraints, and publishing a folder that holds the document would still fail on its own 512-character CHECK (migration 037).

## Known gaps

- **The refusal is generic.** A refused proposal answers the browser and MCP with the generic "Invalid request." (`invalid-request`), not a sentence asking the person to rename the document. A specific sentence needs a named refusal rule (`REFUSAL_RULES`, `server/managed/store-errors.mjs`), which is an API and tool contract change; not done here.
- **Publishing a folder that holds such a document** fails on the folder publication item's title CHECK (512 characters, 2048 bytes; migration 037). It is not tested here, and its answer does not name the document to rename.

## Linked research

No linked research yet.
