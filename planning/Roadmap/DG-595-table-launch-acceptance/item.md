---
type: "Roadmap Item"
title: "User tables launch acceptance"
description: "Before user tables are switched on for everyone: the integrated build passes every table walk step, five people complete the rewritten test without help at the agreed rate, and the measured targets hold at one million rows."
tags: ["roadmap", "DG-595"]
timestamp: "2026-12-18T11:00:00Z"
status: "planned"
milestone: "R1-A"
depends_on: ["DG-589", "DG-590", "DG-591", "DG-592", "DG-593", "DG-594"]
mcp: "in-item"
---

# User tables launch acceptance

## Goal

Prove on the integrated hosted build that user tables meet the contract's acceptance criteria and that people can use them, before they are offered to everyone.

## Why it matters

The concept was tested by simulated users and assistants only. Five real people are the cheapest way to find what they missed.

## Milestones

- [ ] The five-person script ([current version](/Research/RS-45-user-tables/outputs/2026-12-17-user-test.md)) is rewritten to cover Create, workbooks, connecting, publishing, a form, a download and an Excel import, with success thresholds per task as in the current script
- [ ] Five people (two Excel users, one Airtable or Notion user, one reader of reports, one person who decides what may be shared) complete it; results recorded in `docs/findings/`
- [ ] Every walk step `tables-*` passes on the integrated build in one run
- [ ] The performance targets of the contract, section 11, hold at 100,000 and 1,000,000 rows on the reference machine
- [ ] The raw-response rights tests of DG-584, DG-586, DG-588 and DG-590 pass on the integrated build
- [ ] Release notes and the guide for people (`docs/`) are written

- [ ] Assistant acceptance (owner rule 2026-12-18): a fresh assistant session with only MCP and the served skill completes every task of the rewritten five-person script (create from a template, connect, add up, colour, publish answering the questions, answer a form, a download plan, an Excel import) on the integrated build; results recorded in `docs/findings/` beside the people's
- [ ] The MCP coverage check of DG-330 passes with every table, workbook, form and import operation either an MCP operation or an exclusion with the owner's reason (`ui-only`, `exports`)
## Acceptance (pass/fail)

The thresholds of the rewritten script are met (current script: tasks 1, 2 and 7 by at least four of five alone; tasks 3 to 5 by three of five; nobody wrong about who sees what), and every item above is checked.

## Mockups

All mockups of RS-45: [the mockup folder](/Research/RS-45-user-tables/outputs/mockups/index.md)

## Test / gate

The full walk and DB suites, run once by the test supervisor (`ATLAS_PROOF=1`).

## For the coding agent

- The behaviour is specified by this item, the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md) and the prototype. Where they disagree, this item wins, then the contract; the prototype shows behaviour and words, never code to copy. It is a single-page React prototype on the elabs components with all data in the browser: no rights, no server, no persistence.
- Open the prototype: `planning/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html` in a browser. Its source is under `planning/Research/RS-45-user-tables/outputs/prototype/src/`; its Chromium checks under `planning/Research/RS-45-user-tables/outputs/prototype/checks/` (they expect the build at `/home/claude/v3/dist-editor/editor.html` and Playwright; read them as executable scenarios).
- Words shown to people are part of the specification: use the prototype's wording unless this item says otherwise. No "relation", "lookup", "rollup" or "field" in the interface.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md), in particular the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md)
