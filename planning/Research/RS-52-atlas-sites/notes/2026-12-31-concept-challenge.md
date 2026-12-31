---
type: "Research Note"
title: "Atlas Sites: the concept challenged, and what it is good for"
description: "Challenge asked for by the owner on 31 December 2026, after the canvas prototype. Tests Sites against an Atlas document and against hosted builders, ranks eight use cases by fit, names six places where the concept contradicts itself, and records the seven owner decisions that followed: hubs for a known audience, signed-in readers only at launch, the snapshot on the web in v1."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-31T19:19:57Z"
status: "review"
---

# Atlas Sites: the concept challenged, and what it is good for

Asked for by the owner on 31 December 2026 ("challenge the whole concept, what is it good for, what are the use cases"), after the [decision record](../outputs/2026-12-31-sites-decision-record.md) and the [canvas prototype](../outputs/2026-12-31-canvas-concept.md). Judgement from the material already in this topic; no new sources were read and no user was asked.

## 1. Verdict

Sites holds up as one thing and fails as another. It is strong as a front page for a body of living assets, read by people the owner knows. It is weak as a website builder, and the name, the claim and the launch scope of the decision record promised the website builder.

## 2. The test

What can someone do with Sites that they cannot do with an Atlas document, or with a hosted builder from an assistant vendor or a design tool?

| Compared with | What Sites adds | What Sites gives up |
| --- | --- | --- |
| An Atlas document | Several pages with a menu, a composed layout instead of a reading flow, a snapshot on the web | Nothing; hero, FAQ, embedded diagrams and charts exist in documents already |
| A hosted builder | Pages made of assets that each have an owner, a version and a history; the user's own server; any assistant can continue the work | Free design, forms, an own domain, several languages, anything with script |

The value is the asset graph plus control. It grows with the number of assets a workspace has and with how often they change. In a workspace without assets, Sites is a builder of 19 blocks that the user must host.

## 3. Use cases by fit

| Use case | Fit | Why |
| --- | --- | --- |
| Customer or deal hub for one account (solution design, architecture, story, pricing) | Strong | The assets live in Atlas and change during the deal; the readers are known |
| Partner hub | Strong, on one condition | The same; the partner must be able to open the linked documents |
| Product hub per product | Strong | A product's default assets are planned ([RS-22](/Research/RS-22-products-area/topic.md)); the page is their face |
| Team, project or training front page | Good | Replaces the intranet start page; every reader is signed in |
| Recurring briefing with live charts | Good, later | Needs key figures from data and dashboards, both v1 |
| Public documentation portal | Weak at launch | Documents are link cards behind a sign-in |
| Company or product marketing site | Weak | Needs domain, forms, languages and design freedom; 19 fixed blocks are a limit here and the comparison is the established builders |
| Blog, personal site, small tools | No | No feed, no script; nobody runs a server for these |

## 4. Where the concept contradicted itself

1. "Change one, every site follows" is true inside Atlas. On the web it is true only after a person publishes a new snapshot.
2. The strongest use cases have outside readers, and at launch the cards to documents and stories led to a sign-in those readers do not have (D29).
3. The launch spent on parts of a public website (search basics, visitor counts, a content host) while what a public site needs first (own domain, forms) came later.
4. The largest cost is the canvas with live editing and comments. It catches up with every builder; it is not what sets Atlas apart.
5. One complete launch, no interviews, and the main user still open between design-system leads and business teams: the kill criteria can be read only after everything is built.
6. Page versus document has no rule a user could apply.

## 5. What the owner decided

Asked in two rounds of question cards on 31 December 2026. Recorded as D37 to D43 in [section 10 of the decision record](../outputs/2026-12-31-sites-decision-record.md).

- Sites is built first for hubs for a known audience; marketing sites are not the target.
- The launch is for signed-in readers only; the snapshot on the web moves to v1.
- One complete launch stays.
- Internal hubs first; partner and customer readers arrive in v1.
- A hub owner sees Atlas's own view statistics at launch.
- A site exports as a full archive and as a static HTML ZIP at launch.
- No outsiders for now.

Points 1, 2 and 3 of section 4 are settled by these. Point 4 and point 5 stand by the owner's choice (the full canvas and one complete launch). Point 6 is open.

## 6. Proposed and not decided

- **A rule for page versus document:** a document is read from start to end and can be printed; a page is an entry point that leads elsewhere. The dialog for a new asset would say so.
- **The name and the claim.** "Sites" and "Websites made of your assets" promise the public web, which the launch no longer serves.

# Citations

- [Decision record](../outputs/2026-12-31-sites-decision-record.md), [concept review](2026-12-31-concept-review.md), [market comparison](2026-12-31-governed-composition-market.md), [canvas concept](../outputs/2026-12-31-canvas-concept.md).
- [Product spec of 29 December](../outputs/2026-12-29-sites-prd.md), sections 2, 3 and 11 (problem, users, kill criteria).
- [DG-648 Atlas Sites](/Roadmap/DG-648-atlas-sites/item.md).
