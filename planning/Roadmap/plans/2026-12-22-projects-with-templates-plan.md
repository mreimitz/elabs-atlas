---
type: "Roadmap"
title: "Projects with templates: delivery order, dependencies and release points"
description: "Delivery order of DG-630 to DG-647: a small read-only project picture and its trial first, then, if the owner decides so, project contract, folder copy, pins, open export and import, agent identity, the project page, templates, plan rules, Plan and Review, the agent brief, the repository link and launch acceptance, with four release points and the questions still open."
tags: ["roadmap", "plan"]
timestamp: "2027-01-01T17:40:00Z"
status: "planned"
---

# Projects with templates

**Place in the order (owner decisions 2027-01-01):** DG-634, DG-646 and the trial DG-647 are round 2, lane A. The other fifteen items are round 3, lane B, and only if the trial says build. DG-632 also needs DG-690 and DG-691. See the [implementation plan](2027-01-01-implementation-plan.md).

The owner asked on 2026-12-22 for the roadmap items of the [draft structure](../../Research/RS-51-projects-with-templates/outputs/2026-12-21-roadmap-structure.md) in [RS-51](../../Research/RS-51-projects-with-templates/topic.md). Nothing here is shipped; every item is `planned`. The items hold the commitments; this page holds only their order.

## Small version first

The owner decided on 2026-12-22 to build a small read-only version first and to try it on Atlas for two weeks. Only DG-634, DG-646 and DG-647 are committed. **Every other item is on hold** until the owner decides at the end of DG-647 whether it is built, changed or dropped; DG-630, DG-631, DG-632, DG-633 and DG-635 depend on DG-647, and the rest follow from them.

| Step | Item | Needs | Size | MCP |
| --- | --- | --- | --- | --- |
| 1 | [DG-634](../DG-634-import-planning-bundle/item.md) Import a planning bundle | none | M | excluded |
| 2 | [DG-646](../DG-646-project-picture/item.md) Project picture from a planning folder | DG-634 | L | in-item |
| 3 | [DG-647](../DG-647-project-picture-trial/item.md) Two-week trial of the project picture | DG-646 | S, two weeks in time | n/a |

The design is the [living map concept](../../Research/RS-51-projects-with-templates/notes/2026-12-22-living-map-concept.md).

## Delivery order after the trial

Levels count from the owner's decision at the end of DG-647.

"Draft" is the letter the item had in the draft structure. Screens are the numbers of the [chosen design](../../Research/RS-51-projects-with-templates/outputs/prototypes/3-chosen-design/) and the [projects without rules](../../Research/RS-51-projects-with-templates/outputs/prototypes/4-without-rules/).

| Level | Item | Draft | Needs | Screens | Size | MCP |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | [DG-630](../DG-630-project-contract-v2/item.md) Project contract, version two | A | DG-647 | none | M | in-item |
| 0 | [DG-631](../DG-631-folder-copy-relinking/item.md) Folder copy with relinking | B | DG-647 | none | L | in-item |
| 0 | [DG-632](../DG-632-reference-pins/item.md) Pins on every reference | C | DG-647, DG-690, DG-691 | 04 | L | in-item |
| 0 | [DG-633](../DG-633-open-export/item.md) Open export of a folder, project or workspace | D | DG-647 | none | L | in-item |
| before | [DG-634](../DG-634-import-planning-bundle/item.md) Import a planning bundle | E | none | none | M | excluded |
| 0 | [DG-635](../DG-635-agent-identity-keys/item.md) Agent identity on keys | F | DG-647 | none | M | in-item |
| 1 | [DG-636](../DG-636-project-page-home/item.md) One project page: Home and margin | G | DG-630 | 02, 09, 10, 12 | L | in-item |
| 1 | [DG-637](../DG-637-project-templates-research-empty/item.md) Project templates: Research and Empty | H | DG-630, DG-631 | 06, 07, 08, 11, 13, 14 | L | in-item |
| 2 | [DG-638](../DG-638-your-projects-sidebar/item.md) Your projects in the sidebar | I | DG-636 | 01, 02 | S | in-item |
| 2 | [DG-639](../DG-639-template-updates-proposal/item.md) Template updates as one proposal | J | DG-632, DG-637 | none | M | in-item |
| 3 | [DG-640](../DG-640-plan-rules-software-delivery/item.md) Plan rules and the Software delivery template | K | DG-637, DG-586, DG-587, DG-589 | none | L | in-item |
| 4 | [DG-641](../DG-641-plan-view-item-page/item.md) Plan view and item page | L | DG-636, DG-640, DG-632 | 03, 04 | L | in-item |
| 4 | [DG-642](../DG-642-project-review-view/item.md) Review view | M | DG-636, DG-640 | 05 | M | in-item |
| 4 | [DG-643](../DG-643-agent-brief-actions/item.md) Agent brief and agent actions over MCP | N | DG-632, DG-635, DG-640 | none | L | in-item |
| 5 | [DG-644](../DG-644-repository-link-plan-mirror/item.md) Repository link and plan mirror | O | DG-633, DG-643 | none | M | in-item |
| 6 | [DG-645](../DG-645-projects-launch-acceptance/item.md) Projects launch acceptance | P | DG-634, DG-638, DG-639, DG-641, DG-642, DG-644 | all | M | n/a |

## Release points

0. **Project picture:** DG-634 and DG-646, read-only; then the trial, DG-647. The points below are on hold until its decision.
1. **Projects without rules:** DG-630, DG-631, DG-636, DG-637 and DG-638. People create Research and Empty projects and make their own templates. It needs nothing from the user tables track.
2. **Software delivery:** DG-640, DG-641 and DG-642, with DG-632. Plans with rules, the Plan view and the Review view.
3. **Agents and the repository:** DG-643 and DG-644, with DG-633 and DG-635; then DG-645 closes the track.

DG-639 ships when DG-632 and DG-637 are in. DG-633 and DG-635 are useful on their own and ship when ready.

## Why this order

- The small version comes first because nobody outside the project has used a project picture; two weeks of use can redirect or stop the larger items.
- Projects without rules come first (owner, 2026-12-21): they need no tables, and the plan rules wait for table links ([DG-586](../completed/DG-586-table-links-and-colour/item.md)), workbooks ([DG-587](../completed/DG-587-table-workbooks-and-create/item.md)) and live changes ([DG-589](../completed/DG-589-table-live-changes/item.md)).
- DG-630 to DG-633 and DG-635 need only the decision of DG-647 and touch different areas, so they can run side by side. DG-630 and DG-631 come first because the first release point waits for them.
- Agent and repository items come last but stay in this plan (owner, 2026-12-21).
- Export and import start in this plan (owner, 2026-12-21): people can leave, and our own planning folder can come in for the launch run.

## Decided on 2026-12-22

An agent may start an open export over MCP as its person and receives a short-lived download link (DG-633); the plan mirror uses the same link (DG-644). This relaxes the exclusion of 2026-11-12 for the open export only.

## Open questions

Each is listed under "To settle at the start" in its item. These need the owner:

- Who re-approves a spec when a pinned part changes (DG-632).
- Whether agents may read unapproved parts as context (DG-643).
- Whether permissions leave with an export (DG-633), and whether the mirror carries comments and approvals (DG-644).
- Whether items get human numbers (DG-640).

## Risks

- **The picture goes stale.** It is only worth opening while current, so the trial does not start without the refresh.
- **The trial flatters.** Atlas has unusually complete planning files; five other repositories show what thin ones give.
- **The tables track slips.** The second and third release points wait for it; the first does not.
- **Folder copy misses a kind of reference.** Its proof is a tree with every asset kind, so a new kind must be added there.
- **Pins change existing references.** Saved references keep their behaviour, and only new ones take the new defaults.
- **Large items.** Eight items are size L; split them when they start, not before.
