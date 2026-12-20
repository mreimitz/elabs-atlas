---
type: "Roadmap Item"
title: "Insert previews name a linked scene or route of another story"
description: "When a story inserts a live link, the operation's preview, shown in the studio and returned by MCP story write, names what the link really is: a shared section, a scene of another story, or a route of another story."
tags: ["roadmap", "DG-626"]
timestamp: "2026-12-20T07:48:29Z"
status: "active"
mcp: "in-item"
---

# Insert previews name a linked scene or route of another story

## Goal

When a story inserts a live link, the operation's preview, shown in the studio and returned by MCP story write, names what the link really is: a shared section, a scene of another story, or a route of another story.

## Why it matters

DG-613 let a story insert any scene or a whole route of another story live, through the same insertSectionInstance operation as shared sections. The operation is not told what the link names, so its preview still says Inserts the shared section for a scene or a route (a known gap recorded in DC-05 at DG-613's retirement). An MCP client reading previews, and a person checking what a write did, are told the wrong kind.

## Milestones

- [ ] insertSectionInstance takes an optional source.kind (section, scene or route; section when absent) and its preview reads Inserts the shared section “X”, Inserts the scene “X” of another story, or Inserts the route “X” of another story; unit tests in story-section-ops cover all three and the scene and route ones fail with the change reverted
- [ ] The studio's Other story insert passes the kind it chose, and MCP story write fills source.kind from the link's target as the person may read it (as find verb parts resolves it) when the caller leaves it out, keeping today's wording when the target cannot be read; a managed MCP unit test shows a scene link and a route link without kind get the right previews and fails with the change reverted
- [ ] MCP contract: minor bump (MCP_CONTRACT_VERSION and schema/managed-api.v1.json serverInfo.version), the story guide's insertSectionInstance row documents source.kind, a docs/managed-mcp.md row, pnpm mcp:reference regenerated and --check clean, managed-contract and managed-authoring-capabilities green; the DC-05 known gap is closed at retirement

## Linked research

- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)
- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
