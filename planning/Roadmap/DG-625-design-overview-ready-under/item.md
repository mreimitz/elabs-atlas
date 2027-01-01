---
type: "Roadmap Item"
title: "Design overview: ready under 1 s from fewer reads in fewer stages"
description: "The Design overview is ready under its 1 s budget at night load, because the reads it waits on take fewer statements in fewer waiting stages and no longer grow with the number of published designs."
tags: ["roadmap", "DG-625"]
timestamp: "2027-01-01T17:10:03Z"
status: "planned"
milestone: "Now"
mcp: "n/a: makes existing Design reads faster; getDesignSystem's view=without-usage only leaves counts out, and MCP keeps the full answer (supervisor, 2027-01-01)"
---

# Design overview: ready under 1 s from fewer reads in fewer stages

## Goal

The Design overview is ready under its 1 s budget at night load, because the reads it waits on take fewer statements in fewer waiting stages and no longer grow with the number of published designs.

## Why it matters

DG-603's timing follow-up (2026-12-20) found that the overview's ready never waits on the design system reads it sped up. It waits on its own chain: the area read (design-area-get, 52 ms, 47 statements), then three library lists, then one published-document read per design (about four), roughly 230 statements in three waiting stages. The night walk's 1106 ms overview at load about 6 is load acting on that chain.

The chain today, in the order the page waits (`loadHostedDesign` in `src/design/design-source.ts`):

1. The area read: one request.
2. One library list per section (themes, stories, documents): three requests, in parallel.
3. One published-document read per design of those sections: in parallel, one request each, so the count grows with every design published.

Where the statement target comes from: the area read alone takes 47 of the about 230 statements. A chain of the area read and one more request, with no per-design reads, has room for the area read twice over. So 100 is under half of today's count, and DG-603 measured that it is reachable: its set read took the design system list from 172 to 63 statements. A design for the change (for example, the area read returning its sections' published designs, or one set read of their sources) is chosen in this item, after milestone 1, with at least two options compared.

## Boundaries

- No change to who may see which design: the same designs are shown and refused before and after, and no test that shows a refusal is weakened.
- The walk's 1 s budget is not raised, and no walk check is weakened to pass.
- A changed response shape of an existing endpoint is written into the API contract and its version, like any other change to it. No new index or migration without a measurement that shows it is needed.
- Timings record the machine's load.

## Milestones

- [ ] The overview's read chain is measured on the walk's fixture: each request, its statements and its time, and the stages the page waits through, recorded in this item's log
- [x] The overview is ready after at most two waiting stages, and the number of requests it waits on stays the same when a section holds more published designs (a test adds designs and counts the requests)
- [x] The reads the overview waits on take at most 100 statements together on the walk's fixture, down from about 230, and their statement count does not grow per published design (a test counts statements for one and for several designs)
- [ ] The walk check 'the Design overview is ready under 1 s' passes in the night walk, with its time and the machine's load recorded here; the 1 s budget is not raised
- [x] Who may see which design is unchanged: the existing design area, design system and policy tests pass, and no denial test is weakened

## Linked research

No linked research yet.
