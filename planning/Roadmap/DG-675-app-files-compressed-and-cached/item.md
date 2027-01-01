---
type: "Roadmap Item"
title: "The app's own files are compressed and kept by the browser"
description: "A second visit to Atlas does not download the app again, and a first visit downloads compressed files."
tags: ["roadmap", "DG-675"]
timestamp: "2026-12-31T17:10:07Z"
status: "planned"
milestone: "Now"
mcp: "n/a: how the web app's files are delivered; no assistant function changes"
---

# The app's own files are compressed and kept by the browser

## Goal

A second visit to Atlas does not download the app again, and a first visit downloads compressed files.

## Why it matters

The hosted server sends the app's files uncompressed and forbids browsers to keep them, so every visit loads all of them again.

## Milestones

- [ ] Files whose name carries a fingerprint of their content are kept by the browser; the entry page and all answers with data stay not stored
- [ ] Text files are sent compressed when the browser accepts it, with the same safety headers as today
- [ ] Measured first and second visit before and after, on the built server image

## Linked research

No linked research yet.
