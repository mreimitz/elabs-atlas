---
type: "Research Output"
title: "Can this concept compete with Airtable?"
description: "An honest product check: Atlas tables should not be sold as an Airtable replacement, but can win as the one table that feeds every asset. What Airtable users ask for, what the concept covers, six additions for the first version, one bet, and what to leave out."
tags: ["research", "output", "RS-45"]
timestamp: "2026-12-17T18:40:00Z"
status: "review"
---

# Can this concept compete with Airtable?

Date: 2026-12-17. Answers the owner's question about [one concept](2026-12-17-one-concept.md). On 2026-12-17 he accepted the bet (section 3) for after version one. Of the six additions, several links in one cell, larger formulas and colour by condition go into version one; calendar, files and messages into version two.

**How good is the evidence.** Airtable's own pages and forum were read in extracts. Many "why people leave" articles come from competitors. Nobody publishes how many people want a feature, so the order below is judgement. On G2 Airtable holds 4.6 of 5: most users are content.

## 1. Verdict

1. **As an Airtable replacement: no.** It lacks automations, calendars, files in cells and an app builder. Baserow and NocoDB already offer most of that, self-hosted.
2. **As the one table that feeds every asset: yes.** A first-class table, standing alone or belonging to another asset, that documents, charts, diagrams, stories and pages all read, with reviewed numbers, rights that hold across connections, on the company's own server and in its design. (The first version of this paper said "the table inside a document". The owner ruled the same day that this is too narrow.)
3. **The closest danger is Airtable Canvas.** It comes from the other side: apps, fixed reports and slide decks that read a base live, on every plan since 18 November 2026. Its reports are fixed snapshots, its slides read live: the same split as ours, without a review step in what was read.

## 2. What users ask for

| Request | Airtable today | Our concept | Decision |
| --- | --- | --- | --- |
| No surprise at record limits | 50,000 (Team) and 125,000 (Business) per base, shared by its tables | 100,000 per table, 2 million per workspace, tested to 10 million | Covered |
| Price per person | 20 to 54 dollars per person and month | Own server, no seats | Covered |
| People see only their rows or columns | Field rights limit editing, not seeing; per-person filters work in interfaces only | Own rows only; connected values checked per person | Covered, extend to "rows that name me" |
| Undo, history, backup | Two weeks to one year, whole-base snapshots | 90 days, per table | Covered |
| A document or PDF from a row | Not automatic without outside tools | Not in the concept; Atlas documents already take placeholders | **The bet** |
| Automatic messages and rules | Large, recently extended | Missing | **Add**: messages only |
| Colour by condition | Rows get a colour mark; cells only in interfaces, not in the grid | Missing | **Add** |
| Calendar | Yes | Missing | **Add** |
| Files and pictures in a row | Yes | Missing | **Add** |
| Several links in one cell | Yes | Left out of the first version | **Add**, reverses section 10 of the concept |
| Formulas with conditions, dates and text | Yes | Arithmetic only (chart formulas) | **Add**: if, date difference, joining text |
| Find and merge duplicates | Extension or script; asked for in September 2026 | Missing | Second version |
| Bring an Airtable base along | Baserow and NocoDB import links too | Missing; Excel and CSV only | Second version, if anyone asks |
| App builder | Interfaces, Canvas, Omni | Pages from components (RS-44) | Second version |
| Working offline | Very limited | Missing | Leave out |
| Public forms without sign-in, guest portals | Yes | Everyone signs in | Leave out |
| A built-in assistant | Omni | The person's own assistant through MCP | Leave out |
| A builder for automations | Yes | Missing | Leave out; assistants can do it |

## 3. The bet: a document for every row

Airtable users have asked for it for years and are sent to outside tools. Atlas has the other half: documents with placeholders (`template_fields`), in the company's design. "Make a document for each supplier" would turn one table and one template into reviewed documents that still know their row. To be designed; the PDF side depends on existing roadmap items.

## 4. Timing

Bending Spoons completed its purchase of Airtable on 4 September 2026 and cut a large part of the team in October. No price increase is announced. Customers are looking around, but moving a base is heavy work, so few will switch for a better table alone.

## 5. Not proven

- No Airtable user was asked. Five conversations would be worth more than this paper.
- Canvas in regions outside the United States: excluded during the beta, the state after November was not found.
- Effort for the six additions was not estimated.

# Citations

- [Airtable plans](https://support.airtable.com/docs/airtable-plans)
- [Fall release](https://community.airtable.com/announcements-6/fall-release-omni-2-0-airtable-canvas-a-bigger-mcp-agent-audit-logs-and-upcoming-agent-permissions-48850)
- [Requests under the September 2026 announcement](https://community.airtable.com/announcements-6/airtable-community-announcement-48746)
- [Page Designer and PDF](https://community.airtable.com/automations-8/page-designer-extension-pdf-generate-47188)
- [Colour by condition](https://support.airtable.com/docs/record-coloring-in-airtable)
- [Canvas for everyone](https://community.airtable.com/announcements-6/airtable-canvas-is-now-generally-available-48955)
- [What field permissions cover](https://viewsandbases.com/article/why-you-cannot-restrict-sensitive-data-in-airtable-and-what-to-do-instead)
- [NocoDB and Baserow compared](https://blog.elest.io/nocodb-vs-baserow-which-open-source-airtable-alternative-should-you-pick/)
- [Staff cuts after the purchase](https://management.org/airtable-cuts-a-large-share-of-staff-and-the-way-bending-spoons-announced)
