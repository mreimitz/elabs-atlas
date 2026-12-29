---
type: "Research Topic"
title: "Atlas Sites"
description: "Decide whether and how Atlas lets any AI assistant build a website from assets the workspace owns and approved elabs blocks, and keep the research, the product spec, the component proposal and the launch material behind that decision in one place."
tags: ["research", "RS-52"]
timestamp: "2026-12-29T16:16:40Z"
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

### Owner decisions, 2026-12-29

Manuel, 29 December 2026:

- OAuth "Sign in to Atlas" is the general way every MCP client connects (P0). Personal API keys stay as the fallback. OAuth is decided, not built: until it ships, Atlas accepts only personal API keys.
- Manuel maintains elabs-components.
- A full design mockup is required before any public proposal.
- "Blocks" is the term for the pieces a page is built from, explained on first use.
- Dashboards are v1, not launch. A dashboard is a Sites page layout, not a separate asset. It needs table bindings (v1), shared metric definitions (like a master measure in a business-intelligence tool) and filter blocks with one shared selection across all charts on the page.
- Messaging rule, kept: never frame anything as files versus database. What matters is that the user owns the assets.

### Open questions

- The sign-in for outside testers. Recommended: GitHub sign-in.
- The release plan for elabs-components for the Sites work (precondition before Phase 0).
- How the human-only actions, written as "refused from API-key sessions", apply to assistant sessions signed in through OAuth. To settle in the OAuth blocker item (LB-1).
- Where shared metric definitions for dashboards live, and who may change them.
- The remaining open questions are in section 14 of the product spec.
