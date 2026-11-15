---
type: "Research Note"
title: "Document asset — owner interview of 2026-10-14"
description: "The owner's answers, in the order asked, that define the Document asset: freshness, publication, embeds, access, images, notifications, kinds, templates, export, MCP, research bundles, anchors, first slice, timing and naming."
tags: ["research", "RS-10", "decisions"]
timestamp: "2026-10-14T18:30:00Z"
status: "final"
---

# Document asset — owner interview (2026-10-14)

The owner asked to be questioned until the concept was fully understood. Recommended options were
offered where Atlas's existing model suggested one; the answer column is what the owner chose.
Numbers D1–D33 are cited by the concept output and the DG items.

## Scope and purpose

| ID | Question | Owner's answer |
| --- | --- | --- |
| D1 | Second new asset type | A slide deck; not in focus now. Design seams for it, nothing more. |
| D2 | Who writes and reads documents first | Presales solution docs, product/PM reference docs, internal runbooks/how-tos, LLM-generated docs via MCP — all four. |
| D3 | Timing against Internal V1 | Parallel authoring track (like the diagram kinds of RS-08); does not block the V1 gate. |
| D4 | UI name | "Document". |
| D5 | First slice used for real | Presales solution design. |
| D6 | Deliverable of this session | RS topic plus allocated DG items. |

## Freshness, publication and governance

| ID | Question | Owner's answer |
| --- | --- | --- |
| D7 | A referenced diagram gets a new publication | The document shows each part's latest publication automatically; drafts never leak in. |
| D8 | What a published document is | A live page plus an "as approved" record of exactly what was approved. |
| D9 | Reader lacks access to a referenced part | A neutral "restricted part" placeholder; nothing of the part leaks. |
| D10 | Referenced part trashed or unpublished | Show the last published content, marked as withdrawn; the document owner is notified. |
| D11 | Published documents embedding drafts | Not allowed: drafts may be referenced while writing, approval refuses until every part is published (as for diagrams today). |
| D12 | Copying a document (e.g. presales adapting a PM document) | The copy's text is the copier's; embeds stay live to the originals. |
| D13 | References renamed/reordered (story steps, headings) | Hidden stable ids that survive renames. |
| D14 | Where those ids live | Short generated ids written into the source (story step `id`, heading id) automatically. |

## Embeds

| ID | Question | Owner's answer |
| --- | --- | --- |
| D15 | Story embed | Both: one step as a figure cropped to the step's targets with title, text and callouts; and a whole story as one figure + text per step. |
| D16 | Whole-diagram embed | Static picture with an "open in Atlas" link (not an interactive canvas). |
| D17 | Lens of a figure | Author picks per embed; technical by default. |
| D18 | Sub-document | Seamless (headings re-levelled), provenance on hover (source, owner, version, open). |
| D19 | Smaller parts to pull in | A diagram's documentation text, one element card, a catalog entry, a section of another document — all four — plus images. |
| D20 | Images | Uploads are attached to the document by default; one action promotes an image to a governed, reusable Image asset. Not catalog entries. |
| D21 | Different wording for a customer | Local caption/text override per embed; the figure stays live and the override is flagged when the source text changes. |
| D22 | Internal-only content | Authors can mark sections, embeds and diagram elements internal; they are dropped from customer exports and future guest views. |

## Change awareness

| ID | Question | Owner's answer |
| --- | --- | --- |
| D23 | Back-references | "Used in" on every asset; diagram node docs can link to a document section; document owners are notified. (A publish-time impact warning was not chosen.) |
| D24 | Notification channels | In-app inbox by default; email per change and a daily digest are user settings, off by default. |
| D25 | Readers | "Updated since your visit" markers on changed parts, per reader. |

## Structure, authoring and output

| ID | Question | Owner's answer |
| --- | --- | --- |
| D26 | Structure beyond free Markdown | Templates, document kinds and front-matter fields; users can create and maintain document templates. |
| D27 | Initial kinds | Solution design, reference architecture, research (with proper OKF logic), product description (customer-facing template). |
| D28 | What a kind does | Suggests sections with guidance, requires front-matter fields, sets its own print/export style. Publishing is not blocked for missing sections. |
| D29 | Templates | A copy with `{{placeholders}}` and guidance that disappears once filled; not linked to the template afterwards. Templates live in Public/Templates under folder-owner governance; kinds ship with Atlas. |
| D30 | Editor | Markdown source with pickers and a live preview first; WYSIWYG with live blocks after two upstream changes in the elabs editor. |
| D31 | Export | Branded PDF (cover page with title, customer, author, date, version; customer logo; generated TOC and page numbers) and flattened Markdown. Each export is recorded with the version of every part it contained. Customers see PDFs now and read-only guest links later. |
| D32 | MCP | Read flattened, create and edit, fill a template, draft from diagrams — all four. |
| D33 | OKF research | A research topic is a bundle (topic, notes, outputs, sources as Atlas documents with OKF front matter and citations), reviewed and published as one unit, Atlas-native (no Git sync). |

# Citations

- Owner answers given in the Atlas planning session of 2026-10-14 (this note is the record).
- [RS-08 diagram kinds](../../RS-08-diagram-kinds-and-layout-families/topic.md) for the parallel-track precedent cited in D3.
