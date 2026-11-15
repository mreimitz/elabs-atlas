---
type: "Roadmap Item"
title: "Document MCP tools and drafting guidance"
description: "External LLM sessions read documents raw and flattened, search referenceable parts, create documents from scratch or a template, fill placeholders, write and validate them, guided by document authoring guidance for drafting from diagrams."
tags: ["roadmap", "DG-144", "v2", "V2", "documents"]
timestamp: "2026-10-16T14:09:44Z"
status: "done"
deferred_by: "V2 parallel authoring track (owner decision 2026-10-14, like RS-08); allocated 2026-10-14 from RS-10 in delivery order 9 of 13"
depends_on: ["DG-137"]
milestone: "V2"
release: "v2"
---

# Document MCP tools and drafting guidance

## Goal

External LLM sessions read documents raw and flattened, search referenceable parts, create documents from scratch or a template, fill placeholders, write and validate them, guided by document authoring guidance for drafting from diagrams.

## Why it matters

Owner decision D32; Atlas calls no model, so MCP is how LLM-generated documents happen (RS-10 §11).

## Order and dependencies

Delivery order 9 of 13 in the document track (RS-10 §15). Depends on DG-137.

## Notes

The tools live on the hosted `/mcp` endpoint and act as the API key's person with exactly that person's current permissions: every tool calls the same services as the HTTP document routes (reads, writes, references, search, library, catalog), so no tool has a wider path, and the HTTP routes do not change. Owner decision 2026-10-16 extends D32: the existing rename, move, trash, restore and submit-for-publication tools also accept documents, while approving, rejecting and withdrawing a publication stay with a person. The new tools sit in new modules under `server/managed/mcp/`, registered in the managed tool list through one hook; the references resolver reaches MCP through one optional adapter, passed by the composition in one line. Section includes are DG-142's: `document_read_flattened` first expands references only and gains includes once DG-142 is on the integration branch. DG-139 (editor aids, attached images, migration 028) lands before building starts; the heading-id step below touches the editor's save module after DG-139's change to it, and listing a document's attached images in `reference_search` uses DG-139's image service. No migration is needed.

## Assumptions (follow RS-10 §11, D9, D12–D14, D29, D32 and existing contracts, not asked)

- **Scope (owner decision 2026-10-16, extending D32).** Seven new tools: `document_read`, `document_read_flattened`, `reference_search`, `document_create`, `document_write`, `document_validate`, `template_fields`. In addition, the existing tools for renaming, moving, trashing, restoring from the trash, restoring an older revision from history and submitting for publication (`diagram_rename`, `diagram_move`, `diagram_trash`, `deleted_restore`, `history_restore`, `proposal_submit`) accept documents, each through the same service and policy checks as its HTTP route. Approving, rejecting or withdrawing a publication stays with a person (`proposal_review`, `proposal_decide` and `proposal_approve` keep refusing documents), and every other tool that refuses documents today (`diagram_write`, `spec_validate`, compose, render, layout, component tools) keeps refusing them, its message now naming the document tool that exists instead of "read-only for now".
- **Lifecycle on the existing tools.** Lead assumption: the lifted tools keep their names and say in their descriptions that they take documents too, so each command has one MCP path, the one already proven for diagrams; no new names are added for them. `document_write` accepts `reviewBasePublicationId` as `diagram_write` does, so a document's change can be proposed against its current publication.
- **document_read.** Returns the exact stored Markdown (front matter included), etag, revision, the document's current publication if any, and the resolver's reference table for the person (live view of the head; `view: "pinned"` on request), with each part's status and identity and never a restricted part's title, owner or size.
- **document_write.** Same rules as the hosted editor's save: etag and `expectedRevisionId` are required (a stale one is the same conflict as the HTTP route); heading ids typed mid-heading move to the end and id-less headings get ids exactly as the editor does, except that, as on the fixed MCP diagram path, a new id is never one the replaced revision had and no lost id is reused; a text that is unchanged after this preparation saves nothing and says so (the editor's "already saved" rule); an invalid document saves only as a private draft, and a shared save is refused with the same `invalid-content` diagnostics. The result lists the heading ids added and the replaced revision's heading ids the new text no longer has, so a client can restore them.
- **document_create.** From scratch (given Markdown, or the chosen kind's outline) or from a template: a template is the current publication of a document in a Templates folder that the person may read, copied exactly with `{{title}}` filled from the title and no link back (D29). A template the person cannot read is refused exactly like an unknown one. Placement, pins and validation are the HTTP create's; heading ids are added before the first revision.
- **template_fields.** Lists a document's placeholders (name, where they stand, the kind field each fills) and, given values with etag and `expectedRevisionId`, fills them with DG-140's rules (every occurrence; front-matter scalars quoted; a fill that would change any other value is refused) and saves through `document_write`'s path. The rules come from the editor's own placeholder module, shared through the content engine, so editor and MCP cannot differ.
- **document_validate.** Checks a text without saving: front matter and kind fields, directives, references as this person resolves them, heading ids, budgets; unfilled placeholders are reported as information, never as errors (DG-140).
- **reference_search.** Searches what the person may read through the existing full-text search, their own documents, the library and the catalog, as the editor's reference picker does (DG-139), and returns ready-to-insert directives. Given one document, it lists that document's referenceable parts (story steps, elements, sections, and its attached images) with their directives. Results are bounded and paged.
- **document_read_flattened.** One Markdown text of the document as the person may read it: each readable diagram as title, kind, summary, elements and flows; a story step as title, text and targets; an element or catalog card as its text; a document section as its text; includes inlined once DG-142 is in. A restricted, withdrawn, cycling, too-deep or over-budget part becomes a one-line note that names nothing of the part (D9). Drafts appear only where the resolver shows them to this person. The renderer is a pure module DG-141's Markdown export can reuse. Output stays within the 2,000,000-byte document budget.
- **Contract.** The MCP tool list and its version (1.7.0 to 1.8.0, as earlier tool additions bumped the minor) change in the API schema and the platform contract.
- **Browser proof.** MCP has no screen, so no new browser walk. Moving the editor's heading-id helpers is proved by the existing document walks.

## Steps and checks

1. Read tools and wiring: an optional `references` adapter for MCP (validated like the other optional adapters, passed by the composition in one line), a document tools module registered in the tool list, `document_read`, and `reference_search` (search, list, catalog and per-document parts; attached images through DG-139's service). Check: unit tests with fake adapters for each tool's input checks and result shape; a database test where an owner, a reader, a person without access and an unknown id use both tools: the person without access and the unknown id get the identical `not-found`, a restricted part in the reference table and in search carries no title or owner, and search never returns an item the HTTP search refuses that person.
2. Shared rules for editor and server: the editor's heading-id helpers (move typed ids to the end, ids of a text) move unchanged into a pure module the server can import, and the content engine exports DG-140's placeholder find and fill and the kind outlines. Check: every existing editor save and placeholder unit test passes unchanged; new server-side unit tests prove the moved helpers give the same output as before on the editor's own cases; `pnpm build:managed` exports the new engine functions.
3. Write tools: `document_create` (scratch, kind outline, template), `document_write` (with `reviewBasePublicationId`, as `diagram_write`), `document_validate` and `template_fields`, lifting the document guard only for these tools and rewording the other tools' refusals. Check: unit tests for input checks, heading-id preparation (no new id equals one of the replaced revision's ids; unchanged text saves nothing; removed ids are reported) and placeholder fills; a database test where a reader's write, a stale etag, a shared invalid save (`invalid-content` with diagnostics), a private invalid draft, placement into Components or Catalog, an unreadable template (identical to an unknown one) and a fill that would change another value each give the HTTP route's answer, and a valid write and a template create read back exactly.
4. `document_read_flattened` over references, with a pure flatten renderer. Check: unit tests render each part type, every non-readable status as its neutral note, and a document at the embed and size budgets; a database test where an owner and a reader of the same document get the readable parts' text and, for a part only the owner may read, the reader's output is identical to that for a deleted part and contains none of its title, text or id.
5. After DG-142 is integrated: `document_read_flattened` inlines includes through DG-142's expansion. Check: a database test inlines a readable section, gives an unreadable or unknown include the same neutral note, and stops at the depth and embed budgets.
6. Document lifecycle (owner decision 2026-10-16): `diagram_rename`, `diagram_move`, `diagram_trash`, `deleted_restore`, `history_restore` and `proposal_submit` accept documents through the same services as their HTTP routes; `proposal_review`, `proposal_decide` and `proposal_approve` keep refusing them. Check: a database test where, for each lifted tool, the owner succeeds with the HTTP route's result, a reader-only key and a key of a person who is not the author are refused exactly as the HTTP route refuses them (restore from trash, restore from history and submit included), a stale etag or expected revision is the route's conflict, and an unknown or unreadable document is the same `not-found`; a document proposal is submitted but approval through MCP is refused, and approval in the hosted app still refuses while a part is a draft (DG-137); unit tests for every tool that still refuses documents and the tool its message names.
7. Document guidance: the spec guide's document topic (draft from diagrams: read the diagrams flattened, pick a kind and template, write sections with directives and keep every `{#…}` id, validate, write, then optionally submit for publication), the atlas-diagram skill, and the MCP and server documentation. Check: the guidance unit tests find the document topic and every document tool named in it; `pnpm lint:claude` passes; no document says documents are read-only for AI clients, and the documentation says approval stays with a person.
8. Shared seam, solo: the API schema's MCP tool list and version 1.8.0, the protocol version, and the platform contract's MCP bullet (new tools, lifted tools, tools that still refuse). Check: the contract tests that compare the served tool list and version with the schema pass; `tools/list` returns the seven new tools.
9. Security review of the whole change and the final gates. Check: the review finds no path that reads or writes more than the HTTP routes allow, with restore and submit read line by line against their routes; `pnpm check`, `pnpm format:check`, `pnpm planning:check` and the full database run pass; the hosted browser walks documentWalk, documentTemplateWalk and documentReferencesWalk pass with no page errors.

## Milestones

- [x] `document_read`, `document_read_flattened`, `reference_search`
- [x] `document_create`, `document_write`, `document_validate`, `template_fields`
- [x] Rename, move, trash, restore and submit for publication accept documents (owner decision 2026-10-16)
- [x] Document guidance in the spec guide and atlas-diagram skill

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
