---
type: "Roadmap Item"
title: "Component lifecycle in hosted Atlas"
description: "Hosted Atlas supports the full component workflow local mode has: create a component from a catalog entry, see its status, link it to a catalog entry, publish it, and replace matching catalog nodes in other diagrams with it, in the browser and through the server API."
tags: ["roadmap", "DG-110"]
timestamp: "2026-10-11T20:11:32Z"
status: "done"
depends_on: []
effort: "L (estimate; revalidate before implementation)"
milestone: "M3b"
priority: "P0"
release: "internal-v1"
---

# Component lifecycle in hosted Atlas

## Goal

Hosted Atlas supports the full component workflow local mode has: create a component from a catalog entry, see its status, link it to a catalog entry, publish it, and replace matching catalog nodes in other diagrams with it, in the browser and through the server API.

## Why it matters

Owner decision 2026-10-10 to retire local file mode. Hosted mode has no component create, status, link, publish or replace; a `linkComponent` service exists without a route (`server/managed/content-services.mjs`), and the browser says Create component is "not wired to the hosted create flow yet" (`src/home/browser-preview.tsx`).

## Design (bounded choices, consistent with recorded decisions)

- The local workflow and its rules are the reference: `docs/component-lifecycle.md`. The contract already translates it: "local component publication becomes proposal/approval; component replacement validates every destination separately" (`docs/managed-platform-contract.md`, existing-operation inventory).
- **Publish component** submits a proposal and, where the person may approve it (owner self-approval, the Internal V1 rule), approves it in the same action; otherwise it stays a proposal for the folder owner. Consumers reference a published component through an exact publication pin (`ws/<name>` plus `source:{type:"publication"}`), as the local-stack seed already does.
- Components live in the Components folder seeded by DG-109 or any folder the person can write; Draft means "no publication yet".
- Protected components cannot be detached in a private copy (G-PROTECTED-DETACH, decided 2026-10-03).

## Steps and checks

1. Server: contract operations and routes for component status, matches, link (over the existing `linkComponent` service), replacements preview and replace (per-destination validation, atomic per document, partial results reported as locally). Publish uses the existing proposal and approval services. Authorization in the server for every call. Check: contract tests, route tests, PostgreSQL suites for link, replace conflicts, cycles and draft dependencies.
2. Browser: **Create component** from a catalog entry opens the shared Create dialog targeting a hosted folder, prefilled with the entry's name, icon and `component.catalog`. Check: managed e2e step; the created document carries the full catalog reference.
3. Browser: **Publish component** and the replace-occurrences review on the hosted document page, using the same components as local mode (`src/components/component-workflow.tsx`), with the hosted client behind them. Draft and Published badges match local mode. Check: managed e2e covers publish, then replace in a second document, and a second session sees the published version.
4. Linking new components from the editor: the browser save sends dependency selections for a newly typed `ws/` reference (pinned to the component's current publication, keeping inherited pins), and editor completions then offer every readable published component, not only those already pinned (follow-up from DG-111 step 5; `source-selection.mjs` auto-completes catalog references only today). Check: a reference typed in the browser resolves after save and in a second session.
5. Opening a component from a diagram node, the inspector or the drill breadcrumb opens the referenced hosted document (pinned revision read-only, current head editable where permitted). Prerequisite found 2026-10-10: the browser never learns which document a pinned component comes from (`RenderSnapshot.components[]` carries only reference, snapshot ID, YAML, schema version and hash; the contract removed scope and inventory on purpose). Step 1 therefore adds an optional `source {documentId, revisionId, publicationId|null}` per snapshot component, **filled only when the caller may read that document directly** (policy-checked per component, otherwise omitted, so no existence leaks). Check: e2e drill from consumer to component and back; a reader without access to the component document gets no source and no Open action.

## Acceptance

- Every step in `docs/component-lifecycle.md` "User workflow" works in hosted mode, with the same screens as local mode.
- A reader cannot publish, link or replace; the server refuses a direct API call too.
- `pnpm check`, `pnpm build:managed`, the database suites and the managed e2e browser run pass.

## Prerequisites and stop conditions

- Soft dependency on DG-109: the seeded Components folder is convenient but not required; components may live in any writable folder.
- Stop and ask if publishing a component would need a reviewer other than the folder owner, or if replace would need a cross-document transaction; the local contract is atomic per file only.

## Amendment (2026-10-10): Personal, Shared and Public areas

Per the [areas plan](../../plans/2026-10-10-personal-shared-public-areas-plan.md): draft components live in Personal/Components (the permanent folder [DG-126](../DG-126-public-area-personal-folders/item.md) creates) or any folder the person can write; published components live in Public/Components. Create component (step 2) defaults to Personal/Components. Publish component (steps 1 and 3) for a personal component is a folder-targeted proposal into Public/Components ([DG-128](../DG-128-publish-into-public-folders/item.md)), approved by an administrator; for a component already in Public it stays a change proposal with the existing self-approval rule for its owners.

## Milestones

- [x] Server routes and contract for component status, matches, link, replacements and replace; publish maps to proposal plus self-approval
- [x] Create component from a catalog entry in hosted mode
- [x] Publish component and replace-occurrences review in the hosted document page

## Linked research

- [RS-07](/Research/RS-07-hosted-platform-architecture/topic.md)
