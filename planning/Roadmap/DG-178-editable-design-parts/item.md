---
type: "Roadmap Item"
title: "Editable document design parts"
description: "The brand artwork that document templates use (streaks, data lines, swooshes, backgrounds) shows in the hosted Catalog, Explorer and sidebar, and admins can add, replace, remove, move and retire pieces; a change goes live at once in every document using that design. Documents, the Pages view, the PDF and published views draw the current version."
tags: ["roadmap", "DG-178"]
timestamp: "2026-11-11T09:22:26Z"
status: "active"
mcp: "follow-up DG-335"
---

# Editable document design parts

## Goal

The brand artwork that document templates use (streaks, data lines, swooshes, backgrounds) shows in the hosted Catalog, Explorer and sidebar, and admins can add, replace, remove, move and retire pieces; a change goes live at once in every document using that design. Documents, the Pages view, the PDF and published views draw the current version.

## Why it matters

Owner report 2026-10-19: the design primitives used in templates cannot be seen or changed anywhere in the app; today they ship as code (catalog/design.yaml and public/icons/design) and only a release can change them. Owner decision the same day: make them editable now.

## Owner decisions

- 2026-10-19: make the design primitives editable now.
- 2026-10-19: the first version covers both the artwork pieces and the whole page designs (cover layout, fonts, colours, headers and footers, such as the whitepaper design). Page designs are code today (`src/managed/document-export/designs/`), so this needs a stored design format that the Pages view and the PDF read.
- 2026-10-19: writers get no picture controls in a document. Admins change the artwork in the design itself, and every document using that design changes together.
- 2026-10-19: in Edit, an admin can remove a design's pictures and move them to another place on the page. Cover and chapter art sit at fixed spots in code today (`WHITEPAPER_PLACEMENTS` in `src/managed/document-export/designs/whitepaper.tsx`).
- 2026-10-19: the art pieces must show in the hosted Catalog, where admins change them. Today they reach only the hosted catalog API (`/api/catalog/all`, its `design` group, DG-168) and the MCP tools; the Public > Catalog area converted by DG-129 holds no design entries, so the owner sees none.
- 2026-10-19: no approval step. An admin's change to a design piece or page design goes live in every document using it straight away; there is no draft or review for design changes. Keep the previous version so a mistaken change can be undone.

## Milestones

- [x] Owner decisions recorded: which parts are editable (artwork pieces and whole page designs), who may edit (admins) and who approves (nobody: changes go live at once).
- [x] Design pieces are stored as hosted items an admin changes directly, with earlier versions kept for undo; the shipped pieces are added once per server and never re-added after an admin deletes one.
- [x] The hosted Catalog, Explorer and sidebar show the design pieces; an admin can add, replace and retire one, everyone else reads them.
- [x] In Edit, an admin removes a picture from a design and moves one to another place on its pages; every document using the design follows at once.
- [x] Documents, the Pages view, the PDF, published views and the MCP catalog tools read the current pieces; a document naming a retired piece draws nothing and is flagged.
- [x] Hosted browser walk checks cover listing, an admin editing a piece, and a document drawing the edited piece.
- [ ] Page design editing (fonts, colours, headers, footers) and adding a new picture to a design: later release, owner decision 2026-10-26, not release-holding.

## Log

- 2026-10-19: Built the first slice. Migration `035-design-changes.sql` (schema 35) keeps two append-only logs per tenant, one for each design piece's picture and one for each page design's picture list; the latest row is the current state, an undo appends the version it returns to, and "Restore original" is a change that can itself be undone. Routes under `/api/catalog/design` read the state for anyone signed in and take changes only from administrators (403 otherwise), live at once with no approval. The Document artwork folder shows in the Catalog page (a "Browse all" link on its shelf) and in the sidebar under Public › Catalog; there an administrator replaces a piece's picture with an SVG or PNG, undoes or restores it. In the Pages view "Edit artwork" (shown only while the document is in Edit mode) lets an administrator drag or nudge a cover or chapter picture, remove one, and undo or restore the design's layout; the Pages view and the PDF draw the current pictures and placements. Contract: `docs/managed-platform-contract.md` (Design changes, DG-178) and `docs/managed-storage.md` (schema 35). Checks: `scripts/tests/design-changes.test.mjs`, `scripts/integration/hosted-design-changes.test.mjs`, and the hosted walk's Step 21s2 in `scripts/tests/managed-e2e-browser.mjs` (listing, an admin replacing a piece, a reader seeing it without controls and refused, a whitepaper's picture dragged, removed, undone and restored).
- 2026-10-19: Still open, so the item stays active: adding a new piece and retiring one (and flagging a document that names a retired piece); editing whole page designs beyond picture placement (fonts, colours, headers and footers); adding a picture to a design; confirming that published views and the MCP catalog tools answer a replaced picture; and a walk check that a document draws a replaced piece.
- 2026-10-20: The hosted walk on `wp/documents-publish` (base `0e491105`, 1106 of 1108 checks) fails two checks that this item's 2026-10-19 changes left behind; the owner chose to track them in this item; both must pass before the combined release with DG-180 and DG-181. (1) Step 21s, "every Design piece's artwork loads and shows the directive that places it", still counts `<code>` snippets on the Catalog page's Design shelf, which since `99be58de` shows an insert hint with the directive only in its `title` (`{"drawn":9,"snippets":[]}`). (2) The brand-block walk's click on Insert › Hero (`[data-tool-choice="insert-hero"]`) times out with "element is outside of the viewport" at 1440×900: the document Insert menu has grown past the window's height, so its last entries cannot be reached without scrolling.
- 2026-10-27: Milestones 2, 3, 5 and 6 ticked on the evidence of `93f27d78` (migration `050-design-pieces.sql`, schema 50; acceptance criteria A1-A7 in `log.md`), re-run on main `bd41b7d7`: DB suite `hosted-design-changes` 1/1 ("design changes: replace, restore and undo pictures and layouts, administrators only"); walk `--only whitepaperWalk,designChangesWalk` (Steps 21s and 21s2) 80/80, log `2026-10-27T12-27-42-482Z-walk.log`. Still open, recorded as its own open milestone so the item stays active: editing whole page designs (fonts, colours, headers and footers) and adding a picture to a design, deferred to a later release by the owner on 2026-10-26 and not release-holding.

## Open gaps (audit 2026-10-26)

Checked against main `8e3162e3`'s code and tests, not against this log. All three closed by `93f27d78` (migration 050), seen passing again on main `bd41b7d7` on 2026-10-27 (see the log):

- Closed: an administrator adds and retires a piece, each undoable; the shipped pieces are seeded once and a retired one is never re-seeded.
- Closed: the MCP catalog tools, the continuous view and the print view read the tenant's current pieces; a document naming a retired piece draws nothing there and is flagged.
- Closed: walk Step 21s2 checks a replaced piece in a whitepaper's pages, an added piece listed, and a retired piece leaving the Insert list with its document flagged.

## Linked research

No linked research yet.
