---
type: "Roadmap Item"
title: "Story PDF draws what is placed on a slide"
description: "A story's PDF draws the charts, diagrams and other assets placed on its slides, as the player shows them, instead of only their captions. Each is drawn in the version the player shows that person at that moment, and only when the person who asked for the PDF may read it."
tags: ["roadmap", "DG-575"]
timestamp: "2026-12-17T15:10:35Z"
status: "done"
depends_on: ["DG-554"]
mcp: "in-item"
---

# Story PDF draws what is placed on a slide

## Goal

A story's PDF draws the charts, diagrams and other assets placed on its slides, as the player shows them, instead of only their captions. Each is drawn in the version the player shows that person at that moment, and only when the person who asked for the PDF may read it.

## Why it matters

Stories are handed out as PDF. Today a chart or diagram placed on a slide is missing there and only its caption is printed, so the handout loses the evidence the slide was made for.

## Milestones

- [x] The PDF render service may read the assets a story's slides place, in the version the player shows and with the rights of the person who asked for the PDF; an asset that person may not read prints as the neutral restricted placeholder
- [x] The print page draws every kind that can be placed on a slide, charts with their sheet and diagrams with the figure renderer, and is ready only after all of them are drawn
- [x] A hosted browser check exports a story with a placed chart and a placed diagram to PDF and finds both drawn; a check with a reader without access finds no title or data; a diagram placed on a slide prints with its own theme's picture (added to `themedDiagramWalk`, from [DG-569](/Roadmap/completed/DG-569-design-pictures-resolve-through/item.md))

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)

## Log

- 2026-12-07: Split out of DG-554 (product call, charts track). Placing a chart on a slide showed that the story's print page draws no slide embed, diagrams included. Drawing them needs the PDF render service to be allowed to read the placed assets, which is a permission change of its own.
- 2026-12-07: Reworded from "at the revision the story pins" to "in the version the player shows" (product call, charts track; agreed with the repository lead). The player follows the placed asset's current version, so a PDF at the saved pin would show one person two different charts at the same moment. A published story's PDF draws published assets only, also for a person who could edit a newer draft.
- 2026-12-07: `mcp` changed from "n/a" to "in-item": the `story` tool's verb `render` uses the same print page, so its images now show placed charts and diagrams too. No tool argument or result changes; the tool documentation and the stories skill say what the images show.
- 2026-12-07: What the render grant admits, as built. Each placed chart or diagram that resolves for the person who asked: one publication id, or one document and revision id. The live references of the job's own stories whose slides place something, never those of a placed asset. Nothing more for a placed diagram: its component files and catalog entries are frozen in its own snapshot, its theme and design pictures are the story's and were already granted, and uploaded catalog images were already readable as the person. Admitting an asset also admits that same publication's or revision's other existing read shapes, authorized again on every read. A missing or restricted part is the player's placeholder, never a wider read. No new role, service identity or migration.
- 2026-12-07: The limit of 96 reads per job stays, each placed asset counted once. A grant with 96 reads measured 7,054 characters, 7,420 in the most extreme case, against 8,192. Above the limit the export is refused with a sentence that says what to do, never a partial file.
- 2026-12-07: Accepted costs. Someone saving a placed draft chart while the PDF is drawn makes that export fail with "changed while drawing", and it has to be started again. Every thumbnail request reads what the slides place, also when the picture is kept, because access is decided before the lookup.
- 2026-12-07: Built so far, milestones open: the server half (2f95a88c46; 305 of 305 unit tests, seven protections each undone and caught) and the print page half (4bfc872187; 238 of 238 unit tests, seven parts each undone and caught). Not run yet: database suites, a real PDF in the hosted browser walk, the print page browser check and the read-only review of the server half.
- 2026-12-07: A fresh read-only review of the server half passed it: no blocker, one finding to fix, seven small ones, four about wording. Fixed first (5f6ffd3a15): when reading a placed chart or diagram failed, the print page drew a placeholder and the PDF was delivered without it. On paper a failed read now fails the export; a refusal still prints the neutral placeholder, and the player on screen is unchanged. The small findings and the wording are in aba2ed615e. Two stay as they are: the `Retry-After` header on a story read past its budget is older than this item and changes nothing over MCP; and a placed scene of another story that shows something else than a diagram has no record part of its own, which the contract now says. Unit tests: 14 of 14 for the print page, 311 of 311 for the server half. The database cases and browser checks are written (605844dab9) and have not run; they wait for the end of the release proof.
- 2026-12-07: The database cases and the browser checks ran. Database: `managed-job-permission-change` 15 of 15 and `managed-render-grant` 26 of 26. Hosted walk with the real PDF service: `chartStoryWalk` 43 of 43 (at ed784354dc) and `themedDiagramWalk`. The new database cases were not run against a server with the change undone; the unit tests of the same protections were, and each caught it.
- 2026-12-07: The runs and a look at the PDFs led to three fixes. The walk's PDF reader did not count lines inside nested drawings. Captions on a dark slide were printed in dark ink. A placed diagram the reader may not see kept the renderer's thin strip, which did not say why it was empty; it is now the same neutral card as a placed chart, on screen and on paper.
