---
type: "Research Output"
title: "Lineage: asset lineage as a core feature of Atlas"
description: "The concept for asset lineage as the visual face of governed reuse: one mark on every asset, one view (parts on the left, uses on the right, a change travels, a tick stops it), the reach shown before publishing and a replay of the record afterwards. Built from three specialist design passes (backend, performance, experience) and three critical reviews (a presales user, a product designer, an enterprise architect), with a working prototype in its second version. Says what a person sees, what the screen may honestly claim, what it stands on, how it stays fast, what it removes, the first release, and eight decisions, all taken on 1 January 2027 under the owner's delegation. A third prototype adds the explorer and the filter tree. Nothing is allocated or built."
tags: ["research", "output", "RS-53"]
timestamp: "2027-01-01T16:30:00Z"
status: "review"
---

# Lineage: asset lineage as a core feature of Atlas

**Read first:** [Reuse people feel](2027-01-01-reuse-people-feel.md). It reorders this feature around three moments and makes lineage their destination; this paper stays as the depth on the view.

**Owner decision, 1 January 2027:** the lineage view opens as a very large modal, from anywhere, as an overlay. Where it opens and what can be done from it: [reuse in the current UI](../notes/2027-01-01-reuse-in-the-current-ui.md), section 8.

Asked for by the owner on 1 January 2027: "make this a first class core feature of Atlas, from a backend, performance and UI/UX perspective", with several subagents from different perspectives. Three specialists designed it against the repository. A prototype was built. Three reviewers with other profiles attacked both. The prototype was rebuilt. This paper is the result in product terms; the depth is in the notes it names.

## 1. The idea on one page

Data lineage is a commodity. Nobody shows where a deck, a document or a diagram comes from, who stands behind each part, and where a change went. Atlas can, because its assets reuse each other by reference.

**One sentence to hold: parts are on the left, uses are on the right, a change travels from left to right, and a tick stops it.**

| The question | Where the eye goes | What answers it |
| --- | --- | --- |
| Can I trust this? | Left: what it is made of | Every part with its owner's face. What needs review is never folded away, also when it sits inside a part |
| What do I reach? | Right: where it is used | Every use, grouped by owner, before publishing |
| Has my change arrived? | It moves | A replay of what the publication reached: follows, held by someone, cannot follow and why |

The feature is called **Lineage**. Its sides are called **Made of** and **Used in**. Nobody reads "upstream", "dependency", "node" or "pinned".

## 2. What a person sees

| Surface | What it is | Where the detail is |
| --- | --- | --- |
| **The mark** | One dimension line in every asset's bar: `3 ├──■──┤ 14`. Made of 3, used in 14. It speaks in words only when something is wrong ("1 NEEDS REVIEW"), shows a tick when something is held, and opens Lineage | Experience design, 2a |
| **The Lineage view** | The asset shrinks into the centre of a drawing. Parts on the left, uses on the right by owner. What is fine is quiet and grouped; what is not fine is drawn. Copies sit below, the original above. A list shows the same facts and is the phone view | 2b, 3, 7 |
| **The publish check** | Before publishing: who and what the change reaches, by owner, with faces; what is held; what cannot follow | 2d |
| **The replay** | After publishing, the record plays: a token per line, landing or parking at a tick. The summary stays on a ruler | 2c, 6 |
| **The source line** | Under every part inside another asset: where it comes from, whose it is, which version, and a stamp only when it is not fine | 2e |
| **The change card** | For the owner of an asset whose part changed: before and after as their asset shows it, and Hold | 2f |
| **Hold everything** | From the user review: the night before a meeting, one action holds every part of my asset as it is now | User review, 5 |

## 3. What the screen may honestly claim

The reviews found that the first prototype claimed more than a server can know. These rules now bind the design.

| Rule | Why |
| --- | --- |
| **"Arrived" is not an event.** A reference that follows shows the new version the next time it is read. The honest states are: follows, held by someone, cannot follow and why | Backend design, 2.4; architect review, rows 1 to 3 |
| **The travel is a replay of a record**, written when the publication happened, and is labelled so | The numbers are true because they were stored |
| **Nothing is said about an asset the viewer may not open**, except that it exists and that its owner is told | A reference grants nothing |
| **A number is exact, at least, or as of a time.** An answer that stopped early says so first and never reads as "nothing exists" | Performance design, 7.1; the live probe in this topic found the opposite today |
| **Kinds that do not follow today say so in plain words.** Stories, documents and boards follow. A diagram pins its parts and a table in a chart is a fixed copy | Backend design, risks; architect decision 2 |
| **"Confirmed" means the person named looked at it.** A publication by someone else does not confirm in the owner's name | Architect decision 6 |

## 4. What it stands on, and how it stays fast

**Backend.** The graph is four fifths built: the reference index already holds who uses what, for the latest version and for the publication. Five things are recorded nowhere today: the version on an edge, a hold, a confirmation, a replacement and what a change reached. The proposal keeps the one index, adds small tables for what people author (holds, confirmations, review rules per folder, replacements) and one change record, and serves it through one read facade and one write facade for assistants. One finding must be checked before anything else: whether an edge points at the right asset when a copy was proposed back to its original. [Backend design](../notes/2027-01-01-lineage-backend-design.md).

**Performance.** "Made of" is small and bounded, so it is walked at read. "Used in" has no bound, so it is counted, not walked. Following is already free at publish: nothing is written per follower. "Needs review" is a comparison with a due date, so a lapse writes nothing, on the asset or on anything that uses it. The mark is its own request with a budget of 8 statements and 100 ms at the 95th percentile; the drawing answers with at most 60 cards. The platform itself is not at the target size yet: one replica by design, the change stream off on real installations, search missing its own time targets. [Performance design](../notes/2027-01-01-lineage-performance-design.md).

## 5. What it removes

The interface must get simpler, not fuller. Lineage replaces: the Used in tab; the stale-pins notice and Update pins for the kinds that follow; the separate "the original was updated" pattern; three different wordings of the use count; and "pinned" as a word on screen. Two words remain: **follows** and **held**.

## 6. The prototype

One file, no build step: [asset-lineage-v2.html](prototype/asset-lineage-v2.html). Open it in a browser window at least 900 px wide; a narrower window gets the list, as a phone would. It shows the experience with invented data and is not connected to Atlas.

| Scene | What it shows |
| --- | --- |
| 1. Anna is about to publish | The asset page with the mark; Lineage opens from it; the publish check with the reach; the replay; the summary that stays; Take back |
| 2. Mia holds an older version | The receiving side: a held part with before and after, Follow again, Hold everything; a part that needs review drawn through under its parent |
| 3. An assistant made a copy | The original above, the copy below; Use the original, with Undo |
| 4. Nothing reused yet | The empty state that acts |
| 5. A hub | 214 uses of 31 owners without a cable of lines; the count that stopped says so |

The first version was reviewed and judged "right idea, not yet first class": a popover covered the asset, two accent buttons, facts said twice, twelve lines leaving from one point, names without faces, broken below 1000 px. The second version was rebuilt against the reviewers' lists and tested in Chrome at five widths, in three themes, with reduced motion and by keyboard only: no console errors, the same end state with and without motion, every contrast pair above the limit. Not tested: a screen reader, other browsers, real hardware.

Still open in the prototype, in the builder's own words: no zoom, pan or fit; the publish check covers the centre card; "Hold everything" has no date and does not say what changed while held; there is no change card for a part that already changed; a copy cannot be a variant that keeps following; and the surfaces outside the view (search rows, the picker, Confirm, the inbox, loading and time-out states) are not drawn. The full list is in the [changelog](../notes/2027-01-01-lineage-prototype-changes.md).

### The explorer and the filter tree (third prototype)

Added after the owner asked how a person explores without limit and focuses on certain elements: [asset-lineage-explorer.html](prototype/asset-lineage-explorer.html). Start at your asset, open the parts or the uses of any card, and go on from the cards that appear. Every end of a card says what is still behind it; a tick means nothing. A filter tree on the left counts the whole lineage by standing, owner, kind, place, last change and reuse, dims or hides the rest, and opens only the paths that lead to matches. The rules, the server answers it needs, acceptance criteria and what was tested are in the [explorer note](../notes/2027-01-01-lineage-explorer-design.md).

## 7. The first release, and the second

From the architect review, as the smallest release that is honest and still impressive:

| First | Second |
| --- | --- |
| Lineage to read: the mark, the drawing and the list, for stories, documents and boards | Holds and "Hold everything" |
| The owner is the author, with a reviewed backfill; Confirm with a folder interval that is off until set | The reach check as a gate for assistants and above a threshold |
| Reach before publishing, as a report stored with the publication | Replace, and "Use the original" for copies |
| The replay of that record | Ranking by use and standing in search |
| The empty state that acts, because most assets use nothing today | Live travel on other people's screens |
| The explorer (open both ends of any card) and the filter tree with standing, owner, kind and last change | "Open the paths to what matches"; the groups place, reused, link and views |
| The same over MCP in the same step | Diagrams and tables follow |
| One switch per installation; the old Used in tab stays until the switch has been on for one release | The near-duplicate stop for assistants, which has no design yet and is the owner's first pain |

Before any contract: the five spikes of the backend design (the edge check and the baseline first) and the five of the performance design.

## 8. Decisions

**Decided on 1 January 2027: option a in all eight. The owner confirmed the four that change an earlier rule later that day** ([owner decisions](../notes/2027-01-01-owner-decisions-for-the-roadmap.md)). The owner delegated product ownership and the design lead for this feature that day; the decisions were taken under that delegation and are his to overturn. Four change an earlier rule and are listed with it in the [explorer note](../notes/2027-01-01-lineage-explorer-design.md), section 4: the count of unreadable assets (1), what a hold covers (3), a version that removes a used part (6) and the renames (7). The table is kept as the record of what was weighed.

The three designs and three reviews raised about forty questions. Most have a clear recommendation and are listed in the notes. These eight change the shape of the feature.

| # | Question | Options | For | Against |
| --- | --- | --- | --- | --- |
| 1 | May a number include assets the viewer may not open? | **a. True totals for owners and publishers; a rounded figure for readers; names and states only for what is readable** (recommended) | The publisher sees the truth; readers get the social proof | Two ways to count; amends the contract rule "no inaccessible total counts" |
| | | b. True totals for everyone | One lookup | Reveals that private work exists |
| | | c. Only what the viewer may open | Reveals nothing | "Used in 3" for an asset used in 14,000 |
| 2 | Which kinds does the first release say it follows? | **a. Stories, documents and boards; diagrams and tables say "pinned" and "fixed copy"** (recommended) | Honest and shippable | The core kind looks second class for a while |
| | | b. Wait until every kind follows | One rule | Months later; search and access closures must change first |
| 3 | What does one hold cover? | **a. Every use of that part in my asset, kept beside the asset, plus "Hold everything"** (recommended) | An asset never shows two versions of one part; the meeting case is one action | Replaces "one block" from the Sites decision D66 |
| | | b. One block or scene | Finest control | Two versions of one part on one page |
| 4 | Does publishing count as confirming? | **a. Only when the owner wrote or approved it** (recommended) | "Confirmed" means the owner looked | A fresh version by someone else reads "Published" |
| | | b. Always | Simple | An approver confirms in the owner's name |
| 5 | Is the reach check a report or a gate? | **a. A report in the first release, stored with the publication; a gate later** (recommended) | Nothing blocks by accident; real numbers before a threshold is set | A careless person is only warned |
| | | b. A gate from the start | The server holds the rule | Blocks publishing when counting fails |
| 6 | A new version removes a part that others use. What happens? | **a. Warn, list it, let it through; users stay on the last version that had the part** (recommended) | One user never blocks an owner | Needs a stored fallback |
| | | b. Refuse, as stories do today for shared sections | Nothing breaks | One user blocks an owner |
| 7 | The words | **a. "Lineage" for the view; "Taken back" instead of "Withdrawn"; the copy field in the contract renamed** (recommended) | One meaning per word; matches the fourteen words | A rename in the contract |
| | | b. Keep both meanings | No rename | Two meanings of one word for good |
| 8 | Who owns the assets already in Public, where the owner is the approver today? | **a. The author of the first publication, after a reviewed list** (recommended) | Old assets get the right face | A bulk change of owners |
| | | b. Unchanged; only new publications follow the rule | No surprise | The approver's face stays on old assets |

## 9. Limits

- Six subagents produced the notes and reviews. Each read the repository or operated the prototype; none ran Atlas. Their judgments are theirs and sometimes disagree; the architect review lists 32 contradictions between the three designs.
- Every latency figure is a target. Nothing was measured.
- No real user was asked.
- The prototype shows the experience with invented data.

# Citations

- The explorer and filter tree, with the decisions: [explorer note](../notes/2027-01-01-lineage-explorer-design.md).
- Specialist designs: [experience](../notes/2027-01-01-lineage-experience-design.md), [backend](../notes/2027-01-01-lineage-backend-design.md), [performance](../notes/2027-01-01-lineage-performance-design.md).
- Reviews: [presales user](../notes/2027-01-01-lineage-review-presales-user.md), [product designer](../notes/2027-01-01-lineage-review-product-designer.md), [enterprise architect](../notes/2027-01-01-lineage-review-enterprise-architect.md).
- This topic: [governed reuse concept](2027-01-01-governed-reuse-concept.md), [built today and a live probe](../notes/2027-01-01-built-today-and-live-probe.md), [market value of reuse](../notes/2027-01-01-market-value-of-reuse.md).
- [DG-632 Pins on every reference](/Roadmap/DG-632-reference-pins/item.md); [Sites decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md) (D51, D53, D57, D66); the shared editor parts in `planning/Research/RS-52-atlas-sites/outputs/editor-parts/`.
