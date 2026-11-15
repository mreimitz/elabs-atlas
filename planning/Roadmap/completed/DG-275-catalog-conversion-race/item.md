---
type: "Roadmap Item"
title: "User actions survive an in-progress catalog conversion"
description: "A Move, a create or a save that an ordinary person makes while an administrator's Public read converts the release catalog files into Public/Catalog documents succeeds instead of failing with 409 stale-base or 412 precondition-failed; every permission and recheck stays enforced on the server."
tags: ["roadmap", "DG-275"]
timestamp: "2026-10-29T09:32:00Z"
status: "done"
---

# User actions survive an in-progress catalog conversion

## Goal

A Move, a create or a save that an ordinary person makes while an administrator's Public read converts the release catalog files into Public/Catalog documents succeeds instead of failing with 409 stale-base or 412 precondition-failed; every permission and recheck stays enforced on the server.

## Why it matters

On a fresh tenant, or after a release that adds a catalog vendor file, people saw 'Could not create the diagram. Invalid request.' and refused moves while the conversion ran over several administrator reads; the hosted walk masked it with a setup wait (catalogConverted).

## Milestones

- [x] Root cause of the move 409, the create/save 412 and the administrator grant 409 established; the grant checked for a separate cause (it has one: eligibility evidence comes only from a sign-in, so the walk keeps Dana's sign-in)
- [x] A catalog slot registration no longer advances the policy epoch (new `registry` lock mode), so a move preview survives a conversion step; a create or save refused only because the catalog registration namespace changed under it is prepared again, every check included, at most three times in all
- [x] A DB suite reproduces each failure during a conversion, failing without the fix and passing with it
- [x] createTemplateWalk, lockoutWarningWalk and handoverWalk pass alone without the catalogConverted setup (71/71 checks, 2026-10-29)

## Follow-up

- Retry gap: the import, markdown-import, project, comment and image-asset paths call the prepared content commands directly, without the bounded re-prepare, so a conversion that registers a catalog file mid-command still refuses them once with 412 precondition-failed. Not blocking; give them the same re-prepare when one of them is next changed.

## Linked research

No linked research yet.
