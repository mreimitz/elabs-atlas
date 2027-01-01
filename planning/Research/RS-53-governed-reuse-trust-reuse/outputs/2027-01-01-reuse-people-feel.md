---
type: "Research Output"
title: "Reuse people feel: three moments, with lineage behind them"
description: "The improved concept for governed reuse and lineage, to be read first. It answers the owner's question 'why would my users still say: who cares?' by ordering the feature around the three moments when reuse pays a person back in the same minute: before you build (this already exists), before you present (is this still right) and after you publish (did it land, who uses it). Lineage becomes the place each moment leads to. Says what a person and an assistant see in each moment, the rules, what it builds on, the cold start, the one number that tests it, the revised release order, the decisions taken under the owner's delegation, and what is still open. With a working prototype of the moments."
tags: ["research", "output", "RS-53"]
timestamp: "2027-01-01T17:00:00Z"
status: "review"
---

# Reuse people feel: three moments, with lineage behind them

1 January 2027. This paper replaces the order of the two earlier concepts of this topic. Their content stands as depth: [governed reuse](2027-01-01-governed-reuse-concept.md) for the mechanisms, [lineage](2027-01-01-lineage-concept.md) for the view.

## 1. What was wrong

After the lineage view, the explorer and the filter tree were built as prototypes, the owner asked: "so why would my users still say: who cares?" The answer is that they would, for three reasons.

| Reason | Evidence |
| --- | --- |
| A map answers a question almost nobody has on a normal day. It is something a person pulls up; nothing pushes it | Data lineage is used the same way: at an incident or an audit |
| The map is nearly empty today | The live probe of this topic: three sampled assets were used in 0, 1 and 1 places; six of eight Public diagrams were drafts |
| It serves the owner of an asset. Most people are on the other side: they build from other people's work | The product's users are pre-sales, consulting, product and engineering staff who present and adapt |

The earlier papers were ordered by mechanism (trust, reuse first, change that travels, proof). A person does not meet a mechanism. A person meets a moment.

## 2. The concept on one page

**Reuse has to pay a person back in the same minute, at three moments. Lineage is where each of them leads when someone asks "where?".**

| Moment | What the person feels | What Atlas does | What they get in that minute |
| --- | --- | --- | --- |
| 1. Before you build | "Do I have to make this again?" | Shows what exists, best kept first, with one press to use it. An assistant is asked once and handed the call that uses it | An hour not spent; a part that stays current without them |
| 2. Before you present | "Is this still right?" | Says what changed since they last showed it, who stands behind each part, and offers to hold everything for today | Not being wrong in front of a customer |
| 3. After you publish | "Did it land, and does anyone use my work?" | Says where the version went, and once a week who built on their work, who asked for something and what is due | Update once; see the demand; get the credit |

Each moment feeds the next. Moment 1 creates references, so there is something to follow. Moment 2 makes following safe, so people leave it on. Moment 3 shows owners the demand, so they keep assets current, so the stamps in moment 1 are worth trusting.

One line per person:

| Who | The line |
| --- | --- |
| Someone building | Do not build what exists |
| Someone presenting | Never be wrong in front of a customer |
| A domain expert | Update once, see where it lands |
| Someone who runs the installation | One number: how much new work builds on existing work |

## 3. Moment 1: before you build

The owner's first pain: assistants build from scratch. The cause is cost. Creating is one call; finding, judging and referencing is five. The fix is to make reuse the cheapest path, for assistants and for people.

**A person.** The New dialog looks while they type a title. It lists up to three assets that exist, ranked by trust (confirmed before published before needs review, then by use), each with its owner, its standing, how many assets use it and the words it was found by. Three actions per row: **Use it** (a reference that follows), **Start from it** (a copy that knows its origin), **Ask the owner** (one sentence on what is missing). **Build new** is always allowed and never questioned.

**An assistant.** On create, and on the first write of each part, the server checks for a close published asset. If one exists, it answers once: what exists, who keeps it, its standing and its use, and the one call that places it. The assistant either uses it or repeats its call naming what it looked at and why that does not fit. The rule sits in the server, so it holds for every assistant, whatever its prompt says (owner decision of 1 January 2027: the server asks once).

**The reason is not thrown away.** "Partner prices are missing" goes to the owner of the asset as a request, counted with the same reason from others. One update by the owner then ends several rebuilt copies. This turns a refusal into demand the owner can see.

| Rule | Why |
| --- | --- |
| People are offered, assistants are asked | A person who is blocked leaves; an assistant that is not asked rebuilds |
| The check works on the unit that can be referenced (an asset, a scene, a section, a diagram, a table), not only on a title | Most reuse is of parts. A new story is an empty shell when it is created |
| Atlas says why it found something ("found by: pricing, overview"), never "identical" | Atlas calls no model; the match is by words and structure and must be honest about that |
| Only assets the person, or the person behind the key, may open are offered | The access rules |
| A passed offer needs a reason once per new asset, and the reason is stored | Cheap to give; valuable to the owner; a measure of wrong matches |

Builds on: the search index and its ranking, the acknowledgements the server already asks for, copies that know their origin, comments and the needs list, `component_matches` for the catalog. New: the check itself, the answer, the stored reason. It needs a spike on real data, because a wrong offer costs trust.

## 4. Moment 2: before you present

Following the latest version is the default (owner decision). For someone who presents, that is also the fear: a slide that changed overnight. This moment is what makes the default acceptable.

| Surface | What it says |
| --- | --- |
| A note on the deck | "3 parts changed since you last showed this (12 December)." Each with who, when, one line on what, and a before and after |
| One action | **Hold all for today.** The deck stays as it was last shown. The hold ends by itself at the end of the day and says so |
| The source line | Every reused part carries its owner and its standing, on the deck and on the slide |
| The check at Present | "3 of 4 parts are confirmed. Product shot needs review: Lena has not looked at it for 210 days." With **Ask Lena** and **Present anyway** |

| Rule | Why |
| --- | --- |
| Nothing here blocks presenting | A tool that stops someone ten minutes before a meeting is removed |
| A hold for today has an end; a hold without an end is a separate, deliberate action | A forgotten hold is how decks go stale |
| "Since you last showed it" counts from the person's own last presentation, or their last visit if they never presented | It is their risk, so it is their clock |
| The note appears on the deck and in the inbox; it is not a new channel | Atlas has an inbox and a changed-since-your-visit answer for documents |

Builds on: changed since your last visit (documents), the inbox, the presenter view, the stale-pins notice it replaces. New: the same answer for stories and boards, the hold, the check at Present.

## 5. Moment 3: after you publish

A domain expert keeps an asset current for one of two reasons: someone asks, or they can see that people depend on it. Today Atlas shows neither.

| Surface | What it says |
| --- | --- |
| The receipt, at publish | "12 assets follow and show it now. 2 hold an older version. 14 assets of 6 people in all." With **See where**, which opens Lineage |
| The weekly note, in the inbox | Used in 3 new assets, by whom. Shown 9 times in presentations. 1 request, with **Update it** and **Answer**. 1 asset due, with **Still true** |
| The loop | Whoever asked is told when the owner publishes, and their asset shows the change |

| Rule | Why |
| --- | --- |
| The note is private to the owner. No ranking of people | Credit motivates; a leaderboard is gamed and resented |
| Confirming is one press in the note | If "still true" costs more than a press, it will not be pressed |
| The receipt claims only what the server knows: follows, holds, keeps a fixed copy | The honest-claim rules of the lineage concept |
| Counts include assistants' assets and say so | The owner should see that machines build on their work too |

Builds on: the reach report stored with a publication (first release of lineage), the inbox and its e-mail setting, view counts, change notices. New: the weekly note, requests on an asset, the presentation count per part.

## 6. Where lineage sits now

Lineage is no longer the front door. It is what **See where**, a stamp and the mark in the asset bar open. The mark, the view, the explorer and the record stay as designed. What changes:

| Before | Now |
| --- | --- |
| The lineage view leads the first release | The three moments lead; the view ships with them as their destination |
| The explorer with a filter tree in the first release | The explorer (open the ends of any card) in the first release; the filter tree in the second |
| "Hold everything" in the second release | In the first release for stories, because moment 2 depends on it |
| The near-duplicate stop for assistants in the second release, without a design | First in the first release, with the design of section 3 |

## 7. The cold start

The graph is thin. Three things fill it, in this order.

1. **Moment 1**, from the first day, for everything new.
2. **Copies that already know their origin.** Atlas records where a copy came from. Each such copy gets "Use the original" (designed in the second prototype). This is the fastest way to turn existing content into references.
3. **A baseline before anything is built:** one read of the reference index on the hosted installations, so thresholds fit the graph that exists.

A list of near-identical assets for library owners comes later; merging is harder than offering.

## 8. The number

One number tests this concept, and it is the answer to "who cares":

**Reuse rate: the share of assets made in a month that build on at least one existing part.** Shown for people and for assistants separately, per installation and per folder.

| Guard | What it catches |
| --- | --- |
| Offers passed with a reason, as a share of offers | Matching that is wrong, or a library with a gap |
| Days from "needs review" to confirmed | Owners who do not come back |
| Presentations started with every part confirmed | Whether moment 2 is used |

If the reuse rate does not move, the moments are not working, whatever the map looks like.

## 9. The prototype

[reuse-moments.html](prototype/reuse-moments.html): one file, invented data, every button works. Five scenes: a person starts something new; an assistant starts something new (both paths); before you present; after you publish; the number. Tested in Chrome on 1 January 2027: every action in every scene, the required field of "Ask the owner", typing with the focus kept, two narrow widths in three themes; no console error, no sideways scrolling. Not tested: a screen reader, other browsers, touch.

The lineage prototypes stay as they are: [the view](prototype/asset-lineage-v2.html) and [the explorer](prototype/asset-lineage-explorer.html).

Where each piece sits on today's screens, and the workflows through them: [reuse in the current UI](../notes/2027-01-01-reuse-in-the-current-ui.md). It also corrects three points of this paper: story readiness, the Home slot "Your published work" and the pins notice already exist and are extended, not built new.

The build-ready cut of this release, with facts from the real schema that settle "last showed it" and the presentation count: [first-release contract draft](2027-01-01-first-release-contract-draft.md).

## 10. The first release, revised

| # | In the first release | Moment |
| --- | --- | --- |
| 1 | "This exists" in the New dialog and the picker; search ranked by trust | 1 |
| 2 | The server's one question to an assistant, with the call that uses the asset and the stored reason | 1 |
| 3 | Ask the owner: a request on an asset, visible to the next person | 1, 3 |
| 4 | The source line and stamp on every reused part | 2 |
| 5 | "Changed since you last showed it", Hold all for today, the check at Present, for stories | 2 |
| 6 | The receipt at publish, stored with the version | 3 |
| 7 | The weekly note with Still true | 3 |
| 8 | The mark, the lineage view and the explorer as the destination of "See where" | all |
| 9 | The reuse rate per installation and folder | proof |
| 10 | All of it over MCP in the same step | all |

Second release: the filter tree and paths to matches; the reach check as a gate; Replace; diagrams and tables follow; live travel on other people's screens; the list of near-identical assets.

Before any contract: the baseline read, the spike on matching (how often is an offer wrong on real content, and what does the check cost inside a write), and the spikes the backend and performance designs already name.

## 11. Decisions

Taken on 1 January 2027 under the owner's delegation of product ownership and design lead for this feature. They are his to overturn.

| # | Decided |
| --- | --- |
| M1 | The feature is ordered and described by the three moments. Lineage is their destination |
| M2 | People are offered and never blocked. Assistants are asked once per new asset (the owner's decision) and the answer carries the call that uses the asset |
| M3 | A passed offer's reason is stored and goes to the asset's owner as a request |
| M4 | The check runs on create and on the first write of each part that can be referenced |
| M5 | Nothing in moment 2 blocks presenting |
| M6 | "Hold all for today" ends by itself and moves to the first release for stories |
| M7 | The weekly note is private to the owner; there is no ranking of people |
| M8 | The reuse rate is the measure of the feature |
| M9 | The filter tree moves to the second release |

Still the owner's by a rule of the project: whether this work may start before the DG-647 trial, and anything on the roadmap. No roadmap item was allocated.

## 12. Open, and honest about it

- **Matching without a model.** Words and structure will miss things a person would see as the same, and offer things that are not. The spike decides whether the offer is good enough to ask assistants with. If it is not, the assistant gets the offer without the question until it is.
- **"Last showed it".** Whether Atlas records a person's presentations in a way this can read was not checked.
- **Presenting a publication or a draft.** Publications pin their references today. How that meets "follows, with a hold for today" was not rechecked for this paper and must be before a contract.
- **The presentation count per part** ("shown 9 times") needs a view recorded for a part inside a story. Not checked.
- **The weekly note can become noise.** It is sent only when something happened, and the owner can turn it off; whether weekly is the right beat is a guess.
- **No real user was asked.** The moments are reasoned from the owner's field and the probe, not observed.

# Citations

- This topic: [governed reuse concept](2027-01-01-governed-reuse-concept.md) (the mechanisms, B2 and B5 for moment 1, D1 for the number), [lineage concept](2027-01-01-lineage-concept.md), [explorer note](../notes/2027-01-01-lineage-explorer-design.md), [built today and a live probe](../notes/2027-01-01-built-today-and-live-probe.md) (the thin graph), [experience design](../notes/2027-01-01-lineage-experience-design.md) (sections 2e to 2g: trust marks, the receiving side, home and the inbox).
- `docs/managed-mcp.md`: `inbox` (DG-488), `document_changed_since_visit` (DG-379), `asset_stats` (DG-205), `component_matches`. `PRODUCT.md`: who the users are; the presenter view; "publications pin references".
- The prototypes: `planning/Research/RS-53-governed-reuse-trust-reuse/outputs/prototype/reuse-moments.html`, `asset-lineage-v2.html`, `asset-lineage-explorer.html`.
- The owner's words are from the conversation of 1 January 2027 and are not in the repository.
