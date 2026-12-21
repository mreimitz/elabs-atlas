---
type: "Research Note"
title: "Project area redesign: rationale"
description: "Why the project area becomes one page with three views and ordinary folders, and what was rejected."
tags: ["research", "note", "RS-51"]
timestamp: "2026-12-21T20:00:00Z"
status: "review"
---

# Projects, redesigned: one page, three views, the folder is the library

## What is wrong today

- **Three navigations for one thing.** The sidebar opens the project into eleven children, and the page repeats them as seven tabs. The Roadmap then adds five sub-tabs. No path is the real one.
- **It undoes the shipped decision.** The project page was meant to be a document with a margin and no tabs, and a big header now repeats on every tab.
- **The landing page answers the wrong question.** It leads with a stage checklist that matters for one afternoon. "What needs me?" lives in older screens with another look.
- **The roadmap is shown as data.** It is a table of codes and fractions, not a plan.
- **Plumbing sits next to the work.** The agent brief, bootstrap spec and rules appear as peers of Specs and Mockups.
- **Create does everything in one modal**, with six equal template tiles.
- **On a phone the tabs scroll away.**

## The new structure

**The project page stays a document with a margin.** It has a compact header with the name, one line and a byline (stage, owner, template version, next release). Below it are three views:

- **Home** (the default) answers "what needs me".
  - *Waiting on you*: one action per row.
  - *Where it stands*: a sentence plus one bar per goal.
  - *Lately*: changes, including what agents wrote back.
- **Plan** shows a release spine across the top, then the items grouped by goal. Each item shows its state, a milestone strip and who builds it. The roadmap table stays the source and opens like any asset.
- **Review** is a focus mode. On the left is a queue of evidence, decisions and specs. In the middle is the evidence, with comments pinned to spots. On the right are the criterion, the thread and Accept or Ask for a change, with the test run, commit and matching mockup.

**Everything else is an ordinary asset in Atlas's own tabs:**

- **Folders.** Specs, Research, Mockups and Decisions are folders.
- **Project files.** The template writes its plumbing (About, Roadmap, Releases, Rules, Agent brief) into one folder called "Project files".
- **Items.** An item opens as its own page. Its milestones come first, then the approved spec. Close is disabled, with the reason given.

**The margin holds facts, not work:**

- the stage, with the next gate ("Ready for Testing? 2 of 4")
- the people
- the repository
- the template version, with any offered update
- links to the project's folders

**Sidebar:** a pinned *Your projects* group, with waiting counts, above the unchanged tree. **Listing:** "You work on" first, then all projects grouped by stage.

**Create has two steps.** First pick a starting point: the built-in templates, then those made in this workspace, with a preview. Then give the name and answer the template's questions, beside a tree of what Atlas will create. **A template is shaped on its own page**: its parts, its questions and optional rules, with a readiness checklist that ends in Try it and Propose.

**How people move:**

- **Newcomer:** the same Home, with *Start here* and *How this project works* (written from the rules).
- **Daily PM:** clears *Waiting on you*.
- **Reviewer:** goes from the Review count into the queue and steps through it with J and K.

## Options considered

1. **Chosen: one page with three views, plus folders.** It is faithful to the shipped page and has one way in. Atlas's own tabs and tree carry the rest.
2. **A second left rail inside the project.** Rejected: two left navigations beside Atlas's tree, as in the older screens.
3. **One long page with no views.** Rejected: a daily plan and a review queue don't fit, and the page never ends.
4. **Today's seven tabs.** Rejected because of the triple navigation.

## Open trade-offs

- **The pinned group shows a project twice**, pinned and at its real place in the tree.
- **The Plan is a read view.** Structural edits still happen in the table.

# Citations

- [Topic](../topic.md) and the [prototypes](../outputs/prototypes/) with their [renders](../outputs/renders/).
- Repository paths named in the text are read at commit 497cf479b or later on main; links to outside pages stand beside the statements they support.
