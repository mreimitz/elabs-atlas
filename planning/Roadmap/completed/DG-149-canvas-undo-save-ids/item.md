---
type: "Roadmap Item"
title: "Canvas undo joins save-time ids to the edit"
description: "On the hosted diagram canvas, one undo takes back the person's last change together with the story step ids and zone flow conversion that the save added, exactly as the text editors do since DG-137 (owner decision 2026-10-15); after an undo or redo, a save sends the ids without writing them into the canvas history."
tags: ["roadmap", "DG-149", "v2", "V2"]
timestamp: "2026-11-02T01:07:12Z"
status: "done"
deferred_by: "V2 parallel authoring track; follow-up of DG-137 asked by the owner on 2026-10-15"
depends_on: ["DG-137"]
milestone: "V2"
release: "v2"
---

# Canvas undo joins save-time ids to the edit

## Goal

On the hosted diagram canvas, one undo takes back the person's last change together with the story step ids and zone flow conversion that the save added, exactly as the text editors do since DG-137 (owner decision 2026-10-15); after an undo or redo, a save sends the ids without writing them into the canvas history.

## Why it matters

DG-137 made the YAML and Markdown text editors treat a save's added ids as part of the person's edit, but undo on the canvas still takes them back as a separate step, so the same document undoes differently depending on where the person edits. The owner asked for the same rule everywhere (2026-10-15).

## Milestones

- [x] Canvas undo takes back a change and its save-time ids in one step
- [x] Hosted browser walk check: canvas change, save, one undo restores the earlier text with no new ids and no unsaved mark

## Linked research

No linked research yet.
