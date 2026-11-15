---
type: "Roadmap Item"
title: "Document kinds, front matter and templates"
description: "Ship the kinds solution design, reference architecture, product description and research with required front matter, suggested sections with guidance and an export style each, and document templates in Public/Templates with `{{placeholders}}` and guidance that disappears once filled."
tags: ["roadmap", "DG-140", "v2", "V2", "documents"]
timestamp: "2026-10-16T07:52:07Z"
status: "done"
deferred_by: "V2 parallel authoring track (owner decision 2026-10-14, like RS-08); allocated 2026-10-14 from RS-10 in delivery order 5 of 13"
depends_on: ["DG-136"]
milestone: "V2"
release: "v2"
---

# Document kinds, front matter and templates

## Goal

Ship the kinds solution design, reference architecture, product description and research with required front matter, suggested sections with guidance and an export style each, and document templates in Public/Templates with `{{placeholders}}` and guidance that disappears once filled.

## Why it matters

Owner decisions D26–D29: presales start from a solution-design template; folder owners maintain templates, kinds ship with Atlas (RS-10 §7).

## Order and dependencies

Delivery order 5 of 13 in the document track (RS-10 §15); presales solution-design slice (D5). Depends on DG-136.

## Notes

A document kind (solution design, reference architecture, product description, research) is the `kind:` field of a document's front matter, as RS-10 §1 and §7 set out: it is not a new stored asset kind, so there is no migration and no change to the contract's kind enums. Front-matter diagnostics use the contract's existing codes (`missing-field`, `wrong-field-type`, `not-in-enum`), so the API schema does not change either. The kind definitions live in one pure data module the server validates with and the client reads (the precedent is the shared catalog hierarchy helper). This item owns front-matter rules and, in the editor, placeholders and guidance blocks; DG-137 owns the Markdown body grammar (directives, heading ids) and directive rendering. Each hooks into the shared inspection and preview files with one minimal call.

## Assumptions (follow RS-10 and existing contracts, not asked)

- `kind:` is optional: a document without it stays free Markdown and valid, as DG-136 ships it. An unknown `kind:` value, a missing or empty required field, a field of the wrong type, and an `audience` other than `internal` or `customer` are each one `error` diagnostic, so such a revision may be saved only as a private draft, like any invalid document (RS-10 §7: "a validation error on the document"). Missing suggested sections produce no diagnostic (D28).
- Required fields per kind are those of RS-10 §7: solution design `title`, `customer`, `audience`; reference architecture `title`, `product`; product description `title`, `product`, `audience`; research the OKF fields `type`, `title`, `description`, `tags` (a list of text) and `status`. The full OKF rules for research bundles are DG-146's.
- Each kind names an export style (`customer-cover`, `internal-reference`, `customer-brochure`, `internal-report`); DG-141 applies them. This item only defines them.
- A placeholder is `{{name}}` (letters, digits, `-` and `_`, starting with a letter), outside fenced code. Placeholders are never server diagnostics, because a template holds them by design; a placeholder value such as `"{{customer}}"` fills a required field. Filling a placeholder in the editor replaces every occurrence. In the front matter, it rewrites the YAML scalar the placeholder sits in, so the value is escaped for that scalar. A plain value that would then read as a number, `true` or `null` is written double-quoted. A fill that would change any other value, or leave the front matter unreadable, is refused: the source stays as it was and the fields panel says so (lead decision 2026-10-15, after review). The client reads front matter within the server's read budget (2,000,000 bytes, 50,000 lexemes, flow depth 48), so its line-level messages match what a save reports; the size is copied, not imported, and a test keeps it equal.
- A guidance block is a `:::guidance` … `:::` container inside a section (the text from one heading to the next heading of any level). It is shown, styled as guidance, while its section has no other non-blank text, and removed from the preview, the reading page and exports once it has. The source text keeps it until the author deletes it, so emptying the section shows it again; Atlas never edits the author's text on its own.
- Creating a document from a template copies the template's exact text and keeps no link to it (D29); the name typed in the create dialog fills `{{title}}`. Choosing a kind without a template starts from the kind's outline: front matter with its required fields as placeholders, then each suggested section with its guidance. Templates are listed under the kind their front matter names; a template without a kind is listed with the blank document.
- The solution-design template text is written by this item from RS-10 §7 for the owner to review. A server whose starter content is already complete (the live server) does not receive it through the starter seed: the Templates folder owner adds it there, or a later item adds starter updates.

## Steps and checks

1. Kind registry and front-matter rules: a pure data module `server/managed/document-kinds.mjs` (with type declarations for the client) defines the four kinds with label, required fields and their types, suggested sections each with guidance, and export style; `server/managed/document-inspection.mjs` calls its front-matter check through one hook once the front matter reads as a mapping. The contract's Documents section describes the rules. Check: unit tests prove each kind valid with its required fields and with placeholder values, and one diagnostic (code, path, severity) for each missing, empty, wrongly typed or out-of-range field and for an unknown kind; every existing document-inspection test passes unchanged.
2. The solution-design template `workspace/templates/solution-design.md`, staged by the managed build as starter content and seeded by the starter seed as a published document in Public/Templates. Check: starter-seed and build-staging unit tests list it as a document; the starter-content database suite seeds it as a valid, published document of kind `doc` in Public/Templates and a second run changes nothing; `pnpm build:managed` stages it.
3. Client kind registry, placeholders and guidance as new modules: the kinds with labels and illustrations, the outline of a new document of each kind, finding and filling placeholders, finding guidance blocks and whether their section has content, and the fields panel and guidance block components. Check: unit tests for placeholder finding (fenced code skipped), filling (every occurrence, front-matter quoting kept valid), guidance visibility per section, and the outline of each kind passing the server's front-matter check.
4. Create from template in the Document step and the editor wiring (after DG-136 steps 6 and 7): the Document step shows the four kinds with illustrations and, for the chosen kind, its outline and the readable templates of that kind; the document page lists unfilled placeholders as fields and the preview shows guidance only for empty sections. Check: unit tests for the template list per kind, the created text (exact copy, `{{title}}` filled, no template link), and the preview's guidance rule; diagram creation unchanged.
5. Hosted browser proof (after DG-136 step 8): creating a document from the seeded solution-design template, seeing its placeholders as fields, filling one, and watching a section's guidance disappear once the section has text. Check: the walk passes with no page errors.

## Milestones

- [x] Kind definitions with front-matter validation and section guidance
- [x] Template placeholders and guidance blocks in the editor
- [x] Create-from-template in the Document step with kind illustrations
- [x] A solution-design template seeded in Public/Templates

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
