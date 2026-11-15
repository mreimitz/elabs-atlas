---
type: "Roadmap Item"
title: "Reference review when importing YAML"
description: "Before Atlas creates documents from imported YAML files, it checks every reference in them; references that point nowhere are listed once for the whole import in one review, where the person picks an existing catalog entry or published diagram or component for each; a reference left without a pick is removed while its element stays, and files imported together link to each other's new documents."
tags: ["roadmap", "DG-131"]
timestamp: "2026-10-27T15:52:08Z"
status: "done"
---

# Reference review when importing YAML

## Goal

Before Atlas creates documents from imported YAML files, it checks every reference in them; references that point nowhere are listed once for the whole import in one review, where the person picks an existing catalog entry or published diagram or component for each; a reference left without a pick is removed while its element stays, and files imported together link to each other's new documents.

## Why it matters

Hosted Atlas refuses to create a document whose references do not resolve and answers only 'Content failed validation.', so a file exported from another Atlas, from local mode or by hand with one unknown reference cannot be imported at all and the person is not told why (owner request 2026-10-11).

## Owner decisions (2026-10-11)

1. **Folder menu entry.** "Import YAML…" sits directly under the folder's "New diagram/component/template…" entry and shows exactly where that entry shows: every Personal folder and the Personal heading row (which imports into Personal > Diagrams), Shared folders where creating is allowed, and Public folders for administrators. Several files at once; each file becomes its own document in that folder, a component inside a Components folder; nothing opens. A success toast gives the count and an error toast names the files that failed. The Public heading row and the Home folder tiles do not change.
2. **No pick removes the link.** A broken reference the person leaves without a replacement is removed; the element that carried it stays.
3. **One review per import.** With several files, each broken reference is listed once with the files that use it, and one pick fixes it in every file.
4. **Ship together.** The folder menu entry is not released before the review.
5. **Files imported together link to each other.** When one file of an import refers to another file of the same import, the link points at the new document. This is part of this item, not a later step.

## Plan and dependencies

Builds on the hosted Import YAML of [DG-111](../DG-111-hosted-ui-feature-parity/item.md) (step 3) and the editor's hosted reference pins from [DG-115](../DG-115-references-every-element-published/item.md). Browser only: the server's create path stays authoritative and unchanged. Two existing server rules make same-import links possible without server work. A revision pin is accepted at create for a document the person authors (`requireAuthoring` in `server/managed/source-selection.mjs`). Approval refuses an unpublished draft link with `dependency-unpublished` (`server/managed/review-services.mjs`). Work happens on branch `wp/folder-import`, which already carries milestone 1 (commit `09ce9960`).

## Design

### What counts as a reference

| Key                                                    | Allowed targets                                                  | Today in hosted when it points nowhere  |
| ------------------------------------------------------ | ---------------------------------------------------------------- | --------------------------------------- |
| `ref:` on a node                                       | a catalog entry (`catalog/…`) or a diagram or component (`ws/…`) | create refused                          |
| `protocolRef:` on a connection (flow, message, arrow…) | a catalog entry or a diagram of any kind                         | create refused                          |
| `component.catalog:` on a component                    | a catalog entry                                                  | accepted today, though it names nothing |

Legacy `icon:` values stay out of scope: they are only a warning today and never block a create. Atlas has no includes, template references or cross-document story references.

### Flow

1. The person picks files: several from a folder menu, one from the File menu.
2. Each file is read with the existing size and UTF-8 checks. A file that cannot be read is reported and left out.
3. Each file is checked in the browser with the editor's own checker (`checkText`), against the hosted catalog the browser has loaded and the published documents the person may read.
   - A reference that resolves needs nothing from the person. A `ws/<document-id>` that names a readable published document gets its publication pin, exactly as the editor's save adds one (`resolvePublishedReference`). A known catalog entry needs nothing; the server adds its catalog pin.
   - A reference issue (`ref-missing`, `ref-invalid`, `bad-ref`, `ref-cycle`, `ref-depth`) at one of the keys above makes that reference broken.
4. When no file has a broken reference, the import goes on with no dialog, as today.
5. Otherwise one review dialog opens for the whole import. **Cancel** creates nothing.
6. **Import** writes the picks into each file's text, checks the file again and creates it with its pins. The toasts are those of milestone 1.
7. A file that still has errors after the review is not sent, and a file the server refuses is reported. In both cases the error toast names the file with the checker's first error and its line when the browser found one, else the server's message.

### The review dialog

- Heading "Review references". The line under it reads "{n} references in {m} files point to nothing in this Atlas. Pick a replacement, or leave one empty to remove that link."
- One row per distinct broken value (the exact text, for example `catalog/acme/gateway`). The row shows the value, what it is (catalog part, diagram or component, protocol), and the names of the files that use it with a use count.
- Each row has one searchable picker in three groups: **Files in this import**, by file name; **Catalog**, the hosted catalog's entries; and **Published diagrams and components**, shown by title and folder name and never by ID. A `component.catalog` row offers the Catalog group only. A `protocolRef` row lists entries tagged `protocol` first, as the editor completion does.
- The empty choice reads "Remove link". A row starts on the checker's "Did you mean" suggestion when it names an entry that exists, and on "Remove link" otherwise.
- The dialog is built from existing parts: each row's picker is the design system's grouped, searchable picker (`ModelPicker` from `@elabs-ai/components-ui`), and the rows are laid out like "Review replacements". It is a hosted screen; the retiring local mode keeps its import as it is.
- The implementation plan is [the DG-131 plan](../../plans/2026-10-11-dg-131-import-reference-review-plan.md).

### Writing the picks

- A pick replaces only the characters of that reference value, at the checker's source position (the same splice the inspector's write-back uses). Every other line stays byte-identical and comments are kept.
- A published document is written as `ws/<document-id>`, and its publication pin is added to the create request. A catalog entry is written as its full `catalog/…` path.
- "Remove link" removes the key (`ref`, `protocolRef` or `component.catalog`) from its map. The element keeps every key it wrote. A node without `ref` uses the node defaults of dialect v1 §2.2 (type `service`, title from its id).
- A pick that is the same for several files is applied to each file separately. One file's failure never changes another file's text; only a link to a file that failed stops the file holding it (next section).

### Links between files of the same import

- A broken `ws/…` reference matches a picked file when its last path segment equals that file's name without `.yaml` or `.yml`, ignoring letter case. For example, `ref: ws/components/cart` in `shop.yaml` matches `cart.yaml`.
- Exactly one match links automatically and is not shown in the review, because the link is not broken. When several picked files share that name, the reference is shown in the review and the person chooses.
- A reference that matches no file name can be linked by hand through the **Files in this import** group. A reference such as `ws/<document-id>` exported from another Atlas is one example.
- Atlas creates a linked-to file before the files that link to it. The linking file's text gets `ws/<new-document-id>`, and its create request pins the new document's first revision exactly. The server accepts such a revision pin for a document the person authors. Nothing is published.
- Files that link to each other in a circle cannot all be linked at creation. The review shows the reference that closes the circle, which is the last one in file order. On that row the file option is disabled, with the reason "{a} and {b} would link to each other". The person picks another target or removes the link.
- A file that links to a file of the import that could not be imported is not imported either. Its error toast says it links to that file, which could not be imported.
- Publishing or proposing a linking document later follows today's rule. Approval is refused while a linked document is an unpublished draft, and the refusal names that link, so the linked document is published first.

## Acceptance criteria

1. Milestone 1 render tests pass: where the menu entry shows, one document per file in the chosen folder, and a refused file does not stop the rest.
2. A file whose references all resolve imports with no dialog. A `ws/<document-id>` to a readable published document is created with that document's publication pin.
3. Three files, two of which use the same unknown `catalog/x/y`, show that value once, naming both files. One pick changes both files.
4. With a pick, the created document's text differs from the file only inside that reference's value (a text diff test, with comments and blank lines present in the fixture).
5. With "Remove link", the created document has no such key and the element is still drawn.
6. Cancel creates no document and shows no toast.
7. The checker's suggestion is pre-selected when it names an existing entry.
8. The picker never offers a document the person cannot read, and never shows a document ID as a label.
9. A refused file's error toast carries a reason more specific than "Content failed validation." whenever the browser check found one.
10. The File menu's Import YAML… goes through the same review.
11. The hosted browser proof (`scripts/tests/managed-e2e-browser.mjs`) gains a walk. The walk imports two files through a folder menu, one of them with a broken reference, picks a replacement and checks both created documents. The existing public-create walk expects "Import YAML…" in the folder menu list.
12. `shop.yaml` with `ref: ws/components/cart` and `cart.yaml`, imported together, need no dialog. Cart is created first, and shop's created text holds `ws/<cart's document id>`. Opening shop draws cart's content, and saving shop keeps the link.
13. Two files that link to each other show the closing link in the review with its reason. After a pick or "Remove link", both are created.
14. When `cart.yaml` is refused, `shop.yaml` is not created, and the error toast names both files with their reasons.
15. `pnpm check` passes.

## Out of scope

- Server changes, including diagnostics in the create path's 422 answer; a separate item can add them.
- The operator bulk importer (`server/managed/import-services.mjs`, command line only).
- Creating a missing catalog entry or component from the review.
- Home folder tiles, the Public heading row and the retiring local mode.

## Assumptions the owner can correct

- A pick rewrites the file's text to the chosen entry; it does not keep the old text and pin it. The document then reads the same everywhere, and the editor shows the real target.
- Apart from the files of the same import, only published diagrams and components are offered. The editor's own reference completion offers only those too. Other unpublished drafts are not offered.
- A same-import link pins the exact first revision of the new document. Later edits to that document do not reach the linking document until the person updates the link, which is how every hosted reference behaves.

## Milestones

- [x] Folder menus offer Import YAML… wherever creating is allowed, several files at once, each file its own document in that folder (built on branch wp/folder-import, not merged; ships with the review)
- [x] The browser checks every ref, protocolRef and component.catalog in each picked file before anything is created; references that already resolve are pinned automatically and never shown
- [x] One review for the whole import lists each broken reference once with the files that use it; the person picks an existing catalog entry or published diagram or component, a close match is pre-selected, and an unpicked reference is removed
- [x] Picks are written into each file's text at the reference's own position (every other line byte-identical) and sent as pins at create; the File menu's Import YAML… uses the same review
- [x] Files imported together link to each other: a linked-to file is created first and the linking file pins its new revision; circular links go to the review; a file linking to a refused file is not created
- [x] Unit and render tests, and the hosted browser proof imports a file with a broken reference through the review

## Linked research

No linked research yet.
