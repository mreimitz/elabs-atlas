---
type: "Roadmap Item"
title: "Heading ids on single-document approvals into Public"
description: "A single document's approval into the Public area stores every id-less Markdown heading with a {#id}, as folder publication copies do since DG-425, with the approval-integrity checks still proving the published bytes are the submitted ones apart from ws/ rewrites and heading ids."
tags: ["roadmap", "DG-434"]
timestamp: "2026-11-23T00:49:35Z"
status: "planned"
mcp: "n/a: server writes stay inside existing calls, no new capability"
---

# Heading ids on single-document approvals into Public

## Goal

A single document's approval into the Public area stores every id-less Markdown heading with a {#id}, as folder publication copies do since DG-425, with the approval-integrity checks still proving the published bytes are the submitted ones apart from ws/ rewrites and heading ids.

## Why it matters

Migration 072's check_review_publication trigger and assertRewriteOnly in public-copies.mjs require the created revision to hold the submitted bytes (only ws/ references rewritten), so ids cannot be added without a migration that widens an approval-integrity check. Heads stored before DG-317 still publish without ids through a proposal, so readers cannot comment on their sections.

## Milestones

- [ ] A new migration lets check_review_publication accept the submitted bytes with heading ids inserted (and only that), and assertRewriteOnly checks the same, each with a test that a changed byte elsewhere is still refused
- [ ] publicRevision callers in review-services.mjs store ids by copyHeadingIds (deterministic, so the two plan reads agree), with a DB test that fails without the wiring
- [ ] Gates: pnpm gate and the DB suites the change reaches (the approval suites)

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md)
