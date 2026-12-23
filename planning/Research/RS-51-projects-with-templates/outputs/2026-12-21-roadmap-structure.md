---
type: "Research Output"
title: "Projects with templates: draft roadmap structure"
description: "How the concept splits into roadmap items: sixteen draft items in six levels, what each delivers and needs, how each is proven, which screens it builds, and what waits for the user tables track."
tags: ["research", "output", "RS-51"]
timestamp: "2026-12-23T01:55:52Z"
status: "final"
---

# Projects with templates: draft roadmap structure

**Status: carried out on 2026-12-22.** The owner asked for the items, and drafts A to P became DG-630 to DG-645 in the same order. The items and the [delivery plan](/Roadmap/plans/2026-12-22-projects-with-templates-plan.md) are binding from now on; this page stays as the reasoning behind them. Nothing here changes a current contract.

## Principles

1. **Projects without rules ship first.** Research and Empty projects need no tables. Software delivery needs the plan rules, and those need table links, workbooks and live changes, which are still planned (the table editor is the active item, none of its milestones met on 2026-12-21). Ordering the no-rules half first gives people real projects months before the plan exists.
2. **Every item ends with something a person can see or use**, except the two foundations (contract and folder copy), which are proven on the server alone.
3. **The server enforces every rule** on every write, whatever the client: browser, MCP or import.
4. **MCP in the same item.** Each item that adds a hosted capability adds its tool or argument, its row in the MCP document and the contract version bump.
5. **Reuse, not new kinds.** A template is a folder, a plan is a workbook, a spec is a document, a decision is a document until table rows have versions.

## Shape of each item

Each item follows the planning tool's template (Goal, Why it matters, Milestones, Linked research, the `mcp` field), plus:

- **Needs**: the items it depends on, listed in `depends_on`.
- **Screens**: the prototype pages it builds, linked from this topic.
- **Milestones with their proof**: every milestone names its check: unit test, database suite, or a browser walk step (only for changes people see on screen).
- **Size**: S (a few days), M (one to two weeks), L (more; a candidate for splitting at creation).

## Delivery order

| Level | Draft item | Needs | What it delivers | Screens | Size |
| --- | --- | --- | --- | --- | --- |
| 0 | A. Project contract, version two | none | Project file records template and version, answers, optional plan rules, repository link, stage labels per template; Project files folder; migration | none | M |
| 0 | B. Folder copy with relinking | none | Copy a folder tree; references between copied assets point to the copies, outside references stay; provenance; rights on every source | none | L |
| 0 | C. Pins on every reference | none | Pin or follow on every embed, default by kind; latest with an "as approved" switch; re-approval card; Used in for boards and tables; impact list; MCP approved closure | 04 | L |
| 0 | D. Open export | none | Export a folder, project or workspace: everything the person can read, manifest, open-format front matter, CSV, SVG and PNG beside each asset; round-trip test | none | L |
| 0 | E. Import a planning bundle | none | Markdown import keeps folder-root links, pictures and logs, lifts the 1,000-file limit; proven on this repository's planning folder | none | M |
| 0 | F. Agent identity on keys | none | A key can act as "agent for a person"; history, activity and reviews show it | none | M |
| 1 | G. One project page: Home and margin | A | The page without tabs; Home (Waiting on you, Where it stands, Lately); margin facts; views come with parts; newcomer Start here | 02, 09, 10, 12 | L |
| 1 | H. Project templates: Research and Empty | A, B | Templates folder; Create in two steps with questions; Research and Empty built in; My templates, propose to Public, shape from Empty | 06, 07, 08, 11, 13, 14 | L |
| 2 | I. Your projects in the sidebar | G | Pinned group with waiting counts | 01, 02 | S |
| 2 | J. Template updates as one proposal | C, H | "Version N available"; changes offered part by part; structure updates, content never; overrides win | none | M |
| 3 | K. Plan rules and Software delivery | H, user tables links, workbooks and live changes | Roadmap workbook (goals, items, milestones, decisions, evidence); milestone states and guards; retire guard; acceptance tiers; Software delivery template | none | L |
| 4 | L. Plan view and item page | G, K, C | Release spine, items by goal, milestone strips; item page with milestones first and the approved spec in place | 03, 04 | L |
| 4 | M. Review view | G, K | Focus queue; evidence with pinned comments; Accept or Ask for a change; where the evidence came from | 05 | M |
| 4 | N. Agent brief and verbs | C, F, K | One MCP call returns an item with its approved closure as markdown; attach evidence, mark built, ask a decision; commit recorded on the item | none | L |
| 5 | O. Repository link and plan mirror | D, N | Connect a repository; agent instructions block and link file; scaffold pack from the approved bootstrap spec; one-way mirror through the export writer | none | M |
| 6 | P. Launch acceptance | E, I, J, L, M, O | This repository's research and plans run in an Atlas project for one release; five-person test; tokens per brief measured | all | M |

```text
A ----+--> G --+--> I ---------------------------------------------+
      |        +--------------------------> L --+                  |
B ----+--> H --+--> J ----------------------------------------------+--> P
C -------------+--> J        K --+--> L         |                  |
C ----------------------------------> N --> O --+------------------+
D ----------------------------------------> O
E ------------------------------------------------------------------+
F ----------------------------------> N
user tables (links, workbooks, live) --> K --> L, M, N
```

**First release point (after A, B, G, H, I):** Research and Empty projects, templates people shape themselves, the one-page project. No table dependency.
**Second (after K, L, M):** Software delivery with the plan and review.
**Third (after N, O, P):** agents working from a project, the repository link, and Atlas planning itself.
C, D, E and F deliver on their own from level 0 and strengthen the two value props at once: reuse across assets and leaving Atlas freely.

## Item notes

- **A. Project contract, version two.** Stage values stay as shipped; only their labels vary per template. Existing projects (the Atlas sample project) migrate with no visible change. MCP: `project_get` and `project_set` carry the new fields. Proof: contract and database suites.
- **B. Folder copy with relinking.** Today Atlas copies single documents only. Tables join this copy when their row store can be copied (a follow-up once the workbook item lands). MCP: a folder copy tool. Proof: database suite with a tree of every asset kind, references inside and outside.
- **C. Pins on every reference.** Generalises the story-template pin from 2026-10 to every embed. A spec is "blocked for agents" only when a part is missing or withdrawn; a small change keeps agents on the approved version and raises a re-approval card (owner, 2026-12-21). Proof: unit and database suites; one walk step for the switch and the card.
- **D. Open export.** Covers everything the person can read (owner, 2026-12-21). Tables join through their downloads item. The round-trip test is part of the item and runs on a neutral sample. MCP: open (bulk history over MCP was excluded on 2026-11-12; an export that returns a download link may fit). Proof: round-trip test, one walk step.
- **E. Import a planning bundle.** Pairs with D for the round trip. Proof: import this repository's planning folder frozen at one commit, then diff the result with D's export.
- **F. Agent identity on keys.** Useful beyond projects; agent writes stop looking like the person's own. Proof: database suite; one walk step in history.
- **G. One project page.** Replaces the project tabs. Without a review view, Waiting on you lists Atlas reviews, requests and decisions. Proof: walk steps for Home, newcomer and a project with only Home.
- **H. Project templates.** Copies through B; records the template and version through A. The Customer engagement and Demo examples are made by people from Empty, not built in. Proof: walk steps for Create and for shaping a template; database suite for propose and approve.
- **K. Plan rules.** Waits for table links, workbooks and live changes. Decisions referenced from specs stay documents until table publishing gives rows versions. Proof: database suite for every guard through the browser API, MCP and import alike.
- **N. Agent brief.** Only approved spec versions and decided decisions count as instructions; everything else is context, marked as data. Proof: MCP contract suite; token count per brief recorded.
- **P. Launch acceptance.** Steps only the owner or a live system can do move to the existing pilot acceptance item.

## Owner decisions on the structure, 2026-12-21

1. Projects without rules ship first; Software delivery follows when the user tables features it needs are ready.
2. The agent and repository items (F, N, O) stay in this plan, last; agent identity (F) may start early.
3. Export and import (D, E) stay in this plan and start at once.
4. The draft items become numbered roadmap items only after the owner has reviewed this draft.

# Citations

- [Topic](../topic.md), the [analysis](../notes/2026-12-21-analysis.md) and the studies on [reuse](../notes/2026-12-21-study-reuse.md), [leaving Atlas](../notes/2026-12-21-study-leaving-atlas.md) and [projects without rules](../notes/2026-12-21-study-without-rules.md).
- Screens: [chosen design](prototypes/3-chosen-design/) (01 to 09) and [without rules](prototypes/4-without-rules/) (10 to 14).
- Shipped projects: [profile kind and projects](/Roadmap/completed/DG-260-profile-kind-foundation-projects/item.md), [board](/Roadmap/completed/DG-261-projects-board/item.md), [page, people and releases](/Roadmap/completed/DG-262-project-page-people-follow-releases/item.md); story template pins: [kinds, starters and template pin](/Roadmap/completed/DG-228-kinds-starters-template-pin/item.md).
- User tables dependencies: [the user tables plan](/Roadmap/plans/2026-12-18-user-tables-plan.md), [table editor](/Roadmap/completed/DG-585-table-editor/item.md), [links](/Roadmap/completed/DG-586-table-links-and-colour/item.md), [workbooks](/Roadmap/completed/DG-587-table-workbooks-and-create/item.md), [publishing](/Roadmap/completed/DG-588-table-publishing/item.md), [live changes](/Roadmap/completed/DG-589-table-live-changes/item.md), [downloads](/Roadmap/DG-591-table-downloads/item.md).
- Pilot acceptance: [the pilot acceptance item](/Roadmap/DG-456-pilot-acceptance/item.md).
