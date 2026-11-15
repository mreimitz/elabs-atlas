---
type: "Roadmap Item"
title: "Session end brings the person back"
description: "When a signed-in page's session ends, the page shows the ordinary sign-in screen once instead of an in-place error, keeps the person's unsaved editor text in the tab, and after the same person signs in again returns to the same document with that text restored and saved."
tags: ["roadmap", "DG-278"]
timestamp: "2026-10-29T12:43:28Z"
status: "done"
---

# Session end brings the person back

## Goal

When a signed-in page's session ends, the page shows the ordinary sign-in screen once instead of an in-place error, keeps the person's unsaved editor text in the tab, and after the same person signs in again returns to the same document with that text restored and saved.

## Why it matters

Owner report 2026-10-29: a timed-out session showed 'Your session has ended. Sign in again to continue.' in place, with no way back except a reload that could lose unsaved work. Owner decision 2026-10-29 ('Bring them back').

## Milestones

- [x] One handler for 401 authentication-required from every client goes to the existing sign-in screen once per page, with the address as the return path.
- [x] Unsaved managed-editor text is kept in session storage for that account before leaving, the planned move asks no 'Leave site?', and another account's text is discarded unread.
- [x] After sign-in the document opens with the kept text as unsaved changes and autosave stores it; a head that moved opens as the ordinary conflict.
- [x] Unit tests with fail-without-fix proof, the sessionExpiryWalk walk step in light and dark, and docs updated.

## Linked research

No linked research yet.
