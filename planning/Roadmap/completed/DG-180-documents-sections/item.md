---
type: "Roadmap Item"
title: "Documents sections in Public and Personal"
description: "Public and every Personal area get a permanent Documents section beside Diagrams; new documents and published papers land there by default, together with the diagrams and pictures that belong to them."
tags: ["roadmap", "DG-180"]
timestamp: "2026-10-20T06:52:07Z"
status: "done"
---

# Documents sections in Public and Personal

## Goal

Public and every Personal area get a permanent Documents section beside Diagrams; new documents and published papers land there by default, together with the diagrams and pictures that belong to them.

## Why it matters

Owner decision 2026-10-19, reversing the 2026-10-14 DG-136 choice of no Documents folder: papers such as the whitepaper should not be filed under Diagrams. Documents already filed elsewhere stay where they are.

## Milestones

- [x] Migration 036 adds the public-documents and personal-documents slots and creates the folders for the existing Public area and every Personal area, so no one waits for an administrator visit
- [x] Documents accepts documents, pictures and diagrams and refuses components and catalog entries; documents created at a Personal root sort into Personal > Documents; Publish to Public offers Public > Documents first
- [x] Documents still allowed in Diagrams, Templates and Examples; no existing document is moved
- [x] Contract, API schema, MCP tool descriptions and the hosted browser walk know the sixth Public and fourth Personal section
- [x] pnpm check, the PostgreSQL suites and the hosted browser walk pass

## Linked research

No linked research yet.

## Decision log

- 2026-10-19, owner: a Documents section in both Public and Personal, reversing the 2026-10-14 decision recorded in DG-136 that there is no Documents folder. New documents go there by default; documents already filed elsewhere stay; documents may still be placed in Diagrams, Templates and Examples.
- 2026-10-19, implementer default: Documents also accepts diagrams and pictures, because a published paper's figures travel with it (DG-181).
