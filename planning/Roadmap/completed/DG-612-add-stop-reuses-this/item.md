---
type: "Roadmap Item"
title: "Add stop reuses this story's scenes and shared sections"
description: "The story page's Add stop dialog, the obvious entry on a route, offers the story's own scenes first and the shared sections of other stories, so a route is built by reusing and reordering scenes instead of only creating new ones; and a story copied from a template never shows its raw name placeholder."
tags: ["roadmap", "DG-612"]
timestamp: "2026-12-19T13:19:51Z"
status: "done"
mcp: "n/a: the story tool's write verb already runs these operations: addStop with at puts an existing scene on a route, and insertSectionInstance, mapSectionExit and createReusableSection insert, map and make shared sections; this item brings the story page's UI to them"
---

# Add stop reuses this story's scenes and shared sections

## Goal

The story page's Add stop dialog, the obvious entry on a route, offers the story's own scenes first and the shared sections of other stories, so a route is built by reusing and reordering scenes instead of only creating new ones; and a story copied from a template never shows its raw name placeholder.

## Why it matters

Owner review 2026-12-19: routes exist to reuse and reorder one story's scenes for different scenarios, yet the dialog behind a route's + only creates new content. Reuse was reachable only by dragging between route rows or from the Flow tab's shelf. Shared sections, the cross-story reuse DG-294 built, reached only the older story map under Flow > Whole story, because the story page mounts the chooser without the section library. Owner decisions A and B, 2026-12-19.

## Milestones

- [x] Existing stop (owner decision A's "Existing scene", named a stop under the N1 rule of 2026-11-09) is the first kind of Add stop: this story's top-level scenes and sections not yet on the route, with pictures, search and the routes each is on; choosing one adds it at the + position in one undo step (unit tests plus walk check).
- [x] Add stop on the story page offers Shared section with the same library and preview the story map has, and Make shared section is reachable from the story page (walk check on the story page; the library list and its preview keep their own unit tests).
- [x] A scene or story whose text still holds a template placeholder is never named by the raw placeholder anywhere the editor names it, and naming the story on its page fills the placeholder in the slides in the same undo step (unit tests).

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
