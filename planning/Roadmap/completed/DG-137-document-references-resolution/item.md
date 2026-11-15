---
type: "Roadmap Item"
title: "Document references and follow-publication resolution"
description: "Documents reference other assets with directives (`::diagram`, `::story`, `::element`, `::catalog`, `::include`) on `ws/<uuid>` and `catalog/` paths with fragments; the resolver shows each part's current publication, records pins on every save and publication (as-approved view), shows restricted placeholders, falls back to the last publication for withdrawn parts, enforces depth, cycle and size budgets, and gives story steps and headings stable generated ids."
tags: ["roadmap", "DG-137", "v2", "V2", "documents"]
timestamp: "2026-10-16T07:52:13Z"
status: "done"
deferred_by: "V2 parallel authoring track (owner decision 2026-10-14, like RS-08); allocated 2026-10-14 from RS-10 in delivery order 2 of 13"
depends_on: ["DG-136"]
milestone: "V2"
release: "v2"
---

# Document references and follow-publication resolution

## Goal

Documents reference other assets with directives (`::diagram`, `::story`, `::element`, `::catalog`, `::include`) on `ws/<uuid>` and `catalog/` paths with fragments; the resolver shows each part's current publication, records pins on every save and publication (as-approved view), shows restricted placeholders, falls back to the last publication for withdrawn parts, enforces depth, cycle and size budgets, and gives story steps and headings stable generated ids.

## Why it matters

Owner decisions D7–D14 of 2026-10-14: documents follow latest publications while history stays exact; this differs from diagram pins and needs its own resolver and pin-target widening (RS-10 §3, §4).

## Order and dependencies

Delivery order 2 of 13 in the document track (RS-10 §15); presales solution-design slice (D5). Depends on DG-136.

## Assumptions (from RS-10 and decisions D7-D14, not asked)

- **Pins are derived by the server.** On every create and save of a document the server parses its directives and records one pin per distinct `ws/` reference itself (RS-10 §4.2: the save records the publication each reference resolved to). A document create or save that sends `dependencySelections`, `addedDependencySelections` or `assetIds` stays 400 `invalid-request`.
- **Resolution at save, as the saver.** A target with a current publication the saver may read is pinned to that publication. A target without one that the saver may author is pinned to its head revision without publication authority (D11: own drafts may be referenced while writing). A reference the saver cannot resolve keeps the parent revision's pin unchanged when the parent pinned it, so a co-author without access to one part does not break the document; otherwise it is `ref-missing`, with the same message for an unknown and an unreadable target.
- **Pin storage.** `revision_dependencies` and `publication_dependencies` gain the pin kind `doc` (the target of `::include`); `diagram` pins keep targeting diagrams and components. `image` waits for DG-145, which adds the image kind. A `doc` pin uses the existing hash meaning `yaml-bytes`, the SHA-256 of the exact stored source bytes.
- **References are not closure (D9).** Reading a document never requires reading its parts, and approval proves no publication audience for them: each part is checked for the reader at read time, and a part the reader cannot read, or that does not exist, is `restricted` with no title, owner or size.
- **Catalog references** (`::catalog`) follow the current catalog at read time and carry no pin in this item: the diagram catalog manifest is closure machinery. The as-approved view shows them as current.
- **Grammar.** Directives are block lines outside fenced code: a leaf `::name{attributes}` alone on its line, or a container `:::name{attributes}` closed by a line `:::`. Attributes are `key=value` or `key="value"`. Inline directives and Markdown links to `ws/` targets are not references in this item. `:::internal` (DG-138) and `:::guidance` (DG-140) are known containers without attributes.
- **Diagnostics** reuse the contract's existing codes (for example `bad-ref`, `ref-missing`, `ref-invalid`, `ref-cycle`, `ref-depth`, `unknown-prop`, `missing-prop`, `not-in-enum`, `bad-id`, `duplicate-id`, `unknown-type`). Malformed directives, unresolvable references, wrong target kinds, cycles, depth and budget overflows are errors; a missing fragment (step, section, node) and an unknown directive name are warnings, because a target can change after the save.
- **Ids.** A story step `id` matches `st-[a-z0-9]{3,8}` and is unique in its diagram. A heading id is `{#id}` at the end of a heading line, generated as `s-[a-z0-9]{3,8}`; hand-written ids matching `[a-z][a-z0-9-]{0,63}` are accepted; ids are unique per document. The hosted editors and the MCP diagram write add missing ids before saving; the REST server never rewrites a saved text.
- **Withdrawn (D10).** A target is withdrawn when it is in the trash. The resolver then shows the reference's pinned publication marked withdrawn to a reader who could read that publication if it were not trashed; anyone else sees `restricted`. Owner notification is DG-143.
- **Approval (D11).** Approving a document proposal is 409 `conflict` while its submitted revision holds a pin without publication authority; the message names the reference only when the approver may read its target. The publication seals the submitted revision's pins; approval never re-pins.
- **Budgets (RS-10 §4.4).** Include depth 3, at most 60 embeds and 2,000,000 bytes of resolved Markdown per document, applied at save (as errors) and at read time (as placeholders).

## Steps and checks

1. Directive grammar and heading ids, in a pure module called from the document inspection through a minimal hook: directives, attributes, `ws/` and `catalog/` references, fragments (`step`, `node`, `section`, `part`) and heading ids, with positioned diagnostics; a pure writer that gives id-less headings ids. Check: unit tests cover every directive, attribute and diagnostic with its range, fenced code ignored, a 2,000,000-byte document inspected in bounded time, and the writer adding ids only where missing with every other byte unchanged; DG-136's document tests still pass.
2. Story step `id` dialect change (definitions, generated schema, types, dialect documentation) and a pure YAML-preserving writer that gives id-less steps ids. Check: dialect tests for a valid, a malformed and a duplicate id; the writer adds only `id:` lines, keeping comments and every other byte; existing diagrams compile unchanged; `pnpm schema:build` leaves no diff.
3. Shared seam, solo: migration 025 widens the pin kinds to `doc` (both dependency kind checks and the exact-source trigger); the registry lets documents pin; the server records a document's pins on every create and save; policy and snapshot assembly treat a document's pins as references, not closure; approval refuses unpublished parts; contract text. Check: a database test saves a document referencing a published diagram (publication pin), the author's own draft (revision pin), another document (`doc` pin) and an unreadable diagram (`ref-missing`, identical to an unknown one); a reader without access to a part still reads the document; approval is 409 while a part is a draft and succeeds once it is published, sealing the pins; a fresh database reports schema version 25; every existing database suite passes.
4. Shared seam, solo: the follow-publication resolver and its read routes for a revision (live, or exactly its pins) and a publication (live, or as approved), with contract models. Check: a database test covers published, draft (only for someone who may author the target, never in a publication read), restricted (unknown and unreadable identical), withdrawn (trashed target shown from its pinned publication; restricted for a reader without access), cycle, too deep (depth 4), over budget (61 embeds), a part changed since approval in the live view of a publication, and the as-approved view returning the sealed pins.
5. After DG-136 steps 5 and 6: id write-back. The hosted diagram editor's save gives id-less story steps ids, the document editor's save gives id-less headings ids, and the MCP diagram write does the same for steps. Check: unit tests of both save paths; an MCP test writes a diagram with an id-less step and reads it back with an id; a reference to an id-less step gets the fix-it diagnostic ("save the diagram once to give its steps ids").
6. After DG-136 step 6: the document preview draws each directive as a status placeholder from the resolver (title and kind, "draft — readers will not see this", restricted, withdrawn, cycle, too deep), and a published document offers the as-approved view and says how many parts changed since approval. Figures, cards and includes stay DG-138 and DG-142. Check: unit tests of the placeholder model and rendering; a restricted placeholder shows no title, owner or size.
7. After DG-136 step 8, shared seam, solo: hosted browser walk. Check: the walk writes a document referencing a published diagram and the author's own draft, sees both statuses in the preview, has approval refused, publishes the draft, approves, and reads the publication and its as-approved view with no page errors.

## Milestones

- [x] Directive grammar and validation with positioned diagnostics
- [x] Story step `id` dialect change and heading ids written on save
- [x] Follow-publication resolver with pins recorded per revision and publication, as-approved view
- [x] Restricted, withdrawn, draft and cycle states with approval refusing unpublished parts

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
