---
type: "Research Output"
title: "Home: concept"
description: "Why today's hosted Home falls short, the rule the new page follows (Home shows what changes over time; the sidebar shows what exists; search finds everything), the three person states one layout serves, each slot with when it shows and where its data comes from, what is removed, and the points the owner has not ruled on with the default taken."
tags: ["research", "output", "RS-39"]
timestamp: "2026-11-30T18:45:00Z"
status: "review"
---

# Home: concept

## 1. Findings on today's page

Read on the production deployment on 2026-11-30 at 1440 by 900, and in `src/managed/managed-home.tsx`.

1. **Only the hero is not already elsewhere.** Band 03 "Library" is nine links to places the sidebar lists (Diagrams, Components, Templates, Catalog, Products, Personal, Shared with me, Reviews, Trash). Band 04 "Folders" draws the Personal and Shared folder lists the sidebar tree already shows.
2. **Recents live in one browser.** `src/managed/recent.ts` keeps at most 12 entries in account storage of the browser. A second device starts empty, and a document an assistant created or changed through MCP never appears until the person opens it by hand. The server already records every view per person (`asset_views`, migration 041) and marks revisions made through MCP (`revisions.revision_kind`, migration 042).
3. **The cards carry no information.** A Markdown document and a story have no cover, so five of six cards showed the same glyph. Each card repeated "Draft", "You" and "0 views in the last 30 days"; dates were absolute and cut off; eight kind filters stood over twelve items.
4. **Nothing says what waits on the person.** Review requests, mentions and takeover requests reach the bell only. One template release (`template-published`) is one inbox row per story that follows it: six unread rows for one event.
5. **A new user gets no start.** With nothing opened, band 02 shows recently changed Public diagrams, then the same nine links. There is no path to a first asset and no word on connecting an assistant.
6. **The first row is cut at the fold.** The hero band is 456 px tall at this size.

## 2. The rule

Home shows what changes over time: the work a person touched, what waits on them, what moved around them. The sidebar shows what exists. Search finds everything. A band earns its place on Home only if neither of the other two already does its job.

It is one layout. Its slots fill by what the person has, so a first visit looks like every later one.

## 3. Person states

Decided by the server's facts, never by browser storage.

| State | Rule | What leads |
| --- | --- | --- |
| New user | Owns no document and the recent read is empty | Start here |
| Reader | Owns no document, the recent read has entries | New in Public |
| Author | Owns at least one document | Continue |

The setup list (section 5) shows in any state until every step is done or the person hides it.

## 4. Slots

The page is the hero, then two columns: a main column and a side column. Below about 960 px of content width the columns stack (section 6).

| Slot | Shows when | Content | Data | Item |
| --- | --- | --- | --- | --- |
| Hero | Always | Greeting, search field (opens the search modal), New asset as the one accent control, a quiet "Start from a template" | Session, profile | DG-489 |
| Announcement | An administrator marked one for Home and the person has not dismissed it | One line with a link and Dismiss | Announcements (DG-312) | DG-494 |
| Continue | Author | Three cards: the last things the person or their assistant worked on, each with a cover, kind and place, and one line saying why it is there | Recent read | DG-487, DG-489 |
| Pinned | The person has pins | Up to eight tiles in the person's order | Pins | DG-493 |
| Earlier | Author, more than three recent entries | Dense list: kind, title, place, last action; one kind filter including "By assistant" | Recent read | DG-487, DG-489 |
| New in Public | Always (leads for a reader) | Four cards, featured first; for a reader the featured item is a wide card | Library listing, featured | DG-489, DG-492, DG-494 |
| Continue reading | Reader | List of what they opened, with "Updated since you read it" | Recent read | DG-492 |
| Products | Reader, and the server has products | Tiles | Product listing | DG-492 |
| Start here | New user | Three cards: ask your assistant, start from a template, bring what you have | None | DG-491 |
| See what good looks like | New user | One approved example per kind | Public, Examples | DG-491 |
| Needs you | Always in the side column (zero on a quiet day) | Open items, one row per cause, one action each | Needs read | DG-488, DG-489 |
| Since your last visit | Always in the side column | Shares received, changes in shared folders, followed projects, watched documents, product updates | Since read | DG-488, DG-489 |
| Your published work | The person has publications | Three rows: views, open comments, used in | Published read | DG-495 |
| Get set up | New user, and any person until done or hidden | Four steps with progress | Setup facts | DG-491 |
| Shared with you, Active projects | New user | Short lists | Existing reads | DG-491 |

**Needs you is not the inbox.** The inbox is the log of what happened and knows read and unread. Needs you holds only what still waits on the person and keeps a row until its cause is dealt with. One cause is one row: a template release that touches six stories is one row with the count.

**Continue says why.** Each card's last line names the reason: "You edited it 2 hours ago · unpublished changes", "New for you · your assistant edited it yesterday through MCP", "You edited it on Friday". No "Draft", owner or view count on a person's own work.

## 5. Removed, and why

- **Library band.** Every link is in the sidebar. Reviews surfaces through Needs you; Trash has no place on Home.
- **Folders band.** The sidebar tree. Pins replace the part of it people used: a few places chosen by the person.
- **"Start something" on the author's page.** New asset in the hero opens the create dialog with the kinds; a second row of the same choices was noise.
- **Numbered eyebrows on bands.** Bands now show by state, so the numbers would skip. The hero keeps "01 / YOUR ATLAS".
- **Eight kind chips, the "Draft" badge, the owner line and the view count on own work.**

## 6. States the page must hold

- **Quiet day.** Needs you keeps its place with a zero and no body, so the page does not jump. Since your last visit says "Nothing changed since" and the date.
- **Loading.** Each slot loads on its own and shows a skeleton in its final shape. No slot waits for another.
- **One slot failed.** The slot says what could not load and offers "Try again". Everything else stays usable.
- **Narrow.** One column in this order: announcement, Needs you (two rows, then "N more in your inbox"), Continue, Pinned, Earlier, Since your last visit, New in Public, Your published work. The hero drops the drawing and keeps the hairline elements.

## 7. The hairline elements and the join under the hero

Owner rulings of 2026-11-30 ([notes](../notes/2026-11-30-owner-review-of-home.md)). The tick ruler, the dashed rails, the registration crosses with their fading seams, the drafting arc with its dotted lines and the corner crop marks stay. No straight line, border or filled bar separates the hero from the band below: the join is the seam that is inked only where it meets the rails. Crop marks frame tiles a person goes to (Pinned, Products) and, on the new user's page, the one recommended card.

## 8. Colours and CSS follow the theme

Owner ruling of 2026-11-30. The prototype's colours are an example: the hosted light theme as read that day, and an approximated dark set. They are not the design. In the application every colour, type size, radius, shadow and line measure comes from a theme token or an existing utility; nothing is copied from the prototype and no token is added. The [build specification](./2026-11-30-home-build-spec.md), section 4, holds the map. The page has to look right in every shipped theme, light and dark.

## 9. Open points, with the default taken

The owner approved the canvas as a whole; these were not ruled on one by one.

| # | Point | Default |
| --- | --- | --- |
| O1 | Library and Folders bands leave Home | Yes |
| O2 | Search field in the hero in place of the description line | Yes |
| O3 | Recents on the server, including assistant edits | Yes |
| O4 | Band numbers dropped, hero eyebrow kept | Yes |
| O5 | Narrow order: Needs you before Continue | Yes |
| O6 | Crop marks: tiles to go to, plus the one recommended card on the new user's page | Yes |
| O7 | The dark theme was not reviewed | Judge it in the application with the shipped dark themes, at the end of DG-489 |
| O8 | Featured is limited to two publications | Yes |
| O9 | Pins are limited to eight | Yes |

## 10. Not in this concept

A full activity feed, usage charts on Home, a product tour, changes to the sidebar, the Explorer, the inbox popover or the search modal (RS-38).

# Citations

- `src/managed/managed-home.tsx`, `src/home/landing-parts.tsx`, `src/managed/recent.ts`, `src/managed/managed-landing.ts`, `src/managed/inbox.ts`, `src/managed/starter-content.tsx`.
- `server/managed/migrations/041-asset-views.sql`, `server/managed/migrations/042-revision-kind-digest.sql`.
- Hosted deployment, Home and the inbox, as read on 2026-11-30.
- [Owner review notes](../notes/2026-11-30-owner-review-of-home.md); [prototype](./home-prototype.md); [build specification](./2026-11-30-home-build-spec.md); [draft contract](./2026-11-30-contract-home-reads.md).
