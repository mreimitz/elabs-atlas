---
type: "Roadmap Item"
title: "Agent brief and agent actions over MCP"
description: "One MCP call gives an agent an item with everything approved it needs, as plain Markdown, and the agent can attach evidence, mark a milestone built, ask for a decision and record its commit."
tags: ["roadmap", "DG-643"]
timestamp: "2026-12-22T08:21:25Z"
status: "planned"
milestone: "R3-B"
depends_on: ["DG-632", "DG-635", "DG-640"]
mcp: "in-item"
---

# Agent brief and agent actions over MCP

## Goal

One MCP call gives an agent an item with everything approved it needs, as plain Markdown, and the agent can attach evidence, mark a milestone built, ask for a decision and record its commit.

## Why it matters

Agents piece their context together from many calls today and can pick up an unapproved draft. The brief makes the approved spec the contract, whichever agent the team uses.

## Milestones

- [ ] The brief answers one item with its criteria, decided decisions, dependencies and the approved closure of its spec as Markdown, with versions and hashes. Proof: MCP contract suite
- [ ] Only approved spec versions and decided decisions are marked as instructions; everything else is marked as context and data. Proof: MCP contract suite with an instruction hidden in a comment and in a draft
- [ ] A spec with a missing or withdrawn part answers blocked with the reason, not a brief with a gap. Proof: database suite
- [ ] An agent can attach evidence, mark a milestone built, ask for a decision and record a commit on the item, under the plan rules. Proof: database suite over MCP
- [ ] A key marked as an agent cannot accept a milestone, decide a decision or approve a spec, also when its person could. Proof: database suite
- [ ] The size of a brief in tokens is measured on three real items, recorded, and has a budget test. Proof: recorded measurement and unit test
- [ ] A fresh agent session with only MCP and the served skill takes one item from brief to built. Proof: one recorded session
- [ ] Rows in `docs/managed-mcp.md`, the served skill updated and the contract version raised. Proof: MCP reference check

## Scope

In: the brief and the agent's four actions. Out: running or scheduling agents; a command-line tool; anything in the repository ([DG-644](/Roadmap/DG-644-repository-link-plan-mirror/item.md)). Atlas still calls no model.

**Size:** L: more than two weeks. Split it at the start if a part can ship on its own.

**Needs:** [DG-632](/Roadmap/DG-632-reference-pins/item.md) Pins on every reference; [DG-635](/Roadmap/DG-635-agent-identity-keys/item.md) Agent identity on keys; [DG-640](/Roadmap/DG-640-plan-rules-software-delivery/item.md) Plan rules and the Software delivery template.

**Needed by:** [DG-644](/Roadmap/DG-644-repository-link-plan-mirror/item.md) Repository link and plan mirror.

## To settle at the start

- Whether an agent may read unapproved parts as context, or not at all.
- The refusal for agent keys to accept or decide follows from the agent mark and is a recommendation; confirm it at the start.

## MCP

The brief, attach evidence, mark built, ask a decision, record a commit.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft N](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Study: reuse, which version counts](/Research/RS-51-projects-with-templates/notes/2026-12-21-study-reuse.md)
- [Fit analysis and concept log](/Research/RS-51-projects-with-templates/notes/2026-12-21-analysis.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
