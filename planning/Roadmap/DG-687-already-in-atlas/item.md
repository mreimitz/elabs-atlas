---
type: "Roadmap Item"
title: "Already in Atlas: look first when something new is made"
description: "When a person names a new asset, Atlas lists what already exists, best kept first; search and the picker rank the same way; an assistant is asked once and handed the call that uses what exists."
tags: ["roadmap", "DG-687"]
timestamp: "2027-01-01T16:00:00Z"
status: "planned"
milestone: "R1-C"
depends_on: ["DG-684"]
mcp: "in-item"
---
# Already in Atlas: look first when something new is made

## Goal

When a person names a new asset, Atlas lists what already exists, best kept first; search and the picker rank the same way; an assistant is asked once and handed the call that uses what exists.

## Why it matters

Assistants and people build from scratch because creating is one step and finding is five. Every rebuilt copy is one more version nobody keeps current.

## Milestones

- [ ] **The server finds look-alikes.** Given a title, a kind and part labels it answers at most three existing published assets the caller may open, ranked by standing, then by use, each with the words or labels it was found by. Proof: database suite with seeded look-alikes
- [ ] **The Create window lists them.** On the sheet beside the gallery (`src/home/create/sheet.tsx`), within 300 ms of a pause in typing the name: "Already in Atlas", up to three rows with owner, standing, "used in 9" and why it was found. Create stays enabled; no step is added. Proof: unit tests; walk step
- [ ] **Three actions per row.** Use it: the new asset is created with a reference to the chosen one and opens in its editor. Start from it: fills the existing "Start from" field. Ask the owner: one line, posted as a comment on the asset and assigned to its owner. Proof: walk step; database suite for the comment
- [ ] **Search and the picker rank by trust.** Standing and use weigh in `server/managed/search-query.mjs` beside the recency and published gains. A search row shows the standing and the use; a copy is listed under its origin. Proof: database suite with ranking fixtures; unit tests of the row
- [ ] **An assistant is asked once.** The create tools take an acknowledgement (what it looked at, and why that does not fit). A call with an API key, a strong match and no acknowledgement is answered `similar-exists` with the candidates and, for each, the call that places it. Asked at most once per new asset. Proof: database suite over MCP: asked once and not twice; the answer's own call succeeds as sent
- [ ] **The reason is kept.** One table of passed offers: the new asset, the candidates, the reason, who, through which key. The owner of a candidate can read the reasons. Proof: database suite
- [ ] **"Look first" in the guide** for every kind, in one order: reference the whole, reference a part, ask the owner, start from it, build new. Proof: the guide's test
- [ ] **The threshold of [DG-684](/Roadmap/DG-684-reuse-baseline-measurements/item.md) is applied.** If matching was not good enough there, assistants get the offer without the question, by one setting. Proof: database suite in both modes
- [ ] **The cost is known.** Create is at most 30 ms slower at p95 on the seeded database; an index on titles is added if [DG-684](/Roadmap/DG-684-reuse-baseline-measurements/item.md) said so. Proof: a finding with the figures

## Prototype

[moments prototype](/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/reuse-moments.html), scenes "A person starts something new" and "An assistant starts something new".

## Scope

In: look-alikes on create, ranking in search and the picker, the one question to assistants, the stored reason. Out: showing reasons to the owner as requests ([DG-691](/Roadmap/DG-691-reach-receipt-requests/item.md)); a list of near-identical assets for library owners (second release); blocking a person, ever.

**Size:** L: two to three weeks.

**Needs:** [DG-684](/Roadmap/DG-684-reuse-baseline-measurements/item.md) for the thresholds.

**Needed by:** [DG-691](/Roadmap/DG-691-reach-receipt-requests/item.md) turns passed offers into requests; [DG-692](/Roadmap/DG-692-reuse-rate/item.md) reads the share of offers passed.

## To settle at the start

- Whether the check also runs on the first write of each part (a scene, a section) in this item or in a follow-up. The concept asks for both; create alone is the smaller first step.
- "Use in…" from a card of the Lineage modal uses the asset picker. If [DG-681](/Roadmap/DG-681-shared-editor-parts-people/item.md) has landed its picker, use that one.

## MCP

The acknowledgement and the `similar-exists` answer on `diagram_create`, `document_create` and the story and whiteboard creates; the look-alike read as a verb of `find`; the guide rule.

## Test / gate

`pnpm gate`; the unit files this item writes or changes; the database suite it adds (`scripts/integration/managed-similar.test.mjs`, run with `node scripts/test-managed-db.mjs --suite`); the walk steps that show the changed surfaces, with `--only`. The builder lists them with time estimates first. No full walk for this item alone.

## For the coding agent

- Build from this item and slice 2 of the [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md).
- Atlas calls no model. Matching uses what search indexes today: the folded title (`document_search_text.title_text`) and the part labels (`document_search_parts.label`). Say why a candidate was found; never say "identical".
- There is a trigram index on the whole search text and none on the title alone. Measure before adding one.
- A person is never blocked and never asked to explain. Only a call with an API key is asked, once.
- The acknowledgements the create tools already take (`acknowledgeLockout` and the like) are the pattern for the new one.
- Compose on the component library (`@elabs-ai/components-ui`) and the flow bridge (`src/compat/flow`); style with tokens only. The [inventory of existing components](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-existing-components-inventory.md) says, need by need, what exists and where. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per screen; three kinds of button (accent, gray plate, bare icon); the default control is a bare icon whose name is in the tooltip; one border per thing; a state is shown once. The prototypes break it in four places (words above a card, a dark button, a blue line mark, the standing shown twice): do not copy those.
- The prototypes show behaviour, order and words, never code or look to copy. Their colours and type are not Atlas's.
- A person is drawn by `PersonFace` (`src/managed/person-face.tsx`). Say "assistant", never "agent" or "bot", on screen.
- A read that has not answered after 8 seconds shows "Could not load" with Retry (`src/managed/timed-loader.ts`, `load-failure.tsx`).
- Permissions are enforced on the server, per item, for the caller. Nothing in an answer names an asset the caller may not open; such assets are a number only. A count that was stopped says so.
- The capability reaches MCP in this item: the tool or verb, its row in `docs/managed-mcp.md`, the skill reference, the contract version (project rule, DG-330).
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.

## Linked research

- [RS-53](/Research/RS-53-governed-reuse-trust-reuse/topic.md): [Reuse people feel](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-reuse-people-feel.md) (section 3), [contract draft](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-first-release-contract-draft.md) (slice 2, facts F6 and F7), [placement on today's screens](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-reuse-in-the-current-ui.md), [inventory of existing components](/Research/RS-53-governed-reuse-trust-reuse/notes/2027-01-01-existing-components-inventory.md) (section G), [governed reuse concept](/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-governed-reuse-concept.md) (B1 to B5)
- [Delivery plan](/Roadmap/plans/2027-01-01-governed-reuse-plan.md)
