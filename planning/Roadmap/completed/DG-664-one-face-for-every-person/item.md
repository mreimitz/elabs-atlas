---
type: "Roadmap Item"
title: "One face for every person"
description: "Every place that shows a person, an assistant or a team draws one face component in six named sizes, with the person's ink and hand and a state that never relies on colour."
tags: ["roadmap", "DG-664"]
timestamp: "2027-01-01T18:34:50Z"
status: "done"
mcp: "n/a: a display component; no hosted capability changes"
---

# One face for every person

## Goal

Every place that shows a person, an assistant or a team draws one face component in six named sizes, with the person's ink and hand and a state that never relies on colour.

## Why it matters

The [status note](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md) found one shared avatar with 70 uses, but faces that are pale and alike, eight sizes set by hand, four places that draw a person their own way, four ways to stack faces and two states. Live editing needs states and an assistant's face that do not exist. Owner decision P3 of 2026-12-31: eight inks and four hands.

## Milestones

- [x] `PersonFace` replaces `PersonAvatar` (`src/managed/person-avatar.tsx`), on the library's `Avatar`. It takes the person's id and name, a `size`, a `kind` (person, assistant, team, invited, gone), an optional `state`, and for an assistant the person it works for and whether it writes in pencil. Sizes are six names for 16, 20, 24, 32, 48 and 64 px; no other size and no size by class name. Proof: unit tests render every kind and state; `scripts/tests/person-surfaces-avatars.test.mjs` fails on a face sized by class name
- [x] Eight inks: `INK_COUNT` in `src/comments/marks/ink.ts` becomes 8, and the eight are colours of their own that a pack sets in its theme, light and dark, with the same hue per index in both (owner decision 2026-12-31). `--comment-ink-0` to `--comment-ink-7` in `src/index.css` read the theme's tokens; a pack that defines none falls back to a set of chart tokens that passes the same limits. Every ink clears 3:1 for the stroke on the canvas and 4.5:1 for the initials, stays apart from the grey of a resolved thread, and is never the value of the error, warning or success token. `docs/organization-pack.md` documents the tokens. Proof: the token test (`scripts/tests/comment-marks-shapes.test.mjs`) computes all eight and the fallback from the theme files in both themes. If a colour does not pass, stop and report; do not loosen the test
- [x] The hand: each person has one of four ring shapes (round, open, heavy, double) from the same hash of the id, independent of the ink, so the same person looks the same on every surface and in every browser. Proof: unit test on fixed ids; the four hands can be told apart at 24 px in both themes (walk screenshot), and the item's log records the smallest size at which they are drawn
- [x] States are drawn as shape and badge, never as colour alone: here, editing, typing, idle, away, follows you, you follow, reconnecting, out, and for an assistant reading, writing, suggesting, waiting, paused. Below 20 px a face has no badge and no second ring. Proof: unit tests; walk screenshots in both themes
- [x] The other kinds: an assistant is a square with a spark in its person's ink, solid in pen and broken in pencil, and can be shown with its person; a team; an invited person (dashed, no initials); a person who is gone (struck through); a loading face that is not a grey disc. A missing picture gives initials: the first letters of the first and last word, one letter for a single name, by grapheme so names in any script work; a long name never widens a face. Proof: unit tests with the names of the prototype
- [x] `FaceStack` is the one way to stack faces: editors with rings, then a hairline, then readers smaller and without rings, then a count. Hovering a face never moves the others under the pointer. It replaces the hand-built list in `src/presence/presence-avatars.tsx`, the `AvatarGroup` uses in comments and on project cards, and the cluster on a comment mark (`src/comments/marks/comment-chip.tsx`). Proof: unit tests; walk screenshots of the tab strip and a comment card
- [x] Every use is moved to a named size: 16 stays 16; 18 and 20 become 20; 24 stays; 28, 32 and 36 become 32; 40 becomes 48. Three of the four places that draw a person their own way use the face: the sidebar footer (`src/shell/access-section.tsx`, composed in Atlas from the library's exported parts, owner decision 2026-12-31), the story board's "By" (`src/story-player/explore/story-board.tsx`) and a table's person cell (`src/managed/tables/table-cell-editors.tsx`). The profile preview in Settings stays the editor of the picture. Proof: the person-surfaces test; walk screenshots of each place whose size changed
- [x] Motion: the ring draws once when a face appears, loops while editing, and the typing dots move. All of it stops with the system setting for reduced motion and with a "quiet" value the face reads from context ([DG-660](/Roadmap/DG-660-live-documents/item.md) sets that value from the view level). Proof: unit test with both switches
- [x] A face standing alone carries the person's name and state for assistive technology; beside a written name it stays decoration, as today. Proof: unit test
- [x] Only states Atlas knows today are wired: the ring on the person editing (the lock holder) and the pencil grey of a resolved thread. Every other state is a tested prop that a later item wires. Proof: no surface shows a state it cannot know (review of the diff)

## Mockups

The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html): "The pen and the hand", "Assistants: pen or pencil", "Every state a face can be in", "The stack", "Everywhere else a person is named". Pictures per state come from [DG-663](/Roadmap/DG-663-people-parts-contract/item.md); until then the prototype is the target.

## Scope

In: the face, the stack, the inks and hands, the move of every use.

Out: the name and card on hover ([DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md)); any server change; wiring of states that need presence ([DG-660](/Roadmap/DG-660-live-documents/item.md), [DG-672](/Roadmap/DG-672-presence-beyond-the-open-asset/item.md)); the guest mark, which is a prop without a use until Atlas shares with people outside the organization.

A visible change: a person's colour may change once, because the ink now comes from eight instead of six. Comment marks follow, since they read the same function. `subjects.marker_color` stays as it is and unread. The release notes say so.

**Size:** M: one to two weeks.

**Needs:** nothing. It can start now.

**Needed by:** [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md), [DG-660](/Roadmap/DG-660-live-documents/item.md). The agent mark of [DG-635](/Roadmap/DG-635-agent-identity-keys/item.md) should be this item's assistant face when both exist.

## MCP

None: a display component; no hosted capability changes.

## Test / gate

`pnpm gate`; the unit files this item writes or changes; the walk steps that show faces whose size or stack changed, with `--only`. The builder lists them with time estimates first.

## For the coding agent

- Build from this item. The [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html) shows behaviour and words, never code to copy. Its colours and pictures are examples: every value comes from the theme.
- Compose on the component library (`@elabs-ai/components-ui`) and style with tokens only. If the library cannot do something, report it; do not patch the package.
- `.claude/rules/ui-controls.md` holds: one accent per screen, a labelled control is the gray plate with two words at most, every other control is a bare icon with its name in the tooltip, a badge has a fill and no border, a state is shown once.
- Say "assistant", never "agent" or "bot", on screen.
- Build and check in hosted mode (`pnpm dev`). Follow `.claude/CLAUDE.md`: list the checks with time estimates first, fail-without-fix proof for every bug-fix test, one squash commit, READY to the supervisor.
- Run `pnpm words:check` before READY: this work adds text.
- The prototype draws its rings with generated paths. Take the idea, four shapes that differ in start, gap, weight and turns; write the component's own.
- Do not change how the ink is chosen beyond the count: one function, `personInk`, stays the only source of a person's colour.
- The library's `NavUser` cannot show a round face. Atlas composes the footer from the library's exported parts (owner decision 2026-12-31): no patch, no copied library file, no import of internals. It returns to `NavUser` once the library accepts a face there; the wording of that request is in the log.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md): [coverage review and owner decisions P1 to P8](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-people-kit-coverage.md), [status of the people components](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md), [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html)
- [Delivery plan](/Roadmap/plans/2026-12-31-people-parts-plan.md)
