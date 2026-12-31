---
type: "Research Note"
title: "People in the interface: status of every component that shows a person"
description: "What Atlas has today for showing people: the shared avatar, the hover card, the people picker, the comment components, the faces in the tab strip, and every place that draws a person its own way; what is consistent, what is not, and what live editing will need that does not exist. Read from the code on 2026-12-31 and from the walk screenshots of 2026-11-29."
tags: ["research", "note", "RS-17"]
timestamp: "2026-12-31T15:33:44Z"
status: "draft"
---

# People in the interface: status of every component that shows a person

Asked for by the owner on 2026-12-31, before a new concept for how Atlas shows people. Read from
the code on main at `da34e4083`. What it looks like comes from 14 screenshots of the browser walk
of 2026-11-29 (`.local/proof-4d2d7952-walk-evidence/`, git-ignored, so named as text); they are a
month older than the code. Nothing was changed.

## Summary

- **There is one shared avatar and it is used almost everywhere:** `PersonAvatar`, 70 uses in about
  50 files. One colour per person on every surface, one people picker, one comment system.
- **Four places draw a person their own way**, and two of them look different on screen.
- **The hover card exists but is rare:** 6 places, against 68 without. Elsewhere a face is decoration: it cannot
  be focused, hovered or clicked.
- **A person is thin:** an id, a name and an optional picture. No role, no team, no state, no
  assistant.
- **People are small and pale:** mostly 16 to 24 px discs of initials on a light wash. Nothing
  moves.
- **Live editing needs parts that do not exist:** a face as a button, a state on a face, an
  assistant's face, a cursor label, more than six colours.

## What a person is

| Field | Where it comes from | Notes |
| --- | --- | --- |
| Id | `subjects` | everything hangs on it |
| Name | the directory, or the person's own in `subject_profiles` | read-only with a directory account |
| Picture | uploaded by the person in Settings (PNG, JPEG or WebP, at most 512 KB), served at `/api/avatars/<id>` | no picture: initials. A miss is remembered for the page's life |
| Colour ("ink") | a hash of the id picks one of six theme tokens (`src/comments/marks/ink.ts`) | owner decision 2026-10-29: one colour everywhere; two people may share one |

Not held: job title, team, email on the card, time zone, online or away, what the person is working
on, whether a write came from an assistant ([DG-635](/Roadmap/DG-635-agent-identity-keys/item.md)
is planned).

## The components

| Component | File | What it draws | Uses |
| --- | --- | --- | --- |
| `PersonAvatar` | `src/managed/person-avatar.tsx` | A round face on the library's `Avatar`: the picture, else initials in the person's ink as a light wash. Marked as decoration (`aria-hidden`) | 70 in about 50 files |
| `PersonCardAvatar`, `PersonCardDetails` | `src/managed/person-card.tsx` | A 20 px face as a button; hover, focus or tap opens a card with a 40 px face, the name and one line on how the person relates to the item. It fetches nothing | 6 in 4 files |
| `PeoplePicker` | `src/managed/people-picker.tsx` | The one search field for finding a person: Share, Change owner, project people, publication people, Invite, Handover, a table's person cell | every place that finds a person |
| `AuthorAvatar` | `src/comments/thread-card.tsx` | `PersonAvatar` at 32 px, 24 px for a reply; pencil grey once the thread is resolved | comments, reviews |
| `ParticipantStack` | `src/comments/thread-card.tsx` | Faces of a thread's writers on the library's `AvatarGroup`, "+N" after three or five | comment cards and panel heading |
| `PresenceAvatars` | `src/presence/presence-avatars.tsx` | Who has the open asset open, in the tab strip: a hand-built stack of at most four 24 px faces and "+N"; the person editing has a ring in the accent colour | `src/shell/doc-tabs.tsx` |
| `EditingBanner` | `src/presence/editing-banner.tsx` | "X is editing" with "Ask to take over" | the open asset |
| Comment mark chip | `src/comments/marks/comment-chip.tsx` | Faces on a hand-drawn mark in the person's ink, with a count | diagrams, documents |
| Comment composer | `src/comments/comment-composer.tsx` | The writer's face and name, "@" to mention a person or a group | comments |

## Where people show

| Surface | Drawn with | Size | Card on hover |
| --- | --- | --- | --- |
| Sidebar tree, owner at a row's end | `PersonCardAvatar` | 20 px | yes |
| Reference picker; story studio chooser and section | `PersonCardAvatar` | 20 px | yes |
| Tab strip, who has it open | `PresenceAvatars` | 24 px | no (a browser tooltip with the name) |
| Comments: card, reply, panel, marks, composer | `AuthorAvatar`, `ParticipantStack`, chip | 24 to 32 px | no |
| Reviews: proposal list and entry | `AuthorAvatar` | 24 to 32 px | no |
| History timeline, compare header | `PersonAvatar` | 16 to 20 px | no |
| Inbox rows | `PersonAvatar` | 24 px | no; an entry about an event has no face |
| Explorer: rows, cards, details panel | `PersonAvatar` | 16 to 24 px | no |
| Search: result rows and preview | `PersonAvatar` | 16 to 20 px | no |
| Access dialog, owner, publish dialogs | `PersonAvatar`, `PeoplePicker` | 16 to 24 px | no |
| Document reader: hero byline, masthead | `PersonAvatar` | 20 to 24 px | no |
| Product and project pages, project cards and board | `PersonAvatar`, `AvatarGroup` | 20 to 36 px | no |
| Administration: users, invite, handover; announcements; feedback; trash; Design area; Home | `PersonAvatar` | 16 to 32 px | no |
| **Sidebar footer, the signed-in person** | the library's `NavUser` (`src/shell/access-section.tsx`) | a rounded **square** | its own menu |
| **Settings, Profile** | the library's `Avatar` directly (`src/settings/profile-section.tsx`) | 64 px | no |
| **Story board, "By"** | the library's `Avatar` directly (`src/story-player/explore/story-board.tsx`) | 20 px, initials only: no picture, no ink | no |
| **Table, a person cell** | its own grey chip of initials (`src/managed/tables/table-cell-editors.tsx`) | 20 px: no picture, no ink | no |

The four rows in bold do not go through the shared avatar.

## Findings

1. **A sound base.** One avatar, one colour rule, one picker, one comment system. The owner's rule
   of 2026-12-19, a face wherever a person is named, is largely met.
2. **Four exceptions.** The sidebar footer shows the signed-in person as a rounded square while
   every other face is round. The story board and table cells show grey initials with no picture
   and no ink, so the same person looks different there. The profile preview in Settings is a
   fair exception: it is the editor of the picture.
3. **No size scale.** Eight sizes are set by hand through class names: 16, 18, 20, 24, 28, 32, 36
   and 40 px. At 16 and 18 px the initials are about 9 px high and hard to read.
4. **The hover card is not a shared behaviour.** Six places have it. In the other 68 the face is
   marked as decoration and does nothing.
5. **The card says little:** a face, a name, one line. By design it fetches nothing, so it cannot
   say who the person is, what they own or whether they are here.
6. **Faces are pale and alike.** Without a picture a face is a light wash of one of six inks. In
   the screenshots most faces read as the same pale blue-grey. In the neutral theme several of the
   six inks are near-identical, read from the tokens (see the
   [concept](../outputs/2026-12-31-live-drafts-concept.md), section 5).
7. **Four ways to stack faces:** the tab strip's own list, the library's `AvatarGroup` in comments
   and on project cards, and the cluster on a comment mark. Overlap, ring and "+N" differ.
8. **Two states only:** a ring in the accent colour for the one person editing, and pencil grey
   for a resolved thread. No online or away, no "typing", no "you", no assistant.
9. **Presence lives in one place:** the tab strip of the open asset. The tree, Home, cards and
   search never show who is in an asset now.
10. **Nothing moves.** The avatar, the card and the tab-strip faces carry no transition of their
    own: faces appear and vanish.
11. **Comments are the richest part:** card with face, name, time, number, anchor and Reply;
    participants; hand-drawn marks in the person's ink; mentions of people and of two groups; a
    Mentions filter.

## What live editing needs that is missing

From [DG-660](/Roadmap/DG-660-live-documents/item.md) and the
[prototype](../outputs/prototype/live-collaboration-prototype.html):

| Needed | Today |
| --- | --- |
| The faces in the tab strip as a button that opens the people list | a plain list, not focusable |
| A state on a face: editing in the person's own ink, following, away, paused | one ring, in the accent colour |
| An assistant's face, told apart from a person's, tied to its person | nothing |
| A cursor label and a selection in the person's ink | comment marks use the ink; nothing for cursors |
| A card that says where the person is and offers Follow, Pause, hide | the card has no controls |
| Colours for 16 editors in one draft | six inks, shared by hash |
| Names spoken for screen readers, never colour alone | faces are hidden from assistive technology; the name beside them carries it |
| One way to stack faces with "+N" | four |

## Not checked

- The live installation: it asks for a company sign-in, and I did not sign in. The local dev
  server on port 6181 did not answer.
- The hover card on screen, phones, and most of the dark theme (one dark screenshot looked at).
- How a mention is drawn inside a posted comment.
- Whether any picture comes from the directory by itself; the code read here only serves uploaded
  pictures.

# Citations

- [Shared avatar, replaced by the one face with DG-664](../../../../src/managed/person-face.tsx), [hover card](../../../../src/managed/person-card.tsx), [people picker](../../../../src/managed/people-picker.tsx), [inks](../../../../src/comments/marks/ink.ts).
- [Comment cards and participants](../../../../src/comments/thread-card.tsx), [mark chip](../../../../src/comments/marks/comment-chip.tsx), [composer](../../../../src/comments/comment-composer.tsx).
- [Tab-strip faces](../../../../src/presence/presence-avatars.tsx), [editing banner](../../../../src/presence/editing-banner.tsx), [tab strip](../../../../src/shell/doc-tabs.tsx).
- [Sidebar footer](../../../../src/shell/access-section.tsx), [profile settings](../../../../src/settings/profile-section.tsx), [story board](../../../../src/story-player/explore/story-board.tsx), [table cells](../../../../src/managed/tables/table-cell-editors.tsx).
- [Profile table](../../../../server/managed/migrations/013-subject-profiles.sql), [profile routes](../../../../server/managed/routes/profile.mjs).
- [Live documents](/Roadmap/DG-660-live-documents/item.md), [agent identity on keys](/Roadmap/DG-635-agent-identity-keys/item.md), [concept](../outputs/2026-12-31-live-drafts-concept.md), [prototype](../outputs/prototype/live-collaboration-prototype.html).
