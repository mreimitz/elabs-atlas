---
type: "Roadmap"
title: "Search: order and how one orchestrator runs it"
description: "Delivery order of DG-478 to DG-486 (index the missing text, the part index, the ranked query, MCP find with evidence, the search modal in four items, ranked comments), their dependencies, the batches one orchestrator can run, the wireframe package the modal items build to, the points the owner has not yet confirmed, and the decisions already taken."
tags: ["roadmap", "plan"]
timestamp: "2026-12-19T09:50:52Z"
status: "planned"
---

# Search

The owner asked on 2026-11-30 for a review of Atlas search (the Cmd/Ctrl+K modal and the search behind it, for people and for agents over MCP), agreed with the verdict, reviewed the modal prototype three times the same day, and asked for the roadmap with the exact wireframes and every specification the implementing agent needs. The items were allocated by the bundle's tool. Nothing here is shipped; every item is `planned`.

Research: [RS-38](../../Research/RS-38-search-part-index-ranking-objectives/topic.md), in particular the [search concept](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-search-concept.md), the four contracts ([part index](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-part-index.md), [ranking and query](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-ranking-and-query.md), [search API and MCP](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md), [search modal](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-modal.md)), the [ranking proof](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-ranking-proof.md), and the [owner review notes](../../Research/RS-38-search-part-index-ranking-objectives/notes/2026-11-30-owner-review-of-the-modal.md).

## Delivery order

| # | Item | Needs | What it delivers | MCP |
| --- | --- | --- | --- | --- |
| 1 | [DG-478](../completed/DG-478-search-index-missing-content/item.md) Index story slides, diagram narration and flow labels | none | Text the index leaves out today is found by today's search. Worth shipping on its own. | n/a |
| 2 | [DG-479](../completed/DG-479-search-part-index/item.md) Part index and word lexicon | DG-478 | Contract 1: weighted vectors, one row per part, the lexicon, the writer, the rebuild. No reader yet. | n/a |
| 3 | [DG-480](../completed/DG-480-search-ranked-query/item.md) Ranked query and the search answer | DG-479 | Contracts 2 and 3 (HTTP): tiers, ladder, evidence, counts, timeline, tag counts, scope in SQL. | follow-up DG-481 |
| 3a | [DG-500](../completed/DG-500-search-exact-counts-from/item.md) Exact counts from stored closure targets | DG-480 | Counts, timeline and tag counts include documents with parts again, never one the caller cannot open (owner 2026-11-30, "Safe now, exact later"). | n/a |
| 3b | [DG-503](../completed/DG-503-search-faster-permission-check/item.md) Faster permission check for a results page | DG-480 | The page check costs at most about 5 ms, so a one-word search meets 20 ms with it (owner 2026-12-01, "Land now, speed up later"). | n/a |
| 4 | [DG-481](../completed/DG-481-search-mcp-find-evidence/item.md) MCP find with evidence | DG-480 | Contract 3 (MCP): `find` with parts, stage, hint, mode, dates, tags. | in-item |
| 5 | [DG-482](../completed/DG-482-search-modal-frame/item.md) Search modal: frame, results and preview | DG-480, DG-500 | Contract 4: the one search surface, built to the wireframes. | n/a |
| 6 | [DG-483](../completed/DG-483-search-modal-filters/item.md) Search modal: tags, time range and scope filters | DG-482 | Tags chip with counts, the timeline with the Updated/Created switch, the In chip. | n/a |
| 7 | [DG-484](../completed/DG-484-search-open-and-open-tab/item.md) Search modal: Open and Open tab | DG-482 | Open lands on the first finding and marks it; Open tab keeps the search open. | n/a |
| 7a | [DG-515](../completed/DG-515-search-reference-target/item.md) Reference lookup knows its target | DG-480 | The reference objective takes `target` (no self-reference, no cycle), answers whole documents, and its directive carries the part (supervisor 2026-12-01, after DG-485 stopped). | in-item |
| 8 | [DG-485](../completed/DG-485-search-reference-lookup/item.md) Search modal: reference lookup (insert mode) | DG-482, DG-515 | The picker and the editors' insert commands use the modal; parts as rows. | n/a |
| 8a | [DG-516](../completed/DG-516-search-catalog-icon-pickers/item.md) Catalog and icon pickers through the modal | DG-485 | The two pickers DG-485 leaves with their own search move to the modal. | n/a |
| 9 | [DG-486](../completed/DG-486-search-comments-ranked/item.md) Comments in the ranked list | DG-480, DG-482 | Comment hits use the shared grammar, ladder and evidence; `find` returns them. | in-item |

```text
DG-478 -> DG-479 -> DG-480 -+-> DG-481
                            +-> DG-500 (before DG-482)
                            +-> DG-503 (speed, any time)
                            +-> DG-482 -+-> DG-483
                            |           +-> DG-484
                            |           +-> DG-485
                            +-----------+-> DG-486
```

## How one orchestrator runs it

Each item is written to be built without a design decision left open: files to read first, steps with a check each, inputs, boundaries, stop conditions. Run them with `/next-wp`.

| Batch | Command | Why this grouping |
| --- | --- | --- |
| 1 | `/next-wp DG-478` | Alone: small, ships value, and the next item reuses its field functions. |
| 2 | `/next-wp DG-479` | Alone: a migration and the write path of every save. |
| 3 | `/next-wp DG-480` | Alone: the search route, the API schema, the client and the guards are shared seams. |
| 3a | `/next-wp DG-500` | Alone: the index writer and the scope SQL; DG-481 may run beside it (MCP files only). DG-482 waits for it. |
| 3b | `/next-wp DG-503` | Alone or beside DG-481: the policy page check and its reads; it changes nothing that DG-482 to DG-486 build on. |
| 4 | `/next-wp DG-481 DG-482` | Parallel: server MCP files against browser shell files; they share nothing but the answer of DG-480. |
| 5 | `/next-wp DG-483 DG-484` | Parallel: each owns new files (`scope-chip`, `tags-chip`, `time-range-popover` against `find-marks`, `pending-finding`); their edits to `search-modal.tsx` and `model.ts` are additions. Merge one at a time. |
| 5a | `/next-wp DG-515` | Alone on the server search files; agree regions with DG-514, which also changes `search-query.mjs` and `read-services.mjs`. |
| 6 | `/next-wp DG-485` | Alone: it changes what the modal is opened for and removes the picker's search. |
| 7 | `/next-wp DG-486` | Last: it touches the comment search, the modal and `find`, and raises the tool contract version after DG-481. |

Rules for the run:

- Checks stay light while building (owner preference): implementers run only the test files they wrote or changed (`node --test`); the lead runs `pnpm gate` and the suites and walk steps an item names once, before the item lands. Proof runs (`pnpm gate --full`, `pnpm check`, `--db all`, the whole walk) are the test supervisor's, once, on merged main.
- A fixture case of `tests/fixtures/search/cases.json` is never edited to pass. It is the acceptance of the ranking.
- The reference implementation in `scripts/spikes/rs38/` is read and copied from, never imported by production code. It may be deleted when DG-480 is done and its fixture suite is green.
- An item that hits a stop condition is parked with what was found, not worked around.
- An item is retired with `/complete-roadmap` when its milestones are met and its gates are green.

## The wireframe package (for DG-482 to DG-485)

| What | Where |
| --- | --- |
| Build specification: sizes, type, token map, component map, strings, icons, states | [2026-11-30-search-modal-build-spec.md](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-search-modal-build-spec.md) |
| Interactive prototype, every state by address | [search-modal-prototype.md](../../Research/RS-38-search-part-index-ranking-objectives/outputs/search-modal-prototype.md) and the HTML beside it |
| 33 state images, light, dark and narrow | `scripts/spikes/rs38/states/*.png`, listed in `scripts/spikes/rs38/states/states.json` |
| Measured box, type and colour of every named part | `scripts/spikes/rs38/states/measurements.json` |
| The script that re-makes images and measurements from the prototype | `scripts/spikes/rs38/capture-states.mjs` |
| Behaviour | [Contract 4](../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-modal.md) |

Order of authority: contract 4 for behaviour; the build specification, prototype and images for layout; Atlas tokens and `DESIGN.md` for colour, radius, shadow and type face.

## Not yet confirmed by the owner

The items rest on these defaults. Each can change without re-planning the track; say so before the named item starts.

| Point | Default the items use | Decides in |
| --- | --- | --- |
| O1 Language of word forms | `simple` tokens plus `english` stems; a pack may add `german` | DG-479 |
| O2 Semantic (vector) leg | None: Atlas calls no model. Revisit with recall numbers from DG-481 | DG-481 |
| O6 Bound | A stage ranks the newest 1,000 matches | DG-480 |
| O7 Fragments | Substring matches only when nothing else matched | DG-480 |
| O8 Kinds left out of content results | `catalog-entry`, `theme`, `document-design`, `story-template`, unless asked for by kind | DG-480 |
| Find bar at the destination (previous, next, clear) | Included | DG-484 |
| A tab opened with Open tab lands on its finding when first shown | Included | DG-484 |

## Decisions already taken (owner, 2026-11-30)

- The verdict of the review and its plan: index what is missing, a part index, one ranked query, four objectives (jump, find, reference, agent), one search surface.
- Kind tabs with counts in place of groups; catalog entries after assets; the "Your copy" label.
- The time filter is a bar chart on a timeline with a range selector, with a switch between created and updated time.
- Rows show the owner as an avatar.
- Tags are a filter beside "In" and show on the asset preview.
- A search count never includes a document the caller cannot open: DG-480 counts only rows without pins or a copy origin, DG-500 makes the counts exact before DG-482 shows them ("Safe now, exact later").
- DG-480 lands with its measured times (one word: about 52 ms median with the permission check, 15 ms without); DG-503 makes the permission check fast enough for 20 ms ("Land now, speed up later", 2026-12-01).
- Two ways to open: "Open" (a tab, the search closes, the first finding is shown and highlighted) and "Open tab" (a new Atlas tab, the search stays open).

## What this track does not touch

- No model, no embedding, no external search service: PostgreSQL stays the engine.
- No change to who may find what: scope and policy are enforced as today, earlier in the query.
- Tag editing, the directive grammar, the reference rules, comment permissions and the tab strip's own behaviour.
- The retiring local mode gets nothing of its own.
