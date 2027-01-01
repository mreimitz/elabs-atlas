---
type: "Research Note"
title: "Lineage explorer and filter tree: the design, the decisions and what the server must answer"
description: "How a person explores lineage without limit: start at your asset, open parts and uses of any card in either direction, see at every end what is still behind it, and narrow the whole lineage with a filter tree (standing, owner, kind, place, last changed, reused). Records the rules, the decisions taken under the owner's delegation of 1 January 2027, the answers the read facade must give, acceptance criteria for the build, what was tested in Chrome on the third prototype, and what is not built."
tags: ["research", "note", "RS-53"]
timestamp: "2027-01-01T16:30:00Z"
status: "review"
---

# Lineage explorer and filter tree: the design, the decisions and what the server must answer

1 January 2027. File: `outputs/prototype/asset-lineage-explorer.html` (one HTML file, 480 lines, no build step, invented data, 65 assets).

## 1. Why this note exists

The second prototype walks five fixed assets. The owner asked two things after it: how a person explores from their own asset through neighbours without limit, and how a filter tree on the left focuses the graph on certain elements (people, kinds, age, figures). He added that a card must show whether it holds more to explore. He then delegated product ownership and the design lead for this feature ("you are the product owner and lead designer for this feature"). The decisions below were taken under that delegation. They are his to overturn, and they are not owner decisions in the sense of the project instructions.

## 2. The explorer in ten rules

| # | Rule | Why |
| --- | --- | --- |
| E1 | **Every end of a card says what is still behind it.** `9 ›` is nine assets not on the map. A tick is nothing behind. With a filter on, `2 of 9 ›` is two matches among the nine. After a first opening the end reads `+24 ›` | One look answers "is there more, and is it worth opening" |
| E2 | **Columns are steps.** The asset you look from is the middle; each column is one step before or one step on. Opening an end only adds cards to the next column | The direction of a change stays left to right at any depth |
| E3 | **Nothing on the map moves when an end is opened.** New cards take free places near the card they came from. The map may pan to show them | A person keeps their bearings; tested: no card changes its place |
| E4 | **Each asset appears once.** A second route to it is a second line, not a second card | Depth is bounded by real assets; a shared source shows as a diamond |
| E5 | **An end opens eight at a time**, ranked: matches first when a filter is on, then assets that need review, then the most reused. The map holds 60 cards | A hub of 35 or 14,000 uses never floods the map; 60 is the default node budget of the performance design |
| E6 | **A card beside your asset has a dashed frame.** It is on the map but no change passes between it and your asset (another asset that builds on the same part) | Siblings are the discovery; they must not read as "my change reaches this" |
| E7 | **Selecting a card lights the way and says one sentence**: reaches, through what; or stops, at what, because it holds a version or keeps a fixed copy | This ties exploring to governance: it is the reach of the next publication |
| E8 | **"Look from here" makes any card the middle.** A line of where you looked from leads back | Unlimited walking without an ever-growing map |
| E9 | **Lines carry the link**: plain follows; a bar with the version is held; dotted is a fixed copy; long dashes marked "via 2" are hidden assets on the way | Two words stay on screen, follows and held; the rest is drawn |
| E10 | **Assets the viewer may not open are a hatched card with a number**, never a name | Decision 1 below |

## 3. The filter tree in eight rules

| # | Rule | Why |
| --- | --- | --- |
| F1 | **The tree counts the whole lineage, not the opened cards.** "65 assets, 11 on the map" | It is the table of contents of a graph nobody has opened yet |
| F2 | **Ticks inside a group widen; groups narrow each other.** Each row shows how many assets it would give with the other groups as they are | The usual behaviour of a filter; no dead ends |
| F3 | **Groups:** Standing, Owner, Kind, Place (a real tree of folders), Last changed, Reused. Later: Link (follows, held, fixed copy) and Views | The owner's list: people, kinds, age, figures |
| F4 | **The rest is dimmed by default.** "Hide the rest" is one press away | Dimming keeps the shape; hiding is calmer but can mislead about distance |
| F5 | **Hiding keeps the columns and bridges the gaps.** A hidden asset between two visible ones becomes a dashed line marked "via 1" | The map stays true about how a change travels |
| F6 | **Your own asset is never dimmed or hidden** | The anchor |
| F7 | **"Open the paths to what matches"** opens only the routes that lead to matches, nearest first, twelve at a time | The filter drives the exploring: "where in my lineage are the problems" |
| F8 | **Saved views first:** Needs review, Not mine, Gone quiet, Hubs. A person's own saved views come later | Most people will not build filters by hand |

## 4. Decisions taken under the delegation

The eight decisions of the [lineage concept](../outputs/2027-01-01-lineage-concept.md), section 8, are all decided as option a. Four of them change something the owner or the contract said before; they are marked. The owner confirmed those four later that day ([owner decisions](2027-01-01-owner-decisions-for-the-roadmap.md)).

| # | Decided | Changes an earlier rule |
| --- | --- | --- |
| 1 | True totals for owners and publishers, a rounded figure for readers, names and states only for what is readable | Yes: the contract rule "no inaccessible total counts" |
| 2 | The first release says it follows for stories, documents and boards; diagrams and tables say "fixed copy" | No |
| 3 | One hold covers every use of that part in my asset, plus "Hold everything" | Yes: "one block" of the Sites decision D66 |
| 4 | Publishing confirms only when the owner wrote or approved it | No |
| 5 | The reach check is a report in the first release, a gate later | No |
| 6 | A version that removes a used part is warned about and let through; users stay on the last version that had it | Yes: stories refuse this today for shared sections |
| 7 | "Lineage" for the view, "Taken back" for "Withdrawn", the copy field in the contract renamed | Yes: a rename in the contract |
| 8 | Existing Public assets get the author of the first publication as owner, after a reviewed list | No; it completes the owner's decision "the owner stays the author" |

New with this note: rules E1 to E10 and F1 to F8; the word on screen for a pinned diagram or a fixed table copy is "keeps a fixed copy"; the explorer and the first four filter groups belong to the first release (section 6).

Not decided here, because they are the owner's by a rule of the project: whether work on the reference rule may start before the DG-647 trial, and anything on the roadmap. No roadmap item was allocated.

## 5. What the server must answer

Proposed additions to the read facade `lineage` of the [backend design](2027-01-01-lineage-backend-design.md), section 5.1. PROPOSAL throughout; nothing exists.

| Need | Call | Answer | Cost note |
| --- | --- | --- | --- |
| Open one end (E1, E5) | `upstream` or `downstream` with `depth: 1`, `limit: 8`, `cursor`, and a new `filter` and `rank` | The existing node shape, plus for each node `behind: {parts: {total, matching}, uses: {total, matching}}`, plus `unreadable` as a number | `total` comes from the counters; `matching` is a count over one node's direct neighbours, which is bounded by the 60-embed and 99-pin limits upstream and needs an index downstream |
| Lines between cards already on the map (E4) | New argument `among: [documentId]` (up to 60) on the same verbs | Edges among those assets with their link state | One statement over `reference_edges` |
| The tree (F1, F2) | New verb `facets`: `documentId`, `filter` | Counts per group and value over the whole lineage, with `atLeast` when the 1,000-node limit of the performance design stops the count | The expensive one. One walk of the connected lineage, access applied before counting. To be measured before any promise (spike below) |
| Paths to matches (F7) | New verb `routes`: `documentId`, `filter`, `limit` (12) | For each match, the chain of assets from the root | Shares the walk of `facets`; cache the walk for the session |
| One sentence (E7) | None | Computed in the browser from the edges on the map | The server already says follows, held or cannot follow per edge |

Rules that follow from the honest-claim rules of the concept:

- `matching` and every facet count cover only assets the viewer may open. `unreadable` is a separate number and never enters a filter.
- A count that was stopped says so (`atLeast`), and the tree then reads "at least 200".
- "The whole lineage" means everything connected to the root in either direction. If that is too costly on real data, the fallback is "before and after the root only" (what a change can reach and what can change the root); siblings then enter the tree only once opened. The spike decides.
- The same verbs reach MCP in the same item (project rule for a new hosted capability). An assistant gets `facets` for free, which is also the cheapest way for it to ask "what in this lineage needs review".

Spike to add to the five of the performance design: **S6, the facet walk.** On the generated graphs G3 to G5, measure the connected-lineage walk with access applied, for 100, 1,000 and 10,000 assets, and the count per group. Question: does `facets` fit 100 ms at p95 for 1,000 assets, and where must it say "at least"?

## 6. Where it sits in the releases

Revised the same day by [Reuse people feel](../outputs/2027-01-01-reuse-people-feel.md): the explorer stays in the first release, the whole filter tree moves to the second. The table below is the earlier cut.

| First release | Second release |
| --- | --- |
| The explorer: open both ends of any card, eight at a time, the cap, the sentence, "Look from here" | "Open the paths to what matches" |
| The filter tree with Standing, Owner, Kind and Last changed; dim and hide | The groups Place, Reused, Link and Views |
| The four saved views | A person's own saved views; a link that carries a view |
| The list as the narrow and keyboard form of the same data | Zoom, fit and a small overview for large maps |

## 7. Acceptance criteria for the build

1. From any asset, a person reaches any connected asset by opening ends, with no page load between.
2. Every end shows the number still behind it; zero is a tick; with a filter on it shows matches and total.
3. Opening an end never changes the place of a card that is already on the map.
4. No asset appears twice. Every reference between two assets on the map is drawn.
5. An end opens at most eight assets per press; the map never holds more than 60 cards and says so when full.
6. Closing an end removes what only that end brought and nothing else.
7. The tree's counts are for the whole lineage and agree with the filter result; a stopped count says "at least".
8. Dimming and hiding never affect the asset a person looks from. Hiding keeps columns and draws "via n".
9. Selecting a card gives one sentence that names the asset where a change stops and why.
10. Everything works by keyboard; focus stays on the control that was pressed or its counterpart.
11. Nothing names or describes an asset the viewer may not open.
12. One opening costs one request; the tree costs one request per filter change.

## 8. What was tested on the prototype

Chrome (headless, driven by Playwright), 1 January 2027:

- Opening ends four steps on and two steps before, a hub of 35 uses in batches of eight, closing ends, the 60-card cap and its message: as designed, no overlapping cards.
- Places of cards on the map before and after three openings and one closing: none changed.
- The sentences for reaches, held, fixed copy and beside: correct for nine sampled cards.
- The four saved views, the place tree with a half-ticked parent, dim and hide with three bridges, "Open the paths" to twelve matches.
- Keyboard: Enter on an end opens it and keeps focus on its close control; Enter again closes; Space selects; Escape clears.
- "Look from here" by double-click, twice, and back through the line of where I looked from.
- Four widths (1440, 1000, 800, 390) in three themes: no console error, the page never scrolls sideways.

Not tested: a screen reader, other browsers, touch, real data, more than 65 assets.

## 9. Not built, and known weak points

- On a phone the map scrolls sideways. The drill-down list that is the real phone form is not built.
- No arrow-key walking between cards, no zoom or fit, no overview.
- Lines cross freely near a hub. Places are stable instead of tidy; that was chosen (E3).
- The groups Link and Views, a person's own saved views, and loading, empty and time-out states are not drawn.
- The ranking inside an end is a guess; nobody was asked.
- It is a separate file from the second prototype. The two share tokens, marks and words but not code.

# Citations

- The prototype: `planning/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/asset-lineage-explorer.html`.
- This topic: [lineage concept](../outputs/2027-01-01-lineage-concept.md), [backend design](2027-01-01-lineage-backend-design.md), [performance design](2027-01-01-lineage-performance-design.md), [experience design](2027-01-01-lineage-experience-design.md), [prototype changes](2027-01-01-lineage-prototype-changes.md).
- The owner's words are from the conversation of 1 January 2027 and are not in the repository.
