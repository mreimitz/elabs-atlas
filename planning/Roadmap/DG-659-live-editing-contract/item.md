---
type: "Roadmap Item"
title: "Live editing contract, mockups and work packages"
description: "From the four spike findings and the lock counters, write what implementers build from: the API and MCP contract with limits from measured numbers, the data model with fixtures, the screens, and the one-worktree work packages for the three phases."
tags: ["roadmap", "DG-659"]
timestamp: "2026-12-31T17:02:57Z"
status: "planned"
milestone: "R2-C"
depends_on: ["DG-653", "DG-655", "DG-656", "DG-657", "DG-658"]
mcp: "n/a: planning and contract only; each build item carries its own MCP share"
---

# Live editing contract, mockups and work packages

## Goal

From the four spike findings and the lock counters, write what implementers build from: the API and MCP contract with limits from measured numbers, the data model with fixtures, the screens, and the one-worktree work packages for the three phases.

## Why it matters

The owner wants contracts, specifications and spikes done before coding agents start, so they have little room for mistakes. Every number in the [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md) is a target until the spikes have run, and the December contract draft is superseded where the plan differs. Nothing in [DG-660](/Roadmap/DG-660-live-documents/item.md), [DG-661](/Roadmap/DG-661-live-object-kinds/item.md) or [DG-662](/Roadmap/DG-662-live-fields-remaining-kinds/item.md) is built before this item is done.

## Milestones

- [ ] Go, or change course: the verdict of each spike ([DG-655](/Roadmap/DG-655-live-spike-text-relay/item.md), [DG-656](/Roadmap/DG-656-live-spike-visual-editor/item.md), [DG-657](/Roadmap/DG-657-live-spike-assistant/item.md), [DG-658](/Roadmap/DG-658-live-spike-load/item.md)) is recorded with what it changes in the plan, and the owner decides whether to proceed. Owner step
- [ ] The contract, a Research Output in RS-17 that replaces the [December draft](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-20-collaboration-service-contract-draft.md): join and resume, updates, commands, the stream and its fallback, presence, every error code (`conflict`, `busy-range`, `paused`, an ended epoch, an old protocol version), the protocol version in every request, checkpoints and the held checkpoint, what is kept in Redis with its expiry, and every limit taken from the measured numbers
- [ ] The data model: tables and migration plan, authorship per range without a time per keystroke, how live data is purged and exported, with a schema and fixtures and a check that runs the fixtures against the schema
- [ ] The MCP surface: every tool and argument with its answers, and an "In the UI / Over MCP" table for each phase (owner rule: an assistant can do over MCP everything a person can do in the UI)
- [ ] The rules above the asset (D21): what a folder can set, how it is inherited, who may set it, and how the asset's setting and a person's own switch choose within it
- [ ] The lock per view (D16) and the kind registry's `collaboration.surfaces` declaration, with the test that keeps the list of locked views shrinking
- [ ] Without sight or mouse (policy N11): what is announced at each view level, the keyboard path through the people list, and names that never rely on colour
- [ ] Every open point of the plan's section 5 is closed with a rule: everyone leaves while the text is invalid; an update that claims another author; editing alone; purge and export
- [ ] The screens: the [prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/live-collaboration-prototype.html) shows decisions D11 to D21 (pause, the assistant setting, "Show my cursor", follow, the reconnect and offline state, folder rules), the six choices it still assumes are put to the owner as questions and recorded, and each state has a picture the build items link. People in it are drawn as the [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html) shows; [DG-663](/Roadmap/DG-663-people-parts-contract/item.md) holds that target and its pictures
- [ ] The success target is set from the baseline of [DG-653](/Roadmap/DG-653-draft-lock-counters/item.md), with the date the numbers were read
- [ ] The work packages: [DG-660](/Roadmap/DG-660-live-documents/item.md), [DG-661](/Roadmap/DG-661-live-object-kinds/item.md) and [DG-662](/Roadmap/DG-662-live-fields-remaining-kinds/item.md) are split into one-worktree items allocated by the tool, each with its owned files, what it needs, its pass-or-fail acceptance and its gates with time estimates; the [delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md) lists them in order
- [ ] The three December outputs carry a note that they are superseded where this contract differs

## Scope

In: the above, as documents in the planning bundle. The contract moves into `docs/managed-platform-contract.md` and `docs/managed-mcp.md` only with the build item that implements each part.

Out: any code.

**Size:** M: one to two weeks.

**Needs:** [DG-653](/Roadmap/DG-653-draft-lock-counters/item.md) (the counters, built), [DG-655](/Roadmap/DG-655-live-spike-text-relay/item.md), [DG-656](/Roadmap/DG-656-live-spike-visual-editor/item.md), [DG-657](/Roadmap/DG-657-live-spike-assistant/item.md), [DG-658](/Roadmap/DG-658-live-spike-load/item.md).

**Needed by:** [DG-660](/Roadmap/DG-660-live-documents/item.md), and through it everything after.

## MCP

None of its own. It defines the MCP share of every build item.

## Test / gate

`pnpm planning:check`, `pnpm words:check`, and the fixture check written here. The prototype is opened and driven in a browser in both themes with no console error.

## For the coding agent

- Start from the [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md) (21 owner decisions), the [concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md) and the [gap review](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-market-gaps.md). A decision is changed only by the owner, in a question with options.
- Ask the owner every open product choice as a question with the options, their pros and cons and a recommendation. Do not list them in prose and do not assume.
- A work package is right when one agent can finish it in one worktree without waiting for another package's files.
- Do not move anything from this item into `docs/` contracts: a proposal is not a current contract.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [plan](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-plan.md), [concept](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-concept.md), [gap review](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-live-drafts-market-gaps.md), [prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/live-collaboration-prototype.html)
- [Delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md)
