---
type: "Research Topic"
title: "Atlas Sites"
description: "Decide whether and how Atlas lets any AI assistant build a website from assets the workspace owns and approved elabs blocks, and keep the research, the product spec, the component proposal and the launch material behind that decision in one place."
tags: ["research", "RS-52"]
timestamp: "2026-12-31T23:03:44Z"
status: "active"
---

# Atlas Sites

## Objective

Decide whether and how Atlas lets any AI assistant build a website from assets the workspace owns and approved elabs blocks, and keep the research, the product spec, the component proposal and the launch material behind that decision in one place.

## Why now / what it feeds

The owner asked on 29 December 2026 for the Atlas Sites research and spec to be filed. The eleven research and strategy notes informed the Atlas Sites product spec. The spec, the elabs-components RFC and the launch kit feed roadmap item [DG-648 Atlas Sites](/Roadmap/DG-648-atlas-sites/item.md) and its launch blockers.

## Scope

**In:** The open-source and commercial landscape, user pain, what Atlas can reuse, the elabs-components catalog and a proposal for it, MCP client coverage, launch practice, two strategy memos and a third review round, and the resulting product spec, elabs-components RFC and launch kit.

**Out:** Implementation, any shipped contract (`docs/` stays unchanged), and decisions the owner has not made.

## Deliverable

Eleven research notes and three outputs: the Atlas Sites product spec (PRD), the elabs-components RFC and the launch kit.

## Success criteria

Every document is filed as a conformant concept with its citations, the owner decisions of 29 December 2026 are applied to the spec, and the roadmap item links back to this topic.

## Outputs

This section is the index of the topic. Every document is dated 29 December 2026. Each entry names the file it was filed from.

### Product spec and companions

- [Atlas Sites: product requirements](outputs/2026-12-29-sites-prd.md) (`sites-prd.md`): Product spec for Atlas Sites: any AI assistant builds a website from assets the workspace owns and approved blocks of the elabs catalog. Covers the product and data model, the MCP tools, review and brand rollout, security, metrics, the launch blockers, dashboards (v1) and the owner decisions of 29 December 2026.
- [RFC: elabs-components support for Atlas Sites](outputs/2026-12-29-elabs-components-rfc.md) (`elabs-components-rfc.md`): Draft request for comments to elabs-components: what the library must provide for Atlas Sites, as P0 and P1 proposals with an order and open questions. Carries the owner decisions of 29 December 2026. A draft in the planning bundle: not filed with the library and not proposed to it; the owner requires a full design mockup before any public proposal.
- [Atlas Sites: launch kit](outputs/2026-12-29-launch-kit.md) (`launch-kit.md`): Launch material for Atlas Sites, all drafts: a 45-second demo storyboard, the tester recruitment page, a rewrite of the README top section, a phased launch plan, guidance for Show HN and the success metrics. Carries the owner decisions of 29 December 2026. Nothing in it is published.
- Roadmap item [DG-648 Atlas Sites](/Roadmap/DG-648-atlas-sites/item.md) (`sites-roadmap-item.md`): the commitment, with milestones, launch blockers, acceptance and the owner decisions.

### Research and strategy notes

These eleven notes informed the Atlas Sites spec. They are filed as written on 29 December 2026, with these changes made at filing: each note received the bundle's frontmatter and its closing citations, the links and one file path in the launch playbook were adjusted, review round 3 received a title heading, and one organization name is left out of the elabs-components note, as the organization-words guard (`pnpm words:check`) requires. The outputs above and DG-648 carry the owner decisions and win where a note differs.

- [Open-source landscape: AI artifact platforms and agent-driven website publishing](notes/2026-12-29-oss.md) (`oss.md`): Compares the open-source projects for AI artifacts and agent-driven website publishing, picks five to learn from, and lists the gaps none of them covers and the overlaps with Atlas.
- [Atlas: commercial landscape for AI-built artifacts and small websites](notes/2026-12-29-commercial.md) (`commercial.md`): Compares the commercial products for AI-built artifacts and small websites, maps their positioning, and names where they are weak and what moved in 2025 and 2026.
- [User needs and pain: AI artifacts, canvases and AI-built websites](notes/2026-12-29-pain.md) (`pain.md`): Ranks what users of AI artifacts, canvases and AI-built websites complain about and wish for, names the target user segments, and states what follows for Atlas.
- [How the Atlas way of working adds value to Sites: reuse of assets, tables and design systems](notes/2026-12-29-atlas-reuse.md) (`atlas-reuse.md`): Shows with evidence from the repository which reuse mechanisms Atlas has today, how they give Sites its value, which building blocks are missing, and the risks.
- [elabs-components: what the owned component library adds to Atlas Sites](notes/2026-12-29-elabs-components.md) (`elabs-components.md`): Describes the elabs-components library (framework, license, inventory, tokens, accessibility, maturity), how Atlas uses it today, and how the proposed Sites components map to it.
- [elabs-components: change proposals for Atlas Sites](notes/2026-12-29-elabs-components-proposal.md) (`elabs-components-proposal.md`): Sixteen proposed changes to elabs-components for Atlas Sites after a check of its repository, with a suggested order and the decisions left to the owner.
- [Atlas MCP client compatibility matrix](notes/2026-12-29-client-matrix.md) (`client-matrix.md`): Lists which MCP clients can connect to Atlas with what it supports today, the three clients to verify first, what Atlas must add for the rest, and a test plan.
- [Atlas Sites: launch playbook](notes/2026-12-29-launch-playbook.md) (`launch-playbook.md`): Ten launch principles and five case studies, then a recommended launch plan, demo storyboards, tester recruitment, a Show HN draft and the pitfalls.
- [Atlas Sites: strategy memo](notes/2026-12-29-fable-synthesis.md) (`fable-synthesis.md`): First strategy memo: the verdict, the landscape, six products to learn from, where Atlas can do better, the Sites concept, a phased plan, the risks and three decisions for the owner.
- [Atlas Sites: final strategy](notes/2026-12-29-fable-synthesis-2.md) (`fable-synthesis-2.md`): Final strategy: sites are composed from owned assets and approved components, not generated. Ten reuse scenarios, the component library, the MCP tools, safety, positioning, a phased plan and the decisions that remain.
- [Atlas Sites: review round 3](notes/2026-12-29-fable-review-3.md) (`fable-review-3.md`): Third review of the Sites documents: the ten problems ranked by launch impact, a sharper 45-second storyboard, three changes to raise tester sign-ups, and the scope of the component RFC.

### Review and market comparison, 2026-12-31

Asked for by the owner on 31 December 2026. Both are notes; neither changes the product spec, the RFC or the launch kit.

- [Atlas Sites: review of the concept and its research](notes/2026-12-31-concept-review.md): The landscape notes compared Atlas with tools that publish finished HTML and never surveyed the products that already assemble pages from approved components. Seven places where Sites would fall short, what still sets it apart, and where the research needs more work.
- [Atlas Sites: market comparison for pages built from approved parts](notes/2026-12-31-governed-composition-market.md): Sites as planned against nineteen open-source and closed rivals on ten fixed criteria, with the threats ranked and every fact graded and sourced.

- [Atlas Sites: what the code already has, the page format against A2UI 1.0, and the static drawing probe](notes/2026-12-31-code-format-and-static-drawing.md): Atlas already ships Document Blocks with editor parts; nothing in the app draws the surface format; that format shares only its name with A2UI 1.0; a page tree draws to static HTML in milliseconds, but tabs, accordions and collapsibles lose hidden content without script.

- [Atlas Sites: canvas concept and prototype](outputs/2026-12-31-canvas-concept.md), with the click-through [prototype](outputs/prototype/sites-canvas.html): the page-builder canvas, the site's own page and the published page, built on the decision record. Seven choices in it are proposals the owner has not ruled on.

- [Atlas Sites: the concept challenged, and what it is good for](notes/2026-12-31-concept-challenge.md): strong as a front page for living assets read by a known audience, weak as a website builder; eight use cases ranked; six contradictions; the seven decisions that followed.

- [Atlas Sites: records on a page, plan and prototype](outputs/2026-12-31-records-on-a-page-plan.md): working pages over Atlas tables in v1 (key figures, list, record in a modal, form), a page made from a table, rights from the table; nine proposed work packages, not allocated; six proposals awaiting the owner. D46: applications without code. D47: the record modal is designed on the canvas and belongs to the table. D48: a site in Atlas is shown with one bar, Full view on demand. D49 to D52, after the five reviews (section 12): ids in the YAML and one spelling; draft, then release by a person; a page follows its assets inside Atlas and an export fixes them; 21 block kinds with people, link list, updates and dates. D53 to D56, after the second round (section 13): preview, release and one record for changes that reach other pages; a table's owner is told on reading and asked for a form, a wider audience and an export; all data blocks at launch; WCAG 2.2 AA with named commands and an audit before launch. D57 to D60 (section 14): notices, comments on a record, "maintained by" and self-filling blocks in the launch; the administrator's screen in the launch, limits in v1; the open design proposals approved as drawn. D61 to D63 (section 15): entries by position, a revision per block and section, tidy key names for the new kinds. The [prototype](outputs/prototype/sites-canvas.html) now has a Requests page, a Read screen and "New page, from a table".

- [Atlas Sites: five independent reviews of the concept and prototype](notes/2026-12-31-five-reviews.md): reader, creator, designer, builder and head of digital workplace, each after operating the prototype. Twelve findings they share, four mistakes of the prototype and plan, and the five reports as written.

- [Atlas Sites: rework after the first review round](outputs/2026-12-31-rework-after-reviews.md): what was strengthened, each finding with what was done, and what is still open; the [prototype](outputs/prototype/sites-canvas.html) carries it.
- [Atlas Sites: page language, draft 0.2](outputs/2026-12-31-page-language-draft.md): the stored form with ids and one spelling, the 21 launch kinds and the data kinds with their keys, the record design, a proposed site file and changes by id, three examples read from the prototype.

- [Atlas Sites: second round, six independent reviews with other profiles](notes/2026-12-31-second-review-round.md): first-day employee, account team lead, an assistant as author, accessibility specialist, table owner, administrator. Twelve shared findings, eight corrections made in the prototype afterwards, and the six reports as written.
- [Atlas Sites: audit of the plan for gaps and contradictions](notes/2026-12-31-plan-audit.md): the plan stood beside Atlas's own model of publications and pins; overruled decisions never marked; twenty-one missing rules, each with a proposal, approved as D77
- [Atlas Sites: market position after the turn to hubs](notes/2026-12-31-market-position-hubs.md): thirteen rivals in four groups read from their own documentation, fourteen capabilities, where Atlas stands alone and trails, and the position to claim
- [Atlas editors: inventory of the editor parts in the code](notes/2027-01-01-editor-parts-inventory.md): 584 component files scanned and seventy headers read; what is already shared and enforced, every small part by what a person does with it, where editors differ, twelve more parts for the shared set; led to D79 and D80

- [Atlas Sites: product spec, consolidated](outputs/2026-12-31-sites-spec.md): one spec that reads straight through, from D1 to D60. It is the copy to build from; the spec of 29 December is kept for its history. Ends with sixteen proposed roadmap items, not allocated.

- [Atlas Sites: page contract, draft 1](outputs/2026-12-31-page-contract-draft.md): the three files in version 1, tidy key names, what a missing key means, changes by id against a revision per block, every refusal with its remedy; with 22 fixtures, 10 replayed operations and a checker that passed ([contract/](outputs/contract/check.mjs)).
- [Atlas Sites: prototype catch-up for D53 to D63](outputs/2026-12-31-prototype-catch-up.md): what the prototype shows since the catch-up (release for a record design with its reach, the record of changes, the table owner's consent for a form, named commands, comments on a record, who maintains a block, the administrator's screen, the stored form of contract draft 1), what it still leaves out, and how it was checked in Chrome
- [Atlas Sites: rights, consent and the record of changes, contract draft 1](outputs/2026-12-31-rights-and-record-contract-draft.md): what a reader gets from a block that reads a table, the live window, the request to the table's owner and when a page asks again, what leaves in an export, and the record of changes with reach, way back and the hold (D64 to D69, brought to D72 to D77); with 79 checked cases
- [Atlas Sites: one shared set of editor parts for every Atlas editor](outputs/2026-12-31-shared-editor-parts.md): the owner's requirement of 31 December (D70), every editor part of the prototype mapped to the shared kit of RS-46, RS-47 and RS-49, seven parts to add, the words and rules that disagreed, and the rulings D71, D72, D77 and D78
- [Atlas editors: mockups of the shared editor parts (Drafting marks)](outputs/2027-01-01-editor-parts-mockups.md): ten sheets, forty-one parts in one design language with a motion system, people drawn with the one face of DG-664, and three editors in context (a document, a page, a table); plain copies in [editor-parts](outputs/editor-parts/); led to D81 and D82
- [Atlas editors: contract for the shared editor parts, draft 1](outputs/2027-01-01-shared-editor-parts-contract-draft.md): the rules every part follows, thirteen words and the strings in the code they change, the motion tokens, each of the 41 parts with states, keys, motion and checks, the order and the tests; with a parts list, a checker and a ruling for each of the 580 counted strings; rulings D83 to D88; built by DG-676 to DG-681

### Owner decisions, 2026-12-29

Manuel, 29 December 2026:

- OAuth "Sign in to Atlas" is the general way every MCP client connects (P0). Personal API keys stay as the fallback. OAuth is decided, not built: until it ships, Atlas accepts only personal API keys.
- Manuel maintains elabs-components.
- A full design mockup is required before any public proposal.
- "Blocks" is the term for the pieces a page is built from, explained on first use.
- Dashboards are v1, not launch. A dashboard is a Sites page layout, not a separate asset. It needs table bindings (v1), shared metric definitions (like a master measure in a business-intelligence tool) and filter blocks with one shared selection across all charts on the page.
- Messaging rule, kept: never frame anything as files versus database. What matters is that the user owns the assets.

### Owner decisions, 2026-12-31

Manuel, 31 December 2026. The complete list, 36 decisions and 19 approved defaults, is the [decision record](outputs/2026-12-31-sites-decision-record.md); it wins where the spec, the RFC, the launch kit or DG-648 differ. The lines below are the first of them, kept as taken.

- Sites builds from elabs blocks only, for now. A company's own component library is not accepted. Asked after the [review](notes/2026-12-31-concept-review.md) showed that eight rivals take a company's own components; the other options were registered customer components under the same closed rules, and deciding after the interviews.

- One block system: Document Blocks (DG-165) and the blocks of a site are one catalog with one set of editor parts.
- The editor for people is a new page-builder canvas, with drag and drop.
- Search basics (sitemap, robots rules, social cards, canonical address) and visitor numbers are in the launch. An own domain and several languages stay later.
- The stored page is short YAML block definitions, like Document Blocks; the library tree is generated for drawing only. This rewords the RS-44 decision of 17 December ("a page is a tree of catalog components"); no HTML and always on theme stay.
- A snapshot draws interactive blocks in static forms: accordions as native `details` elements, tabs with all panels in order. No script on a published site.

### Owner decisions after the concept challenge, 2026-12-31

D37 to D43 in [section 10 of the decision record](outputs/2026-12-31-sites-decision-record.md): hubs for a known audience; signed-in readers only at launch, the snapshot on the web in v1; one complete launch; internal hubs first; Atlas's own view statistics; full archive and static HTML ZIP; no outsiders for now. D44 and D45 in section 11: a page can change table rows in v1 through list, record and form blocks bound to a table, and a record opens in a modal.

### Open questions

- The name and the claim, now that the launch serves hubs for signed-in readers; a rule for page versus document.

- The owner's verdict on the [canvas prototype](outputs/2026-12-31-canvas-concept.md) and the seven proposals in its section 3.

- The sign-in for outside testers. Recommended: GitHub sign-in.
- The release plan for elabs-components for the Sites work (precondition before Phase 0).
- How the human-only actions, written as "refused from API-key sessions", apply to assistant sessions signed in through OAuth. To settle in the OAuth blocker item (LB-1).
- Where shared metric definitions for dashboards live, and who may change them.
- How the six Document Block kinds and the launch blocks become one catalog, kind by kind.
- Where static drawing runs: a server-side drawing path, or the render service's browser.
- The privacy position for visitor numbers.
- The remaining open questions are in section 14 of the product spec.
