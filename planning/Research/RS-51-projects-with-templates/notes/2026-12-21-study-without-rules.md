---
type: "Research Note"
title: "Study: projects without rules"
description: "What Research, Empty and self-made projects show when their template has no plan: views come with parts."
tags: ["research", "note", "RS-51"]
timestamp: "2026-12-21T20:00:00Z"
status: "review"
---

# Projects without plan rules

Screens 10 to 14 extend the chosen project page (01-09) to projects whose template has no plan:
Research, Empty, and templates people make themselves, such as Customer engagement.

## The rule

Every project has Home. Every other view comes with the part that feeds it, and the part brings
its rules along. Software delivery's plan brings Plan and Review. Research's question and findings
bring Findings and Review. Empty brings nothing, so an Empty project is one page.

Four consequences follow:

- **One view, no view row.** A project with only Home shows no tabs (screens 12 and 13).
- **Waiting on you always works.** Without a Review view, it lists what Atlas's ordinary Reviews
  and comments hold for this project's content, and says the project has no rules of its own.
- **Where it stands is written or generated.** A part can write it (Research: one line per
  sub-question). Without one, the owner writes a short note, with its date and author shown.
- **Stage stays one stored value.** Every project keeps the usual stage underneath, so lists and
  boards still line up. A template may rename the labels (Research: Framing, Gathering,
  Concluding, Answered; Customer engagement: Discovery, Design, Delivery, Live). Without rules the
  owner moves the stage by hand and the page says nothing checks it. A gate appears only when a
  part defines one, and the template author can still switch it off (screen 14).

A template author does not pick views from a list. They add or remove parts, and the template page
shows which views that gives (screen 14). Taking the plan from Software delivery brings Plan and
Review with milestones, evidence and acceptance. An Empty project offers the same parts at first
run, next to ordinary assets (screen 13).

## Options compared

**A. Views come with parts (chosen).** No view is ever empty, because it exists only when its data
does. Rules and views travel together, so reuse stays honest. Cost: the page shape varies by
project; Home and the margin keep it familiar.

**B. Home, Plan and Review everywhere, filled generically.** One shape for all projects, but a
research study or customer engagement gets an empty or invented Plan. It pushes every project
toward a tracker. Rejected.

**C. The template author picks views freely from a gallery.** Flexible, but views can exist with no
data behind them, and it drifts toward a dashboard builder. Atlas tells stories; it is not a BI
tool. Rejected.

**D. Views only for Software delivery; every other project keeps today's plain page.** Least work,
but Research loses its findings review and Atlas gets two page shapes. Rejected.

## Not drawn, and known gaps

- Research's Review view (a queue of findings waiting for the owner's approval) is described here
  and on screen 14, but not drawn. It would reuse screen 05's layout, with findings in place of evidence.
- Renaming stage labels per template would touch the shipped stage contract and the MCP
  description of a project. It needs its own item before it is real.
- Screen 01 still lists the Research project at the stored stage "Testing"; under this proposal it
  would read "Concluding". Screen 01 is left unchanged on purpose.
- Screen 08 shows a template draft named "Partner onboarding", while 01 and 12 use the same name for
  a project. The overlap predates these screens.

# Citations

- [Topic](../topic.md) and the [prototypes](../outputs/prototypes/) with their [renders](../outputs/renders/).
- Repository paths named in the text are read at commit 497cf479b or later on main; links to outside pages stand beside the statements they support.
