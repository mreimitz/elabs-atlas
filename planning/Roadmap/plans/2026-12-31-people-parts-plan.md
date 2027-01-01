---
type: "Roadmap"
title: "People in the interface: delivery order and dependencies"
description: "Delivery order of DG-663 to DG-672: the contract and design target, one face for every person, the name and card, person facts, the Active or Out status, who has seen an asset, comment reactions and assignment, team mentions and grouped notifications, the profile panel, and presence beyond the open asset. The face and the card come before live documents (DG-660). Nothing is shipped."
tags: ["roadmap", "plan"]
timestamp: "2027-01-01T18:34:50Z"
status: "planned"
---

# People in the interface

**Place in the order (owner decisions 2027-01-01):** Round 3, lane A. DG-663 and DG-665 run straight after the project picture (R2-A), because live documents need DG-665. See the [implementation plan](2027-01-01-implementation-plan.md).

The owner chose the Ink direction on 2026-12-31, answered eight decisions (P1 to P8) and asked for the roadmap items. Nothing here is shipped; every item is `planned`.

Research: [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md), above all the [coverage review](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/2026-12-31-people-kit-coverage.md) with the decisions and what each part needs from the server, the [status of the people components](/Research/RS-17-collaboration-comments-history-reviews-views/notes/2026-12-31-people-components-status.md) and the [Ink prototype](/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html), which is the design target.

## Delivery order

| Level | Item | Needs | What it delivers | MCP | Size |
| --- | --- | --- | --- | --- | --- |
| 0 | [DG-663](/Roadmap/DG-663-people-parts-contract/item.md) Contract and design target | none | The person view, every operation and MCP verb, the open questions put to the owner, a picture per state | n/a | M |
| 0 | [DG-664](/Roadmap/completed/DG-664-one-face-for-every-person/item.md) One face for every person | none | One face in six sizes, eight inks and four hands, every state as a shape, one stack; all 70 uses moved | n/a | M |
| 1 | [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md) Name, card and people list | DG-664 | A face is a button: name, then a card that knows its place; the people list in the tab strip | n/a | M |
| 2 | [DG-666](/Roadmap/DG-666-person-facts-and-reach/item.md) Person facts | DG-663, DG-665 | Role, team, local time, account state; a message link in the card | in-item | M |
| 2 | [DG-667](/Roadmap/DG-667-status-active-or-out/item.md) Status: Active or Out | DG-663, DG-665 | Out with a return date, on every face | in-item | S |
| 2 | [DG-668](/Roadmap/DG-668-who-has-seen-an-asset/item.md) Who has seen an asset | DG-663, DG-665 | Names in "Seen by", a personal switch, an installation switch | in-item | M |
| 2 | [DG-669](/Roadmap/DG-669-comment-reactions-and-assignment/item.md) Reactions and assignment | DG-663, DG-665 | Four reactions; a comment for one person, in "What needs you" | in-item | M |
| 2 | [DG-670](/Roadmap/DG-670-team-mentions-grouped-notifications/item.md) Team mentions, grouped notifications | DG-663, DG-665 | Teams of up to 50 in a mention; inbox rows that group people | in-item | M |
| 3 | [DG-671](/Roadmap/DG-671-profile-panel/item.md) Profile panel | DG-666 | What you share with a person and what they did lately | in-item | M |
| later | [DG-672](/Roadmap/DG-672-presence-beyond-the-open-asset/item.md) Presence beyond the open asset | DG-660, DG-663, DG-665 | Who is where in the tree, on cards, in the picker; "is replying" | in-item | M |

```text
DG-664 -> DG-665 -+-> DG-666 -> DG-671
DG-663 -----------+-> DG-667
                  +-> DG-668
                  +-> DG-669
                  +-> DG-670
DG-664, DG-665 -> DG-660 (live documents) -> DG-672
```

DG-663 and DG-664 can start now and run in parallel with the live-editing spikes. The five items of level 2 are independent of each other.

## Why this order

- **The face first.** Every other item draws it, and so does live editing. It needs no server change, so it does not wait for the contract.
- **The card before the facts.** The card's places and its one rule for actions are built with what Atlas knows today. Each later item then adds its line or its action without touching the card's behaviour.
- **One contract for the server parts.** Six items add stored facts, operations and MCP verbs. They share one person view, so it is fixed once.
- **Before live documents.** [DG-660](/Roadmap/DG-660-live-documents/item.md) now needs DG-664 and DG-665, so its people list, states and follow are built from these parts and not a second time.
- **Presence last.** Showing who is where outside the open asset needs the presence channel that arrives with live documents, and has to hold for about 500 people online (D19).

## Where the decisions land

| Decision | Item |
| --- | --- |
| P1 a person sets Active or Out | DG-667 |
| P2 names in "Seen by", with a personal switch; P5 switched off means counted, never named; P6 now with one installation switch, the folder rule later | DG-668, and the folder rules of DG-660 |
| P3 eight inks, four hands | DG-664 |
| P4 profile panel, reactions, assigning a comment, message from the card | DG-671, DG-669, DG-669, DG-666 |
| P7 four fixed reactions | DG-669 |
| P8 a team of up to 50 can be mentioned | DG-670 |

## Assumed, not asked

Made while writing the items, each a line to overturn:

- The face and the card are built in Atlas on the component library's primitives, as the avatar is today, and not added to the library first.
- A guest mark waits until Atlas shares with people outside the organization.
- The status is set in the menu of the sidebar footer, the one place the signed-in person's controls live today, and not in a second card.
- A person's local time shows on a card only when their zone differs from the reader's.
- A reaction notifies nobody.
- Assignment is to one person, not to a team.
- A person's colour may change once when the inks go from six to eight.

## Owner steps

- Answer the questions DG-663 puts: Out's return date, the chat link template, names only for views after switching on, who appears under "not yet", whether an assistant may set its person Out, the off switch for announcements.
- Say where title and team come from (the stored SCIM attributes, the directory, the person's own profile). The decision of 2026-10-12, no colleague profiles asked for at sign-in, stays in force until then.

## Not in this track

- The four owner decisions of 2026-11-30 on the access dialog, general access, user administration and the shared mark. They are not turned into roadmap items here.
- Assistants as participants, their notes and pausing them: [DG-660](/Roadmap/DG-660-live-documents/item.md). The agent mark on keys: [DG-635](/Roadmap/DG-635-agent-identity-keys/item.md).
- Who wrote what and the contributors of a version: recorded by [DG-660](/Roadmap/DG-660-live-documents/item.md), drawn as the Ink prototype shows.

## Size

Rough estimates, not commitments: nine items of one to two weeks and one of under a week. The path to the card is two to four weeks; the five items after it can run side by side.
