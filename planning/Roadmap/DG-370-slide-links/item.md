---
type: "Roadmap Item"
title: "Links from slide elements and text to scenes and addresses"
description: "Any element or run of words on a slide can link to a scene, a detour, an Atlas asset or a web address. A link to a scene is a go-to in the player and shows on the storyline."
tags: ["roadmap", "DG-370"]
timestamp: "2026-11-21T14:03:18Z"
status: "active"
depends_on: ["DG-366"]
mcp: "in-item"
---

# Links from slide elements and text to scenes and addresses

## Goal

Any element or run of words on a slide can link to a scene, a detour, an Atlas asset or a web address. A link to a scene is a go-to in the player and shows on the storyline.

## Why it matters

Scenes can only be reached by connections today; a clickable agenda or menu slide is impossible. Slides.com links blocks and words to named slides that survive reordering; Atlas ids already are such names (RS-32 plan 3.8).

## Milestones

- [x] The link key compiles on a directive with an id; Markdown links to a scene id resolve; an unknown target is a diagnostic
- [x] linkElement passes link-scene, link-website and its refusals; it is in story_write and the guide
- [ ] The player follows a scene link as a go-to with Return; the manifest lists it as a derived connection and the storyline draws it
- [ ] Link control in the slide editor with a scene picker

## Linked research

- [RS-32](/Research/RS-32-stories-rework/topic.md)

## Contract, fixtures and scope

- Binding: [operations contract](../../Research/RS-32-stories-rework/outputs/2026-11-21-contract-operations.md) (linkElement); [rework plan](../../Research/RS-32-stories-rework/outputs/2026-11-21-stories-rework-plan.md) section 3.8.
- Fixtures: `tests/fixtures/stories-rework/operations/link-scene.*`, `link-website.*` and their refusals.
- Depends on [DG-366](../completed/DG-366-element-identity/item.md): a linked primitive needs its id.
