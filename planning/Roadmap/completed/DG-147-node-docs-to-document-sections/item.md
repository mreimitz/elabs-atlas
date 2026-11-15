---
type: "Roadmap Item"
title: "Diagram node docs linking to document sections"
description: "A diagram node's `docs:` may point to `ws/<doc>#section:<id>`, and the node's detail card opens that section."
tags: ["roadmap", "DG-147", "v2", "V2", "documents"]
timestamp: "2026-10-17T00:50:21Z"
status: "done"
deferred_by: "V2 parallel authoring track (owner decision 2026-10-14, like RS-08); allocated 2026-10-14 from RS-10 in delivery order 12 of 13"
depends_on: ["DG-142"]
milestone: "V2"
release: "v2"
---

# Diagram node docs linking to document sections

## Goal

A diagram node's `docs:` may point to `ws/<doc>#section:<id>`, and the node's detail card opens that section.

## Why it matters

Owner decision D23: back-links from diagrams to documents (RS-10 §9).

## Order and dependencies

Delivery order 12 of 13 in the document track (RS-10 §15). Depends on DG-142. Builds on DG-146's link reader (`parseDocumentLink`) and part cut, which reach main before this item's build starts; this item uses them unchanged.

## Assumptions (from RS-10, decisions D7, D9, D22 and D23, and the owner's answers of 2026-10-16)

- **Grammar.** A `docs` value that starts with `ws/` is a document link, read by DG-146's `parseDocumentLink` (RS-10 §2). It must name a section: `ws/<document>#section:<id>`, or `ws/<document>#part:<path>/section:<id>` inside a research bundle. Any other `docs` value under `ws/` (a whole-document link, a part without a section, another fragment, a malformed id, a value over 1,024 characters, an old workspace path) is a **warning, never an error** (owner decision 2026-10-16, the same rule as for research topic types), so diagrams saved before this item still save and load. `bad-ref` is always an error, so the warning uses a warning-severity code in the dialect's one issue table, shared by the browser and the server. Every other `docs` value (`https://…`, empty, anything else) is unchanged. No stored fixture, workspace or catalog file has a `ws/` docs value today.
- **Where it applies.** The rule follows the `docs` field (architecture zones and nodes). Zones have no detail card, so a zone's link is validated but opens nothing, as a zone's web link today. A node's own section link replaces the catalog's "Open docs", as a node's own web link does.
- **A link, not a pin (owner decision 2026-10-16).** The diagram save records nothing for the link: the section follows the target's current publication at read time (D7). A document's "Used in" does not list diagrams that link to its sections; the reverse index is unchanged; no migration, and the reservation of number 032 is released. The hosted save and the MCP diagram write reach the same diagnostic through the shared dialect; no MCP code changes (DG-144 owns that surface).
- **Reading.** The card reads the document as the person viewing it, with the same author-or-published read the document page uses: someone who may author the target sees its head, everyone else its current publication; drafts never leak (D7). No new route.
- **Section rule.** The section is cut by DG-142's rule (`includedPart` with `section`, unchanged; DG-146 ends a section at its part's end). The combined form also requires the section to lie in the named part. A section of internal text keeps its internal mark (D22).
- **Access (D9).** Before a successful read the card names nothing: a generic action, no title, heading or document id. Any failed read (unknown document, no access, server refusal) shows one fixed line, identical for an unknown and an unreadable document. Only after a successful read does the reader learn that the section is missing from the document.
- **Published viewer (owner decision 2026-10-16).** A published stand-alone HTML diagram shows nothing for a section link: no action, no note, no copied text and no link back to Atlas. The publisher writes every `ws/` `docs` value in every published diagram file (the root and each embedded component) as `docs: ""`, so the file holds neither the section address nor any section text, and the empty value keeps the catalog's "Open docs" away, as on the hosted card.

## Steps and checks

1. Dialect rule, pure and React free: one helper in `src/spec/dialect/` reads a `docs` value into a section link (`documentId`, optional `part`, `section`) with DG-146's `parseDocumentLink`; the validator reports a warning (never an error) at the `docs` key for any other `ws/` value; `docs/dialect-v1.md` documents both forms and the warning. Check: dialect unit tests for both valid forms and each other form (whole document, part only, `#step:`, upper-case id, bad section id, trailing text, 1,025 characters, an old `ws/components/…` path) giving exactly one warning with its range and no error; an `https://` link, an empty value and a relative value give no new diagnostic; `pnpm compat:corpus` passes with no fixture updated; no `src/spec` file imports React; one test shows the hosted content engine reports the same warning; a hosted save test: a diagram text from before this item with an old-style `ws/` docs value saves and reads back unchanged, with only that warning.
2. Card read model and hosted section reader: `resolveNodeDetails` gains the node's section link and drops the catalog's "Open docs" when it has one; a new hosted component draws one generic action, "Open linked section", which opens a dialog in place, reads the document as the viewer (author head or current publication), cuts the section and draws it with the safe Markdown renderer, then shows the document title, the section heading and "Open document" at that section (DG-146's address). The detail card and the document element card pass it through a new `DetailsCardBody` slot, in hosted mode and never in an embedded preview. Check: read-model tests (both forms, catalog link dropped, web links unchanged); component tests with a stub client for a published section, an author's draft, a reader's view of a draft (publication shown), an internal section (mark kept), a missing section, a part that does not hold the section, and unknown versus unreadable (404 and 403) giving byte-identical output with no title, heading, id or text; no request before the dialog opens; Esc closes the dialog and focus returns to the action.
3. Published viewer (owner decision: nothing): the publisher writes each `ws/` `docs` value as `docs: ""` in every published diagram file, and the viewer build swaps the hosted component for an adapter that draws nothing. Check: a publish test on a diagram whose node and an embedded component's node link to a published section: the published file contains neither the section address (no `ws/<document>`, no `#section:` or `#part:` text from the link) nor any text of the section, and makes no network request; its card shows no section action and no catalog "Open docs" for that node; every other card line matches the authoring card.
4. Shared seam, solo, last in the dialect: the `docs` field's description in `src/spec/dialect/definitions.ts` names the section form (description only, no pattern); `pnpm schema:build` regenerates `schema/`; `docs/managed-server.md` states the link rule beside DG-142's section rule (outside DG-146's research bundle section). Check: the schema diff is the description string only; a second `pnpm schema:build` leaves no diff; `pnpm compat:corpus` and `pnpm format:check` pass.
5. Shared seam, solo, last: browser walk Step 21q, after the last step-21 walk and before Step 22. Check: one person publishes a document with a heading id and saves a diagram whose node links to that section; the card's action opens the section in place with its text; "Open document" lands on the document at that section; a second person without access to the document sees the neutral line, identical to the line for an unknown document id; no page errors and no 5xx. The slice (Step 21q with the document, template, references and includes walks) passes.

## Milestones

- [x] Dialect accepts document-section docs links with validation
- [x] Node detail card shows and opens the section

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
