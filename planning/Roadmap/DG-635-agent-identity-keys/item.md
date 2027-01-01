---
type: "Roadmap Item"
title: "Agent identity on keys"
description: "A personal API key can be marked as an agent working for its person, and history, activity and reviews show the agent beside the person's name."
tags: ["roadmap", "DG-635"]
timestamp: "2026-12-22T18:31:00Z"
status: "planned"
milestone: "R3-B"
depends_on: ["DG-647"]
mcp: "in-item"
---

# Agent identity on keys

## Goal

A personal API key can be marked as an agent working for its person, and history, activity and reviews show the agent beside the person's name.

## Why it matters

Everything an agent writes looks like the person's own work today. Reviewers cannot tell what a person wrote from what an agent wrote, in projects or anywhere else.

## Milestones

- [ ] A person can create a key as "agent for me" with a name, and can see and revoke it like any other key; rights stay those of the person. Proof: database suite
- [ ] Every write made with such a key records the agent; existing keys and past history are unchanged. Proof: database suite across documents, comments, tables and proposals
- [ ] History, activity, comments and reviews show the person's name with an agent mark. Proof: walk step in history
- [ ] The agent mark cannot be set, removed or forged by the client that uses the key. Proof: database suite
- [ ] MCP answers in the session read whether the caller is an agent, and history and activity reads name the agent; row in `docs/managed-mcp.md`, contract version raised. Proof: database suite over MCP

## Scope

In: the mark on keys and where it shows. Out: narrower rights for agent keys; what an agent may do in a plan ([DG-643](/Roadmap/DG-643-agent-brief-actions/item.md)). Creating keys stays in the browser (the `api-keys` family is excluded from MCP).

**Size:** M: one to two weeks.

**Needs:** [DG-647](/Roadmap/DG-647-project-picture-trial/item.md) Two-week trial of the project picture: the owner decides there whether this item is built (owner decision 2026-12-22). It needs nothing else.

**Needed by:** [DG-643](/Roadmap/DG-643-agent-brief-actions/item.md) Agent brief and agent actions over MCP.

## MCP

`session_get`, history and activity name the agent.

## Test / gate

Each milestone names its own proof. Builders run only the test files they wrote or changed; the supervisor runs the combined check on the merged batch. A walk step covers only what people see on screen.

## Linked research

- [RS-51](/Research/RS-51-projects-with-templates/topic.md)
- [Roadmap structure, draft F](/Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md)
- [Fit analysis and concept log](/Research/RS-51-projects-with-templates/notes/2026-12-21-analysis.md)
- [Delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md)
