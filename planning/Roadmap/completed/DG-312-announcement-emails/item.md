---
type: "Roadmap Item"
title: "Announcement emails to all Atlas users"
description: "An administrator writes an Atlas-branded announcement email in Settings, Administration, Announcements, previews it, sends a test to themselves, and sends it to every Atlas user from their own mailbox, optionally with the full notes of a chosen release."
tags: ["roadmap", "DG-312"]
timestamp: "2026-12-06T19:28:51Z"
status: "done"
mcp: "excluded: announcements are not offered over MCP (owner 2026-11-03)"
---

# Announcement emails to all Atlas users

## Goal

An administrator writes an Atlas-branded announcement email in Settings, Administration, Announcements, previews it, sends a test to themselves, and sends it to every Atlas user from their own mailbox, optionally with the full notes of a chosen release.

## Why it matters

The owner needs one reliable way to tell every Atlas user about a release or change, without copying addresses into a mail client, and without ever mailing anyone twice.

## Scope and resulting behavior

Owner decision 2026-11-03, built directly without a mock-up round. The contract is [Announcement emails](../../../../docs/managed-platform-contract.md#announcement-emails-dg-312); storage is [schema 70](../../../../docs/managed-storage.md#announcement-emails-schema-70).

- A new Administration tab, Announcements, shown to administrators only; the server answers 404 to everyone else.
- The composer has a subject (one line, at most 255 code points), a message in the simple text style (paragraphs, bold, italic, bullet and numbered lists, http, https and mailto links; raw HTML and images show as text; at most 10,000 code points) and an "Include release notes" box with a release picker, the latest release chosen first.
- The live preview is the email the server renders, in a sandboxed frame.
- "Send me a test" sends the email to the administrator alone with "[Test] " before the subject, at most 10 an hour.
- "Send to everyone…" confirms with the count and warns, without blocking, when this exact draft was not tested.
- The email comes from the administrator's mailbox: To them, everyone else in BCC, at most 100 recipients a message. Recipients are the people who signed in and are not suspended, and the invited people who never signed in. Addresses come only from the server.
- History shows each announcement's subject, date, count, status and sender with the shared avatar. A partly failed one shows its failed batches and people, and "Retry the failed batches" resends only those.

## Acceptance criteria

- [x] A non-administrator gets 404 on every announcement route, before any input is examined, and nothing is written (unit route test and database suite).
- [x] The rendered text escapes raw HTML, keeps only http, https and mailto links, and the email carries the eyebrow "Announcement", "Open Atlas" or "See what's new" (with `#settings&release=<version>`), the sender notice and the sign-in note, within the mail size limit (unit tests).
- [x] Recipients are exactly the signed-in and invited people who are not suspended, without the sender or duplicates, in messages of at most 99 BCC plus the sender (unit tests and database suite).
- [x] The same Idempotency-Key never sends twice; the same draft is refused for 24 hours; each batch is claimed by exactly one sender (unit tests and database suite).
- [x] A failed batch shows its people, and a retry sends only the failed batches, never a sent or uncertain one; only the sender may retry (unit tests and database suite).
- [x] The test send goes to the sender alone with the "[Test] " prefix and stops after 10 an hour (unit tests and database suite).
- [x] The Settings tab shows the composer, the preview, the test result, the confirmation with the count and the untested warning, and the history with avatars and retry (client tests and the `announcementsWalk` walk step).
- [x] Every behaviour test fails when the code it covers is reverted.
- [ ] A real announcement and test reach a mailbox from the live server (owner, DG-456 pilot acceptance).

## Milestones

- [x] Server: text renderer, announcement email, recipients, batched BCC delivery, persistence with claim and retry, admin-only routes
- [x] Settings tab: composer, live preview, test send, confirmation with recipient count, history with avatars and retry of failed batches
- [x] Unit tests, database suite and walk step green on merged main

## Follow-ups

- MCP tools for announcements are out of scope (owner decision 2026-11-03). Adding them later needs their own administrator gate, the same server-side recipients and the same idempotency key.
- Visual review 2026-11-03: the green picture band at the top of every Atlas email is large in a short announcement and turns bright mint in dark mail apps. It is the shared layout of all Atlas emails, so changing it is the owner's call, not part of this item.

## Linked research

No linked research yet.
