---
type: "Research Note"
title: "Market value of reuse by reference"
description: "Evaluates how much reuse of one asset inside other assets is worth on the market: where it earns money (component content management, design libraries, sales content, architecture models), where it failed to carry a product (Loop, synced blocks), and why governed reuse is the paid part. Each fact carries its source and an evidence grade."
tags: ["research", "note", "RS-53"]
timestamp: "2027-01-01T11:45:00Z"
status: "review"
---

# Market value of reuse by reference

Asked for by the owner on 1 January 2027, before any governance work: how valuable is the reuse of assets in other assets on the market?

**Method.** Web pages read on 1 January 2027 as search extracts or fetched pages. Nothing was installed or tried. **Grades.** **B** the maker's own page or own survey, read as an extract. **C** a third party. Vendor surveys and vendor-paid studies are marked as such; treat their numbers as direction, not proof.

## 1. Verdict

Reuse by reference is a proven capability that people pay for, but only where it is governed and where being wrong is expensive. As a bare feature it is a commodity, and it has not pulled adoption by itself. On the market, governance is what turns reuse into value.

## 2. Where reuse earns money

| Market | What is sold | Evidence | Grade | Source |
| --- | --- | --- | --- | --- |
| Technical documentation (component content management) | Topics written once and assembled into many manuals | A software category of its own. Analyst estimates differ: about 2.1 billion US dollars in 2025 growing 10.9% a year, or about 3.1 billion in 2024 growing 8.8% | C | <https://reportsanddata.com/report-detail/component-content-management-system-ccms-market>, <https://www.credenceresearch.com/report/component-content-management-systems-market> |
| Same | Return on investment | 300% to 961% over five years by company size in a study for one vendor; 287% with a payback of 13.9 months in a study for another; reuse named as one third of the time saved per assignment in a vendor's customer survey. All three are vendor-funded | B | <https://www.rws.com/content-management/blog/benefits-content-reuse-how-it-delivers-ROI-CCMS/>, <https://business.adobe.com/blog/legacy-content-systems-stifle-innovation>, <https://www.paligo.net/resources/webinar> |
| Design systems | Shared libraries whose components update in every file | Team libraries are a headline feature of the first paid plan. The organization plan (55 US dollars a seat a month) sells the tools to watch adoption, stage changes and roll out updates | B | <https://www.figma.com/pricing/>, <https://www.figma.com/organization/> |
| Sales content | One approved library, content updated in every deck and document | About 2,000 organizations use one vendor's library. A survey of 164 B2B teams by another vendor: 71.3% update facts in customer-facing content by hand, 53% say outdated or off-brand content reaches customers monthly or more often | B | <https://seismic.com/products/livecontent>, <https://visme.co/blog/keep-sales-decks-on-brand/> |
| Architecture diagrams | One model, many diagrams | A modelling tool's core promise: an object is reused across diagrams and one edit changes it everywhere | B | <https://docs.icepanel.io/core-features/diagramming> |

## 3. Where reuse did not carry a product

| Product | What happened | Grade | Source |
| --- | --- | --- | --- |
| Microsoft Loop | The purest "live component everywhere" bet, included in the office suite. One advisory firm reports it switched on in most tenants and used by almost nobody; the claim carries no numbers | C | <https://ai-playbook.arup.com/research/loop-pages-workflow-research.html> |
| Same | Loop components are being retired from the web version of the note-taking app by mid-September 2026 | C | <https://mc.merill.net/message/MC1454385> |
| Same | A deployment partner's lesson: it fails as a feature rollout and works when tied to one workflow problem | C | <https://www.epcgroup.net/blog/microsoft-loop-enterprise-collaboration> |
| Notion synced blocks | A free convenience. A support answer warns that access follows the original and that removing the original can remove every synced instance | C | <https://www.sikayetvar.com/en/notion-us/notion-broke-my-synced-blocks-how-can-i-fix-them-q-43230> |
| Confluence | Reuse beyond the basic excerpt is a paid add-on with 3,565 installs: a specialist need, not mass demand (the reading is a judgment) | B | <https://marketplace.atlassian.com/apps/169/multiexcerpt?tab=overview> |
| The category itself | A vendor's own blog: a reuse percentage is not a business measure by itself | B | <https://business.adobe.com/blog/measuring-content-roi-without-vanity-metrics> |

## 4. What separates the two groups

The products that earn money ship reuse together with control. The control is the part that is sold at the higher price.

| Control | Example | Grade | Source |
| --- | --- | --- | --- |
| Updates are staged, rolled out and measured | The organization plan of the design tool | B | <https://www.figma.com/organization/> |
| A page is marked verified for a period; the owner is told when it lapses; verified pages show a mark in search and are more visible to the product's AI. Business and Enterprise plans only | Notion page verification | B | <https://notion.com/help/wikis-and-verified-pages>, <https://www.notion.com/help/guides/verify-knowledge-your-teammates-can-trust-with-page-verification> |
| Administrators see how many pages are synced in and out of each document. Enterprise plan | Coda sync pages | B | <https://help.coda.io/hc/articles/39555901422605> |

## 5. Why assistants raise the value

In one vendor's survey of 143 founders, operators and engineers, 76% had seen an AI tool pick up an outdated document and give a wrong answer with confidence. The same survey's point: people trust a document more when it looks polished and ranks high, and those are the signals that go stale last. Grade B, <https://slite.com/learn/dangers-of-stale-documentation>.

Judgment: assistants make polish free and copies cheap. Looking good no longer says that someone stands behind an asset. Trust has to come from facts a person and an assistant can both read.

## 6. What this means for Atlas

1. The difference is real in Atlas's own field. The [market comparison for Sites](/Research/RS-52-atlas-sites/notes/2026-12-31-governed-composition-market.md) found that the open artifact workspaces have no references between artifacts, and most rivals reuse inside one kind only.
2. Without control, reuse is a liability: one silent change, or one source nobody keeps current, reaches every asset that uses it.
3. Demand inside Atlas is unproven. `PRODUCT.md` states that no adoption figures exist.

## 7. Limits

- Most numbers come from vendors, with small samples. The two market sizes disagree with each other.
- The Loop finding is one firm's observation without a source.
- Nothing here measures Atlas itself. The [built-today note](2027-01-01-built-today-and-live-probe.md) holds the only first-hand observations.

# Citations

- This topic: [built today and a live probe](2027-01-01-built-today-and-live-probe.md), [concept](../outputs/2027-01-01-governed-reuse-concept.md).
- [Market comparison for Sites](/Research/RS-52-atlas-sites/notes/2026-12-31-governed-composition-market.md), [reuse note for Sites](/Research/RS-52-atlas-sites/notes/2026-12-29-atlas-reuse.md).
- `PRODUCT.md`, "Evidence on Hand".
- External sources are linked in sections 2 to 5, each with its evidence grade.
