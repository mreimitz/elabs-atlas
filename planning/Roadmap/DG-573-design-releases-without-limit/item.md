---
type: "Roadmap Item"
title: "A design can be released any number of times"
description: "A theme, story design, document design or theme package can be changed, proposed and approved without an upper limit on the number of releases."
tags: ["roadmap", "DG-573"]
timestamp: "2026-12-17T15:35:00Z"
status: "active"
depends_on: ["DG-547"]
mcp: "n/a: an access and storage change, no new capability; the existing design calls stop being refused"
---

# A design can be released any number of times

## Goal

A theme, story design, document design or theme package can be changed, proposed and approved without an upper limit on the number of releases.

## Why it matters

Each approved version is a copy of the version before it. Atlas follows that chain of copies on every read, one level per release, and one read allows 32 levels (`depth: 32` and `rev()` in `server/managed/facts.mjs`). A design that is maintained for a year or two can reach that.

Before f93a7da2b the limit was reached much earlier: the levels were added up over the loads of one request, and the seventh release in a row was refused. That fix gives each load its own 32 levels. It does not remove the limit.

## Milestones

- [x] A clearer refusal at the limit is dropped: a design's releases no longer reach it (the third milestone ships at the same time)
- [x] The access design is chosen and security-reviewed
- [x] A design and a theme package pass 100 releases in a row

## What was measured (2026-12-07, f93a7da2b, one theme, temporary database test)

Measured on the fix before it was rebased onto main (b76b590fa, the same change).

- 32 releases in a row pass.
- In round 33 a new draft of the latest version is refused: HTTP 429, `capacity-exceeded`, "Request limit was exceeded."
- A draft of the first version is accepted in the same state. Its proposal and approval pass, and releases then go on from the latest version. The test ended at round 45 with one such restart.

The same test on b4556ece1, without f93a7da2b (24 rounds): six releases pass, the seventh is refused when it is sent for review, a draft of the first version passes, and then five more pass before each next refusal.

### Theme packages (measured by DG-547's builder, the DG-547 branch with the same fix, five designs, a theme change in every release)

- 13 releases in a row pass. The 14th proposal is refused with the same 429, but by another limit: `metadataBytes`, 16,000,000 for one request. 19 of the 32 levels were still free.
- One proposal made 16 permission loads at release 1 and 64 at release 13. Metadata left afterwards: 15.2 MB at release 1, 8.9 MB at 8, 2.9 MB at 12, 1.1 MB at 13.
- Cause, from reading the code: every version of the theme and of the package is decided on its own (`visitedIndex` in `server/managed/design-resolution.mjs`), each decision reads that version's whole chain, and a read that repeats is charged again on purpose (`server/managed/repositories/read-models.mjs`, `seen`). So the cost grows with the square of the number of releases.
- One proposal also decided everything twice. DG-547 removes that repetition; the number after that change goes into this item's log.

A design in a package cannot be published alone, so this limit stops all its designs, not only the theme.

Not measured: story designs and document designs.

## What a person can do at the limit, until this item ships

1. Copy the text of the latest version.
2. Design, New draft: under "Starts from", choose the first version. The dialog asks for 20 versions, so the first one may be missing from the list of a design with more. An earlier version helps only as far as its own chain is short, and the dialog does not show that.
3. Replace the draft's text with the copied text, and set a version number above the latest.
4. Send it for review as usual.

The chain then starts again from the chosen version, so an older choice leaves room for more releases. The server part of this is measured for a theme, with the first version as the start. The dialog steps are read from `src/design/new-draft-dialog.tsx` and were not clicked through at the limit.

For a theme package, the code on the DG-547 branch accepts an earlier package version as the start, but only when the person has no open draft of that package. Each changed design in it needs the same step. Not tested.

The refusal text says none of this. "Request limit was exceeded." reads as "try again later", which does not help here.

## Constraint: the chain is an access rule

The chain is followed on purpose. `docs/managed-platform-contract.md`, `sourceLinkedRevocation`: "every copy/read/asset/export/event must authorize source lineage and restricted dependencies." A copy must become unreadable when access to its source is withdrawn. Any change here is an access change and needs its own security review.

## Design options

1. **Earlier versions of the same design count once (recommended).** When a version's source is an earlier version of the design it was published to, the check authorizes that design once and does not go down one level per version. Sources that are other documents are still followed, including one at the start of the chain.
   - For: removes the limit, and reads of long-lived designs get cheaper.
   - Against: the check must still find every other source in the chain without reading the whole chain, probably from a stored list of distinct sources per publication. That means a migration with a backfill.
2. **Follow the chain without counting levels for the same design.** Every version is still read, but only a change of document adds a level.
   - For: small change, no migration, the same access checks run.
   - Against: the cost still grows with every release, so the metadata limit becomes the next ceiling. Packages already reach that limit first, so this option does not help them.
3. **Raise the limit.** Rejected: it moves the ceiling, makes every read of a long chain dearer, and loosens the limit for all content.

## Acceptance (pass/fail)

| # | Action | Observable result | Proof |
| --- | --- | --- | --- |
| L1 ◆ | Release one theme 100 times in a row | Every draft, proposal and approval passes | DB suite, fails without the fix at round 33 |
| L2 | The same for a story design, a document design and a theme package with a changed theme | As L1 | DB suite |
| L3 ◆ | Withdraw access to another document that is a source at the start of a long chain | The later versions are refused exactly as they are with a short chain | DB suite |
| L4 | Read the first and the hundredth version | The number of statements does not grow with the number of releases (option 1) | statement budget suite |
| L5 | Reach the limit, if it still exists | The message names the earlier-version route, not "Request limit was exceeded." | DB suite and walk step |

## MCP slice

- None. The `design` tool's `draft` verb, the design write tools and `proposal` use the same access check as the browser, so they stop being refused too. The refusal text of the dropped first milestone is not needed.

## Test / gate

The DB suites and walk steps the change reaches, and `pnpm words:check`, before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-41](/Research/RS-41-complete-theme-ai-operable/topic.md)
