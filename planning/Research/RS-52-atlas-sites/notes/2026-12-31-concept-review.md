---
type: "Research Note"
title: "Atlas Sites: review of the concept and its research"
description: "Review asked for by the owner on 31 December 2026. The Sites research compared Atlas with tools that publish finished HTML and never surveyed the products that already assemble pages from approved components. Lists seven places where Sites would fall short, what still sets it apart, where the research needs more work, and the owner decision that followed: elabs blocks only for now."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-31T17:37:44Z"
status: "review"
---

# Atlas Sites: review of the concept and its research

Asked for by the owner on 31 December 2026: review the Sites research, compare it with competing projects, and show where Atlas would fall short and where the research needs more work. Written from the eleven notes and three outputs of this topic and from makers' public pages read that day. Nothing here is hands-on. The fuller comparison is in the [market comparison](2026-12-31-governed-composition-market.md).

## Verdict

The research surveyed the wrong peer group for the concept it ended up with. It compared Atlas with tools that publish finished HTML, found that none compose from governed parts, and then chose block trees (RS-44, "Pages always on theme"). The products that already assemble pages from approved components were never surveyed. "No surveyed tool describes this" in the [product spec](../outputs/2026-12-29-sites-prd.md) and in [DG-648](/Roadmap/DG-648-atlas-sites/item.md) holds only because of what was surveyed.

## Rivals the research missed or under-read

| Rival | Type | Overlap with Sites | In the notes of 29 December? |
| --- | --- | --- | --- |
| Puck with Puck AI | Open-source editor, paid AI | Pages assembled only from registered React components; a server API for your own agent | No |
| json-render | Open source | The model may use only components of a catalog you define | No |
| A2UI 1.0 | Open standard | Agents place and configure only registered components | Only as the library's own format |
| Claude Design | Closed | Builds with the customer's real design-system components and checks its output against the system; a team can be held to one approved system | No |
| Webflow MCP 2.0 | Closed | Outside agents build with a site's existing styles and components, with props, slots and variants | Partly: listed as reachable over MCP |
| Builder.io | Closed | Indexes the customer's components, icons and tokens for the AI to reuse | No |
| Canva | Closed | Its MCP server applies Brand Kits and Brand Templates from any MCP client | No |
| SharePoint with Copilot | Closed | A prompt yields a site plan with pages, libraries, lists and starter content | Only Copilot Pages |
| Storyblok, WordPress | Mixed | Component and block content that agents reach over MCP | No |

## Where Sites would fall short

1. **Constrained composition is not unique.** Puck, json-render, A2UI and Claude Design all offer "the AI builds only from approved parts". The lead claim needs a different edge.
2. **Elabs blocks only.** Puck, json-render and Builder.io let a company register its own components. Sites accepts only the elabs catalog, so a company with its own design system must express its brand as tokens. The owner confirmed this limit on 31 December 2026 (below).
3. **Block breadth.** Launch has about 12 blocks, and the library's marketing package has 8 components that Atlas does not install ([library note](2026-12-29-elabs-components.md)).
4. **No editor for people is specified.** The spec defines the `site` MCP tool and no editing interface, although the [pain research](2026-12-29-pain.md) ranks weak hand editing as theme 11. The owner also requires a full design mockup before any public proposal, and none exists.
5. **Website basics are absent.** The spec and the RFC say nothing on sitemaps, social cards, languages, analytics or page speed. The pain research lists search discoverability as theme 13.
6. **Standards drift.** A2UI reached a stable 1.0 on 11 November 2026, and its renderers run inside MCP Apps in Claude and Gemini. No note compares the library's A2UI schema with it.
7. **Reach.** One verified client, sign-in for assistants not built, and self-hosting against hosted rivals that publish in one click. The research already says this.

## What still sets Atlas apart

- **Hard enforcement.** The Atlas server refuses off-theme values and a drawn proof checks the result. Most rivals guide the model instead: a Figma Make user reports made-up output whatever design system is supplied, Microsoft said its page AI does not know an organization's brand rules unless told, and DESIGN.md improves consistency without guaranteeing it.
- **The combination.** No rival read for this review pairs that lock with references between owned assets, a reviewed brand rollout with an impact list, and self-hosting for any assistant. This is an inference from one pass over public pages, not proof.

## Where the research needs more work

- **Redo the landscape for the chosen concept**, and retest the "no surveyed tool" claim. Started in the [market comparison](2026-12-31-governed-composition-market.md).
- **Go hands-on.** Every finding rests on READMEs and makers' pages. Build one brief in Claude Design, Webflow over MCP, Puck AI and open-artifacts, and compare.
- **Validate demand.** There are no interviews yet, the pain data is forum posts with many developers and tool makers, and the lead persona (design-system leads) is not the one the pain research named.
- **Spike feasibility before the contract.** Static drawing of block trees is unproven because the surface is a client component ([change proposals](2026-12-29-elabs-components-proposal.md)), and the theme probe of RS-44 covered one page in Chromium.
- **Test block sufficiency** before building: can the three demo sites reach acceptable quality from about 12 blocks?
- **Research dashboards.** Shared metric definitions (v1) have no study of semantic layers or business-intelligence tools behind them.
- **Fill the spec gaps:** the editor concept with its mockup, and the website basics above.

## Owner decision, 2026-12-31

Asked whether Sites should accept a company's own component library, with three options (elabs blocks only; registered customer components under the same closed rules; decide after the interviews), the owner decided: **elabs blocks only for now.**

What follows, as notes and not as decisions:

- The theme import (DG-609) is how a customer's brand reaches Sites, so it is the answer to "we already have a design system".
- Copy says "approved blocks" and "your brand", never "your components".
- "For now" has two natural points to look again: the interviews with design-system leads before build lock, and the kill criterion on testers who give up a site because the catalog lacks what they need.

# Citations

- This topic: [product spec](../outputs/2026-12-29-sites-prd.md), [elabs-components RFC](../outputs/2026-12-29-elabs-components-rfc.md), [open-source landscape](2026-12-29-oss.md), [commercial landscape](2026-12-29-commercial.md), [pain](2026-12-29-pain.md), [final strategy](2026-12-29-fable-synthesis-2.md), [library note](2026-12-29-elabs-components.md), [change proposals](2026-12-29-elabs-components-proposal.md).
- [DG-648 Atlas Sites](/Roadmap/DG-648-atlas-sites/item.md), [DG-609 design system import](/Roadmap/completed/DG-609-design-system-import/item.md), [Pages always on theme](/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-pages-always-on-theme.md).
- Outside facts, with addresses and evidence grades, are in section 6 of the [market comparison](2026-12-31-governed-composition-market.md).
