---
type: "Roadmap Item"
title: "Release add leaves no releases document on a stale project save"
description: "Adding the first release to a project never leaves an unlinked releases document behind, including when the project file changes between the read and the link save."
tags: ["roadmap", "DG-445"]
timestamp: "2026-11-23T13:40:21Z"
status: "planned"
mcp: "n/a: fixes an existing MCP path (project_release_add), no new hosted capability"
---

# Release add leaves no releases document on a stale project save

## Goal

Adding the first release to a project never leaves an unlinked releases document behind, including when the project file changes between the read and the link save.

## Why it matters

DG-443 closed the bound cases, but addProjectRelease still creates the releases document and links it in two transactions; a concurrent project save makes the link save answer 412 and leaves the new document orphaned. Same item collects DG-443 reviewer cleanups: the duplicated approvalError mapper in the proposal and folder-publication routes, an MCP-level test for the product edit 422, bound checks on the hosted catalog seed's merge outputs, and the repeated yamlWriteProblem passes per MCP save.

## Milestones

- [ ] A stale If-Match on the link save leaves no releases document (one transaction, or the created document removed), with a test that fails without the fix
- [ ] approvalError lives once in routes/domain.mjs and both routes use it
- [ ] MCP test for the product edit 422 and a merge-output bound check in the catalog seed

## Linked research

No linked research yet.
