---
type: "Roadmap Item"
title: "Forms and polls"
description: "A form is a door to a table: it is published on its own with its own people, Atlas writes each answer into the table on the form's behalf, and the person who answers never gets a right on the table. A poll is a form with one question that shows totals."
tags: ["roadmap", "DG-590"]
timestamp: "2026-12-31T12:03:21Z"
status: "active"
milestone: "R1-A"
depends_on: ["DG-588"]
mcp: "in-item"
---

# Forms and polls

## Goal

People create a form or poll in the Create window (seventh type, decision 23), publish only the form (decision 21), and the answers land as rows in a table that stays with its owner. Rows with answers never go to Public (decision 22).

## Why it matters

Owner request of 2026-12-17. The [forms paper](/Research/RS-45-user-tables/outputs/2026-12-17-forms-and-polls.md) holds the rules; this item builds them on the server, where the separation is proven.

## Milestones

- [ ] Kind `form` (contract, section 3.3), its own folder, sharing and publication; the publication carries the questions and fixed names as they were
- [ ] Create window type Form: Blank form, Poll, Feedback, Request, and "For a table you have"; a new form makes its answers table named "<form>, answers"; Request hides Status and Handled by from the form
- [ ] Form view in the table: title and introduction edited in place, question switches, the first question required, choices of up to 6 options as radio buttons
- [ ] Publish form: everyone signed in (review) or chosen people (at once, in their Shared with me); after sending: own answer or own answer and totals; one answer per person; a question offering names from a private table is asked about, nothing preselected (fixed names or typed names)
- [ ] `POST /forms/{id}/answers` with `form.answer`: writes the row in one transaction, marks `via_form`, `private_answer` when the table is not public; `once` by a unique key; `PUT` for one's own answer while open
- [ ] Respondent page: questions, own answers with Change it, totals of choice questions computed by the server, the line "Bea Novak reads your answer with your name, and people she lets in."
- [ ] A private answer's changes carry the mark DG-594 restores rely on: the change that adds, changes or deletes a private answer has `"@private": true` on each side (`after` and `before`), as `@position` is recorded; a DB test deletes a private answer and shows a table restore neither lists nor adds it back (DG-594 log, product call 1)
- [ ] Close and open again; take back; Publish changes when the questions changed
- [ ] Hidden names (decision 24): chosen before publishing; the owner sees answers without names; totals only from 5 answers or after closing; "names are not shown", never "anonymous"
- [ ] A form gives no right on the table: no read path (search, lookups, history, export, MCP) opens for a respondent; raw-response tests for each
- [ ] MCP `form`: `describe`, `answer`, `my_answers`; for owners `create`, `publish`
- [ ] A person's form answer can be erased from every copy that Atlas knows to hold it, by the person and by an administrator: a table is not removed from the Trash for good while such a copy is there, an entry skipped for this names the documents that hold it, and a fixed copy whose table is already gone does not go to Public again (supervisor decision 2027-01-02, replaces the decision of 2026-12-31 to keep whose answers the surviving copies hold). Built with DG-593. Until this lands, removing for good and erasure stay switched off, and neither this item nor DG-593 is retired

- [ ] Assistant parity (owner rule 2026-12-18: an agent can do over MCP everything a person can do in the UI): every row of "Assistant parity" works over MCP, documented in `docs/managed-mcp.md`, with the contract version raised; the served skill is updated as that section says; a fresh assistant session with only MCP and the served skill creates a poll for a table, publishes it to two people, answers it as one of them, and reads the totals, recorded in the item's log
## Scope

In: the above. Out: respondents outside the organization (decision 45: later, with sharing with outsiders for all assets), a form inside the text of a document, closing dates sent as reminders.

## Assistant parity

What a person does in this item: Create a form (blank, poll, feedback, request, for a table), edit its questions, publish (signed in, chosen people, after sending, hidden names), close, open, take back, publish changes; answer, change one's answer, see totals.

| In the UI | Over MCP |
| --- | --- |
| Create | `form create {kind: "blank" | "poll" | "feedback" | "request", table?}` |
| Edit title, introduction, questions | `form define` operations |
| Publish | `form publish {audience, people, afterSending, hiddenNames}` |
| Close, open, take back, publish changes | `form close`, `open`, `withdraw`, `publish_changes` |
| Answer, change the answer | `form answer` (`replace: true` while open), `my_answers` (server operations `readFormToFill`, `sendFormAnswer`, `changeFormAnswer`) |
| Totals | `form totals` (the same rules: from 5 answers or after closing when names are hidden; server operation `readFormTotals`) |
| Read answers (owner) | `table read` of the answers table; names hidden when chosen |

Skill: Creates `references/forms.md` in the served skill and adds the `form` tool to `references/tools.md`.

## Acceptance (pass/fail)

`planning/Research/RS-45-user-tables/outputs/prototype/checks/forms.mjs` (12 steps), `planning/Research/RS-45-user-tables/outputs/prototype/checks/edtest.mjs` "form adds a row" and `planning/Research/RS-45-user-tables/outputs/prototype/checks/breakit.mjs` "form refuses what does not fit; dates without a year and CHF are read" (both moved from DG-585, owner decision 2026-12-19) against the hosted build, plus the raw-response tests above, each failing when its server check is removed; two clicks on Send at once create one answer.

## Mockups

- [Create a form: seventh type](/Research/RS-45-user-tables/outputs/mockups/forms-01-create.jpg)
- [Words and questions](/Research/RS-45-user-tables/outputs/mockups/forms-02-words-and-questions.jpg)
- [Publish the form only](/Research/RS-45-user-tables/outputs/mockups/forms-03-publish-form-only.jpg)
- [What a respondent sees](/Research/RS-45-user-tables/outputs/mockups/forms-04-what-a-respondent-sees.jpg)
- [The answer as a row](/Research/RS-45-user-tables/outputs/mockups/forms-05-answer-in-table.jpg)
- [Who can open the table, separate from the form](/Research/RS-45-user-tables/outputs/mockups/forms-06-who-can-open.jpg)
- [A poll with totals](/Research/RS-45-user-tables/outputs/mockups/forms-07-poll-totals.jpg)

## Test / gate

`pnpm gate`, `pnpm gate --db` (forms suite), walk step `tables-forms`.

## For the coding agent

- The behaviour is specified by this item, the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md) and the prototype. Where they disagree, this item wins, then the contract; the prototype shows behaviour and words, never code to copy. It is a single-page React prototype on the elabs components with all data in the browser: no rights, no server, no persistence.
- Open the prototype: `planning/Research/RS-45-user-tables/outputs/prototype/tables-prototype.html` in a browser. Its source is under `planning/Research/RS-45-user-tables/outputs/prototype/src/`; its Chromium checks under `planning/Research/RS-45-user-tables/outputs/prototype/checks/` (they expect the build at `/home/claude/v3/dist-editor/editor.html` and Playwright; read them as executable scenarios).
- Words shown to people are part of the specification: use the prototype's wording unless this item says otherwise. No "relation", "lookup", "rollup" or "field" in the interface.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.

## Linked research

- [RS-45](/Research/RS-45-user-tables/topic.md), in particular the [draft contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md)
