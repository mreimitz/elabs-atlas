---
type: "Roadmap Item"
title: "Byte check on update approvals into Public"
description: "Approvals that update an existing Public document (switched append, on top, reseal, merged append) refuse any stored bytes other than the approved text with heading ids inserted, checked in the service and in the database"
tags: ["roadmap", "DG-437"]
timestamp: "2026-11-23T08:14:28Z"
status: "done"
mcp: "n/a: integrity check inside existing approval calls, no new capability"
---

# Byte check on update approvals into Public

## Goal

Approvals that update an existing Public document (switched append, on top, reseal, merged append) refuse any stored bytes other than the approved text with heading ids inserted, checked in the service and in the database

## Why it matters

DG-434 review found these four paths run no assertRewriteOnly and migration 097's byte comparison applies only when a target folder is set, so the ids inserted there are checked by neither layer (pre-existing, not widened by DG-434)

## Milestones

- [x] assertRewriteOnly(..., {headingIds}) runs before tx.documents.append on each update path, with a unit test that a changed byte is refused
- [x] The database check covers update approvals into Public, as a new migration, with a DB test per path that fails without it
- [x] Gates: pnpm gate and the approval DB suites

## Linked research

No linked research yet.
