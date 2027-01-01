---
type: "Roadmap Item"
title: "Name, card and people list"
description: "A face is a button: it unrolls into a name with one line, opens into a card that knows where it is shown, and the faces in the tab strip open one people list."
tags: ["roadmap", "DG-665"]
timestamp: "2027-01-01T10:34:07Z"
status: "active"
milestone: "R2-A"
depends_on: ["DG-664"]
mcp: "n/a: shows what each surface already holds; no hosted capability changes"
---

# Name, card and people list

## Goal

A face is a button: it unrolls into a name with one line, opens into a card that knows where it is shown, and the faces in the tab strip open one people list.

## Why it matters

The hover card exists in 6 places, against 68 without ([status note](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md)). Elsewhere a face is decoration: it cannot be focused, hovered or clicked, and the card that exists has no controls. The owner asked on 2026-12-31 for the detail: what happens on hover, how a face expands, and that it knows its context.

## Milestones

- [ ] The behaviour, as in the [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html): hovering a face for 130 ms, or focusing it, unrolls it into a pill with the name and one line. Staying 650 ms, a click, a tap or Enter opens the card. The face in the card is the face that was hovered: it grows in place and is not replaced. Near the right edge the pill unrolls to the left; near the bottom the card opens upward. Proof: `scripts/tests/person-card-browser.mjs`, the real component in both themes at both edges, together with the walk checks on a comment (light) and in history (dark)
- [ ] Keyboard and assistive technology: a face that opens a card is a button with the person's name and state; the pill is a tooltip; the card is a dialog named after the person. Enter moves focus into the card; Tab past its last control, or Escape, returns focus to the face. Proof: a keyboard-only pass in the walk
- [ ] The card knows its place. A `place` says where the face is shown, and decides the first line and the first action:

  | Place | First line | First action |
  | --- | --- | --- |
  | Tab strip and people list | "Editing" or "Has it open", the two facts Atlas has today | none yet |
  | Comment | "Wrote this" and when | Reply |
  | History | "Saved this version" and when | Compare |
  | Access list | the role and the folder it comes through | Change role, for a reader who may change it |
  | Owner, in the tree, the explorer and a byline | "Owner" and the line the card shows today | none yet |
  | Mention | "Mentioned here" | none yet |
  | Other: a place not named above | the line the screen already shows | none |

  An action appears only when the capability exists and the reader may use it; a card never shows a disabled action. Later items add theirs: Follow, Go to and Pause ([DG-660](/Roadmap/DG-660-live-documents/item.md)), Message ([DG-666](/Roadmap/DG-666-person-facts-and-reach/item.md)), Assign ([DG-669](/Roadmap/DG-669-comment-reactions-and-assignment/item.md)), Profile ([DG-671](/Roadmap/DG-671-profile-panel/item.md)). Proof: unit test per place; walk step on a comment and in history
- [ ] The control rules hold: the first action is the gray plate with a label of two words at most; every other action is a bare icon with its name in the tooltip; no accent control; the pen outline is the card's one border. Proof: review against `.claude/rules/ui-controls.md`; walk screenshot
- [ ] It replaces `PersonCardAvatar` and `PersonCardDetails` (`src/managed/person-card.tsx`) in their 6 places and becomes the behaviour on every surface of the status note's table "Where people show". Exception: a face inside a row, link or menu entry that is itself one control stays decoration, so no control sits inside another. Two more places stay decoration, because a card there adds a Tab stop to every row of a long list: the projects list and a table's person cells (supervisor product call 2026-12-31). Both show the name as text beside the face, and the test asserts it. Proof: `scripts/tests/person-surfaces-avatars.test.mjs` lists the surfaces and their choice
- [ ] The card fetches nothing in this item: it shows what the surface already holds, as the card does today. Proof: no request on open (walk network check)
- [ ] One card element serves the whole page, however many faces it has. Proof: unit test that a list of 200 faces mounts one card
- [ ] The people list: the faces in the tab strip (`src/shell/doc-tabs.tsx`) become one button that opens a list of who has the asset open, the person editing first, each row a face, a name and one line. It replaces the browser tooltip that names them today. The editing banner stays. Proof: walk step with two people in one asset
- [ ] With the system setting for reduced motion, or the quiet value of [DG-664](/Roadmap/completed/DG-664-one-face-for-every-person/item.md), the pill and card appear without the morph. Proof: unit test

## Mockups

The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html): hover or Tab to any face; "One face, many places"; "The card, for each kind of face"; "The people list". The prototype shows actions that arrive with later items; this item builds the places and the rule, not those actions.

## Scope

In: the name, the card, its places, the people list with today's facts.

Out: any server change; role, team and local time on the card ([DG-666](/Roadmap/DG-666-person-facts-and-reach/item.md)); status ([DG-667](/Roadmap/DG-667-status-active-or-out/item.md)); view levels, follow, pause and the states in the people list ([DG-660](/Roadmap/DG-660-live-documents/item.md)); the profile ([DG-671](/Roadmap/DG-671-profile-panel/item.md)).

**Size:** M: one to two weeks.

**Needs:** [DG-664](/Roadmap/completed/DG-664-one-face-for-every-person/item.md).

**Needed by:** [DG-666](/Roadmap/DG-666-person-facts-and-reach/item.md), [DG-667](/Roadmap/DG-667-status-active-or-out/item.md), [DG-668](/Roadmap/DG-668-who-has-seen-an-asset/item.md), [DG-669](/Roadmap/DG-669-comment-reactions-and-assignment/item.md), [DG-670](/Roadmap/DG-670-team-mentions-grouped-notifications/item.md), [DG-672](/Roadmap/DG-672-presence-beyond-the-open-asset/item.md), [DG-660](/Roadmap/DG-660-live-documents/item.md).

## MCP

None: the card shows what each surface already holds; no hosted capability changes.

## Test / gate

`pnpm gate`; the unit files this item writes or changes; the walk steps for comments, history, the access dialog and the tab strip, with `--only`. The builder lists them with time estimates first.

## For the coding agent

- Build from this item. The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html) shows behaviour and words, never code to copy. Its colours and pictures are examples: every value comes from the theme.
- Compose on the component library (`@elabs-ai/components-ui`) and style with tokens only. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per screen, a labelled control is the gray plate with two words at most, every other control is a bare icon with its name in the tooltip, a badge has a fill and no border, a state is shown once.
- Say "assistant", never "agent" or "bot", on screen.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.
- The prototype's timings (130 ms, 650 ms) are the specification. Its card width and paddings are not: take them from the library's tokens.
- Do not add a card to a face that sits inside another control. List those places in the test instead of nesting buttons.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [coverage review and owner decisions P1 to P8](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-people-kit-coverage.md), [status of the people components](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md), [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html)
- [Delivery plan](/Roadmap/plans/2026-12-31-people-parts-plan.md)
