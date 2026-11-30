---
type: "Research Note"
title: "Owner review of 2026-11-30: the search modal prototype"
description: "What the owner said after opening the search modal prototype: three additions (a timeline bar chart with a range selector and an Updated or Created switch in the time filter; the owner as an avatar on result rows; tags as a filter beside the scope and on the asset preview) and that everything else looks really good."
tags: ["research", "note", "RS-38", "decision"]
timestamp: "2026-11-30T12:45:00Z"
status: "draft"
---

# Owner review of 2026-11-30: the search modal prototype

After opening the first version of [the prototype](../outputs/search-modal-prototype.md) the owner
said, with a screenshot of the time filter's menu:

1. In the time selector: a bar chart on a timeline with a range selector that shows the number of
   affected documents, and a switch between created and updated time.
2. The owner is missing as an avatar.
3. "Everything else looks really good."
4. After the second version: assets have tags, and they are missing as a filter next to "In" and
   on the asset preview.

What followed the same day:

- The time filter became the timeline popover of [contract 4](../outputs/2026-11-30-contract-search-modal.md),
  section 4; the search answer gained `timeline`, `dateField`, `from`, `to`, `createdAt`
  ([contract 3](../outputs/2026-11-30-contract-search-api-and-mcp.md), sections 2, 3 and 5), and
  the counting rule is in [contract 2](../outputs/2026-11-30-contract-ranking-and-query.md), section 4.
- Result rows end with the owner's avatar (contract 4, section 5; `owner` in contract 3).
- The prototype's second version draws both.
- Tags: a tag chip beside the scope chip and the asset's tags on the preview (contract 4, sections
  3 and 6); the answer gained `tagCounts` and the request `tags` (contract 3, sections 2, 3 and
  5); the counting rule is in contract 2, section 4. The prototype's third version draws them.

- Open and Open tab (owner, 13:26): "Open" shows the asset in a tab, closes the search, lands on
  the first finding and marks it; "Open tab" opens the asset in a tab and keeps the search open
  so several can be opened. Contract 4 section 6a, keys in section 9, acceptance in section 13;
  the link gained `&find=` (contract 3 section 4). The prototype's fourth version draws both. Two
  things in that section go beyond what the owner said and are flagged for his confirmation: the
  find bar with previous and next at the destination, and a background tab landing on its first
  finding when it is first shown.
- "good, write the roadmap, make sure the implementation agent gets the exact wireframes you
  built with all specifications it needs" (owner, 13:23): the
  [build specification](../outputs/2026-11-30-search-modal-build-spec.md), the state images and
  measurements under `scripts/spikes/rs38/states/`, and the search track in
  `planning/Roadmap/plans/`.

Read as accepted by point 3, unless the owner says otherwise: kind tabs with counts in place of
the kind groups (open point O3 of the [concept](../outputs/2026-11-30-search-concept.md)), catalog
entries after the assets (O4) and the "Your copy" label (O5), all of which the first version
showed. Still open: O1 (language of word forms), O2 (vector leg), O6 to O8.

# Citations

- [Search concept](../outputs/2026-11-30-search-concept.md), section 8.
- [Contract 4](../outputs/2026-11-30-contract-search-modal.md), sections 4 and 5.
- [Prototype](../outputs/search-modal-prototype.md) and its [build specification](../outputs/2026-11-30-search-modal-build-spec.md).
