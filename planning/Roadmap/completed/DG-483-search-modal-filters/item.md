---
type: "Roadmap Item"
title: "Search modal: tags, time range and scope filters"
description: "The search modal narrows by tags (chip with counts beside the scope chip, tags on the preview), by a time range chosen on a bar-chart timeline with an Updated/Created switch, and by scope, as contract 4 sections 3, 4 and 6 of RS-38 define."
tags: ["roadmap", "DG-483"]
timestamp: "2026-12-02T04:58:07Z"
status: "done"
depends_on: ["DG-482"]
mcp: "n/a: browser surface; tags, dates and area are find arguments in the MCP item"
release: "unscheduled"
---

# Search modal: tags, time range and scope filters

## Goal

The search modal narrows by tags (chip with counts beside the scope chip, tags on the preview), by a time range chosen on a bar-chart timeline with an Updated/Created switch, and by scope, as contract 4 sections 3, 4 and 6 of RS-38 define.

## Why it matters

Owner requests of 2026-11-30: see how many documents a period holds before choosing it, switch between created and updated time, and filter by the tags Atlas assets already carry.

## Milestones

- [x] Tags chip, counts and preview tags per contract 4
- [x] Timeline popover built from the charts package with range handles, switch and quick ranges
- [x] Filters change the list without extra requests where contract 4 says so

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run. Browser checks are named walk steps at the end.

1. **Read first.** Build spec sections 3 ("Question row", "Kind row", "Timeline popover", "Tags menu", "Preview") and 6 of the [build specification](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-search-modal-build-spec.md); [contract 4](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-modal.md) sections 3, 4 and 6; the counting rules (dates, timeline, tags) in section 4 of [contract 2](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-ranking-and-query.md); the request and answer fields `tags`, `tagCounts`, `dateField`, `from`, `to`, `timeline`, `area` in [contract 3](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md); state images `10` to `16`, `32`, `33`; prototype review paths 8 to 11; `src/managed/item-tags.tsx` (`TagList`, `normalizeTag`, `tagKey`); the exports `BarChart`, `ChartBrush`, `ChartNavigator`, `useRangeSelect` of `@elabs-ai/components-charts` (read their types in `node_modules/@elabs-ai/components-charts/dist/index.d.ts`).
2. **Chart check before building (30 minutes, no product code).** In a scratch page confirm that the charts package gives: bars from an array of counts, a range selection with two handles, keyboard movement of a handle, and a callback while dragging. Record which export does it (`ChartBrush`, or `useRangeSelect` with own handles). If neither does, stop (stop condition 1): the fix belongs in the component library, not in hand-drawn SVG.
3. **Model.** In `src/shell/search-modal/model.ts`: `typedTerms(text)` (moves `tag:name `, `in:public `, `kind:story ` out of the question into the filters, as the prototype's `typed` does), `rangeText(from, to)`, `bucketsOf(timeline, dateField)`, `countInRange(buckets, from, to)`. Unit tests for each, including a range edge on a bucket boundary and the rule that the bars sum to the tab's count.
4. **In chip** (`scope-chip.tsx`): `DropdownMenu` with radio items Everywhere, Public, Shared with me, Personal; sets `area`; asks again.
5. **Tags chip** (`tags-chip.tsx`): `Popover` with the find field, the list from `tagCounts` (name, count, check), the foot; choosing keeps it open; several tags mean all of them; the chip shows the first tag and "+n". Preview tags become toggles (pressed look per build spec; add the pressed variant to `TagList` if it has none, used only here).
6. **Time chip** (`time-range-popover.tsx`): the switch (ui `ToggleGroup`), the chart from step 2 fed by `timeline.updated` or `timeline.created` (the switch redraws from the same answer, no request), band and handles, the summary line, quick ranges, Reset. A range change asks again with `dateField`, `from`, `to`; the answer's `timeline` does not change when only the range changes, so the bars stay while the list updates. Dates in rows and the preview follow the date field.
7. **Clear.** The no-result state with filters offers "Clear filters" and says the search itself may still have matches.
8. **End checks.** `pnpm gate`. In `pnpm dev`, light and dark, against images `10` to `16`, `32`, `33` and the `timeline` and `tags` groups of `measurements.json` (within 2 px). Walk steps for the contract 4 section 13 lines on the timeline and the tags, run with `pnpm gate --walk -- --only <steps>`.

## Inputs

- [Build specification](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-search-modal-build-spec.md), [prototype](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/search-modal-prototype.md), state images and `measurements.json` under `scripts/spikes/rs38/states/`.
- [Contract 4](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-modal.md), [contract 2](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-ranking-and-query.md) section 4, [contract 3](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md).

## Decisions already taken

- Owner, 2026-11-30: a bar chart on a timeline with a range selector that shows how many documents a period holds; a switch between created and updated time; tags as a filter beside "In" and on the asset preview.
- The timeline is built from the charts package. Tag editing stays where it is today, not in the modal. No owner filter.

## Boundaries

- No server change: the answer of DG-480 already carries `tagCounts` and `timeline`. If a field is missing, that is a defect of DG-480, fixed there.
- No new chart code outside the charts package's components.

## Stop conditions

1. The charts package cannot do the range selection of step 2.
2. A filter would need a second request where contract 4 says none.

## Delivery track

[Search: order and how one orchestrator runs it](../../plans/2026-11-30-search-plan.md).
