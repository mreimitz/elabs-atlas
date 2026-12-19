# Collaboration: comments on slides and areas, thumbnails in history and compare Update Log

## 2026-12-19

* **Dependencies (lead decision, supervisor 2026-12-19)**: every item in `depends_on` is retired on main. The 2026-10-31 amendment (owner S23) names further dependencies in its prose only: DG-287, DG-291 and DG-292 are retired; DG-293 (story studio) is `blocked` and DG-294 (reusable sections) is `active`. Neither blocks this item. DG-293's open part is the hosted save-merge deliverable (`wp/DG-293-hosted`) and DG-294's is live references; neither touches comment anchors. The map with scene cards and connection edges (`src/story-studio/studio-map.tsx`) and linked sections (`StorySection.kind: "linked"` with `link: "<source>#<sectionId>"`, `server/managed/story-resolution.mjs`) are on main. Decision: build on the code as it is and leave `depends_on` unchanged; a unit test pins the scene (`sc-`), connection (`cn-`) and linked-section shapes this item relies on, so a later change to them fails it by name.
* **Plan (supervisor OK, 2026-12-19)**: three slices, one READY each. Slice 1, server and MCP: `slide`, `scene` and `connection` anchors, `rect` on a slide and `element` on a story, the refusal inside a linked section on the consumer, the migration widening the anchor checks, search and reader copy, contract and MCP minor bumps. Slice 2, authoring UI: comments on the slide canvas (pins, Add comment, Mark an area) and on the studio map (scene and connection pins), walk step `storyCommentsWalk`. Slice 3: the presenter view and Explore (never the audience view), history entries with changed-slide thumbnails, the DG-218 parity checklist run for the story kind, then retire.
* **State on main at the start** (`65db2e77d`): no story anchor of any kind, no story branch in the comment source reader, story absent from the commentable kinds; scene thumbnails in history and compare already exist (DG-226, DG-212 to DG-214).

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
